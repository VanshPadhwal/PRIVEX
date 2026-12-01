"""Auth request/response models. Explicit fields only (extra keys are rejected — no mass assignment)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)


# Sign-in identifiers are matched exactly against stored accounts, so no format validation is needed
# (and reserved domains such as *.example used by the demo directory must be accepted).
Email = Field(min_length=3, max_length=254)


class LoginIn(Strict):
    email: str = Email
    password: str = Field(min_length=1, max_length=256)


class PasswordChangeIn(Strict):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class ForgotIn(Strict):
    email: str = Email


class TokenPasswordIn(Strict):
    token: str = Field(min_length=20, max_length=200)
    new_password: str = Field(min_length=1, max_length=256)


class OrgOut(BaseModel):
    id: int
    name: str
    slug: str
    plan: str
    status: str


class MeOut(BaseModel):
    employee_id: str
    name: str
    email: str
    title: str
    app_role: str
    roles: list[str]
    permissions: list[str]
    custom_role: str | None
    organization: OrgOut
    # "ok", "pending" (second factor still required) or "enroll" (organisation requires MFA set-up).
    mfa_state: str
    mfa_enabled: bool
    mfa_required_by_org: bool
    owned_database_ids: list[str]
    session_expires_at: datetime
    idle_timeout_minutes: int


class AccountOut(BaseModel):
    id: int
    employee_id: str
    name: str
    email: str
    app_role: str
    custom_role_id: int | None
    is_active: bool
    has_password: bool
    mfa_enabled: bool
    locked_until: datetime | None
    last_login_at: datetime | None


class AccountCreateIn(Strict):
    employee_id: str = Field(min_length=1, max_length=32)
    app_role: Literal["org_owner", "governance_admin", "db_admin", "security_officer", "auditor", "employee"] = "employee"


class AccountCreatedOut(BaseModel):
    account: AccountOut
    activation_token: str
    activation_path: str
    expires_hours: int


class RoleIn(Strict):
    app_role: Literal["org_owner", "governance_admin", "db_admin", "security_officer", "auditor", "employee"]
    # Optional organisation-defined role (its permissions are added); null removes it.
    custom_role_id: int | None = None


class ActiveIn(Strict):
    is_active: bool
