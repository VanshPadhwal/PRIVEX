"""Access requests, approvals, grants and extensions (server-side port of the AppStore actions).

Every function receives the authenticated ``Principal``; authorisation is checked here, not in the
route or the client. Rows being decided are locked (``SELECT … FOR UPDATE``) and state-checked, so
two approvers acting at the same time cannot both succeed.
"""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, Forbidden, NotFound, PolicyViolation
from app.db.session import require_org
from app.models import AccessGrant, AccessRequest, ApprovalRecord, Employee, GrantExtension
from app.services import audit
from app.services.authz import (
    Principal,
    can_revoke_grant,
    normalise_privileges,
    require_admin,
    require_decision_rights,
    require_self_or_admin,
    validate_request_policy,
    validate_scope,
)
from app.services.clock import business_now
from app.services.common import ADMINS, emp_name, next_id, notify, owners_of, scope_label
from app.services.org_policy import effective_policy
from app.services.permissions import sort_privileges


def _fmt(dt) -> str:  # type: ignore[no-untyped-def]
    return dt.strftime("%Y-%m-%d %H:%M") if dt else "—"


def _hours_label(h: int | None) -> str:
    return "permanent" if h is None else f"{h}h"


def new_grant(
    db: Session,
    *,
    actor: str,
    principal_type: str,
    principal_id: str,
    database_id: str,
    schema: str | None,
    table: str | None,
    privileges: list[str],
    expires_hours: int | None,
    source: str,
    request_id: str | None = None,
    emergency_id: str | None = None,
    note: str | None = None,
) -> AccessGrant:
    now = business_now(db)
    g = AccessGrant(
        id=next_id(db, "seq_grant", "A{:02d}"),
        principal_type=principal_type,
        principal_id=principal_id,
        database_id=database_id,
        schema_name=schema,
        table_name=table,
        privileges=sort_privileges(privileges),
        granted_by=actor,
        granted_at=now,
        expires_at=now + timedelta(hours=expires_hours) if expires_hours is not None else None,
        is_temporary=expires_hours is not None,
        status="active",
        source=source,
        request_id=request_id,
        emergency_id=emergency_id,
        note=note,
    )
    db.add(g)
    db.flush()
    return g


def revoke_grant_row(db: Session, g: AccessGrant, *, actor: str, reason: str, action: str = "ACCESS_REVOKED") -> bool:
    if g.status != "active":
        return False
    g.status = "revoked"
    g.revoked_at = business_now(db)
    g.revoked_by = actor
    audit.record(
        db,
        action=action,
        actor_id=actor,
        employee_id=g.principal_id if g.principal_type == "employee" else None,
        resource=scope_label(db, g.database_id, g.schema_name, g.table_name),
        database_id=g.database_id,
        previous_state=f"{', '.join(g.privileges)} (active)",
        new_state="Revoked",
        details=f"{g.id} revoked from {g.principal_type} {emp_name(db, g.principal_id) if g.principal_type == 'employee' else g.principal_id}. {reason}",
    )
    return True


# ---------------------------------------------------------------- requests


def submit_request(
    db: Session,
    p: Principal,
    *,
    requester_id: str,
    database_id: str,
    schema: str | None,
    table: str | None,
    privileges: list[str],
    duration_hours: int | None,
    justification: str,
    ticket_ref: str | None,
) -> AccessRequest:
    require_self_or_admin(p, requester_id, "submit access requests")
    requester = db.get(Employee, requester_id)
    if not requester or requester.status != "active":
        raise PolicyViolation("Unknown or inactive requester.")
    validate_scope(db, database_id, schema, table)
    privs = normalise_privileges(privileges)
    validate_request_policy(privs, duration_hours, justification, effective_policy(db))
    dup = db.scalar(
        select(AccessRequest.id).where(
            AccessRequest.requester_id == requester_id,
            AccessRequest.database_id == database_id,
            AccessRequest.status == "Pending",
            AccessRequest.schema_name.is_not_distinct_from(schema),
            AccessRequest.table_name.is_not_distinct_from(table),
        )
    )
    if dup:
        raise Conflict(f"{dup} for the same scope is already pending.")
    r = AccessRequest(
        id=next_id(db, "seq_request", "REQ-{}"),
        requester_id=requester_id,
        database_id=database_id,
        schema_name=schema,
        table_name=table,
        privileges=privs,
        duration_hours=duration_hours,
        justification=justification.strip(),
        ticket_ref=(ticket_ref or "").strip() or None,
        status="Pending",
        submitted_at=business_now(db),
        submitted_by=p.employee_id,
        approvals_required=approvals_required(db, database_id, privs),
    )
    db.add(r)
    db.flush()
    label = scope_label(db, database_id, schema, table)
    audit.record(
        db,
        action="REQUEST_SUBMITTED",
        actor_id=p.employee_id,
        employee_id=requester_id,
        resource=label,
        database_id=database_id,
        previous_state="—",
        new_state="Pending",
        details=f"{r.id}: {', '.join(privs)} · {_hours_label(duration_hours)} · submitted for {requester.name}",
    )
    notify(
        db,
        [*owners_of(db, database_id), ADMINS],
        title="New access request",
        body=f"{requester.name} requested {', '.join(privs)} on {label}.",
        link=f"/approvals?request={r.id}",
    )
    db.commit()
    return r


def _locked_request(db: Session, request_id: str) -> AccessRequest:
    r = db.scalar(select(AccessRequest).where(AccessRequest.id == request_id).with_for_update())
    if not r:
        raise NotFound("Request not found.")
    return r


def cancel_request(db: Session, p: Principal, request_id: str) -> AccessRequest:
    r = _locked_request(db, request_id)
    require_self_or_admin(p, r.requester_id, "cancel requests")
    if r.status != "Pending":
        raise Conflict(f"{r.id} is already {r.status.lower()}.")
    r.status = "Cancelled"
    r.decided_at = business_now(db)
    r.comment = "Cancelled by requester." if r.requester_id == p.employee_id else f"Cancelled by {p.name} (governance administrator)."
    audit.record(
        db,
        action="REQUEST_CANCELLED",
        actor_id=p.employee_id,
        employee_id=r.requester_id,
        resource=scope_label(db, r.database_id, r.schema_name, r.table_name),
        database_id=r.database_id,
        previous_state="Pending",
        new_state="Cancelled",
        details=f"{r.id} cancelled.",
    )
    db.commit()
    return r


def approvals_required(db: Session, database_id: str, privileges: list[str]) -> int:
    """Distinct approvers the organisation's approval policy requires for this request (1 or 2)."""
    from app.models import DatabaseAsset, Organization
    from app.models.common import PRIVILEGED
    from app.services.tenancy import org_settings

    org = db.get(Organization, require_org(db))
    rule = org_settings(org).dual_approval if org else "none"
    asset = db.get(DatabaseAsset, database_id)
    privileged = any(x in PRIVILEGED for x in privileges)
    production = bool(asset and asset.environment == "Production")
    needs_two = (
        rule == "all"
        or (rule == "privileged" and privileged)
        or (rule == "production" and production)
        or (rule == "production_or_privileged" and (privileged or production))
    )
    return 2 if needs_two else 1


def request_approvals(db: Session, request_id: str) -> list[ApprovalRecord]:
    """Partial approvals recorded so far for a pending multi-approver request."""
    return list(
        db.scalars(
            select(ApprovalRecord)
            .where(
                ApprovalRecord.subject_type == "access_request",
                ApprovalRecord.subject_id == request_id,
                ApprovalRecord.decision == "Approval recorded",
            )
            .order_by(ApprovalRecord.id)
        )
    )


def decide_request(
    db: Session, p: Principal, request_id: str, *, approve: bool, comment: str, duration_hours: int | None | type[...] = ...
) -> AccessRequest:
    r = _locked_request(db, request_id)
    if r.status != "Pending":
        raise Conflict(f"{r.id} has already been {r.status.lower()} — refresh to see the latest state.", code="already_decided")
    require_decision_rights(db, p, r.requester_id, r.database_id)
    comment = (comment or "").strip()
    if not approve and len(comment) < 5:
        raise PolicyViolation("A comment explaining the rejection is required.")
    final_hours = r.duration_hours if duration_hours is ... else duration_hours
    if approve and duration_hours is not ...:
        # Approvers may shorten access, never extend it beyond what was requested.
        if final_hours is not None and final_hours <= 0:
            raise PolicyViolation("Invalid duration.")
        if r.duration_hours is not None and (final_hours is None or final_hours > r.duration_hours):
            raise PolicyViolation("Approvers can shorten the requested duration but not extend it.")
        validate_request_policy(list(r.privileges), final_hours, r.justification, effective_policy(db))
    now = business_now(db)
    if approve and r.approvals_required > 1:
        prior = request_approvals(db, r.id)
        if any(a.decided_by == p.employee_id for a in prior):
            raise PolicyViolation("You have already approved this request; a different approver must give the next approval.")
        if len(prior) + 1 < r.approvals_required:
            # Separation of duties: record this approval, keep the request pending for another approver.
            db.add(
                ApprovalRecord(
                    subject_type="access_request",
                    subject_id=r.id,
                    decision="Approval recorded",
                    decided_by=p.employee_id,
                    comment=comment or None,
                    details=f"Approval {len(prior) + 1} of {r.approvals_required}; duration {final_hours or 'permanent'} h.",
                )
            )
            r.version += 1
            audit.record(
                db,
                action="REQUEST_APPROVAL_RECORDED",
                actor_id=p.employee_id,
                employee_id=r.requester_id,
                resource=scope_label(db, r.database_id, r.schema_name, r.table_name),
                database_id=r.database_id,
                previous_state="Pending",
                new_state=f"Pending ({len(prior) + 1} of {r.approvals_required} approvals)",
                details=f"{r.id}: approval {len(prior) + 1} of {r.approvals_required} by {p.name}. Comment: {comment or '—'}",
            )
            notify(
                db,
                [*owners_of(db, r.database_id), ADMINS],
                title="Second approval needed",
                body=f"{r.id} has {len(prior) + 1} of {r.approvals_required} approvals and needs another approver.",
                severity="warning",
                link="/approvals",
            )
            db.commit()
            return r
    r.status = "Approved" if approve else "Rejected"
    r.decided_at = now
    r.decided_by = p.employee_id
    r.comment = comment or None
    r.version += 1
    if approve:
        r.duration_hours = final_hours
    label = scope_label(db, r.database_id, r.schema_name, r.table_name)
    db.add(
        ApprovalRecord(subject_type="access_request", subject_id=r.id, decision=r.status, decided_by=p.employee_id, comment=comment or None)
    )
    audit.record(
        db,
        action="REQUEST_APPROVED" if approve else "REQUEST_REJECTED",
        actor_id=p.employee_id,
        employee_id=r.requester_id,
        resource=label,
        database_id=r.database_id,
        previous_state="Pending",
        new_state=r.status,
        details=f"{r.id} {'approved' if approve else 'rejected'} by {p.name}. Comment: {comment or '—'}",
    )
    if approve:
        g = new_grant(
            db,
            actor=p.employee_id,
            principal_type="employee",
            principal_id=r.requester_id,
            database_id=r.database_id,
            schema=r.schema_name,
            table=r.table_name,
            privileges=list(r.privileges),
            expires_hours=final_hours,
            source="request",
            request_id=r.id,
        )
        r.grant_id = g.id
        audit.record(
            db,
            action="ACCESS_GRANTED",
            actor_id="system",
            employee_id=r.requester_id,
            resource=label,
            database_id=r.database_id,
            previous_state="Not granted",
            new_state=f"{', '.join(g.privileges)}" + (f" (temporary until {_fmt(g.expires_at)})" if g.is_temporary else " (permanent)"),
            details=f"Grant {g.id} recorded in PRIVEX from {r.id}. No change was executed on the target database (see connector operations).",
        )
    notify(
        db,
        [r.requester_id],
        title=f"Request {'approved' if approve else 'rejected'}",
        body=f"{r.id} for {emp_name(db, r.requester_id)} was {'approved' if approve else 'rejected'}.",
        severity="success" if approve else "warning",
        link="/access-requests",
    )
    db.commit()
    return r


# ---------------------------------------------------------------- grants


def _locked_grant(db: Session, grant_id: str) -> AccessGrant:
    g = db.scalar(select(AccessGrant).where(AccessGrant.id == grant_id).with_for_update())
    if not g:
        raise NotFound("Grant not found.")
    return g


def revoke_grant(db: Session, p: Principal, grant_id: str, reason: str) -> AccessGrant:
    g = _locked_grant(db, grant_id)
    holder = g.principal_id if g.principal_type == "employee" else None
    if not can_revoke_grant(p, holder, g.database_id):
        raise Forbidden("Only the holder, the data owner or a governance administrator can revoke this grant.")
    if g.status != "active":
        raise Conflict(f"{g.id} is already {g.status}.")
    revoke_grant_row(db, g, actor=p.employee_id, reason=(reason or "").strip() or "Revoked.")
    if holder:
        notify(
            db,
            [holder],
            title="Access revoked",
            body=f"{', '.join(g.privileges)} on {scope_label(db, g.database_id, g.schema_name, g.table_name)} was revoked.",
            severity="warning",
            link="/profile",
        )
    db.commit()
    return g


def modify_grant(
    db: Session, p: Principal, grant_id: str, *, privileges: list[str], schema: str | None, table: str | None, reason: str
) -> AccessGrant:
    require_admin(p)
    g = _locked_grant(db, grant_id)
    if g.status != "active":
        raise Conflict(f"{g.id} is not active.")
    validate_scope(db, g.database_id, schema, table)
    privs = normalise_privileges(privileges)
    if any(x in privs for x in ("ADMIN", "DROP")) and not g.is_temporary:
        raise PolicyViolation("Administrative or DROP privileges can only be held temporarily (request time-bound access).")
    prev = f"{', '.join(g.privileges)} on {scope_label(db, g.database_id, g.schema_name, g.table_name)}"
    g.privileges, g.schema_name, g.table_name = privs, schema, table
    audit.record(
        db,
        action="ACCESS_MODIFIED",
        actor_id=p.employee_id,
        employee_id=g.principal_id if g.principal_type == "employee" else None,
        resource=scope_label(db, g.database_id, schema, table),
        database_id=g.database_id,
        previous_state=prev,
        new_state=f"{', '.join(privs)} on {scope_label(db, g.database_id, schema, table)}",
        details=f"{g.id} modified. {reason}",
    )
    db.commit()
    return g


def request_extension(db: Session, p: Principal, grant_id: str, *, hours: int, reason: str) -> GrantExtension:
    g = _locked_grant(db, grant_id)
    # Authorise before any policy check so other people's grants reveal nothing about themselves.
    if not (p.is_admin or (g.principal_type == "employee" and g.principal_id == p.employee_id)):
        raise Forbidden("You can only request extensions for your own access.")
    if g.status != "active" or not g.is_temporary:
        raise PolicyViolation("Only active temporary grants can be extended.")
    if g.principal_type != "employee":
        raise PolicyViolation("Only personal grants can be extended.")
    if not (0 < hours <= 168):
        raise PolicyViolation("Extensions are limited to 1–168 hours.")
    if len(reason.strip()) < 10:
        raise PolicyViolation("Explain why the extension is needed (at least 10 characters).")
    if any(x.status == "Pending" for x in g.extensions):
        raise Conflict("An extension request is already pending for this grant.")
    if g.source == "emergency":
        raise PolicyViolation("Break-glass access cannot be extended; activate a new session if the incident continues.")
    ext = GrantExtension(
        id=next_id(db, "seq_extension", "EXT-{}"),
        grant_id=g.id,
        requested_hours=hours,
        reason=reason.strip(),
        requested_by=p.employee_id,
        requested_at=business_now(db),
        status="Pending",
    )
    db.add(ext)
    db.flush()
    label = scope_label(db, g.database_id, g.schema_name, g.table_name)
    audit.record(
        db,
        action="EXTENSION_REQUESTED",
        actor_id=p.employee_id,
        employee_id=g.principal_id,
        resource=label,
        database_id=g.database_id,
        previous_state=f"Expires {_fmt(g.expires_at)}",
        new_state=f"Extension +{hours}h requested",
        details=f"{ext.id}: {reason.strip()}",
    )
    notify(
        db,
        [*owners_of(db, g.database_id), ADMINS],
        title="Extension requested",
        body=f"{emp_name(db, g.principal_id)} asked for +{hours}h on {label}.",
        link="/approvals",
    )
    db.commit()
    return ext


def decide_extension(db: Session, p: Principal, ext_id: str, *, approve: bool) -> GrantExtension:
    ext = db.scalar(select(GrantExtension).where(GrantExtension.id == ext_id).with_for_update())
    if not ext:
        raise NotFound("Extension not found.")
    g = _locked_grant(db, ext.grant_id)
    if ext.status != "Pending":
        raise Conflict(f"{ext.id} has already been decided.", code="already_decided")
    require_decision_rights(db, p, g.principal_id, g.database_id, "extension")
    if g.status != "active":
        raise Conflict("The grant is no longer active.")
    pol = effective_policy(db)
    prev = g.expires_at
    if approve and g.expires_at:
        new_exp = g.expires_at + timedelta(hours=ext.requested_hours)
        if any(x in g.privileges for x in ("ADMIN", "DROP")) and new_exp - g.granted_at > timedelta(hours=pol.max_privileged_hours):
            raise PolicyViolation(f"Policy: administrative or DROP access cannot exceed {pol.max_privileged_hours} hours in total.")
        g.expires_at = new_exp
        g.expiry_warned = False
    ext.status = "Approved" if approve else "Rejected"
    ext.decided_by = p.employee_id
    ext.decided_at = business_now(db)
    db.add(ApprovalRecord(subject_type="extension", subject_id=ext.id, decision=ext.status, decided_by=p.employee_id))
    label = scope_label(db, g.database_id, g.schema_name, g.table_name)
    audit.record(
        db,
        action="ACCESS_EXTENDED" if approve else "EXTENSION_REJECTED",
        actor_id=p.employee_id,
        employee_id=g.principal_id,
        resource=label,
        database_id=g.database_id,
        previous_state=f"Expires {_fmt(prev)}",
        new_state=f"Expires {_fmt(g.expires_at)}" if approve else "Extension rejected",
        details=f"{ext.id}: {ext.reason}",
    )
    notify(
        db,
        [g.principal_id],
        title=f"Extension {'approved' if approve else 'rejected'}",
        body=f"{ext.id} on {label} was {'approved' if approve else 'rejected'}.",
        severity="success" if approve else "warning",
        link="/temporary-access",
    )
    db.commit()
    return ext
