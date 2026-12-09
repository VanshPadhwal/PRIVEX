"""Organisation (tenant) endpoints: self-service registration, workspace settings, members,
invitations, custom roles and deletion requests."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import Ctx, client_ip, current_ctx, members_ctx, owner_ctx, rate_limit_auth
from app.api.routes.auth import _clear_cookies, _me, _set_session_cookies
from app.core.config import get_settings
from app.core.errors import Conflict, Forbidden, NotFound
from app.core.rbac import BUILTIN_ROLES, PERMISSIONS
from app.db.session import get_db
from app.models import ConnectorDestination, OrgRole, UserAccount
from app.schemas.auth import MeOut
from app.services import auth as auth_svc
from app.services import destinations, inventory, tenancy
from app.services.authz import build_principal

public = APIRouter(prefix="/orgs", tags=["organisations"])
router = APIRouter(prefix="/org", tags=["organisation"])

Role = Literal["org_owner", "governance_admin", "db_admin", "security_officer", "auditor", "employee"]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RegisterIn(_In):
    organization_name: str = Field(min_length=2, max_length=160)
    slug: str = Field(min_length=3, max_length=48)
    owner_name: str = Field(min_length=2, max_length=160)
    owner_email: str = Field(min_length=6, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class OrgUpdateIn(_In):
    name: str | None = Field(None, min_length=2, max_length=160)
    settings: dict[str, Any] | None = None


class InviteIn(_In):
    name: str = Field(min_length=2, max_length=160)
    email: str = Field(min_length=6, max_length=254)
    app_role: Role = "employee"
    department_id: str | None = Field(None, max_length=32)
    title: str = Field("", max_length=160)


class RoleIn(_In):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field("", max_length=2000)
    permissions: list[str] = Field(default_factory=list, max_length=len(PERMISSIONS))


class DeleteIn(_In):
    confirm_slug: str = Field(min_length=3, max_length=48)


class DepartmentIn(_In):
    name: str = Field(min_length=2, max_length=120)
    code: str = Field(min_length=2, max_length=16, pattern=r"^[A-Za-z0-9_-]+$")
    description: str = Field("", max_length=2000)


class DatabaseIn(_In):
    name: str = Field(min_length=2, max_length=120)
    engine: Literal["PostgreSQL", "MySQL", "SQL Server", "Oracle", "MongoDB"]
    environment: Literal["Production", "Staging", "Development", "Analytics"]
    criticality: Literal["Critical", "High", "Medium", "Low"]
    sensitivity: Literal["Restricted", "Confidential", "Internal", "Public"]
    host: str = Field("", max_length=255)
    description: str = Field("", max_length=2000)
    department_id: str | None = Field(None, max_length=32)
    owner_id: str = Field(min_length=1, max_length=32)


@public.get("/registration")
def registration_info() -> dict[str, Any]:
    return {"enabled": get_settings().registration_enabled, "plans": list(tenancy.PLAN_LIMITS)}


@public.post("/register", response_model=MeOut, status_code=201, dependencies=[Depends(rate_limit_auth)])
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)) -> MeOut:
    """Create a workspace with its owner, and sign the owner in."""
    if not get_settings().registration_enabled:
        raise Forbidden("Self-service registration is disabled. Contact the PRIVEX operator.", code="registration_disabled")
    ip = client_ip(request)
    try:
        _org, user, _ = tenancy.create_organization(
            db,
            name=body.organization_name,
            slug=body.slug,
            owner_name=body.owner_name,
            owner_email=body.owner_email,
            owner_password=body.password,
            ip=ip,
        )
        issued = auth_svc._open_session(db, user, ip, request.headers.get("user-agent", ""))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("That workspace address or e-mail is not available.") from None
    _set_session_cookies(response, issued.token, issued.csrf)
    return _me(Ctx(db=db, principal=build_principal(db, user), user=user, session=issued.session, ip=ip))


@router.get("")
def get_org(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return tenancy.org_out(tenancy.current_organization(ctx.db), ctx.db)


@router.patch("")
def update_org(body: OrgUpdateIn, ctx: Ctx = Depends(owner_ctx)) -> dict[str, Any]:
    org = tenancy.update_organization(ctx.db, ctx.principal, name=body.name, settings=body.settings, ip=ctx.ip)
    return tenancy.org_out(org, ctx.db)


@router.get("/members")
def list_members(ctx: Ctx = Depends(members_ctx)) -> list[dict[str, Any]]:
    return [tenancy.member_out(ctx.db, u) for u in ctx.db.scalars(select(UserAccount).order_by(UserAccount.employee_id))]


@router.post("/invitations", status_code=201)
def invite(body: InviteIn, ctx: Ctx = Depends(members_ctx)) -> dict[str, Any]:
    user, raw = tenancy.invite_member(
        ctx.db,
        ctx.principal,
        name=body.name,
        email=body.email,
        app_role=body.app_role,
        department_id=body.department_id,
        title=body.title,
        ip=ctx.ip,
    )
    # Handed to the invitee out of band (no e-mail provider yet); stored only as a hash.
    return {
        "member": tenancy.member_out(ctx.db, user),
        "activationToken": raw,
        "activationPath": f"/activate?token={raw}",
        "expiresHours": get_settings().activation_token_hours,
    }


@router.delete("/members/{account_id}")
def remove_member(account_id: int, ctx: Ctx = Depends(members_ctx)) -> dict[str, Any]:
    return tenancy.member_out(ctx.db, tenancy.remove_member(ctx.db, ctx.principal, account_id, ip=ctx.ip))


@router.get("/roles")
def list_roles(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return {
        "permissions": [{"key": k, "description": v} for k, v in PERMISSIONS.items()],
        "builtin": [{"key": k, "name": n, "permissions": sorted(p)} for k, (n, p) in BUILTIN_ROLES.items()],
        "custom": [tenancy.role_out(r) for r in ctx.db.scalars(select(OrgRole).order_by(OrgRole.name))],
    }


@router.post("/roles", status_code=201)
def create_role(body: RoleIn, ctx: Ctx = Depends(members_ctx)) -> dict[str, Any]:
    r = tenancy.save_role(
        ctx.db, ctx.principal, role_id=None, name=body.name, description=body.description, permissions=body.permissions, ip=ctx.ip
    )
    return tenancy.role_out(r)


@router.put("/roles/{role_id}")
def update_role(role_id: int, body: RoleIn, ctx: Ctx = Depends(members_ctx)) -> dict[str, Any]:
    r = tenancy.save_role(
        ctx.db, ctx.principal, role_id=role_id, name=body.name, description=body.description, permissions=body.permissions, ip=ctx.ip
    )
    return tenancy.role_out(r)


@router.delete("/roles/{role_id}", status_code=204)
def delete_role(role_id: int, ctx: Ctx = Depends(members_ctx)) -> Response:
    if not ctx.db.get(OrgRole, role_id):
        raise NotFound("Role not found.")
    tenancy.delete_role(ctx.db, ctx.principal, role_id, ip=ctx.ip)
    return Response(status_code=204)


@router.post("/departments", status_code=201)
def create_department(body: DepartmentIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    d = inventory.create_department(ctx.db, ctx.principal, name=body.name, code=body.code, description=body.description, ip=ctx.ip)
    return {"id": d.id, "name": d.name, "code": d.code}


@router.post("/databases", status_code=201)
def register_database(body: DatabaseIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    a = inventory.register_database(ctx.db, ctx.principal, **body.model_dump(), ip=ctx.ip)
    return {"id": a.id, "name": a.name, "engine": a.engine}


@router.post("/deletion")
def request_deletion(body: DeleteIn, response: Response, ctx: Ctx = Depends(owner_ctx)) -> dict[str, Any]:
    org = tenancy.request_deletion(ctx.db, ctx.principal, confirm_slug=body.confirm_slug, ip=ctx.ip)
    _clear_cookies(response)
    return tenancy.org_out(org)


# ---------------------------------------------------------------- connector destinations (strict approval)


class DestinationIn(_In):
    engine: Literal["PostgreSQL", "MySQL", "SQL Server", "Oracle", "MongoDB"]
    kind: Literal["hostname", "ip", "cidr"]
    value: str = Field(min_length=1, max_length=255)
    port: int = Field(ge=1, le=65535)
    justification: str = Field(min_length=20, max_length=2000)


class DestinationDecisionIn(_In):
    approve: bool
    comment: str = Field("", max_length=2000)


class DestinationRevokeIn(_In):
    comment: str = Field("", max_length=2000)


@router.get("/connector-destinations")
def list_destinations(ctx: Ctx = Depends(current_ctx)) -> list[dict[str, Any]]:
    if not (ctx.principal.has("connectors.manage") or ctx.principal.has("org.manage")):
        raise Forbidden("Only database or organisation administrators can view connector destinations.")
    rows = ctx.db.scalars(select(ConnectorDestination).order_by(ConnectorDestination.id.desc())).all()
    return [destinations.destination_out(d) for d in rows]


@router.post("/connector-destinations", status_code=201)
def request_destination(body: DestinationIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    d = destinations.request(ctx.db, ctx.principal, **body.model_dump(), ip=ctx.ip)
    return destinations.destination_out(d)


@router.post("/connector-destinations/{dest_id}/decision")
def decide_destination(dest_id: int, body: DestinationDecisionIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    d = destinations.decide(ctx.db, ctx.principal, dest_id, approve=body.approve, comment=body.comment, ip=ctx.ip)
    return destinations.destination_out(d)


@router.patch("/connector-destinations/{dest_id}")
def modify_destination(dest_id: int, body: DestinationIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    d = destinations.modify(ctx.db, ctx.principal, dest_id, **body.model_dump(), ip=ctx.ip)
    return destinations.destination_out(d)


@router.post("/connector-destinations/{dest_id}/revoke")
def revoke_destination(dest_id: int, body: DestinationRevokeIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    d = destinations.revoke(ctx.db, ctx.principal, dest_id, comment=body.comment, ip=ctx.ip)
    return destinations.destination_out(d)
