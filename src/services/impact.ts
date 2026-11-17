// Access impact previews for requests and grants (used by Requests, Approvals, Emergency).

import type { AppState, PermissionAssignment, Privilege, Scope } from '../types';
import { computeEffective, diffAccess, expandPrivileges, graphWithAssignments, privilegesOn, type AccessDiff, type EffectiveEntry } from './permissions';

export interface GrantPreview {
  before: EffectiveEntry[];
  after: EffectiveEntry[];
  diff: AccessDiff;
  existing: Privilege[];
  missing: Privilege[];
  fullyCovered: boolean;
}

export function previewGrant(state: AppState, employeeId: string, scope: Scope, privileges: Privilege[], now: Date): GrantPreview | null {
  const emp = state.employees.find((e) => e.id === employeeId);
  if (!emp || !scope.databaseId || !privileges.length) return null;
  const before = computeEffective(emp, state, now);
  const hypothetical: PermissionAssignment = {
    id: '__preview__',
    principalType: 'employee',
    principalId: emp.id,
    ...scope,
    privileges,
    grantedBy: 'preview',
    grantedAt: now.toISOString(),
    isTemporary: false,
    status: 'active',
    source: 'request',
    extensions: [],
  };
  const after = computeEffective(emp, graphWithAssignments(state, [hypothetical]), now);
  const existing = privilegesOn(before, scope);
  const missing = expandPrivileges(privileges).filter((p) => !existing.includes(p));
  return { before, after, diff: diffAccess(before, after, state.databases), existing, missing, fullyCovered: missing.length === 0 };
}
