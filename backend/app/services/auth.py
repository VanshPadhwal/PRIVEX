"""Authentication: login with lockout, server-side sessions, password lifecycle and account tokens."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, Conflict, NotAuthenticated, NotFound, PolicyViolation, RateLimited
from app.core.security import hash_password, needs_rehash, new_token, password_policy_error, token_hash, verify_password
from app.models import AuthSession, AuthToken, Employee, LoginAttempt, UserAccount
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
        audit.record(
            db,
            action="LOGIN_THROTTLED",
            actor_id="anonymous",
            resource=email_n,
            details="Too many failed attempts from this address.",
            ip=ip,
        )
        db.commit()
        raise RateLimited("Too many attempts. Try again later.")

    user = db.scalar(select(UserAccount).where(UserAccount.email == email_n).with_for_update())
    ok = verify_password(user.password_hash if user else None, password)

    def fail(reason: str) -> None:
        db.add(LoginAttempt(email=email_n, ip=ip, success=False))
        audit.record(
            db,
            action="LOGIN_FAILED",
            actor_id="anonymous",
            employee_id=user.employee_id if user else None,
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

    if needs_rehash(user.password_hash or ""):
        user.password_hash = hash_password(password)
    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now
    db.add(LoginAttempt(email=email_n, ip=ip, success=True))
    issued = _open_session(db, user, ip, user_agent)
    audit.record(
        db,
        action="LOGIN_SUCCEEDED",
        actor_id=user.employee_id,
        employee_id=user.employee_id,
        resource="session",
        details=f"Signed in ({user.app_role}).",
        ip=ip,
    )
    db.commit()
    return user, issued


def _open_session(db: Session, user: UserAccount, ip: str | None, user_agent: str) -> IssuedSession:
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
    sess = db.scalar(select(AuthSession).where(AuthSession.token_hash == token_hash(token)))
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
    err = password_policy_error(password, email=user.email, min_length=get_settings().password_min_length)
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
    tok = db.scalar(select(AuthToken).where(AuthToken.token_hash == token_hash(raw), AuthToken.purpose == purpose).with_for_update())
    if not tok or tok.used_at or tok.expires_at <= utcnow():
        raise AppError("This link is invalid or has expired.", code="invalid_token", status_code=400)
    tok.used_at = utcnow()
    user = db.get(UserAccount, tok.user_id)
    if not user:
        raise AppError("This link is invalid or has expired.", code="invalid_token", status_code=400)
    return user


def request_password_reset(db: Session, email: str, ip: str | None) -> None:
    """Always behaves the same whether or not the account exists (no account enumeration)."""
    user = db.scalar(select(UserAccount).where(UserAccount.email == _norm(email)))
    if user and user.is_active:
        raw = _issue_token(db, user, "password_reset", timedelta(minutes=get_settings().reset_token_minutes))
        audit.record(db, action="PASSWORD_RESET_REQUESTED", actor_id="anonymous", employee_id=user.employee_id, resource="account", ip=ip)
        db.commit()
        get_mailer().send_password_reset(user.email, raw)
    else:
        audit.record(
            db,
            action="PASSWORD_RESET_REQUESTED",
            actor_id="anonymous",
            resource=_norm(email)[:254],
            details="No active account; nothing sent.",
            ip=ip,
        )
        db.commit()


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


def set_account_active(db: Session, user: UserAccount, active: bool, *, actor_id: str, ip: str | None) -> None:
    if user.employee_id == actor_id and not active:
        raise PolicyViolation("You cannot deactivate your own account.")
    if not active and user.app_role == "governance_admin":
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


def set_app_role(db: Session, user: UserAccount, role: str, *, actor_id: str, ip: str | None) -> None:
    if user.employee_id == actor_id:
        raise PolicyViolation("You cannot change your own application role.")
    if user.app_role == "governance_admin" and role != "governance_admin":
        _ensure_other_admin(db, user)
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


def _ensure_other_admin(db: Session, user: UserAccount) -> None:
    others = db.scalar(
        select(func.count())
        .select_from(UserAccount)
        .where(UserAccount.app_role == "governance_admin", UserAccount.is_active.is_(True), UserAccount.id != user.id)
    )
    if not others:
        raise PolicyViolation("At least one active governance administrator must remain.")


def issue_activation_link(db: Session, user: UserAccount, *, actor_id: str, ip: str | None) -> str:
    raw = _issue_token(db, user, "activation", timedelta(hours=get_settings().activation_token_hours))
    audit.record(db, action="ACTIVATION_REISSUED", actor_id=actor_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()
    return raw
