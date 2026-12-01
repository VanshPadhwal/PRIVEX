"""Read model for the SPA: an ``AppState``-shaped snapshot scoped to the caller.

Visibility rules (enforced here, on the server):

| Data | Governance admin | Database owner | Employee |
|---|---|---|---|
| Directory, teams, roles, database catalogue, daily activity | all | all | all |
| Grants | all | all | grants that reach them (direct, group, role) |
| Access requests | all | own + for owned databases | own |
| Risk findings | all | about owned databases or themselves | about themselves |
| Review campaigns | all | campaigns they review | campaigns they review |
| Emergency sessions | all | own + on owned databases | own |
| Audit events | all | own actions/subject + owned databases | own actions or about themselves |
| Notifications | own + administrator broadcasts | own | own |
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.models import (
    AccessGrant,
    AccessRequest,
    ActivityDaily,
    ApprovalRecord,
    AuditEvent,
    DismissedRecommendation,
    EmergencySession,
    Notification,
    ReviewCampaign,
    RiskFinding,
)
from app.services.authz import Principal
from app.services.clock import business_now, demo_offset_ms
from app.services.graph import load_graph
from app.services.permissions import grant_beneficiaries

STATE_VERSION = 3
AUDIT_LIMIT = 2000


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat().replace("+00:00", "Z") if dt else None


def _opt(d: dict[str, Any]) -> dict[str, Any]:
    """Drop None values (the TypeScript model uses optional fields)."""
    return {k: v for k, v in d.items() if v is not None}


def build_snapshot(db: Session, p: Principal) -> dict[str, Any]:
    g = load_graph(db)
    now = business_now(db)
    me = p.employee_id
    owned = set(p.owned_db_ids)

    employees = [
        _opt(
            {
                "id": e.id,
                "name": e.name,
                "email": e.email,
                "title": e.title,
                "departmentId": e.department_id,
                "managerId": e.manager_id,
                "status": e.status,
                "accountType": e.account_type,
                "location": e.location,
                "hireDate": e.hire_date.isoformat(),
                "terminationDate": e.termination_date.isoformat() if e.termination_date else None,
                "groupIds": e.group_ids,
                "roleIds": e.role_ids,
                "ownerId": e.owner_id,
                "activity": {
                    "lastLoginAt": iso(e.activity.last_login_at),
                    "loginCount30d": e.activity.login_count_30d,
                    "offHoursSessions30d": e.activity.off_hours_sessions_30d,
                    "rowsRead30d": e.activity.rows_read_30d,
                    "failedLogins30d": e.activity.failed_logins_30d,
                    "anomalyAcknowledged": e.activity.anomaly_acknowledged,
                },
            }
        )
        for e in g.employees.values()
    ]
    departments = [
        _opt(
            {
                "id": d.id,
                "name": d.name,
                "code": d.code,
                "headId": d.head_id or "",
                "costCenter": d.cost_center,
                "description": d.description,
                "baselineGroupIds": d.baseline_group_ids,
            }
        )
        for d in g.departments.values()
    ]
    groups = [
        _opt(
            {
                "id": x.id,
                "name": x.name,
                "description": x.description,
                "departmentId": x.department_id,
                "roleIds": x.role_ids,
                "ownerId": x.owner_id or "",
            }
        )
        for x in g.groups.values()
    ]
    roles = [
        _opt(
            {
                "id": r.id,
                "name": r.name,
                "kind": r.kind,
                "description": r.description,
                "parentRoleIds": r.parent_role_ids,
                "nativeName": r.native_name,
                "databaseId": r.database_id,
            }
        )
        for r in g.roles.values()
    ]
    databases = [
        _opt(
            {
                "id": d.id,
                "name": d.name,
                "engine": d.engine,
                "version": d.version,
                "environment": d.environment,
                "ownerId": d.owner_id or "",
                "criticality": d.criticality,
                "sensitivity": d.sensitivity,
                "host": d.host,
                "description": d.description,
                "departmentId": d.department_id or "",
                "schemas": [
                    {
                        "name": s.name,
                        "description": s.description,
                        "tables": [
                            {
                                "name": t.name,
                                "description": t.description,
                                "noun": t.noun,
                                "rowCount": t.row_count,
                                "columns": [
                                    _opt({"name": c.name, "type": c.type, "dataClass": c.data_class, "description": c.description or None})
                                    for c in t.columns
                                ],
                            }
                            for t in s.tables
                        ],
                    }
                    for s in d.schemas
                ],
            }
        )
        for d in g.databases.values()
    ]

    # Grants: employees see only grants that reach them.
    grant_rows = db.scalars(select(AccessGrant).options(selectinload(AccessGrant.extensions)).order_by(AccessGrant.id)).all()
    if not (p.sees_all or p.is_owner):
        visible = {gr.id for gr in g.grants if any(b.id == me for b in grant_beneficiaries(g, gr))}
        grant_rows = [a for a in grant_rows if a.id in visible]
    assignments = [
        _opt(
            {
                "id": a.id,
                "principalType": a.principal_type,
                "principalId": a.principal_id,
                "databaseId": a.database_id,
                "schema": a.schema_name,
                "table": a.table_name,
                "privileges": list(a.privileges),
                "grantedBy": a.granted_by,
                "grantedAt": iso(a.granted_at),
                "expiresAt": iso(a.expires_at),
                "isTemporary": a.is_temporary,
                "status": a.status,
                "source": a.source,
                "requestId": a.request_id,
                "emergencyId": a.emergency_id,
                "lastUsedAt": iso(a.last_used_at),
                "usageCount30d": a.usage_count_30d,
                "expiryWarned": a.expiry_warned,
                "revokedAt": iso(a.revoked_at),
                "revokedBy": a.revoked_by,
                "note": a.note,
                "extensions": [
                    _opt(
                        {
                            "id": x.id,
                            "requestedHours": x.requested_hours,
                            "reason": x.reason,
                            "requestedAt": iso(x.requested_at),
                            "status": x.status,
                            "decidedBy": x.decided_by,
                            "decidedAt": iso(x.decided_at),
                        }
                    )
                    for x in a.extensions
                ],
            }
        )
        for a in grant_rows
    ]

    rq = select(AccessRequest).order_by(AccessRequest.id)
    if not p.sees_all:
        rq = rq.where(or_(AccessRequest.requester_id == me, AccessRequest.database_id.in_(owned) if owned else False))
    partial: dict[str, list[dict[str, str]]] = {}
    for a in db.scalars(
        select(ApprovalRecord)
        .where(ApprovalRecord.subject_type == "access_request", ApprovalRecord.decision == "Approval recorded")
        .order_by(ApprovalRecord.id)
    ):
        partial.setdefault(a.subject_id, []).append({"by": a.decided_by, "at": iso(a.decided_at)})
    requests = [
        _opt(
            {
                "id": r.id,
                "approvalsRequired": r.approvals_required,
                "approvals": partial.get(r.id, []),
                "requesterId": r.requester_id,
                "databaseId": r.database_id,
                "schema": r.schema_name,
                "table": r.table_name,
                "privileges": list(r.privileges),
                "durationHours": r.duration_hours,
                "justification": r.justification,
                "ticketRef": r.ticket_ref,
                "status": r.status,
                "createdAt": iso(r.submitted_at),
                "decidedAt": iso(r.decided_at),
                "decidedBy": r.decided_by,
                "comment": r.comment,
                "assignmentId": r.grant_id,
            }
        )
        | {"durationHours": r.duration_hours}
        for r in db.scalars(rq)
    ]

    fq = select(RiskFinding).options(selectinload(RiskFinding.notes), selectinload(RiskFinding.grant_links)).order_by(RiskFinding.id)
    if not p.sees_all:
        fq = fq.where(or_(RiskFinding.employee_id == me, RiskFinding.database_id.in_(owned) if owned else False))
    findings = [
        _opt(
            {
                "id": f.id,
                "key": f.key,
                "type": f.type,
                "severity": f.severity,
                "title": f.title,
                "employeeId": f.employee_id,
                "databaseId": f.database_id,
                "groupId": f.group_id,
                "assignmentIds": [link.grant_id for link in f.grant_links],
                "resource": f.resource,
                "description": f.description,
                "evidence": list(f.evidence or []),
                "explanation": f.explanation,
                "remediation": f.remediation,
                "status": f.status,
                "detectedAt": iso(f.detected_at),
                "updatedAt": iso(f.updated_at),
                "resolvedAt": iso(f.resolved_at),
                "resolvedBy": f.resolved_by,
                "resolution": f.resolution,
                "notes": [{"at": iso(n.at), "by": n.by, "text": n.text} for n in f.notes],
            }
        )
        for f in db.scalars(fq)
    ]

    cq = select(ReviewCampaign).options(selectinload(ReviewCampaign.items)).order_by(ReviewCampaign.created_at.desc())
    if not p.sees_all:
        cq = cq.where(ReviewCampaign.reviewer_id == me)
    campaigns = [
        {
            "id": c.id,
            "name": c.name,
            "description": c.description,
            "reviewerId": c.reviewer_id,
            "createdAt": iso(c.created_at),
            "deadline": iso(c.deadline),
            "status": c.status,
            "items": [
                _opt(
                    {
                        "id": i.id,
                        "employeeId": i.employee_id,
                        "databaseId": i.database_id,
                        "schema": i.schema_name,
                        "table": i.table_name,
                        "privileges": list(i.privileges),
                        "assignmentId": i.grant_id,
                        "origin": i.origin,
                        "viaId": i.via_id,
                        "viaLabel": i.via_label,
                        "decision": i.decision,
                        "modifiedPrivileges": list(i.modified_privileges) if i.modified_privileges else None,
                        "comment": i.comment,
                        "decidedAt": iso(i.decided_at),
                        "decidedBy": i.decided_by,
                    }
                )
                for i in c.items
            ],
        }
        for c in db.scalars(cq)
    ]

    eq = select(EmergencySession).options(selectinload(EmergencySession.actions)).order_by(EmergencySession.requested_at.desc())
    if not p.sees_all:
        eq = eq.where(or_(EmergencySession.requester_id == me, EmergencySession.database_id.in_(owned) if owned else False))
    emergencies = [
        _opt(
            {
                "id": em.id,
                "requesterId": em.requester_id,
                "databaseId": em.database_id,
                "schema": em.schema_name,
                "privileges": list(em.privileges),
                "reason": em.reason,
                "incidentRef": em.incident_ref,
                "durationHours": em.duration_hours,
                "activatedAt": iso(em.activated_at),
                "expiresAt": iso(em.expires_at),
                "status": em.status,
                "requestedAt": iso(em.requested_at),
                "activationMode": em.activation_mode,
                "approvedBy": em.approved_by,
                "approvedAt": iso(em.approved_at),
                "decisionComment": em.decision_comment,
                "endedAt": iso(em.ended_at),
                "assignmentId": em.grant_id or "",
                "actions": [{"at": iso(a.at), "text": a.text} for a in em.actions],
                "review": _opt(
                    {
                        "status": em.review_status,
                        "reviewerId": em.review_reviewer_id,
                        "completedAt": iso(em.review_completed_at),
                        "outcome": em.review_outcome,
                        "notes": em.review_notes,
                    }
                ),
            }
        )
        for em in db.scalars(eq)
    ]

    aq = select(AuditEvent).order_by(AuditEvent.seq.desc()).limit(AUDIT_LIMIT)
    if not p.has("audit.read"):
        conds = [AuditEvent.actor_id == me, AuditEvent.employee_id == me]
        if owned:
            conds.append(AuditEvent.database_id.in_(owned))
        aq = aq.where(or_(*conds))
    audit_rows = list(reversed(db.scalars(aq).all()))
    audit_events = [
        _opt(
            {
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
                "hash": e.hash,
            }
        )
        for e in audit_rows
    ]

    nq = select(Notification).order_by(Notification.at.desc()).limit(60)
    nq = (
        nq.where(or_(Notification.recipient_id == me, Notification.recipient_id.is_(None)))
        if p.is_admin
        else nq.where(Notification.recipient_id == me)
    )
    notifications = [
        _opt({"id": n.id, "at": iso(n.at), "title": n.title, "body": n.body, "severity": n.severity, "link": n.link, "read": n.read})
        for n in db.scalars(nq)
    ]

    activity = [
        {"date": a.day.isoformat(), "databaseId": a.database_id, "sessions": a.sessions, "queries": a.queries}
        for a in db.scalars(select(ActivityDaily).order_by(ActivityDaily.day, ActivityDaily.database_id))
    ]
    dismissed = list(db.scalars(select(DismissedRecommendation.recommendation_key))) if p.is_admin else []

    return {
        "version": STATE_VERSION,
        "currentUserId": me,
        "timeOffsetMs": demo_offset_ms(db),
        # Lets the UI label demo data and hide demo-only controls (the server enforces both regardless).
        "demoMode": get_settings().demo_mode,
        "serverNow": iso(now),
        "seq": {"event": 0, "request": 0, "assignment": 0, "risk": 0, "emergency": 0, "notification": 0, "campaign": 0, "employee": 0},
        "departments": departments,
        "employees": employees,
        "groups": groups,
        "roles": roles,
        "databases": databases,
        "assignments": assignments,
        "requests": requests,
        "findings": findings,
        "campaigns": campaigns,
        "emergencies": emergencies,
        "audit": audit_events,
        "notifications": notifications,
        "activity": activity,
        "dismissedRecommendations": dismissed,
    }
