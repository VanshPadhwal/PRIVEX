// Typed calls for the connector API (real database connections and permission-change operations).
// Every decision here is made by the server; the page only shows what the server allows.
import { api } from './client';

export interface Capability {
  status: string;
  notes?: string;
  privileges?: Record<string, string>;
  unsupported?: Record<string, string>;
  scopes?: string[];
  transactional_grants?: boolean;
  design?: string;
  planned_privileges?: Record<string, string>;
  planned_unsupported?: Record<string, string>;
}

export interface Connection {
  id: number;
  databaseId: string;
  adapter: string;
  host: string;
  port: number;
  dbname: string;
  username: string;
  sslMode: string;
  mode: 'read_only' | 'managed';
  status: 'untested' | 'ok' | 'failed' | 'disabled';
  lastTestedAt: string | null;
  lastError: string | null;
  serverVersion: string | null;
  hasSecret: boolean;
}

export interface TestResult {
  ok: boolean;
  serverVersion: string | null;
  currentUser: string | null;
  isSuperuser: boolean | null;
  warnings: string[];
  error: string | null;
}

export interface Discovery {
  schemas: string[];
  tables: { schema: string; table: string }[];
  roles: { role: string; login: boolean; superuser: boolean }[];
  tableGrants: { grantee: string; schema: string; table: string; privilege: string; grantable: boolean }[];
  memberships: { role: string; member: string }[];
}

export interface VerifyResult {
  ok: boolean;
  checks: { object: string; privilege: string; present: boolean }[];
}

export type OperationStatus = 'planned' | 'approved' | 'rejected' | 'executing' | 'executed' | 'verified' | 'failed';

export interface Operation {
  id: number;
  connectionId: number;
  grantId: string;
  kind: 'grant' | 'revoke';
  targetRole: string;
  spec: { privileges: string[]; schema: string | null; table: string | null; unsupported: string[]; notes: string[] };
  statements: string[];
  highRisk: boolean;
  status: OperationStatus;
  requestedBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  executedBy: string | null;
  executedAt: string | null;
  verifiedAt: string | null;
  result: { statementsExecuted?: number; verification?: VerifyResult } | null;
  error: string | null;
}

export interface NewConnection {
  database_id: string;
  host: string;
  port: number;
  dbname: string;
  username: string;
  password: string;
  ssl_mode: 'disable' | 'prefer' | 'require' | 'verify-ca' | 'verify-full';
}

export const connectorsApi = {
  capabilities: () => api.get<Record<string, Capability>>('/connectors/capabilities'),
  list: () => api.get<Connection[]>('/connectors'),
  // New connections always start read-only; switching to managed is a separate, audited step.
  create: (body: NewConnection) => api.post<Connection>('/connectors', { ...body, mode: 'read_only' }),
  update: (id: number, body: { password?: string; mode?: 'read_only' | 'managed'; disabled?: boolean } & Partial<Pick<NewConnection, 'host' | 'port' | 'dbname' | 'username' | 'ssl_mode'>>) =>
    api.patch<Connection>(`/connectors/${id}`, body),
  test: (id: number) => api.post<TestResult>(`/connectors/${id}/test`),
  discover: (id: number) => api.post<Discovery>(`/connectors/${id}/discover`),
  operations: () => api.get<Operation[]>('/connector-operations'),
  plan: (grant_id: string, kind: 'grant' | 'revoke', target_role: string) => api.post<Operation>('/connector-operations', { grant_id, kind, target_role }),
  decide: (id: number, approve: boolean, comment: string) => api.post<Operation>(`/connector-operations/${id}/decision`, { approve, comment }),
  execute: (id: number, confirm_text?: string) => api.post<Operation>(`/connector-operations/${id}/execute`, { confirm: true, confirm_text: confirm_text ?? null }),
  verify: (id: number) => api.post<VerifyResult>(`/connector-operations/${id}/verify`),
};
