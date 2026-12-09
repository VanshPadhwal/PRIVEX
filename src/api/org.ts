import { api } from './client';
import type { AppRole } from '../services/roles';

export interface OrgPolicySettings {
  min_justification_chars: number;
  max_privileged_hours: number;
  max_break_glass_hours: number;
  request_sla_days: number;
  allowed_email_domains: string[];
  require_mfa: boolean;
  password_min_length: number;
  ip_allowlist: string[];
  dual_approval: 'none' | 'privileged' | 'production' | 'production_or_privileged' | 'all';
  auto_revoke_on_expiry: boolean;
}

export interface Organization {
  id: number;
  name: string;
  slug: string;
  status: 'active' | 'suspended' | 'pending_deletion';
  plan: 'starter' | 'professional' | 'business' | 'enterprise';
  limits: { maxUsers: number | null; maxConnections: number | null; auditRetentionDays: number };
  settings: OrgPolicySettings;
  usage?: { users: number; connections: number };
  deletionRequestedAt: string | null;
  retentionUntil: string | null;
  isDemo: boolean;
}

export interface CustomRole { id: number; name: string; description: string; permissions: string[] }
export interface RoleCatalog {
  permissions: { key: string; description: string }[];
  builtin: { key: AppRole; name: string; permissions: string[] }[];
  custom: CustomRole[];
}

export interface Invitation {
  member: { id: number; name: string; email: string; appRole: AppRole };
  activationPath: string;
  expiresHours: number;
}

export const orgApi = {
  get: () => api.get<Organization>('/org'),
  update: (body: { name?: string; settings?: Partial<OrgPolicySettings> }) => api.patch<Organization>('/org', body),
  roles: () => api.get<RoleCatalog>('/org/roles'),
  createRole: (body: { name: string; description: string; permissions: string[] }) => api.post<CustomRole>('/org/roles', body),
  updateRole: (id: number, body: { name: string; description: string; permissions: string[] }) => api.put<CustomRole>(`/org/roles/${id}`, body),
  deleteRole: (id: number) => api.del<void>(`/org/roles/${id}`),
  invite: (body: { name: string; email: string; app_role: AppRole; title?: string }) => api.post<Invitation>('/org/invitations', body),
  requestDeletion: (confirm_slug: string) => api.post<Organization>('/org/deletion', { confirm_slug }),
  registration: () => api.get<{ enabled: boolean; plans: string[] }>('/orgs/registration', { quietAuth: true }),
  register: (body: { organization_name: string; slug: string; owner_name: string; owner_email: string; password: string }) =>
    api.post<unknown>('/orgs/register', body, { quietAuth: true }),
};

export interface ConnectorDestination {
  id: number;
  engine: 'PostgreSQL' | 'MySQL' | 'SQL Server' | 'Oracle' | 'MongoDB';
  kind: 'hostname' | 'ip' | 'cidr';
  value: string;
  port: number;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  justification: string;
  requestedBy: string;
  requestedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
}

export type DestinationInput = Pick<ConnectorDestination, 'engine' | 'kind' | 'value' | 'port'> & { justification: string };

/** Strict connector destination approval (organisation-scoped; owners decide, never the requester). */
export const destinationsApi = {
  list: () => api.get<ConnectorDestination[]>('/org/connector-destinations'),
  request: (body: DestinationInput) => api.post<ConnectorDestination>('/org/connector-destinations', body),
  decide: (id: number, approve: boolean, comment: string) => api.post<ConnectorDestination>(`/org/connector-destinations/${id}/decision`, { approve, comment }),
  revoke: (id: number, comment: string) => api.post<ConnectorDestination>(`/org/connector-destinations/${id}/revoke`, { comment }),
};
