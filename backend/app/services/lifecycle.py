"""Time-driven lifecycle (port of ``processTime``): expiry warnings, expirations, emergency expiry,
request SLA expiry and review deadlines.

Every step selects rows by state and changes them with that state as a predicate, so running it
twice — or from two processes — has no additional effect (idempotent, safe to retry).
"""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AccessGrant, AccessRequest, EmergencyAction, EmergencySession, ReviewCampaign, ReviewItem
from app.services import audit
from app.services.clock import business_now
from app.services.common import ADMINS, emp_name, notify, owners_of, scope_label
from app.services.org_policy import effective_policy


def _warning_window(g: AccessGrant) -> timedelta:
    """Warn when min(24h, half the grant's window) remains, so short grants are not warned at activation."""
    total = (g.expires_at - g.granted_at) if g.expires_at else timedelta(0)
    return min(timedelta(hours=24), total / 2)


def process_expiry(db: Session) -> int:
    now = business_now(db)
    changed = 0
    rows = db.scalars(
        select(AccessGrant).where(AccessGrant.status == "active", AccessGrant.expires_at.is_not(None)).with_for_update(skip_locked=True)
    ).all()
    for g in rows:
        label = scope_label(db, g.database_id, g.schema_name, g.table_name)
        who = emp_name(db, g.principal_id) if g.principal_type == "employee" else g.principal_id
        holder = [g.principal_id] if g.principal_type == "employee" else []
        if g.expires_at <= now:
            g.status = "expired"
            changed += 1
            audit.record(
                db,
                action="EMERGENCY_EXPIRED" if g.source == "emergency" else "ACCESS_EXPIRED",
                actor_id="system",
                employee_id=holder[0] if holder else None,
                resource=label,
                database_id=g.database_id,
                previous_state=f"{', '.join(g.privileges)} (temporary)",
                new_state="Expired",
                details=f"Temporary grant {g.id} reached its expiry time and was removed automatically.",
            )
            notify(
                db,
                [*holder, ADMINS],
                title="Temporary access expired",
                body=f"{who}: {', '.join(g.privileges)} on {label} has expired.",
                link="/temporary-access",
                dedupe_key=f"expired:{g.id}",
            )
            em = db.scalar(
                select(EmergencySession).where(EmergencySession.grant_id == g.id, EmergencySession.status == "Active").with_for_update()
            )
            if em:
                em.status, em.ended_at = "Expired", now
                db.add(EmergencyAction(emergency_id=em.id, at=now, by="system", text="Grant expired automatically."))
                notify(
                    db,
                    [*owners_of(db, em.database_id), ADMINS],
                    title="Post-incident review required",
                    body=f"{em.id} ({em.incident_ref}) has ended. Complete the mandatory review.",
                    severity="warning",
                    link="/emergency-access",
                    dedupe_key=f"review-required:{em.id}",
                )
        elif not g.expiry_warned and g.expires_at - now <= _warning_window(g):
            g.expiry_warned = True
            changed += 1
            audit.record(
                db,
                action="EXPIRY_WARNING",
                actor_id="system",
                employee_id=holder[0] if holder else None,
                resource=label,
                database_id=g.database_id,
                previous_state="Active",
                new_state="Expiry warning issued",
                details=f"Expiry warning sent for {g.id}.",
            )
            notify(
                db,
                [*holder, ADMINS],
                title="Access expiring soon",
                body=f"{who}: {', '.join(g.privileges)} on {label} expires {g.expires_at:%Y-%m-%d %H:%M} UTC.",
                severity="warning",
                link="/temporary-access",
                dedupe_key=f"warn:{g.id}:{g.expires_at.isoformat()}",
            )
    return changed


def process_emergency_expiry(db: Session) -> int:
    """Safety net: an active session past its expiry is closed even if its grant row was altered."""
    now = business_now(db)
    changed = 0
    for em in db.scalars(
        select(EmergencySession)
        .where(EmergencySession.status == "Active", EmergencySession.expires_at <= now)
        .with_for_update(skip_locked=True)
    ):
        em.status, em.ended_at = "Expired", now
        if em.grant_id:
            g = db.scalar(select(AccessGrant).where(AccessGrant.id == em.grant_id, AccessGrant.status == "active").with_for_update())
            if g:
                g.status = "expired"
        db.add(EmergencyAction(emergency_id=em.id, at=now, by="system", text="Session expired automatically."))
        audit.record(
            db,
            action="EMERGENCY_EXPIRED",
            actor_id="system",
            employee_id=em.requester_id,
            resource=f"{em.id} · {em.incident_ref}",
            database_id=em.database_id,
            previous_state="Active",
            new_state="Expired",
            details=f"{em.id} reached its {em.duration_hours}h limit.",
        )
        notify(
            db,
            [*owners_of(db, em.database_id), ADMINS],
            title="Post-incident review required",
            body=f"{em.id} ({em.incident_ref}) has ended. Complete the mandatory review.",
            severity="warning",
            link="/emergency-access",
            dedupe_key=f"review-required:{em.id}",
        )
        changed += 1
    return changed


def process_request_sla(db: Session) -> int:
    days = effective_policy(db).request_sla_days
    now = business_now(db)
    changed = 0
    for r in db.scalars(
        select(AccessRequest)
        .where(AccessRequest.status == "Pending", AccessRequest.submitted_at < now - timedelta(days=days))
        .with_for_update(skip_locked=True)
    ):
        r.status, r.decided_at = "Expired", now
        r.comment = f"Expired after {days} days without an approver decision."
        audit.record(
            db,
            action="REQUEST_EXPIRED",
            actor_id="system",
            employee_id=r.requester_id,
            resource=scope_label(db, r.database_id, r.schema_name, r.table_name),
            database_id=r.database_id,
            previous_state="Pending",
            new_state="Expired",
            details=f"{r.id} exceeded the {days}-day approval SLA.",
        )
        notify(
            db,
            [r.requester_id],
            title="Request expired",
            body=f"{r.id} expired without a decision. Submit a new request if access is still needed.",
            severity="warning",
            link="/access-requests",
            dedupe_key=f"req-expired:{r.id}",
        )
        changed += 1
    return changed


def process_review_deadlines(db: Session) -> int:
    now = business_now(db)
    changed = 0
    for c in db.scalars(
        select(ReviewCampaign)
        .where(ReviewCampaign.status == "Active", ReviewCampaign.deadline_notified.is_(False))
        .with_for_update(skip_locked=True)
    ):
        remaining = c.deadline - now
        open_items = len(
            [i for i in db.scalars(select(ReviewItem.id).where(ReviewItem.campaign_id == c.id, ReviewItem.decision.is_(None)))]
        )
        if not open_items:
            continue
        if remaining <= timedelta(hours=48):
            overdue = remaining <= timedelta(0)
            c.deadline_notified = overdue
            title = "Access review overdue" if overdue else "Access review due soon"
            notify(
                db,
                [c.reviewer_id, *([ADMINS] if overdue else [])],
                title=title,
                body=f"“{c.name}” has {open_items} undecided item(s); deadline {c.deadline:%Y-%m-%d}.",
                severity="critical" if overdue else "warning",
                link="/access-reviews",
                dedupe_key=f"review-{'overdue' if overdue else 'due'}:{c.id}",
            )
            if overdue:
                audit.record(
                    db,
                    action="REVIEW_OVERDUE",
                    actor_id="system",
                    resource=c.name,
                    previous_state="Active",
                    new_state=f"Overdue · {open_items} open",
                    details=f"{c.id} passed its deadline.",
                )
            changed += 1
    return changed


def process_time(db: Session) -> int:
    """Run every time-based step (used after changes and by the scheduler)."""
    return process_expiry(db) + process_emergency_expiry(db) + process_request_sla(db) + process_review_deadlines(db)
