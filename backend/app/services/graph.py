"""In-memory organisation graph loaded from PostgreSQL.

The permission and risk engines are pure functions over this graph (ported from the TypeScript
services), which keeps them easy to test and identical in behaviour to the original prototype.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    AccessGrant,
    DatabaseAsset,
    DatabaseOwner,
    Department,
    DepartmentBaselineGroup,
    Employee,
    EmployeeActivity,
    EmployeeRole,
    GovernanceRole,
    Group,
    GroupMember,
    GroupRole,
    RoleParent,
)


@dataclass
class Activity:
    last_login_at: datetime | None = None
    login_count_30d: int = 0
    off_hours_sessions_30d: int = 0
    rows_read_30d: int = 0
    failed_logins_30d: int = 0
    anomaly_acknowledged: bool = False


@dataclass
class Emp:
    id: str
    name: str
    email: str
    title: str
    department_id: str
    manager_id: str | None
    status: str
    account_type: str
    location: str
    hire_date: date
    termination_date: date | None
    owner_id: str | None
    group_ids: list[str] = field(default_factory=list)
    role_ids: list[str] = field(default_factory=list)
    activity: Activity = field(default_factory=Activity)


@dataclass
class Grp:
    id: str
    name: str
    description: str
    department_id: str | None
    owner_id: str | None
    role_ids: list[str] = field(default_factory=list)


@dataclass
class Role:
    id: str
    name: str
    kind: str
    description: str
    native_name: str | None
    database_id: str | None
    parent_role_ids: list[str] = field(default_factory=list)


@dataclass
class Column:
    name: str
    type: str
    data_class: str | None
    description: str


@dataclass
class Table:
    name: str
    description: str
    noun: str
    row_count: int
    columns: list[Column]


@dataclass
class Schema:
    name: str
    description: str
    tables: list[Table]


@dataclass
class Db:
    id: str
    name: str
    engine: str
    version: str
    environment: str
    criticality: str
    sensitivity: str
    host: str
    description: str
    department_id: str | None
    owner_id: str | None
    schemas: list[Schema]


@dataclass
class Grant:
    id: str
    principal_type: str
    principal_id: str
    database_id: str
    schema: str | None
    table: str | None
    privileges: list[str]
    granted_by: str
    granted_at: datetime
    expires_at: datetime | None
    is_temporary: bool
    status: str
    source: str
    request_id: str | None
    emergency_id: str | None
    last_used_at: datetime | None
    usage_count_30d: int
    note: str | None


@dataclass
class Dept:
    id: str
    name: str
    code: str
    head_id: str | None
    cost_center: str
    description: str
    baseline_group_ids: list[str]


@dataclass
class OrgGraph:
    departments: dict[str, Dept]
    employees: dict[str, Emp]
    groups: dict[str, Grp]
    roles: dict[str, Role]
    databases: dict[str, Db]
    grants: list[Grant]

    def db_name(self, database_id: str) -> str:
        d = self.databases.get(database_id)
        return d.name if d else database_id

    def emp_name(self, emp_id: str | None) -> str:
        if not emp_id:
            return "—"
        if emp_id == "system":
            return "PRIVEX System"
        e = self.employees.get(emp_id)
        return e.name if e else emp_id


def grant_from_row(a: AccessGrant) -> Grant:
    return Grant(
        a.id,
        a.principal_type,
        a.principal_id,
        a.database_id,
        a.schema_name,
        a.table_name,
        list(a.privileges),
        a.granted_by,
        a.granted_at,
        a.expires_at,
        a.is_temporary,
        a.status,
        a.source,
        a.request_id,
        a.emergency_id,
        a.last_used_at,
        a.usage_count_30d,
        a.note,
    )


def load_graph(db: Session, *, include_catalogue: bool = True) -> OrgGraph:
    depts = {d.id: Dept(d.id, d.name, d.code, d.head_id, d.cost_center, d.description, []) for d in db.scalars(select(Department))}
    for bg in db.scalars(select(DepartmentBaselineGroup)):
        if bg.department_id in depts:
            depts[bg.department_id].baseline_group_ids.append(bg.group_id)

    emps: dict[str, Emp] = {}
    for e in db.scalars(select(Employee).order_by(Employee.id)):
        emps[e.id] = Emp(
            e.id,
            e.name,
            e.email,
            e.title,
            e.department_id,
            e.manager_id,
            e.status,
            e.account_type,
            e.location,
            e.hire_date,
            e.termination_date,
            e.owner_id,
        )
    for a in db.scalars(select(EmployeeActivity)):
        if a.employee_id in emps:
            emps[a.employee_id].activity = Activity(
                a.last_login_at, a.login_count_30d, a.off_hours_sessions_30d, a.rows_read_30d, a.failed_logins_30d, a.anomaly_acknowledged
            )
    for gm in db.scalars(select(GroupMember).order_by(GroupMember.group_id)):
        if gm.employee_id in emps:
            emps[gm.employee_id].group_ids.append(gm.group_id)
    for er in db.scalars(select(EmployeeRole).order_by(EmployeeRole.role_id)):
        if er.employee_id in emps:
            emps[er.employee_id].role_ids.append(er.role_id)

    groups = {g.id: Grp(g.id, g.name, g.description, g.department_id, g.owner_id) for g in db.scalars(select(Group).order_by(Group.id))}
    for gr in db.scalars(select(GroupRole).order_by(GroupRole.role_id)):
        if gr.group_id in groups:
            groups[gr.group_id].role_ids.append(gr.role_id)

    roles = {
        r.id: Role(r.id, r.name, r.kind, r.description, r.native_name, r.database_id)
        for r in db.scalars(select(GovernanceRole).order_by(GovernanceRole.id))
    }
    for rp in db.scalars(select(RoleParent).order_by(RoleParent.parent_role_id)):
        if rp.role_id in roles:
            roles[rp.role_id].parent_role_ids.append(rp.parent_role_id)

    owners = {o.database_id: o.employee_id for o in db.scalars(select(DatabaseOwner).where(DatabaseOwner.is_primary.is_(True)))}
    dbs: dict[str, Db] = {}
    q = select(DatabaseAsset).order_by(DatabaseAsset.id)
    if include_catalogue:
        q = q.options(selectinload(DatabaseAsset.schemas))
    for d in db.scalars(q):
        schemas: list[Schema] = []
        if include_catalogue:
            for s in d.schemas:
                schemas.append(
                    Schema(
                        s.name,
                        s.description,
                        [
                            Table(
                                t.name,
                                t.description,
                                t.noun,
                                t.row_count,
                                [Column(c.name, c.type, c.data_class, c.description) for c in t.columns],
                            )
                            for t in s.tables
                        ],
                    )
                )
        dbs[d.id] = Db(
            d.id,
            d.name,
            d.engine,
            d.version,
            d.environment,
            d.criticality,
            d.sensitivity,
            d.host,
            d.description,
            d.department_id,
            owners.get(d.id),
            schemas,
        )

    grants = [grant_from_row(a) for a in db.scalars(select(AccessGrant).order_by(AccessGrant.id))]
    return OrgGraph(depts, emps, groups, roles, dbs, grants)
