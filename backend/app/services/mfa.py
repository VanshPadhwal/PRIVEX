"""TOTP second factor (RFC 6238 via ``pyotp``) and single-use recovery codes.

- The shared secret is generated with ``pyotp.random_base32`` (160 bits from ``secrets``) and stored
  encrypted with the platform data key; it is returned exactly once, during set-up.
- A code is accepted for the current 30-second step and one step either side (clock drift), and
  never twice: the last accepted step is stored and earlier or equal steps are rejected (replay).
- Recovery codes are 10 random 80-bit codes, stored as SHA-256 hashes and usable once each.
- Five wrong codes during sign-in end the pending session; the password step must be repeated,
  which is itself subject to account lockout and IP throttling.
"""

from __future__ import annotations

import hashlib
import secrets
import time
from datetime import timedelta

import pyotp
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.crypto import decrypt, encrypt
from app.core.errors import AppError, Conflict, PolicyViolation
from app.core.security import verify_password
from app.models import AuthSession, MfaRecoveryCode, UserAccount
from app.services import audit
from app.services.clock import utcnow

ISSUER = "PRIVEX"
RECOVERY_CODES = 10
MAX_FAILURES = 5
STEP = 30


def _hash(code: str) -> str:
    return hashlib.sha256(code.strip().replace("-", "").lower().encode()).hexdigest()


def _totp(user: UserAccount) -> pyotp.TOTP:
    if not user.mfa_secret_ciphertext:
        raise PolicyViolation("Two-factor authentication is not set up.")
    return pyotp.TOTP(decrypt(user.mfa_secret_ciphertext), interval=STEP)


def check_totp(user: UserAccount, code: str, now: float | None = None) -> bool:
    """Verify a 6-digit code (±1 step) and record its step so it cannot be replayed."""
    code = (code or "").strip().replace(" ", "")
    if not (len(code) == 6 and code.isdigit()):
        return False
    totp = _totp(user)
    t = int(now if now is not None else time.time())
    for offset in (0, -1, 1):
        step = t // STEP + offset
        if secrets.compare_digest(totp.at(step * STEP), code):
            if user.mfa_last_step is not None and step <= user.mfa_last_step:
                return False  # replay of an already used code
            user.mfa_last_step = step
            return True
    return False


def _new_recovery_codes(db: Session, user: UserAccount) -> list[str]:
    db.execute(delete(MfaRecoveryCode).where(MfaRecoveryCode.user_id == user.id))
    codes = []
    for _ in range(RECOVERY_CODES):
        raw = secrets.token_hex(10)  # 80 bits
        code = f"{raw[:5]}-{raw[5:10]}-{raw[10:15]}-{raw[15:]}"
        db.add(MfaRecoveryCode(user_id=user.id, code_hash=_hash(code)))
        codes.append(code)
    db.flush()
    return codes


def start_setup(db: Session, user: UserAccount, *, ip: str | None) -> dict[str, str]:
    if user.mfa_enabled:
        raise Conflict("Two-factor authentication is already on. Turn it off first to enrol a new device.")
    secret = pyotp.random_base32()
    user.mfa_secret_ciphertext = encrypt(secret)
    user.mfa_last_step = None
    audit.record(db, action="MFA_SETUP_STARTED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()
    uri = pyotp.TOTP(secret, interval=STEP).provisioning_uri(name=user.email, issuer_name=ISSUER)
    return {"secret": secret, "otpauthUri": uri}


def enable(db: Session, user: UserAccount, sess: AuthSession, code: str, *, ip: str | None) -> list[str]:
    if user.mfa_enabled:
        raise Conflict("Two-factor authentication is already on.")
    if not check_totp(user, code):
        raise AppError("That code is not valid. Check the time on your device and try again.", code="invalid_mfa_code", status_code=400)
    user.mfa_enabled, user.mfa_enabled_at = True, utcnow()
    codes = _new_recovery_codes(db, user)
    sess.mfa_state = "ok"
    # Other sessions were opened without the second factor: end them.
    db.execute(
        update(AuthSession)
        .where(AuthSession.user_id == user.id, AuthSession.id != sess.id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    audit.record(db, action="MFA_ENABLED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()
    return codes


def verify_sign_in(
    db: Session, user: UserAccount, sess: AuthSession, *, code: str | None, recovery_code: str | None, ip: str | None
) -> None:
    """Complete a pending sign-in with a TOTP code or a recovery code."""
    if sess.mfa_state != "pending":
        raise Conflict("No second-factor check is pending for this session.")
    now = utcnow()
    if user.locked_until and user.locked_until > now:
        sess.revoked_at = now
        db.commit()
        raise AppError(
            "Account temporarily locked after repeated failed sign-ins. Try again later.", code="account_locked", status_code=401
        )
    ok, how = False, "authenticator code"
    if recovery_code:
        rc = db.scalar(
            select(MfaRecoveryCode)
            .where(MfaRecoveryCode.user_id == user.id, MfaRecoveryCode.code_hash == _hash(recovery_code), MfaRecoveryCode.used_at.is_(None))
            .with_for_update()
        )
        if rc:
            rc.used_at, ok, how = utcnow(), True, "recovery code"
    elif code:
        ok = check_totp(user, code)
    if not ok:
        sess.mfa_failures += 1
        # Wrong codes also count toward the account lockout (shared with wrong passwords), so opening
        # new sessions with a known password cannot be used to keep guessing codes.
        settings = get_settings()
        user.failed_login_count += 1
        locked = user.failed_login_count >= settings.login_max_failures
        if locked:
            user.locked_until = now + timedelta(minutes=settings.login_lockout_minutes)
            user.failed_login_count = 0
            audit.record(
                db,
                action="ACCOUNT_LOCKED",
                actor_id="system",
                employee_id=user.employee_id,
                resource="account",
                details=f"Locked for {settings.login_lockout_minutes} minutes after repeated wrong second-factor codes.",
                ip=ip,
            )
        ended = sess.mfa_failures >= MAX_FAILURES or locked
        if ended:
            sess.revoked_at = utcnow()
        audit.record(
            db,
            action="MFA_FAILED",
            actor_id=user.employee_id,
            employee_id=user.employee_id,
            resource="session",
            details=f"Wrong {how}." + (" Sign-in cancelled after repeated failures." if ended else ""),
            ip=ip,
        )
        db.commit()
        if ended:
            raise AppError("Too many wrong codes. Sign in again.", code="mfa_locked", status_code=401)
        raise AppError("That code is not valid.", code="invalid_mfa_code", status_code=400)
    sess.mfa_state, sess.mfa_failures = "ok", 0
    user.failed_login_count = 0
    remaining = None
    if how == "recovery code":
        remaining = len(
            db.scalars(select(MfaRecoveryCode.id).where(MfaRecoveryCode.user_id == user.id, MfaRecoveryCode.used_at.is_(None))).all()
        )
    audit.record(
        db,
        action="LOGIN_SUCCEEDED",
        actor_id=user.employee_id,
        employee_id=user.employee_id,
        resource="session",
        details=f"Signed in with password and {how} ({user.app_role})."
        + (f" {remaining} recovery code(s) left." if remaining is not None else ""),
        ip=ip,
    )
    db.commit()


def disable(db: Session, user: UserAccount, *, password: str, code: str, ip: str | None, org_requires: bool) -> None:
    if not user.mfa_enabled:
        raise Conflict("Two-factor authentication is not on.")
    if org_requires:
        raise PolicyViolation(
            "Your organisation requires two-factor authentication. Ask an administrator to reset it if you lost your device."
        )
    if not verify_password(user.password_hash, password) or not check_totp(user, code):
        raise AppError("Password or code is not valid.", code="invalid_credentials", status_code=400)
    _clear(db, user)
    audit.record(db, action="MFA_DISABLED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()


def regenerate_codes(db: Session, user: UserAccount, code: str, *, ip: str | None) -> list[str]:
    if not user.mfa_enabled:
        raise Conflict("Two-factor authentication is not on.")
    if not check_totp(user, code):
        raise AppError("That code is not valid.", code="invalid_mfa_code", status_code=400)
    codes = _new_recovery_codes(db, user)
    audit.record(
        db, action="MFA_RECOVERY_CODES_REGENERATED", actor_id=user.employee_id, employee_id=user.employee_id, resource="account", ip=ip
    )
    db.commit()
    return codes


def _clear(db: Session, user: UserAccount) -> None:
    user.mfa_enabled, user.mfa_enabled_at, user.mfa_secret_ciphertext, user.mfa_last_step = False, None, None, None
    db.execute(delete(MfaRecoveryCode).where(MfaRecoveryCode.user_id == user.id))


def admin_reset(db: Session, user: UserAccount, *, actor_id: str, ip: str | None) -> None:
    """Lost device: an administrator removes the second factor; the user's sessions end."""
    if user.employee_id == actor_id:
        raise PolicyViolation("You cannot reset your own second factor.")
    _clear(db, user)
    db.execute(update(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None)).values(revoked_at=utcnow()))
    audit.record(db, action="MFA_RESET_BY_ADMIN", actor_id=actor_id, employee_id=user.employee_id, resource="account", ip=ip)
    db.commit()


def recovery_codes_left(db: Session, user: UserAccount) -> int:
    return len(db.scalars(select(MfaRecoveryCode.id).where(MfaRecoveryCode.user_id == user.id, MfaRecoveryCode.used_at.is_(None))).all())
