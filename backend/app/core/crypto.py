"""Encryption of connector secrets at rest (Fernet: AES-128-CBC + HMAC-SHA256, from ``cryptography``).

``PRIVEX_DATA_ENCRYPTION_KEY`` may hold several comma-separated keys: the first encrypts, all
decrypt — rotate by prepending a new key and re-saving connections. Losing every key makes stored
secrets unrecoverable (connections must then be re-entered).
"""

from __future__ import annotations

from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import get_settings


@lru_cache
def _fernet() -> MultiFernet:
    keys = [k.strip() for k in get_settings().data_encryption_key.get_secret_value().split(",") if k.strip()]
    return MultiFernet([Fernet(k.encode()) for k in keys])


def encrypt(plaintext: str) -> bytes:
    return _fernet().encrypt(plaintext.encode())


def decrypt(token: bytes) -> str:
    try:
        return _fernet().decrypt(token).decode()
    except InvalidToken as exc:  # wrong or rotated-away key
        raise ValueError("Stored secret cannot be decrypted with the configured key(s).") from exc


def reset_cache() -> None:
    _fernet.cache_clear()
