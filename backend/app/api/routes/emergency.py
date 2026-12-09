"""Emergency (break-glass) endpoints and job administration."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.api.deps import Ctx, current_ctx
from app.core.errors import Forbidden
from app.models import JobRun
from app.schemas.governance import Ident, Privilege
from app.services import emergency
from app.services.hooks import after_change
from app.services.snapshot import iso

router = APIRouter(tags=["emergency"])


class _B(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EmergencyIn(_B):
    requester_id: str | None = Field(default=None, max_length=32)
    database_id: str = Field(min_length=1, max_length=32)
    schema_name: str | None = Ident
    privileges: list[Privilege] = Field(min_length=1, max_length=7)
    reason: str = Field(min_length=20, max_length=2000)
    incident_ref: str = Field(min_length=5, max_length=32)
    duration_hours: int = Field(ge=1, le=8)


class DecisionIn(_B):
    approve: bool
    comment: str = Field(default="", max_length=1000)


class ActionIn(_B):
    text: str = Field(min_length=1, max_length=2000)


class ReviewIn(_B):
    outcome: Literal["Justified", "Not justified", "Needs follow-up"]
    notes: str = Field(min_length=15, max_length=4000)


class GroupsIn(_B):
    groups: list[str] = Field(max_length=50)


@router.post("/emergency", status_code=201)
def open_emergency(body: EmergencyIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    em = emergency.open_emergency(
        ctx.db,
        ctx.principal,
        requester_id=body.requester_id or ctx.principal.employee_id,
        database_id=body.database_id,
        schema=body.schema_name,
        privileges=list(body.privileges),
        reason=body.reason,
        incident_ref=body.incident_ref,
        duration_hours=body.duration_hours,
    )
    after_change(ctx.db)
    return {"id": em.id, "status": em.status, "activationMode": em.activation_mode, "expiresAt": iso(em.expires_at)}


@router.post("/emergency/{emergency_id}/decision")
def decide(emergency_id: str, body: DecisionIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    em = emergency.decide_request(ctx.db, ctx.principal, emergency_id, approve=body.approve, comment=body.comment)
    after_change(ctx.db)
    return {"id": em.id, "status": em.status, "expiresAt": iso(em.expires_at)}


@router.post("/emergency/{emergency_id}/revoke")
def revoke(emergency_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    em = emergency.revoke(ctx.db, ctx.principal, emergency_id)
    after_change(ctx.db)
    return {"id": em.id, "status": em.status}


@router.post("/emergency/{emergency_id}/actions")
def log_action(emergency_id: str, body: ActionIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    em = emergency.log_action(ctx.db, ctx.principal, emergency_id, body.text)
    return {"id": em.id}


@router.post("/emergency/{emergency_id}/review")
def review(emergency_id: str, body: ReviewIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    em = emergency.complete_review(ctx.db, ctx.principal, emergency_id, outcome=body.outcome, notes=body.notes)
    after_change(ctx.db)
    return {"id": em.id, "reviewStatus": em.review_status, "outcome": em.review_outcome}


@router.get("/emergency/policy")
def policy(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return {
        "eligibleGroups": emergency.eligible_groups(ctx.db),
        "maxHours": 8,
        "forbiddenPrivileges": sorted(emergency.FORBIDDEN_PRIVS),
        "canSelfActivateOn": sorted(ctx.principal.owned_db_ids) if not ctx.principal.is_admin else ["*"],
    }


@router.put("/emergency/policy/groups")
def set_groups(body: GroupsIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    return {"eligibleGroups": emergency.set_eligible_groups(ctx.db, ctx.principal, body.groups)}


@router.get("/system/jobs")
def job_history(ctx: Ctx = Depends(current_ctx)) -> list[dict[str, Any]]:
    if not ctx.principal.is_admin:
        raise Forbidden("Only a governance administrator can view job history.")
    # Row-level security limits job_runs to this organisation; the explicit filter is defence in depth.
    rows = ctx.db.scalars(select(JobRun).where(JobRun.org_id == ctx.principal.org_id).order_by(JobRun.id.desc()).limit(100)).all()
    return [
        {"job": r.job, "startedAt": iso(r.started_at), "finishedAt": iso(r.finished_at), "ok": r.ok, "changed": r.changed, "error": r.error}
        for r in rows
    ]
