// Typed client for the PRIVEX API.
// - Same-origin requests (Vite proxies /api in development; nginx in production).
// - Session cookie is HttpOnly; the CSRF token is read from the readable privex_csrf cookie and sent
//   in X-CSRF-Token on every unsafe request (double submit).
// - Errors become ApiError with the server's code and message; 401s notify listeners so the app can
//   return to the sign-in page.

import type { AppRole } from '../services/roles';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { field: string; message: string }[]) {
    super(message);
    this.name = 'ApiError';
  }
  get isAuth() {
    return this.status === 401;
  }
  get isNetwork() {
    return this.status === 0;
  }
}

type Listener = (e: ApiError) => void;
const unauthorizedListeners = new Set<Listener>();
export function onUnauthorized(fn: Listener): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

function csrfToken(): string {
  const m = document.cookie.split('; ').find((c) => c.startsWith('privex_csrf='));
  return m ? decodeURIComponent(m.slice('privex_csrf='.length)) : '';
}

const REQUEST_TIMEOUT_MS = 30_000;

async function request<T>(method: string, path: string, body?: unknown, opts: { quietAuth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken();
  let res: Response;
  try {
    // A request that has not answered in 30 s is treated as a lost connection rather than left hanging.
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = opts.signal && 'any' in AbortSignal ? (AbortSignal as unknown as { any: (s: AbortSignal[]) => AbortSignal }).any([opts.signal, timeout]) : (opts.signal ?? timeout);
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError' && opts.signal?.aborted) throw e;
    if ((e as Error).name === 'TimeoutError') throw new ApiError(0, 'timeout', 'The PRIVEX server did not respond in time. Try again.');
    throw new ApiError(0, 'network_error', 'Cannot reach the PRIVEX server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: { field: string; message: string }[] } } | null)?.error;
    const e = new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? (res.status >= 500 ? 'The server could not complete the request.' : `Request failed (${res.status}).`), err?.details);
    if (e.isAuth && !opts.quietAuth) unauthorizedListeners.forEach((l) => l(e));
    throw e;
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, opts?: { quietAuth?: boolean; signal?: AbortSignal }) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: { quietAuth?: boolean }) => request<T>('POST', path, body ?? {}, opts),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  del: <T>(path: string) => request<T>('DELETE', path),
};

// ---------------------------------------------------------------- typed endpoints

export interface Me {
  employee_id: string;
  name: string;
  email: string;
  title: string;
  app_role: AppRole;
  roles: string[];
  permissions: string[];
  custom_role: string | null;
  organization: { id: number; name: string; slug: string; plan: string; status: string };
  /** ok · pending (second factor still required) · enroll (organisation requires MFA set-up) */
  mfa_state: 'ok' | 'pending' | 'enroll';
  mfa_enabled: boolean;
  mfa_required_by_org: boolean;
  owned_database_ids: string[];
  session_expires_at: string;
  idle_timeout_minutes: number;
}

export const auth = {
  me: () => api.get<Me>('/auth/me', { quietAuth: true }),
  login: (email: string, password: string) => api.post<Me>('/auth/login', { email, password }, { quietAuth: true }),
  logout: () => api.post<void>('/auth/logout'),
  logoutAll: () => api.post<void>('/auth/logout-all'),
  changePassword: (current_password: string, new_password: string) => api.post<void>('/auth/password/change', { current_password, new_password }),
  forgot: (email: string) => api.post<{ status: string }>('/auth/password/forgot', { email }, { quietAuth: true }),
  reset: (token: string, new_password: string) => api.post<void>('/auth/password/reset', { token, new_password }, { quietAuth: true }),
  activate: (token: string, new_password: string) => api.post<void>('/auth/activate', { token, new_password }, { quietAuth: true }),
  mfaVerify: (body: { code?: string; recovery_code?: string }) => api.post<Me>('/auth/mfa/verify', body, { quietAuth: true }),
  mfaStatus: () => api.get<{ enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number; requiredByOrganisation: boolean }>('/auth/mfa'),
  mfaSetup: () => api.post<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', undefined, { quietAuth: true }),
  mfaEnable: (code: string) => api.post<{ recoveryCodes: string[] }>('/auth/mfa/enable', { code }, { quietAuth: true }),
  mfaDisable: (password: string, code: string) => api.post<void>('/auth/mfa/disable', { password, code }),
  mfaRecoveryCodes: (code: string) => api.post<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { code }),
  sessions: () => api.get<SessionInfo[]>('/auth/sessions'),
  endSession: (id: number) => api.del<void>(`/auth/sessions/${id}`),
  loginHistory: () => api.get<{ at: string; ip: string | null; success: boolean }[]>('/auth/login-history'),
};

export interface SessionInfo {
  id: number;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string | null;
  userAgent: string;
  mfaState: string;
}

export interface AuditVerification {
  ok: boolean;
  events: number;
  firstBadSeq: number | null;
  reason: string | null;
  headHash: string | null;
  limits: string;
}

export interface EmergencyPolicy {
  eligibleGroups: string[];
  maxHours: number;
  forbiddenPrivileges: string[];
  canSelfActivateOn: string[];
}
