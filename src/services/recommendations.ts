// PRIVEX least-privilege recommendations (deterministic, simulated intelligence).

import { differenceInDays } from 'date-fns';
import type { AppState, Privilege, Scope } from '../types';
import { computeEffective, covers, expandPrivileges, isAssignmentActive, scopeLabel, sortPrivileges } from './permissions';

export type RecommendationKind = 'downgrade_to_read' | 'remove_redundant' | 'narrow_scope' | 'convert_to_jit' | 'remove_unused';

export interface Recommendation {
  id: string;
  kind: RecommendationKind;
  employeeId?: string;
  assignmentId: string;
  title: string;
  current: { privileges: Privilege[]; scope: Scope };
  recommended: { privileges: Privilege[]; scope: Scope } | null; // null = remove
  reason: string;
  benefit: string;
  confidence: 'High' | 'Medium';
}

export function generateRecommendations(state: AppState, now: Date): Recommendation[] {
  const recs: Recommendation[] = [];
  const active = state.assignments.filter((a) => isAssignmentActive(a, now));

  for (const a of active) {
    const db = state.databases.find((d) => d.id === a.databaseId);
    if (!db) continue;
    const lastUsed = a.lastUsedAt ? new Date(a.lastUsedAt) : null;
    const idleDays = lastUsed ? differenceInDays(now, lastUsed) : differenceInDays(now, new Date(a.grantedAt));
    const scope: Scope = { databaseId: a.databaseId, schema: a.schema, table: a.table };

    if (a.principalType === 'employee') {
      const emp = state.employees.find((e) => e.id === a.principalId);
      if (!emp || emp.status === 'terminated') continue;

      // Redundant direct grant: already provided by inherited access.
      const inherited = computeEffective({ ...emp }, { ...state, assignments: state.assignments.filter((x) => x.id !== a.id) }, now).filter((e) => e.origin !== 'direct');
      const inheritedPrivs = new Set(inherited.filter((e) => covers(e, scope)).flatMap((e) => expandPrivileges(e.privileges)));
      if (expandPrivileges(a.privileges).every((p) => inheritedPrivs.has(p))) {
        recs.push({
          id: `REC-redundant-${a.id}`,
          kind: 'remove_redundant',
          employeeId: emp.id,
          assignmentId: a.id,
          title: `Remove redundant direct grant for ${emp.name}`,
          current: { privileges: a.privileges, scope },
          recommended: null,
          reason: `Every privilege in this direct grant is already inherited through ${[...new Set(inherited.filter((e) => covers(e, scope)).map((e) => e.viaLabel))].join('; ')}.`,
          benefit: 'Removes a duplicate path that would survive if the role were later removed.',
          confidence: 'High',
        });
        continue;
      }

      // Unused write privileges → downgrade to SELECT.
      const writes = a.privileges.filter((p) => p !== 'SELECT');
      if (writes.length && idleDays >= 30 && !a.isTemporary) {
        recs.push({
          id: `REC-downgrade-${a.id}`,
          kind: 'downgrade_to_read',
          employeeId: emp.id,
          assignmentId: a.id,
          title: `Downgrade ${emp.name} to read-only on ${scopeLabel(scope, state.databases)}`,
          current: { privileges: a.privileges, scope },
          recommended: { privileges: ['SELECT'], scope },
          reason: `${writes.join(', ')} has not been exercised for ${idleDays} days (${a.usageCount30d ?? 0} uses in the last 30 days). ${emp.name} is in ${state.departments.find((d) => d.id === emp.departmentId)?.name}, which does not own ${db.name}.`,
          benefit: `Eliminates the ability to ${writes.includes('DELETE') ? 'delete or ' : ''}modify ${db.environment.toLowerCase()} data while preserving read access.`,
          confidence: idleDays >= 60 ? 'High' : 'Medium',
        });
        continue;
      }

      // Production DDL held permanently → convert to JIT.
      if (db.environment === 'Production' && a.privileges.some((p) => ['CREATE', 'ALTER', 'DROP', 'ADMIN'].includes(p)) && !a.isTemporary) {
        recs.push({
          id: `REC-jit-${a.id}`,
          kind: 'convert_to_jit',
          employeeId: emp.id,
          assignmentId: a.id,
          title: `Replace standing DDL with just-in-time access for ${emp.name}`,
          current: { privileges: a.privileges, scope },
          recommended: { privileges: a.privileges.filter((p) => !['CREATE', 'ALTER', 'DROP', 'ADMIN'].includes(p)), scope },
          reason: `Standing ${a.privileges.join(', ')} on a ${db.criticality.toLowerCase()}-criticality production database. Schema changes happened ${a.usageCount30d ?? 0} times in 30 days — infrequent enough for time-bound access.`,
          benefit: 'Removes permanent schema-change rights; changes are made through approved, time-boxed grants that are fully audited.',
          confidence: 'High',
        });
      }
    }

    // Group/role database-wide grants on Restricted databases → narrow scope.
    if (a.principalType !== 'employee' && !a.schema && db.sensitivity === 'Restricted' && !a.privileges.includes('ADMIN')) {
      const narrowed = db.schemas.find((s) => s.name === 'public')?.tables.find((t) => t.name === 'transactions');
      const target: Scope = narrowed ? { databaseId: db.id, schema: 'public', table: 'transactions' } : { databaseId: db.id, schema: db.schemas[0]?.name };
      const principal = a.principalType === 'group' ? state.groups.find((g) => g.id === a.principalId)?.name : state.roles.find((r) => r.id === a.principalId)?.name;
      recs.push({
        id: `REC-narrow-${a.id}`,
        kind: 'narrow_scope',
        assignmentId: a.id,
        title: `Narrow ${principal}'s database-wide access on ${db.name}`,
        current: { privileges: a.privileges, scope },
        recommended: { privileges: sortPrivileges(a.privileges.filter((p) => p === 'SELECT')), scope: target },
        reason: `Query history shows this group only reads ${scopeLabel(target, state.databases)}, but the grant covers all ${db.schemas.reduce((n, s) => n + s.tables.length, 0)} tables including customer PII and the audit log.`,
        benefit: `Removes exposure to ${db.schemas.reduce((n, s) => n + s.tables.length, 0) - 1} restricted tables while keeping the analytics workload working.`,
        confidence: 'Medium',
      });
    }
  }
  return recs.filter((r) => !state.dismissedRecommendations.includes(r.id));
}
