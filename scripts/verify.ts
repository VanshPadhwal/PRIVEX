// PRIVEX headless verification suite — exercises business logic without a browser.
// Run: npm run verify
import { createSeedState } from '../src/data/mock/seed';
import { createActions, finalizeDraft, isWellFormedState } from '../src/context/AppStore';
import { computeEffective, aggregate, whoCanAccess, diffAccess, withMemberships } from '../src/services/permissions';
import { explainPermission } from '../src/services/explainer';
import { generateRecommendations } from '../src/services/recommendations';
import { answer } from '../src/services/assistant';
import { buildReport, REPORT_LIST, resolveReportId } from '../src/services/reports';
import { toCsv } from '../src/utils/csv';
import { safeInternalPath } from '../src/utils/format';
import { simNow } from '../src/utils/time';
import { nativeGrant } from '../src/services/engines';
import { hasPermission, isGovernanceAdmin, setIdentity } from '../src/services/authz';
import { APP_ROLES, roleLabel } from '../src/services/roles';
import { RISK_TYPE_LABEL } from '../src/services/risk';
import type { AppState } from '../src/types';

let state: AppState = createSeedState();
const mutate = <T,>(fn: (d: AppState) => T): T => {
  const d = structuredClone(state);
  const r = fn(d);
  finalizeDraft(d);
  state = d;
  return r;
};
const actions = createActions(mutate);
const now = () => simNow(state.timeOffsetMs);
let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, info?: unknown) => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); } else { fail++; console.log(`  FAIL  ${name}`, info ?? ''); }
};
const section = (s: string) => console.log(`\n== ${s}`);
const emp = (id: string) => state.employees.find((e) => e.id === id)!;
const isOpen = (s: string) => s === 'Open' || s === 'Investigating';

section('Seed data integrity');
check('20 employees', state.employees.length === 20);
check('5 departments', state.departments.length === 5);
check('8 databases', state.databases.length === 8);
check('5 engines', new Set(state.databases.map((d) => d.engine)).size === 5);
check('15 roles', state.roles.length === 15);
check('10 groups', state.groups.length === 10);
check('>= 30 permission assignments', state.assignments.length >= 30, state.assignments.length);
check('10 access requests', state.requests.length === 10);
check('>= 8 risk findings', state.findings.length >= 8, state.findings.length);
check('all 9 risk types detected', new Set(state.findings.map((f) => f.type)).size === 9, [...new Set(state.findings.map((f) => f.type))]);
check('>= 15 audit events', state.audit.length >= 15, state.audit.length);
const ids = new Set(state.employees.map((e) => e.id));
check('all assignment principals resolve', state.assignments.every((a) => (a.principalType === 'employee' ? ids.has(a.principalId) : a.principalType === 'group' ? state.groups.some((g) => g.id === a.principalId) : state.roles.some((r) => r.id === a.principalId))));
check('all scopes resolve to catalogue', state.assignments.every((a) => {
  const db = state.databases.find((d) => d.id === a.databaseId);
  if (!db) return false;
  if (!a.schema) return true;
  const s = db.schemas.find((x) => x.name === a.schema);
  return !!s && (!a.table || s.tables.some((t) => t.name === a.table));
}));
check('all request statuses present', ['Pending', 'Approved', 'Rejected', 'Expired', 'Cancelled'].every((s) => state.requests.some((r) => r.status === s)));
check('every manager / owner reference resolves', state.employees.every((e) => !e.managerId || ids.has(e.managerId)) && state.databases.every((d) => ids.has(d.ownerId)));

section('Permission inheritance & effective access');
const rahul = emp('E003');
const eff = computeEffective(rahul, state, now());
check('Rahul → Engineering Team → Developer → core_banking_app_rw → core_banking_readonly', eff.some((e) => e.path.map((p) => p.label).join('>') === 'Rahul Sharma>Engineering Team>Developer>core_banking_app_rw>core_banking_readonly'));
check('Rahul has a direct grant (DELETE on customers)', eff.some((e) => e.origin === 'direct' && e.privileges.includes('DELETE')));
check('Rahul has inherited grants', eff.some((e) => e.origin !== 'direct'));
const salary = whoCanAccess(state, { databaseId: 'DB03', schema: 'dbo', table: 'salary_records' }, now());
check('salary_records reachable by Divya, Sanjay, Kavya, Meera', ['E008', 'E013', 'E014', 'E004'].every((id) => salary.some((h) => h.employee.id === id)), salary.map((h) => h.employee.name));
const expl = explainPermission(['SELECT', 'UPDATE'], { databaseId: 'DB01', schema: 'public', table: 'customers' }, state.databases);
check('explainer: SELECT, UPDATE on customers', expl.startsWith('This user can view customer records and modify existing entries.') && expl.includes('cannot'), expl);
const d = diffAccess(eff, computeEffective(withMemberships(rahul, { removeGroups: ['G01'] }), state, now()), state.databases);
check('impact preview: removing Engineering Team removes access', d.removedTables.length > 0 || d.reduced.length > 0);
check('cycle-safe role resolution', (() => {
  const s = structuredClone(state);
  s.roles.find((r) => r.id === 'R03')!.parentRoleIds.push('R01');
  return computeEffective(rahul, s, now()).length > 0;
})());
check('Oracle schema grant expands per table', nativeGrant(state.databases[1]!, ['SELECT'], { databaseId: 'DB02', schema: 'PAYMENTS' }, 'x').split('\n').length === 3);

section('Request → approval → grant → audit');
const auditBefore = state.audit.length;
const rid = actions.submitRequest({ requesterId: 'E006', databaseId: 'DB05', schema: 'crm', table: 'contacts', privileges: ['SELECT'], durationHours: 24, justification: 'Verification suite test request for QA.' });
check('request created Pending', state.requests.find((r) => r.id === rid)?.status === 'Pending');
const aid = actions.decideRequest(rid, true, 'ok', 24)!;
const grant = state.assignments.find((a) => a.id === aid);
check('approval creates active temporary grant', grant?.status === 'active' && grant.isTemporary && !!grant.expiresAt);
check('audit: submit, approve, grant', ['REQUEST_SUBMITTED', 'REQUEST_APPROVED', 'ACCESS_GRANTED'].every((a) => state.audit.slice(auditBefore).some((e) => e.action === a)));
check('Sneha now effectively holds the grant', computeEffective(emp('E006'), state, now()).some((e) => e.assignment.id === aid));
const rid2 = actions.submitRequest({ requesterId: 'E018', databaseId: 'DB03', schema: 'dbo', table: 'bank_details', privileges: ['SELECT'], durationHours: 4, justification: 'Second test request that will be rejected.' });
actions.decideRequest(rid2, false, 'No business need');
check('rejection recorded', state.requests.find((r) => r.id === rid2)?.status === 'Rejected' && state.audit.some((e) => e.action === 'REQUEST_REJECTED' && e.details.includes(rid2)));
const rid3 = actions.submitRequest({ requesterId: 'E003', databaseId: 'DB06', schema: 'marts', privileges: ['SELECT'], durationHours: 4, justification: 'Third test request that will be cancelled.' });
actions.cancelRequest(rid3);
check('cancellation recorded', state.requests.find((r) => r.id === rid3)?.status === 'Cancelled');

section('Temporary access lifecycle (time simulation)');
check('A27 expiry warning issued (< 24h left)', state.assignments.find((a) => a.id === 'A27')!.expiryWarned === true && state.audit.some((e) => e.action === 'EXPIRY_WARNING' && e.details.includes('A27')));
actions.requestExtension('A28', 24, 'Need one more day for verification.');
const ext = state.assignments.find((a) => a.id === 'A28')!.extensions.find((x) => x.status === 'Pending')!;
const prevExp = state.assignments.find((a) => a.id === 'A28')!.expiresAt!;
actions.decideExtension('A28', ext.id, true);
check('extension pushes expiry by 24h', new Date(state.assignments.find((a) => a.id === 'A28')!.expiresAt!).getTime() - new Date(prevExp).getTime() === 24 * 3_600_000);
actions.setTimeOffset(25 * 3_600_000);
check('A27 expired after +25h', state.assignments.find((a) => a.id === 'A27')!.status === 'expired');
check('ACCESS_EXPIRED audit event', state.audit.some((e) => e.action === 'ACCESS_EXPIRED' && e.details.includes('A27')));
check('approved 24h grant expired too', state.assignments.find((a) => a.id === aid)!.status === 'expired');
actions.setTimeOffset(8 * 86_400_000);
check('pending requests past the 7-day SLA expire', ['REQ-1001', 'REQ-1002'].every((id) => state.requests.find((r) => r.id === id)!.status === 'Expired'));
actions.setTimeOffset(25 * 3_600_000);

section('Risk remediation');
const former = state.findings.find((f) => f.type === 'former_employee')!;
const openBefore = state.findings.filter((f) => isOpen(f.status)).length;
check('remediate former employee', actions.remediateFinding(former.id, 'leaver') === true);
check('finding marked Remediated', state.findings.find((f) => f.id === former.id)!.status === 'Remediated');
check('Suresh has no effective access', computeEffective(emp('E019'), state, now()).length === 0);
check('open-finding count decreased', state.findings.filter((f) => isOpen(f.status)).length < openBefore);
const sod = state.findings.find((f) => f.type === 'conflicting_permissions' && f.employeeId === 'E011')!;
actions.remediateFinding(sod.id, 'rm-G07');
check('SoD: Amit removed from Payment Approvers', !emp('E011').groupIds.includes('G07'));
check('SoD finding remediated', state.findings.find((f) => f.id === sod.id)!.status === 'Remediated');

section('Least-privilege recommendations');
const recs = generateRecommendations(state, now());
check('recommendations generated', recs.length >= 3, recs.map((r) => r.id));
const narrow = recs.find((r) => r.kind === 'narrow_scope');
check('narrow-scope recommendation present', !!narrow);
if (narrow) actions.applyRecommendation(narrow);
check('narrowing auto-resolves sensitive exposure', state.findings.filter((f) => f.type === 'sensitive_exposure').every((f) => f.status === 'Remediated'));

section('Joiner / Mover / Leaver');
const newId = actions.onboardEmployee({ name: 'Isha Banerjee', email: 'isha@veridian.example', title: 'Backend Developer', departmentId: 'ENG', managerId: 'E002', location: 'Pune', groupIds: ['G01'] });
check('joiner created with baseline access', computeEffective(emp(newId), state, now()).length > 0);
actions.transferEmployee({ employeeId: 'E012', departmentId: 'DATA', title: 'Data Analyst', managerId: 'E007', removeGroupIds: ['G06'], addGroupIds: ['G04'], revokeAssignmentIds: [] });
const neha = emp('E012');
check('mover: department & groups updated', neha.departmentId === 'DATA' && neha.groupIds.includes('G04') && !neha.groupIds.includes('G06'));
check('EMPLOYEE_TRANSFERRED audited', state.audit.some((e) => e.action === 'EMPLOYEE_TRANSFERRED' && e.employeeId === 'E012' && e.actorId === 'E001'));
actions.offboardEmployee('E015');
check('leaver: terminated with zero access', emp('E015').status === 'terminated' && computeEffective(emp('E015'), state, now()).length === 0);
check('leaver: dormant finding auto-resolved', state.findings.filter((f) => f.type === 'dormant_account' && f.employeeId === 'E015').every((f) => f.status === 'Remediated'));

section('Emergency access');
const emg = actions.activateEmergency({ requesterId: 'E005', databaseId: 'DB01', schema: 'public', privileges: ['SELECT', 'UPDATE'], reason: 'Verification: production incident break-glass.', incidentRef: 'INC-9001', durationHours: 2 });
const em = state.emergencies.find((e) => e.id === emg)!;
check('emergency active with grant', em.status === 'Active' && state.assignments.find((a) => a.id === em.assignmentId)!.status === 'active');
check('EMERGENCY_ACTIVATED audited', state.audit.some((e) => e.action === 'EMERGENCY_ACTIVATED' && e.details.includes(emg)));
check('2h grant is not expiry-warned at activation', state.assignments.find((a) => a.id === em.assignmentId)!.expiryWarned !== true);
actions.revokeEmergency(emg);
check('emergency revoked', state.emergencies.find((e) => e.id === emg)!.status === 'Revoked');
actions.completeEmergencyReview(emg, 'Justified', 'Verified actions matched incident scope.');
check('post-incident review completed + audited', state.emergencies.find((e) => e.id === emg)!.review.status === 'Completed' && state.audit.some((e) => e.action === 'EMERGENCY_REVIEWED'));

section('Access reviews');
const c = state.campaigns[0]!;
const item = c.items.find((i) => !i.decision && i.origin === 'direct') ?? c.items.find((i) => !i.decision)!;
actions.reviewDecision(c.id, item.id, 'revoke', 'Not required');
check('review decision recorded', state.campaigns[0]!.items.find((i) => i.id === item.id)!.decision === 'revoke');
check('revocation applied to the grant', item.origin !== 'direct' || state.assignments.find((a) => a.id === item.assignmentId)!.status === 'revoked');
check('REVIEW_DECISION audited', state.audit.some((e) => e.action === 'REVIEW_DECISION'));
const cid = actions.createCampaign({ name: 'Verification campaign', description: 'x', reviewerId: 'E010', employeeIds: ['E010'], databaseIds: null, deadlineDays: 7 });
check('campaign created with items', (state.campaigns.find((x) => x.id === cid)?.items.length ?? 0) > 0);

section('Authorisation (QA regression)');
const pendingId = actions.submitRequest({ requesterId: 'E006', databaseId: 'DB01', schema: 'public', table: 'accounts', privileges: ['SELECT'], durationHours: 24, justification: 'Authorisation regression test request.' });
actions.setCurrentUser('E003'); // ordinary employee, not the DB01 owner
actions.decideRequest(pendingId, true, 'should be blocked');
check('employee cannot approve a request on a database they do not own', state.requests.find((r) => r.id === pendingId)!.status === 'Pending');
check('employee cannot remediate a risk finding', actions.remediateFinding(state.findings.find((f) => f.status === 'Open')?.id ?? 'none', 'revoke') === false);
const rohanGroupsBefore = emp('E009').groupIds.join();
actions.changeMembership('E009', 'group', 'G04', false, 'should be blocked');
check('employee cannot change memberships', emp('E009').groupIds.join() === rohanGroupsBefore);
actions.setCurrentUser('E002'); // VP Engineering owns core-banking-prod (DB01)
actions.decideRequest(pendingId, true, 'Owner approval');
check('data owner can approve requests on their database', state.requests.find((r) => r.id === pendingId)!.status === 'Approved');
const selfReq = actions.submitRequest({ requesterId: 'E002', databaseId: 'DB01', schema: 'public', table: 'customers', privileges: ['SELECT'], durationHours: 4, justification: 'Self-approval regression test.' });
actions.decideRequest(selfReq, true, 'self');
check('nobody can approve their own request', state.requests.find((r) => r.id === selfReq)!.status === 'Pending');
actions.setCurrentUser('E001');

section('Emergency action auditing & review hygiene (QA regression)');
const emg2 = actions.activateEmergency({ requesterId: 'E004', databaseId: 'DB01', schema: 'public', privileges: ['SELECT'], reason: 'QA regression: logging emergency actions.', incidentRef: 'INC-9002', durationHours: 2 });
actions.logEmergencyAction(emg2, 'SELECT count(*) FROM public.accounts');
check('logged break-glass action appears in the audit trail', state.audit.some((e) => e.action === 'EMERGENCY_ACTION_LOGGED' && e.details.includes('public.accounts')));
const camp = actions.createCampaign({ name: 'QA stale-items campaign', description: 'x', reviewerId: 'E001', employeeIds: ['E003'], databaseIds: null, deadlineDays: 7 });
const cItems = () => state.campaigns.find((c) => c.id === camp)!.items;
const viaG01 = cItems().filter((i) => i.viaId === 'G01');
actions.reviewDecision(camp, viaG01[0]!.id, 'revoke', 'Remove Engineering Team');
check('sibling items from the removed membership are closed automatically', viaG01.length > 1 && viaG01.every((i) => cItems().find((x) => x.id === i.id)!.decision === 'revoke'));
check('items from other paths stay pending', cItems().some((i) => i.viaId !== 'G01' && !i.decision));

section('Final QA security regressions');
{
  // Employee persona attempts actions on other people's behalf.
  actions.setCurrentUser('E001');
  const sneha = actions.submitRequest({ requesterId: 'E006', databaseId: 'DB05', schema: 'crm', table: 'tickets', privileges: ['SELECT'], durationHours: 24, justification: 'Final QA: request owned by Sneha.' });
  actions.setCurrentUser('E003');
  actions.cancelRequest(sneha);
  check('employee cannot cancel another person\'s request', state.requests.find((r) => r.id === sneha)!.status === 'Pending');
  check('employee cannot file a request in someone else\'s name', actions.submitRequest({ requesterId: 'E018', databaseId: 'DB05', schema: 'crm', privileges: ['SELECT'], durationHours: 24, justification: 'Final QA: impersonated request.' }) === '');
  check('store rejects invalid requests (short justification)', actions.submitRequest({ requesterId: 'E003', databaseId: 'DB05', schema: 'crm', privileges: ['SELECT'], durationHours: 24, justification: 'too short' }) === '');
  check('store enforces the 72h limit on ADMIN requests', actions.submitRequest({ requesterId: 'E003', databaseId: 'DB08', privileges: ['ADMIN'], durationHours: null, justification: 'Final QA: permanent admin should be refused.' }) === '');
  check('employee cannot grant break-glass to another employee', actions.activateEmergency({ requesterId: 'E018', databaseId: 'DB02', privileges: ['ADMIN'], reason: 'Final QA: privilege escalation attempt for a colleague.', incidentRef: 'INC-7777', durationHours: 2 }) === '');
  check('break-glass longer than 8 hours is refused', actions.activateEmergency({ requesterId: 'E003', databaseId: 'DB02', privileges: ['SELECT'], reason: 'Final QA: overlong break-glass session request.', incidentRef: 'INC-7778', durationHours: 48 }) === '');
  check('break-glass without a valid incident reference is refused', actions.activateEmergency({ requesterId: 'E003', databaseId: 'DB02', privileges: ['SELECT'], reason: 'Final QA: missing incident reference here.', incidentRef: 'none', durationHours: 2 }) === '');
  const ownEmg = actions.activateEmergency({ requesterId: 'E003', databaseId: 'DB07', schema: 'events', privileges: ['SELECT'], reason: 'Final QA: legitimate self-service break-glass.', incidentRef: 'INC-7779', durationHours: 2 });
  check('employee can still activate break-glass for themselves', ownEmg !== '');
  const tempGrant = state.assignments.find((a) => a.status === 'active' && a.isTemporary && a.principalId !== 'E003')!;
  const extBefore = tempGrant.extensions.length;
  actions.requestExtension(tempGrant.id, 24, 'Final QA: extension for someone else.');
  check('employee cannot request an extension on another person\'s grant', state.assignments.find((a) => a.id === tempGrant.id)!.extensions.length === extBefore);
  const open = state.findings.find((f) => f.status === 'Open')!;
  actions.addFindingNote(open.id, 'Final QA: employee note');
  check('employee cannot add notes or move a finding to Investigating', state.findings.find((f) => f.id === open.id)!.status === 'Open' && !state.findings.find((f) => f.id === open.id)!.notes.some((n) => n.text.includes('Final QA')));
  const offsetBefore = state.timeOffsetMs;
  actions.setTimeOffset(offsetBefore + 72 * 3_600_000);
  check('employee cannot move the demo clock', state.timeOffsetMs === offsetBefore);
  actions.setCurrentUser('E001');
  actions.cancelRequest(sneha);
  check('governance admin can cancel on someone\'s behalf (recorded as admin)', state.requests.find((r) => r.id === sneha)!.status === 'Cancelled' && /administrator/.test(state.requests.find((r) => r.id === sneha)!.comment ?? ''));
  check('CSV export neutralises spreadsheet formulas', toCsv(['j'], [['=HYPERLINK("http://x")'], ['+1'], ['@SUM(A1)'], ['-2+3']]) === 'j\r\n"\'=HYPERLINK(""http://x"")"\r\n\'+1\r\n\'@SUM(A1)\r\n\'-2+3');
  check('numeric CSV cells are not altered', toCsv(['n'], [[-5]]) === 'n\r\n-5');
  check('unknown report id falls back instead of crashing', resolveReportId('nope') === 'effective' && resolveReportId(null) === 'effective' && resolveReportId('risk') === 'risk');
  check('malformed saved state is rejected (falls back to seed)', !isWellFormedState({ version: state.version, currentUserId: 'E001', employees: 'oops' }) && !isWellFormedState(null) && isWellFormedState(createSeedState()));
}

section('Assistant, reports, CSV, persistence');
check('assistant: who can access salary_records', answer(state, 'Who can access salary_records?', now()).intent === 'who');
check('assistant: administrators', answer(state, 'Which users have administrator privileges?', now()).intent === 'admin');
check('assistant: dormant', answer(state, 'Show dormant accounts', now()).intent === 'dormant');
check("assistant: explain Rahul", answer(state, "Explain Rahul's effective permissions", now()).intent === 'explain');
check('assistant: remove role impact', answer(state, 'What happens if I remove the Developer role?', now()).intent === 'impact');
check('assistant: expiring', answer(state, 'Which permissions expire soon?', now()).intent === 'expiring');
const reportCounts = REPORT_LIST.map((r) => [r.id, buildReport(state, r.id, now()).rows.length] as const);
check('all 8 reports build with rows', reportCounts.every(([, n]) => n > 0), reportCounts);
check('CSV escaping (RFC 4180)', toCsv(['a', 'b'], [['x,y', 'say "hi"']]) === 'a,b\r\n"x,y","say ""hi"""');
check('state survives JSON round-trip (LocalStorage)', JSON.stringify(JSON.parse(JSON.stringify(state))) === JSON.stringify(state));
check('every audit event ID is unique', new Set(state.audit.map((e) => e.id)).size === state.audit.length);
check('aggregate merges duplicate scopes', aggregate(eff).length <= eff.length);
check('internal paths allowed', ['/databases', '/approvals?request=REQ-1', '/risk-center#x'].every((p) => safeInternalPath(p) === p));
check('external and ambiguous paths rejected', ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/ space', '', null].every((p) => safeInternalPath(p) === null));

section('Roles and permissions (presentation hints from the server session)');
setIdentity({ employeeId: 'E050', appRole: 'auditor', permissions: ['audit.read', 'org.read_all'] });
check('auditor: may read the audit trail, is not an administrator', hasPermission('E050', 'audit.read') && !isGovernanceAdmin('E050') && !hasPermission('E050', 'connectors.manage'));
check('permissions belong only to the signed-in identity', !hasPermission('E001', 'audit.read'));
setIdentity({ employeeId: 'E051', appRole: 'org_owner', permissions: ['governance.admin', 'org.manage'] });
check('owner with governance.admin counts as administrator', isGovernanceAdmin('E051'));
setIdentity(null);
check('every built-in role has a label', APP_ROLES.length === 6 && APP_ROLES.every((r) => roleLabel(r) !== r));
check('server-only risk types have labels (incl. revocation_failed)', (['privilege_escalation', 'expired_access', 'emergency_review_overdue', 'revocation_failed'] as const).every((t) => typeof RISK_TYPE_LABEL[t] === 'string' && RISK_TYPE_LABEL[t].length > 5));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
