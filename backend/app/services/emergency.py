"""Emergency (break-glass) access.

Two paths, both time-boxed (≤ 8 h), restricted in scope, audited and followed by a mandatory
post-incident review by someone other than the requester:

* **Break-glass activation** — governance administrators, the database's owners and members of the
  configured on-call groups (``system_settings.break_glass_groups``) activate immediately.
* **Emergency request** — anyone else files a request that the data owner or a governance
  administrator must approve (never themselves); access starts at approval.

ADMIN and DROP are never available through emergency access.
"""

from __future__ import annotations

import re
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import Conflict, Forbidden, NotFound, PolicyViolation
from app.models import AccessGrant, ApprovalRecord, EmergencyAction, EmergencySession, Employee, GroupMember, SystemSetting
from app.services import audit
from app.services.authz import (
    Principal,
    can_decide_on_database,
    normalise_privileges,
    require_admin,
    require_decision_rights,
    validate_scope,
)
from app.services.clock import business_now
from app.services.common import ADMINS, emp_name, next_id, notify, owners_of, scope_label
from app.services.governance import new_grant, revoke_grant_row

INCIDENT = re.compile(r"^INC-\d{3,}$")
FORBIDDEN_PRIVS = {"ADMIN", "DROP"}
GROUPS_KEY = "break_glass_groups"


def eligible_groups(db: Session) -> list[str]:
    row = db.get(SystemSetting, GROUPS_KEY)
    return list(row.value.get("groups", [])) if row else []


def can_self_activate(db: Session, p: Principal, requester_id: str, database_id: str) -> bool:
    if p.is_admin or database_id in p.owned_db_ids:
        return True
    groups = eligible_groups(db)
    return bool(groups) and bool(
        db.scalar(select(GroupMember.group_id).where(GroupMember.employee_id == requester_id, GroupMember.group_id.in_(groups)))
    )


def _session(db: Session, emergency_id: str) -> EmergencySession:
    em = db.scalar(select(EmergencySession).where(EmergencySession.id == emergency_id).with_for_update())
    if not em:
        raise NotFound("Emergency session not found.")
    return em


def _validate(
    db: Session,
    *,
    requester_id: str,
    database_id: str,
    schema: str | None,
    privileges: list[str],
    reason: str,
    incident_ref: str,
    duration_hours: int,
) -> list[str]:
    req = db.get(Employee, requester_id)
    if not req or req.status != "active" or req.account_type != "human":
        raise PolicyViolation("Emergency access is only available to active named people.")
    validate_scope(db, database_id, schema, None)
    privs = normalise_privileges(privileges)
    if FORBIDDEN_PRIVS & set(privs):
        raise PolicyViolation("ADMIN and DROP cannot be obtained through emergency access.")
    if not INCIDENT.match(incident_ref.strip()):
        raise PolicyViolation("Incident reference must look like INC-1234.")
    if len(reason.strip()) < 20:
        raise PolicyViolation("Explain the emergency (at least 20 characters).")
    if not (1 <= duration_hours <= get_settings().max_break_glass_hours):
        raise PolicyViolation(f"Emergency access lasts 1–{get_settings().max_break_glass_hours} hours.")
    open_one = db.scalar(
        select(EmergencySession.id).where(
            EmergencySession.requester_id == requester_id,
            EmergencySession.database_id == database_id,
            EmergencySession.status.in_(("Active", "Requested")),
        )
    )
    if open_one:
        raise Conflict(f"{open_one} is already open for this database.")
    return privs


def _activate(db: Session, em: EmergencySession, *, actor: str) -> AccessGrant:
    g = new_grant(
        db,
        actor=actor,
        principal_type="employee",
        principal_id=em.requester_id,
        database_id=em.database_id,
        schema=em.schema_name,
        table=None,
        privileges=list(em.privileges),
        expires_hours=em.duration_hours,
        source="emergency",
        emergency_id=em.id,
    )
    # One timestamp for activation and expiry: the 8-hour CHECK constraint compares them exactly.
    em.status, em.activated_at, em.expires_at, em.grant_id = "Active", g.granted_at, g.expires_at, g.id
    return g


def open_emergency(
    db: Session,
    p: Principal,
    *,
    requester_id: str,
    database_id: str,
    schema: str | None,
    privileges: list[str],
    reason: str,
    incident_ref: str,
    duration_hours: int,
) -> EmergencySession:
    if requester_id != p.employee_id and not p.is_admin:
        raise Forbidden("You can only open emergency access for yourself.")
    privs = _validate(
        db,
        requester_id=requester_id,
        database_id=database_id,
        schema=schema,
        privileges=privileges,
        reason=reason,
        incident_ref=incident_ref,
        duration_hours=duration_hours,
    )
    immediate = can_self_activate(db, p, requester_id, database_id)
    now = business_now(db)
    em = EmergencySession(
        id=next_id(db, "seq_emergency", "EMG-{:03d}"),
        requester_id=requester_id,
        activated_by=p.employee_id,
        database_id=database_id,
        schema_name=schema,
        privileges=privs,
        reason=reason.strip(),
        incident_ref=incident_ref.strip(),
        duration_hours=duration_hours,
        requested_at=now,
        status="Requested",
        activation_mode="break_glass" if immediate else "approved",
        review_status="Pending",
    )
    db.add(em)
    db.flush()
    label = scope_label(db, database_id, schema, None)
    recips = [*owners_of(db, database_id), ADMINS]
    if immediate:
        g = _activate(db, em, actor=p.employee_id)
        db.add(
            EmergencyAction(
                emergency_id=em.id,
                at=now,
                by=p.employee_id,
                text=f"Break-glass activated by {p.name} for {emp_name(db, requester_id)} — approval bypassed (eligible responder).",
            )
        )
        audit.record(
            db,
            action="EMERGENCY_ACTIVATED",
            actor_id=p.employee_id,
            employee_id=requester_id,
            resource=label,
            database_id=database_id,
            previous_state="No access",
            new_state=f"{', '.join(g.privileges)} (break-glass, {duration_hours}h)",
            details=f"{em.id} · {em.incident_ref}: {em.reason}",
        )
        notify(
            db,
            recips,
            title="Break-glass access activated",
            body=f"{emp_name(db, requester_id)} activated emergency {', '.join(privs)} on {label} ({em.incident_ref}).",
            severity="critical",
            link="/emergency-access",
        )
    else:
        db.add(
            EmergencyAction(
                emergency_id=em.id,
                at=now,
                by=p.employee_id,
                text="Emergency access requested; awaiting approval by the data owner or a governance administrator.",
            )
        )
        audit.record(
            db,
            action="EMERGENCY_REQUESTED",
            actor_id=p.employee_id,
            employee_id=requester_id,
            resource=label,
            database_id=database_id,
            previous_state="No access",
            new_state=f"Requested: {', '.join(privs)} ({duration_hours}h)",
            details=f"{em.id} · {em.incident_ref}: {em.reason}",
        )
        notify(
            db,
            recips,
            title="Emergency access requested",
            body=f"{emp_name(db, requester_id)} needs {', '.join(privs)} on {label} now ({em.incident_ref}).",
            severity="critical",
            link="/emergency-access",
        )
    db.commit()
    return em


def decide_request(db: Session, p: Principal, emergency_id: str, *, approve: bool, comment: str) -> EmergencySession:
    em = _session(db, emergency_id)
    if em.status != "Requested":
        raise Conflict(f"{em.id} is no longer awaiting approval.", code="already_decided")
    require_decision_rights(db, p, em.requester_id, em.database_id, "emergency request")
    if not approve and len(comment.strip()) < 5:
        raise PolicyViolation("Explain why the emergency request is rejected.")
    now = business_now(db)
    em.approved_by, em.approved_at, em.decision_comment = p.employee_id, now, comment.strip() or None
    db.add(
        ApprovalRecord(
            subject_type="emergency_review",
            subject_id=em.id,
            decision="Approved" if approve else "Rejected",
            decided_by=p.employee_id,
            comment=comment.strip() or None,
            details="emergency activation",
        )
    )
    label = scope_label(db, em.database_id, em.schema_name, None)
    if approve:
        g = _activate(db, em, actor=p.employee_id)
        db.add(
            EmergencyAction(
                emergency_id=em.id, at=now, by=p.employee_id, text=f"Approved by {p.name}; access active for {em.duration_hours}h."
            )
        )
        audit.record(
            db,
            action="EMERGENCY_ACTIVATED",
            actor_id=p.employee_id,
            employee_id=em.requester_id,
            resource=label,
            database_id=em.database_id,
            previous_state="Requested",
            new_state=f"{', '.join(g.privileges)} (approved emergency, {em.duration_hours}h)",
            details=f"{em.id} approved. {comment.strip()}",
        )
    else:
        em.status, em.ended_at = "Rejected", now
        em.review_status = "Completed"  # nothing was granted, so there is nothing to review
        db.add(EmergencyAction(emergency_id=em.id, at=now, by=p.employee_id, text=f"Rejected by {p.name}: {comment.strip()}"))
        audit.record(
            db,
            action="EMERGENCY_REJECTED",
            actor_id=p.employee_id,
            employee_id=em.requester_id,
            resource=label,
            database_id=em.database_id,
            previous_state="Requested",
            new_state="Rejected",
            details=f"{em.id}: {comment.strip()}",
        )
    notify(
        db,
        [em.requester_id],
        title=f"Emergency access {'approved' if approve else 'rejected'}",
        body=f"{em.id} ({em.incident_ref}) was {'approved' if approve else 'rejected'}.",
        severity="success" if approve else "warning",
        link="/emergency-access",
    )
    db.commit()
    return em


def revoke(db: Session, p: Principal, emergency_id: str) -> EmergencySession:
    em = _session(db, emergency_id)
    if em.status not in ("Active", "Requested"):
        raise Conflict(f"{em.id} is not active.")
    if em.requester_id != p.employee_id and not can_decide_on_database(p, em.database_id):
        raise Forbidden("Only the requester, the data owner or a governance administrator can end this session.")
    now = business_now(db)
    was = em.status
    em.status, em.ended_at = "Revoked", now
    db.add(
        EmergencyAction(
            emergency_id=em.id, at=now, by=p.employee_id, text=f"{'Withdrawn' if was == 'Requested' else 'Revoked early'} by {p.name}."
        )
    )
    if was == "Requested":
        em.review_status = "Completed"
        audit.record(
            db,
            action="EMERGENCY_REVOKED",
            actor_id=p.employee_id,
            employee_id=em.requester_id,
            resource=f"{em.id} · {em.incident_ref}",
            database_id=em.database_id,
            previous_state="Requested",
            new_state="Withdrawn",
            details="Emergency request withdrawn before approval.",
        )
    else:
        g = db.scalar(select(AccessGrant).where(AccessGrant.id == em.grant_id).with_for_update()) if em.grant_id else None
        if g:
            revoke_grant_row(db, g, actor=p.employee_id, reason=f"Emergency {em.id} ended early.", action="EMERGENCY_REVOKED")
        notify(
            db,
            [*owners_of(db, em.database_id), ADMINS],
            title="Post-incident review required",
            body=f"{em.id} ({em.incident_ref}) has ended. Complete the mandatory review.",
            severity="warning",
            link="/emergency-access",
            dedupe_key=f"review-required:{em.id}",
        )
    db.commit()
    return em


def log_action(db: Session, p: Principal, emergency_id: str, text_: str) -> EmergencySession:
    em = _session(db, emergency_id)
    if em.status != "Active":
        raise Conflict("Actions can only be recorded while the session is active.")
    if em.requester_id != p.employee_id and not p.is_admin:
        raise Forbidden("Only the session holder or a governance administrator can record actions.")
    if not text_.strip():
        raise PolicyViolation("Describe the action.")
    db.add(EmergencyAction(emergency_id=em.id, at=business_now(db), by=p.employee_id, text=text_.strip()))
    audit.record(
        db,
        action="EMERGENCY_ACTION_LOGGED",
        actor_id=p.employee_id,
        employee_id=em.requester_id,
        resource=f"{em.id} · {em.incident_ref}",
        database_id=em.database_id,
        previous_state="Break-glass active",
        new_state="Action recorded",
        details=text_.strip(),
    )
    db.commit()
    return em


def complete_review(db: Session, p: Principal, emergency_id: str, *, outcome: str, notes: str) -> EmergencySession:
    em = _session(db, emergency_id)
    if em.review_status == "Completed":
        raise Conflict("The review has already been completed.", code="already_decided")
    if em.status in ("Active", "Requested"):
        raise PolicyViolation("Review the session after it has ended.")
    require_decision_rights(db, p, em.requester_id, em.database_id, "break-glass session")
    if outcome not in ("Justified", "Not justified", "Needs follow-up"):
        raise PolicyViolation("Unknown review outcome.")
    if len(notes.strip()) < 15:
        raise PolicyViolation("Review notes must explain the conclusion (at least 15 characters).")
    now = business_now(db)
    em.review_status, em.review_reviewer_id, em.review_completed_at, em.review_outcome, em.review_notes = (
        "Completed",
        p.employee_id,
        now,
        outcome,
        notes.strip(),
    )
    db.add(EmergencyAction(emergency_id=em.id, at=now, by=p.employee_id, text=f"Post-incident review completed: {outcome}."))
    db.add(
        ApprovalRecord(subject_type="emergency_review", subject_id=em.id, decision=outcome, decided_by=p.employee_id, comment=notes.strip())
    )
    audit.record(
        db,
        action="EMERGENCY_REVIEWED",
        actor_id=p.employee_id,
        employee_id=em.requester_id,
        resource=f"{em.id} · {em.incident_ref}",
        database_id=em.database_id,
        previous_state="Review pending",
        new_state=f"Reviewed: {outcome}",
        details=notes.strip(),
    )
    if outcome != "Justified":
        notify(
            db,
            [ADMINS],
            title=f"Break-glass review: {outcome}",
            body=f"{em.id} ({em.incident_ref}) for {emp_name(db, em.requester_id)} was marked “{outcome}”.",
            severity="critical" if outcome == "Not justified" else "warning",
            link="/emergency-access",
        )
    db.commit()
    return em


def set_eligible_groups(db: Session, p: Principal, groups: list[str]) -> list[str]:
    require_admin(p)
    from app.models import Group

    unknown = [g for g in groups if not db.get(Group, g)]
    if unknown:
        raise PolicyViolation(f"Unknown group(s): {', '.join(unknown)}.")
    before = eligible_groups(db)
    row = db.get(SystemSetting, GROUPS_KEY)
    value = {"groups": sorted(set(groups))}
    if row:
        row.value, row.updated_by = value, p.employee_id
    else:
        db.add(SystemSetting(key=GROUPS_KEY, value=value, updated_by=p.employee_id))
    audit.record(
        db,
        action="SECURITY_SETTING_CHANGED",
        actor_id=p.employee_id,
        resource="Break-glass eligible groups",
        previous_state=", ".join(before) or "none",
        new_state=", ".join(value["groups"]) or "none",
        details="Groups whose members may activate break-glass without prior approval.",
    )
    db.commit()
    return value["groups"]


__all__ = [
    "open_emergency",
    "decide_request",
    "revoke",
    "log_action",
    "complete_review",
    "set_eligible_groups",
    "eligible_groups",
    "timedelta",
]
