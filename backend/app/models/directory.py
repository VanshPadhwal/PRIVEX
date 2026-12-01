"""Organisation directory: departments, employees (people and non-human accounts), teams and roles."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import IdStr, in_check

EMPLOYEE_STATUSES = ("active", "suspended", "terminated")
ACCOUNT_TYPES = ("human", "shared", "service")
ROLE_KINDS = ("business", "database", "administrative")


class Department(TenantMixin, TimestampMixin, Base):
    __tablename__ = "departments"
    __table_args__ = (
        UniqueConstraint("org_id", "name", name="uq_departments_org_name"),
        UniqueConstraint("org_id", "code", name="uq_departments_org_code"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    code: Mapped[str] = mapped_column(String(16))
    # Head of department; nullable + deferred FK because employees reference departments too.
    head_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("employees.id", use_alter=True, ondelete="SET NULL"))
    cost_center: Mapped[str] = mapped_column(String(32), default="", server_default="")
    description: Mapped[str] = mapped_column(Text, default="", server_default="")


class DepartmentBaselineGroup(TenantMixin, Base):
    """Groups every member of a department receives on joining (Joiner baseline)."""

    __tablename__ = "department_baseline_groups"
    department_id: Mapped[str] = mapped_column(IdStr, ForeignKey("departments.id", ondelete="CASCADE"), primary_key=True)
    group_id: Mapped[str] = mapped_column(IdStr, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)


class Employee(TenantMixin, TimestampMixin, Base):
    __tablename__ = "employees"
    __table_args__ = (
        in_check("status", EMPLOYEE_STATUSES, "status_valid"),
        in_check("account_type", ACCOUNT_TYPES, "account_type_valid"),
        UniqueConstraint("org_id", "email", name="uq_employees_org_email"),
    )
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    email: Mapped[str] = mapped_column(String(254))
    title: Mapped[str] = mapped_column(String(160), default="", server_default="")
    department_id: Mapped[str] = mapped_column(IdStr, ForeignKey("departments.id", ondelete="RESTRICT"), index=True)
    manager_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(16), default="active", server_default="active", index=True)
    account_type: Mapped[str] = mapped_column(String(16), default="human", server_default="human")
    location: Mapped[str] = mapped_column(String(120), default="", server_default="")
    hire_date: Mapped[date] = mapped_column(Date)
    termination_date: Mapped[date | None] = mapped_column(Date)
    # Accountable owner of a shared / service account.
    owner_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="SET NULL"))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")

    group_links: Mapped[list[GroupMember]] = relationship(back_populates="employee", cascade="all, delete-orphan")
    role_links: Mapped[list[EmployeeRole]] = relationship(back_populates="employee", cascade="all, delete-orphan")
    activity: Mapped[EmployeeActivity | None] = relationship(back_populates="employee", cascade="all, delete-orphan", uselist=False)


class EmployeeActivity(TenantMixin, Base):
    """Usage telemetry per person. In the demo this is seeded data, not observed activity."""

    __tablename__ = "employee_activity"
    employee_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="CASCADE"), primary_key=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    login_count_30d: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    off_hours_sessions_30d: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    rows_read_30d: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    failed_logins_30d: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    anomaly_acknowledged: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    source: Mapped[str] = mapped_column(String(16), default="demo", server_default="demo")  # 'demo' (seeded) or 'observed'
    employee: Mapped[Employee] = relationship(back_populates="activity")


class Group(TenantMixin, TimestampMixin, Base):
    """A team of people. Groups receive roles and occasionally direct grants."""

    __tablename__ = "groups"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_groups_org_name"),)
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    department_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("departments.id", ondelete="SET NULL"))
    owner_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="SET NULL"))


class GroupMember(TenantMixin, Base):
    __tablename__ = "group_members"
    group_id: Mapped[str] = mapped_column(IdStr, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)
    employee_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="CASCADE"), primary_key=True, index=True)
    employee: Mapped[Employee] = relationship(back_populates="group_links")


class GovernanceRole(TenantMixin, TimestampMixin, Base):
    """A named bundle of grants (business, database or administrative). Distinct from application roles."""

    __tablename__ = "governance_roles"
    __table_args__ = (in_check("kind", ROLE_KINDS, "kind_valid"), UniqueConstraint("org_id", "name", name="uq_governance_roles_org_name"))
    id: Mapped[str] = mapped_column(IdStr, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(16))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    native_name: Mapped[str | None] = mapped_column(String(128))
    database_id: Mapped[str | None] = mapped_column(IdStr, ForeignKey("databases.id", ondelete="SET NULL"))


class RoleParent(TenantMixin, Base):
    """Role nesting: ``role_id`` inherits everything granted to ``parent_role_id``."""

    __tablename__ = "role_parents"
    role_id: Mapped[str] = mapped_column(IdStr, ForeignKey("governance_roles.id", ondelete="CASCADE"), primary_key=True)
    parent_role_id: Mapped[str] = mapped_column(IdStr, ForeignKey("governance_roles.id", ondelete="CASCADE"), primary_key=True)


class GroupRole(TenantMixin, Base):
    __tablename__ = "group_roles"
    group_id: Mapped[str] = mapped_column(IdStr, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)
    role_id: Mapped[str] = mapped_column(IdStr, ForeignKey("governance_roles.id", ondelete="CASCADE"), primary_key=True)


class EmployeeRole(TenantMixin, Base):
    """Role assigned directly to a person (role assignment)."""

    __tablename__ = "employee_roles"
    employee_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="CASCADE"), primary_key=True)
    role_id: Mapped[str] = mapped_column(IdStr, ForeignKey("governance_roles.id", ondelete="CASCADE"), primary_key=True)
    employee: Mapped[Employee] = relationship(back_populates="role_links")


__all__ = [
    "Department",
    "DepartmentBaselineGroup",
    "Employee",
    "EmployeeActivity",
    "Group",
    "GroupMember",
    "GovernanceRole",
    "RoleParent",
    "GroupRole",
    "EmployeeRole",
    "UniqueConstraint",
]
