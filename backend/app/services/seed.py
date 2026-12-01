"""Demo data loader.

Loads ``app/seed/demo_seed.json`` (exported from the frontend's ``createSeedState``) into an empty
database. Every timestamp is shifted by (load time − export time) so the demo stays current. All
records are flagged as demo data; usage telemetry is synthetic and labelled ``source='demo'``.
"""

from __future__ import annotations

import json
import re
import secrets
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.db.session import require_org
from app.models import (
    AccessGrant,
    AccessRequest,
    ActivityDaily,
    DatabaseAsset,
    DatabaseOwner,
    DbColumn,
    DbSchema,
    DbTable,
    Department,
    DepartmentBaselineGroup,
    EmergencyAction,
    EmergencySession,
    Employee,
    EmployeeActivity,
    EmployeeRole,
    GovernanceRole,
    GrantExtension,
    Group,
    GroupMember,
    GroupRole,
    ReviewCampaign,
    ReviewItem,
    RiskFinding,
    RiskFindingGrant,
    RiskFindingNote,
    RoleParent,
    SystemSetting,
    UserAccount,
)
from app.services import audit
from app.services.clock import utcnow

SEED_FILE = Path(__file__).resolve().parents[1] / "seed" / "demo_seed.json"
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DEMO_ADMIN = "E001"


class SeedError(RuntimeError):
    pass


def _shift(obj: Any, delta: timedelta, day_delta: int) -> Any:
    if isinstance(obj, dict):
        return {k: (_shift_day(v, day_delta) if k == "date" else _shift(v, delta, day_delta)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_shift(v, delta, day_delta) for v in obj]
    if isinstance(obj, str) and ISO.match(obj):
        return (datetime.fromisoformat(obj.replace("Z", "+00:00")) + delta).isoformat()
    return obj


def _shift_day(v: Any, days: int) -> Any:
    if isinstance(v, str) and DAY.match(v):
        return (date.fromisoformat(v) + timedelta(days=days)).isoformat()
    return v


def _dt(v: str | None) -> datetime | None:
    return datetime.fromisoformat(v) if v else None


def _d(v: str | None) -> date | None:
    return datetime.fromisoformat(v).date() if v else None


def load_seed_json(path: Path = SEED_FILE, now: datetime | None = None) -> dict[str, Any]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    exported = datetime.fromisoformat(raw["exportedAt"].replace("Z", "+00:00"))
    now = now or utcnow()
    delta = now - exported
    return _shift(raw["state"], delta, round(delta.total_seconds() / 86400))


def load_demo(db: Session, *, create_accounts: bool = True) -> dict[str, str]:
    """Insert the demo organisation's data into the organisation ``db`` is bound to.

    Returns {email: password} for the demo accounts created. The demo uses fixed record ids
    (E001, DB01, …), so it can be loaded into one organisation per database.
    """
    org_id = require_org(db)
    if db.scalar(select(func.count()).select_from(Employee)):
        raise SeedError("The database already contains directory data; demo seed only loads into an empty database.")
    s = load_seed_json()

    # Directory
    for d in s["departments"]:
        db.add(
            Department(
                id=d["id"], name=d["name"], code=d["code"], cost_center=d.get("costCenter", ""), description=d.get("description", "")
            )
        )
    db.flush()
    for e in s["employees"]:
        db.add(
            Employee(
                id=e["id"],
                name=e["name"],
                email=e["email"].lower(),
                title=e["title"],
                department_id=e["departmentId"],
                status=e["status"],
                account_type=e["accountType"],
                location=e.get("location", ""),
                hire_date=_d(e["hireDate"]),
                termination_date=_d(e.get("terminationDate")),
                is_demo=True,
            )
        )
        a = e["activity"]
        db.add(
            EmployeeActivity(
                employee_id=e["id"],
                last_login_at=_dt(a.get("lastLoginAt")),
                login_count_30d=a.get("loginCount30d", 0),
                off_hours_sessions_30d=a.get("offHoursSessions30d", 0),
                rows_read_30d=a.get("rowsRead30d", 0),
                failed_logins_30d=a.get("failedLogins30d", 0),
                anomaly_acknowledged=bool(a.get("anomalyAcknowledged")),
                source="demo",
            )
        )
    db.flush()
    for e in s["employees"]:
        row = db.get(Employee, e["id"])
        row.manager_id = e.get("managerId")
        row.owner_id = e.get("ownerId")
    for d in s["departments"]:
        db.get(Department, d["id"]).head_id = d.get("headId")
    for g in s["groups"]:
        db.add(
            Group(
                id=g["id"],
                name=g["name"],
                description=g.get("description", ""),
                department_id=g.get("departmentId"),
                owner_id=g.get("ownerId"),
            )
        )
    db.flush()
    # Databases first (roles may reference them).
    for d in s["databases"]:
        asset = DatabaseAsset(
            id=d["id"],
            name=d["name"],
            engine=d["engine"],
            version=d.get("version", ""),
            environment=d["environment"],
            criticality=d["criticality"],
            sensitivity=d["sensitivity"],
            host=d.get("host", ""),
            description=d.get("description", ""),
            department_id=d.get("departmentId"),
            is_demo=True,
        )
        db.add(asset)
        db.flush()
        db.add(DatabaseOwner(database_id=d["id"], employee_id=d["ownerId"], is_primary=True))
        for si, sch in enumerate(d["schemas"]):
            srow = DbSchema(database_id=d["id"], name=sch["name"], description=sch.get("description", ""), position=si)
            db.add(srow)
            db.flush()
            for ti, t in enumerate(sch["tables"]):
                trow = DbTable(
                    schema_id=srow.id,
                    name=t["name"],
                    description=t.get("description", ""),
                    noun=t.get("noun", "records"),
                    row_count=t.get("rowCount", 0),
                    position=ti,
                )
                db.add(trow)
                db.flush()
                for ci, c in enumerate(t["columns"]):
                    db.add(
                        DbColumn(
                            table_id=trow.id,
                            name=c["name"],
                            type=c["type"],
                            data_class=c.get("dataClass"),
                            description=c.get("description", ""),
                            position=ci,
                        )
                    )
    db.flush()
    for r in s["roles"]:
        db.add(
            GovernanceRole(
                id=r["id"],
                name=r["name"],
                kind=r["kind"],
                description=r.get("description", ""),
                native_name=r.get("nativeName"),
                database_id=r.get("databaseId"),
            )
        )
    db.flush()
    for r in s["roles"]:
        for p in r.get("parentRoleIds", []):
            db.add(RoleParent(role_id=r["id"], parent_role_id=p))
    for g in s["groups"]:
        for rid in g.get("roleIds", []):
            db.add(GroupRole(group_id=g["id"], role_id=rid))
    for e in s["employees"]:
        for gid in e.get("groupIds", []):
            db.add(GroupMember(group_id=gid, employee_id=e["id"]))
        for rid in e.get("roleIds", []):
            db.add(EmployeeRole(employee_id=e["id"], role_id=rid))
    for d in s["departments"]:
        for gid in d.get("baselineGroupIds", []):
            db.add(DepartmentBaselineGroup(department_id=d["id"], group_id=gid))
    db.flush()

    # Requests and emergencies (grant links are set after grants exist).
    for r in s["requests"]:
        db.add(
            AccessRequest(
                id=r["id"],
                requester_id=r["requesterId"],
                database_id=r["databaseId"],
                schema_name=r.get("schema"),
                table_name=r.get("table"),
                privileges=r["privileges"],
                duration_hours=r.get("durationHours"),
                justification=r["justification"],
                ticket_ref=r.get("ticketRef"),
                status=r["status"],
                submitted_at=_dt(r["createdAt"]),
                submitted_by=r["requesterId"],
                decided_at=_dt(r.get("decidedAt")),
                decided_by=r.get("decidedBy"),
                comment=r.get("comment"),
            )
        )
    for em in s["emergencies"]:
        rv = em.get("review", {})
        row = EmergencySession(
            id=em["id"],
            requester_id=em["requesterId"],
            activated_by=em["requesterId"],
            database_id=em["databaseId"],
            schema_name=em.get("schema"),
            privileges=em["privileges"],
            reason=em["reason"],
            incident_ref=em["incidentRef"],
            duration_hours=em["durationHours"],
            requested_at=_dt(em["activatedAt"]),
            activation_mode="break_glass",
            activated_at=_dt(em["activatedAt"]),
            expires_at=_dt(em["expiresAt"]),
            ended_at=_dt(em["expiresAt"]) if em["status"] != "Active" else None,
            status=em["status"],
            review_status=rv.get("status", "Pending"),
            review_reviewer_id=rv.get("reviewerId"),
            review_completed_at=_dt(rv.get("completedAt")),
            review_outcome=rv.get("outcome"),
            review_notes=rv.get("notes"),
        )
        db.add(row)
        for act in em.get("actions", []):
            db.add(EmergencyAction(emergency_id=em["id"], at=_dt(act["at"]), by=em["requesterId"], text=act["text"]))
    db.flush()

    for a in s["assignments"]:
        db.add(
            AccessGrant(
                id=a["id"],
                principal_type=a["principalType"],
                principal_id=a["principalId"],
                database_id=a["databaseId"],
                schema_name=a.get("schema"),
                table_name=a.get("table"),
                privileges=a["privileges"],
                granted_by=a["grantedBy"],
                granted_at=_dt(a["grantedAt"]),
                expires_at=_dt(a.get("expiresAt")),
                is_temporary=a["isTemporary"],
                status=a["status"],
                source=a["source"],
                request_id=a.get("requestId"),
                emergency_id=a.get("emergencyId"),
                last_used_at=_dt(a.get("lastUsedAt")),
                usage_count_30d=a.get("usageCount30d") or 0,
                expiry_warned=bool(a.get("expiryWarned")),
                revoked_at=_dt(a.get("revokedAt")),
                revoked_by=a.get("revokedBy"),
                note=a.get("note"),
            )
        )
        for x in a.get("extensions", []):
            db.add(
                GrantExtension(
                    id=x["id"],
                    grant_id=a["id"],
                    requested_hours=x["requestedHours"],
                    reason=x["reason"],
                    requested_by=a["principalId"],
                    requested_at=_dt(x["requestedAt"]),
                    status=x["status"],
                    decided_by=x.get("decidedBy"),
                    decided_at=_dt(x.get("decidedAt")),
                )
            )
    db.flush()
    for r in s["requests"]:
        if r.get("assignmentId"):
            db.get(AccessRequest, r["id"]).grant_id = r["assignmentId"]
    for em in s["emergencies"]:
        db.get(EmergencySession, em["id"]).grant_id = em.get("assignmentId")

    for f in s["findings"]:
        fr = RiskFinding(
            id=f["id"],
            key=f["key"],
            type=f["type"],
            severity=f["severity"],
            title=f["title"],
            employee_id=f.get("employeeId"),
            database_id=f.get("databaseId"),
            group_id=f.get("groupId"),
            resource=f.get("resource", ""),
            description=f.get("description", ""),
            evidence=f.get("evidence", []),
            explanation=f.get("explanation", ""),
            remediation=f.get("remediation", ""),
            status=f["status"],
            detected_at=_dt(f["detectedAt"]),
            resolved_at=_dt(f.get("resolvedAt")),
            resolved_by=f.get("resolvedBy"),
            resolution=f.get("resolution"),
        )
        db.add(fr)
        db.flush()
        for gid in dict.fromkeys(f.get("assignmentIds", [])):
            db.add(RiskFindingGrant(finding_id=f["id"], grant_id=gid))
        for n in f.get("notes", []):
            db.add(RiskFindingNote(finding_id=f["id"], at=_dt(n["at"]), by=n["by"], text=n["text"]))

    for c in s["campaigns"]:
        db.add(
            ReviewCampaign(
                id=c["id"],
                name=c["name"],
                description=c.get("description", ""),
                reviewer_id=c["reviewerId"],
                created_by=DEMO_ADMIN,
                deadline=_dt(c["deadline"]),
                status=c["status"],
            )
        )
        db.flush()
        db.get(ReviewCampaign, c["id"]).created_at = _dt(c["createdAt"])
        for i, it in enumerate(c["items"]):
            db.add(
                ReviewItem(
                    id=it["id"],
                    campaign_id=c["id"],
                    position=i,
                    employee_id=it["employeeId"],
                    database_id=it["databaseId"],
                    schema_name=it.get("schema"),
                    table_name=it.get("table"),
                    privileges=it["privileges"],
                    grant_id=it["assignmentId"],
                    origin=it["origin"],
                    via_id=it.get("viaId"),
                    via_label=it.get("viaLabel", ""),
                    decision=it.get("decision"),
                    modified_privileges=it.get("modifiedPrivileges"),
                    comment=it.get("comment"),
                    decided_at=_dt(it.get("decidedAt")),
                    decided_by=it.get("decidedBy"),
                )
            )

    for act in s["activity"]:
        db.add(
            ActivityDaily(
                day=date.fromisoformat(act["date"]),
                database_id=act["databaseId"],
                sessions=act["sessions"],
                queries=act["queries"],
                source="demo",
            )
        )

    # Historical demo events go into the hash chain with their original business time.
    for ev in sorted(s["audit"], key=lambda e: e["timestamp"]):
        audit.record(
            db,
            action=ev["action"],
            actor_id=ev["actorId"],
            employee_id=ev.get("employeeId"),
            resource=ev.get("resource", ""),
            database_id=ev.get("databaseId"),
            previous_state=ev.get("previousState", ""),
            new_state=ev.get("newState", ""),
            details="[demo history] " + ev.get("details", ""),
            effective_ts=_dt(ev["timestamp"]),
        )

    # Sequences continue after the seeded ids.
    seq = s["seq"]

    def setval(name: str, value: int) -> None:
        # Sequences are shared by all organisations: never move one backwards.
        db.execute(
            text(
                "SELECT setval(CAST(:n AS regclass), GREATEST(:v, COALESCE(pg_sequence_last_value(CAST(:n AS regclass)), 0), 1), "
                ":called OR pg_sequence_last_value(CAST(:n AS regclass)) IS NOT NULL)"
            ),
            {"n": name, "v": value, "called": value > 0},
        )

    setval("seq_request", seq["request"])
    setval("seq_grant", seq["assignment"])
    setval("seq_risk", len(s["findings"]))
    setval("seq_emergency", seq["emergency"])
    setval("seq_campaign", seq["campaign"])
    setval("seq_employee", seq["employee"])
    setval(
        "seq_extension",
        max(
            (int(x["id"].split("-")[1]) for a in s["assignments"] for x in a.get("extensions", []) if x["id"].split("-")[1].isdigit()),
            default=0,
        ),
    )
    setval("seq_notification", 0)

    # Break-glass without prior approval: DBAs and the platform on-call rota (demo policy; admins can change it).
    db.add(
        SystemSetting(
            org_id=org_id,
            key="break_glass_groups",
            value={"groups": [g for g in ("G02", "G03") if any(x["id"] == g for x in s["groups"])]},
            updated_by="system",
        )
    )

    credentials: dict[str, str] = {}
    if create_accounts:
        for e in s["employees"]:
            if e["accountType"] != "human" or e["status"] != "active":
                continue
            pw = "-".join(secrets.token_urlsafe(6) for _ in range(3))
            db.add(
                UserAccount(
                    employee_id=e["id"],
                    email=e["email"].lower(),
                    app_role="org_owner" if e["id"] == DEMO_ADMIN else "employee",
                    is_active=True,
                    password_hash=hash_password(pw),
                    password_changed_at=datetime.now(UTC),
                )
            )
            credentials[e["email"].lower()] = pw
    audit.record(
        db,
        action="DEMO_SEEDED",
        actor_id="system",
        resource="demo organisation",
        new_state=f"{len(s['employees'])} people, {len(s['databases'])} databases, {len(s['assignments'])} grants",
        details="Demo data loaded (fictional organisation, synthetic telemetry).",
    )
    db.commit()
    return credentials
