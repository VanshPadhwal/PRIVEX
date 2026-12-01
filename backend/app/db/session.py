"""Database engine and session factory (SQLAlchemy 2, psycopg 3)."""

from __future__ import annotations

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings


@lru_cache
def get_engine() -> Engine:
    s = get_settings()
    return create_engine(
        s.database_url.get_secret_value(),
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=10,
        # Fail fast instead of hanging requests when PostgreSQL is down or saturated.
        pool_timeout=10,
        connect_args={"connect_timeout": 5, "options": "-c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000"},
        # Never echo SQL with bound values in logs.
        echo=False,
        hide_parameters=True,
    )


@lru_cache
def get_sessionmaker() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one session per request, committed by the service layer."""
    db = get_sessionmaker()()
    try:
        yield db
    finally:
        db.close()


# ---------------------------------------------------------------- tenant context
#
# Every transaction carries the organisation it acts for in the PostgreSQL setting
# ``privex.org_id`` (transaction-local, so it can never leak to the next user of a pooled
# connection). Row-Level Security policies compare each row's ``org_id`` with it.

TENANT_KEY = "privex_org_id"


def set_tenant(db: Session, org_id: int | None) -> None:
    """Bind ``db`` to one organisation (or none) for this and every later transaction."""
    if org_id is not None and (not isinstance(org_id, int) or isinstance(org_id, bool) or org_id <= 0):
        raise ValueError("invalid organisation id")
    db.info[TENANT_KEY] = org_id
    if db.in_transaction():
        db.execute(text("SELECT set_config('privex.org_id', :v, true)"), {"v": str(org_id) if org_id else ""})


def current_org(db: Session) -> int | None:
    return db.info.get(TENANT_KEY)


def require_org(db: Session) -> int:
    org = current_org(db)
    if org is None:
        raise RuntimeError("no tenant context on this session")
    return org


@event.listens_for(Session, "after_begin")
def _apply_tenant(session: Session, _transaction, connection) -> None:  # type: ignore[no-untyped-def]
    org = session.info.get(TENANT_KEY)
    connection.execute(text("SELECT set_config('privex.org_id', :v, true)"), {"v": str(org) if org else ""})
