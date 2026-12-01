// PRIVEX application state.
//
// The PostgreSQL-backed API is the source of truth. AppStoreProvider loads a permission-scoped
// snapshot from GET /api/state, sends every change to the server (which authorises it), and
// refreshes afterwards and periodically so changes by other users appear.
//
// The pure, in-memory engine below (createActions / finalizeDraft) is the original prototype logic.
// It is no longer used by the UI; it is kept because scripts/verify.ts exercises it as an executable
// specification that the server implementation was ported from.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  AccessRequest,
  AppNotification,
  AppState,
  AuditAction,
  AuditEvent,
  EmergencyAccess,
  Employee,
  FindingStatus,
  PermissionAssignment,
  Privilege,
  ReviewCampaign,
  ReviewDecision,
  Scope,
} from '../types';
import { STATE_VERSION, buildCampaignItems } from '../data/mock/seed';
import { addHoursIso, simNow } from '../utils/time';
import { api, auth as authApi, onUnauthorized, ApiError, type Me } from '../api/client';
import { createApiActions, type ApiActions } from '../api/actions';
import { setIdentity } from '../services/authz';
import { useUi } from './UiContext';
import { reconcileFindings } from '../services/risk';
import { remediationOptions } from '../services/remediation';
import { computeEffective, isAssignmentActive, scopeLabel, sortPrivileges } from '../services/permissions';
import type { Recommendation } from '../services/recommendations';
import { canDecideOnDatabase, canRevokeGrant, decisionBlockReason, isGovernanceAdmin, MAX_BREAK_GLASS_HOURS, requestValidationError } from '../services/authz';

const REQUEST_SLA_DAYS = 7;

/** Reject saved state with the wrong version or a missing/invalid structure (falls back to seed data). */
export function isWellFormedState(parsed: unknown): parsed is AppState {
  const p = parsed as Partial<AppState> | null;
  const arrays: (keyof AppState)[] = ['departments', 'employees', 'groups', 'roles', 'databases', 'assignments', 'requests', 'findings', 'campaigns', 'emergencies', 'audit', 'notifications', 'activity', 'dismissedRecommendations'];
  return !!p && p.version === STATE_VERSION && typeof p.currentUserId === 'string' && !!p.seq && arrays.every((k) => Array.isArray(p[k]));
}

// ---------------------------------------------------------------- helpers

type Draft = AppState;

function nowOf(d: Draft) {
  return simNow(d.timeOffsetMs);
}

function log(d: Draft, e: Omit<AuditEvent, 'id' | 'timestamp' | 'actorId'> & { actorId?: string }) {
  d.seq.event += 1;
  d.audit.push({ id: `EVT-${10000 + d.seq.event}`, timestamp: nowOf(d).toISOString(), actorId: e.actorId ?? d.currentUserId, ...e });
}

function notify(d: Draft, n: Omit<AppNotification, 'id' | 'at' | 'read'>) {
  d.seq.notification += 1;
  d.notifications.unshift({ id: `NTF-${d.seq.notification}`, at: nowOf(d).toISOString(), read: false, ...n });
  d.notifications = d.notifications.slice(0, 60);
}

function nm(d: Draft, empId?: string) {
  return d.employees.find((e) => e.id === empId)?.name ?? empId ?? 'Unknown';
}

function newAssignment(d: Draft, a: Omit<PermissionAssignment, 'id' | 'grantedAt' | 'status' | 'extensions' | 'grantedBy'> & { grantedBy?: string }): PermissionAssignment {
  d.seq.assignment += 1;
  const full: PermissionAssignment = {
    id: `A${String(d.seq.assignment).padStart(2, '0')}`,
    grantedAt: nowOf(d).toISOString(),
    status: 'active',
    extensions: [],
    grantedBy: a.grantedBy ?? d.currentUserId,
    lastUsedAt: null,
    usageCount30d: 0,
    ...a,
  };
  d.assignments.push(full);
  return full;
}

function revoke(d: Draft, a: PermissionAssignment, reason: string, action: AuditAction = 'ACCESS_REVOKED') {
  if (a.status !== 'active') return;
  a.status = 'revoked';
  a.revokedAt = nowOf(d).toISOString();
  a.revokedBy = d.currentUserId;
  log(d, {
    action,
    employeeId: a.principalType === 'employee' ? a.principalId : undefined,
    resource: scopeLabel(a, d.databases),
    databaseId: a.databaseId,
    previousState: `${a.privileges.join(', ')} (active)`,
    newState: 'Revoked',
    details: `${a.id} revoked from ${a.principalType} ${a.principalType === 'employee' ? nm(d, a.principalId) : a.principalId}. ${reason}`,
  });
}

function removeMembership(d: Draft, emp: Employee, kind: 'group' | 'role', id: string, reason: string) {
  const list = kind === 'group' ? emp.groupIds : emp.roleIds;
  if (!list.includes(id)) return;
  const label = kind === 'group' ? d.groups.find((g) => g.id === id)?.name : d.roles.find((r) => r.id === id)?.name;
  if (kind === 'group') emp.groupIds = emp.groupIds.filter((g) => g !== id);
  else emp.roleIds = emp.roleIds.filter((r) => r !== id);
  log(d, { action: 'MEMBERSHIP_REMOVED', employeeId: emp.id, resource: `${kind === 'group' ? 'Group' : 'Role'}: ${label}`, previousState: 'Member', newState: 'Not a member', details: reason });
}

function addMembership(d: Draft, emp: Employee, kind: 'group' | 'role', id: string, reason: string) {
  const list = kind === 'group' ? emp.groupIds : emp.roleIds;
  if (list.includes(id)) return;
  const label = kind === 'group' ? d.groups.find((g) => g.id === id)?.name : d.roles.find((r) => r.id === id)?.name;
  list.push(id);
  log(d, { action: 'MEMBERSHIP_ADDED', employeeId: emp.id, resource: `${kind === 'group' ? 'Group' : 'Role'}: ${label}`, previousState: 'Not a member', newState: 'Member', details: reason });
}

function deprovision(d: Draft, emp: Employee, reason: string) {
  for (const g of [...emp.groupIds]) removeMembership(d, emp, 'group', g, reason);
  for (const r of [...emp.roleIds]) removeMembership(d, emp, 'role', r, reason);
  for (const a of d.assignments.filter((x) => x.principalType === 'employee' && x.principalId === emp.id && x.status === 'active')) revoke(d, a, reason);
  for (const e of d.emergencies.filter((x) => x.requesterId === emp.id && x.status === 'Active')) {
    e.status = 'Revoked';
    e.actions.push({ at: nowOf(d).toISOString(), text: `Revoked during de-provisioning: ${reason}` });
  }
}

/** Warn when min(24h, half the grant's window) remains, so short grants are not warned at activation. */
function warningWindowMs(a: PermissionAssignment): number {
  const total = new Date(a.expiresAt!).getTime() - new Date(a.grantedAt).getTime();
  return Math.min(24 * 3_600_000, total / 2);
}

/** Time-driven lifecycle: expiry warnings, expirations, emergency expiry, request SLA. */
function processTime(d: Draft) {
  const now = nowOf(d);
  for (const a of d.assignments) {
    if (a.status !== 'active' || !a.expiresAt) continue;
    const exp = new Date(a.expiresAt).getTime();
    const who = a.principalType === 'employee' ? nm(d, a.principalId) : a.principalId;
    if (exp <= now.getTime()) {
      a.status = 'expired';
      log(d, { actorId: 'system', action: a.source === 'emergency' ? 'EMERGENCY_EXPIRED' : 'ACCESS_EXPIRED', employeeId: a.principalType === 'employee' ? a.principalId : undefined, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: `${a.privileges.join(', ')} (temporary)`, newState: 'Expired', details: `Temporary grant ${a.id} reached its expiry time and was removed automatically.` });
      notify(d, { title: 'Temporary access expired', body: `${who}: ${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)} has expired.`, severity: 'info', link: '/temporary-access' });
      const em = d.emergencies.find((e) => e.assignmentId === a.id);
      if (em && em.status === 'Active') {
        em.status = 'Expired';
        em.actions.push({ at: now.toISOString(), text: 'Grant expired automatically.' });
        notify(d, { title: 'Post-incident review required', body: `${em.id} (${em.incidentRef}) has ended. Complete the mandatory review.`, severity: 'warning', link: '/emergency-access' });
      }
    } else if (!a.expiryWarned && exp - now.getTime() <= warningWindowMs(a)) {
      a.expiryWarned = true;
      log(d, { actorId: 'system', action: 'EXPIRY_WARNING', employeeId: a.principalType === 'employee' ? a.principalId : undefined, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: 'Active', newState: 'Expiry warning issued', details: `Expiry warning sent for ${a.id}.` });
      notify(d, { title: 'Access expiring soon', body: `${who}: ${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)} expires ${new Date(a.expiresAt).toISOString().slice(0, 16).replace('T', ' ')} UTC.`, severity: 'warning', link: '/temporary-access' });
    }
  }
  for (const r of d.requests) {
    if (r.status === 'Pending' && now.getTime() - new Date(r.createdAt).getTime() > REQUEST_SLA_DAYS * 86_400_000) {
      r.status = 'Expired';
      r.decidedAt = now.toISOString();
      r.comment = `Expired after ${REQUEST_SLA_DAYS} days without an approver decision.`;
      log(d, { actorId: 'system', action: 'REQUEST_EXPIRED', employeeId: r.requesterId, resource: scopeLabel(r, d.databases), databaseId: r.databaseId, previousState: 'Pending', newState: 'Expired', details: `${r.id} exceeded the ${REQUEST_SLA_DAYS}-day approval SLA.` });
    }
  }
}

function finalize(d: Draft) {
  processTime(d);
  const res = reconcileFindings(d, nowOf(d), d.currentUserId);
  for (const f of res.created) {
    log(d, { actorId: 'system', action: 'RISK_DETECTED', employeeId: f.employeeId, resource: f.resource, databaseId: f.databaseId, previousState: '—', newState: `${f.severity} · Open`, details: `${f.id}: ${f.title}` });
    notify(d, { title: `New ${f.severity.toLowerCase()} risk detected`, body: f.title, severity: f.severity === 'Critical' || f.severity === 'High' ? 'critical' : 'warning', link: `/risk-center?finding=${f.id}` });
  }
  for (const f of res.autoResolved) {
    log(d, { actorId: 'system', action: 'RISK_REMEDIATED', employeeId: f.employeeId, resource: f.resource, databaseId: f.databaseId, previousState: 'Open', newState: 'Remediated', details: `${f.id} auto-resolved: condition no longer present.` });
  }
  for (const f of res.reopened) {
    log(d, { actorId: 'system', action: 'RISK_STATUS_CHANGED', employeeId: f.employeeId, resource: f.resource, databaseId: f.databaseId, previousState: 'Remediated', newState: 'Open', details: `${f.id} re-detected.` });
  }
}

// ---------------------------------------------------------------- inputs

export interface RequestInput extends Scope {
  requesterId: string;
  privileges: Privilege[];
  durationHours: number | null;
  justification: string;
  ticketRef?: string;
}

export interface EmergencyInput extends Scope {
  requesterId: string;
  privileges: Privilege[];
  reason: string;
  incidentRef: string;
  durationHours: number;
}

export interface JoinerInput {
  name: string;
  email: string;
  title: string;
  departmentId: string;
  managerId: string | null;
  location: string;
  groupIds: string[];
}

export interface MoverInput {
  employeeId: string;
  departmentId: string;
  title: string;
  managerId: string | null;
  removeGroupIds: string[];
  addGroupIds: string[];
  revokeAssignmentIds: string[];
}

// ---------------------------------------------------------------- store

export function createActions(mutate: <T>(fn: (d: Draft) => T) => T) {
  return {
    submitRequest(input: RequestInput): string {
      return mutate((d) => {
        if (input.requesterId !== d.currentUserId && !isGovernanceAdmin(d.currentUserId)) return '';
        if (requestValidationError(d, input)) return '';
        d.seq.request += 1;
        const r: AccessRequest = { ...input, id: `REQ-${d.seq.request}`, status: 'Pending', createdAt: nowOf(d).toISOString(), privileges: sortPrivileges(input.privileges) };
        d.requests.push(r);
        log(d, { actorId: d.currentUserId, action: 'REQUEST_SUBMITTED', employeeId: r.requesterId, resource: scopeLabel(r, d.databases), databaseId: r.databaseId, previousState: '—', newState: 'Pending', details: `${r.id}: ${r.privileges.join(', ')} · ${r.durationHours === null ? 'permanent' : `${r.durationHours}h`} · submitted for ${nm(d, r.requesterId)}` });
        notify(d, { title: 'New access request', body: `${nm(d, r.requesterId)} requested ${r.privileges.join(', ')} on ${scopeLabel(r, d.databases)}.`, severity: 'info', link: `/approvals?request=${r.id}` });
        return r.id;
      });
    },

    cancelRequest(id: string) {
      mutate((d) => {
        const r = d.requests.find((x) => x.id === id);
        if (!r || r.status !== 'Pending') return;
        if (r.requesterId !== d.currentUserId && !isGovernanceAdmin(d.currentUserId)) return;
        r.status = 'Cancelled';
        r.decidedAt = nowOf(d).toISOString();
        r.comment = r.requesterId === d.currentUserId ? 'Cancelled by requester.' : `Cancelled by ${nm(d, d.currentUserId)} (governance administrator).`;
        log(d, { action: 'REQUEST_CANCELLED', employeeId: r.requesterId, resource: scopeLabel(r, d.databases), databaseId: r.databaseId, previousState: 'Pending', newState: 'Cancelled', details: `${r.id} cancelled.` });
      });
    },

    decideRequest(id: string, approve: boolean, comment: string, durationHours?: number | null) {
      return mutate((d) => {
        const r = d.requests.find((x) => x.id === id);
        if (!r || r.status !== 'Pending') return null;
        if (decisionBlockReason(d, d.currentUserId, r.requesterId, r.databaseId)) return null;
        r.status = approve ? 'Approved' : 'Rejected';
        r.decidedAt = nowOf(d).toISOString();
        r.decidedBy = d.currentUserId;
        r.comment = comment;
        if (durationHours !== undefined) r.durationHours = durationHours;
        log(d, { action: approve ? 'REQUEST_APPROVED' : 'REQUEST_REJECTED', employeeId: r.requesterId, resource: scopeLabel(r, d.databases), databaseId: r.databaseId, previousState: 'Pending', newState: r.status, details: `${r.id} ${approve ? 'approved' : 'rejected'} by ${nm(d, d.currentUserId)}. Comment: ${comment || '—'}` });
        if (approve) {
          const a = newAssignment(d, {
            principalType: 'employee',
            principalId: r.requesterId,
            databaseId: r.databaseId,
            schema: r.schema,
            table: r.table,
            privileges: r.privileges,
            isTemporary: r.durationHours !== null,
            expiresAt: r.durationHours !== null ? addHoursIso(nowOf(d), r.durationHours) : undefined,
            source: 'request',
            requestId: r.id,
          });
          r.assignmentId = a.id;
          log(d, { actorId: 'system', action: 'ACCESS_GRANTED', employeeId: r.requesterId, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: 'Not granted', newState: `${a.privileges.join(', ')}${a.isTemporary ? ` (temporary until ${a.expiresAt?.slice(0, 16).replace('T', ' ')})` : ' (permanent)'}`, details: `Grant ${a.id} activated from ${r.id} (prototype engine — no database was modified).` });
        }
        notify(d, { title: `Request ${approve ? 'approved' : 'rejected'}`, body: `${r.id} for ${nm(d, r.requesterId)} was ${approve ? 'approved' : 'rejected'}.`, severity: approve ? 'success' : 'warning', link: '/access-requests' });
        return r.assignmentId ?? null;
      });
    },

    revokeAssignment(id: string, reason: string) {
      mutate((d) => {
        const a = d.assignments.find((x) => x.id === id);
        if (a && canRevokeGrant(d, d.currentUserId, a.principalType === 'employee' ? a.principalId : '', a.databaseId)) revoke(d, a, reason);
      });
    },

    modifyAssignment(id: string, privileges: Privilege[], reason: string, scope?: Pick<Scope, 'schema' | 'table'>) {
      mutate((d) => {
        const a = d.assignments.find((x) => x.id === id);
        if (!a || a.status !== 'active' || !isGovernanceAdmin(d.currentUserId)) return;
        const prev = `${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)}`;
        a.privileges = sortPrivileges(privileges);
        if (scope) {
          a.schema = scope.schema;
          a.table = scope.table;
        }
        log(d, { action: 'ACCESS_MODIFIED', employeeId: a.principalType === 'employee' ? a.principalId : undefined, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: prev, newState: `${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)}`, details: `${a.id} modified. ${reason}` });
      });
    },

    requestExtension(assignmentId: string, hours: number, reason: string) {
      mutate((d) => {
        const a = d.assignments.find((x) => x.id === assignmentId);
        if (!a || a.status !== 'active' || !a.isTemporary) return;
        if (a.principalId !== d.currentUserId && !isGovernanceAdmin(d.currentUserId)) return;
        if (!(hours > 0 && hours <= 168) || reason.trim().length < 10 || a.extensions.some((x) => x.status === 'Pending')) return;
        a.extensions.push({ id: `EXT-${a.extensions.length + 1}-${a.id}`, requestedHours: hours, reason, requestedAt: nowOf(d).toISOString(), status: 'Pending' });
        log(d, { action: 'EXTENSION_REQUESTED', employeeId: a.principalId, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: `Expires ${a.expiresAt?.slice(0, 16).replace('T', ' ')}`, newState: `Extension +${hours}h requested`, details: reason });
        notify(d, { title: 'Extension requested', body: `${nm(d, a.principalId)} asked for +${hours}h on ${scopeLabel(a, d.databases)}.`, severity: 'info', link: '/temporary-access' });
      });
    },

    decideExtension(assignmentId: string, extId: string, approve: boolean) {
      mutate((d) => {
        const a = d.assignments.find((x) => x.id === assignmentId);
        const ext = a?.extensions.find((x) => x.id === extId);
        if (!a || !ext || ext.status !== 'Pending') return;
        if (decisionBlockReason(d, d.currentUserId, a.principalId, a.databaseId, 'extension')) return;
        ext.status = approve ? 'Approved' : 'Rejected';
        ext.decidedAt = nowOf(d).toISOString();
        ext.decidedBy = d.currentUserId;
        const prev = a.expiresAt;
        if (approve && a.expiresAt) {
          a.expiresAt = addHoursIso(new Date(a.expiresAt), ext.requestedHours);
          a.expiryWarned = false;
        }
        log(d, { action: approve ? 'ACCESS_EXTENDED' : 'EXTENSION_REJECTED', employeeId: a.principalId, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: `Expires ${prev?.slice(0, 16).replace('T', ' ')}`, newState: approve ? `Expires ${a.expiresAt?.slice(0, 16).replace('T', ' ')}` : 'Extension rejected', details: `${ext.id}: ${ext.reason}` });
      });
    },

    setTimeOffset(ms: number) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const prev = d.timeOffsetMs;
        d.timeOffsetMs = Math.max(0, ms);
        log(d, { action: 'SETTINGS_CHANGED', resource: 'Time simulation', previousState: `+${Math.round(prev / 3_600_000)}h`, newState: `+${Math.round(d.timeOffsetMs / 3_600_000)}h`, details: 'Demo clock adjusted. Time-based lifecycle events were processed.' });
      });
    },

    tick() {
      mutate(() => undefined);
    },

    updateFindingStatus(id: string, status: FindingStatus, note: string) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const f = d.findings.find((x) => x.id === id);
        if (!f || f.status === status) return;
        const prev = f.status;
        f.status = status;
        f.updatedAt = nowOf(d).toISOString();
        if (status === 'Risk Accepted' || status === 'False Positive') {
          f.resolvedAt = f.updatedAt;
          f.resolvedBy = d.currentUserId;
          f.resolution = note || status;
        }
        if (note) f.notes.push({ at: f.updatedAt, by: d.currentUserId, text: note });
        log(d, { action: 'RISK_STATUS_CHANGED', employeeId: f.employeeId, resource: f.resource, databaseId: f.databaseId, previousState: prev, newState: status, details: `${f.id}: ${note || 'status updated'}` });
      });
    },

    addFindingNote(id: string, text: string) {
      mutate((d) => {
        const f = d.findings.find((x) => x.id === id);
        if (!f || !isGovernanceAdmin(d.currentUserId) || !text.trim()) return;
        f.notes.push({ at: nowOf(d).toISOString(), by: d.currentUserId, text });
        if (f.status === 'Open') f.status = 'Investigating';
        f.updatedAt = nowOf(d).toISOString();
      });
    },

    remediateFinding(id: string, optionId: string) {
      return mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return false;
        const f = d.findings.find((x) => x.id === id);
        if (!f) return false;
        const opt = remediationOptions(d, f, nowOf(d)).find((o) => o.id === optionId);
        if (!opt) return false;
        const emp = opt.payload.employeeId ? d.employees.find((e) => e.id === opt.payload.employeeId) : undefined;
        const reason = `Remediation of ${f.id} (${f.title}).`;
        switch (opt.kind) {
          case 'revoke_assignments':
            for (const aid of opt.payload.assignmentIds ?? []) {
              const a = d.assignments.find((x) => x.id === aid);
              if (a) revoke(d, a, reason);
            }
            break;
          case 'leaver_cleanup':
            if (emp) deprovision(d, emp, reason);
            break;
          case 'suspend_account':
            if (emp) {
              emp.status = 'suspended';
              log(d, { action: 'EMPLOYEE_SUSPENDED', employeeId: emp.id, resource: emp.name, previousState: 'active', newState: 'suspended', details: reason });
            }
            break;
          case 'acknowledge_activity':
            if (emp) emp.activity.anomalyAcknowledged = true;
            break;
          case 'convert_service_account':
            if (emp) {
              emp.accountType = 'service';
              emp.name = emp.name.replace('(shared login)', '(service account)');
              log(d, { action: 'ACCESS_MODIFIED', employeeId: emp.id, resource: emp.name, previousState: 'Shared credential', newState: 'Owned service account (password rotated)', details: reason });
            }
            break;
          case 'remove_membership':
            if (emp && opt.payload.groupId) removeMembership(d, emp, 'group', opt.payload.groupId, reason);
            if (emp && opt.payload.roleId) removeMembership(d, emp, 'role', opt.payload.roleId, reason);
            break;
          case 'narrow_scope': {
            const a = d.assignments.find((x) => x.id === opt.payload.assignmentIds?.[0]);
            if (a && opt.payload.scope) {
              const prev = scopeLabel(a, d.databases);
              a.schema = opt.payload.scope.schema;
              a.table = opt.payload.scope.table;
              a.privileges = ['SELECT'];
              log(d, { action: 'ACCESS_MODIFIED', resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: prev, newState: scopeLabel(a, d.databases), details: reason });
            }
            break;
          }
        }
        const t = nowOf(d).toISOString();
        f.status = 'Remediated';
        f.resolvedAt = t;
        f.updatedAt = t;
        f.resolvedBy = d.currentUserId;
        f.resolution = `${opt.label}: ${opt.description}`;
        f.notes.push({ at: t, by: d.currentUserId, text: `Remediation applied — ${opt.label}.` });
        log(d, { action: 'RISK_REMEDIATED', employeeId: f.employeeId, resource: f.resource, databaseId: f.databaseId, previousState: 'Open', newState: 'Remediated', details: `${f.id}: ${opt.label}` });
        return true;
      });
    },

    runScan() {
      return mutate((d) => {
        const before = d.findings.length;
        log(d, { action: 'SETTINGS_CHANGED', resource: 'Risk detection scan', previousState: '—', newState: 'Completed', details: 'Manual detection scan executed across all employees, grants and databases.' });
        return { before };
      });
    },

    reviewDecision(campaignId: string, itemId: string, decision: ReviewDecision, comment: string, modifiedPrivileges?: Privilege[]) {
      mutate((d) => {
        const c = d.campaigns.find((x) => x.id === campaignId);
        const item = c?.items.find((i) => i.id === itemId);
        if (!c || !item || item.decision) return;
        if (c.reviewerId !== d.currentUserId && !isGovernanceAdmin(d.currentUserId)) return;
        const emp = d.employees.find((e) => e.id === item.employeeId);
        item.decision = decision;
        item.comment = comment;
        item.decidedAt = nowOf(d).toISOString();
        item.decidedBy = d.currentUserId;
        if (decision === 'modify') item.modifiedPrivileges = modifiedPrivileges;
        const reason = `Access review ${c.id} decision: ${decision}. ${comment}`;
        log(d, { action: 'REVIEW_DECISION', employeeId: item.employeeId, resource: scopeLabel(item, d.databases), databaseId: item.databaseId, previousState: `${item.privileges.join(', ')} via ${item.viaLabel}`, newState: decision === 'keep' ? 'Certified (keep)' : decision === 'revoke' ? 'Revoke' : `Modify → ${modifiedPrivileges?.join(', ')}`, details: `${c.name}: ${comment || 'no comment'}` });
        const a = d.assignments.find((x) => x.id === item.assignmentId);
        if (decision === 'revoke') {
          if (item.origin === 'direct' && a) revoke(d, a, reason);
          else if (emp && item.viaId) removeMembership(d, emp, item.viaId.startsWith('G') ? 'group' : 'role', item.viaId, reason);
        }
        if (decision === 'modify' && modifiedPrivileges?.length) {
          if (item.origin === 'direct' && a) {
            const prev = a.privileges.join(', ');
            a.privileges = sortPrivileges(modifiedPrivileges);
            log(d, { action: 'ACCESS_MODIFIED', employeeId: item.employeeId, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: prev, newState: a.privileges.join(', '), details: reason });
          } else if (emp && item.viaId) {
            removeMembership(d, emp, item.viaId.startsWith('G') ? 'group' : 'role', item.viaId, reason);
            const na = newAssignment(d, { principalType: 'employee', principalId: emp.id, databaseId: item.databaseId, schema: item.schema, table: item.table, privileges: sortPrivileges(modifiedPrivileges), isTemporary: false, source: 'manual', note: `Replaces inherited access via ${item.viaLabel} after review ${c.id}.` });
            log(d, { action: 'ACCESS_GRANTED', employeeId: emp.id, resource: scopeLabel(na, d.databases), databaseId: na.databaseId, previousState: `Inherited via ${item.viaLabel}`, newState: `${na.privileges.join(', ')} (direct)`, details: reason });
          }
        }
        // Close sibling items whose access disappeared with this decision (e.g. a removed group membership).
        if (emp && decision !== 'keep') {
          const eff = computeEffective(emp, d, nowOf(d));
          for (const other of c.items) {
            if (other.decision || other.employeeId !== emp.id) continue;
            const stillHeld = eff.some((e) => e.assignment.id === other.assignmentId && e.origin === other.origin && (e.viaId ?? '') === (other.viaId ?? ''));
            if (!stillHeld) {
              Object.assign(other, { decision: 'revoke' as const, comment: `Closed automatically: access already removed by decision on ${item.id}.`, decidedAt: nowOf(d).toISOString(), decidedBy: d.currentUserId });
            }
          }
        }
        if (c.items.every((i) => i.decision)) {
          c.status = 'Completed';
          notify(d, { title: 'Access review completed', body: `${c.name} is 100% complete.`, severity: 'success', link: '/access-reviews' });
        }
      });
    },

    createCampaign(input: { name: string; description: string; reviewerId: string; employeeIds: string[]; databaseIds: string[] | null; deadlineDays: number }) {
      return mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return '';
        d.seq.campaign += 1;
        const id = `CMP-${String(d.seq.campaign).padStart(3, '0')}`;
        const c: ReviewCampaign = {
          id,
          name: input.name,
          description: input.description,
          reviewerId: input.reviewerId,
          createdAt: nowOf(d).toISOString(),
          deadline: addHoursIso(nowOf(d), input.deadlineDays * 24),
          status: 'Active',
          items: buildCampaignItems(d, input.employeeIds, input.databaseIds, nowOf(d), id),
        };
        d.campaigns.unshift(c);
        log(d, { action: 'REVIEW_CAMPAIGN_CREATED', resource: c.name, previousState: '—', newState: `Active · ${c.items.length} items`, details: `Reviewer: ${nm(d, c.reviewerId)}; deadline ${c.deadline.slice(0, 10)}` });
        notify(d, { title: 'Review campaign assigned', body: `${nm(d, c.reviewerId)} must certify ${c.items.length} permissions in “${c.name}”.`, severity: 'info', link: '/access-reviews' });
        return id;
      });
    },

    activateEmergency(input: EmergencyInput) {
      return mutate((d) => {
        // Break-glass is self-service: employees may only activate it for themselves; admins may act for others.
        if (input.requesterId !== d.currentUserId && !isGovernanceAdmin(d.currentUserId)) return '';
        if (!d.employees.some((e) => e.id === input.requesterId && e.status === 'active') || !d.databases.some((x) => x.id === input.databaseId)) return '';
        if (!/^INC-\d{3,}$/.test(input.incidentRef.trim()) || input.reason.trim().length < 20 || !input.privileges.length) return '';
        if (!(input.durationHours > 0 && input.durationHours <= MAX_BREAK_GLASS_HOURS)) return '';
        if (d.emergencies.some((x) => x.status === 'Active' && x.requesterId === input.requesterId && x.databaseId === input.databaseId)) return '';
        d.seq.emergency += 1;
        const id = `EMG-${String(d.seq.emergency).padStart(3, '0')}`;
        const now = nowOf(d);
        const a = newAssignment(d, { principalType: 'employee', principalId: input.requesterId, databaseId: input.databaseId, schema: input.schema, table: input.table, privileges: sortPrivileges(input.privileges), isTemporary: true, expiresAt: addHoursIso(now, input.durationHours), source: 'emergency', emergencyId: id, grantedBy: input.requesterId });
        const em: EmergencyAccess = {
          id,
          requesterId: input.requesterId,
          databaseId: input.databaseId,
          schema: input.schema,
          privileges: a.privileges,
          reason: input.reason,
          incidentRef: input.incidentRef,
          durationHours: input.durationHours,
          activatedAt: now.toISOString(),
          expiresAt: a.expiresAt!,
          status: 'Active',
          assignmentId: a.id,
          actions: [{ at: now.toISOString(), text: `Break-glass activated by ${nm(d, d.currentUserId)} for ${nm(d, input.requesterId)} — approval bypassed.` }],
          review: { status: 'Pending' },
        };
        d.emergencies.unshift(em);
        log(d, { action: 'EMERGENCY_ACTIVATED', employeeId: input.requesterId, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: 'No access', newState: `${a.privileges.join(', ')} (break-glass, ${input.durationHours}h)`, details: `${id} · ${input.incidentRef}: ${input.reason}` });
        notify(d, { title: 'Break-glass access activated', body: `${nm(d, input.requesterId)} activated emergency ${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)} (${input.incidentRef}).`, severity: 'critical', link: '/emergency-access' });
        return id;
      });
    },

    revokeEmergency(id: string) {
      mutate((d) => {
        const em = d.emergencies.find((x) => x.id === id);
        if (!em || em.status !== 'Active') return;
        if (em.requesterId !== d.currentUserId && !canDecideOnDatabase(d, d.currentUserId, em.databaseId)) return;
        em.status = 'Revoked';
        em.actions.push({ at: nowOf(d).toISOString(), text: `Revoked early by ${nm(d, d.currentUserId)}.` });
        const a = d.assignments.find((x) => x.id === em.assignmentId);
        if (a) revoke(d, a, `Emergency ${em.id} ended early.`, 'EMERGENCY_REVOKED');
        notify(d, { title: 'Post-incident review required', body: `${em.id} (${em.incidentRef}) has ended. Complete the mandatory review.`, severity: 'warning', link: '/emergency-access' });
      });
    },

    logEmergencyAction(id: string, text: string) {
      mutate((d) => {
        const em = d.emergencies.find((x) => x.id === id);
        if (!em || em.status !== 'Active') return;
        if (em.requesterId !== d.currentUserId && !isGovernanceAdmin(d.currentUserId)) return;
        em.actions.push({ at: nowOf(d).toISOString(), text });
        // Break-glass sessions must record every action in the audit trail, not only on the session.
        log(d, { action: 'EMERGENCY_ACTION_LOGGED', employeeId: em.requesterId, resource: `${em.id} · ${em.incidentRef}`, databaseId: em.databaseId, previousState: 'Break-glass active', newState: 'Action recorded', details: text });
      });
    },

    completeEmergencyReview(id: string, outcome: 'Justified' | 'Not justified' | 'Needs follow-up', notes: string) {
      mutate((d) => {
        const em = d.emergencies.find((x) => x.id === id);
        if (!em || em.review.status === 'Completed') return;
        if (decisionBlockReason(d, d.currentUserId, em.requesterId, em.databaseId, 'break-glass session')) return;
        em.review = { status: 'Completed', reviewerId: d.currentUserId, completedAt: nowOf(d).toISOString(), outcome, notes };
        em.actions.push({ at: nowOf(d).toISOString(), text: `Post-incident review completed: ${outcome}.` });
        log(d, { action: 'EMERGENCY_REVIEWED', employeeId: em.requesterId, resource: `${em.id} · ${em.incidentRef}`, databaseId: em.databaseId, previousState: 'Review pending', newState: `Reviewed: ${outcome}`, details: notes });
      });
    },

    onboardEmployee(input: JoinerInput) {
      return mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return '';
        d.seq.employee += 1;
        const id = `E${String(d.seq.employee).padStart(3, '0')}`;
        const now = nowOf(d).toISOString();
        const emp: Employee = { id, name: input.name, email: input.email, title: input.title, departmentId: input.departmentId, managerId: input.managerId, location: input.location, status: 'active', accountType: 'human', hireDate: now, groupIds: [], roleIds: [], activity: { lastLoginAt: null, loginCount30d: 0, offHoursSessions30d: 0, rowsRead30d: 0, failedLogins30d: 0 } };
        d.employees.push(emp);
        log(d, { action: 'EMPLOYEE_ONBOARDED', employeeId: id, resource: emp.name, previousState: '—', newState: `${emp.title} · ${d.departments.find((x) => x.id === emp.departmentId)?.name}`, details: `Joiner workflow completed with ${input.groupIds.length} baseline group(s).` });
        for (const g of input.groupIds) addMembership(d, emp, 'group', g, 'Joiner baseline access.');
        // Treat the joiner as having just signed in so they are not instantly "dormant".
        emp.activity.lastLoginAt = now;
        return id;
      });
    },

    transferEmployee(input: MoverInput) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const emp = d.employees.find((e) => e.id === input.employeeId);
        if (!emp) return;
        const prevDept = d.departments.find((x) => x.id === emp.departmentId)?.name;
        const prev = `${prevDept} · ${emp.title}`;
        emp.departmentId = input.departmentId;
        emp.title = input.title;
        emp.managerId = input.managerId;
        const reason = `Mover workflow: transfer from ${prevDept}.`;
        for (const g of input.removeGroupIds) removeMembership(d, emp, 'group', g, reason);
        for (const g of input.addGroupIds) addMembership(d, emp, 'group', g, reason);
        for (const aid of input.revokeAssignmentIds) {
          const a = d.assignments.find((x) => x.id === aid);
          if (a) revoke(d, a, reason);
        }
        log(d, { action: 'EMPLOYEE_TRANSFERRED', employeeId: emp.id, resource: emp.name, previousState: prev, newState: `${d.departments.find((x) => x.id === emp.departmentId)?.name} · ${emp.title}`, details: `${input.removeGroupIds.length} group(s) removed, ${input.addGroupIds.length} added, ${input.revokeAssignmentIds.length} direct grant(s) revoked.` });
      });
    },

    offboardEmployee(employeeId: string) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const emp = d.employees.find((e) => e.id === employeeId);
        if (!emp) return;
        const prev = emp.status;
        deprovision(d, emp, 'Leaver workflow.');
        emp.status = 'terminated';
        emp.terminationDate = emp.terminationDate ?? nowOf(d).toISOString();
        if (!emp.title.includes('(former)')) emp.title = `${emp.title} (former)`;
        log(d, { action: 'EMPLOYEE_DEACTIVATED', employeeId: emp.id, resource: emp.name, previousState: prev, newState: 'terminated · all access revoked', details: 'Leaver workflow completed. All memberships removed and direct grants revoked.' });
      });
    },

    setEmployeeStatus(employeeId: string, status: 'active' | 'suspended') {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const emp = d.employees.find((e) => e.id === employeeId);
        if (!emp || emp.status === 'terminated' || emp.status === status) return;
        const prev = emp.status;
        emp.status = status;
        if (status === 'active') emp.activity.lastLoginAt = nowOf(d).toISOString();
        log(d, { action: status === 'suspended' ? 'EMPLOYEE_SUSPENDED' : 'ACCESS_MODIFIED', employeeId: emp.id, resource: emp.name, previousState: prev, newState: status, details: status === 'active' ? 'Account reinstated after manager confirmation.' : 'Account suspended.' });
      });
    },

    changeMembership(employeeId: string, kind: 'group' | 'role', id: string, add: boolean, reason: string) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const emp = d.employees.find((e) => e.id === employeeId);
        if (!emp) return;
        if (add) addMembership(d, emp, kind, id, reason);
        else removeMembership(d, emp, kind, id, reason);
      });
    },

    applyRecommendation(rec: Recommendation) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        const a = d.assignments.find((x) => x.id === rec.assignmentId);
        if (!a || !isAssignmentActive(a, nowOf(d))) return;
        const reason = `Least-privilege recommendation ${rec.id}: ${rec.title}.`;
        if (!rec.recommended || rec.recommended.privileges.length === 0) revoke(d, a, reason);
        else {
          const prev = `${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)}`;
          a.privileges = sortPrivileges(rec.recommended.privileges);
          a.schema = rec.recommended.scope.schema;
          a.table = rec.recommended.scope.table;
          log(d, { action: 'ACCESS_MODIFIED', employeeId: rec.employeeId, resource: scopeLabel(a, d.databases), databaseId: a.databaseId, previousState: prev, newState: `${a.privileges.join(', ')} on ${scopeLabel(a, d.databases)}`, details: reason });
        }
        log(d, { action: 'RECOMMENDATION_APPLIED', employeeId: rec.employeeId, resource: scopeLabel(rec.current.scope, d.databases), databaseId: a.databaseId, previousState: rec.current.privileges.join(', '), newState: rec.recommended ? rec.recommended.privileges.join(', ') : 'Removed', details: rec.reason });
        d.dismissedRecommendations.push(rec.id);
      });
    },

    dismissRecommendation(id: string) {
      mutate((d) => {
        if (!isGovernanceAdmin(d.currentUserId)) return;
        d.dismissedRecommendations.push(id);
      });
    },

    setCurrentUser(id: string) {
      mutate((d) => {
        const prev = d.currentUserId;
        d.currentUserId = id;
        log(d, { actorId: id, action: 'SETTINGS_CHANGED', resource: 'Active persona', previousState: nm(d, prev), newState: nm(d, id), details: 'Demo persona switched.' });
      });
    },

    markNotificationRead(id: string) {
      mutate((d) => {
        const n = d.notifications.find((x) => x.id === id);
        if (n) n.read = true;
      });
    },

    markAllNotificationsRead() {
      mutate((d) => {
        d.notifications.forEach((n) => (n.read = true));
      });
    },
  };
}

export type Actions = ApiActions;

// second_factor: the password was accepted but the session still needs its TOTP code (or MFA set-up).
export type AuthStatus = 'loading' | 'anonymous' | 'second_factor' | 'ready' | 'unavailable';

export interface AuthState {
  status: AuthStatus;
  me: Me | null;
  /** Message shown on the sign-in page (e.g. session expired) or the unavailable screen. */
  notice: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  retry: () => void;
}

interface StoreValue {
  state: AppState;
  now: Date;
  actions: Actions;
  auth: AuthState;
  /** When the snapshot was last loaded from the server. */
  syncedAt: Date | null;
  refresh: () => Promise<void>;
}

const EMPTY_STATE: AppState = {
  version: STATE_VERSION, currentUserId: '', timeOffsetMs: 0,
  seq: { event: 0, request: 0, assignment: 0, risk: 0, emergency: 0, notification: 0, campaign: 0, employee: 0 },
  departments: [], employees: [], groups: [], roles: [], databases: [], assignments: [], requests: [], findings: [], campaigns: [], emergencies: [],
  audit: [], notifications: [], activity: [], dismissedRecommendations: [],
};

const POLL_MS = 15_000;
const StoreContext = createContext<StoreValue | null>(null);

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const { toast, clearToasts } = useUi();
  const [state, setState] = useState<AppState>(EMPTY_STATE);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const statusRef = useRef(status);
  statusRef.current = status;

  const loadState = useCallback(async () => {
    const s = await api.get<AppState>('/state');
    setState(s);
    setSyncedAt(new Date());
    setClock(Date.now());
  }, []);

  const bootstrap = useCallback(async () => {
    setStatus('loading');
    try {
      const who = await authApi.me();
      setMe(who);
      setIdentity({ employeeId: who.employee_id, appRole: who.app_role, permissions: who.permissions ?? [] });
      if (who.mfa_state !== 'ok') {
        setStatus('second_factor');
        return;
      }
      await loadState();
      setStatus('ready');
    } catch (e) {
      if (e instanceof ApiError && e.isAuth) {
        setStatus('anonymous');
      } else {
        setNotice(e instanceof Error ? e.message : 'The PRIVEX server is unavailable.');
        setStatus('unavailable');
      }
    }
  }, [loadState]);

  useEffect(() => {
    // The prototype kept all data and a fake session flag in LocalStorage; drop them so no stale
    // copy of governance data lingers in the browser.
    try {
      localStorage.removeItem('privex.state');
      localStorage.removeItem('privex.session');
    } catch {
      /* storage unavailable */
    }
    void bootstrap();
  }, [bootstrap]);

  // Any 401 from the API (expired or revoked session) returns the user to the sign-in page.
  useEffect(
    () =>
      onUnauthorized(() => {
        if (statusRef.current !== 'ready') return;
        setMe(null);
        setIdentity(null);
        setState(EMPTY_STATE);
        clearToasts();
        setNotice('Your session has ended. Sign in again to continue.');
        setStatus('anonymous');
      }),
    [clearToasts],
  );

  const refresh = useCallback(async () => {
    if (statusRef.current !== 'ready') return;
    try {
      await loadState();
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) toast('error', 'Connection lost', 'Showing the last data received. PRIVEX will retry automatically.');
    }
  }, [loadState, toast]);

  // Multi-user synchronisation: poll while visible, and refresh when the tab regains focus.
  useEffect(() => {
    if (status !== 'ready') return;
    const t = setInterval(() => {
      setClock(Date.now());
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [status, refresh]);

  const call = useCallback<Parameters<typeof createApiActions>[0]>(
    async (label, fn) => {
      try {
        const result = await fn();
        await refresh();
        return result;
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.isAuth) return null; // handled by onUnauthorized
          const detail = e.details?.map((d) => (d.field ? `${d.field}: ${d.message}` : d.message)).join('; ');
          toast(e.status === 409 ? 'warning' : 'error', e.status === 403 ? 'Not allowed' : `${label} failed`, detail ? `${e.message} ${detail}` : e.message);
          if (e.status === 409) await refresh(); // someone else changed it — show the latest state
        } else {
          toast('error', `${label} failed`, 'Unexpected error.');
        }
        return null;
      }
    },
    [refresh, toast],
  );

  const actions = useMemo(() => createApiActions(call), [call]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const who = await authApi.login(email, password); // throws ApiError for the form to display
      setMe(who);
      setIdentity({ employeeId: who.employee_id, appRole: who.app_role, permissions: who.permissions ?? [] });
      setNotice(null);
      if (who.mfa_state !== 'ok') {
        setStatus('second_factor');
        return;
      }
      await loadState();
      setStatus('ready');
    },
    [loadState],
  );

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      /* the session may already be gone */
    }
    setMe(null);
    setIdentity(null);
    setState(EMPTY_STATE);
    clearToasts();
    setNotice(null);
    setStatus('anonymous');
  }, [clearToasts]);

  const authValue = useMemo<AuthState>(() => ({ status, me, notice, signIn, signOut, retry: () => void bootstrap() }), [status, me, notice, signIn, signOut, bootstrap]);
  const now = useMemo(() => new Date(clock + state.timeOffsetMs), [clock, state.timeOffsetMs]);
  const value = useMemo(() => ({ state, now, actions, auth: authValue, syncedAt, refresh }), [state, now, actions, authValue, syncedAt, refresh]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within AppStoreProvider');
  return ctx;
}

/** Exported for the headless verification suite (scripts/verify.ts). */
export { finalize as finalizeDraft };
