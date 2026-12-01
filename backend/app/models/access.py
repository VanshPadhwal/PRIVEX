"""Access grants, extensions, access requests and approval records."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import IdStr, PrivilegeArray, in_check, privileges_check

PRINCIPAL_TYPES = ("employee", "group", "role")
GRANT_STATUSES = ("active", "revoked", "expired")
GRANT_SOURCES = ("baseline", "manual", "request", "emergency", "joiner", "migration")
REQUEST_STATUSES = ("Pending", "Approved", "Rejected", "Expired", "Cancelled")
DECISION_STATUSES = ("Pending", "Approved", "Rejected")
APPROVAL_SUBJECTS = ("access_request", "extension", "emergency_review", "connector_operation")


class AccessGrant(TenantMixin, TimestampMixin, Base):
    """A set of privileges on a scope (database, schema or table) given to a person, group or role."""

    __tablename__ = "access_grants"
    __table_args__ = (
        in_check("principal_type", PRINCIPAL_TYPES, "principal_type_valid"),
        in_check("status", GRANT_STATUSES, "status_valid"),
        in_check("source", GRANT_SOURCES, "source_valid"),
        privileges_check(),
        CheckConstraint("table_name IS NULL OR schema_name IS NOT NULL", name="table_needs_schema"),
        CheckConstraint("NOT is_temporary OR expires_at IS NOT NULL", name="temporary_has_expiry"),
        CheckConstraint("status <> 'revoked' OR revoked_at IS NOT NULL", name="revoked_has_time"),
        Index("ix_access_grants_principal", "principal_type", "principal_id"),
        Index("ix_access_grants_active_expiry", "expires_at", postgresql_where="status = 'active'"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    principal_type: Mapped[str] = mapped_column(String(16))
    # Polymorphic reference (employee / group / role id); integrity enforced in the service layer.
    principal_id: Mapped[str] = mapped_column(IdStr)
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="RESTRICT"), index=True)
    schema_name: Mapped[str | None] = mapped_column(String(128))
    table_name: Mapped[str | None] = mapped_column(String(128))
    privileges: Mapped[list[str]] = mapped_column(PrivilegeArray)
    granted_by: Mapped[str] = mapped_column(String(32))  # employee id or 'system'
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_temporary: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    status: Mapped[str] = mapped_column(String(16), default="active", server_default="active", index=True)
    source: Mapped[str] = mapped_column(String(16), default="manual", server_default="manual")
    request_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("access_requests.id", ondelete="SET NULL", use_alter=True))
    emergency_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("emergency_sessions.id", ondelete="SET NULL", use_alter=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    usage_count_30d: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    expiry_warned: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_by: Mapped[str | None] = mapped_column(String(32))
    note: Mapped[str | None] = mapped_column(Text)
    extensions: Mapped[list[GrantExtension]] = relationship(cascade="all, delete-orphan", order_by="GrantExtension.requested_at")


class GrantExtension(TenantMixin, Base):
    __tablename__ = "grant_extensions"
    __table_args__ = (
        in_check("status", DECISION_STATUSES, "status_valid"),
        CheckConstraint("requested_hours > 0 AND requested_hours <= 720", name="hours_range"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    grant_id: Mapped[str] = mapped_column(IdStr, ForeignKey("access_grants.id", ondelete="CASCADE"), index=True)
    requested_hours: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(Text)
    requested_by: Mapped[str] = mapped_column(String(32))
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), default="Pending", server_default="Pending")
    decided_by: Mapped[str | None] = mapped_column(String(32))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AccessRequest(TenantMixin, TimestampMixin, Base):
    __tablename__ = "access_requests"
    __table_args__ = (
        in_check("status", REQUEST_STATUSES, "status_valid"),
        privileges_check(),
        CheckConstraint("duration_hours IS NULL OR duration_hours > 0", name="duration_positive"),
        CheckConstraint("char_length(justification) >= 20", name="justification_length"),
        CheckConstraint("table_name IS NULL OR schema_name IS NOT NULL", name="table_needs_schema"),
        # A pending request has no decision yet; a decided one records who and when.
        CheckConstraint(
            "(status IN ('Pending','Cancelled','Expired')) OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)", name="decision_recorded"
        ),
        CheckConstraint("decided_by IS NULL OR decided_by <> requester_id OR status IN ('Cancelled','Expired')", name="no_self_approval"),
        Index("ix_access_requests_pending", "database_id", postgresql_where="status = 'Pending'"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    requester_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="RESTRICT"), index=True)
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="RESTRICT"))
    schema_name: Mapped[str | None] = mapped_column(String(128))
    table_name: Mapped[str | None] = mapped_column(String(128))
    privileges: Mapped[list[str]] = mapped_column(PrivilegeArray)
    duration_hours: Mapped[int | None] = mapped_column(Integer)
    justification: Mapped[str] = mapped_column(Text)
    ticket_ref: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), default="Pending", server_default="Pending", index=True)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    submitted_by: Mapped[str] = mapped_column(String(32))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_by: Mapped[str | None] = mapped_column(String(32))
    comment: Mapped[str | None] = mapped_column(Text)
    grant_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("access_grants.id", ondelete="SET NULL", use_alter=True))
    # Optimistic concurrency: two approvers deciding at once cannot both succeed.
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    # Distinct approvers needed (organisation approval policy, fixed when the request is submitted).
    approvals_required: Mapped[int] = mapped_column(Integer, default=1, server_default="1")


class ApprovalRecord(TenantMixin, Base):
    """Immutable record of every decision (requests, extensions, emergency reviews, connector operations)."""

    __tablename__ = "approval_records"
    __table_args__ = (
        in_check("subject_type", APPROVAL_SUBJECTS, "subject_type_valid"),
        Index("ix_approval_records_subject", "subject_type", "subject_id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    subject_type: Mapped[str] = mapped_column(String(32))
    subject_id: Mapped[str] = mapped_column(String(32))
    decision: Mapped[str] = mapped_column(String(32))
    decided_by: Mapped[str] = mapped_column(String(32))
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    comment: Mapped[str | None] = mapped_column(Text)
    details: Mapped[str | None] = mapped_column(Text)
