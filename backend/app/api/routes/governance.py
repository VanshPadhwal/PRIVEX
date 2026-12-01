"""Governance API: state snapshot, requests, approvals, grants, extensions, reviews, people,
notifications and the demo clock. Handlers stay thin; services enforce authorisation."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import or_, update

from app.api.deps import Ctx, current_ctx
from app.core.config import get_settings
from app.core.errors import NotFound, PolicyViolation
from app.models import Notification, SystemSetting
from app.schemas.governance import (
    CampaignCreate,
    DemoClockIn,
    ExtensionCreate,
    ExtensionDecision,
    GrantModify,
    JoinerIn,
    MembershipIn,
    MoverIn,
    Reason,
    RequestCreate,
    RequestDecision,
    ReviewDecisionIn,
    StatusIn,
)
from app.services import audit, governance, people, reviews
from app.services.authz import require_admin
from app.services.clock import DEMO_CLOCK_KEY, demo_offset_ms
from app.services.hooks import after_change
from app.services.snapshot import build_snapshot

router = APIRouter(tags=["governance"])


def _done(ctx: Ctx, result: dict[str, Any]) -> dict[str, Any]:
    after_change(ctx.db)
    return result


@router.get("/state")
def state(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    """Everything the SPA needs to render, scoped to the signed-in person."""
    return build_snapshot(ctx.db, ctx.principal)


# ---------------------------------------------------------------- requests


@router.post("/requests", status_code=201)
def create_request(body: RequestCreate, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    r = governance.submit_request(
        ctx.db,
        ctx.principal,
        requester_id=body.requester_id or ctx.principal.employee_id,
        database_id=body.database_id,
        schema=body.schema_name,
        table=body.table_name,
        privileges=list(body.privileges),
        duration_hours=body.duration_hours,
        justification=body.justification,
        ticket_ref=body.ticket_ref,
    )
    return _done(ctx, {"id": r.id, "status": r.status})


@router.post("/requests/{request_id}/cancel")
def cancel_request(request_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    r = governance.cancel_request(ctx.db, ctx.principal, request_id)
    return _done(ctx, {"id": r.id, "status": r.status})


@router.post("/requests/{request_id}/decision")
def decide_request(request_id: str, body: RequestDecision, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    kwargs: dict[str, Any] = {"duration_hours": body.duration_hours} if body.override_duration else {}
    r = governance.decide_request(ctx.db, ctx.principal, request_id, approve=body.approve, comment=body.comment, **kwargs)
    return _done(ctx, {"id": r.id, "status": r.status, "grantId": r.grant_id})


# ---------------------------------------------------------------- grants and extensions


@router.post("/grants/{grant_id}/revoke")
def revoke_grant(grant_id: str, body: Reason, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    g = governance.revoke_grant(ctx.db, ctx.principal, grant_id, body.reason)
    return _done(ctx, {"id": g.id, "status": g.status})


@router.post("/grants/{grant_id}/modify")
def modify_grant(grant_id: str, body: GrantModify, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    g = governance.modify_grant(
        ctx.db,
        ctx.principal,
        grant_id,
        privileges=list(body.privileges),
        schema=body.schema_name,
        table=body.table_name,
        reason=body.reason,
    )
    return _done(ctx, {"id": g.id, "privileges": list(g.privileges)})


@router.post("/grants/{grant_id}/extensions", status_code=201)
def request_extension(grant_id: str, body: ExtensionCreate, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    e = governance.request_extension(ctx.db, ctx.principal, grant_id, hours=body.hours, reason=body.reason)
    return _done(ctx, {"id": e.id, "status": e.status})


@router.post("/extensions/{ext_id}/decision")
def decide_extension(ext_id: str, body: ExtensionDecision, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    e = governance.decide_extension(ctx.db, ctx.principal, ext_id, approve=body.approve)
    return _done(ctx, {"id": e.id, "status": e.status})


# ---------------------------------------------------------------- reviews


@router.post("/reviews", status_code=201)
def create_campaign(body: CampaignCreate, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    c = reviews.create_campaign(
        ctx.db,
        ctx.principal,
        name=body.name,
        description=body.description,
        reviewer_id=body.reviewer_id,
        employee_ids=body.employee_ids,
        database_ids=body.database_ids,
        deadline_days=body.deadline_days,
    )
    return _done(ctx, {"id": c.id})


@router.post("/reviews/{campaign_id}/items/{item_id}/decision")
def decide_review_item(campaign_id: str, item_id: str, body: ReviewDecisionIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    i = reviews.decide_item(
        ctx.db,
        ctx.principal,
        campaign_id=campaign_id,
        item_id=item_id,
        decision=body.decision,
        comment=body.comment,
        modified_privileges=list(body.modified_privileges) if body.modified_privileges else None,
    )
    return _done(ctx, {"id": i.id, "decision": i.decision})


# ---------------------------------------------------------------- people (Joiner / Mover / Leaver)


@router.post("/people", status_code=201)
def onboard(body: JoinerIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    e = people.onboard(
        ctx.db,
        ctx.principal,
        name=body.name,
        email=body.email,
        title=body.title,
        department_id=body.department_id,
        manager_id=body.manager_id,
        location=body.location,
        group_ids=body.group_ids,
    )
    return _done(ctx, {"id": e.id})


@router.post("/people/{employee_id}/transfer")
def transfer(employee_id: str, body: MoverIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    e = people.transfer(
        ctx.db,
        ctx.principal,
        employee_id=employee_id,
        department_id=body.department_id,
        title=body.title,
        manager_id=body.manager_id,
        remove_group_ids=body.remove_group_ids,
        add_group_ids=body.add_group_ids,
        revoke_grant_ids=body.revoke_grant_ids,
    )
    return _done(ctx, {"id": e.id})


@router.post("/people/{employee_id}/offboard")
def offboard(employee_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    e = people.offboard(ctx.db, ctx.principal, employee_id)
    return _done(ctx, {"id": e.id, "status": e.status})


@router.put("/people/{employee_id}/status")
def set_status(employee_id: str, body: StatusIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    e = people.set_status(ctx.db, ctx.principal, employee_id, body.status)
    return _done(ctx, {"id": e.id, "status": e.status})


@router.post("/people/{employee_id}/memberships")
def membership(employee_id: str, body: MembershipIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    changed = people.change_membership(
        ctx.db, ctx.principal, employee_id=employee_id, kind=body.kind, target_id=body.target_id, add=body.add, reason=body.reason
    )
    return _done(ctx, {"changed": changed})


# ---------------------------------------------------------------- notifications


@router.post("/notifications/{notification_id}/read")
def read_notification(notification_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    q = update(Notification).where(Notification.id == notification_id)
    q = (
        q.where(or_(Notification.recipient_id == ctx.principal.employee_id, Notification.recipient_id.is_(None)))
        if ctx.principal.is_admin
        else q.where(Notification.recipient_id == ctx.principal.employee_id)
    )
    n = ctx.db.execute(q.values(read=True)).rowcount
    ctx.db.commit()
    if not n:
        raise NotFound("Notification not found.")
    return {"id": notification_id, "read": True}


@router.post("/notifications/read-all")
def read_all(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    q = update(Notification).where(Notification.read.is_(False))
    q = (
        q.where(or_(Notification.recipient_id == ctx.principal.employee_id, Notification.recipient_id.is_(None)))
        if ctx.principal.is_admin
        else q.where(Notification.recipient_id == ctx.principal.employee_id)
    )
    n = ctx.db.execute(q.values(read=True)).rowcount
    ctx.db.commit()
    return {"updated": n}


# ---------------------------------------------------------------- demo clock


@router.put("/system/demo-clock")
def set_demo_clock(body: DemoClockIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    require_admin(ctx.principal)
    if not get_settings().demo_mode:
        raise PolicyViolation("The simulated clock is only available in demo mode.")
    prev = demo_offset_ms(ctx.db)
    ms = body.offset_hours * 3_600_000
    row = ctx.db.get(SystemSetting, DEMO_CLOCK_KEY)
    if row:
        row.value, row.updated_by = {"ms": ms}, ctx.principal.employee_id
    else:
        ctx.db.add(SystemSetting(key=DEMO_CLOCK_KEY, value={"ms": ms}, updated_by=ctx.principal.employee_id))
    audit.record(
        ctx.db,
        action="SETTINGS_CHANGED",
        actor_id=ctx.principal.employee_id,
        resource="Time simulation (demo)",
        previous_state=f"+{round(prev / 3_600_000)}h",
        new_state=f"+{body.offset_hours}h",
        details="Demo clock adjusted. Time-based lifecycle events were processed.",
        ip=ctx.ip,
    )
    ctx.db.commit()
    return _done(ctx, {"offsetHours": body.offset_hours})
