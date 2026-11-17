import type { AccessRequest, AppState, AuditEvent, DailyActivity, EmergencyAccess, Employee, PermissionAssignment, ReviewCampaign, ReviewItem } from '../../types';
import { databases } from './databases';
import { departments, employeeSeeds, groups, roles } from './organisation';
import { addHoursIso, daysAgoIso } from '../../utils/time';
import { computeEffective } from '../../services/permissions';
import { reconcileFindings } from '../../services/risk';

export const STATE_VERSION = 3;

type A = Omit<PermissionAssignment, 'grantedAt' | 'lastUsedAt' | 'extensions' | 'status' | 'isTemporary' | 'expiresAt'> & {
  grantedDaysAgo: number;
  lastUsedDaysAgo?: number | null;
  expiresInHours?: number;
  status?: PermissionAssignment['status'];
  extensions?: PermissionAssignment['extensions'];
};

function buildAssignments(now: Date): PermissionAssignment[] {
  const seeds: A[] = [
    // Role-level grants (inherited by role holders)
    { id: 'A01', principalType: 'role', principalId: 'R02', databaseId: 'DB01', schema: 'public', privileges: ['SELECT', 'INSERT', 'UPDATE'], grantedBy: 'E004', grantedDaysAgo: 700, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 18_420 },
    { id: 'A02', principalType: 'role', principalId: 'R03', databaseId: 'DB01', schema: 'public', privileges: ['SELECT'], grantedBy: 'E004', grantedDaysAgo: 700, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 6_210 },
    { id: 'A03', principalType: 'role', principalId: 'R04', databaseId: 'DB01', privileges: ['ADMIN'], grantedBy: 'E001', grantedDaysAgo: 900, source: 'baseline', lastUsedDaysAgo: 1, usageCount30d: 140 },
    { id: 'A04', principalType: 'role', principalId: 'R04', databaseId: 'DB03', privileges: ['ADMIN'], grantedBy: 'E001', grantedDaysAgo: 900, source: 'baseline', lastUsedDaysAgo: 6, usageCount30d: 22 },
    { id: 'A05', principalType: 'role', principalId: 'R04', databaseId: 'DB04', privileges: ['ADMIN'], grantedBy: 'E001', grantedDaysAgo: 900, source: 'baseline', lastUsedDaysAgo: 3, usageCount30d: 31 },
    { id: 'A06', principalType: 'role', principalId: 'R04', databaseId: 'DB06', privileges: ['ADMIN'], grantedBy: 'E001', grantedDaysAgo: 600, source: 'baseline', lastUsedDaysAgo: 2, usageCount30d: 57 },
    { id: 'A07', principalType: 'role', principalId: 'R05', databaseId: 'DB02', schema: 'PAYMENTS', table: 'PAYMENT_REQUESTS', privileges: ['SELECT', 'INSERT'], grantedBy: 'E010', grantedDaysAgo: 800, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 2_140 },
    { id: 'A08', principalType: 'role', principalId: 'R05', databaseId: 'DB02', schema: 'VENDOR', table: 'VENDORS', privileges: ['SELECT'], grantedBy: 'E010', grantedDaysAgo: 800, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 910 },
    { id: 'A09', principalType: 'role', principalId: 'R06', databaseId: 'DB02', schema: 'PAYMENTS', table: 'PAYMENT_APPROVALS', privileges: ['SELECT', 'UPDATE'], grantedBy: 'E010', grantedDaysAgo: 800, source: 'baseline', lastUsedDaysAgo: 1, usageCount30d: 430 },
    { id: 'A10', principalType: 'role', principalId: 'R07', databaseId: 'DB02', schema: 'PAYMENTS', privileges: ['SELECT'], grantedBy: 'E010', grantedDaysAgo: 800, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 3_020 },
    { id: 'A11', principalType: 'role', principalId: 'R09', databaseId: 'DB08', schema: 'app', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER'], grantedBy: 'E002', grantedDaysAgo: 500, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 9_800 },
    { id: 'A12', principalType: 'role', principalId: 'R10', databaseId: 'DB06', schema: 'marts', privileges: ['SELECT'], grantedBy: 'E007', grantedDaysAgo: 600, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 22_100 },
    { id: 'A13', principalType: 'role', principalId: 'R11', databaseId: 'DB06', schema: 'staging', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE'], grantedBy: 'E007', grantedDaysAgo: 600, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 41_000 },
    { id: 'A14', principalType: 'role', principalId: 'R11', databaseId: 'DB06', schema: 'marts', privileges: ['INSERT', 'UPDATE', 'DELETE', 'CREATE'], grantedBy: 'E007', grantedDaysAgo: 600, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 3_300 },
    { id: 'A15', principalType: 'role', principalId: 'R11', databaseId: 'DB07', schema: 'events', privileges: ['SELECT'], grantedBy: 'E002', grantedDaysAgo: 450, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 12_000 },
    { id: 'A16', principalType: 'role', principalId: 'R12', databaseId: 'DB03', schema: 'dbo', table: 'salary_records', privileges: ['SELECT', 'INSERT', 'UPDATE'], grantedBy: 'E013', grantedDaysAgo: 870, source: 'baseline', lastUsedDaysAgo: 2, usageCount30d: 610 },
    { id: 'A17', principalType: 'role', principalId: 'R12', databaseId: 'DB03', schema: 'payroll', privileges: ['SELECT', 'INSERT', 'UPDATE'], grantedBy: 'E013', grantedDaysAgo: 870, source: 'baseline', lastUsedDaysAgo: 2, usageCount30d: 480 },
    { id: 'A18', principalType: 'role', principalId: 'R13', databaseId: 'DB03', schema: 'dbo', table: 'employees', privileges: ['SELECT'], grantedBy: 'E013', grantedDaysAgo: 870, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 1_350 },
    { id: 'A19', principalType: 'role', principalId: 'R14', databaseId: 'DB05', schema: 'crm', privileges: ['SELECT'], grantedBy: 'E016', grantedDaysAgo: 900, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 31_400 },
    { id: 'A20', principalType: 'role', principalId: 'R14', databaseId: 'DB05', schema: 'crm', table: 'tickets', privileges: ['INSERT', 'UPDATE'], grantedBy: 'E016', grantedDaysAgo: 900, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 12_800 },
    { id: 'A21', principalType: 'role', principalId: 'R15', databaseId: 'DB04', schema: 'ledger', privileges: ['SELECT', 'INSERT', 'UPDATE'], grantedBy: 'E010', grantedDaysAgo: 950, source: 'baseline', lastUsedDaysAgo: 0, usageCount30d: 5_600 },
    { id: 'A22', principalType: 'role', principalId: 'R01', databaseId: 'DB07', schema: 'events', privileges: ['SELECT'], grantedBy: 'E002', grantedDaysAgo: 450, source: 'baseline', lastUsedDaysAgo: 1, usageCount30d: 2_200 },
    // Group-level grants
    { id: 'A23', principalType: 'group', principalId: 'G04', databaseId: 'DB01', privileges: ['SELECT'], grantedBy: 'E004', grantedDaysAgo: 410, source: 'manual', lastUsedDaysAgo: 0, usageCount30d: 4_100, note: 'Granted during 2025 data-migration project; never narrowed.' },
    { id: 'A24', principalType: 'group', principalId: 'G03', databaseId: 'DB05', schema: 'crm', privileges: ['SELECT'], grantedBy: 'E016', grantedDaysAgo: 300, source: 'manual', lastUsedDaysAgo: 4, usageCount30d: 88, note: 'On-call engineers investigate CRM incidents.' },
    // Direct grants
    { id: 'A25', principalType: 'employee', principalId: 'E003', databaseId: 'DB01', schema: 'public', table: 'customers', privileges: ['DELETE'], grantedBy: 'E004', grantedDaysAgo: 140, source: 'migration', lastUsedDaysAgo: 75, usageCount30d: 0, note: 'GDPR erasure backlog clean-up (completed).' },
    { id: 'A26', principalType: 'employee', principalId: 'E005', databaseId: 'DB01', privileges: ['CREATE', 'ALTER'], grantedBy: 'E004', grantedDaysAgo: 210, source: 'manual', lastUsedDaysAgo: 9, usageCount30d: 3, note: 'Granted to unblock release 4.2 migrations.' },
    { id: 'A27', principalType: 'employee', principalId: 'E009', databaseId: 'DB02', schema: 'PAYMENTS', privileges: ['SELECT'], grantedBy: 'E010', grantedDaysAgo: 2, source: 'request', requestId: 'REQ-1005', lastUsedDaysAgo: 0, usageCount30d: 37, expiresInHours: 20 },
    { id: 'A28', principalType: 'employee', principalId: 'E008', databaseId: 'DB03', schema: 'dbo', table: 'salary_records', privileges: ['SELECT'], grantedBy: 'E013', grantedDaysAgo: 50, source: 'request', requestId: 'REQ-1006', lastUsedDaysAgo: 1, usageCount30d: 64, expiresInHours: 240 },
    { id: 'A29', principalType: 'employee', principalId: 'E020', databaseId: 'DB06', privileges: ['SELECT'], grantedBy: 'E007', grantedDaysAgo: 880, source: 'manual', lastUsedDaysAgo: 0, usageCount30d: 12_400, note: 'Used by Tableau scheduled extracts.' },
    { id: 'A30', principalType: 'employee', principalId: 'E012', databaseId: 'DB06', schema: 'marts', privileges: ['SELECT', 'UPDATE'], grantedBy: 'E007', grantedDaysAgo: 320, source: 'request', requestId: 'REQ-1007', lastUsedDaysAgo: 38, usageCount30d: 0, note: 'Granted while Neha worked in Data & Analytics.' },
    // Expired emergency grant
    { id: 'A31', principalType: 'employee', principalId: 'E004', databaseId: 'DB02', schema: 'PAYMENTS', privileges: ['SELECT', 'UPDATE'], grantedBy: 'E004', grantedDaysAgo: 3, source: 'emergency', emergencyId: 'EMG-001', lastUsedDaysAgo: 3, usageCount30d: 12, expiresInHours: -68, status: 'expired' },
  ];
  return seeds.map(({ grantedDaysAgo, lastUsedDaysAgo, expiresInHours, status, extensions, ...rest }) => {
    const grantedAt = daysAgoIso(now, grantedDaysAgo, 10);
    const a: PermissionAssignment = {
      ...rest,
      grantedAt,
      lastUsedAt: lastUsedDaysAgo === undefined || lastUsedDaysAgo === null ? null : daysAgoIso(now, lastUsedDaysAgo, 14),
      isTemporary: expiresInHours !== undefined,
      expiresAt: expiresInHours !== undefined ? addHoursIso(now, expiresInHours) : undefined,
      status: status ?? 'active',
      extensions: extensions ?? [],
    };
    return a;
  });
}

function buildRequests(now: Date): AccessRequest[] {
  const r = (x: Omit<AccessRequest, 'createdAt' | 'decidedAt'> & { createdDaysAgo: number; decidedDaysAgo?: number }): AccessRequest => {
    const { createdDaysAgo, decidedDaysAgo, ...rest } = x;
    return { ...rest, createdAt: daysAgoIso(now, createdDaysAgo, 11), decidedAt: decidedDaysAgo !== undefined ? daysAgoIso(now, decidedDaysAgo, 15) : undefined };
  };
  return [
    r({ id: 'REQ-1001', requesterId: 'E006', databaseId: 'DB01', schema: 'public', table: 'accounts', privileges: ['SELECT'], durationHours: 72, justification: 'Reproduce defect PRV-2291 (incorrect overdraft flag) against production account states. Read-only, will be used with masked exports only.', ticketRef: 'PRV-2291', status: 'Pending', createdDaysAgo: 0 }),
    r({ id: 'REQ-1002', requesterId: 'E012', databaseId: 'DB04', schema: 'reporting', privileges: ['SELECT'], durationHours: null, justification: 'Prepare monthly management accounts and variance analysis for the Finance Director.', ticketRef: 'FIN-884', status: 'Pending', createdDaysAgo: 1 }),
    r({ id: 'REQ-1003', requesterId: 'E017', databaseId: 'DB05', schema: 'crm', table: 'interactions', privileges: ['UPDATE'], durationHours: 168, justification: 'Correct mis-tagged channel values on interaction logs after the October telephony migration.', ticketRef: 'OPS-1172', status: 'Pending', createdDaysAgo: 1 }),
    r({ id: 'REQ-1004', requesterId: 'E008', databaseId: 'DB01', schema: 'public', table: 'transactions', privileges: ['SELECT'], durationHours: 48, justification: 'Reconcile warehouse transaction facts against the system of record for the Q3 audit.', ticketRef: 'DATA-610', status: 'Pending', createdDaysAgo: 0 }),
    r({ id: 'REQ-1005', requesterId: 'E009', databaseId: 'DB02', schema: 'PAYMENTS', privileges: ['SELECT'], durationHours: 66, justification: 'Build the settlement-latency pipeline; need to profile PAYMENTS tables for three days.', ticketRef: 'DATA-633', status: 'Approved', createdDaysAgo: 3, decidedDaysAgo: 2, decidedBy: 'E010', comment: 'Approved for the pipeline build only. Read-only.', assignmentId: 'A27' }),
    r({ id: 'REQ-1006', requesterId: 'E008', databaseId: 'DB03', schema: 'dbo', table: 'salary_records', privileges: ['SELECT'], durationHours: 720, justification: 'Compensation benchmarking study requested by the HR Director.', ticketRef: 'HR-212', status: 'Approved', createdDaysAgo: 51, decidedDaysAgo: 50, decidedBy: 'E013', comment: 'Approved for 30 days for the benchmarking study.', assignmentId: 'A28' }),
    r({ id: 'REQ-1007', requesterId: 'E012', databaseId: 'DB06', schema: 'marts', privileges: ['SELECT', 'UPDATE'], durationHours: null, justification: 'Maintain revenue mart corrections as part of the Data & Analytics team.', status: 'Approved', createdDaysAgo: 321, decidedDaysAgo: 320, decidedBy: 'E007', comment: 'Approved.', assignmentId: 'A30' }),
    r({ id: 'REQ-1008', requesterId: 'E018', databaseId: 'DB03', schema: 'dbo', table: 'bank_details', privileges: ['SELECT'], durationHours: 24, justification: 'Customer asked to confirm their salary account is linked correctly.', status: 'Rejected', createdDaysAgo: 12, decidedDaysAgo: 11, decidedBy: 'E013', comment: 'Rejected: support staff must never read employee bank details. Customer bank links live in core banking, not HR payroll.' }),
    r({ id: 'REQ-1009', requesterId: 'E005', databaseId: 'DB02', privileges: ['ADMIN'], durationHours: 24, justification: 'Patch Oracle listener configuration.', status: 'Expired', createdDaysAgo: 20, decidedDaysAgo: 13, comment: 'Expired after 7 days without an approver decision.' }),
    r({ id: 'REQ-1010', requesterId: 'E003', databaseId: 'DB06', schema: 'staging', privileges: ['CREATE'], durationHours: 48, justification: 'Create a scratch table for a backfill.', status: 'Cancelled', createdDaysAgo: 8, decidedDaysAgo: 7, comment: 'Cancelled by requester — backfill moved to the QA sandbox.' }),
  ];
}

function buildAudit(now: Date): AuditEvent[] {
  const ev = (n: number, daysAgo: number, hour: number, e: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent => ({ id: `EVT-${10000 + n}`, timestamp: daysAgoIso(now, daysAgo, hour), ...e });
  return [
    ev(1, 320, 15, { actorId: 'E007', action: 'REQUEST_APPROVED', employeeId: 'E012', resource: 'analytics-warehouse › marts.*', databaseId: 'DB06', previousState: 'Pending', newState: 'Approved', details: 'REQ-1007 approved: SELECT, UPDATE on marts.' }),
    ev(2, 200, 9, { actorId: 'E010', action: 'EMPLOYEE_TRANSFERRED', employeeId: 'E012', resource: 'Neha Joshi', previousState: 'Data & Analytics · Data Analyst', newState: 'Finance · Financial Analyst', details: 'Transfer recorded by HR. Direct grants were not reviewed at transfer time.' }),
    ev(3, 51, 11, { actorId: 'E008', action: 'REQUEST_SUBMITTED', employeeId: 'E008', resource: 'hr-payroll › dbo.salary_records', databaseId: 'DB03', previousState: '—', newState: 'Pending', details: 'REQ-1006: SELECT for 30 days.' }),
    ev(4, 50, 15, { actorId: 'E013', action: 'REQUEST_APPROVED', employeeId: 'E008', resource: 'hr-payroll › dbo.salary_records', databaseId: 'DB03', previousState: 'Pending', newState: 'Approved', details: 'REQ-1006 approved for 30 days.' }),
    ev(5, 50, 15, { actorId: 'system', action: 'ACCESS_GRANTED', employeeId: 'E008', resource: 'hr-payroll › dbo.salary_records', databaseId: 'DB03', previousState: 'No access', newState: 'SELECT (temporary)', details: 'Temporary grant A28 activated.' }),
    ev(6, 46, 18, { actorId: 'E013', action: 'EMPLOYEE_DEACTIVATED', employeeId: 'E019', resource: 'Suresh Iyengar', previousState: 'active', newState: 'terminated', details: 'HR record closed. Group memberships were not removed.' }),
    ev(7, 30, 10, { actorId: 'E013', action: 'ACCESS_EXTENDED', employeeId: 'E008', resource: 'hr-payroll › dbo.salary_records', databaseId: 'DB03', previousState: 'Expires in 0 days', newState: 'Extended +15 days', details: 'Extension approved: study scope enlarged.' }),
    ev(8, 15, 10, { actorId: 'E013', action: 'ACCESS_EXTENDED', employeeId: 'E008', resource: 'hr-payroll › dbo.salary_records', databaseId: 'DB03', previousState: 'Expires in 1 day', newState: 'Extended +15 days', details: 'Second extension approved.' }),
    ev(9, 12, 11, { actorId: 'E018', action: 'REQUEST_SUBMITTED', employeeId: 'E018', resource: 'hr-payroll › dbo.bank_details', databaseId: 'DB03', previousState: '—', newState: 'Pending', details: 'REQ-1008: SELECT for 24 hours.' }),
    ev(10, 11, 15, { actorId: 'E013', action: 'REQUEST_REJECTED', employeeId: 'E018', resource: 'hr-payroll › dbo.bank_details', databaseId: 'DB03', previousState: 'Pending', newState: 'Rejected', details: 'Support staff may not read employee bank details.' }),
    ev(11, 3, 2, { actorId: 'E004', action: 'EMERGENCY_ACTIVATED', employeeId: 'E004', resource: 'payments-gateway › PAYMENTS.*', databaseId: 'DB02', previousState: 'No access', newState: 'SELECT, UPDATE (break-glass, 4h)', details: 'INC-4471: settlement batch stuck in PROCESSING state.' }),
    ev(12, 3, 6, { actorId: 'system', action: 'EMERGENCY_EXPIRED', employeeId: 'E004', resource: 'payments-gateway › PAYMENTS.*', databaseId: 'DB02', previousState: 'Active', newState: 'Expired', details: 'Break-glass grant EMG-001 expired automatically. Post-incident review pending.' }),
    ev(13, 3, 9, { actorId: 'E009', action: 'REQUEST_SUBMITTED', employeeId: 'E009', resource: 'payments-gateway › PAYMENTS.*', databaseId: 'DB02', previousState: '—', newState: 'Pending', details: 'REQ-1005: SELECT for 66 hours.' }),
    ev(14, 2, 10, { actorId: 'E010', action: 'REQUEST_APPROVED', employeeId: 'E009', resource: 'payments-gateway › PAYMENTS.*', databaseId: 'DB02', previousState: 'Pending', newState: 'Approved', details: 'REQ-1005 approved, read-only.' }),
    ev(15, 2, 10, { actorId: 'system', action: 'ACCESS_GRANTED', employeeId: 'E009', resource: 'payments-gateway › PAYMENTS.*', databaseId: 'DB02', previousState: 'No access', newState: 'SELECT (temporary, 66h)', details: 'Temporary grant A27 activated.' }),
  ];
}

function buildEmergencies(now: Date): EmergencyAccess[] {
  const activatedAt = daysAgoIso(now, 3, 2);
  return [
    {
      id: 'EMG-001',
      requesterId: 'E004',
      databaseId: 'DB02',
      schema: 'PAYMENTS',
      privileges: ['SELECT', 'UPDATE'],
      reason: 'Settlement batch 9812 stuck in PROCESSING; clearing cut-off at 06:00. Needed to reset batch status.',
      incidentRef: 'INC-4471',
      durationHours: 4,
      activatedAt,
      expiresAt: addHoursIso(new Date(activatedAt), 4),
      status: 'Expired',
      assignmentId: 'A31',
      actions: [
        { at: activatedAt, text: 'Break-glass activated without prior approval.' },
        { at: addHoursIso(new Date(activatedAt), 0.4), text: 'UPDATE PAYMENTS.SETTLEMENTS SET STATUS = \'READY\' WHERE BATCH_ID = 9812 (1 row).' },
        { at: addHoursIso(new Date(activatedAt), 4), text: 'Grant expired automatically.' },
      ],
      review: { status: 'Pending' },
    },
  ];
}

function buildActivity(now: Date): DailyActivity[] {
  // Deterministic pseudo-random generator so the demo is reproducible.
  let seed = 20261117;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const base: Record<string, number> = { DB01: 420, DB02: 160, DB03: 60, DB04: 110, DB05: 380, DB06: 290, DB07: 210, DB08: 140 };
  const out: DailyActivity[] = [];
  for (let d = 29; d >= 0; d--) {
    const day = new Date(now.getTime() - d * 86_400_000);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const date = day.toISOString().slice(0, 10);
    for (const [id, b] of Object.entries(base)) {
      const sessions = Math.round(b * (weekend ? 0.35 : 1) * (0.8 + rnd() * 0.4));
      out.push({ date, databaseId: id, sessions, queries: Math.round(sessions * (12 + rnd() * 20)) });
    }
  }
  return out;
}

function buildEmployees(now: Date): Employee[] {
  return employeeSeeds.map(({ hiredDaysAgo, terminatedDaysAgo, lastLoginDaysAgo, loginCount30d, offHoursSessions30d, rowsRead30d, failedLogins30d, ...e }) => ({
    ...e,
    hireDate: daysAgoIso(now, hiredDaysAgo, 9),
    terminationDate: terminatedDaysAgo !== undefined ? daysAgoIso(now, terminatedDaysAgo, 17) : undefined,
    activity: {
      lastLoginAt: lastLoginDaysAgo === null ? null : daysAgoIso(now, lastLoginDaysAgo, 9),
      loginCount30d,
      offHoursSessions30d: offHoursSessions30d ?? 0,
      rowsRead30d: rowsRead30d ?? 0,
      failedLogins30d: failedLogins30d ?? 0,
    },
  }));
}

export function buildCampaignItems(state: Pick<AppState, 'employees' | 'groups' | 'roles' | 'assignments'>, employeeIds: string[], databaseIds: string[] | null, now: Date, prefix: string): ReviewItem[] {
  const items: ReviewItem[] = [];
  let n = 0;
  for (const id of employeeIds) {
    const emp = state.employees.find((e) => e.id === id);
    if (!emp) continue;
    for (const e of computeEffective(emp, state, now)) {
      if (databaseIds && !databaseIds.includes(e.databaseId)) continue;
      items.push({
        id: `${prefix}-${++n}`,
        employeeId: emp.id,
        databaseId: e.databaseId,
        schema: e.schema,
        table: e.table,
        privileges: e.privileges,
        assignmentId: e.assignment.id,
        origin: e.origin,
        viaId: e.viaId,
        viaLabel: e.viaLabel,
      });
    }
  }
  return items;
}

export function createSeedState(): AppState {
  const now = new Date();
  const state: AppState = {
    version: STATE_VERSION,
    currentUserId: 'E001',
    timeOffsetMs: 0,
    seq: { event: 15, request: 1010, assignment: 31, risk: 0, emergency: 1, notification: 0, campaign: 2, employee: 20 },
    departments: structuredClone(departments),
    employees: buildEmployees(now),
    groups: structuredClone(groups),
    roles: structuredClone(roles),
    databases: structuredClone(databases),
    assignments: buildAssignments(now),
    requests: buildRequests(now),
    findings: [],
    campaigns: [],
    emergencies: buildEmergencies(now),
    audit: buildAudit(now),
    notifications: [],
    activity: buildActivity(now),
    dismissedRecommendations: [],
  };

  // A28 was extended twice by HR — record that history on the grant.
  const a28 = state.assignments.find((a) => a.id === 'A28')!;
  a28.extensions = [
    { id: 'EXT-1', requestedHours: 360, reason: 'Study scope enlarged to include bonus history.', requestedAt: daysAgoIso(now, 31, 10), status: 'Approved', decidedBy: 'E013', decidedAt: daysAgoIso(now, 30, 10) },
    { id: 'EXT-2', requestedHours: 360, reason: 'Board presentation moved by two weeks.', requestedAt: daysAgoIso(now, 16, 10), status: 'Approved', decidedBy: 'E013', decidedAt: daysAgoIso(now, 15, 10) },
  ];

  const campaigns: ReviewCampaign[] = [
    {
      id: 'CMP-001',
      name: 'Q4 2026 Production Access Certification — Engineering',
      description: 'Quarterly certification of engineering access to production databases (SOC 2 CC6.3).',
      reviewerId: 'E002',
      createdAt: daysAgoIso(now, 6, 9),
      deadline: addHoursIso(now, 24 * 9),
      status: 'Active',
      items: buildCampaignItems(state, ['E003', 'E005', 'E006'], ['DB01', 'DB05', 'DB07'], now, 'CMP-001'),
    },
    {
      id: 'CMP-002',
      name: 'Restricted Data Review — HR & Payroll',
      description: 'Semi-annual review of who can read compensation and employee bank data.',
      reviewerId: 'E013',
      createdAt: daysAgoIso(now, 2, 9),
      deadline: addHoursIso(now, 24 * 4),
      status: 'Active',
      items: buildCampaignItems(state, ['E008', 'E013', 'E014', 'E015'], ['DB03'], now, 'CMP-002'),
    },
  ];
  // Pre-decide a few items so completion percentages are meaningful.
  campaigns[0]!.items.slice(0, 3).forEach((i) => Object.assign(i, { decision: 'keep', decidedAt: daysAgoIso(now, 2, 14), decidedBy: 'E002', comment: 'Required for daily development work.' }));
  campaigns[1]!.items.slice(0, 2).forEach((i) => Object.assign(i, { decision: 'keep', decidedAt: daysAgoIso(now, 1, 14), decidedBy: 'E013', comment: 'Core payroll duties.' }));
  state.campaigns = campaigns;

  // Run the detection engine over the seeded organisation to raise the initial findings.
  reconcileFindings(state, now, 'system');
  state.findings.forEach((f, i) => {
    f.detectedAt = daysAgoIso(now, 1 + (i % 6), 7);
    f.updatedAt = f.detectedAt;
  });
  return state;
}
