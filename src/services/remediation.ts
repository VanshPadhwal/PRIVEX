// Remediation playbooks for each risk type. Options are data; the store executes them.

import type { AppState, RiskFinding } from '../types';
import { computeEffective, covers, expandPrivileges, scopeLabel } from './permissions';
import { SOD_RULES } from './risk';

export type RemediationKind =
  | 'revoke_assignments'
  | 'leaver_cleanup'
  | 'suspend_account'
  | 'acknowledge_activity'
  | 'convert_service_account'
  | 'remove_membership'
  | 'narrow_scope';

export interface RemediationOption {
  id: string;
  kind: RemediationKind;
  label: string;
  description: string;
  destructive: boolean;
  payload: { assignmentIds?: string[]; employeeId?: string; groupId?: string; roleId?: string; scope?: { schema: string; table: string } };
}

export function remediationOptions(state: AppState, f: RiskFinding, now: Date): RemediationOption[] {
  const emp = f.employeeId ? state.employees.find((e) => e.id === f.employeeId) : undefined;
  const directOrTemp = f.assignmentIds.filter((id) => {
    const a = state.assignments.find((x) => x.id === id);
    return a && a.status === 'active' && a.principalType === 'employee';
  });
  switch (f.type) {
    case 'former_employee':
      return [{ id: 'leaver', kind: 'leaver_cleanup', label: 'Run Leaver de-provisioning', description: `Remove ${emp?.name} from every group and role and revoke all direct grants.`, destructive: true, payload: { employeeId: f.employeeId } }];
    case 'dormant_account':
      return [
        { id: 'suspend', kind: 'suspend_account', label: 'Suspend account', description: 'Block sign-in until the manager re-confirms the need. Memberships are retained for fast reinstatement.', destructive: true, payload: { employeeId: f.employeeId } },
        { id: 'leaver', kind: 'leaver_cleanup', label: 'Remove all access', description: 'Remove all memberships and revoke direct grants (account stays active).', destructive: true, payload: { employeeId: f.employeeId } },
      ];
    case 'shared_credentials':
      return [{ id: 'convert', kind: 'convert_service_account', label: 'Rotate & convert to owned service account', description: 'Rotate the password, bind the account to an accountable owner, and restrict interactive sign-in.', destructive: false, payload: { employeeId: f.employeeId } }];
    case 'unusual_access':
      return [
        { id: 'ack', kind: 'acknowledge_activity', label: 'Mark activity as verified', description: 'Manager confirmed the activity is legitimate pipeline work. Baseline will be updated.', destructive: false, payload: { employeeId: f.employeeId } },
        { id: 'suspend', kind: 'suspend_account', label: 'Suspend account & reset sessions', description: 'Treat as a potential credential compromise.', destructive: true, payload: { employeeId: f.employeeId } },
      ];
    case 'excessive_privilege':
    case 'unused_permission':
    case 'long_running_temporary': {
      const opts: RemediationOption[] = [];
      if (directOrTemp.length) {
        opts.push({
          id: 'revoke',
          kind: 'revoke_assignments',
          label: directOrTemp.length > 1 ? `Revoke ${directOrTemp.length} grants` : 'Revoke grant',
          description: directOrTemp.map((id) => {
            const a = state.assignments.find((x) => x.id === id)!;
            return `${a.privileges.join(', ')} on ${scopeLabel(a, state.databases)}`;
          }).join('; '),
          destructive: true,
          payload: { assignmentIds: directOrTemp },
        });
      }
      // Inherited excessive privilege: offer removing the membership that provides it.
      if (emp && f.type === 'excessive_privilege') {
        const eff = computeEffective(emp, state, now).filter((e) => f.assignmentIds.includes(e.assignment.id) && e.origin !== 'direct');
        for (const viaId of new Set(eff.map((e) => e.viaId).filter(Boolean) as string[])) {
          const g = state.groups.find((x) => x.id === viaId);
          const r = state.roles.find((x) => x.id === viaId);
          opts.push({ id: `rm-${viaId}`, kind: 'remove_membership', label: `Remove from ${g?.name ?? r?.name}`, description: 'Removes the inherited path providing the privilege.', destructive: true, payload: { employeeId: emp.id, groupId: g?.id, roleId: r?.id } });
        }
      }
      return opts;
    }
    case 'conflicting_permissions': {
      if (!emp) return [];
      const rule = SOD_RULES.find((r) => f.key.endsWith(r.id));
      if (!rule) return [];
      const eff = computeEffective(emp, state, now);
      const opts: RemediationOption[] = [];
      for (const side of [rule.b, rule.a]) {
        const sources = eff.filter((e) => covers(e, side) && expandPrivileges(e.privileges).includes(side.privilege));
        for (const s of sources) {
          if (s.origin === 'direct') {
            opts.push({ id: `rv-${s.assignment.id}`, kind: 'revoke_assignments', label: `Revoke direct grant (${side.label})`, description: `Revoke ${s.assignment.privileges.join(', ')} on ${scopeLabel(s.assignment, state.databases)}.`, destructive: true, payload: { assignmentIds: [s.assignment.id] } });
          } else if (s.viaId) {
            const g = state.groups.find((x) => x.id === s.viaId);
            const r = state.roles.find((x) => x.id === s.viaId);
            const id = `rm-${s.viaId}`;
            if (!opts.some((o) => o.id === id)) opts.push({ id, kind: 'remove_membership', label: `Remove from ${g?.name ?? r?.name}`, description: `Removes the ability to ${side.label} (via ${s.viaLabel}).`, destructive: true, payload: { employeeId: emp.id, groupId: g?.id, roleId: r?.id } });
          }
        }
      }
      return opts;
    }
    case 'sensitive_exposure': {
      const a = state.assignments.find((x) => x.id === f.assignmentIds[0]);
      if (!a) return [];
      const db = state.databases.find((d) => d.id === a.databaseId);
      const pref = db?.schemas.find((s) => s.name === 'public')?.tables.find((t) => t.name === 'transactions');
      const target = pref ? { schema: 'public', table: 'transactions' } : { schema: db?.schemas[0]?.name ?? '', table: db?.schemas[0]?.tables[0]?.name ?? '' };
      return [
        { id: 'narrow', kind: 'narrow_scope', label: `Narrow to ${target.schema}.${target.table}`, description: 'Replace the database-wide grant with read access to the one table the workload uses.', destructive: false, payload: { assignmentIds: [a.id], scope: target } },
        { id: 'revoke', kind: 'revoke_assignments', label: 'Revoke group grant', description: 'Remove the database-wide grant entirely.', destructive: true, payload: { assignmentIds: [a.id] } },
      ];
    }
    default:
      // Server-only rules: their remediation options come from the API (GET /api/risks/{id}/options).
      return [];
  }
}
