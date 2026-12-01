"""Sign-in identities, sessions, login attempts and single-use tokens."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, LargeBinary, String, func
from sqlalchemy.dialects.postgresql import INET
from sqlalchemy.orm import Mapped, mapped_column

from app.core.rbac import APP_ROLES
from app.db.base import Base, TenantMixin, TimestampMixin
from app.models.common import IdStr, in_check

TOKEN_PURPOSES = ("activation", "password_reset")
# Session second-factor state: ok, pending (password verified, TOTP/recovery code still required),
# enroll (the organisation requires MFA and the user must set it up before doing anything else).
MFA_STATES = ("ok", "pending", "enroll")


class UserAccount(TenantMixin, TimestampMixin, Base):
    """Credentials for a person who signs in. Application role is stored here and never taken from the client.

    ``database owner`` is not an application role: it is derived from ``database_owners``. The e-mail
    is unique across the platform: one sign-in identity belongs to exactly one organisation.
    """

    __tablename__ = "user_accounts"
    __table_args__ = (in_check("app_role", APP_ROLES, "app_role_valid"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    employee_id: Mapped[str] = mapped_column(IdStr, ForeignKey("employees.id", ondelete="CASCADE"), unique=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    # NULL until the account is activated with a password; never a default value.
    password_hash: Mapped[str | None] = mapped_column(String(255))
    app_role: Mapped[str] = mapped_column(String(32), default="employee", server_default="employee")
    # Optional organisation-defined role whose permissions are added to the built-in role's.
    custom_role_id: Mapped[int | None] = mapped_column(ForeignKey("org_roles.id", ondelete="SET NULL"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # TOTP second factor (RFC 6238). The shared secret is encrypted at rest (Fernet) and never returned
    # after enrolment; ``mfa_last_step`` blocks replay of a code within its time window.
    mfa_secret_ciphertext: Mapped[bytes | None] = mapped_column(LargeBinary)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    mfa_enabled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    mfa_last_step: Mapped[int | None] = mapped_column(BigInteger)


class AuthSession(TenantMixin, Base):
    """Server-side session. Only the SHA-256 hash of the opaque token is stored."""

    __tablename__ = "sessions"
    __table_args__ = (in_check("mfa_state", MFA_STATES, "mfa_state_valid"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    csrf_hash: Mapped[str] = mapped_column(String(64))
    user_id: Mapped[int] = mapped_column(ForeignKey("user_accounts.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ip: Mapped[str | None] = mapped_column(INET)
    user_agent: Mapped[str] = mapped_column(String(300), default="", server_default="")
    mfa_state: Mapped[str] = mapped_column(String(16), default="ok", server_default="ok")
    mfa_failures: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class MfaRecoveryCode(TenantMixin, Base):
    """Single-use recovery code (SHA-256 of a high-entropy random code; the code itself is shown once)."""

    __tablename__ = "mfa_recovery_codes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("user_accounts.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    __table_args__ = (Index("ix_login_attempts_ip_at", "ip", "at"), Index("ix_login_attempts_email_at", "email", "at"))
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(254))
    ip: Mapped[str | None] = mapped_column(INET)
    success: Mapped[bool] = mapped_column(Boolean)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuthToken(TenantMixin, Base):
    """Single-use activation or password-reset token (hash only)."""

    __tablename__ = "auth_tokens"
    __table_args__ = (in_check("purpose", TOKEN_PURPOSES, "purpose_valid"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("user_accounts.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(32))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
