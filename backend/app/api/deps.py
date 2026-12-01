"""Request dependencies: client address, session, CSRF, principal and role guards."""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass
from urllib.parse import urlsplit

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import Forbidden, NotAuthenticated
from app.core.ratelimit import api_write_limiter, auth_limiter
from app.core.security import constant_time_equals, token_hash
from app.db.session import get_db
from app.models import AuthSession, UserAccount
from app.services import auth as auth_service
from app.services.authz import Principal, build_principal

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}


def client_ip(request: Request) -> str | None:
    """Client address as a validated IP (uvicorn applies X-Forwarded-For from trusted proxies)."""
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:
        return None


def _same_origin(request: Request) -> bool:
    origin = request.headers.get("origin")
    if not origin:
        return True  # non-browser clients; CSRF token is still required for authenticated writes
    allowed = {f"{request.url.scheme}://{request.url.netloc}", *get_settings().cors_origins}
    host = request.headers.get("x-forwarded-host")
    if host:
        allowed.add(f"{request.headers.get('x-forwarded-proto', request.url.scheme)}://{host}")
    o = urlsplit(origin)
    return f"{o.scheme}://{o.netloc}" in allowed


def rate_limit_auth(request: Request) -> None:
    auth_limiter.check(f"{client_ip(request)}:{request.url.path}")


@dataclass
class Ctx:
    """Everything a protected route needs: db session, caller, client address."""

    db: Session
    principal: Principal
    user: UserAccount
    session: AuthSession
    ip: str | None


# Paths a session may use before its second factor is verified (or enrolled, when required).
MFA_EXEMPT_PATHS = frozenset({"/api/auth/me", "/api/auth/logout", "/api/auth/mfa"})


def _mfa_exempt(path: str) -> bool:
    return path in MFA_EXEMPT_PATHS or path.startswith("/api/auth/mfa/")


def current_ctx(request: Request, db: Session = Depends(get_db)) -> Ctx:
    s = get_settings()
    resolved = auth_service.resolve_session(db, request.cookies.get(s.session_cookie_name))
    if not resolved:
        raise NotAuthenticated("Your session has expired. Sign in again.", code="session_expired")
    sess, user = resolved
    from app.models import Organization
    from app.services.tenancy import ip_allowed

    org = db.get(Organization, user.org_id)
    if org is not None and not ip_allowed(org, client_ip(request)):
        raise Forbidden("Access from this network is not allowed by your organisation.", code="ip_not_allowed")
    if sess.mfa_state != "ok" and not _mfa_exempt(request.url.path):
        if sess.mfa_state == "pending":
            raise NotAuthenticated("Enter the code from your authenticator app to finish signing in.", code="mfa_required")
        raise Forbidden("Your organisation requires two-factor authentication. Set it up to continue.", code="mfa_enrollment_required")
    if request.method in UNSAFE:
        if not _same_origin(request):
            raise Forbidden("Cross-origin request rejected.", code="bad_origin")
        header = request.headers.get("x-csrf-token", "")
        if not header or not constant_time_equals(token_hash(header), sess.csrf_hash):
            raise Forbidden("Missing or invalid CSRF token.", code="csrf_failed")
        api_write_limiter.check(f"user:{user.id}")
    return Ctx(db=db, principal=build_principal(db, user), user=user, session=sess, ip=client_ip(request))


def admin_ctx(ctx: Ctx = Depends(current_ctx)) -> Ctx:
    if not ctx.principal.is_admin:
        raise Forbidden("Only a governance administrator can do this.")
    return ctx


def members_ctx(ctx: Ctx = Depends(current_ctx)) -> Ctx:
    if not ctx.principal.has("members.manage"):
        raise Forbidden("Only organisation owners and administrators can manage members.")
    return ctx


def owner_ctx(ctx: Ctx = Depends(current_ctx)) -> Ctx:
    if not ctx.principal.has("org.manage"):
        raise Forbidden("Only an organisation owner can do this.")
    return ctx
