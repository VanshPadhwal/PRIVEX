"""Organisations (tenants) and organisation-defined custom roles."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.rbac import PERMISSIONS
from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import PrivilegeArray, in_check

ORG_STATUSES = ("active", "suspended", "pending_deletion")
PLANS = ("starter", "professional", "business", "enterprise")


class Organization(TimestampMixin, Base):
    """A customer workspace. Platform table: not row-level secured, never listed to tenants.

    ``status``: ``suspended`` (by the platform operator) and ``pending_deletion`` (requested by the
    owner) both block sign-in and API use. Data is kept until ``retention_until`` and then purged
    by the operator (``privex org purge``), never automatically by a request.
    """

    __tablename__ = "organizations"
    __table_args__ = (
        in_check("status", ORG_STATUSES, "status_valid"),
        in_check("plan", PLANS, "plan_valid"),
        CheckConstraint("slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'", name="slug_format"),
        CheckConstraint("max_users IS NULL OR max_users > 0", name="max_users_positive"),
        CheckConstraint("max_connections IS NULL OR max_connections >= 0", name="max_connections_nonneg"),
        CheckConstraint("audit_retention_days >= 30", name="retention_min"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    slug: Mapped[str] = mapped_column(String(48), unique=True)
    status: Mapped[str] = mapped_column(String(20), default="active", server_default="active")
    plan: Mapped[str] = mapped_column(String(20), default="starter", server_default="starter")
    # Usage limits (NULL = unlimited). Enforced by the API when members or connections are added.
    max_users: Mapped[int | None] = mapped_column(Integer)
    max_connections: Mapped[int | None] = mapped_column(Integer)
    audit_retention_days: Mapped[int] = mapped_column(Integer, default=365, server_default="365")
    # Tenant settings (validated by app.services.tenancy.OrgSettings before they are stored).
    settings: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))
    status_reason: Mapped[str | None] = mapped_column(Text)
    deletion_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retention_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_demo: Mapped[bool] = mapped_column(default=False, server_default="false")


_PERMS = ", ".join(f"'{p}'" for p in PERMISSIONS)


class OrgRole(TenantMixin, TimestampMixin, Base):
    """A custom role: a named set of permissions defined by one organisation."""

    __tablename__ = "org_roles"
    __table_args__ = (
        UniqueConstraint("org_id", "name", name="uq_org_roles_org_name"),
        CheckConstraint(f"permissions <@ ARRAY[{_PERMS}]::text[] AND NOT ('org.manage' = ANY(permissions))", name="permissions_valid"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    permissions: Mapped[list[str]] = mapped_column(PrivilegeArray, default=list, server_default=text("'{}'::text[]"))
    created_by: Mapped[str] = mapped_column(String(32))
