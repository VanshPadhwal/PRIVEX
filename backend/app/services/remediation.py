"""Remediation playbooks per risk type (port of ``remediation.ts``) and the analyst actions on findings.

Options are computed on the server from current data; the client only sends an option id, so it
cannot invent a remediation or target a different grant.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, NotFound, PolicyViolation
from app.models import AccessGrant, Employee, EmployeeActivity, RiskFinding, RiskFindingHistory, RiskFindingNote, RiskRemediation
from app.services import audit
from app.services.authz import Principal, require_permission
from app.services.clock import business_now
from app.services.governance import revoke_grant_row
from app.services.graph import load_graph
from app.services.people import deprovision, remove_membership
from app.services.permissions import compute_effective, covers, expand_privileges, scope_label
from app.services.risk import SOD_RULES

FINDING_STATUSES = ("Open", "Investigating", "Remediated", "Risk Accepted", "False Positive")


@dataclass
class Option:
    id: str
    kind: str
    label: str
    description: str
    destructive: bool
    payload: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "label": self.label,
            "description": self.description,
            "destructive": self.destructive,
            "payload": self.payload,
        }


def options_for(db: Session, f: RiskFinding) -> list[Option]:
    g = load_graph(db)
    now = business_now(db)
    emp = g.employees.get(f.employee_id or "")
    grant_ids = [link.grant_id for link in f.grant_links]
    grants = {a.id: a for a in g.grants}
    direct = [gid for gid in grant_ids if gid in grants and grants[gid].status == "active" and grants[gid].principal_type == "employee"]
    name = emp.name if emp else "the account"
    t = f.type
    if t == "former_employee":
        return [
            Option(
                "leaver",
                "leaver_cleanup",
                "Run Leaver de-provisioning",
                f"Remove {name} from every group and role and revoke all direct grants.",
                True,
                {"employeeId": f.employee_id},
            )
        ]
    if t == "dormant_account":
        return [
            Option(
                "suspend",
                "suspend_account",
                "Suspend account",
                "Block sign-in until the manager re-confirms the need. Memberships are retained for fast reinstatement.",
                True,
                {"employeeId": f.employee_id},
            ),
            Option(
                "leaver",
                "leaver_cleanup",
                "Remove all access",
                "Remove all memberships and revoke direct grants (account stays active).",
                True,
                {"employeeId": f.employee_id},
            ),
        ]
    if t == "shared_credentials":
        return [
            Option(
                "convert",
                "convert_service_account",
                "Convert to owned service account",
                "Record the account as an owned service account and require the credential to be rotated. PRIVEX does not rotate the password itself.",
                False,
                {"employeeId": f.employee_id},
            )
        ]
    if t == "unusual_access":
        return [
            Option(
                "ack",
                "acknowledge_activity",
                "Mark activity as verified",
                "Manager confirmed the activity is legitimate pipeline work. The finding closes until the pattern recurs.",
                False,
                {"employeeId": f.employee_id},
            ),
            Option(
                "suspend",
                "suspend_account",
                "Suspend account & end sessions",
                "Treat as a potential credential compromise.",
                True,
                {"employeeId": f.employee_id},
            ),
        ]
    if t in ("excessive_privilege", "unused_permission", "long_running_temporary", "expired_access"):
        opts: list[Option] = []
        if direct:
            opts.append(
                Option(
                    "revoke",
                    "revoke_assignments",
                    f"Revoke {len(direct)} grants" if len(direct) > 1 else "Revoke grant",
                    "; ".join(
                        f"{', '.join(grants[i].privileges)} on {scope_label(g, grants[i].database_id, grants[i].schema, grants[i].table)}"
                        for i in direct
                    ),
                    True,
                    {"assignmentIds": direct},
                )
            )
        if emp and t == "excessive_privilege":
            eff = [e for e in compute_effective(emp, g, now) if e.grant.id in grant_ids and e.origin != "direct"]
            for via in dict.fromkeys(e.via_id for e in eff if e.via_id):
                grp, role = g.groups.get(via), g.roles.get(via)
                opts.append(
                    Option(
                        f"rm-{via}",
                        "remove_membership",
                        f"Remove from {grp.name if grp else role.name if role else via}",
                        "Removes the inherited path providing the privilege.",
                        True,
                        {"employeeId": emp.id, "groupId": grp.id if grp else None, "roleId": role.id if role else None},
                    )
                )
        return opts
    if t == "conflicting_permissions":
        if not emp:
            return []
        rule = next((r for r in SOD_RULES if f.key.endswith(r["id"])), None)
        if not rule:
            return []
        eff = compute_effective(emp, g, now)
        opts = []
        for side in (rule["b"], rule["a"]):
            for s in [
                e
                for e in eff
                if covers(e.database_id, e.schema, e.table, side["databaseId"], side["schema"], side["table"])
                and side["privilege"] in expand_privileges(e.privileges)
            ]:
                if s.origin == "direct":
                    opts.append(
                        Option(
                            f"rv-{s.grant.id}",
                            "revoke_assignments",
                            f"Revoke direct grant ({side['label']})",
                            f"Revoke {', '.join(s.grant.privileges)} on {scope_label(g, s.grant.database_id, s.grant.schema, s.grant.table)}.",
                            True,
                            {"assignmentIds": [s.grant.id]},
                        )
                    )
                elif s.via_id and not any(o.id == f"rm-{s.via_id}" for o in opts):
                    grp, role = g.groups.get(s.via_id), g.roles.get(s.via_id)
                    opts.append(
                        Option(
                            f"rm-{s.via_id}",
                            "remove_membership",
                            f"Remove from {grp.name if grp else role.name if role else s.via_id}",
                            f"Removes the ability to {side['label']} (via {s.via_label}).",
                            True,
                            {"employeeId": emp.id, "groupId": grp.id if grp else None, "roleId": role.id if role else None},
                        )
                    )
        return opts
    if t == "sensitive_exposure":
        a = grants.get(grant_ids[0]) if grant_ids else None
        if not a:
            return []
        d = g.databases.get(a.database_id)
        pref = next((tb for s in (d.schemas if d else []) if s.name == "public" for tb in s.tables if tb.name == "transactions"), None)
        if pref:
            target = {"schema": "public", "table": "transactions"}
        else:
            first = d.schemas[0] if d and d.schemas else None
            target = {"schema": first.name if first else "", "table": first.tables[0].name if first and first.tables else ""}
        return [
            Option(
                "narrow",
                "narrow_scope",
                f"Narrow to {target['schema']}.{target['table']}",
                "Replace the database-wide grant with read access to the one table the workload uses.",
                False,
                {"assignmentIds": [a.id], "scope": target},
            ),
            Option(
                "revoke",
                "revoke_assignments",
                "Revoke group grant",
                "Remove the database-wide grant entirely.",
                True,
                {"assignmentIds": [a.id]},
            ),
        ]
    if t == "privilege_escalation":
        return []  # structural change to role nesting: handled by an administrator in the role catalogue
    if t == "emergency_review_overdue":
        return []  # resolved by completing the review
    return []


def _finding(db: Session, finding_id: str) -> RiskFinding:
    f = db.scalar(select(RiskFinding).where(RiskFinding.id == finding_id).with_for_update())
    if not f:
        raise NotFound("Finding not found.")
    return f


def set_status(db: Session, p: Principal, finding_id: str, status: str, note: str) -> RiskFinding:
    require_permission(p, "risk.manage", "Only security officers and governance administrators can manage risk findings.")
    if status not in FINDING_STATUSES or status == "Remediated":
        raise PolicyViolation("Use a remediation option to mark a finding remediated.")
    f = _finding(db, finding_id)
    if f.status == status:
        return f
    if status in ("Risk Accepted", "False Positive") and len(note.strip()) < 10:
        raise PolicyViolation("Accepting a risk or dismissing a finding requires a justification (at least 10 characters).")
    now = business_now(db)
    prev = f.status
    f.status = status
    if status in ("Risk Accepted", "False Positive"):
        f.resolved_at, f.resolved_by, f.resolution = now, p.employee_id, note.strip() or status
    else:
        f.resolved_at = None
    if note.strip():
        db.add(RiskFindingNote(finding_id=f.id, at=now, by=p.employee_id, text=note.strip()))
    db.add(
        RiskFindingHistory(
            finding_id=f.id, actor=p.employee_id, from_status=prev, to_status=status, severity=f.severity, note=note.strip() or None
        )
    )
    audit.record(
        db,
        action="RISK_STATUS_CHANGED",
        actor_id=p.employee_id,
        employee_id=f.employee_id,
        resource=f.resource,
        database_id=f.database_id,
        previous_state=prev,
        new_state=status,
        details=f"{f.id}: {note.strip() or 'status updated'}",
    )
    db.commit()
    return f


def add_note(db: Session, p: Principal, finding_id: str, text: str) -> RiskFinding:
    require_permission(p, "risk.manage", "Only security officers and governance administrators can manage risk findings.")
    if not text.strip():
        raise PolicyViolation("Note cannot be empty.")
    f = _finding(db, finding_id)
    now = business_now(db)
    db.add(RiskFindingNote(finding_id=f.id, at=now, by=p.employee_id, text=text.strip()))
    if f.status == "Open":
        db.add(
            RiskFindingHistory(
                finding_id=f.id, actor=p.employee_id, from_status="Open", to_status="Investigating", severity=f.severity, note="Note added"
            )
        )
        f.status = "Investigating"
    audit.record(
        db,
        action="RISK_NOTE_ADDED",
        actor_id=p.employee_id,
        employee_id=f.employee_id,
        resource=f.resource,
        database_id=f.database_id,
        previous_state="",
        new_state=f.status,
        details=f"{f.id}: note added",
    )
    db.commit()
    return f


def remediate(db: Session, p: Principal, finding_id: str, option_id: str) -> RiskFinding:
    require_permission(p, "risk.manage", "Only security officers and governance administrators can manage risk findings.")
    f = _finding(db, finding_id)
    if f.status not in ("Open", "Investigating"):
        raise Conflict(f"{f.id} is already {f.status.lower()}.")
    opt = next((o for o in options_for(db, f) if o.id == option_id), None)
    if not opt:
        raise PolicyViolation("That remediation is not available for this finding (the data may have changed — refresh).")
    reason = f"Remediation of {f.id} ({f.title})."
    emp = (
        db.scalar(select(Employee).where(Employee.id == opt.payload.get("employeeId")).with_for_update())
        if opt.payload.get("employeeId")
        else None
    )
    summary = opt.label
    if opt.kind == "revoke_assignments":
        n = 0
        for gid in opt.payload.get("assignmentIds", []):
            g = db.scalar(select(AccessGrant).where(AccessGrant.id == gid).with_for_update())
            if g:
                n += int(revoke_grant_row(db, g, actor=p.employee_id, reason=reason))
        summary = f"{n} grant(s) revoked"
    elif opt.kind == "leaver_cleanup" and emp:
        deprovision(db, emp, actor=p.employee_id, reason=reason)
    elif opt.kind == "suspend_account" and emp:
        if emp.id == p.employee_id:
            raise PolicyViolation("You cannot suspend yourself.")
        prev = emp.status
        emp.status = "suspended"
        from app.models import UserAccount
        from app.services.auth import revoke_all_sessions

        user = db.scalar(select(UserAccount).where(UserAccount.employee_id == emp.id))
        if user:
            revoke_all_sessions(db, user, actor_id=p.employee_id, reason=reason, ip=None)
        audit.record(
            db,
            action="EMPLOYEE_SUSPENDED",
            actor_id=p.employee_id,
            employee_id=emp.id,
            resource=emp.name,
            previous_state=prev,
            new_state="suspended",
            details=reason,
        )
    elif opt.kind == "acknowledge_activity" and emp:
        act = db.get(EmployeeActivity, emp.id)
        if act:
            act.anomaly_acknowledged = True
    elif opt.kind == "convert_service_account" and emp:
        emp.account_type = "service"
        emp.name = emp.name.replace("(shared login)", "(service account)")
        audit.record(
            db,
            action="ACCESS_MODIFIED",
            actor_id=p.employee_id,
            employee_id=emp.id,
            resource=emp.name,
            previous_state="Shared credential",
            new_state="Owned service account (credential rotation required)",
            details=reason,
        )
    elif opt.kind == "remove_membership" and emp:
        if opt.payload.get("groupId"):
            remove_membership(db, emp, "group", opt.payload["groupId"], actor=p.employee_id, reason=reason)
        if opt.payload.get("roleId"):
            remove_membership(db, emp, "role", opt.payload["roleId"], actor=p.employee_id, reason=reason)
    elif opt.kind == "narrow_scope":
        g = db.scalar(select(AccessGrant).where(AccessGrant.id == opt.payload["assignmentIds"][0]).with_for_update())
        if g and g.status == "active":
            graph = load_graph(db, include_catalogue=False)
            prev = scope_label(graph, g.database_id, g.schema_name, g.table_name)
            g.schema_name, g.table_name, g.privileges = opt.payload["scope"]["schema"], opt.payload["scope"]["table"], ["SELECT"]
            audit.record(
                db,
                action="ACCESS_MODIFIED",
                actor_id=p.employee_id,
                resource=scope_label(graph, g.database_id, g.schema_name, g.table_name),
                database_id=g.database_id,
                previous_state=prev,
                new_state=scope_label(graph, g.database_id, g.schema_name, g.table_name),
                details=reason,
            )
    now = business_now(db)
    prev_status = f.status
    f.status, f.resolved_at, f.resolved_by, f.resolution = "Remediated", now, p.employee_id, f"{opt.label}: {opt.description}"
    db.add(RiskFindingNote(finding_id=f.id, at=now, by=p.employee_id, text=f"Remediation applied — {opt.label}."))
    db.add(
        RiskFindingHistory(
            finding_id=f.id, actor=p.employee_id, from_status=prev_status, to_status="Remediated", severity=f.severity, note=opt.label
        )
    )
    db.add(RiskRemediation(finding_id=f.id, option_id=opt.id, label=opt.label, applied_by=p.employee_id, summary=summary))
    audit.record(
        db,
        action="RISK_REMEDIATED",
        actor_id=p.employee_id,
        employee_id=f.employee_id,
        resource=f.resource,
        database_id=f.database_id,
        previous_state=prev_status,
        new_state="Remediated",
        details=f"{f.id}: {opt.label}",
    )
    db.commit()
    return f
