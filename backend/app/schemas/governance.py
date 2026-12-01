"""Request bodies for governance endpoints. Unknown fields are rejected (no mass assignment);
identity and roles always come from the session, never from these bodies."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Privilege = Literal["SELECT", "INSERT", "UPDATE", "DELETE", "EXECUTE", "CREATE", "ALTER", "DROP", "ADMIN"]
Ident = Field(default=None, min_length=1, max_length=128, pattern=r"^[A-Za-z_][A-Za-z0-9_$]*$")


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RequestCreate(Body):
    requester_id: str | None = Field(
        default=None, max_length=32, description="Defaults to the signed-in person; only administrators may submit for others."
    )
    database_id: str = Field(min_length=1, max_length=32)
    schema_name: str | None = Ident
    table_name: str | None = Ident
    privileges: list[Privilege] = Field(min_length=1, max_length=9)
    duration_hours: int | None = Field(default=None, ge=1, le=24 * 365)
    justification: str = Field(min_length=20, max_length=1000)
    ticket_ref: str | None = Field(default=None, max_length=64)


class RequestDecision(Body):
    approve: bool
    comment: str = Field(default="", max_length=1000)
    # Omit to keep the requested duration; null = permanent (only if requested permanent).
    duration_hours: int | None = Field(default=None, ge=1, le=24 * 365)
    override_duration: bool = False


class Reason(Body):
    reason: str = Field(default="", max_length=1000)


class GrantModify(Body):
    privileges: list[Privilege] = Field(min_length=1, max_length=9)
    schema_name: str | None = Ident
    table_name: str | None = Ident
    reason: str = Field(min_length=5, max_length=1000)


class ExtensionCreate(Body):
    hours: int = Field(ge=1, le=168)
    reason: str = Field(min_length=10, max_length=1000)


class ExtensionDecision(Body):
    approve: bool


class CampaignCreate(Body):
    name: str = Field(min_length=3, max_length=200)
    description: str = Field(default="", max_length=1000)
    reviewer_id: str = Field(min_length=1, max_length=32)
    employee_ids: list[str] = Field(min_length=1, max_length=500)
    database_ids: list[str] | None = None
    deadline_days: int = Field(ge=1, le=90)


class ReviewDecisionIn(Body):
    decision: Literal["keep", "revoke", "modify"]
    comment: str = Field(default="", max_length=1000)
    modified_privileges: list[Privilege] | None = None


class JoinerIn(Body):
    name: str = Field(min_length=2, max_length=160)
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    title: str = Field(min_length=2, max_length=160)
    department_id: str = Field(min_length=1, max_length=32)
    manager_id: str | None = Field(default=None, max_length=32)
    location: str = Field(default="", max_length=120)
    group_ids: list[str] = Field(default_factory=list, max_length=50)


class MoverIn(Body):
    department_id: str = Field(min_length=1, max_length=32)
    title: str = Field(min_length=2, max_length=160)
    manager_id: str | None = Field(default=None, max_length=32)
    remove_group_ids: list[str] = Field(default_factory=list, max_length=50)
    add_group_ids: list[str] = Field(default_factory=list, max_length=50)
    revoke_grant_ids: list[str] = Field(default_factory=list, max_length=200)


class StatusIn(Body):
    status: Literal["active", "suspended"]


class MembershipIn(Body):
    kind: Literal["group", "role"]
    target_id: str = Field(min_length=1, max_length=32)
    add: bool
    reason: str = Field(default="", max_length=1000)


class DemoClockIn(Body):
    offset_hours: int = Field(ge=0, le=24 * 60)
