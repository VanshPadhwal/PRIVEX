"""Audit chain, connector configuration, connector operations, settings and job runs."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import IdStr, in_check

CONNECTION_STATUSES = ("untested", "ok", "failed", "disabled")
CONNECTOR_MODES = ("read_only", "managed")
OPERATION_STATUSES = ("planned", "approved", "rejected", "executing", "executed", "verified", "failed", "cancelled")


class AuditEvent(TenantMixin, Base):
    """Append-only, hash-chained audit event.

    ``hash = sha256(canonical_json(event fields) || prev_hash)``. UPDATE and DELETE are rejected by a
    database trigger (see the initial migration). Timestamps are assigned by the server.
    """

    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_events_ts", "ts"),
        Index("ix_audit_events_actor", "actor_id"),
        Index("ix_audit_events_db", "database_id"),
        UniqueConstraint("org_id", "id", name="uq_audit_events_org_event_id"),
        UniqueConstraint("org_id", "org_seq", name="uq_audit_events_org_seq"),
    )
    # Global insertion order (from a sequence; gaps are harmless). Chains are per organisation.
    seq: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    # Position in the organisation's own chain, contiguous from 1 (NULL for pre-tenancy events,
    # whose position is their global seq: see app.services.audit.verify_chain).
    org_seq: Mapped[int | None] = mapped_column(BigInteger)
    # 1 = pre-tenancy hash (no org fields), 2 = hash also covers org_id and org_seq.
    hash_version: Mapped[int] = mapped_column(SmallInteger, default=2, server_default="2")
    id: Mapped[str] = mapped_column(String(32))
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # Simulated "business time" in demo mode; equals ts otherwise.
    effective_ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    actor_id: Mapped[str] = mapped_column(String(32))  # employee id, 'system' or 'anonymous'
    action: Mapped[str] = mapped_column(String(48))
    employee_id: Mapped[str | None] = mapped_column(String(32))
    resource: Mapped[str] = mapped_column(Text, default="", server_default="")
    database_id: Mapped[str | None] = mapped_column(String(32))
    previous_state: Mapped[str] = mapped_column(Text, default="", server_default="")
    new_state: Mapped[str] = mapped_column(Text, default="", server_default="")
    details: Mapped[str] = mapped_column(Text, default="", server_default="")
    ip: Mapped[str | None] = mapped_column(String(64))
    request_id: Mapped[str | None] = mapped_column(String(64))
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64), unique=True)


class DbConnection(TenantMixin, TimestampMixin, Base):
    """How PRIVEX reaches a governed database. The secret (password / DSN) is encrypted at rest."""

    __tablename__ = "db_connections"
    __table_args__ = (
        in_check("status", CONNECTION_STATUSES, "status_valid"),
        in_check("mode", CONNECTOR_MODES, "mode_valid"),
        CheckConstraint("port BETWEEN 1 AND 65535", name="port_range"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="CASCADE"), unique=True)
    adapter: Mapped[str] = mapped_column(String(32))
    host: Mapped[str] = mapped_column(String(255))
    port: Mapped[int] = mapped_column(Integer)
    dbname: Mapped[str] = mapped_column(String(128))
    username: Mapped[str] = mapped_column(String(128))
    secret_ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    ssl_mode: Mapped[str] = mapped_column(String(16), default="prefer", server_default="prefer")
    mode: Mapped[str] = mapped_column(String(16), default="read_only", server_default="read_only")
    status: Mapped[str] = mapped_column(String(16), default="untested", server_default="untested")
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    server_version: Mapped[str | None] = mapped_column(String(200))
    created_by: Mapped[str] = mapped_column(String(32))


class ConnectorOperation(TenantMixin, TimestampMixin, Base):
    """A permission change against a real database: generated → previewed → approved → executed → verified."""

    __tablename__ = "connector_operations"
    __table_args__ = (
        in_check("status", OPERATION_STATUSES, "status_valid"),
        in_check("kind", ("grant", "revoke"), "kind_valid"),
        CheckConstraint("approved_by IS NULL OR approved_by <> requested_by", name="no_self_approval"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    connection_id: Mapped[int] = mapped_column(ForeignKey("db_connections.id", ondelete="RESTRICT"), index=True)
    grant_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("access_grants.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(16))
    target_role: Mapped[str] = mapped_column(String(128))
    spec: Mapped[dict] = mapped_column(JSONB)
    statements: Mapped[list] = mapped_column(JSONB)
    high_risk: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    status: Mapped[str] = mapped_column(String(16), default="planned", server_default="planned")
    requested_by: Mapped[str] = mapped_column(String(32))
    approved_by: Mapped[str | None] = mapped_column(String(32))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    executed_by: Mapped[str | None] = mapped_column(String(32))
    executed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result: Mapped[dict | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)


class SystemSetting(Base):
    """Per-organisation setting (demo clock, emergency groups, ...). Row-level secured like tenant tables."""

    __tablename__ = "system_settings"
    org_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("organizations.id", ondelete="RESTRICT"), primary_key=True, server_default=text("privex_current_org()")
    )
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    updated_by: Mapped[str | None] = mapped_column(String(32))


class JobRun(Base):
    """History of background job executions (observability, not control flow)."""

    __tablename__ = "job_runs"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    job: Mapped[str] = mapped_column(String(64), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ok: Mapped[bool | None] = mapped_column(Boolean)
    changed: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    error: Mapped[str | None] = mapped_column(Text)
