"""Application settings, loaded from environment variables (prefix ``PRIVEX_``) and ``.env``.

No secret has a usable default: the server refuses to start in production with missing,
placeholder or weak values.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

PLACEHOLDER_MARKERS = ("change-me", "changeme", "placeholder", "example", "xxx")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PRIVEX_", env_file=(".env", "../.env"), extra="ignore")

    env: Literal["development", "test", "production"] = "development"
    database_url: SecretStr = Field(description="SQLAlchemy URL, e.g. postgresql+psycopg://user:pass@host:5432/privex")
    # Owner account used for migrations and for granting the runtime role. When unset, migrations use
    # database_url (simple development setup, not hardened: see docs/SECURITY_ARCHITECTURE.md).
    migration_database_url: SecretStr | None = None
    # Key used to encrypt connector secrets at rest (Fernet, 32 url-safe base64 bytes).
    data_encryption_key: SecretStr
    log_level: str = "INFO"
    log_json: bool = True

    # Sessions & cookies
    session_cookie_name: str = "privex_session"
    csrf_cookie_name: str = "privex_csrf"
    session_idle_minutes: int = Field(30, ge=5, le=24 * 60)
    session_absolute_hours: int = Field(12, ge=1, le=7 * 24)
    cookie_secure: bool = True
    cookie_samesite: Literal["lax", "strict"] = "lax"

    # Brute-force protection
    login_max_failures: int = Field(5, ge=3, le=20)
    login_lockout_minutes: int = Field(15, ge=1, le=24 * 60)
    login_ip_max_attempts: int = Field(30, ge=5)
    login_ip_window_minutes: int = Field(15, ge=1)

    # Password policy
    password_min_length: int = Field(12, ge=10, le=128)
    reset_token_minutes: int = Field(30, ge=5, le=24 * 60)
    activation_token_hours: int = Field(72, ge=1, le=14 * 24)

    # CORS — only needed when the SPA is served from a different origin than the API.
    cors_origins: Annotated[list[str], NoDecode] = []

    # Connector destinations (app/core/netguard.py, app/services/destinations.py). Every destination
    # needs an organisation approval; these operator settings bound what can be approved:
    # - private networks tenants may approve destinations in (customer peering / VPN ranges);
    #   empty = no private destinations at all;
    connector_private_networks: Annotated[list[str], NoDecode] = []
    # - PRIVEX's own infrastructure networks: always refused, whatever a tenant approves;
    infrastructure_networks: Annotated[list[str], NoDecode] = []
    # - development/test only: treat loopback as a private network (refused in production).
    connector_allow_loopback_for_tests: bool = False

    # Demo mode: enables the simulated clock and demo seed helpers. Never enable in production.
    demo_mode: bool = False

    # Self-service workspace registration (POST /api/orgs/register). Unset: enabled outside
    # production only, because without an e-mail provider sign-up cannot verify address ownership.
    public_registration: bool | None = None

    @property
    def registration_enabled(self) -> bool:
        return self.public_registration if self.public_registration is not None else self.env != "production"

    # Background jobs
    jobs_enabled: bool = True
    job_interval_seconds: int = Field(30, ge=5, le=3600)

    # Policy
    max_break_glass_hours: int = 8
    max_privileged_hours: int = 72
    request_sla_days: int = 7

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @field_validator("connector_private_networks", "infrastructure_networks", mode="before")
    @classmethod
    def _split_networks(cls, v: object) -> object:
        import ipaddress

        items = [o.strip() for o in v.split(",") if o.strip()] if isinstance(v, str) else v
        for n in items or []:  # type: ignore[union-attr]
            ipaddress.ip_network(n, strict=False)  # raises → configuration error at start-up
        return items

    @model_validator(mode="after")
    def _production_safety(self) -> Settings:
        if self.env != "production":
            return self
        problems: list[str] = []
        key = self.data_encryption_key.get_secret_value()
        if len(key) < 32 or any(m in key.lower() for m in PLACEHOLDER_MARKERS):
            problems.append("PRIVEX_DATA_ENCRYPTION_KEY is missing, a placeholder or too short")
        if any(m in self.database_url.get_secret_value().lower() for m in PLACEHOLDER_MARKERS):
            problems.append("PRIVEX_DATABASE_URL still contains a placeholder")
        if not self.cookie_secure:
            problems.append("PRIVEX_COOKIE_SECURE must be true in production")
        if self.demo_mode:
            problems.append("PRIVEX_DEMO_MODE must be false in production")
        if self.connector_allow_loopback_for_tests:
            problems.append("PRIVEX_CONNECTOR_ALLOW_LOOPBACK_FOR_TESTS must be false in production")
        if "*" in self.cors_origins:
            problems.append("PRIVEX_CORS_ORIGINS must not contain '*'")
        if not self.migration_database_url:
            problems.append("PRIVEX_MIGRATION_DATABASE_URL must be set so the API runs as a separate least-privileged role")
        else:
            from sqlalchemy.engine import make_url

            if make_url(self.migration_database_url.get_secret_value()).username == make_url(self.database_url.get_secret_value()).username:
                problems.append("PRIVEX_DATABASE_URL must use a different (least-privileged) role than PRIVEX_MIGRATION_DATABASE_URL")
        if problems:
            raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
