"""Registered background jobs. Each takes a session, returns the number of rows it changed, and is
idempotent: it selects work by state and changes it with that state as a predicate, so a retry (or a
second runner) finds nothing left to do. The scheduler commits each job in its own transaction."""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import delete, or_
from sqlalchemy.orm import Session

from app.jobs.scheduler import JobFn
from app.services import lifecycle
from app.services.clock import utcnow


def _risk_reassessment(db: Session) -> int:
    from app.services.risk import reconcile_hook

    return reconcile_hook(db)


def _expiry_revocation(db: Session) -> int:
    from app.services.connectors import revoke_expired_grants

    return revoke_expired_grants(db)


def _destination_backfill(db: Session) -> int:
    from app.services.destinations import backfill_pending

    return backfill_pending(db)


def _housekeeping(db: Session) -> int:
    """Prune authentication bookkeeping (never audit events)."""
    from app.models import AuthSession, AuthToken, LoginAttempt

    now = utcnow()
    n = db.execute(delete(LoginAttempt).where(LoginAttempt.at < now - timedelta(days=30))).rowcount or 0
    n += (
        db.execute(
            delete(AuthSession).where(
                or_(AuthSession.expires_at < now - timedelta(days=7), AuthSession.revoked_at < now - timedelta(days=7))
            )
        ).rowcount
        or 0
    )
    n += (
        db.execute(
            delete(AuthToken).where(or_(AuthToken.expires_at < now - timedelta(days=7), AuthToken.used_at < now - timedelta(days=7)))
        ).rowcount
        or 0
    )
    return n


JOBS: dict[str, JobFn] = {
    "grant_expiry": lifecycle.process_expiry,
    "emergency_expiry": lifecycle.process_emergency_expiry,
    # After expiry: remove expired grants from managed databases and verify (Phase 12).
    # Strict destination approval: pending requests for connections saved before it existed.
    "destination_backfill": _destination_backfill,
    "expiry_revocation": _expiry_revocation,
    "request_sla": lifecycle.process_request_sla,
    "review_deadlines": lifecycle.process_review_deadlines,
    "risk_reassessment": _risk_reassessment,
    "housekeeping": _housekeeping,
}
