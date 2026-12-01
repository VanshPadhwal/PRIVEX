"""Risk findings, review campaigns, emergency (break-glass) sessions and notifications."""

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
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import IdStr, PrivilegeArray, in_check, privileges_check

RISK_TYPES = (
    "dormant_account",
    "excessive_privilege",
    "unused_permission",
    "shared_credentials",
    "former_employee",
    "long_running_temporary",
    "conflicting_permissions",
    "sensitive_exposure",
    "unusual_access",
    # Server-only rules added in Phase 5
    "privilege_escalation",
    "expired_access",
    "emergency_review_overdue",
    # Phase 12: an expired grant whose database privilege PRIVEX could not revoke
    "revocation_failed",
)
SEVERITIES = ("Critical", "High", "Medium", "Low")
FINDING_STATUSES = ("Open", "Investigating", "Remediated", "Risk Accepted", "False Positive")
REVIEW_DECISIONS = ("keep", "revoke", "modify")
REVIEW_ORIGINS = ("direct", "group", "role")
EMERGENCY_STATUSES = ("Requested", "Active", "Expired", "Revoked", "Rejected")
EMERGENCY_REVIEW = ("Pending", "Completed")
EMERGENCY_OUTCOMES = ("Justified", "Not justified", "Needs follow-up")
NOTIFICATION_SEVERITIES = ("info", "success", "warning", "critical")


class RiskFinding(TenantMixin, TimestampMixin, Base):
    __tablename__ = "risk_findings"
    __table_args__ = (
        in_check("type", RISK_TYPES, "type_valid"),
        in_check("severity", SEVERITIES, "severity_valid"),
        in_check("status", FINDING_STATUSES, "status_valid"),
        Index("ix_risk_findings_open", "severity", postgresql_where="status IN ('Open','Investigating')"),
        UniqueConstraint("org_id", "key", name="uq_risk_findings_org_key"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    # Deterministic detection key (type + subject). One finding per key; re-detection reopens it.
    key: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(32))
    severity: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(Text)
    employee_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="SET NULL"), index=True)
    database_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="SET NULL"))
    group_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("groups.id", ondelete="SET NULL"))
    resource: Mapped[str] = mapped_column(Text, default="", server_default="")
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    evidence: Mapped[list[str]] = mapped_column(PrivilegeArray, default=list, server_default=text("'{}'::text[]"))
    explanation: Mapped[str] = mapped_column(Text, default="", server_default="")
    remediation: Mapped[str] = mapped_column(Text, default="", server_default="")
    status: Mapped[str] = mapped_column(String(24), default="Open", server_default="Open")
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[str | None] = mapped_column(String(32))
    resolution: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[list[RiskFindingNote]] = relationship(cascade="all, delete-orphan", order_by="RiskFindingNote.at")
    grant_links: Mapped[list[RiskFindingGrant]] = relationship(cascade="all, delete-orphan")


class RiskFindingGrant(TenantMixin, Base):
    __tablename__ = "risk_finding_grants"
    finding_id: Mapped[str] = mapped_column(IdStr, ForeignKey("risk_findings.id", ondelete="CASCADE"), primary_key=True)
    grant_id: Mapped[str] = mapped_column(IdStr, ForeignKey("access_grants.id", ondelete="CASCADE"), primary_key=True)


class RiskFindingNote(TenantMixin, Base):
    __tablename__ = "risk_finding_notes"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    finding_id: Mapped[str] = mapped_column(IdStr, ForeignKey("risk_findings.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    by: Mapped[str] = mapped_column(String(32))
    text: Mapped[str] = mapped_column(Text)


class RiskFindingHistory(TenantMixin, Base):
    """Every status or severity change of a finding (risk history)."""

    __tablename__ = "risk_finding_history"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    finding_id: Mapped[str] = mapped_column(IdStr, ForeignKey("risk_findings.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actor: Mapped[str] = mapped_column(String(32))
    from_status: Mapped[str | None] = mapped_column(String(24))
    to_status: Mapped[str] = mapped_column(String(24))
    severity: Mapped[str] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(Text)


class RiskRemediation(TenantMixin, Base):
    """A remediation applied to a finding (which option, by whom, which grants it changed)."""

    __tablename__ = "risk_remediations"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    finding_id: Mapped[str] = mapped_column(IdStr, ForeignKey("risk_findings.id", ondelete="CASCADE"), index=True)
    option_id: Mapped[str] = mapped_column(String(64))
    label: Mapped[str] = mapped_column(Text)
    applied_by: Mapped[str] = mapped_column(String(32))
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    summary: Mapped[str] = mapped_column(Text, default="", server_default="")


class ReviewCampaign(TenantMixin, TimestampMixin, Base):
    __tablename__ = "review_campaigns"
    __table_args__ = (in_check("status", ("Active", "Completed"), "status_valid"),)
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    reviewer_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="RESTRICT"), index=True)
    created_by: Mapped[str] = mapped_column(String(32))
    deadline: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), default="Active", server_default="Active")
    deadline_notified: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    items: Mapped[list[ReviewItem]] = relationship(cascade="all, delete-orphan", order_by="ReviewItem.position")


class ReviewItem(TenantMixin, Base):
    __tablename__ = "review_items"
    __table_args__ = (
        in_check("origin", REVIEW_ORIGINS, "origin_valid"),
        in_check("decision", REVIEW_DECISIONS, "decision_valid"),
        privileges_check(),
        privileges_check("modified_privileges", "modified_privileges_valid", allow_empty=True),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    campaign_id: Mapped[str] = mapped_column(IdStr, ForeignKey("review_campaigns.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    employee_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="CASCADE"))
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="CASCADE"))
    schema_name: Mapped[str | None] = mapped_column(String(128))
    table_name: Mapped[str | None] = mapped_column(String(128))
    privileges: Mapped[list[str]] = mapped_column(PrivilegeArray)
    grant_id: Mapped[str] = mapped_column(IdStr, ForeignKey("access_grants.id", ondelete="CASCADE"))
    origin: Mapped[str] = mapped_column(String(16))
    via_id: Mapped[str | None] = mapped_column(String(32))
    via_label: Mapped[str] = mapped_column(Text, default="", server_default="")
    decision: Mapped[str | None] = mapped_column(String(16))
    modified_privileges: Mapped[list[str] | None] = mapped_column(PrivilegeArray)
    comment: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_by: Mapped[str | None] = mapped_column(String(32))


class EmergencySession(TenantMixin, TimestampMixin, Base):
    """Break-glass access. Hard maximum duration is enforced by a check constraint as well as the service."""

    __tablename__ = "emergency_sessions"
    __table_args__ = (
        in_check("status", EMERGENCY_STATUSES, "status_valid"),
        in_check("review_status", EMERGENCY_REVIEW, "review_status_valid"),
        in_check("review_outcome", EMERGENCY_OUTCOMES, "review_outcome_valid"),
        privileges_check(),
        CheckConstraint("duration_hours BETWEEN 1 AND 8", name="duration_max_8h"),
        CheckConstraint("expires_at <= activated_at + interval '8 hours'", name="expiry_within_8h"),
        CheckConstraint("char_length(reason) >= 20", name="reason_length"),
        CheckConstraint("review_reviewer_id IS NULL OR review_reviewer_id <> requester_id", name="no_self_review"),
        CheckConstraint("approved_by IS NULL OR approved_by <> requester_id", name="no_self_approval"),
        in_check("activation_mode", ("break_glass", "approved"), "activation_mode_valid"),
        # Once a session has been active it must have an activation and an expiry time.
        CheckConstraint(
            "status IN ('Requested', 'Rejected') OR (activated_at IS NOT NULL AND expires_at IS NOT NULL)", name="active_has_times"
        ),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    requester_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="RESTRICT"), index=True)
    activated_by: Mapped[str] = mapped_column(String(32))
    database_id: Mapped[str] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="RESTRICT"))
    schema_name: Mapped[str | None] = mapped_column(String(128))
    privileges: Mapped[list[str]] = mapped_column(PrivilegeArray)
    reason: Mapped[str] = mapped_column(Text)
    incident_ref: Mapped[str] = mapped_column(String(64))
    duration_hours: Mapped[int] = mapped_column(Integer)
    # "break_glass" = eligible responder activated immediately; "approved" = activated after an approval.
    activation_mode: Mapped[str] = mapped_column(String(16), default="break_glass", server_default="break_glass")
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    approved_by: Mapped[str | None] = mapped_column(String(32))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_comment: Mapped[str | None] = mapped_column(Text)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), default="Active", server_default="Active")
    grant_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("access_grants.id", ondelete="SET NULL"))
    review_status: Mapped[str] = mapped_column(String(16), default="Pending", server_default="Pending")
    review_reviewer_id: Mapped[str | None] = mapped_column(String(32))
    review_completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_outcome: Mapped[str | None] = mapped_column(String(24))
    review_notes: Mapped[str | None] = mapped_column(Text)
    actions: Mapped[list[EmergencyAction]] = relationship(cascade="all, delete-orphan", order_by="EmergencyAction.at")


class EmergencyAction(TenantMixin, Base):
    __tablename__ = "emergency_actions"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    emergency_id: Mapped[str] = mapped_column(IdStr, ForeignKey("emergency_sessions.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    by: Mapped[str] = mapped_column(String(32))
    text: Mapped[str] = mapped_column(Text)


class Notification(TenantMixin, Base):
    """Per-recipient notification. ``recipient_id`` NULL means visible to governance administrators."""

    __tablename__ = "notifications"
    __table_args__ = (
        in_check("severity", NOTIFICATION_SEVERITIES, "severity_valid"),
        Index("ix_notifications_recipient_unread", "recipient_id", "read"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    recipient_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="CASCADE"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="", server_default="")
    severity: Mapped[str] = mapped_column(String(16), default="info", server_default="info")
    link: Mapped[str | None] = mapped_column(String(300))
    read: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # Idempotency key for job-generated notifications (e.g. "expiry-warning:A27").
    dedupe_key: Mapped[str | None] = mapped_column(String(120))
    __mapper_args__ = {"eager_defaults": True}


class DismissedRecommendation(TenantMixin, Base):
    __tablename__ = "dismissed_recommendations"
    __table_args__ = (UniqueConstraint("org_id", "recommendation_key", name="uq_dismissed_recommendations_org_key"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    recommendation_key: Mapped[str] = mapped_column(String(200))
    dismissed_by: Mapped[str] = mapped_column(String(32))
    dismissed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
