"""Small helpers shared by the governance services: ids, labels, notifications."""

from __future__ import annotations

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import DatabaseAsset, DatabaseOwner, Employee, Notification
from app.services.clock import business_now


def next_id(db: Session, sequence: str, fmt: str) -> str:
    n = db.execute(text(f"SELECT nextval('{sequence}')")).scalar()  # sequence names are constants, never user input
    return fmt.format(n)


def db_name(db: Session, database_id: str) -> str:
    asset = db.get(DatabaseAsset, database_id)
    return asset.name if asset else database_id


def scope_label(db: Session, database_id: str, schema: str | None, table: str | None) -> str:
    name = db_name(db, database_id)
    if not schema:
        return f"{name} (entire database)"
    if not table:
        return f"{name} › {schema}.*"
    return f"{name} › {schema}.{table}"


def emp_name(db: Session, emp_id: str | None) -> str:
    if not emp_id:
        return "—"
    if emp_id == "system":
        return "PRIVEX System"
    e = db.get(Employee, emp_id)
    return e.name if e else emp_id


def owners_of(db: Session, database_id: str) -> list[str]:
    return list(db.scalars(select(DatabaseOwner.employee_id).where(DatabaseOwner.database_id == database_id)))


ADMINS = None  # recipient_id NULL → visible to governance administrators


def notify(
    db: Session,
    recipients: list[str | None],
    *,
    title: str,
    body: str,
    severity: str = "info",
    link: str | None = None,
    dedupe_key: str | None = None,
) -> int:
    """Create one notification per distinct recipient (``None`` = governance administrators).

    With a ``dedupe_key`` the same notification is never created twice for a recipient, so jobs
    can retry safely.
    """
    created = 0
    for r in dict.fromkeys(recipients):
        if dedupe_key:
            q = select(Notification.id).where(Notification.dedupe_key == dedupe_key)
            q = q.where(Notification.recipient_id.is_(None)) if r is None else q.where(Notification.recipient_id == r)
            if db.scalar(q):
                continue
        db.add(
            Notification(
                id=next_id(db, "seq_notification", "NTF-{}"),
                recipient_id=r,
                at=business_now(db),
                title=title[:200],
                body=body,
                severity=severity,
                link=link,
                read=False,
                dedupe_key=dedupe_key,
            )
        )
        created += 1
    db.flush()
    return created
