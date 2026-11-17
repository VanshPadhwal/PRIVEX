// PRIVEX authorisation rules (prototype persona model).
// Governance administrators can act everywhere; data owners decide on access to
// the databases they own; everyone can request access and use break-glass.

import type { AppState } from '../types';

/** Personas with governance-administrator rights. */
export const GOVERNANCE_ADMINS = ['E001'];

export function isGovernanceAdmin(userId: string): boolean {
  return GOVERNANCE_ADMINS.includes(userId);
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

export const ADMIN_ONLY_MESSAGE = 'Read-only: only a governance administrator can make this change. Switch persona from the profile menu to act as Ananya Iyer.';
