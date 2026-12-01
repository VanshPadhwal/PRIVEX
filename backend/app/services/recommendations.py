"""Least-privilege recommendations (port of ``recommendations.ts``).

Deterministic rules over grants and usage data. In the demo, usage counts and last-used dates are
seeded telemetry, so recommendations are labelled ``simulated`` until observed usage is collected
(e.g. by a connector reading database statistics).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFound
from app.models import AccessGrant, DismissedRecommendation
from app.services import audit
from app.services.authz import Principal, require_admin
from app.services.clock import business_now
from app.services.governance import revoke_grant_row
from app.services.graph import load_graph
from app.services.permissions import compute_effective, covers, expand_privileges, is_grant_active, scope_label, sort_privileges
from app.services.risk import days_between

DDL = ("CREATE", "ALTER", "DROP", "ADMIN")


@dataclass
class Recommendation:
    id: str
    kind: str
    employee_id: str | None
    assignment_id: str
    title: str
    current: dict[str, Any]
    recommended: dict[str, Any] | None
    reason: str
    benefit: str
    confidence: str
    simulated: bool = True

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "employeeId": self.employee_id,
            "assignmentId": self.assignment_id,
            "title": self.title,
            "current": self.current,
            "recommended": self.recommended,
            "reason": self.reason,
            "benefit": self.benefit,
            "confidence": self.confidence,
            "simulated": self.simulated,
        }


def _scope(a) -> dict[str, Any]:  # type: ignore[no-untyped-def]
    return {k: v for k, v in {"databaseId": a.database_id, "schema": a.schema, "table": a.table}.items() if v is not None}


def generate(db: Session) -> list[Recommendation]:
    g = load_graph(db)
    now = business_now(db)
    dismissed = set(db.scalars(select(DismissedRecommendation.recommendation_key)))
    recs: list[Recommendation] = []
    for a in [x for x in g.grants if is_grant_active(x, now)]:
        d = g.databases.get(a.database_id)
        if not d:
            continue
        idle = days_between(now, a.last_used_at or a.granted_at)
        sc = _scope(a)
        if a.principal_type == "employee":
            emp = g.employees.get(a.principal_id)
            if not emp or emp.status == "terminated":
                continue
            others = [x for x in g.grants if x.id != a.id]
            inherited = [e for e in compute_effective(emp, g, now, grants=others) if e.origin != "direct"]
            covering = [e for e in inherited if covers(e.database_id, e.schema, e.table, a.database_id, a.schema, a.table)]
            inherited_privs = {p for e in covering for p in expand_privileges(e.privileges)}
            if all(p in inherited_privs for p in expand_privileges(a.privileges)):
                recs.append(
                    Recommendation(
                        f"REC-redundant-{a.id}",
                        "remove_redundant",
                        emp.id,
                        a.id,
                        f"Remove redundant direct grant for {emp.name}",
                        {"privileges": a.privileges, "scope": sc},
                        None,
                        f"Every privilege in this direct grant is already inherited through {'; '.join(dict.fromkeys(e.via_label for e in covering))}.",
                        "Removes a duplicate path that would survive if the role were later removed.",
                        "High",
                        simulated=False,
                    )
                )
                continue
            writes = [p for p in a.privileges if p != "SELECT"]
            if writes and idle >= 30 and not a.is_temporary:
                dept = g.departments.get(emp.department_id)
                recs.append(
                    Recommendation(
                        f"REC-downgrade-{a.id}",
                        "downgrade_to_read",
                        emp.id,
                        a.id,
                        f"Downgrade {emp.name} to read-only on {scope_label(g, a.database_id, a.schema, a.table)}",
                        {"privileges": a.privileges, "scope": sc},
                        {"privileges": ["SELECT"], "scope": sc},
                        f"{', '.join(writes)} has not been exercised for {idle} days ({a.usage_count_30d or 0} uses in the last 30 days). {emp.name} is in {dept.name if dept else emp.department_id}, which does not own {d.name}.",
                        f"Eliminates the ability to {'delete or ' if 'DELETE' in writes else ''}modify {d.environment.lower()} data while preserving read access.",
                        "High" if idle >= 60 else "Medium",
                    )
                )
                continue
            if d.environment == "Production" and any(p in DDL for p in a.privileges) and not a.is_temporary:
                recs.append(
                    Recommendation(
                        f"REC-jit-{a.id}",
                        "convert_to_jit",
                        emp.id,
                        a.id,
                        f"Replace standing DDL with just-in-time access for {emp.name}",
                        {"privileges": a.privileges, "scope": sc},
                        {"privileges": [p for p in a.privileges if p not in DDL], "scope": sc},
                        f"Standing {', '.join(a.privileges)} on a {d.criticality.lower()}-criticality production database. Schema changes happened {a.usage_count_30d or 0} times in 30 days — infrequent enough for time-bound access.",
                        "Removes permanent schema-change rights; changes are made through approved, time-boxed grants that are fully audited.",
                        "High",
                    )
                )
        if a.principal_type != "employee" and not a.schema and d.sensitivity == "Restricted" and "ADMIN" not in a.privileges:
            has_tx = any(t.name == "transactions" for s in d.schemas if s.name == "public" for t in s.tables)
            target = (
                {"databaseId": d.id, "schema": "public", "table": "transactions"}
                if has_tx
                else {"databaseId": d.id, "schema": d.schemas[0].name if d.schemas else None}
            )
            target = {k: v for k, v in target.items() if v is not None}
            principal = (
                g.groups[a.principal_id].name
                if a.principal_type == "group" and a.principal_id in g.groups
                else (g.roles[a.principal_id].name if a.principal_id in g.roles else a.principal_id)
            )
            n_tables = sum(len(s.tables) for s in d.schemas)
            recs.append(
                Recommendation(
                    f"REC-narrow-{a.id}",
                    "narrow_scope",
                    None,
                    a.id,
                    f"Narrow {principal}'s database-wide access on {d.name}",
                    {"privileges": a.privileges, "scope": sc},
                    {"privileges": sort_privileges([p for p in a.privileges if p == "SELECT"]), "scope": target},
                    f"Query history shows this group only reads {scope_label(g, d.id, target.get('schema'), target.get('table'))}, but the grant covers all {n_tables} tables including customer PII and the audit log.",
                    f"Removes exposure to {n_tables - 1} restricted tables while keeping the analytics workload working.",
                    "Medium",
                )
            )
    return [r for r in recs if r.id not in dismissed]


def apply(db: Session, p: Principal, rec_id: str) -> Recommendation:
    require_admin(p)
    rec = next((r for r in generate(db) if r.id == rec_id), None)
    if not rec:
        raise NotFound("Recommendation not found or no longer applicable.")
    g = db.scalar(select(AccessGrant).where(AccessGrant.id == rec.assignment_id).with_for_update())
    if not g or g.status != "active":
        raise NotFound("The grant is no longer active.")
    reason = f"Least-privilege recommendation {rec.id}: {rec.title}."
    graph = load_graph(db, include_catalogue=False)
    if not rec.recommended or not rec.recommended["privileges"]:
        revoke_grant_row(db, g, actor=p.employee_id, reason=reason)
    else:
        prev = f"{', '.join(g.privileges)} on {scope_label(graph, g.database_id, g.schema_name, g.table_name)}"
        sc = rec.recommended["scope"]
        g.privileges, g.schema_name, g.table_name = sort_privileges(rec.recommended["privileges"]), sc.get("schema"), sc.get("table")
        audit.record(
            db,
            action="ACCESS_MODIFIED",
            actor_id=p.employee_id,
            employee_id=rec.employee_id,
            resource=scope_label(graph, g.database_id, g.schema_name, g.table_name),
            database_id=g.database_id,
            previous_state=prev,
            new_state=f"{', '.join(g.privileges)} on {scope_label(graph, g.database_id, g.schema_name, g.table_name)}",
            details=reason,
        )
    audit.record(
        db,
        action="RECOMMENDATION_APPLIED",
        actor_id=p.employee_id,
        employee_id=rec.employee_id,
        resource=scope_label(graph, g.database_id, rec.current["scope"].get("schema"), rec.current["scope"].get("table")),
        database_id=g.database_id,
        previous_state=", ".join(rec.current["privileges"]),
        new_state=", ".join(rec.recommended["privileges"]) if rec.recommended else "Removed",
        details=rec.reason,
    )
    db.add(DismissedRecommendation(recommendation_key=rec.id, dismissed_by=p.employee_id))
    db.commit()
    return rec


def dismiss(db: Session, p: Principal, rec_id: str) -> None:
    require_admin(p)
    if not db.scalar(select(DismissedRecommendation.id).where(DismissedRecommendation.recommendation_key == rec_id)):
        db.add(DismissedRecommendation(recommendation_key=rec_id, dismissed_by=p.employee_id))
        audit.record(db, action="RECOMMENDATION_DISMISSED", actor_id=p.employee_id, resource=rec_id, details="Recommendation dismissed.")
    db.commit()
