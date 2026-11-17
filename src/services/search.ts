// Global search across every governed entity.

import type { AppState } from '../types';
import { allNav } from '../components/layout/nav';

export interface SearchResult {
  id: string;
  kind: 'Page' | 'Person' | 'Database' | 'Table' | 'Role' | 'Group' | 'Request' | 'Risk' | 'Campaign';
  title: string;
  subtitle: string;
  to: string;
}

export function globalSearch(state: AppState, q: string): SearchResult[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const m = (...xs: (string | undefined)[]) => xs.some((x) => x?.toLowerCase().includes(s));
  const out: SearchResult[] = [];
  for (const n of allNav) if (m(n.label)) out.push({ id: `page:${n.path}`, kind: 'Page', title: n.label, subtitle: 'Navigate', to: n.path });
  for (const e of state.employees) if (m(e.name, e.email, e.title, e.id)) out.push({ id: e.id, kind: 'Person', title: e.name, subtitle: `${e.title} · ${state.departments.find((d) => d.id === e.departmentId)?.name}`, to: `/access-explorer?person=${e.id}` });
  for (const d of state.databases) {
    if (m(d.name, d.engine, d.host, d.id)) out.push({ id: d.id, kind: 'Database', title: d.name, subtitle: `${d.engine} ${d.version} · ${d.environment}`, to: `/databases?db=${d.id}` });
    for (const sc of d.schemas) for (const t of sc.tables) if (m(t.name, t.description)) out.push({ id: `${d.id}.${sc.name}.${t.name}`, kind: 'Table', title: `${sc.name}.${t.name}`, subtitle: `${d.name} · ${t.description}`, to: `/access-explorer?db=${d.id}&schema=${encodeURIComponent(sc.name)}&table=${encodeURIComponent(t.name)}` });
  }
  for (const r of state.roles) if (m(r.name, r.description)) out.push({ id: r.id, kind: 'Role', title: r.name, subtitle: r.description, to: `/people?tab=roles&role=${r.id}` });
  for (const g of state.groups) if (m(g.name, g.description)) out.push({ id: g.id, kind: 'Group', title: g.name, subtitle: g.description, to: `/people?tab=groups&group=${g.id}` });
  for (const r of state.requests) if (m(r.id, r.justification, r.ticketRef)) out.push({ id: r.id, kind: 'Request', title: r.id, subtitle: `${r.status} · ${r.justification.slice(0, 60)}`, to: r.status === 'Pending' ? `/approvals?request=${r.id}` : '/access-requests' });
  for (const f of state.findings) if (m(f.id, f.title)) out.push({ id: f.id, kind: 'Risk', title: `${f.id} · ${f.title}`, subtitle: `${f.severity} · ${f.status}`, to: `/risk-center?finding=${f.id}` });
  for (const c of state.campaigns) if (m(c.name, c.id)) out.push({ id: c.id, kind: 'Campaign', title: c.name, subtitle: c.status, to: '/access-reviews' });
  return out.slice(0, 30);
}
