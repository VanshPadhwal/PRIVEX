"""Authentication endpoints and account administration."""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import Ctx, client_ip, current_ctx, members_ctx, rate_limit_auth
from app.core.config import get_settings
from app.core.errors import Forbidden, NotFound
from app.db.session import get_db
from app.models import Employee, Organization, OrgRole, UserAccount
from app.schemas.auth import (
    AccountCreatedOut,
    AccountCreateIn,
    AccountOut,
    ActiveIn,
    ForgotIn,
    LoginIn,
    MeOut,
    OrgOut,
    PasswordChangeIn,
    RoleIn,
    TokenPasswordIn,
)
from app.services import auth as svc

router = APIRouter(prefix="/auth", tags=["auth"])
admin = APIRouter(prefix="/admin/accounts", tags=["accounts"])


def _set_session_cookies(response: Response, token: str, csrf: str) -> None:
    s = get_settings()
    max_age = int(timedelta(hours=s.session_absolute_hours).total_seconds())
    response.set_cookie(
        s.session_cookie_name, token, max_age=max_age, httponly=True, secure=s.cookie_secure, samesite=s.cookie_samesite, path="/api"
    )
    # Readable by the SPA so it can echo it in the X-CSRF-Token header (double submit).
    response.set_cookie(
        s.csrf_cookie_name, csrf, max_age=max_age, httponly=False, secure=s.cookie_secure, samesite=s.cookie_samesite, path="/"
    )


def _clear_cookies(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(s.session_cookie_name, path="/api")
    response.delete_cookie(s.csrf_cookie_name, path="/")


def _org_out(db: Session, org_id: int) -> OrgOut:
    org = db.get(Organization, org_id)
    if org is None:  # pragma: no cover - the session's organisation always exists
        raise NotFound("Organisation not found.")
    return OrgOut(id=org.id, name=org.name, slug=org.slug, plan=org.plan, status=org.status)


def _me(ctx: Ctx) -> MeOut:
    emp = ctx.db.get(Employee, ctx.principal.employee_id)
    return MeOut(
        employee_id=ctx.principal.employee_id,
        name=ctx.principal.name,
        email=ctx.user.email,
        title=emp.title if emp else "",
        app_role=ctx.principal.app_role,
        roles=ctx.principal.roles,
        permissions=sorted(ctx.principal.permissions),
        custom_role=ctx.principal.custom_role,
        organization=_org_out(ctx.db, ctx.principal.org_id),
        owned_database_ids=sorted(ctx.principal.owned_db_ids),
        session_expires_at=ctx.session.expires_at,
        idle_timeout_minutes=get_settings().session_idle_minutes,
    )


@router.post("/login", response_model=MeOut, dependencies=[Depends(rate_limit_auth)])
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> MeOut:
    user, issued = svc.login(
        db, email=body.email, password=body.password, ip=client_ip(request), user_agent=request.headers.get("user-agent", "")
    )
    _set_session_cookies(response, issued.token, issued.csrf)
    from app.services.authz import build_principal

    return _me(Ctx(db=db, principal=build_principal(db, user), user=user, session=issued.session, ip=client_ip(request)))


@router.post("/logout", status_code=204)
def logout(response: Response, ctx: Ctx = Depends(current_ctx)) -> Response:
    svc.logout(ctx.db, ctx.session, ctx.user, ctx.ip)
    _clear_cookies(response)
    response.status_code = 204
    return response


@router.post("/logout-all", status_code=204)
def logout_all(response: Response, ctx: Ctx = Depends(current_ctx)) -> Response:
    svc.revoke_all_sessions(ctx.db, ctx.user, actor_id=ctx.principal.employee_id, reason="Signed out everywhere.", ip=ctx.ip)
    ctx.db.commit()
    _clear_cookies(response)
    response.status_code = 204
    return response


@router.get("/me", response_model=MeOut)
def me(ctx: Ctx = Depends(current_ctx)) -> MeOut:
    return _me(ctx)


@router.post("/password/change", status_code=204)
def change_password(body: PasswordChangeIn, ctx: Ctx = Depends(current_ctx)) -> Response:
    svc.change_password(ctx.db, ctx.user, ctx.session, body.current_password, body.new_password, ctx.ip)
    return Response(status_code=204)


@router.post("/password/forgot", status_code=202, dependencies=[Depends(rate_limit_auth)])
def forgot_password(body: ForgotIn, request: Request, db: Session = Depends(get_db)) -> dict[str, str]:
    svc.request_password_reset(db, body.email, client_ip(request))
    return {"status": "If an active account exists for that address, a reset link has been sent."}


@router.post("/password/reset", status_code=204, dependencies=[Depends(rate_limit_auth)])
def reset_password(body: TokenPasswordIn, request: Request, db: Session = Depends(get_db)) -> Response:
    svc.reset_password(db, body.token, body.new_password, client_ip(request))
    return Response(status_code=204)


@router.post("/activate", status_code=204, dependencies=[Depends(rate_limit_auth)])
def activate(body: TokenPasswordIn, request: Request, db: Session = Depends(get_db)) -> Response:
    svc.activate_account(db, body.token, body.new_password, client_ip(request))
    return Response(status_code=204)


# ---------------------------------------------------------------- administration


def _account_out(db: Session, u: UserAccount) -> AccountOut:
    emp = db.get(Employee, u.employee_id)
    return AccountOut(
        id=u.id,
        employee_id=u.employee_id,
        name=emp.name if emp else u.employee_id,
        email=u.email,
        app_role=u.app_role,
        custom_role_id=u.custom_role_id,
        is_active=u.is_active,
        has_password=bool(u.password_hash),
        locked_until=u.locked_until,
        last_login_at=u.last_login_at,
    )


def _get_account(db: Session, account_id: int) -> UserAccount:
    u = db.get(UserAccount, account_id)
    if not u:
        raise NotFound("Account not found.")
    return u


@admin.get("", response_model=list[AccountOut])
def list_accounts(ctx: Ctx = Depends(members_ctx)) -> list[AccountOut]:
    return [_account_out(ctx.db, u) for u in ctx.db.scalars(select(UserAccount).order_by(UserAccount.employee_id)).all()]


@admin.post("", response_model=AccountCreatedOut, status_code=201)
def create_account(body: AccountCreateIn, ctx: Ctx = Depends(members_ctx)) -> AccountCreatedOut:
    if body.app_role == "org_owner" and not ctx.principal.is_org_owner:
        raise Forbidden("Only an organisation owner can create another owner.")
    user, raw = svc.create_account(
        ctx.db, employee_id=body.employee_id, app_role=body.app_role, actor_id=ctx.principal.employee_id, ip=ctx.ip
    )
    hours = get_settings().activation_token_hours
    # The administrator hands this one-time link to the person out of band; it is never stored in clear.
    return AccountCreatedOut(
        account=_account_out(ctx.db, user), activation_token=raw, activation_path=f"/activate?token={raw}", expires_hours=hours
    )


@admin.post("/{account_id}/activation-link", response_model=AccountCreatedOut)
def reissue_activation(account_id: int, ctx: Ctx = Depends(members_ctx)) -> AccountCreatedOut:
    user = _get_account(ctx.db, account_id)
    raw = svc.issue_activation_link(ctx.db, user, actor_id=ctx.principal.employee_id, ip=ctx.ip)
    return AccountCreatedOut(
        account=_account_out(ctx.db, user),
        activation_token=raw,
        activation_path=f"/activate?token={raw}",
        expires_hours=get_settings().activation_token_hours,
    )


@admin.put("/{account_id}/active", response_model=AccountOut)
def set_active(account_id: int, body: ActiveIn, ctx: Ctx = Depends(members_ctx)) -> AccountOut:
    user = _get_account(ctx.db, account_id)
    svc.set_account_active(ctx.db, user, body.is_active, actor_id=ctx.principal.employee_id, ip=ctx.ip)
    return _account_out(ctx.db, user)


@admin.put("/{account_id}/role", response_model=AccountOut)
def set_role(account_id: int, body: RoleIn, ctx: Ctx = Depends(members_ctx)) -> AccountOut:
    user = _get_account(ctx.db, account_id)
    if body.custom_role_id is not None and not ctx.db.get(OrgRole, body.custom_role_id):
        raise NotFound("Custom role not found.")
    if user.app_role != body.app_role:
        svc.set_app_role(
            ctx.db, user, body.app_role, actor_id=ctx.principal.employee_id, ip=ctx.ip, actor_is_owner=ctx.principal.is_org_owner
        )
    if user.custom_role_id != body.custom_role_id:
        svc.set_custom_role(ctx.db, user, body.custom_role_id, actor_id=ctx.principal.employee_id, ip=ctx.ip)
    return _account_out(ctx.db, user)


@admin.post("/{account_id}/revoke-sessions", status_code=204)
def revoke_sessions(account_id: int, ctx: Ctx = Depends(members_ctx)) -> Response:
    user = _get_account(ctx.db, account_id)
    svc.revoke_all_sessions(ctx.db, user, actor_id=ctx.principal.employee_id, reason="Revoked by administrator.", ip=ctx.ip)
    ctx.db.commit()
    return Response(status_code=204)
