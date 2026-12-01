"""Effective-access engine (port of ``src/services/permissions.ts``).

Resolves every permission a person holds — direct grants, group grants, roles assigned to the
person or their groups, and nested parent roles — with the inheritance path explaining each one.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime

from app.models.common import PRIVILEGES
from app.services.graph import Emp, Grant, OrgGraph


@dataclass(frozen=True)
class PathNode:
    type: str
    id: str
    label: str


@dataclass
class EffectiveEntry:
    key: str
    grant: Grant
    database_id: str
    schema: str | None
    table: str | None
    privileges: list[str]
    origin: str  # direct | group | role
    path: list[PathNode]
    via_id: str | None
    via_label: str


def sort_privileges(privs: Iterable[str]) -> list[str]:
    s = set(privs)
    return [p for p in PRIVILEGES if p in s]


def expand_privileges(privs: Iterable[str]) -> list[str]:
    """ADMIN implies every other privilege."""
    privs = list(privs)
    return list(PRIVILEGES) if "ADMIN" in privs else sort_privileges(privs)


def is_grant_active(g: Grant, now: datetime) -> bool:
    return g.status == "active" and (g.expires_at is None or g.expires_at > now)


def scope_key(database_id: str, schema: str | None, table: str | None) -> str:
    return f"{database_id}|{schema or '*'}|{table or '*'}"


def scope_label(graph: OrgGraph, database_id: str, schema: str | None, table: str | None) -> str:
    name = graph.db_name(database_id)
    if not schema:
        return f"{name} (entire database)"
    if not table:
        return f"{name} › {schema}.*"
    return f"{name} › {schema}.{table}"


def covers(g_db: str, g_schema: str | None, g_table: str | None, t_db: str, t_schema: str | None, t_table: str | None) -> bool:
    if g_db != t_db:
        return False
    if not g_schema:
        return True
    if g_schema != t_schema:
        return False
    if not g_table:
        return True
    return g_table == t_table


def overlaps(a: tuple[str, str | None, str | None], b: tuple[str, str | None, str | None]) -> bool:
    return covers(*a, *b) or covers(*b, *a)


def _index(graph: OrgGraph, now: datetime, grants: list[Grant] | None = None) -> dict[str, list[Grant]]:
    out: dict[str, list[Grant]] = {}
    for g in grants if grants is not None else graph.grants:
        if is_grant_active(g, now):
            out.setdefault(f"{g.principal_type}:{g.principal_id}", []).append(g)
    return out


def compute_effective(subject: Emp, graph: OrgGraph, now: datetime, *, grants: list[Grant] | None = None) -> list[EffectiveEntry]:
    by_principal = _index(graph, now, grants)
    out: list[EffectiveEntry] = []
    root = PathNode("employee", subject.id, subject.name)

    def push(g: Grant, path: list[PathNode], origin: str, via_id: str | None) -> None:
        out.append(
            EffectiveEntry(
                key=f"{g.id}@{'>'.join(p.id for p in path)}",
                grant=g,
                database_id=g.database_id,
                schema=g.schema,
                table=g.table,
                privileges=sort_privileges(g.privileges),
                origin=origin,
                path=path,
                via_id=via_id,
                via_label="Direct grant" if origin == "direct" else " → ".join(p.label for p in path[1:]),
            )
        )

    def expand_role(role_id: str, path: list[PathNode], visited: frozenset[str], origin: str, via_id: str) -> None:
        role = graph.roles.get(role_id)
        if not role or role_id in visited:  # cycle guard
            return
        p = [*path, PathNode("role", role.id, role.name)]
        for g in by_principal.get(f"role:{role_id}", []):
            push(g, p, origin, via_id)
        nxt = visited | {role_id}
        for parent in role.parent_role_ids:
            expand_role(parent, p, nxt, origin, via_id)

    for g in by_principal.get(f"employee:{subject.id}", []):
        push(g, [root], "direct", None)
    for rid in subject.role_ids:
        expand_role(rid, [root], frozenset(), "role", rid)
    for gid in subject.group_ids:
        grp = graph.groups.get(gid)
        if not grp:
            continue
        gp = [root, PathNode("group", grp.id, grp.name)]
        for g in by_principal.get(f"group:{gid}", []):
            push(g, gp, "group", gid)
        for rid in grp.role_ids:
            expand_role(rid, gp, frozenset(), "group", gid)
    return out


@dataclass
class Aggregated:
    key: str
    database_id: str
    schema: str | None
    table: str | None
    privileges: list[str] = field(default_factory=list)
    entries: list[EffectiveEntry] = field(default_factory=list)
    has_direct: bool = False
    has_inherited: bool = False
    earliest_expiry: datetime | None = None


def aggregate(entries: list[EffectiveEntry]) -> list[Aggregated]:
    rows: dict[str, Aggregated] = {}
    for e in entries:
        k = scope_key(e.database_id, e.schema, e.table)
        row = rows.setdefault(k, Aggregated(k, e.database_id, e.schema, e.table))
        row.entries.append(e)
        row.privileges = sort_privileges([*row.privileges, *e.privileges])
        if e.origin == "direct":
            row.has_direct = True
        else:
            row.has_inherited = True
        exp = e.grant.expires_at
        if exp and (row.earliest_expiry is None or exp < row.earliest_expiry):
            row.earliest_expiry = exp
    return sorted(rows.values(), key=lambda r: r.key)


def privileges_on(entries: list[EffectiveEntry], database_id: str, schema: str | None, table: str | None) -> list[str]:
    s: set[str] = set()
    for e in entries:
        if covers(e.database_id, e.schema, e.table, database_id, schema, table):
            s.update(expand_privileges(e.privileges))
    return sort_privileges(s)


def role_holders(graph: OrgGraph, role_id: str) -> list[Emp]:
    def inherits(rid: str, seen: set[str]) -> bool:
        if rid == role_id:
            return True
        if rid in seen:
            return False
        seen.add(rid)
        r = graph.roles.get(rid)
        return bool(r) and any(inherits(p, seen) for p in r.parent_role_ids)

    out = []
    for e in graph.employees.values():
        if any(inherits(r, set()) for r in e.role_ids) or any(
            inherits(r, set()) for gid in e.group_ids for r in (graph.groups[gid].role_ids if gid in graph.groups else [])
        ):
            out.append(e)
    return out


def group_members(graph: OrgGraph, group_id: str) -> list[Emp]:
    return [e for e in graph.employees.values() if group_id in e.group_ids]


def grant_beneficiaries(graph: OrgGraph, g: Grant) -> list[Emp]:
    if g.principal_type == "employee":
        e = graph.employees.get(g.principal_id)
        return [e] if e else []
    if g.principal_type == "group":
        return group_members(graph, g.principal_id)
    return role_holders(graph, g.principal_id)


def principal_name(graph: OrgGraph, principal_type: str, principal_id: str) -> str:
    if principal_type == "employee":
        return graph.emp_name(principal_id)
    if principal_type == "group":
        g = graph.groups.get(principal_id)
        return g.name if g else principal_id
    r = graph.roles.get(principal_id)
    return r.name if r else principal_id
