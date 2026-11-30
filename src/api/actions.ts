// Server-backed versions of the store actions. Names and arguments match the original AppStore so
// pages change as little as possible, but every action is now a request the server authorises.
// Each action resolves to its result on success, or to null after the error has been reported
// (the caller simply stops: no optimistic UI, nothing claims success that the server refused).

import type { FindingStatus, Privilege, ReviewDecision } from '../types';
import type { Recommendation } from '../services/recommendations';
import type { EmergencyInput, JoinerInput, MoverInput, RequestInput } from '../context/AppStore';
import { api } from './client';

export type Call = <T>(label: string, fn: () => Promise<T>) => Promise<T | null>;

export function createApiActions(call: Call) {
  const ok = () => true as const;
  return {
    submitRequest: (i: RequestInput) =>
      call('Submit request', () =>
        api.post<{ id: string }>('/requests', {
          requester_id: i.requesterId, database_id: i.databaseId, schema_name: i.schema || null, table_name: i.table || null, privileges: i.privileges,
          duration_hours: i.durationHours, justification: i.justification, ticket_ref: i.ticketRef || null,
        }).then((r) => r.id),
      ),
    cancelRequest: (id: string) => call('Cancel request', () => api.post(`/requests/${encodeURIComponent(id)}/cancel`).then(ok)),
    decideRequest: (id: string, approve: boolean, comment: string, durationHours?: number | null) =>
      call(approve ? 'Approve request' : 'Reject request', () =>
        api.post<{ grantId: string | null }>(`/requests/${encodeURIComponent(id)}/decision`, { approve, comment, override_duration: durationHours !== undefined, duration_hours: durationHours ?? null }),
      ),
    revokeAssignment: (id: string, reason: string) => call('Revoke access', () => api.post(`/grants/${encodeURIComponent(id)}/revoke`, { reason }).then(ok)),
    modifyAssignment: (id: string, privileges: Privilege[], reason: string, scope?: { schema?: string; table?: string }) =>
      call('Modify access', () => api.post(`/grants/${encodeURIComponent(id)}/modify`, { privileges, reason, schema_name: scope?.schema ?? null, table_name: scope?.table ?? null }).then(ok)),
    requestExtension: (assignmentId: string, hours: number, reason: string) =>
      call('Request extension', () => api.post(`/grants/${encodeURIComponent(assignmentId)}/extensions`, { hours, reason }).then(ok)),
    decideExtension: (_assignmentId: string, extId: string, approve: boolean) =>
      call(approve ? 'Approve extension' : 'Reject extension', () => api.post(`/extensions/${encodeURIComponent(extId)}/decision`, { approve }).then(ok)),
    setTimeOffset: (ms: number) => call('Adjust demo clock', () => api.put('/system/demo-clock', { offset_hours: Math.max(0, Math.round(ms / 3_600_000)) }).then(ok)),
    updateFindingStatus: (id: string, status: FindingStatus, note: string) =>
      call('Update finding', () => api.post(`/risks/${encodeURIComponent(id)}/status`, { status, note }).then(ok)),
    addFindingNote: (id: string, text: string) => call('Add note', () => api.post(`/risks/${encodeURIComponent(id)}/notes`, { text }).then(ok)),
    remediateFinding: (id: string, optionId: string) => call('Apply remediation', () => api.post(`/risks/${encodeURIComponent(id)}/remediate`, { option_id: optionId }).then(ok)),
    runScan: () => call('Run detection scan', () => api.post<{ created: number; autoResolved: number; reopened: number; open: number }>('/risks/scan')),
    reviewDecision: (campaignId: string, itemId: string, decision: ReviewDecision, comment: string, modifiedPrivileges?: Privilege[]) =>
      call('Record review decision', () =>
        api.post(`/reviews/${encodeURIComponent(campaignId)}/items/${encodeURIComponent(itemId)}/decision`, { decision, comment, modified_privileges: modifiedPrivileges ?? null }).then(ok),
      ),
    createCampaign: (i: { name: string; description: string; reviewerId: string; employeeIds: string[]; databaseIds: string[] | null; deadlineDays: number }) =>
      call('Create review campaign', () =>
        api.post<{ id: string }>('/reviews', { name: i.name, description: i.description, reviewer_id: i.reviewerId, employee_ids: i.employeeIds, database_ids: i.databaseIds, deadline_days: i.deadlineDays }).then((r) => r.id),
      ),
    activateEmergency: (i: EmergencyInput) =>
      call('Open emergency access', () =>
        api.post<{ id: string; status: string; activationMode: string; expiresAt: string | null }>('/emergency', {
          requester_id: i.requesterId, database_id: i.databaseId, schema_name: i.schema || null, privileges: i.privileges, reason: i.reason, incident_ref: i.incidentRef, duration_hours: i.durationHours,
        }),
      ),
    decideEmergency: (id: string, approve: boolean, comment: string) =>
      call(approve ? 'Approve emergency access' : 'Reject emergency access', () => api.post(`/emergency/${encodeURIComponent(id)}/decision`, { approve, comment }).then(ok)),
    revokeEmergency: (id: string) => call('End emergency session', () => api.post(`/emergency/${encodeURIComponent(id)}/revoke`).then(ok)),
    logEmergencyAction: (id: string, text: string) => call('Record action', () => api.post(`/emergency/${encodeURIComponent(id)}/actions`, { text }).then(ok)),
    completeEmergencyReview: (id: string, outcome: 'Justified' | 'Not justified' | 'Needs follow-up', notes: string) =>
      call('Complete review', () => api.post(`/emergency/${encodeURIComponent(id)}/review`, { outcome, notes }).then(ok)),
    onboardEmployee: (i: JoinerInput) =>
      call('Onboard employee', () =>
        api.post<{ id: string }>('/people', { name: i.name, email: i.email, title: i.title, department_id: i.departmentId, manager_id: i.managerId, location: i.location, group_ids: i.groupIds }).then((r) => r.id),
      ),
    transferEmployee: (i: MoverInput) =>
      call('Transfer employee', () =>
        api.post(`/people/${encodeURIComponent(i.employeeId)}/transfer`, {
          department_id: i.departmentId, title: i.title, manager_id: i.managerId, remove_group_ids: i.removeGroupIds, add_group_ids: i.addGroupIds, revoke_grant_ids: i.revokeAssignmentIds,
        }).then(ok),
      ),
    offboardEmployee: (id: string) => call('Run leaver workflow', () => api.post(`/people/${encodeURIComponent(id)}/offboard`).then(ok)),
    setEmployeeStatus: (id: string, status: 'active' | 'suspended') => call('Change status', () => api.put(`/people/${encodeURIComponent(id)}/status`, { status }).then(ok)),
    changeMembership: (employeeId: string, kind: 'group' | 'role', id: string, add: boolean, reason: string) =>
      call('Change membership', () => api.post(`/people/${encodeURIComponent(employeeId)}/memberships`, { kind, target_id: id, add, reason }).then(ok)),
    applyRecommendation: (rec: Recommendation) => call('Apply recommendation', () => api.post(`/recommendations/${encodeURIComponent(rec.id)}/apply`).then(ok)),
    dismissRecommendation: (id: string) => call('Dismiss recommendation', () => api.post(`/recommendations/${encodeURIComponent(id)}/dismiss`).then(ok)),
    markNotificationRead: (id: string) => call('Mark notification read', () => api.post(`/notifications/${encodeURIComponent(id)}/read`).then(ok)),
    markAllNotificationsRead: () => call('Mark all read', () => api.post('/notifications/read-all').then(ok)),
  };
}

export type ApiActions = ReturnType<typeof createApiActions>;
