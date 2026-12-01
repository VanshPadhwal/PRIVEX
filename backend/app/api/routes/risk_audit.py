"""Risk Center, least-privilege recommendations and audit endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select

from app.api.deps import Ctx, current_ctx
from app.core.errors import Forbidden, NotFound
from app.models import AuditEvent, RiskFinding, RiskFindingHistory, RiskRemediation
from app.services import audit, recommendations, remediation
from app.services.authz import require_admin, require_permission
from app.services.hooks import after_change
from app.services.risk import DETECTION_THRESHOLDS, RISK_TYPE_LABEL, SOD_RULES, reconcile, risk_score
from app.services.snapshot import iso

router = APIRouter(tags=["risk", "audit"])


class _B(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StatusIn(_B):
    status: Literal["Open", "Investigating", "Risk Accepted", "False Positive"]
    note: str = Field(default="", max_length=2000)


class NoteIn(_B):
    text: str = Field(min_length=1, max_length=2000)


class RemediateIn(_B):
    option_id: str = Field(min_length=1, max_length=64)


def _visible_finding(ctx: Ctx, finding_id: str) -> RiskFinding:
    f = ctx.db.get(RiskFinding, finding_id)
    p = ctx.principal
    if not f or not (p.sees_all or f.employee_id == p.employee_id or (f.database_id and f.database_id in p.owned_db_ids)):
        raise NotFound("Finding not found.")
    return f


@router.get("/risks/meta")
def risk_meta(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    findings = ctx.db.scalars(select(RiskFinding)).all()
    return {
        "labels": RISK_TYPE_LABEL,
        "thresholds": DETECTION_THRESHOLDS,
        "sodRules": [{"id": r["id"], "name": r["name"]} for r in SOD_RULES],
        "score": risk_score(list(findings)) if ctx.principal.sees_all else None,
    }


@router.post("/risks/scan")
def run_scan(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    require_permission(ctx.principal, "risk.manage")
    r = reconcile(ctx.db, actor=ctx.principal.employee_id)
    audit.record(
        ctx.db,
        action="RISK_SCAN_RUN",
        actor_id=ctx.principal.employee_id,
        resource="Risk detection scan",
        previous_state="—",
        new_state="Completed",
        details=f"Manual scan: {len(r.created)} new, {len(r.auto_resolved)} auto-resolved, {len(r.reopened)} reopened.",
        ip=ctx.ip,
    )
    ctx.db.commit()
    open_n = ctx.db.scalar(select(func.count()).select_from(RiskFinding).where(RiskFinding.status.in_(("Open", "Investigating"))))
    return {"created": len(r.created), "autoResolved": len(r.auto_resolved), "reopened": len(r.reopened), "open": open_n}


@router.get("/risks/{finding_id}/options")
def remediation_options(finding_id: str, ctx: Ctx = Depends(current_ctx)) -> list[dict[str, Any]]:
    require_permission(ctx.principal, "risk.manage")
    f = _visible_finding(ctx, finding_id)
    return [o.as_dict() for o in remediation.options_for(ctx.db, f)]


@router.post("/risks/{finding_id}/remediate")
def remediate(finding_id: str, body: RemediateIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    f = remediation.remediate(ctx.db, ctx.principal, finding_id, body.option_id)
    after_change(ctx.db)
    return {"id": f.id, "status": f.status}


@router.post("/risks/{finding_id}/status")
def set_status(finding_id: str, body: StatusIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    f = remediation.set_status(ctx.db, ctx.principal, finding_id, body.status, body.note)
    return {"id": f.id, "status": f.status}


@router.post("/risks/{finding_id}/notes")
def add_note(finding_id: str, body: NoteIn, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    f = remediation.add_note(ctx.db, ctx.principal, finding_id, body.text)
    return {"id": f.id, "status": f.status}


@router.get("/risks/{finding_id}/history")
def history(finding_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    f = _visible_finding(ctx, finding_id)
    hist = ctx.db.scalars(
        select(RiskFindingHistory).where(RiskFindingHistory.finding_id == f.id).order_by(RiskFindingHistory.at, RiskFindingHistory.id)
    ).all()
    rems = ctx.db.scalars(select(RiskRemediation).where(RiskRemediation.finding_id == f.id).order_by(RiskRemediation.applied_at)).all()
    return {
        "history": [
            {"at": iso(h.at), "actor": h.actor, "from": h.from_status, "to": h.to_status, "severity": h.severity, "note": h.note}
            for h in hist
        ],
        "remediations": [
            {"at": iso(r.applied_at), "by": r.applied_by, "option": r.option_id, "label": r.label, "summary": r.summary} for r in rems
        ],
    }


# ---------------------------------------------------------------- recommendations


@router.get("/recommendations")
def list_recommendations(ctx: Ctx = Depends(current_ctx)) -> list[dict[str, Any]]:
    require_admin(ctx.principal)
    return [r.as_dict() for r in recommendations.generate(ctx.db)]


@router.post("/recommendations/{rec_id}/apply")
def apply_recommendation(rec_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    rec = recommendations.apply(ctx.db, ctx.principal, rec_id)
    after_change(ctx.db)
    return {"id": rec.id, "applied": True}


@router.post("/recommendations/{rec_id}/dismiss")
def dismiss_recommendation(rec_id: str, ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    recommendations.dismiss(ctx.db, ctx.principal, rec_id)
    return {"id": rec_id, "dismissed": True}


# ---------------------------------------------------------------- audit


@router.get("/audit")
def list_audit(
    ctx: Ctx = Depends(current_ctx),
    limit: int = Query(100, ge=1, le=1000),
    before_seq: int | None = Query(None, ge=1),
    action: str | None = Query(None, max_length=48),
    actor_id: str | None = Query(None, max_length=32),
    employee_id: str | None = Query(None, max_length=32),
    database_id: str | None = Query(None, max_length=32),
    since: datetime | None = None,
    until: datetime | None = None,
) -> dict[str, Any]:
    """Paged, filtered audit events (server-side scope: see the authorization matrix)."""
    p = ctx.principal
    q = select(AuditEvent)
    if not p.has("audit.read"):
        conds = [AuditEvent.actor_id == p.employee_id, AuditEvent.employee_id == p.employee_id]
        if p.owned_db_ids:
            conds.append(AuditEvent.database_id.in_(p.owned_db_ids))
        q = q.where(or_(*conds))
    if before_seq:
        q = q.where(AuditEvent.seq < before_seq)
    for col, val in (
        (AuditEvent.action, action),
        (AuditEvent.actor_id, actor_id),
        (AuditEvent.employee_id, employee_id),
        (AuditEvent.database_id, database_id),
    ):
        if val:
            q = q.where(col == val)
    if since:
        q = q.where(AuditEvent.effective_ts >= since)
    if until:
        q = q.where(AuditEvent.effective_ts <= until)
    rows = ctx.db.scalars(q.order_by(AuditEvent.seq.desc()).limit(limit)).all()
    return {
        "events": [
            {
                "seq": e.seq,
                "id": e.id,
                "timestamp": iso(e.effective_ts),
                "recordedAt": iso(e.ts),
                "actorId": e.actor_id,
                "action": e.action,
                "employeeId": e.employee_id,
                "resource": e.resource,
                "databaseId": e.database_id,
                "previousState": e.previous_state,
                "newState": e.new_state,
                "details": e.details,
                "ip": e.ip if p.has("audit.read") else None,
                "requestId": e.request_id,
                "prevHash": e.prev_hash,
                "hash": e.hash,
            }
            for e in rows
        ],
        "nextBeforeSeq": rows[-1].seq if len(rows) == limit else None,
    }


@router.get("/audit/verify")
def verify_audit(ctx: Ctx = Depends(current_ctx)) -> dict[str, Any]:
    if not ctx.principal.has("audit.read"):
        raise Forbidden("Only auditors, security officers and administrators can verify the audit chain.")
    r = audit.verify_chain(ctx.db)
    return {
        "ok": r.ok,
        "events": r.events,
        "firstBadSeq": r.first_bad_seq,
        "reason": r.reason,
        "headHash": r.head_hash,
        "limits": "Tamper-evident, not tamper-proof: someone with full database control could rewrite and re-hash the whole chain. Export the head hash periodically to an external system to detect that.",
    }
