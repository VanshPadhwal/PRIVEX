// Application roles and permissions as defined by the server (backend/app/core/rbac.py).
// Presentation only: the server decides every permission.

export type AppRole = 'org_owner' | 'governance_admin' | 'db_admin' | 'security_officer' | 'auditor' | 'employee';

export const ROLE_LABELS: Record<AppRole, string> = {
  org_owner: 'Organisation owner',
  governance_admin: 'Administrator',
  db_admin: 'Database administrator',
  security_officer: 'Security officer',
  auditor: 'Auditor (read-only)',
  employee: 'Employee',
};

export const ROLE_HINTS: Record<AppRole, string> = {
  org_owner: 'Everything, including workspace settings, policies and deletion.',
  governance_admin: 'Full governance administration and member management.',
  db_admin: 'Manage database connections; approve and execute planned permission changes.',
  security_officer: 'Triage and remediate risks, run access reviews, read and verify the audit trail.',
  auditor: 'Read all governance data and the audit trail; change nothing.',
  employee: 'Request access and see their own access. Data owners also decide on their databases.',
};

export const APP_ROLES = Object.keys(ROLE_LABELS) as AppRole[];

export const roleLabel = (r: string): string => ROLE_LABELS[r as AppRole] ?? r;
