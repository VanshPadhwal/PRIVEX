// PRIVEX explainable risk detection.
// Each rule inspects application data and returns a detection with evidence.
// Findings are reconciled against stored findings so status survives re-scans.

import { differenceInDays } from 'date-fns';
import type { AppState, Employee, PermissionAssignment, RiskFinding, RiskType, Severity } from '../types';
import { PRIVILEGED_TITLES } from '../data/mock/organisation';
import { computeEffective, covers, expandPrivileges, groupMembers, isAssignmentActive, scopeLabel } from './permissions';
import { compact, listJoin } from '../utils/format';
import { fmtDate } from '../utils/time';

export const RISK_TYPE_LABEL: Record<RiskType, string> = {
  dormant_account: 'Dormant account',
  excessive_privilege: 'Excessive privileges',
  unused_permission: 'Unused permission',
  shared_credentials: 'Shared credentials',
  former_employee: 'Former employee with access',
  long_running_temporary: 'Long-running temporary access',
  conflicting_permissions: 'Conflicting permissions (SoD)',
  sensitive_exposure: 'Sensitive database exposure',
  unusual_access: 'Unusual access pattern',
  privilege_escalation: 'Privilege escalation via role nesting',
  expired_access: 'Expired access still active',
  emergency_review_overdue: 'Break-glass review overdue',
  revocation_failed: 'Expired access not removed from database',
};

export const DETECTION_THRESHOLDS = {
  dormantDays: 90,
  unusedDays: 60,
  longTemporaryDays: 30,
  offHoursSessions: 12,
  rowsRead: 2_000_000,
};

/** Segregation-of-duties rules (toxic combinations). */
export const SOD_RULES = [
  {
    id: 'SOD-PAY-01',
    name: 'Create and approve vendor payments',
    a: { databaseId: 'DB02', schema: 'PAYMENTS', table: 'PAYMENT_REQUESTS', privilege: 'INSERT' as const, label: 'create payment requests' },
    b: { databaseId: 'DB02', schema: 'PAYMENTS', table: 'PAYMENT_APPROVALS', privilege: 'UPDATE' as const, label: 'approve payment requests' },
  },
  {
    id: 'SOD-PAYROLL-01',
    name: 'Change salaries and change bank details',
    a: { databaseId: 'DB03', schema: 'dbo', table: 'salary_records', privilege: 'UPDATE' as const, label: 'change salary records' },
    b: { databaseId: 'DB03', schema: 'dbo', table: 'bank_details', privilege: 'UPDATE' as const, label: 'change salary bank accounts' },
  },
];

export type Detection = Omit<RiskFinding, 'id' | 'status' | 'detectedAt' | 'updatedAt' | 'notes'>;

function isPrivilegedTitle(e: Employee) {
  return PRIVILEGED_TITLES.some((t) => e.title.includes(t));
}

export function detectRisks(state: AppState, now: Date): Detection[] {
  const out: Detection[] = [];
  const db = (id: string) => state.databases.find((d) => d.id === id);
  const activeAssignments = state.assignments.filter((a) => isAssignmentActive(a, now));

  for (const emp of state.employees) {
    const eff = computeEffective(emp, state, now);
    const hasAccess = eff.length > 0;

    // 1. Former employees with access
    if (emp.status === 'terminated' && hasAccess) {
      const via = [...new Set(eff.map((e) => e.viaLabel.split(' → ')[0]!))];
      out.push({
        key: `former_employee:${emp.id}`,
        type: 'former_employee',
        severity: 'Critical',
        title: `${emp.name} left the company but still has database access`,
        employeeId: emp.id,
        assignmentIds: [...new Set(eff.map((e) => e.assignment.id))],
        resource: listJoin([...new Set(eff.map((e) => db(e.databaseId)?.name ?? e.databaseId))]),
        description: `Employee was deactivated on ${fmtDate(emp.terminationDate)} but ${eff.length} effective permission${eff.length === 1 ? '' : 's'} remain active.`,
        evidence: [
          `HR status: terminated (${fmtDate(emp.terminationDate)})`,
          `Still a member of: ${listJoin(via)}`,
          `${eff.length} effective permissions across ${new Set(eff.map((e) => e.databaseId)).size} databases`,
          `Last login: ${fmtDate(emp.activity.lastLoginAt)}`,
        ],
        explanation: 'Leaver de-provisioning removed the HR record but group memberships were not removed, so inherited access survived. Orphaned access is a common route for data theft and is a direct audit finding under ISO 27001 A.5.18 and SOC 2 CC6.2.',
        remediation: 'Run the Leaver workflow: remove all group and role memberships and revoke every direct grant.',
      });
    }

    if (emp.status !== 'active') continue;

    // 2. Dormant accounts
    const last = emp.activity.lastLoginAt ? new Date(emp.activity.lastLoginAt) : null;
    const idle = last ? differenceInDays(now, last) : Infinity;
    if (idle >= DETECTION_THRESHOLDS.dormantDays && hasAccess) {
      out.push({
        key: `dormant_account:${emp.id}`,
        type: 'dormant_account',
        severity: eff.some((e) => db(e.databaseId)?.sensitivity === 'Restricted') ? 'High' : 'Medium',
        title: `${emp.name} has not signed in for ${Number.isFinite(idle) ? idle : 'over 90'} days`,
        employeeId: emp.id,
        assignmentIds: [...new Set(eff.map((e) => e.assignment.id))],
        resource: listJoin([...new Set(eff.map((e) => db(e.databaseId)?.name ?? e.databaseId))]),
        description: `Active account with ${eff.length} effective permissions and no sign-in activity for ${idle} days.`,
        evidence: [`Last login: ${fmtDate(emp.activity.lastLoginAt)}`, `Logins in last 30 days: ${emp.activity.loginCount30d}`, `Threshold: ${DETECTION_THRESHOLDS.dormantDays} days of inactivity`],
        explanation: 'Dormant accounts keep standing access without any business use. If the credential is compromised the misuse is unlikely to be noticed by the owner.',
        remediation: 'Suspend the account until the manager confirms it is still required.',
      });
    }

    // 3. Shared credentials
    if (emp.accountType === 'shared') {
      out.push({
        key: `shared_credentials:${emp.id}`,
        type: 'shared_credentials',
        severity: 'High',
        title: `Shared login "${emp.name}" is used by multiple people`,
        employeeId: emp.id,
        assignmentIds: [...new Set(eff.map((e) => e.assignment.id))],
        resource: listJoin([...new Set(eff.map((e) => db(e.databaseId)?.name ?? e.databaseId))]) || '—',
        description: `A single credential with ${compact(emp.activity.loginCount30d)} logins in 30 days cannot be attributed to an individual.`,
        evidence: [`Account type: shared`, `${emp.activity.loginCount30d} logins in 30 days`, `${compact(emp.activity.rowsRead30d)} rows read in 30 days`, `Accountable owner: ${state.employees.find((x) => x.id === emp.ownerId)?.name ?? 'none'}`],
        explanation: 'Shared credentials break individual accountability: audit logs cannot tell which person ran a query, and the password cannot be revoked for one leaver without disrupting everyone.',
        remediation: 'Rotate the credential and convert it to an owned service account with individual named access for humans.',
      });
    }

    // 4. Unusual access patterns
    const a = emp.activity;
    if (!a.anomalyAcknowledged && (a.offHoursSessions30d >= DETECTION_THRESHOLDS.offHoursSessions || a.rowsRead30d >= DETECTION_THRESHOLDS.rowsRead) && emp.accountType === 'human') {
      out.push({
        key: `unusual_access:${emp.id}`,
        type: 'unusual_access',
        severity: 'High',
        title: `Unusual data access volume and timing for ${emp.name}`,
        employeeId: emp.id,
        assignmentIds: [],
        resource: listJoin([...new Set(eff.map((e) => db(e.databaseId)?.name ?? e.databaseId))]),
        description: `${a.offHoursSessions30d} off-hours sessions and ${compact(a.rowsRead30d)} rows read in 30 days, well above the peer baseline.`,
        evidence: [
          `Off-hours sessions (22:00–06:00): ${a.offHoursSessions30d} (threshold ${DETECTION_THRESHOLDS.offHoursSessions})`,
          `Rows read: ${compact(a.rowsRead30d)} (threshold ${compact(DETECTION_THRESHOLDS.rowsRead)})`,
          `Failed logins: ${a.failedLogins30d}`,
          `Peer median rows read (department): ${compact(median(state.employees.filter((e) => e.departmentId === emp.departmentId && e.accountType === 'human').map((e) => e.activity.rowsRead30d)))}`,
        ],
        explanation: 'Large off-hours reads can indicate bulk data exfiltration or a compromised credential. It may also be legitimate pipeline work, which is why this finding requires investigation rather than automatic revocation.',
        remediation: 'Confirm the activity with the employee’s manager; if legitimate, acknowledge; otherwise suspend the account.',
      });
    }

    // 5. Excessive privileges (admin / DDL on production for non-DBA)
    if (!isPrivilegedTitle(emp)) {
      const priv = eff.filter((e) => db(e.databaseId)?.environment === 'Production' && e.privileges.some((p) => ['ADMIN', 'ALTER', 'DROP', 'CREATE'].includes(p)));
      if (priv.length) {
        const sev: Severity = priv.some((e) => e.privileges.includes('ADMIN')) ? 'Critical' : 'High';
        out.push({
          key: `excessive_privilege:${emp.id}`,
          type: 'excessive_privilege',
          severity: sev,
          title: `${emp.name} (${emp.title}) holds schema-change privileges in production`,
          employeeId: emp.id,
          assignmentIds: [...new Set(priv.map((e) => e.assignment.id))],
          resource: listJoin([...new Set(priv.map((e) => scopeLabel(e, state.databases)))]),
          description: `Production DDL / administrative privileges outside the DBA function.`,
          evidence: priv.map((e) => `${e.privileges.join(', ')} on ${scopeLabel(e, state.databases)} via ${e.viaLabel}`),
          explanation: 'Only database administrators should be able to change production schema. Developers and DevOps engineers should ship schema changes through reviewed migrations run by the deployment pipeline.',
          remediation: 'Revoke the production DDL grant; request time-bound access via Temporary Access when a change window requires it.',
        });
      }
    }

    // 6. Conflicting permissions (segregation of duties).
    // DBAs are exempt: their ADMIN rights are governed by the Privileged Account
    // Report and break-glass controls rather than business SoD rules.
    for (const rule of isPrivilegedTitle(emp) ? [] : SOD_RULES) {
      const holdsA = eff.filter((e) => covers(e, rule.a) && expandPrivileges(e.privileges).includes(rule.a.privilege));
      const holdsB = eff.filter((e) => covers(e, rule.b) && expandPrivileges(e.privileges).includes(rule.b.privilege));
      if (holdsA.length && holdsB.length) {
        out.push({
          key: `conflicting_permissions:${emp.id}:${rule.id}`,
          type: 'conflicting_permissions',
          severity: 'High',
          title: `${emp.name} can both ${rule.a.label} and ${rule.b.label}`,
          employeeId: emp.id,
          databaseId: rule.a.databaseId,
          assignmentIds: [...new Set([...holdsA, ...holdsB].map((e) => e.assignment.id))],
          resource: db(rule.a.databaseId)?.name ?? rule.a.databaseId,
          description: `Violates segregation-of-duties rule ${rule.id}: “${rule.name}”.`,
          evidence: [...holdsA.map((e) => `Can ${rule.a.label} via ${e.viaLabel}`), ...holdsB.map((e) => `Can ${rule.b.label} via ${e.viaLabel}`)],
          explanation: 'When one person can both initiate and approve a financial transaction, a fraudulent payment can be completed without any second pair of eyes.',
          remediation: `Remove one side of the conflict — typically the membership that grants “${rule.b.label}”.`,
        });
      }
    }
  }

  // 7. Unused direct permissions
  for (const a of activeAssignments) {
    if (a.principalType !== 'employee' || a.isTemporary) continue;
    const lastUsed = a.lastUsedAt ? new Date(a.lastUsedAt) : null;
    const days = lastUsed ? differenceInDays(now, lastUsed) : differenceInDays(now, new Date(a.grantedAt));
    if (days >= DETECTION_THRESHOLDS.unusedDays) {
      const emp = state.employees.find((e) => e.id === a.principalId);
      if (!emp || emp.status === 'terminated') continue;
      out.push({
        key: `unused_permission:${a.id}`,
        type: 'unused_permission',
        severity: a.privileges.some((p) => ['DELETE', 'ADMIN', 'DROP'].includes(p)) ? 'High' : 'Medium',
        title: `${a.privileges.join(', ')} on ${scopeLabel(a, state.databases)} unused for ${days} days`,
        employeeId: emp.id,
        databaseId: a.databaseId,
        assignmentIds: [a.id],
        resource: scopeLabel(a, state.databases),
        description: `Direct grant to ${emp.name} has not been exercised for ${days} days.`,
        evidence: [`Granted ${fmtDate(a.grantedAt)} (${a.source})`, `Last used: ${a.lastUsedAt ? fmtDate(a.lastUsedAt) : 'never'}`, `Uses in last 30 days: ${a.usageCount30d ?? 0}`, a.note ? `Grant note: ${a.note}` : 'No grant note recorded'],
        explanation: 'Permissions that are never used provide no business value but still expand the attack surface. Least privilege requires removing them.',
        remediation: 'Revoke the unused grant. If it is needed again, request it as temporary access.',
      });
    }
  }

  // 8. Long-running temporary access
  for (const a of activeAssignments) {
    if (!a.isTemporary || !a.expiresAt) continue;
    const total = differenceInDays(new Date(a.expiresAt), new Date(a.grantedAt));
    const approvedExt = a.extensions.filter((x) => x.status === 'Approved').length;
    if (total > DETECTION_THRESHOLDS.longTemporaryDays || approvedExt >= 2) {
      const emp = state.employees.find((e) => e.id === a.principalId);
      out.push({
        key: `long_running_temporary:${a.id}`,
        type: 'long_running_temporary',
        severity: state.databases.find((d) => d.id === a.databaseId)?.sensitivity === 'Restricted' ? 'High' : 'Medium',
        title: `Temporary access for ${emp?.name ?? a.principalId} has run for ${total} days`,
        employeeId: emp?.id,
        databaseId: a.databaseId,
        assignmentIds: [a.id],
        resource: scopeLabel(a, state.databases),
        description: `"Temporary" grant spanning ${total} days with ${approvedExt} approved extension${approvedExt === 1 ? '' : 's'}.`,
        evidence: [`Granted: ${fmtDate(a.grantedAt)}`, `Expires: ${fmtDate(a.expiresAt)}`, `Approved extensions: ${approvedExt}`, `Policy maximum: ${DETECTION_THRESHOLDS.longTemporaryDays} days`],
        explanation: 'Repeatedly extended temporary access has become standing access without going through the permanent-access approval and review controls.',
        remediation: 'Revoke the temporary grant, or ask the data owner to approve a permanent, reviewed grant instead.',
      });
    }
  }

  // 9. Sensitive database exposure: database-wide grants to groups on Restricted data
  for (const a of activeAssignments) {
    const d = db(a.databaseId);
    if (!d || d.sensitivity !== 'Restricted' || a.schema || a.principalType !== 'group') continue;
    const g = state.groups.find((x) => x.id === a.principalId);
    const members = g ? groupMembers(state, g.id) : [];
    const outsiders = members.filter((m) => m.departmentId !== d.departmentId);
    out.push({
      key: `sensitive_exposure:${a.id}`,
      type: 'sensitive_exposure',
      severity: 'Critical',
      title: `${d.name} (Restricted) is fully readable by the ${g?.name ?? a.principalId} group`,
      databaseId: d.id,
      groupId: g?.id,
      assignmentIds: [a.id],
      resource: scopeLabel(a, state.databases),
      description: `Database-wide ${a.privileges.join(', ')} granted to a group of ${members.length}, ${outsiders.length} of whom sit outside the owning department.`,
      evidence: [
        `Grant scope: entire database (${d.schemas.reduce((n, s) => n + s.tables.length, 0)} tables, including ${d.schemas.flatMap((s) => s.tables).filter((t) => t.columns.some((c) => c.dataClass)).length} with classified columns)`,
        `Data sensitivity: ${d.sensitivity}`,
        `Group members: ${listJoin(members.map((m) => `${m.name}${m.status !== 'active' ? ` (${m.status})` : ''}`))}`,
        `Owner department: ${state.departments.find((x) => x.id === d.departmentId)?.name}`,
      ],
      explanation: 'Broad, database-wide grants on restricted systems expose PII and financial data to everyone in the group, including future joiners, instead of only the tables they need.',
      remediation: 'Narrow the grant to the specific tables required (e.g. public.transactions) or replace it with a curated warehouse view.',
    });
  }

  return out;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export interface ReconcileResult {
  created: RiskFinding[];
  autoResolved: RiskFinding[];
  reopened: RiskFinding[];
}

/**
 * Merge detections into stored findings (mutates `state`).
 * New detections open a finding; findings whose condition disappeared are
 * marked Remediated automatically; remediated findings that reappear reopen.
 */
export function reconcileFindings(state: AppState, now: Date, actorId: string): ReconcileResult {
  const detections = detectRisks(state, now);
  const byKey = new Map(detections.map((d) => [d.key, d]));
  const res: ReconcileResult = { created: [], autoResolved: [], reopened: [] };
  const iso = now.toISOString();

  for (const f of state.findings) {
    const det = byKey.get(f.key);
    if (det) {
      Object.assign(f, { title: det.title, evidence: det.evidence, description: det.description, assignmentIds: det.assignmentIds, resource: det.resource, severity: det.severity });
      if (f.status === 'Remediated') {
        f.status = 'Open';
        f.updatedAt = iso;
        f.resolvedAt = undefined;
        f.notes.push({ at: iso, by: 'system', text: 'Condition re-detected by PRIVEX scan; finding reopened.' });
        res.reopened.push(f);
      }
      byKey.delete(f.key);
    } else if (f.status === 'Open' || f.status === 'Investigating') {
      f.status = 'Remediated';
      f.updatedAt = iso;
      f.resolvedAt = iso;
      f.resolvedBy = actorId;
      f.resolution = f.resolution ?? 'Condition no longer detected after access change.';
      f.notes.push({ at: iso, by: 'system', text: 'Condition no longer present — automatically marked as remediated.' });
      res.autoResolved.push(f);
    }
  }
  for (const det of byKey.values()) {
    state.seq.risk += 1;
    const f: RiskFinding = { ...det, id: `RSK-${String(state.seq.risk).padStart(3, '0')}`, status: 'Open', detectedAt: iso, updatedAt: iso, notes: [] };
    state.findings.push(f);
    res.created.push(f);
  }
  return res;
}

export const SEVERITY_ORDER: Severity[] = ['Critical', 'High', 'Medium', 'Low'];

export function riskScore(findings: RiskFinding[]): number {
  const w: Record<Severity, number> = { Critical: 10, High: 6, Medium: 3, Low: 1 };
  const open = findings.filter((f) => f.status === 'Open' || f.status === 'Investigating');
  return Math.min(100, open.reduce((s, f) => s + w[f.severity], 0));
}

export function isOpenFinding(f: RiskFinding) {
  return f.status === 'Open' || f.status === 'Investigating';
}

export type { PermissionAssignment };
