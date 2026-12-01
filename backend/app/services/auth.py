"""Authentication: login with lockout, server-side sessions, password lifecycle and account tokens."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, Conflict, Forbidden, NotAuthenticated, NotFound, PolicyViolation, RateLimited
from app.core.rbac import ADMIN_ROLES
from app.core.security import hash_password, needs_rehash, new_token, password_policy_error, token_hash, verify_password
from app.db.session import set_tenant
from app.models import AuthSession, AuthToken, Employee, LoginAttempt, Organization, UserAccount
from app.services import audit
from app.services.clock import utcnow
from app.services.mailer import get_mailer

log = logging.getLogger("privex.auth")

GENERIC_LOGIN_ERROR = "Invalid email or password."


@dataclass
class IssuedSession:
    token: str
    csrf: str
    session: AuthSession


def _norm(email: str) -> str:
    return email.strip().lower()


# ---------------------------------------------------------------- tenant resolution
#
# Before authentication the request has no tenant. These lookups go through SECURITY DEFINER
# functions that return only (id, org_id); the session is then bound to that organisation and
# every further query is limited to it by Row-Level Security.


_LOOKUPS = {
    "privex_auth_account": text("SELECT * FROM privex_auth_account(:v)"),
    "privex_auth_session": text("SELECT * FROM privex_auth_session(:v)"),
    "privex_auth_token": text("SELECT * FROM privex_auth_token(:v)"),
}


def _lookup(db: Session, fn: str, value: str) -> tuple[int, int] | None:
    row = db.execute(_LOOKUPS[fn], {"v": value}).first()
    return (row[0], row[1]) if row else None


def org_is_active(db: Session, org_id: int) -> bool:
    org = db.get(Organization, org_id)
    return bool(org and org.status == "active")


def find_account_by_email(db: Session, email: str) -> UserAccount | None:
    """Return the account for ``email`` (any organisation) and bind the session to its organisation."""
    hit = _lookup(db, "privex_auth_account", _norm(email)[:254])
    if not hit:
        return None
    set_tenant(db, hit[1])
    return db.get(UserAccount, hit[0])


def email_registered(db: Session, email: str) -> bool:
    return _lookup(db, "privex_auth_account", _norm(email)[:254]) is not None


# ---------------------------------------------------------------- login / sessions


def _ip_throttled(db: Session, ip: str | None) -> bool:
    if not ip:
        return False
    s = get_settings()
    since = utcnow() - timedelta(minutes=s.login_ip_window_minutes)
    n = db.scalar(
        select(func.count())
        .select_from(LoginAttempt)
        .where(LoginAttempt.ip == ip, LoginAttempt.at >= since, LoginAttempt.success.is_(False))
    )
    return (n or 0) >= s.login_ip_max_attempts


def login(db: Session, *, email: str, password: str, ip: str | None, user_agent: str) -> tuple[UserAccount, IssuedSession]:
    """Verify credentials and open a session. Every outcome is audited; errors are deliberately generic."""
    s = get_settings()
    email_n = _norm(email)[:254]
    now = utcnow()

    if _ip_throttled(db, ip):
        db.add(LoginAttempt(email=email_n, ip=ip, success=False))
        target = find_account_by_email(db, email_n)
        if target:
            audit.record(
                db,
                action="LOGIN_THROTTLED",
                actor_id="anonymous",
                employee_id=target.employee_id,
                resource=email_n,
                details="Too many failed attempts from this address.",
                ip=ip,
            )
        else:
            # No organisation is involved, so this goes to the platform security log only.
            log.warning("login throttled", extra={"ip": ip})
        db.commit()
        raise RateLimited("Too many attempts. Try again later.")

    user = find_account_by_email(db, email_n)
    if user:
        db.refresh(user, with_for_update=True)
    ok = verify_password(user.password_hash if user else None, password)

    def fail(reason: str) -> None:
        db.add(LoginAttempt(email=email_n, ip=ip, success=False))
        if user is None:
            log.info("login failed for unknown account", extra={"ip": ip})
            return
        audit.record(
            db,
            action="LOGIN_FAILED",
            actor_id="anonymous",
            employee_id=user.employee_id,
            resource=email_n,
            details=reason,
            ip=ip,
        )

    if user and user.locked_until and user.locked_until > now:
        fail("Account temporarily locked.")
        db.commit()
        raise NotAuthenticated("Account temporarily locked after repeated failed sign-ins. Try again later.", code="account_locked")

    if not user or not ok or not user.is_active:
        if user and not ok:
            user.failed_login_count += 1
            if user.failed_login_count >= s.login_max_failures:
                user.locked_until = now + timedelta(minutes=s.login_lockout_minutes)
                user.failed_login_count = 0
                audit.record(
                    db,
                    action="ACCOUNT_LOCKED",
                    actor_id="system",
                    employee_id=user.employee_id,
                    resource=email_n,
                    details=f"Locked for {s.login_lockout_minutes} minutes after {s.login_max_failures} failed sign-ins.",
                    ip=ip,
                )
        fail("Unknown account." if not user else ("Wrong password." if not ok else "Account inactive."))
        db.commit()
        raise NotAuthenticated(GENERIC_LOGIN_ERROR, code="invalid_credentials")

    emp = db.get(Employee, user.employee_id)
    if not emp or emp.status != "active":
        fail("Directory record is not active.")
        db.commit()
        raise NotAuthenticated(GENERIC_LOGIN_ERROR, code="invalid_credentials")

    if not org_is_active(db, user.org_id):
        # Only revealed after the password was verified, so it does not help account enumeration.
        fail("Organisation is suspended or scheduled for deletion.")
        db.commit()
        raise NotAuthenticated("Your organisation's workspace is not active. Contact your administrator.", code="org_inactive")

    if needs_rehash(user.password_hash or ""):
        user.password_hash = hash_password(password)
    if not user.mfa_enabled:
        # With MFA the sign-in is not complete yet: the failure counter is cleared only after the
        # second factor succeeds, so new sessions cannot be used to reset guesses at the code.
        user.failed_login_count = 0
        user.locked_until = None
    from app.services.tenancy import ip_allowed, org_settings

    org = db.get(Organization, user.org_id)
    if org is not None and not ip_allowed(org, ip):
        fail("Address not on the organisation's IP allowlist.")
        db.commit()
        raise Forbidden("Sign-in from this network is not allowed by your organisation.", code="ip_not_allowed")
    user.last_login_at = now
    db.add(LoginAttempt(email=email_n, ip=ip, success=True))
    mfa_state = "pending" if user.mfa_enabled else ("enroll" if org is not None and org_settings(org).require_mfa else "ok")
    issued = _open_session(db, user, ip, user_agent, mfa_state=mfa_state)
    if mfa_state == "pending":
        audit.record(
            db,
            action="LOGIN_MFA_REQUIRED",
            actor_id=user.employee_id,
            employee_id=user.employee_id,
            resource="session",
            details="Password verified; waiting for the second factor.",
            ip=ip,
        )
    else:
        audit.record(
            db,
            action="LOGIN_SUCCEEDED",
            actor_id=user.employee_id,
            employee_id=user.employee_id,
            resource="session",
            details=f"Signed in ({user.app_role})."
            + (" Two-factor enrolment required by the organisation." if mfa_state == "enroll" else ""),
            ip=ip,
        )
    db.commit()
    return user, issued


def _open_session(db: Session, user: UserAccount, ip: str | None, user_agent: str, *, mfa_state: str = "ok") -> IssuedSession:
    s = get_settings()
    token, csrf = new_token(), new_token()
    now = utcnow()
    sess = AuthSession(
        token_hash=token_hash(token),
        csrf_hash=token_hash(csrf),
        user_id=user.id,
        created_at=now,
        last_seen_at=now,
        expires_at=now + timedelta(hours=s.session_absolute_hours),
        ip=ip,
        user_agent=(user_agent or "")[:300],
        mfa_state=mfa_state,
    )
    db.add(sess)
    db.flush()
    return IssuedSession(token, csrf, sess)


def resolve_session(db: Session, token: str | None) -> tuple[AuthSession, UserAccount] | None:
    """Return the live session for a cookie token, enforcing idle and absolute timeouts."""
    if not token or len(token) > 200:
        return None
    s = get_settings()
    now = utcnow()
    hit = _lookup(db, "privex_auth_session", token_hash(token))
    if not hit:
        return None
    set_tenant(db, hit[1])
    sess = db.get(AuthSession, hit[0])
    if not sess or sess.revoked_at or sess.expires_at <= now:
        return None
    if sess.last_seen_at + timedelta(minutes=s.session_idle_minutes) <= now:
        sess.revoked_at = now
        db.commit()
        return None
    user = db.get(UserAccount, sess.user_id)
    if not user or not user.is_active:
        return None
    emp = db.get(Employee, user.employee_id)
    if not emp or emp.status != "active":
        return None
    if not org_is_active(db, user.org_id):
        return None
    # Sliding idle window; avoid a write on every request.
    if (now - sess.last_seen_at) > timedelta(seconds=60):
        sess.last_seen_at = now
        db.commit()
    return sess, user


def logout(db: Session, sess: AuthSession, user: UserAccount, ip: str | None) -> None:
    sess.revoked_at = utcnow()
    audit.record(db, action="LOGOUT", actor_id=user.employee_id, employee_id=user.employee_id, resource="session", ip=ip)
    db.commit()


def revoke_all_sessions(
    db: Session, user: UserAccount, *, actor_id: str, reason: str, ip: str | None, except_session_id: int | None = None
) -> int:
    q = update(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None))
    if except_session_id is not None:
        q = q.where(AuthSession.id != except_session_id)
    n = db.execute(q.values(revoked_at=utcnow())).rowcount or 0
    audit.record(
        db,
        action="SESSIONS_REVOKED",
        actor_id=actor_id,
        employee_id=user.employee_id,
        resource="session",
        details=f"{n} session(s) revoked. {reason}",
        ip=ip,
    )
    return n


# ---------------------------------------------------------------- passwords


def _check_policy(user: UserAccount, password: str) -> None:
    from sqlalchemy.orm import object_session

    from app.services.tenancy import org_settings

    # The organisation may require longer passwords than the platform minimum, never shorter.
    min_len = get_settings().password_min_length
    sess = object_session(user)
    if sess is not None and user.org_id:
        org = sess.get(Organization, user.org_id)
        if org is not None:
            min_len = max(min_len, org_settings(org).password_min_length)
    err = password_policy_error(password, email=user.email, min_length=min_len)
    if err:
        raise PolicyViolation(err, code="weak_password")


def set_password(db: Session, user: UserAccount, password: str) -> None:
    _check_policy(user, password)
    user.password_hash = hash_password(password)
    user.password_changed_at = utcnow()
    user.failed_login_count = 0
    user.locked_until = None


def change_password(db: Session, user: UserAccount, sess: AuthSession, current: str, new: str, ip: str | None) -> None:
    if not verify_password(user.password_hash, current):
        audit.record(
            db,
            action="PASSWORD_CHANGE_FAILED",
            actor_id=user.employee_id,
            employee_id=user.employee_id,
            resource="account",
            details="Current password incorrect.",
            ip=ip,
        )
        db.commit()
        raise AppError("Current password is incorrect.", code="invalid_credentials", status_code=400)
    set_password(db, user, new)
    revoke_all_sessions(
        db, user, actor_id=user.employee_id, reason="Password changed; other sessions signed out.", ip=ip, except_session_id=sess.id
    )
    audit.record(db, action="PASSWORD_CHANGED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()


def _issue_token(db: Session, user: UserAccount, purpose: str, lifetime: timedelta) -> str:
    # Invalidate earlier unused tokens of the same purpose.
    db.execute(
        update(AuthToken)
        .where(AuthToken.user_id == user.id, AuthToken.purpose == purpose, AuthToken.used_at.is_(None))
        .values(used_at=utcnow())
    )
    raw = new_token()
    db.add(AuthToken(user_id=user.id, purpose=purpose, token_hash=token_hash(raw), expires_at=utcnow() + lifetime))
    db.flush()
    return raw


def _consume_token(db: Session, raw: str, purpose: str) -> UserAccount:
    hit = _lookup(db, "privex_auth_token", token_hash(raw)) if raw and len(raw) <= 200 else None
    if hit:
        set_tenant(db, hit[1])
    tok = db.scalar(select(AuthToken).where(AuthToken.id == hit[0], AuthToken.purpose == purpose).with_for_update()) if hit else None
    if not tok or tok.used_at or tok.expires_at <= utcnow():
        raise AppError("This link is invalid or has expired.", code="invalid_token", status_code=400)
    tok.used_at = utcnow()
    user = db.get(UserAccount, tok.user_id)
    if not user or not org_is_active(db, user.org_id):
        raise AppError("This link is invalid or has expired.", code="invalid_token", status_code=400)
    return user


def request_password_reset(db: Session, email: str, ip: str | None) -> None:
    """Always behaves the same whether or not the account exists (no account enumeration)."""
    user = find_account_by_email(db, email)
    if user and user.is_active and org_is_active(db, user.org_id):
        raw = _issue_token(db, user, "password_reset", timedelta(minutes=get_settings().reset_token_minutes))
        audit.record(db, action="PASSWORD_RESET_REQUESTED", actor_id="anonymous", employee_id=user.employee_id, resource="account", ip=ip)
        db.commit()
        get_mailer().send_password_reset(user.email, raw)
    elif user:
        audit.record(
            db,
            action="PASSWORD_RESET_REQUESTED",
            actor_id="anonymous",
            employee_id=user.employee_id,
            resource="account",
            details="Account or organisation inactive; nothing sent.",
            ip=ip,
        )
        db.commit()
    else:
        log.info("password reset requested for unknown account", extra={"ip": ip})


def reset_password(db: Session, raw: str, new: str, ip: str | None) -> None:
    user = _consume_token(db, raw, "password_reset")
    set_password(db, user, new)
    revoke_all_sessions(db, user, actor_id=user.employee_id, reason="Password reset.", ip=ip)
    audit.record(db, action="PASSWORD_RESET_COMPLETED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()


def activate_account(db: Session, raw: str, password: str, ip: str | None) -> UserAccount:
    user = _consume_token(db, raw, "activation")
    set_password(db, user, password)
    user.is_active = True
    audit.record(db, action="ACCOUNT_ACTIVATED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()
    return user


# ---------------------------------------------------------------- administration


def create_account(db: Session, *, employee_id: str, app_role: str, actor_id: str, ip: str | None) -> tuple[UserAccount, str]:
    """Create a sign-in account for a directory person and return a one-time activation token."""
    emp = db.get(Employee, employee_id)
    if not emp:
        raise NotFound("Employee not found.")
    if emp.account_type != "human":
        raise PolicyViolation("Shared and service accounts cannot sign in to PRIVEX.")
    if emp.status != "active":
        raise PolicyViolation("Only active employees can be given an account.")
    if db.scalar(select(UserAccount).where(UserAccount.employee_id == employee_id)):
        raise Conflict("This employee already has an account.")
    if email_registered(db, emp.email):
        raise Conflict("This e-mail address is already used by another PRIVEX account.")
    enforce_user_limit(db)
    user = UserAccount(employee_id=emp.id, email=_norm(emp.email), app_role=app_role, is_active=False)
    db.add(user)
    db.flush()
    raw = _issue_token(db, user, "activation", timedelta(hours=get_settings().activation_token_hours))
    audit.record(
        db,
        action="ACCOUNT_CREATED",
        actor_id=actor_id,
        employee_id=emp.id,
        resource="account",
        new_state=f"role={app_role}, pending activation",
        ip=ip,
    )
    db.commit()
    return user, raw


def enforce_user_limit(db: Session) -> None:
    """Plan limit on sign-in accounts (active or pending) for the current organisation."""
    from app.db.session import require_org

    org = db.get(Organization, require_org(db))
    if org and org.max_users is not None:
        n = db.scalar(select(func.count()).select_from(UserAccount)) or 0
        if n >= org.max_users:
            raise PolicyViolation(
                f"Your plan allows {org.max_users} user accounts. Remove an account or upgrade the plan.", code="plan_limit"
            )


def set_account_active(db: Session, user: UserAccount, active: bool, *, actor_id: str, ip: str | None) -> None:
    if user.employee_id == actor_id and not active:
        raise PolicyViolation("You cannot deactivate your own account.")
    if not active and user.app_role in ADMIN_ROLES:
        _ensure_other_admin(db, user)
    user.is_active = active
    if not active:
        revoke_all_sessions(db, user, actor_id=actor_id, reason="Account deactivated.", ip=ip)
    audit.record(
        db,
        action="ACCOUNT_ACTIVATED" if active else "ACCOUNT_DEACTIVATED",
        actor_id=actor_id,
        employee_id=user.employee_id,
        resource="account",
        ip=ip,
    )
    db.commit()


def set_app_role(db: Session, user: UserAccount, role: str, *, actor_id: str, ip: str | None, actor_is_owner: bool = False) -> None:
    if user.employee_id == actor_id:
        raise PolicyViolation("You cannot change your own application role.")
    if (role == "org_owner" or user.app_role == "org_owner") and not actor_is_owner:
        raise PolicyViolation("Only an organisation owner can grant or remove the owner role.")
    if user.app_role in ADMIN_ROLES and role not in ADMIN_ROLES:
        _ensure_other_admin(db, user)
    if user.app_role == "org_owner" and role != "org_owner":
        _ensure_other_owner(db, user)
    before = user.app_role
    user.app_role = role
    revoke_all_sessions(db, user, actor_id=actor_id, reason="Role changed; user must sign in again.", ip=ip)
    audit.record(
        db,
        action="ROLE_CHANGED",
        actor_id=actor_id,
        employee_id=user.employee_id,
        resource="account",
        previous_state=before,
        new_state=role,
        ip=ip,
    )
    db.commit()


def set_custom_role(db: Session, user: UserAccount, role_id: int | None, *, actor_id: str, ip: str | None) -> None:
    if user.employee_id == actor_id:
        raise PolicyViolation("You cannot change your own role.")
    before = user.custom_role_id
    user.custom_role_id = role_id
    revoke_all_sessions(db, user, actor_id=actor_id, reason="Custom role changed; user must sign in again.", ip=ip)
    audit.record(
        db,
        action="ROLE_CHANGED",
        actor_id=actor_id,
        employee_id=user.employee_id,
        resource="account custom role",
        previous_state=str(before or "none"),
        new_state=str(role_id or "none"),
        ip=ip,
    )
    db.commit()


def _ensure_other_admin(db: Session, user: UserAccount) -> None:
    others = db.scalar(
        select(func.count())
        .select_from(UserAccount)
        .where(UserAccount.app_role.in_(ADMIN_ROLES), UserAccount.is_active.is_(True), UserAccount.id != user.id)
    )
    if not others:
        raise PolicyViolation("At least one active governance administrator must remain.")


def _ensure_other_owner(db: Session, user: UserAccount) -> None:
    others = db.scalar(
        select(func.count())
        .select_from(UserAccount)
        .where(UserAccount.app_role == "org_owner", UserAccount.is_active.is_(True), UserAccount.id != user.id)
    )
    if not others:
        raise PolicyViolation("At least one active organisation owner must remain.")


def issue_activation_link(db: Session, user: UserAccount, *, actor_id: str, ip: str | None) -> str:
    raw = _issue_token(db, user, "activation", timedelta(hours=get_settings().activation_token_hours))
    audit.record(db, action="ACTIVATION_REISSUED", actor_id=actor_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()
    return raw
