// PRIVEX effective-access engine.
// All permission calculations live here: inheritance resolution, coverage,
// aggregation, "who can access", and before/after access diffs.

import type {
  AppState,
  DatabaseAsset,
  Employee,
  PermissionAssignment,
  Privilege,
  Scope,
} from '../types';
import { ALL_PRIVILEGES } from '../types';

export interface PathNode {
  type: 'employee' | 'group' | 'role';
  id: string;
  label: string;
}

export interface EffectiveEntry {
  key: string;
  assignment: PermissionAssignment;
  databaseId: string;
  schema?: string;
  table?: string;
  privileges: Privilege[];
  origin: 'direct' | 'group' | 'role';
  /** employee → (group) → role → parent role ... */
  path: PathNode[];
  viaId?: string;
  viaLabel: string;
}

export type AccessGraph = Pick<AppState, 'groups' | 'roles' | 'assignments'>;
export type Subject = Pick<Employee, 'id' | 'name' | 'groupIds' | 'roleIds'>;

export function isAssignmentActive(a: PermissionAssignment, now: Date): boolean {
  return a.status === 'active' && (!a.expiresAt || new Date(a.expiresAt).getTime() > now.getTime());
}

/** ADMIN implies every other privilege. */
export function expandPrivileges(privs: Privilege[]): Privilege[] {
  return privs.includes('ADMIN') ? [...ALL_PRIVILEGES] : sortPrivileges(privs);
}

export function sortPrivileges(privs: Iterable<Privilege>): Privilege[] {
  const set = new Set(privs);
  return ALL_PRIVILEGES.filter((p) => set.has(p));
}

export function scopeKey(s: Scope): string {
  return `${s.databaseId}|${s.schema ?? '*'}|${s.table ?? '*'}`;
}

export function scopeLabel(s: Scope, dbs?: DatabaseAsset[]): string {
  const db = dbs?.find((d) => d.id === s.databaseId);
  const dbName = db?.name ?? s.databaseId;
  if (!s.schema) return `${dbName} (entire database)`;
  if (!s.table) return `${dbName} › ${s.schema}.*`;
  return `${dbName} › ${s.schema}.${s.table}`;
}

export function objectLabel(s: Scope): string {
  if (!s.schema) return 'ALL OBJECTS';
  if (!s.table) return `${s.schema}.*`;
  return `${s.schema}.${s.table}`;
}

/** Does a grant on `grant` scope apply to the `target` scope? */
export function covers(grant: Scope, target: Scope): boolean {
  if (grant.databaseId !== target.databaseId) return false;
  if (!grant.schema) return true;
  if (grant.schema !== target.schema) return false;
  if (!grant.table) return true;
  return grant.table === target.table;
}

export function overlaps(a: Scope, b: Scope): boolean {
  return covers(a, b) || covers(b, a);
}

function indexAssignments(graph: AccessGraph, now: Date) {
  const map = new Map<string, PermissionAssignment[]>();
  for (const a of graph.assignments) {
    if (!isAssignmentActive(a, now)) continue;
    const k = `${a.principalType}:${a.principalId}`;
    const list = map.get(k);
    if (list) list.push(a);
    else map.set(k, [a]);
  }
  return map;
}

/**
 * Resolve every permission a person holds, with the full inheritance path
 * that explains where each permission comes from.
 */
export function computeEffective(subject: Subject, graph: AccessGraph, now: Date): EffectiveEntry[] {
  const byPrincipal = indexAssignments(graph, now);
  const roles = new Map(graph.roles.map((r) => [r.id, r]));
  const groups = new Map(graph.groups.map((g) => [g.id, g]));
  const out: EffectiveEntry[] = [];
  const root: PathNode = { type: 'employee', id: subject.id, label: subject.name };

  const push = (a: PermissionAssignment, path: PathNode[], origin: EffectiveEntry['origin'], viaId?: string) => {
    out.push({
      key: `${a.id}@${path.map((p) => p.id).join('>')}`,
      assignment: a,
      databaseId: a.databaseId,
      schema: a.schema,
      table: a.table,
      privileges: sortPrivileges(a.privileges),
      origin,
      path,
      viaId,
      viaLabel: origin === 'direct' ? 'Direct grant' : path.slice(1).map((p) => p.label).join(' → '),
    });
  };

  const expandRole = (roleId: string, path: PathNode[], visited: Set<string>, origin: EffectiveEntry['origin'], viaId: string) => {
    const role = roles.get(roleId);
    if (!role || visited.has(roleId)) return; // guard against cycles
    const p = [...path, { type: 'role' as const, id: role.id, label: role.name }];
    for (const a of byPrincipal.get(`role:${roleId}`) ?? []) push(a, p, origin, viaId);
    const next = new Set(visited).add(roleId);
    for (const parent of role.parentRoleIds) expandRole(parent, p, next, origin, viaId);
  };

  for (const a of byPrincipal.get(`employee:${subject.id}`) ?? []) push(a, [root], 'direct');
  for (const rid of subject.roleIds) expandRole(rid, [root], new Set(), 'role', rid);
  for (const gid of subject.groupIds) {
    const g = groups.get(gid);
    if (!g) continue;
    const gp = [root, { type: 'group' as const, id: g.id, label: g.name }];
    for (const a of byPrincipal.get(`group:${gid}`) ?? []) push(a, gp, 'group', gid);
    for (const rid of g.roleIds) expandRole(rid, gp, new Set(), 'group', gid);
  }
  return out;
}

export interface AggregatedAccess extends Scope {
  key: string;
  privileges: Privilege[];
  entries: EffectiveEntry[];
  hasDirect: boolean;
  hasInherited: boolean;
  earliestExpiry?: string;
}

/** Merge entries that target the same scope into a single effective row. */
export function aggregate(entries: EffectiveEntry[]): AggregatedAccess[] {
  const map = new Map<string, AggregatedAccess>();
  for (const e of entries) {
    const key = scopeKey(e);
    let row = map.get(key);
    if (!row) {
      row = { key, databaseId: e.databaseId, schema: e.schema, table: e.table, privileges: [], entries: [], hasDirect: false, hasInherited: false };
      map.set(key, row);
    }
    row.entries.push(e);
    row.privileges = sortPrivileges([...row.privileges, ...e.privileges]);
    if (e.origin === 'direct') row.hasDirect = true;
    else row.hasInherited = true;
    if (e.assignment.expiresAt && (!row.earliestExpiry || e.assignment.expiresAt < row.earliestExpiry)) row.earliestExpiry = e.assignment.expiresAt;
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Privileges effectively available on a target scope (ADMIN expanded). */
export function privilegesOn(entries: EffectiveEntry[], target: Scope): Privilege[] {
  const set = new Set<Privilege>();
  for (const e of entries) if (covers(e, target)) expandPrivileges(e.privileges).forEach((p) => set.add(p));
  return sortPrivileges(set);
}

export interface TableRef {
  key: string;
  databaseId: string;
  schema: string;
  table: string;
  privileges: Privilege[];
  sensitive: boolean;
}

/** Expand effective entries down to individual tables using the catalogue. */
export function expandToTables(entries: EffectiveEntry[], dbs: DatabaseAsset[]): Map<string, TableRef> {
  const out = new Map<string, TableRef>();
  for (const e of entries) {
    const db = dbs.find((d) => d.id === e.databaseId);
    if (!db) continue;
    for (const s of db.schemas) {
      if (e.schema && e.schema !== s.name) continue;
      for (const t of s.tables) {
        if (e.table && e.table !== t.name) continue;
        const key = `${db.id}|${s.name}|${t.name}`;
        const prev = out.get(key);
        const privs = sortPrivileges([...(prev?.privileges ?? []), ...expandPrivileges(e.privileges)]);
        out.set(key, {
          key,
          databaseId: db.id,
          schema: s.name,
          table: t.name,
          privileges: privs,
          sensitive: t.columns.some((c) => c.dataClass),
        });
      }
    }
  }
  return out;
}

export interface AccessDiff {
  newTables: TableRef[];
  elevated: { ref: TableRef; added: Privilege[] }[];
  removedTables: TableRef[];
  reduced: { ref: TableRef; removed: Privilege[] }[];
  sensitiveGained: TableRef[];
  sensitiveLost: TableRef[];
  beforeTables: number;
  afterTables: number;
  unchanged: number;
}

export function diffAccess(before: EffectiveEntry[], after: EffectiveEntry[], dbs: DatabaseAsset[]): AccessDiff {
  const b = expandToTables(before, dbs);
  const a = expandToTables(after, dbs);
  const diff: AccessDiff = { newTables: [], elevated: [], removedTables: [], reduced: [], sensitiveGained: [], sensitiveLost: [], beforeTables: b.size, afterTables: a.size, unchanged: 0 };
  for (const [k, ref] of a) {
    const prev = b.get(k);
    if (!prev) {
      diff.newTables.push(ref);
      if (ref.sensitive) diff.sensitiveGained.push(ref);
      continue;
    }
    const added = ref.privileges.filter((p) => !prev.privileges.includes(p));
    const removed = prev.privileges.filter((p) => !ref.privileges.includes(p));
    if (added.length) diff.elevated.push({ ref, added });
    if (removed.length) diff.reduced.push({ ref, removed });
    if (!added.length && !removed.length) diff.unchanged++;
  }
  for (const [k, ref] of b) {
    if (!a.has(k)) {
      diff.removedTables.push(ref);
      if (ref.sensitive) diff.sensitiveLost.push(ref);
    }
  }
  return diff;
}

export function isDiffEmpty(d: AccessDiff): boolean {
  return !d.newTables.length && !d.elevated.length && !d.removedTables.length && !d.reduced.length;
}

export interface AccessHolder {
  employee: Employee;
  entries: EffectiveEntry[];
  privileges: Privilege[];
}

/** Everyone whose effective access overlaps the target scope. */
export function whoCanAccess(state: AppState, target: Scope, now: Date, includeInactive = true): AccessHolder[] {
  const out: AccessHolder[] = [];
  for (const emp of state.employees) {
    if (!includeInactive && emp.status !== 'active') continue;
    const entries = computeEffective(emp, state, now).filter((e) => overlaps(e, target));
    if (!entries.length) continue;
    const privs = sortPrivileges(entries.flatMap((e) => expandPrivileges(e.privileges)));
    out.push({ employee: emp, entries, privileges: privs });
  }
  return out;
}

/** People who hold a role, directly or through a group or a child role. */
export function roleHolders(state: AppState, roleId: string): Employee[] {
  const inherits = (rid: string, seen = new Set<string>()): boolean => {
    if (rid === roleId) return true;
    if (seen.has(rid)) return false;
    seen.add(rid);
    const r = state.roles.find((x) => x.id === rid);
    return !!r && r.parentRoleIds.some((p) => inherits(p, seen));
  };
  return state.employees.filter(
    (e) => e.roleIds.some((r) => inherits(r)) || e.groupIds.some((gid) => state.groups.find((g) => g.id === gid)?.roleIds.some((r) => inherits(r))),
  );
}

export function groupMembers(state: AppState, groupId: string): Employee[] {
  return state.employees.filter((e) => e.groupIds.includes(groupId));
}

/** Simulate a subject with modified memberships (for impact previews). */
export function withMemberships(subject: Subject, change: { addGroups?: string[]; removeGroups?: string[]; addRoles?: string[]; removeRoles?: string[] }): Subject {
  return {
    ...subject,
    groupIds: [...new Set([...subject.groupIds.filter((g) => !change.removeGroups?.includes(g)), ...(change.addGroups ?? [])])],
    roleIds: [...new Set([...subject.roleIds.filter((r) => !change.removeRoles?.includes(r)), ...(change.addRoles ?? [])])],
  };
}

export function graphWithAssignments(graph: AccessGraph, add: PermissionAssignment[] = [], removeIds: string[] = []): AccessGraph {
  return { ...graph, assignments: [...graph.assignments.filter((a) => !removeIds.includes(a.id)), ...add] };
}

/** Resolve a principal id (employee/group/role) to a display name. */
export function principalName(state: AppState, a: Pick<PermissionAssignment, 'principalType' | 'principalId'>): string {
  if (a.principalType === 'employee') return state.employees.find((e) => e.id === a.principalId)?.name ?? a.principalId;
  if (a.principalType === 'group') return state.groups.find((g) => g.id === a.principalId)?.name ?? a.principalId;
  return state.roles.find((r) => r.id === a.principalId)?.name ?? a.principalId;
}

/** Employees affected by an assignment (whoever inherits it). */
export function assignmentBeneficiaries(state: AppState, a: PermissionAssignment): Employee[] {
  if (a.principalType === 'employee') return state.employees.filter((e) => e.id === a.principalId);
  if (a.principalType === 'group') return groupMembers(state, a.principalId);
  return roleHolders(state, a.principalId);
}
