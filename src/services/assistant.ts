// PRIVEX Assistant — deterministic, local question answering over mock data.
// No external AI service is used. Intent detection is keyword based; every
// answer is computed from the current application state.

import { differenceInDays } from 'date-fns';
import type { AppState, Employee } from '../types';
import { aggregate, computeEffective, diffAccess, groupMembers, isAssignmentActive, roleHolders, scopeLabel, whoCanAccess, withMemberships } from './permissions';
import { explainAccessDiff, explainPermission } from './explainer';
import { isOpenFinding, RISK_TYPE_LABEL } from './risk';
import { generateRecommendations } from './recommendations';
import { listJoin } from '../utils/format';
import { fmtDateTime } from '../utils/time';

export interface AssistantAnswer {
  intent: string;
  text: string;
  bullets?: string[];
  links?: { label: string; to: string }[];
  simulated?: boolean;
}

export const SUGGESTED_QUESTIONS = [
  'Who can access salary_records?',
  'Which users have administrator privileges?',
  'Show dormant accounts',
  "Explain Rahul's effective permissions",
  'What happens if I remove the Developer role?',
  'Which permissions expire soon?',
  'Show open critical risks',
  'Recommend least-privilege changes',
];

function findEmployee(state: AppState, q: string): Employee | undefined {
  const words = q.toLowerCase().replace(/['’]s\b/g, '').split(/[^a-z]+/).filter((w) => w.length > 2);
  return state.employees.find((e) => {
    const parts = e.name.toLowerCase().split(/\s+/);
    return words.some((w) => parts.includes(w));
  });
}

function findTable(state: AppState, q: string) {
  const s = q.toLowerCase();
  for (const d of state.databases)
    for (const sc of d.schemas)
      for (const t of sc.tables) if (s.includes(t.name.toLowerCase())) return { db: d, schema: sc.name, table: t.name };
  for (const d of state.databases) if (s.includes(d.name.toLowerCase())) return { db: d, schema: undefined, table: undefined };
  return null;
}

function findRoleOrGroup(state: AppState, q: string) {
  const s = q.toLowerCase();
  const role = [...state.roles].sort((a, b) => b.name.length - a.name.length).find((r) => s.includes(r.name.toLowerCase()));
  if (role) return { kind: 'role' as const, id: role.id, name: role.name };
  const group = [...state.groups].sort((a, b) => b.name.length - a.name.length).find((g) => s.includes(g.name.toLowerCase()));
  if (group) return { kind: 'group' as const, id: group.id, name: group.name };
  return null;
}

export function answer(state: AppState, question: string, now: Date): AssistantAnswer {
  const q = question.trim().toLowerCase();
  const dbName = (id: string) => state.databases.find((d) => d.id === id)?.name ?? id;

  // What happens if I remove X?
  if (/(remove|revoke|delete|drop|take away)/.test(q) && /(what happens|impact|if i|effect|consequence)/.test(q)) {
    const target = findRoleOrGroup(state, q);
    if (!target) return { intent: 'impact', text: 'Tell me which role or group you are thinking of removing — for example “What happens if I remove the Developer role?” or “…remove the Data Team group?”.' };
    const affected = target.kind === 'role' ? roleHolders(state, target.id) : groupMembers(state, target.id);
    const bullets: string[] = [];
    let totalLost = 0;
    const graphWithoutRole = {
      ...state,
      roles: state.roles.map((r) => ({ ...r, parentRoleIds: r.parentRoleIds.filter((p) => p !== target.id) })),
      groups: state.groups.map((g) => ({ ...g, roleIds: g.roleIds.filter((r) => r !== target.id) })),
    };
    for (const emp of affected) {
      const before = computeEffective(emp, state, now);
      const after =
        target.kind === 'group'
          ? computeEffective(withMemberships(emp, { removeGroups: [target.id] }), state, now)
          : computeEffective(withMemberships(emp, { removeRoles: [target.id] }), graphWithoutRole, now);
      const d = diffAccess(before, after, state.databases);
      totalLost += d.removedTables.length;
      bullets.push(`${emp.name}: ${explainAccessDiff(d, 'revoke', emp.name.split(' ')[0]!)}`);
    }
    return {
      intent: 'impact',
      text: `Removing the ${target.kind} “${target.name}” would affect ${affected.length} ${affected.length === 1 ? 'person' : 'people'} and remove access to ${totalLost} table-level permission${totalLost === 1 ? '' : 's'} in total. This is a preview only — nothing has been changed.`,
      bullets,
      links: [{ label: 'Open Active Grants', to: '/access-explorer' }],
      simulated: true,
    };
  }

  // Who can access X?
  if (/(who|which users|anyone).*(access|read|see|query|view|reach)/.test(q) || /^who has/.test(q)) {
    const t = findTable(state, q);
    if (!t) return { intent: 'who', text: 'Which table or database should I check? Try “Who can access salary_records?” or “Who can access core-banking-prod?”.' };
    const holders = whoCanAccess(state, { databaseId: t.db.id, schema: t.schema, table: t.table }, now);
    const label = t.table ? `${t.schema}.${t.table} (${t.db.name})` : t.db.name;
    if (!holders.length) return { intent: 'who', text: `Nobody currently has effective access to ${label}.` };
    return {
      intent: 'who',
      text: `${holders.length} ${holders.length === 1 ? 'identity has' : 'identities have'} effective access to ${label}:`,
      bullets: holders.map((h) => `${h.employee.name}${h.employee.status !== 'active' ? ` [${h.employee.status.toUpperCase()}]` : ''} — ${h.privileges.join(', ')} via ${listJoin([...new Set(h.entries.map((e) => e.viaLabel))])}`),
      links: [{ label: `Open ${label} in Active Grants`, to: `/access-explorer?db=${t.db.id}${t.schema ? `&schema=${encodeURIComponent(t.schema)}` : ''}${t.table ? `&table=${encodeURIComponent(t.table)}` : ''}` }],
    };
  }

  // Admin privileges
  if (/admin|administrator|superuser|dba|privileged/.test(q)) {
    const rows = state.employees
      .map((e) => ({ e, eff: computeEffective(e, state, now).filter((x) => x.privileges.includes('ADMIN')) }))
      .filter((r) => r.eff.length);
    return {
      intent: 'admin',
      text: `${rows.length} ${rows.length === 1 ? 'person holds' : 'people hold'} administrator privileges:`,
      bullets: rows.map((r) => `${r.e.name} (${r.e.title}) — ADMIN on ${listJoin([...new Set(r.eff.map((x) => dbName(x.databaseId)))])} via ${listJoin([...new Set(r.eff.map((x) => x.viaLabel))])}`),
      links: [{ label: 'Privileged Account Report', to: '/reports?report=privileged' }],
    };
  }

  // Dormant accounts
  if (/dormant|inactive|idle|not logged|stale account/.test(q)) {
    const rows = state.employees.filter((e) => e.status === 'active' && (!e.activity.lastLoginAt || differenceInDays(now, new Date(e.activity.lastLoginAt)) >= 90));
    if (!rows.length) return { intent: 'dormant', text: 'There are no dormant active accounts (no sign-in for 90+ days).' };
    return {
      intent: 'dormant',
      text: `${rows.length} active account${rows.length === 1 ? ' has' : 's have'} not signed in for 90 days or more:`,
      bullets: rows.map((e) => `${e.name} (${e.title}) — last login ${e.activity.lastLoginAt ? `${differenceInDays(now, new Date(e.activity.lastLoginAt))} days ago` : 'never'}, ${computeEffective(e, state, now).length} effective permissions`),
      links: [{ label: 'Open Risk Monitoring', to: '/risk-center' }],
    };
  }

  // Expiring soon
  if (/expir|ending soon|time.?bound|temporary/.test(q)) {
    const rows = state.assignments
      .filter((a) => isAssignmentActive(a, now) && a.expiresAt && new Date(a.expiresAt).getTime() - now.getTime() <= 7 * 86_400_000)
      .sort((a, b) => a.expiresAt!.localeCompare(b.expiresAt!));
    if (!rows.length) return { intent: 'expiring', text: 'No permissions expire within the next 7 days.' };
    return {
      intent: 'expiring',
      text: `${rows.length} permission${rows.length === 1 ? ' expires' : 's expire'} within 7 days:`,
      bullets: rows.map((a) => `${state.employees.find((e) => e.id === a.principalId)?.name ?? a.principalId} — ${a.privileges.join(', ')} on ${scopeLabel(a, state.databases)}, expires ${fmtDateTime(a.expiresAt)}`),
      links: [{ label: 'Open Temporary Access', to: '/temporary-access' }],
    };
  }

  // Former employees
  if (/former|leaver|terminated|left the company|ex-employee/.test(q)) {
    const rows = state.employees.filter((e) => e.status === 'terminated').map((e) => ({ e, n: computeEffective(e, state, now).length }));
    return {
      intent: 'former',
      text: rows.some((r) => r.n) ? 'Former employees who still hold access:' : 'No former employees currently hold access.',
      bullets: rows.filter((r) => r.n).map((r) => `${r.e.name} — ${r.n} effective permissions still active`),
      links: [{ label: 'Run Leaver workflow', to: '/people?tab=jml' }],
    };
  }

  // Risks
  if (/risk|finding|threat|critical|vulnerab|exposure/.test(q)) {
    const sevFilter = /critical/.test(q) ? ['Critical'] : /high/.test(q) ? ['Critical', 'High'] : null;
    const rows = state.findings.filter(isOpenFinding).filter((f) => !sevFilter || sevFilter.includes(f.severity));
    return {
      intent: 'risks',
      text: rows.length ? `${rows.length} open ${sevFilter ? sevFilter.join('/').toLowerCase() + ' ' : ''}finding${rows.length === 1 ? '' : 's'}:` : 'No open findings match.',
      bullets: rows.map((f) => `${f.id} [${f.severity}] ${RISK_TYPE_LABEL[f.type]} — ${f.title}`),
      links: [{ label: 'Open Risk Monitoring', to: '/risk-center' }],
    };
  }

  // Recommendations
  if (/recommend|least.?privilege|reduce|over.?privileg|tighten/.test(q)) {
    const recs = generateRecommendations(state, now);
    return {
      intent: 'recommend',
      text: recs.length ? `PRIVEX suggests ${recs.length} least-privilege change${recs.length === 1 ? '' : 's'} (simulated recommendations based on usage data):` : 'No least-privilege recommendations at the moment.',
      bullets: recs.map((r) => `${r.title} — ${r.reason}`),
      links: [{ label: 'Review recommendations', to: '/access-explorer?tab=recommendations' }],
      simulated: true,
    };
  }

  // Pending requests
  if (/pending|request|approval/.test(q)) {
    const rows = state.requests.filter((r) => r.status === 'Pending');
    return {
      intent: 'pending',
      text: rows.length ? `${rows.length} request${rows.length === 1 ? ' is' : 's are'} awaiting approval:` : 'No pending requests.',
      bullets: rows.map((r) => `${r.id} — ${state.employees.find((e) => e.id === r.requesterId)?.name}: ${r.privileges.join(', ')} on ${scopeLabel(r, state.databases)}`),
      links: [{ label: 'Open Approvals', to: '/approvals' }],
    };
  }

  // Explain a person's permissions (fallback when a name is mentioned)
  const emp = findEmployee(state, q);
  if (emp) {
    const eff = computeEffective(emp, state, now);
    const agg = aggregate(eff);
    if (!agg.length) return { intent: 'explain', text: `${emp.name} has no effective database permissions.` };
    const direct = eff.filter((e) => e.origin === 'direct').length;
    return {
      intent: 'explain',
      text: `${emp.name} (${emp.title}) has ${agg.length} effective permission scopes across ${new Set(agg.map((a) => a.databaseId)).size} databases — ${direct} direct and ${eff.length - direct} inherited:`,
      bullets: agg.map((a) => `${scopeLabel(a, state.databases)}: ${explainPermission(a.privileges, a, state.databases, emp.name.split(' ')[0]!)} Source: ${listJoin([...new Set(a.entries.map((e) => e.viaLabel))])}.`),
      links: [{ label: `Open ${emp.name.split(' ')[0]} in Active Grants`, to: `/access-explorer?person=${emp.id}` }],
    };
  }

  return {
    intent: 'help',
    text: "I can answer questions about who has access to what, why, and what would change. I work entirely from PRIVEX's local data. Try one of these:",
    bullets: SUGGESTED_QUESTIONS,
  };
}
