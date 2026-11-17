// PRIVEX report builders. Each report is computed from live state.

import type { AppState } from '../types';
import { aggregate, computeEffective, isAssignmentActive, scopeLabel, whoCanAccess } from './permissions';
import { isOpenFinding, RISK_TYPE_LABEL } from './risk';
import { fmtDateTime, durationLabel } from '../utils/time';

export type ReportId = 'effective' | 'user' | 'exposure' | 'privileged' | 'temporary' | 'expired' | 'review' | 'risk';

export interface ReportRow {
  cells: Record<string, string | number>;
  departmentId?: string;
  databaseId?: string;
}

export interface Report {
  id: ReportId;
  title: string;
  description: string;
  columns: { key: string; header: string }[];
  rows: ReportRow[];
  summary: { label: string; value: string | number }[];
}

export const REPORT_LIST: { id: ReportId; title: string; description: string }[] = [
  { id: 'effective', title: 'Effective Access Report', description: 'Every effective permission per person, with its origin and source path.' },
  { id: 'user', title: 'User Permission Report', description: 'Per-person summary of memberships, grants and risk.' },
  { id: 'exposure', title: 'Database Exposure Report', description: 'How widely each database is reachable, by sensitivity.' },
  { id: 'privileged', title: 'Privileged Account Report', description: 'Holders of administrative and schema-change privileges.' },
  { id: 'temporary', title: 'Temporary Access Report', description: 'All just-in-time grants with windows and extensions.' },
  { id: 'expired', title: 'Expired Permission Report', description: 'Grants that expired or were revoked, and requests that lapsed.' },
  { id: 'review', title: 'Access Review Report', description: 'Certification decisions across all review campaigns.' },
  { id: 'risk', title: 'Security Risk Report', description: 'All risk findings with severity, status and remediation.' },
];

/** Map an untrusted ?report= value to a known report (unknown values fall back to the first). */
export function resolveReportId(value: string | null): ReportId {
  return REPORT_LIST.some((r) => r.id === value) ? (value as ReportId) : 'effective';
}

export function buildReport(state: AppState, id: ReportId, now: Date): Report {
  const meta = REPORT_LIST.find((r) => r.id === id)!;
  const emp = (eid?: string) => state.employees.find((e) => e.id === eid);
  const en = (eid?: string) => (eid === 'system' ? 'PRIVEX System' : emp(eid)?.name ?? '—');
  const dept = (did?: string) => state.departments.find((d) => d.id === did)?.name ?? '—';
  const dbn = (did: string) => state.databases.find((d) => d.id === did)?.name ?? did;

  switch (id) {
    case 'effective': {
      const rows: ReportRow[] = [];
      for (const e of state.employees) for (const a of aggregate(computeEffective(e, state, now))) rows.push({ departmentId: e.departmentId, databaseId: a.databaseId, cells: { employee: e.name, department: dept(e.departmentId), status: e.status, resource: scopeLabel(a, state.databases), privileges: a.privileges.join(', '), origin: a.hasDirect && a.hasInherited ? 'Direct + inherited' : a.hasDirect ? 'Direct' : 'Inherited', source: [...new Set(a.entries.map((x) => x.viaLabel))].join('; '), expiry: a.earliestExpiry ? fmtDateTime(a.earliestExpiry) : 'Permanent' } });
      return { ...meta, columns: [{ key: 'employee', header: 'Employee' }, { key: 'department', header: 'Department' }, { key: 'status', header: 'Status' }, { key: 'resource', header: 'Resource' }, { key: 'privileges', header: 'Privileges' }, { key: 'origin', header: 'Origin' }, { key: 'source', header: 'Source path' }, { key: 'expiry', header: 'Expiry' }], rows, summary: [{ label: 'Effective scopes', value: rows.length }, { label: 'Direct', value: rows.filter((r) => String(r.cells.origin).startsWith('Direct')).length }, { label: 'Temporary', value: rows.filter((r) => r.cells.expiry !== 'Permanent').length }] };
    }
    case 'user': {
      const rows = state.employees.map((e) => {
        const eff = computeEffective(e, state, now);
        return { departmentId: e.departmentId, cells: { employee: e.name, title: e.title, department: dept(e.departmentId), status: e.status, groups: e.groupIds.map((g) => state.groups.find((x) => x.id === g)?.name).join('; ') || '—', direct: eff.filter((x) => x.origin === 'direct').length, inherited: eff.filter((x) => x.origin !== 'direct').length, databases: new Set(eff.map((x) => x.databaseId)).size, admin: eff.some((x) => x.privileges.includes('ADMIN')) ? 'Yes' : 'No', risks: state.findings.filter((f) => f.employeeId === e.id && isOpenFinding(f)).length } };
      });
      return { ...meta, columns: [{ key: 'employee', header: 'Employee' }, { key: 'title', header: 'Designation' }, { key: 'department', header: 'Department' }, { key: 'status', header: 'Status' }, { key: 'groups', header: 'Groups' }, { key: 'direct', header: 'Direct grants' }, { key: 'inherited', header: 'Inherited paths' }, { key: 'databases', header: 'Databases' }, { key: 'admin', header: 'Admin' }, { key: 'risks', header: 'Open risks' }], rows, summary: [{ label: 'People', value: rows.length }, { label: 'With admin', value: rows.filter((r) => r.cells.admin === 'Yes').length }, { label: 'With open risks', value: rows.filter((r) => Number(r.cells.risks) > 0).length }] };
    }
    case 'exposure': {
      const rows = state.databases.map((d) => {
        const h = whoCanAccess(state, { databaseId: d.id }, now);
        return { databaseId: d.id, cells: { database: d.name, engine: `${d.engine} ${d.version}`, environment: d.environment, sensitivity: d.sensitivity, identities: h.length, inactive: h.filter((x) => x.employee.status !== 'active').length, write: h.filter((x) => x.privileges.some((p) => ['INSERT', 'UPDATE', 'DELETE'].includes(p))).length, admin: h.filter((x) => x.privileges.includes('ADMIN')).length, departments: new Set(h.map((x) => x.employee.departmentId)).size, sensitiveTables: d.schemas.flatMap((s) => s.tables).filter((t) => t.columns.some((c) => c.dataClass)).length } };
      });
      return { ...meta, columns: [{ key: 'database', header: 'Database' }, { key: 'engine', header: 'Engine' }, { key: 'environment', header: 'Environment' }, { key: 'sensitivity', header: 'Sensitivity' }, { key: 'identities', header: 'Identities with access' }, { key: 'inactive', header: 'Inactive with access' }, { key: 'write', header: 'Write-capable' }, { key: 'admin', header: 'Admin holders' }, { key: 'departments', header: 'Departments' }, { key: 'sensitiveTables', header: 'Sensitive tables' }], rows, summary: [{ label: 'Databases', value: rows.length }, { label: 'Inactive identities with access', value: rows.reduce((n, r) => n + Number(r.cells.inactive), 0) }] };
    }
    case 'privileged': {
      const rows: ReportRow[] = [];
      for (const e of state.employees) for (const x of computeEffective(e, state, now)) if (x.privileges.some((p) => ['ADMIN', 'CREATE', 'ALTER', 'DROP'].includes(p))) rows.push({ departmentId: e.departmentId, databaseId: x.databaseId, cells: { employee: e.name, title: e.title, status: e.status, database: dbn(x.databaseId), environment: state.databases.find((d) => d.id === x.databaseId)?.environment ?? '', privileges: x.privileges.filter((p) => ['ADMIN', 'CREATE', 'ALTER', 'DROP'].includes(p)).join(', '), via: x.viaLabel, standing: x.assignment.isTemporary ? 'Temporary' : 'Standing' } });
      return { ...meta, columns: [{ key: 'employee', header: 'Employee' }, { key: 'title', header: 'Designation' }, { key: 'status', header: 'Status' }, { key: 'database', header: 'Database' }, { key: 'environment', header: 'Environment' }, { key: 'privileges', header: 'Privileged rights' }, { key: 'via', header: 'Via' }, { key: 'standing', header: 'Standing / temporary' }], rows, summary: [{ label: 'Privileged paths', value: rows.length }, { label: 'People', value: new Set(rows.map((r) => r.cells.employee)).size }, { label: 'In production', value: rows.filter((r) => r.cells.environment === 'Production').length }] };
    }
    case 'temporary': {
      const rows = state.assignments.filter((a) => a.isTemporary).map((a) => ({ databaseId: a.databaseId, departmentId: emp(a.principalId)?.departmentId, cells: { id: a.id, holder: en(a.principalId), resource: scopeLabel(a, state.databases), privileges: a.privileges.join(', '), source: a.source, start: fmtDateTime(a.grantedAt), expiry: fmtDateTime(a.expiresAt), duration: durationLabel(a.grantedAt, a.expiresAt!), extensions: a.extensions.filter((x) => x.status === 'Approved').length, status: isAssignmentActive(a, now) ? 'Active' : a.status } }));
      return { ...meta, columns: [{ key: 'id', header: 'Grant' }, { key: 'holder', header: 'Holder' }, { key: 'resource', header: 'Resource' }, { key: 'privileges', header: 'Privileges' }, { key: 'source', header: 'Source' }, { key: 'start', header: 'Start' }, { key: 'expiry', header: 'Expiry' }, { key: 'duration', header: 'Duration' }, { key: 'extensions', header: 'Extensions' }, { key: 'status', header: 'Status' }], rows, summary: [{ label: 'Temporary grants', value: rows.length }, { label: 'Active', value: rows.filter((r) => r.cells.status === 'Active').length }] };
    }
    case 'expired': {
      const rows: ReportRow[] = [
        ...state.assignments.filter((a) => a.status !== 'active').map((a) => ({ databaseId: a.databaseId, departmentId: emp(a.principalId)?.departmentId, cells: { item: a.id, type: 'Grant', subject: a.principalType === 'employee' ? en(a.principalId) : a.principalId, resource: scopeLabel(a, state.databases), privileges: a.privileges.join(', '), outcome: a.status, when: fmtDateTime(a.revokedAt ?? a.expiresAt), by: a.revokedBy ? en(a.revokedBy) : 'PRIVEX System' } })),
        ...state.requests.filter((r) => r.status === 'Expired').map((r) => ({ databaseId: r.databaseId, departmentId: emp(r.requesterId)?.departmentId, cells: { item: r.id, type: 'Request', subject: en(r.requesterId), resource: scopeLabel(r, state.databases), privileges: r.privileges.join(', '), outcome: 'request expired', when: fmtDateTime(r.decidedAt), by: 'PRIVEX System' } })),
      ];
      return { ...meta, columns: [{ key: 'item', header: 'Item' }, { key: 'type', header: 'Type' }, { key: 'subject', header: 'Subject' }, { key: 'resource', header: 'Resource' }, { key: 'privileges', header: 'Privileges' }, { key: 'outcome', header: 'Outcome' }, { key: 'when', header: 'When' }, { key: 'by', header: 'By' }], rows, summary: [{ label: 'Items', value: rows.length }, { label: 'Expired', value: rows.filter((r) => String(r.cells.outcome).includes('expired')).length }, { label: 'Revoked', value: rows.filter((r) => r.cells.outcome === 'revoked').length }] };
    }
    case 'review': {
      const rows = state.campaigns.flatMap((c) => c.items.map((i) => ({ databaseId: i.databaseId, departmentId: emp(i.employeeId)?.departmentId, cells: { campaign: c.name, reviewer: en(c.reviewerId), employee: en(i.employeeId), resource: scopeLabel(i, state.databases), privileges: i.privileges.join(', '), origin: i.origin === 'direct' ? 'Direct' : `Inherited (${i.viaLabel})`, decision: i.decision ?? 'Pending', comment: i.comment ?? '', decided: fmtDateTime(i.decidedAt) } })));
      return { ...meta, columns: [{ key: 'campaign', header: 'Campaign' }, { key: 'reviewer', header: 'Reviewer' }, { key: 'employee', header: 'Employee' }, { key: 'resource', header: 'Resource' }, { key: 'privileges', header: 'Privileges' }, { key: 'origin', header: 'Origin' }, { key: 'decision', header: 'Decision' }, { key: 'comment', header: 'Comment' }, { key: 'decided', header: 'Decided' }], rows, summary: [{ label: 'Items', value: rows.length }, { label: 'Completed', value: `${rows.length ? Math.round((rows.filter((r) => r.cells.decision !== 'Pending').length / rows.length) * 100) : 0}%` }, { label: 'Revoked', value: rows.filter((r) => r.cells.decision === 'revoke').length }] };
    }
    case 'risk': {
      const rows = state.findings.map((f) => ({ databaseId: f.databaseId, departmentId: emp(f.employeeId)?.departmentId, cells: { id: f.id, severity: f.severity, type: RISK_TYPE_LABEL[f.type], title: f.title, resource: f.resource, employee: en(f.employeeId), status: f.status, detected: fmtDateTime(f.detectedAt), remediation: f.remediation } }));
      return { ...meta, columns: [{ key: 'id', header: 'Risk ID' }, { key: 'severity', header: 'Severity' }, { key: 'type', header: 'Type' }, { key: 'title', header: 'Finding' }, { key: 'resource', header: 'Affected resource' }, { key: 'employee', header: 'Employee' }, { key: 'status', header: 'Status' }, { key: 'detected', header: 'Detected' }, { key: 'remediation', header: 'Recommended remediation' }], rows, summary: [{ label: 'Findings', value: rows.length }, { label: 'Open', value: state.findings.filter(isOpenFinding).length }, { label: 'Remediated', value: state.findings.filter((f) => f.status === 'Remediated').length }] };
    }
  }
}
