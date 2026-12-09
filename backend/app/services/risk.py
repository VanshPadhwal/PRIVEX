"""Explainable risk detection (port of ``src/services/risk.ts`` plus three server-only rules).

Ported rules (behaviour matches the prototype; a parity test compares them on the demo seed):
former_employee, dormant_account, shared_credentials, unusual_access, excessive_privilege,
conflicting_permissions, unused_permission, long_running_temporary, sensitive_exposure.

Added on the server:
* ``privilege_escalation`` — a non-administrative role inherits production admin/DDL rights from a
  parent role, so everyone given the harmless-looking role silently gains them.
* ``expired_access`` — a grant that is still active after its expiry (the expiry job is the primary
  control; this detects if it failed or was bypassed).
* ``emergency_review_overdue`` — a break-glass session ended more than 72 hours ago and the
  mandatory post-incident review has not been completed.

Usage telemetry in the demo (last login, off-hours sessions, rows read, last-used dates) is seeded
data, not observed activity; findings that depend on it say so in their evidence.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from statistics import median

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import EmergencySession, GrantExtension, RiskFinding, RiskFindingGrant, RiskFindingHistory, RiskFindingNote
from app.services import audit
from app.services.clock import business_now
from app.services.common import ADMINS, next_id, notify, owners_of
from app.services.graph import Emp, OrgGraph, load_graph
from app.services.permissions import compute_effective, covers, expand_privileges, group_members, is_grant_active, scope_label

RISK_TYPE_LABEL = {
    "dormant_account": "Dormant account",
    "excessive_privilege": "Excessive privileges",
    "unused_permission": "Unused permission",
    "shared_credentials": "Shared credentials",
    "former_employee": "Former employee with access",
    "long_running_temporary": "Long-running temporary access",
    "conflicting_permissions": "Conflicting permissions (SoD)",
    "sensitive_exposure": "Sensitive database exposure",
    "unusual_access": "Unusual access pattern",
    "privilege_escalation": "Privilege escalation via role nesting",
    "expired_access": "Expired access still active",
    "emergency_review_overdue": "Break-glass review overdue",
    "revocation_failed": "Ended access not removed from database",
}

DETECTION_THRESHOLDS = {
    "dormantDays": 90,
    "unusedDays": 60,
    "longTemporaryDays": 30,
    "offHoursSessions": 12,
    "rowsRead": 2_000_000,
    "emergencyReviewHours": 72,
}
PRIVILEGED_TITLES = ("Database Administrator",)
DDL = ("ADMIN", "ALTER", "DROP", "CREATE")
SEVERITY_WEIGHT = {"Critical": 10, "High": 6, "Medium": 3, "Low": 1}
OPEN = ("Open", "Investigating")

# Segregation-of-duties policy (toxic combinations). Database ids refer to the governed inventory.
SOD_RULES = [
    {
        "id": "SOD-PAY-01",
        "name": "Create and approve vendor payments",
        "a": {
            "databaseId": "DB02",
            "schema": "PAYMENTS",
            "table": "PAYMENT_REQUESTS",
            "privilege": "INSERT",
            "label": "create payment requests",
        },
        "b": {
            "databaseId": "DB02",
            "schema": "PAYMENTS",
            "table": "PAYMENT_APPROVALS",
            "privilege": "UPDATE",
            "label": "approve payment requests",
        },
    },
    {
        "id": "SOD-PAYROLL-01",
        "name": "Change salaries and change bank details",
        "a": {"databaseId": "DB03", "schema": "dbo", "table": "salary_records", "privilege": "UPDATE", "label": "change salary records"},
        "b": {
            "databaseId": "DB03",
            "schema": "dbo",
            "table": "bank_details",
            "privilege": "UPDATE",
            "label": "change salary bank accounts",
        },
    },
]


@dataclass
class Detection:
    key: str
    type: str
    severity: str
    title: str
    resource: str
    description: str
    evidence: list[str]
    explanation: str
    remediation: str
    employee_id: str | None = None
    database_id: str | None = None
    group_id: str | None = None
    grant_ids: list[str] = field(default_factory=list)


# ---------------------------------------------------------------- formatting (matches the frontend)


def fmt_date(dt: datetime | None) -> str:
    return dt.strftime("%d %b %Y") if dt else "—"


def compact(n: float) -> str:
    for div, suf in ((1e12, "T"), (1e9, "B"), (1e6, "M"), (1e3, "K")):
        if abs(n) >= div:
            v = round(n / div, 1)
            return f"{v:g}{suf}"
    return f"{n:g}"


def list_join(items: list[str], conj: str = "and") -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    return f"{', '.join(items[:-1])} {conj} {items[-1]}"


def days_between(later: datetime, earlier: datetime) -> int:
    return int((later - earlier).total_seconds() // 86400)


def _uniq(xs):  # type: ignore[no-untyped-def]
    return list(dict.fromkeys(xs))


def _privileged_title(e: Emp) -> bool:
    return any(t in e.title for t in PRIVILEGED_TITLES)


# ---------------------------------------------------------------- detection


def detect_risks(
    g: OrgGraph, now: datetime, *, approved_extensions: dict[str, int] | None = None, emergencies: list[EmergencySession] | None = None
) -> list[Detection]:
    out: list[Detection] = []
    approved_extensions = approved_extensions or {}
    dbs = g.databases
    active = [a for a in g.grants if is_grant_active(a, now)]

    def dbname(i: str) -> str:
        return dbs[i].name if i in dbs else i

    for emp in g.employees.values():
        eff = compute_effective(emp, g, now)
        has_access = bool(eff)
        grant_ids = _uniq(e.grant.id for e in eff)
        db_names = _uniq(dbname(e.database_id) for e in eff)

        # 1. Former employees with access
        if emp.status == "terminated" and has_access:
            via = _uniq(e.via_label.split(" → ")[0] for e in eff)
            out.append(
                Detection(
                    key=f"former_employee:{emp.id}",
                    type="former_employee",
                    severity="Critical",
                    title=f"{emp.name} left the company but still has database access",
                    employee_id=emp.id,
                    grant_ids=grant_ids,
                    resource=list_join(db_names),
                    description=f"Employee was deactivated on {fmt_date(_dt(emp.termination_date))} but {len(eff)} effective permission{'' if len(eff) == 1 else 's'} remain active.",
                    evidence=[
                        f"HR status: terminated ({fmt_date(_dt(emp.termination_date))})",
                        f"Still a member of: {list_join(via)}",
                        f"{len(eff)} effective permissions across {len({e.database_id for e in eff})} databases",
                        f"Last login: {fmt_date(emp.activity.last_login_at)}",
                    ],
                    explanation="Leaver de-provisioning removed the HR record but group memberships were not removed, so inherited access survived. Orphaned access is a common route for data theft and is a direct audit finding under ISO 27001 A.5.18 and SOC 2 CC6.2.",
                    remediation="Run the Leaver workflow: remove all group and role memberships and revoke every direct grant.",
                )
            )
        if emp.status != "active":
            continue

        # 2. Dormant accounts
        last = emp.activity.last_login_at
        idle = days_between(now, last) if last else None
        if (idle is None or idle >= DETECTION_THRESHOLDS["dormantDays"]) and has_access:
            out.append(
                Detection(
                    key=f"dormant_account:{emp.id}",
                    type="dormant_account",
                    severity="High"
                    if any(dbs.get(e.database_id) and dbs[e.database_id].sensitivity == "Restricted" for e in eff)
                    else "Medium",
                    title=f"{emp.name} has not signed in for {idle if idle is not None else 'over 90'} days",
                    employee_id=emp.id,
                    grant_ids=grant_ids,
                    resource=list_join(db_names),
                    description=f"Active account with {len(eff)} effective permissions and no sign-in activity for {idle if idle is not None else 'Infinity'} days.",
                    evidence=[
                        f"Last login: {fmt_date(last)}",
                        f"Logins in last 30 days: {emp.activity.login_count_30d}",
                        f"Threshold: {DETECTION_THRESHOLDS['dormantDays']} days of inactivity",
                    ],
                    explanation="Dormant accounts keep standing access without any business use. If the credential is compromised the misuse is unlikely to be noticed by the owner.",
                    remediation="Suspend the account until the manager confirms it is still required.",
                )
            )

        # 3. Shared credentials
        if emp.account_type == "shared":
            owner = g.employees.get(emp.owner_id or "")
            out.append(
                Detection(
                    key=f"shared_credentials:{emp.id}",
                    type="shared_credentials",
                    severity="High",
                    title=f'Shared login "{emp.name}" is used by multiple people',
                    employee_id=emp.id,
                    grant_ids=grant_ids,
                    resource=list_join(db_names) or "—",
                    description=f"A single credential with {compact(emp.activity.login_count_30d)} logins in 30 days cannot be attributed to an individual.",
                    evidence=[
                        "Account type: shared",
                        f"{emp.activity.login_count_30d} logins in 30 days",
                        f"{compact(emp.activity.rows_read_30d)} rows read in 30 days",
                        f"Accountable owner: {owner.name if owner else 'none'}",
                    ],
                    explanation="Shared credentials break individual accountability: audit logs cannot tell which person ran a query, and the password cannot be revoked for one leaver without disrupting everyone.",
                    remediation="Rotate the credential and convert it to an owned service account with individual named access for humans.",
                )
            )

        # 4. Unusual access patterns
        a = emp.activity
        if (
            not a.anomaly_acknowledged
            and (
                a.off_hours_sessions_30d >= DETECTION_THRESHOLDS["offHoursSessions"] or a.rows_read_30d >= DETECTION_THRESHOLDS["rowsRead"]
            )
            and emp.account_type == "human"
        ):
            peers = [
                e.activity.rows_read_30d for e in g.employees.values() if e.department_id == emp.department_id and e.account_type == "human"
            ]
            out.append(
                Detection(
                    key=f"unusual_access:{emp.id}",
                    type="unusual_access",
                    severity="High",
                    title=f"Unusual data access volume and timing for {emp.name}",
                    employee_id=emp.id,
                    resource=list_join(db_names),
                    description=f"{a.off_hours_sessions_30d} off-hours sessions and {compact(a.rows_read_30d)} rows read in 30 days, well above the peer baseline.",
                    evidence=[
                        f"Off-hours sessions (22:00–06:00): {a.off_hours_sessions_30d} (threshold {DETECTION_THRESHOLDS['offHoursSessions']})",
                        f"Rows read: {compact(a.rows_read_30d)} (threshold {compact(DETECTION_THRESHOLDS['rowsRead'])})",
                        f"Failed logins: {a.failed_logins_30d}",
                        f"Peer median rows read (department): {compact(median(peers) if peers else 0)}",
                    ],
                    explanation="Large off-hours reads can indicate bulk data exfiltration or a compromised credential. It may also be legitimate pipeline work, which is why this finding requires investigation rather than automatic revocation.",
                    remediation="Confirm the activity with the employee’s manager; if legitimate, acknowledge; otherwise suspend the account.",
                )
            )

        # 5. Excessive privileges (admin / DDL on production for non-DBA)
        if not _privileged_title(emp):
            priv = [
                e
                for e in eff
                if dbs.get(e.database_id) and dbs[e.database_id].environment == "Production" and any(p in DDL for p in e.privileges)
            ]
            if priv:
                out.append(
                    Detection(
                        key=f"excessive_privilege:{emp.id}",
                        type="excessive_privilege",
                        severity="Critical" if any("ADMIN" in e.privileges for e in priv) else "High",
                        title=f"{emp.name} ({emp.title}) holds schema-change privileges in production",
                        employee_id=emp.id,
                        grant_ids=_uniq(e.grant.id for e in priv),
                        resource=list_join(_uniq(scope_label(g, e.database_id, e.schema, e.table) for e in priv)),
                        description="Production DDL / administrative privileges outside the DBA function.",
                        evidence=[
                            f"{', '.join(e.privileges)} on {scope_label(g, e.database_id, e.schema, e.table)} via {e.via_label}"
                            for e in priv
                        ],
                        explanation="Only database administrators should be able to change production schema. Developers and DevOps engineers should ship schema changes through reviewed migrations run by the deployment pipeline.",
                        remediation="Revoke the production DDL grant; request time-bound access via Temporary Access when a change window requires it.",
                    )
                )

        # 6. Conflicting permissions (segregation of duties); DBAs are exempt.
        for rule in [] if _privileged_title(emp) else SOD_RULES:
            ra, rb = rule["a"], rule["b"]
            holds_a = [
                e
                for e in eff
                if covers(e.database_id, e.schema, e.table, ra["databaseId"], ra["schema"], ra["table"])
                and ra["privilege"] in expand_privileges(e.privileges)
            ]
            holds_b = [
                e
                for e in eff
                if covers(e.database_id, e.schema, e.table, rb["databaseId"], rb["schema"], rb["table"])
                and rb["privilege"] in expand_privileges(e.privileges)
            ]
            if holds_a and holds_b:
                out.append(
                    Detection(
                        key=f"conflicting_permissions:{emp.id}:{rule['id']}",
                        type="conflicting_permissions",
                        severity="High",
                        title=f"{emp.name} can both {ra['label']} and {rb['label']}",
                        employee_id=emp.id,
                        database_id=ra["databaseId"],
                        grant_ids=_uniq(e.grant.id for e in [*holds_a, *holds_b]),
                        resource=dbname(ra["databaseId"]),
                        description=f"Violates segregation-of-duties rule {rule['id']}: “{rule['name']}”.",
                        evidence=[
                            *(f"Can {ra['label']} via {e.via_label}" for e in holds_a),
                            *(f"Can {rb['label']} via {e.via_label}" for e in holds_b),
                        ],
                        explanation="When one person can both initiate and approve a financial transaction, a fraudulent payment can be completed without any second pair of eyes.",
                        remediation=f"Remove one side of the conflict — typically the membership that grants “{rb['label']}”.",
                    )
                )

    # 7. Unused direct permissions
    for a in active:
        if a.principal_type != "employee" or a.is_temporary:
            continue
        days = days_between(now, a.last_used_at or a.granted_at)
        if days >= DETECTION_THRESHOLDS["unusedDays"]:
            emp = g.employees.get(a.principal_id)
            if not emp or emp.status == "terminated":
                continue
            label = scope_label(g, a.database_id, a.schema, a.table)
            out.append(
                Detection(
                    key=f"unused_permission:{a.id}",
                    type="unused_permission",
                    severity="High" if any(p in ("DELETE", "ADMIN", "DROP") for p in a.privileges) else "Medium",
                    title=f"{', '.join(a.privileges)} on {label} unused for {days} days",
                    employee_id=emp.id,
                    database_id=a.database_id,
                    grant_ids=[a.id],
                    resource=label,
                    description=f"Direct grant to {emp.name} has not been exercised for {days} days.",
                    evidence=[
                        f"Granted {fmt_date(a.granted_at)} ({a.source})",
                        f"Last used: {fmt_date(a.last_used_at) if a.last_used_at else 'never'}",
                        f"Uses in last 30 days: {a.usage_count_30d or 0}",
                        f"Grant note: {a.note}" if a.note else "No grant note recorded",
                    ],
                    explanation="Permissions that are never used provide no business value but still expand the attack surface. Least privilege requires removing them.",
                    remediation="Revoke the unused grant. If it is needed again, request it as temporary access.",
                )
            )

    # 8. Long-running temporary access
    for a in active:
        if not a.is_temporary or not a.expires_at:
            continue
        total = days_between(a.expires_at, a.granted_at)
        approved = approved_extensions.get(a.id, 0)
        if total > DETECTION_THRESHOLDS["longTemporaryDays"] or approved >= 2:
            emp = g.employees.get(a.principal_id)
            out.append(
                Detection(
                    key=f"long_running_temporary:{a.id}",
                    type="long_running_temporary",
                    severity="High" if dbs.get(a.database_id) and dbs[a.database_id].sensitivity == "Restricted" else "Medium",
                    title=f"Temporary access for {emp.name if emp else a.principal_id} has run for {total} days",
                    employee_id=emp.id if emp else None,
                    database_id=a.database_id,
                    grant_ids=[a.id],
                    resource=scope_label(g, a.database_id, a.schema, a.table),
                    description=f'"Temporary" grant spanning {total} days with {approved} approved extension{"" if approved == 1 else "s"}.',
                    evidence=[
                        f"Granted: {fmt_date(a.granted_at)}",
                        f"Expires: {fmt_date(a.expires_at)}",
                        f"Approved extensions: {approved}",
                        f"Policy maximum: {DETECTION_THRESHOLDS['longTemporaryDays']} days",
                    ],
                    explanation="Repeatedly extended temporary access has become standing access without going through the permanent-access approval and review controls.",
                    remediation="Revoke the temporary grant, or ask the data owner to approve a permanent, reviewed grant instead.",
                )
            )

    # 9. Sensitive database exposure: database-wide group grants on Restricted data
    for a in active:
        d = dbs.get(a.database_id)
        if not d or d.sensitivity != "Restricted" or a.schema or a.principal_type != "group":
            continue
        grp = g.groups.get(a.principal_id)
        members = group_members(g, grp.id) if grp else []
        outsiders = [m for m in members if m.department_id != d.department_id]
        tables = [t for s in d.schemas for t in s.tables]
        dept = g.departments.get(d.department_id or "")
        out.append(
            Detection(
                key=f"sensitive_exposure:{a.id}",
                type="sensitive_exposure",
                severity="Critical",
                title=f"{d.name} (Restricted) is fully readable by the {grp.name if grp else a.principal_id} group",
                database_id=d.id,
                group_id=grp.id if grp else None,
                grant_ids=[a.id],
                resource=scope_label(g, a.database_id, a.schema, a.table),
                description=f"Database-wide {', '.join(a.privileges)} granted to a group of {len(members)}, {len(outsiders)} of whom sit outside the owning department.",
                evidence=[
                    f"Grant scope: entire database ({len(tables)} tables, including {len([t for t in tables if any(c.data_class for c in t.columns)])} with classified columns)",
                    f"Data sensitivity: {d.sensitivity}",
                    f"Group members: {list_join([m.name + (f' ({m.status})' if m.status != 'active' else '') for m in members])}",
                    f"Owner department: {dept.name if dept else None}",
                ],
                explanation="Broad, database-wide grants on restricted systems expose PII and financial data to everyone in the group, including future joiners, instead of only the tables they need.",
                remediation="Narrow the grant to the specific tables required (e.g. public.transactions) or replace it with a curated warehouse view.",
            )
        )

    # 10. Privilege escalation via role nesting (server rule)
    by_role: dict[str, list] = {}
    for a in active:
        if a.principal_type == "role":
            by_role.setdefault(a.principal_id, []).append(a)
    for role in g.roles.values():
        if role.kind == "administrative":
            continue
        chain: list[tuple[str, list[str]]] = []

        def walk(rid: str, path: list[str], seen: frozenset[str], out: list[tuple[str, list[str]]]) -> None:
            r = g.roles.get(rid)
            if not r or rid in seen:
                return
            for parent in r.parent_role_ids:
                out.append((parent, [*path, parent]))
                walk(parent, [*path, parent], seen | {rid}, out)

        walk(role.id, [role.id], frozenset(), chain)
        hits = []
        for anc, path in chain:
            for a in by_role.get(anc, []):
                d = dbs.get(a.database_id)
                if d and d.environment == "Production" and any(p in DDL for p in a.privileges):
                    hits.append((a, path))
        if hits:
            out.append(
                Detection(
                    key=f"privilege_escalation:{role.id}",
                    type="privilege_escalation",
                    severity="Critical" if any("ADMIN" in a.privileges for a, _ in hits) else "High",
                    title=f"Role {role.name} inherits production administrative rights through nesting",
                    grant_ids=_uniq(a.id for a, _ in hits),
                    resource=list_join(_uniq(scope_label(g, a.database_id, a.schema, a.table) for a, _ in hits)),
                    description=f"{role.name} is a {role.kind} role, but its parent chain grants schema-change or ADMIN privileges in production.",
                    evidence=[
                        f"{', '.join(a.privileges)} on {scope_label(g, a.database_id, a.schema, a.table)} via {' → '.join(g.roles[x].name for x in path if x in g.roles)}"
                        for a, path in hits
                    ],
                    explanation="Nesting an administrative role under a business role silently elevates everyone who is given the business role, bypassing the review that privileged roles normally receive.",
                    remediation="Remove the parent-role link, or move the privileged grant to a dedicated administrative role assigned individually.",
                )
            )

    # 11. Expired access still active (server rule — the expiry job should prevent this)
    for a in g.grants:
        if a.status == "active" and a.expires_at and a.expires_at <= now:
            d = dbs.get(a.database_id)
            out.append(
                Detection(
                    key=f"expired_access:{a.id}",
                    type="expired_access",
                    severity="Critical" if d and d.sensitivity == "Restricted" else "High",
                    title=f"Grant {a.id} is past its expiry but still active",
                    employee_id=a.principal_id if a.principal_type == "employee" else None,
                    database_id=a.database_id,
                    grant_ids=[a.id],
                    resource=scope_label(g, a.database_id, a.schema, a.table),
                    description=f"Expired {fmt_date(a.expires_at)}, yet the grant has not been removed.",
                    evidence=[f"Expiry: {a.expires_at:%Y-%m-%d %H:%M} UTC", f"Status: {a.status}", f"Source: {a.source}"],
                    explanation="Time-bound access that outlives its expiry defeats just-in-time controls. It indicates the expiry process failed or was bypassed.",
                    remediation="Revoke the grant now and check the background job history.",
                )
            )

    # 12. Break-glass review overdue (server rule)
    for em in emergencies or []:
        if em.status in ("Active", "Requested", "Rejected") or em.review_status == "Completed" or em.activated_at is None:
            continue
        ended = em.ended_at or em.expires_at
        hours = (now - ended).total_seconds() / 3600
        if hours >= DETECTION_THRESHOLDS["emergencyReviewHours"]:
            out.append(
                Detection(
                    key=f"emergency_review_overdue:{em.id}",
                    type="emergency_review_overdue",
                    severity="High",
                    title=f"Post-incident review for {em.id} is {int(hours // 24)} days overdue",
                    employee_id=em.requester_id,
                    database_id=em.database_id,
                    grant_ids=[em.grant_id] if em.grant_id else [],
                    resource=f"{dbname(em.database_id)} · {em.incident_ref}",
                    description=f"Break-glass session ended {fmt_date(ended)} and has not been reviewed.",
                    evidence=[
                        f"Incident: {em.incident_ref}",
                        f"Privileges used: {', '.join(em.privileges)}",
                        f"Ended: {ended:%Y-%m-%d %H:%M} UTC",
                        f"Review policy: within {DETECTION_THRESHOLDS['emergencyReviewHours']} hours",
                    ],
                    explanation="Break-glass bypasses approval; the post-incident review is the control that confirms the access was justified and used appropriately.",
                    remediation="The data owner or a governance administrator completes the review on the Emergency Access page.",
                )
            )
    return out


def _dt(d):  # type: ignore[no-untyped-def]
    from datetime import UTC, time
    from datetime import datetime as _d

    return _d.combine(d, time(0), UTC) if d else None


# ---------------------------------------------------------------- reconciliation


@dataclass
class ReconcileResult:
    created: list[RiskFinding] = field(default_factory=list)
    auto_resolved: list[RiskFinding] = field(default_factory=list)
    reopened: list[RiskFinding] = field(default_factory=list)


def _context(db: Session) -> tuple[OrgGraph, dict[str, int], list[EmergencySession]]:
    g = load_graph(db)
    approved: dict[str, int] = {}
    for gid in db.scalars(select(GrantExtension.grant_id).where(GrantExtension.status == "Approved")):
        approved[gid] = approved.get(gid, 0) + 1
    emergencies = list(db.scalars(select(EmergencySession)))
    return g, approved, emergencies


def detect_current(db: Session) -> list[Detection]:
    g, approved, ems = _context(db)
    return detect_risks(g, business_now(db), approved_extensions=approved, emergencies=ems) + detect_revocation_failures(db)


def detect_revocation_failures(db: Session) -> list[Detection]:
    """Expired grants still applied in a database after a revocation attempt failed (or could not run).

    Evidence comes from connector operation records, not inference: the grant was verified as
    applied, it has expired, and no verified revocation followed. The finding resolves itself once a
    revocation is verified.
    """
    from app.services.connectors import expired_still_applied

    out = []
    from app.models import DbConnection

    for gr, applied, last in expired_still_applied(db):
        reason = None
        if last is not None and last.status == "failed":
            reason = f"revoking it from role {applied.target_role} failed: {last.error or 'unknown error'}"
        elif last is None:
            c = db.get(DbConnection, applied.connection_id)
            if c is None or c.status == "disabled" or c.mode != "managed":
                reason = "the connection is disabled or read-only, so PRIVEX cannot revoke it"
        if reason is None:
            continue  # not attempted yet (the job runs next) or a human revoke is in progress
        out.append(
            Detection(
                key=f"revocation_failed:{gr.id}",
                type="revocation_failed",
                severity="Critical",
                title=f"Ended access {gr.id} ({gr.status}) is still present in the database",
                resource=gr.database_id,
                description=f"Grant {gr.id} ({', '.join(gr.privileges)}) is {gr.status} in PRIVEX, but {reason}.",
                evidence=[
                    f"Applied by operation {applied.id} (verified)",
                    f"Revocation operation {last.id}: {last.status}" if last else "No revocation could be attempted",
                    f"Grant status in PRIVEX: {gr.status}",
                ],
                explanation="The person can still use the privilege although PRIVEX shows it as expired.",
                remediation="Fix the connection (credentials, network, connector role rights), then plan and execute the revoke, or revoke it manually and re-verify.",
                employee_id=gr.principal_id if gr.principal_type == "employee" else None,
                database_id=gr.database_id,
                grant_ids=[gr.id],
            )
        )
    return out


def _history(db: Session, f: RiskFinding, actor: str, frm: str | None, to: str, note: str | None = None) -> None:
    db.add(RiskFindingHistory(finding_id=f.id, actor=actor, from_status=frm, to_status=to, severity=f.severity, note=note))


def reconcile(db: Session, actor: str = "system") -> ReconcileResult:
    """Merge detections into stored findings: open new ones, auto-resolve vanished ones, reopen
    recurring ones. Idempotent: a second run with unchanged data changes nothing."""
    now = business_now(db)
    detections = {d.key: d for d in detect_current(db)}
    res = ReconcileResult()
    for f in db.scalars(select(RiskFinding).options(selectinload(RiskFinding.grant_links)).with_for_update()):
        det = detections.pop(f.key, None)
        if det:
            sev_changed = f.severity != det.severity
            f.title, f.evidence, f.description, f.resource, f.severity = (
                det.title,
                det.evidence,
                det.description,
                det.resource,
                det.severity,
            )
            _sync_links(db, f, det.grant_ids)
            if f.status == "Remediated":
                f.status, f.resolved_at = "Open", None
                db.add(
                    RiskFindingNote(finding_id=f.id, at=now, by="system", text="Condition re-detected by PRIVEX scan; finding reopened.")
                )
                _history(db, f, "system", "Remediated", "Open", "Re-detected")
                res.reopened.append(f)
            elif sev_changed:
                _history(db, f, "system", f.status, f.status, "Severity changed")
        elif f.status in OPEN:
            prev = f.status
            f.status, f.resolved_at, f.resolved_by = "Remediated", now, actor
            f.resolution = f.resolution or "Condition no longer detected after access change."
            db.add(
                RiskFindingNote(
                    finding_id=f.id, at=now, by="system", text="Condition no longer present — automatically marked as remediated."
                )
            )
            _history(db, f, actor, prev, "Remediated", "Auto-resolved")
            res.auto_resolved.append(f)
    for det in detections.values():
        f = RiskFinding(
            id=next_id(db, "seq_risk", "RSK-{:03d}"),
            key=det.key,
            type=det.type,
            severity=det.severity,
            title=det.title,
            employee_id=det.employee_id,
            database_id=det.database_id,
            group_id=det.group_id,
            resource=det.resource,
            description=det.description,
            evidence=det.evidence,
            explanation=det.explanation,
            remediation=det.remediation,
            status="Open",
            detected_at=now,
        )
        db.add(f)
        db.flush()
        _sync_links(db, f, det.grant_ids)
        _history(db, f, "system", None, "Open", "Detected")
        res.created.append(f)
    db.flush()
    for f in res.created:
        audit.record(
            db,
            action="RISK_DETECTED",
            actor_id="system",
            employee_id=f.employee_id,
            resource=f.resource,
            database_id=f.database_id,
            previous_state="—",
            new_state=f"{f.severity} · Open",
            details=f"{f.id}: {f.title}",
        )
        recips = [ADMINS, *(owners_of(db, f.database_id) if f.database_id else [])]
        notify(
            db,
            recips,
            title=f"New {f.severity.lower()} risk detected",
            body=f.title,
            severity="critical" if f.severity in ("Critical", "High") else "warning",
            link=f"/risk-center?finding={f.id}",
            dedupe_key=f"risk:{f.id}:open",
        )
    for f in res.auto_resolved:
        audit.record(
            db,
            action="RISK_REMEDIATED",
            actor_id="system",
            employee_id=f.employee_id,
            resource=f.resource,
            database_id=f.database_id,
            previous_state="Open",
            new_state="Remediated",
            details=f"{f.id} auto-resolved: condition no longer present.",
        )
    for f in res.reopened:
        audit.record(
            db,
            action="RISK_STATUS_CHANGED",
            actor_id="system",
            employee_id=f.employee_id,
            resource=f.resource,
            database_id=f.database_id,
            previous_state="Remediated",
            new_state="Open",
            details=f"{f.id} re-detected.",
        )
    return res


def _sync_links(db: Session, f: RiskFinding, grant_ids: list[str]) -> None:
    from app.models import AccessGrant

    wanted = {gid for gid in grant_ids if db.get(AccessGrant, gid)}
    have = {link.grant_id for link in f.grant_links}
    for link in list(f.grant_links):
        if link.grant_id not in wanted:
            f.grant_links.remove(link)
    for gid in wanted - have:
        f.grant_links.append(RiskFindingGrant(finding_id=f.id, grant_id=gid))


def reconcile_hook(db: Session) -> int:
    r = reconcile(db)
    return len(r.created) + len(r.auto_resolved) + len(r.reopened)


def risk_score(findings: list[RiskFinding]) -> int:
    return min(100, sum(SEVERITY_WEIGHT[f.severity] for f in findings if f.status in OPEN))


__all__ = ["detect_risks", "reconcile", "reconcile_hook", "risk_score", "RISK_TYPE_LABEL", "SOD_RULES", "DETECTION_THRESHOLDS", "timedelta"]
