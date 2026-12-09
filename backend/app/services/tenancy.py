"""Organisations (tenants): registration, settings, members, invitations, custom roles, suspension
and deletion with retention.

Every function here except ``register_organization`` and the platform-operator helpers runs inside
the caller's tenant context; Row-Level Security limits all reads and writes to that organisation.
"""

from __future__ import annotations

import ipaddress
import re
from datetime import date, timedelta
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import Conflict, NotFound, PolicyViolation
from app.core.rbac import BUILTIN_ROLES, PERMISSIONS, validate_permissions
from app.db.session import require_org, set_tenant
from app.models import AuthSession, DbConnection, Department, Employee, Organization, OrgRole, UserAccount
from app.services import audit
from app.services import auth as auth_svc
from app.services.authz import Principal
from app.services.clock import utcnow

SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$")
RESERVED_SLUGS = frozenset({"admin", "api", "app", "www", "privex", "platform", "support", "status", "default", "veridian-demo"})

# Default limits per plan. These are product configuration, not prices: billing is not implemented.
PLAN_LIMITS: dict[str, dict[str, int | None]] = {
    "starter": {"max_users": 25, "max_connections": 2, "audit_retention_days": 365},
    "professional": {"max_users": 100, "max_connections": 10, "audit_retention_days": 730},
    "business": {"max_users": 500, "max_connections": 50, "audit_retention_days": 1095},
    "enterprise": {"max_users": None, "max_connections": None, "audit_retention_days": 2555},
}
DELETION_GRACE_DAYS = 30


class OrgSettings(BaseModel):
    """Validated tenant settings stored in ``organizations.settings``."""

    model_config = ConfigDict(extra="forbid")
    # Policy overrides (cannot be looser than the platform maximums).
    min_justification_chars: int = Field(20, ge=20, le=500)
    max_privileged_hours: int = Field(72, ge=1, le=72)
    max_break_glass_hours: int = Field(8, ge=1, le=8)
    request_sla_days: int = Field(7, ge=1, le=30)
    # Members may only be invited with addresses on these domains (empty = any domain).
    allowed_email_domains: list[str] = Field(default_factory=list, max_length=20)
    # Identity policy (Phase 12).
    require_mfa: bool = False
    password_min_length: int = Field(12, ge=12, le=128)
    # Sign-in and API use only from these networks (CIDR); empty = any address.
    ip_allowlist: list[str] = Field(default_factory=list, max_length=50)
    # Second distinct approver for access requests: none, privileged (CREATE/ALTER/DROP/ADMIN),
    # production databases, either of those, or every request.
    dual_approval: Literal["none", "privileged", "production", "production_or_privileged", "all"] = "none"
    # When a grant ends (expires or is revoked in PRIVEX), revoke it on managed connections automatically and verify.
    auto_revoke_on_expiry: bool = True


def org_settings(org: Organization) -> OrgSettings:
    try:
        return OrgSettings(**(org.settings or {}))
    except ValidationError:
        return OrgSettings()


def current_organization(db: Session) -> Organization:
    org = db.get(Organization, require_org(db))
    if org is None:  # pragma: no cover
        raise NotFound("Organisation not found.")
    return org


def org_out(org: Organization, db: Session | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": org.id,
        "name": org.name,
        "slug": org.slug,
        "status": org.status,
        "plan": org.plan,
        "limits": {"maxUsers": org.max_users, "maxConnections": org.max_connections, "auditRetentionDays": org.audit_retention_days},
        "settings": org_settings(org).model_dump(),
        "deletionRequestedAt": org.deletion_requested_at.isoformat() if org.deletion_requested_at else None,
        "retentionUntil": org.retention_until.isoformat() if org.retention_until else None,
        "isDemo": org.is_demo,
        "createdAt": org.created_at.isoformat() if org.created_at else None,
    }
    if db is not None:
        out["usage"] = {
            "users": db.scalar(select(func.count()).select_from(UserAccount)) or 0,
            "connections": db.scalar(select(func.count()).select_from(DbConnection)) or 0,
        }
    return out


def _check_slug(db: Session, slug: str) -> str:
    slug = slug.strip().lower()
    if not SLUG.match(slug) or "--" in slug:
        raise PolicyViolation("The workspace address must be 3–48 lower-case letters, digits or hyphens.")
    if slug in RESERVED_SLUGS or db.scalar(select(Organization.id).where(Organization.slug == slug)):
        # Same message for reserved and taken: it reveals no more than the address being unavailable.
        raise Conflict("That workspace address is not available.")
    return slug


def _new_department_id(db: Session) -> str:
    return f"DP{db.execute(text("SELECT nextval('seq_department')")).scalar_one():04d}"


def _new_employee_id(db: Session) -> str:
    return f"E{db.execute(text("SELECT nextval('seq_employee')")).scalar_one():03d}"


# ---------------------------------------------------------------- registration (platform level)


def create_organization(
    db: Session,
    *,
    name: str,
    slug: str,
    owner_name: str,
    owner_email: str,
    plan: str = "starter",
    owner_password: str | None = None,
    ip: str | None = None,
    actor: str = "self-service",
) -> tuple[Organization, UserAccount, str | None]:
    """Create a workspace with its first owner.

    With ``owner_password`` the owner account is active immediately (self-service sign-up and the
    operator CLI); without it an activation token is returned for the owner to set a password.
    The caller commits on success; any failure leaves nothing behind.
    """
    name = name.strip()
    if not (2 <= len(name) <= 160):
        raise PolicyViolation("Enter an organisation name of 2–160 characters.")
    if plan not in PLAN_LIMITS:
        raise PolicyViolation("Unknown plan.")
    slug = _check_slug(db, slug)
    email = owner_email.strip().lower()
    if auth_svc.email_registered(db, email):
        raise Conflict("This e-mail address is already used by a PRIVEX account. Sign in instead.")
    limits = PLAN_LIMITS[plan]
    org = Organization(
        name=name,
        slug=slug,
        plan=plan,
        status="active",
        max_users=limits["max_users"],
        max_connections=limits["max_connections"],
        audit_retention_days=limits["audit_retention_days"] or 365,
        settings=OrgSettings().model_dump(),
    )
    db.add(org)
    db.flush()
    set_tenant(db, org.id)

    dept = Department(id=_new_department_id(db), name="Administration", code="ADM", description="Created with the workspace.")
    db.add(dept)
    db.flush()
    emp = Employee(
        id=_new_employee_id(db),
        name=owner_name.strip()[:160],
        email=email,
        title="Organisation owner",
        department_id=dept.id,
        hire_date=date.today(),
    )
    db.add(emp)
    db.flush()
    user = UserAccount(employee_id=emp.id, email=email, app_role="org_owner", is_active=False)
    db.add(user)
    db.flush()
    token: str | None = None
    if owner_password is not None:
        auth_svc.set_password(db, user, owner_password)
        user.is_active = True
    else:
        token = auth_svc._issue_token(db, user, "activation", timedelta(hours=get_settings().activation_token_hours))
    audit.record(
        db,
        action="ORG_CREATED",
        actor_id="system",
        employee_id=emp.id,
        resource=f"organisation {slug}",
        new_state=f"plan={plan}, owner={emp.id}",
        details=f"Workspace created ({actor}).",
        ip=ip,
    )
    return org, user, token


# ---------------------------------------------------------------- settings


def _normalise_networks(values: list[str]) -> list[str]:
    out = []
    for v in values:
        v = v.strip()
        if not v:
            continue
        try:
            out.append(str(ipaddress.ip_network(v, strict=False)))
        except ValueError:
            raise PolicyViolation(f"Not a valid IP address or network: {v[:60]}") from None
    return sorted(set(out))


def ip_allowed(org: Organization, ip: str | None) -> bool:
    nets = org_settings(org).ip_allowlist
    if not nets:
        return True
    if not ip:
        return False
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in ipaddress.ip_network(n, strict=False) for n in nets)


def update_organization(db: Session, p: Principal, *, name: str | None, settings: dict[str, Any] | None, ip: str | None) -> Organization:
    org = current_organization(db)
    before = org_out(org)
    if name is not None:
        name = name.strip()
        if not (2 <= len(name) <= 160):
            raise PolicyViolation("Enter an organisation name of 2–160 characters.")
        org.name = name
    if settings is not None:
        merged = {**org_settings(org).model_dump(), **settings}
        try:
            parsed = OrgSettings(**merged)
        except ValidationError as exc:
            raise PolicyViolation("Invalid settings: " + "; ".join(e["msg"] for e in exc.errors()[:3])) from None
        parsed.allowed_email_domains = sorted({d.strip().lower().lstrip("@") for d in parsed.allowed_email_domains if d.strip()})
        parsed.ip_allowlist = _normalise_networks(parsed.ip_allowlist)
        if parsed.ip_allowlist:
            probe = Organization(settings=parsed.model_dump())
            if not ip_allowed(probe, ip):
                # Never let an owner lock the organisation (and themselves) out by accident.
                raise PolicyViolation("The allowlist must include the address you are connecting from.", code="ip_lockout")
        if parsed.require_mfa and not db.scalar(select(UserAccount.mfa_enabled).where(UserAccount.employee_id == p.employee_id)):
            raise PolicyViolation("Turn on two-factor authentication for your own account before requiring it for everyone.")
        org.settings = parsed.model_dump()
    audit.record(
        db,
        action="ORG_SETTINGS_CHANGED",
        actor_id=p.employee_id,
        resource="organisation settings",
        previous_state=str({"name": before["name"], **before["settings"]})[:4000],
        new_state=str({"name": org.name, **org_settings(org).model_dump()})[:4000],
        ip=ip,
    )
    db.commit()
    return org


# ---------------------------------------------------------------- members


def member_out(db: Session, u: UserAccount) -> dict[str, Any]:
    emp = db.get(Employee, u.employee_id)
    return {
        "id": u.id,
        "employeeId": u.employee_id,
        "name": emp.name if emp else u.employee_id,
        "email": u.email,
        "appRole": u.app_role,
        "customRoleId": u.custom_role_id,
        "isActive": u.is_active,
        "hasPassword": bool(u.password_hash),
        "lastLoginAt": u.last_login_at.isoformat() if u.last_login_at else None,
        "employeeStatus": emp.status if emp else None,
    }


def _check_domain(org: Organization, email: str) -> None:
    domains = org_settings(org).allowed_email_domains
    if domains and email.rsplit("@", 1)[-1] not in domains:
        raise PolicyViolation("This organisation only allows members with addresses on: " + ", ".join(domains) + ".")


def invite_member(
    db: Session,
    p: Principal,
    *,
    name: str,
    email: str,
    app_role: str,
    department_id: str | None,
    title: str,
    ip: str | None,
) -> tuple[UserAccount, str]:
    """Add a person to the directory and create their account; returns a one-time activation token."""
    if app_role not in BUILTIN_ROLES:
        raise PolicyViolation("Unknown role.")
    if app_role == "org_owner" and not p.is_org_owner:
        raise PolicyViolation("Only an organisation owner can invite another owner.")
    org = current_organization(db)
    email = email.strip().lower()
    if not re.fullmatch(r"[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{2,63}", email):
        raise PolicyViolation("Enter a valid e-mail address.")
    _check_domain(org, email)
    if auth_svc.email_registered(db, email):
        raise Conflict("This e-mail address is already used by a PRIVEX account.")
    auth_svc.enforce_user_limit(db)
    emp = db.scalar(select(Employee).where(Employee.email == email))
    if emp is None:
        if department_id:
            dept = db.get(Department, department_id)
            if not dept:
                raise NotFound("Department not found.")
        else:
            dept = db.scalar(select(Department).order_by(Department.id).limit(1))
            if not dept:
                raise PolicyViolation("Create a department first.")
        emp = Employee(
            id=_new_employee_id(db),
            name=name.strip()[:160],
            email=email,
            title=title.strip()[:160],
            department_id=dept.id,
            hire_date=date.today(),
        )
        db.add(emp)
        db.flush()
        audit.record(
            db,
            action="EMPLOYEE_CREATED",
            actor_id=p.employee_id,
            employee_id=emp.id,
            resource="directory",
            new_state=f"{emp.name} ({dept.name})",
            details="Added by invitation.",
            ip=ip,
        )
    user, raw = auth_svc.create_account(db, employee_id=emp.id, app_role=app_role, actor_id=p.employee_id, ip=ip)
    return user, raw


def remove_member(db: Session, p: Principal, account_id: int, *, ip: str | None) -> UserAccount:
    """Remove a member's access: deactivate the account and end every session.

    The directory record, grants and audit history stay (accountability). Revoking the person's
    database access is the Leaver workflow, which administrators run separately.
    """
    user = db.get(UserAccount, account_id)
    if not user:
        raise NotFound("Account not found.")
    if user.app_role == "org_owner" and not p.is_org_owner:
        raise PolicyViolation("Only an organisation owner can remove another owner.")
    if user.app_role == "org_owner":
        auth_svc._ensure_other_owner(db, user)
    auth_svc.set_account_active(db, user, False, actor_id=p.employee_id, ip=ip)
    audit.record(db, action="MEMBER_REMOVED", actor_id=p.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()
    return user


# ---------------------------------------------------------------- custom roles


def role_out(r: OrgRole) -> dict[str, Any]:
    return {"id": r.id, "name": r.name, "description": r.description, "permissions": list(r.permissions)}


def save_role(
    db: Session, p: Principal, *, role_id: int | None, name: str, description: str, permissions: list[str], ip: str | None
) -> OrgRole:
    try:
        perms = validate_permissions(permissions)
    except ValueError as exc:
        raise PolicyViolation(str(exc)) from None
    name = name.strip()
    if not (2 <= len(name) <= 80):
        raise PolicyViolation("Enter a role name of 2–80 characters.")
    if db.scalar(select(OrgRole.id).where(OrgRole.name == name, OrgRole.id != (role_id or 0))):
        raise Conflict("A role with this name already exists.")
    if role_id is None:
        role = OrgRole(name=name, description=description.strip()[:2000], permissions=perms, created_by=p.employee_id)
        db.add(role)
        before = ""
    else:
        role = db.get(OrgRole, role_id)
        if not role:
            raise NotFound("Role not found.")
        before = f"{role.name}: {', '.join(role.permissions)}"
        role.name, role.description, role.permissions = name, description.strip()[:2000], perms
        # Holders must sign in again so the new permission set applies everywhere at once.
        holders = db.scalars(select(UserAccount).where(UserAccount.custom_role_id == role.id)).all()
        for u in holders:
            db.execute(
                AuthSession.__table__.update()
                .where(AuthSession.user_id == u.id, AuthSession.revoked_at.is_(None))
                .values(revoked_at=utcnow())
            )
    db.flush()
    audit.record(
        db,
        action="ROLE_DEFINITION_CHANGED" if role_id else "ROLE_DEFINITION_CREATED",
        actor_id=p.employee_id,
        resource=f"custom role {role.id}",
        previous_state=before,
        new_state=f"{role.name}: {', '.join(perms)}",
        ip=ip,
    )
    db.commit()
    return role


def delete_role(db: Session, p: Principal, role_id: int, *, ip: str | None) -> None:
    role = db.get(OrgRole, role_id)
    if not role:
        raise NotFound("Role not found.")
    if db.scalar(select(func.count()).select_from(UserAccount).where(UserAccount.custom_role_id == role_id)):
        raise PolicyViolation("Remove this role from every member before deleting it.")
    audit.record(
        db, action="ROLE_DEFINITION_DELETED", actor_id=p.employee_id, resource=f"custom role {role.id}", previous_state=role.name, ip=ip
    )
    db.delete(role)
    db.commit()


# ---------------------------------------------------------------- lifecycle


def request_deletion(db: Session, p: Principal, *, confirm_slug: str, ip: str | None) -> Organization:
    """Owner-requested deletion: the workspace is closed at once and purged after the grace period.

    Nothing is deleted here. The platform operator purges data after ``retention_until`` with
    ``privex org purge`` (see docs/TENANCY.md), so a mistaken request can be reversed until then.
    """
    org = current_organization(db)
    if confirm_slug.strip().lower() != org.slug:
        raise PolicyViolation("Type the workspace address exactly to confirm deletion.")
    if org.status == "pending_deletion":
        raise Conflict("Deletion has already been requested.")
    now = utcnow()
    org.status = "pending_deletion"
    org.deletion_requested_at = now
    org.retention_until = now + timedelta(days=DELETION_GRACE_DAYS)
    org.status_reason = f"Deletion requested by {p.employee_id}."
    n = db.execute(AuthSession.__table__.update().where(AuthSession.revoked_at.is_(None)).values(revoked_at=now)).rowcount or 0
    audit.record(
        db,
        action="ORG_DELETION_REQUESTED",
        actor_id=p.employee_id,
        resource=f"organisation {org.slug}",
        previous_state="active",
        new_state=f"pending_deletion until {org.retention_until.date().isoformat()}",
        details=f"{n} session(s) ended.",
        ip=ip,
    )
    db.commit()
    return org


def set_status(db: Session, org_id: int, status: str, reason: str) -> Organization:
    """Platform operator: suspend, reactivate or cancel a pending deletion (CLI only)."""
    if status not in ("active", "suspended"):
        raise PolicyViolation("Status must be active or suspended.")
    set_tenant(db, org_id)
    org = db.get(Organization, org_id)
    if not org:
        raise NotFound("Organisation not found.")
    before = org.status
    org.status, org.status_reason = status, reason[:500] or None
    if status == "active":
        org.deletion_requested_at = org.retention_until = None
    if status == "suspended":
        db.execute(AuthSession.__table__.update().where(AuthSession.revoked_at.is_(None)).values(revoked_at=utcnow()))
    audit.record(
        db,
        action="ORG_STATUS_CHANGED",
        actor_id="system",
        resource=f"organisation {org.slug}",
        previous_state=before,
        new_state=status,
        details=f"Platform operator: {reason}"[:4000],
    )
    db.commit()
    return org


__all__ = [
    "PERMISSIONS",
    "PLAN_LIMITS",
    "OrgSettings",
    "create_organization",
    "current_organization",
    "delete_role",
    "invite_member",
    "member_out",
    "org_out",
    "remove_member",
    "request_deletion",
    "role_out",
    "save_role",
    "set_status",
    "update_organization",
]
