"""Password hashing (Argon2id), password policy and opaque token helpers."""

from __future__ import annotations

import hashlib
import hmac
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

# argon2-cffi's PasswordHasher uses Argon2id with RFC 9106 "low memory" parameters by default.
_hasher = PasswordHasher()

# A small deny-list of passwords that satisfy length rules but are trivially guessable.
COMMON_PASSWORDS = {
    "password1234",
    "passwordpassword",
    "123456789012",
    "qwertyuiopas",
    "letmein12345",
    "welcome12345",
    "administrator",
    "privexprivex",
    "changeme1234",
    "iloveyou1234",
    "admin1234567",
    "p@ssw0rd1234",
}


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    if not password_hash:
        # Spend comparable time so unknown/inactive accounts are not distinguishable by timing.
        _hasher.hash(password)
        return False
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def password_policy_error(password: str, *, email: str, min_length: int) -> str | None:
    if len(password) < min_length:
        return f"Password must be at least {min_length} characters."
    if len(password) > 256:
        return "Password must be at most 256 characters."
    if password.lower() in COMMON_PASSWORDS:
        return "This password is too common."
    local = email.split("@", 1)[0].lower()
    if local and len(local) >= 4 and local in password.lower():
        return "Password must not contain your email name."
    if len(set(password)) < 6:
        return "Password must contain more distinct characters."
    return None


def new_token(nbytes: int = 32) -> str:
    """URL-safe random token (256 bits by default)."""
    return secrets.token_urlsafe(nbytes)


def token_hash(token: str) -> str:
    """Tokens are stored only as SHA-256 digests (they are high-entropy, so no salt/KDF is needed)."""
    return hashlib.sha256(token.encode()).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())
