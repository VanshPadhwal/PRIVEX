// PRIVEX authorisation rules — PRESENTATION HINTS ONLY.
// The server enforces every rule (backend/app/services/authz.py). The browser uses these helpers
// only to hide or disable controls and explain why; it never decides whether an action is allowed.
// Governance administrators can act everywhere; data owners decide on access to the databases they
// own; everyone can request access.

import type { AppState } from '../types';

/** Demo personas with governance-administrator rights (used only by the offline logic tests). */
export const GOVERNANCE_ADMINS = ['E001'];

/** Signed-in identity, set from the server session (GET /api/auth/me). */
let identity: { employeeId: string; appRole: string; permissions: string[] } | null = null;
export function setIdentity(next: typeof identity): void {
  identity = next;
}

/** Does the signed-in person hold this permission (from GET /api/auth/me)? */
export function hasPermission(userId: string, permission: string): boolean {
  if (identity) return userId === identity.employeeId && identity.permissions.includes(permission);
  return GOVERNANCE_ADMINS.includes(userId); // offline logic tests: the demo administrator holds everything
}

export function isGovernanceAdmin(userId: string): boolean {
  // In the app the permissions come from the server session; without one (offline tests) fall back to the demo personas.
  return hasPermission(userId, 'governance.admin');
}

export function ownsDatabase(state: AppState, userId: string, databaseId: string): boolean {
  return state.databases.find((d) => d.id === databaseId)?.ownerId === userId;
}

/** May this user approve/reject access to the database (requests, extensions, emergency reviews)? */
export function canDecideOnDatabase(state: AppState, userId: string, databaseId: string): boolean {
  return isGovernanceAdmin(userId) || ownsDatabase(state, userId, databaseId);
}

/** Reason a user may not decide on access for someone, or null when allowed. */
export function decisionBlockReason(state: AppState, userId: string, subjectId: string, databaseId: string, noun = 'request'): string | null {
  if (subjectId === userId) return `You cannot approve your own ${noun}.`;
  if (!canDecideOnDatabase(state, userId, databaseId)) {
    const db = state.databases.find((d) => d.id === databaseId);
    const owner = state.employees.find((e) => e.id === db?.ownerId)?.name ?? 'the data owner';
    return `Only the data owner (${owner}) or a governance administrator can decide on access to ${db?.name ?? databaseId}.`;
  }
  return null;
}

/** May this user revoke a grant early? Admins, the data owner, or the holder relinquishing their own access. */
export function canRevokeGrant(state: AppState, userId: string, holderId: string, databaseId: string): boolean {
  return holderId === userId || canDecideOnDatabase(state, userId, databaseId);
}

/** Validation shared by the request form and the store (defence in depth). */
export function requestValidationError(state: AppState, input: { requesterId: string; databaseId: string; schema?: string; table?: string; privileges: string[]; durationHours: number | null; justification: string }): string | null {
  const db = state.databases.find((d) => d.id === input.databaseId);
  if (!state.employees.some((e) => e.id === input.requesterId && e.status === 'active')) return 'Unknown or inactive requester.';
  if (!db) return 'Select a database.';
  const schema = input.schema ? db.schemas.find((s) => s.name === input.schema) : undefined;
  if (input.schema && !schema) return 'Unknown schema.';
  if (input.table && !schema?.tables.some((t) => t.name === input.table)) return 'Unknown table.';
  if (!input.privileges.length) return 'Select at least one permission.';
  if (input.justification.trim().length < 20) return 'Provide a business justification of at least 20 characters.';
  if (input.durationHours !== null && (!Number.isFinite(input.durationHours) || input.durationHours <= 0)) return 'Invalid duration.';
  if ((input.privileges.includes('ADMIN') || input.privileges.includes('DROP')) && (input.durationHours === null || input.durationHours > 72)) return 'Policy: administrative or DROP privileges are limited to 72 hours.';
  return null;
}

export const MAX_BREAK_GLASS_HOURS = 8;

export const ADMIN_ONLY_MESSAGE = 'Read-only: only a governance administrator can make this change.';
