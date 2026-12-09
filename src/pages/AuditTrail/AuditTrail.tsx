import { useMemo, useState } from 'react';
import { Download, Printer, ScrollText, ArrowRight } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Card, EmptyState, Field, Input, KeyValue, PageHeader, SearchInput, Select } from '../../components/common/ui';
import { DataTable } from '../../components/tables/DataTable';
import { Drawer } from '../../components/dialogs/Modal';
import { fmtDateTime } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import { ACTION_CATEGORY, actionLabel } from './auditMeta';
import type { AuditEvent } from '../../types';
import { LogoMark } from '../../components/layout/Logo';
import { ActionButton } from '../../components/common/ActionButton';

const CAT_TONE: Record<string, 'blue' | 'green' | 'red' | 'amber' | 'violet' | 'slate'> = {
  Requests: 'blue', Approvals: 'green', Rejections: 'red', Grants: 'green', Revocations: 'red', Expirations: 'amber', 'Emergency access': 'red', 'Joiner / Mover / Leaver': 'violet', Risk: 'amber', 'Access reviews': 'blue', System: 'slate',
};

export function AuditTrail() {
  const { state } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [actor, setActor] = useState('');
  const [emp, setEmp] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sel, setSel] = useState<AuditEvent | null>(null);

  const rows = useMemo(() => state.audit.filter((e) =>
    (!cat || ACTION_CATEGORY[e.action] === cat) && (!actor || e.actorId === actor) && (!emp || e.employeeId === emp) &&
    (!from || e.timestamp.slice(0, 10) >= from) && (!to || e.timestamp.slice(0, 10) <= to) &&
    (!q || `${e.id} ${e.action} ${e.resource} ${e.details} ${e.previousState} ${e.newState} ${L.empName(e.actorId)} ${L.empName(e.employeeId)}`.toLowerCase().includes(q.toLowerCase())),
  ), [state.audit, cat, actor, emp, from, to, q, L]);

  const exportCsv = () => {
    downloadCsv('audit-trail.csv', ['Event ID', 'Timestamp', 'Actor', 'Action', 'Category', 'Affected employee', 'Affected resource', 'Previous state', 'New state', 'Details'], [...rows].sort((a, b) => a.timestamp.localeCompare(b.timestamp)).map((e) => [e.id, e.timestamp, L.empName(e.actorId), e.action, ACTION_CATEGORY[e.action], L.empName(e.employeeId), e.resource, e.previousState, e.newState, e.details]));
    toast('success', 'Audit trail exported', `${rows.length} events.`);
  };
  const actors = [...new Set(state.audit.map((e) => e.actorId))];
  const sorted = [...rows].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return (
    <div>
      <PageHeader
        eyebrow="Complete visibility"
        title="Audit Logs"
        description="An append-only record of every request, decision, grant, revocation, expiry, emergency action, lifecycle change and remediation in PRIVEX."
        actions={<><button className="btn-secondary" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print report</button><ActionButton className="btn-primary" icon={Download} successLabel="Exported" onAction={exportCsv}>Export CSV</ActionButton></>}
      />
      <div className="print-only mb-6">
        <div className="flex items-center gap-3"><LogoMark size={36} /><div><p className="text-xl font-semibold">PRIVEX Audit Report</p><p className="text-sm">Generated {fmtDateTime(new Date().toISOString())} · {rows.length} events{state.demoMode ? ' · demo organisation (fictional data)' : ''}</p></div></div>
      </div>
      <Card pad={false}>
        <div className="no-print grid gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:grid-cols-3 xl:grid-cols-6">
          <div className="md:col-span-3 xl:col-span-2"><Field label="Search"><SearchInput value={q} onChange={setQ} placeholder="Event ID, resource, details…" /></Field></div>
          <Field label="Category"><Select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{[...new Set(Object.values(ACTION_CATEGORY))].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Actor"><Select value={actor} onChange={(e) => setActor(e.target.value)}><option value="">Any actor</option>{actors.map((a) => <option key={a} value={a}>{L.empName(a)}</option>)}</Select></Field>
          <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <div className="md:col-span-3 xl:col-span-6 flex flex-wrap items-center gap-3">
            <Select aria-label="Affected employee" value={emp} onChange={(e) => setEmp(e.target.value)} className="w-56"><option value="">Any affected employee</option>{state.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
            <span className="text-[13px] text-slate-500">{rows.length} of {state.audit.length} events</span>
            {(q || cat || actor || emp || from || to) && <button className="btn-ghost btn-sm" onClick={() => { setQ(''); setCat(''); setActor(''); setEmp(''); setFrom(''); setTo(''); }}>Clear filters</button>}
          </div>
        </div>
        <div className="no-print">
          <DataTable
            rows={rows}
            rowKey={(e) => e.id}
            onRowClick={setSel}
            pageSize={15}
            initialSort={{ key: 't', dir: 'desc' }}
            empty={<EmptyState icon={ScrollText} title="No events match these filters" />}
            columns={[
              { key: 'id', header: 'Event ID', sortValue: (e) => e.id, render: (e) => <span className="mono">{e.id}</span> },
              { key: 't', header: 'Timestamp', sortValue: (e) => e.timestamp, render: (e) => <span className="whitespace-nowrap text-[12.5px]">{fmtDateTime(e.timestamp)}</span> },
              { key: 'a', header: 'Actor', sortValue: (e) => L.empName(e.actorId), render: (e) => <span className="text-[13px]">{L.empName(e.actorId)}</span> },
              { key: 'ac', header: 'Action', sortValue: (e) => e.action, render: (e) => <span><Badge tone={CAT_TONE[ACTION_CATEGORY[e.action]]}>{actionLabel(e.action)}</Badge></span> },
              { key: 'em', header: 'Employee', render: (e) => <span className="text-[13px]">{e.employeeId ? L.empName(e.employeeId) : '—'}</span> },
              { key: 'r', header: 'Resource', render: (e) => <span className="line-clamp-1 max-w-[220px] font-mono text-[11.5px] text-slate-500">{e.resource}</span> },
              { key: 'ch', header: 'Change', render: (e) => <span className="flex max-w-[280px] items-center gap-1.5 text-[12px]"><span className="truncate text-slate-500">{e.previousState}</span><ArrowRight className="h-3 w-3 shrink-0 text-slate-400" /><span className="truncate font-medium">{e.newState}</span></span> },
            ]}
          />
        </div>
        <table className="print-only w-full text-[10px]">
          <thead><tr>{['Event', 'Time', 'Actor', 'Action', 'Employee', 'Resource', 'Previous → New'].map((h) => <th key={h} className="border-b p-1 text-left">{h}</th>)}</tr></thead>
          <tbody>{sorted.map((e) => <tr key={e.id}><td className="border-b p-1">{e.id}</td><td className="border-b p-1">{fmtDateTime(e.timestamp)}</td><td className="border-b p-1">{L.empName(e.actorId)}</td><td className="border-b p-1">{e.action}</td><td className="border-b p-1">{L.empName(e.employeeId)}</td><td className="border-b p-1">{e.resource}</td><td className="border-b p-1">{e.previousState} → {e.newState}</td></tr>)}</tbody>
        </table>
      </Card>

      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel && <span className="mono">{sel.id}</span>} subtitle={sel && actionLabel(sel.action)}>
        {sel && (
          <div className="space-y-5">
            <KeyValue items={[
              { k: 'Timestamp', v: fmtDateTime(sel.timestamp) }, { k: 'Category', v: ACTION_CATEGORY[sel.action] }, { k: 'Actor', v: L.empName(sel.actorId) }, { k: 'Action code', v: <span className="mono">{sel.action}</span> },
              { k: 'Affected employee', v: L.empName(sel.employeeId) }, { k: 'Affected database', v: sel.databaseId ? L.dbName(sel.databaseId) : '—' },
            ]} />
            <div><p className="label">Affected resource</p><p className="font-mono text-[12.5px]">{sel.resource}</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-3 dark:border-white/10"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Previous state</p><p className="mt-1 text-[13px]">{sel.previousState}</p></div>
              <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-3 dark:border-brand-500/30 dark:bg-brand-500/[0.06]"><p className="text-[11px] font-semibold uppercase tracking-wider text-brand-600">New state</p><p className="mt-1 text-[13px] font-medium">{sel.newState}</p></div>
            </div>
            <div><p className="label">Details</p><p className="text-[13px] text-slate-700 dark:text-slate-200">{sel.details}</p></div>
            <div><p className="label">Raw event (JSON)</p><pre className="overflow-x-auto rounded-xl bg-navy-900 p-3 font-mono text-[11.5px] text-sky-200">{JSON.stringify(sel, null, 2)}</pre></div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
