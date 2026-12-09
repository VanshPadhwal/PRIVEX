import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, FastForward, RotateCcw, Timer, FilePlus2, CheckCircle2, Zap, Bell, Hourglass, ScrollText, FileClock, Ban, CalendarPlus } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Badge, Card, EmptyState, Field, PageHeader, Progress, Select, SimulatedTag, Tabs, Textarea } from '../../components/common/ui';
import { PrivilegeList } from '../../components/common/badges';
import { DataTable } from '../../components/tables/DataTable';
import { ConfirmDialog, Modal } from '../../components/dialogs/Modal';
import { scopeLabel } from '../../services/permissions';
import { GrantsTabs } from '../AccessExplorer/AccessExplorer';
import { durationLabel, fmtDateTime, hoursLabel, relative } from '../../utils/time';
import { cx } from '../../utils/format';
import { canRevokeGrant, isGovernanceAdmin } from '../../services/authz';
import type { PermissionAssignment } from '../../types';

const STAGES = [
  { id: 'request', label: 'Request', icon: FilePlus2 },
  { id: 'approval', label: 'Approval', icon: CheckCircle2 },
  { id: 'activation', label: 'Activation', icon: Zap },
  { id: 'warning', label: 'Expiry warning', icon: Bell },
  { id: 'expiration', label: 'Expiration', icon: Hourglass },
  { id: 'audit', label: 'Audit event', icon: ScrollText },
] as const;

export function TemporaryAccess() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const [ext, setExt] = useState<PermissionAssignment | null>(null);
  const [extHours, setExtHours] = useState(24);
  const [extReason, setExtReason] = useState('');
  const [extErr, setExtErr] = useState('');
  const [revoke, setRevoke] = useState<PermissionAssignment | null>(null);

  const temp = state.assignments.filter((a) => a.isTemporary);
  const active = temp.filter((a) => a.status === 'active');
  const history = temp.filter((a) => a.status !== 'active').sort((a, b) => (b.expiresAt ?? '').localeCompare(a.expiresAt ?? ''));
  const [traceId, setTraceId] = useState<string>(() => active.sort((a, b) => a.expiresAt!.localeCompare(b.expiresAt!))[0]?.id ?? temp[0]?.id ?? '');
  const trace = state.assignments.find((a) => a.id === traceId);

  const stage = useMemo(() => {
    if (!trace) return { done: new Set<string>(), events: {} as Record<string, string | undefined> };
    const req = state.requests.find((r) => r.id === trace.requestId);
    const ev = state.audit.filter((e) => e.details.includes(trace.id) || (req && e.details.includes(req.id)));
    const warn = ev.find((e) => e.action === 'EXPIRY_WARNING');
    const exp = ev.find((e) => e.action === 'ACCESS_EXPIRED' || e.action === 'EMERGENCY_EXPIRED' || e.action === 'ACCESS_REVOKED');
    const done = new Set<string>();
    const events: Record<string, string | undefined> = {};
    if (req || trace.source === 'emergency') { done.add('request'); events.request = req?.createdAt ?? trace.grantedAt; }
    if (req?.status === 'Approved' || trace.source === 'emergency') { done.add('approval'); events.approval = req?.decidedAt ?? trace.grantedAt; }
    done.add('activation'); events.activation = trace.grantedAt;
    if (trace.expiryWarned || warn) { done.add('warning'); events.warning = warn?.timestamp; }
    if (trace.status !== 'active') { done.add('expiration'); events.expiration = exp?.timestamp ?? trace.expiresAt; }
    if (exp) { done.add('audit'); events.audit = exp.timestamp; }
    return { done, events };
  }, [trace, state.requests, state.audit]);

  const shift = async (h: number) => {
    if (!(await actions.setTimeOffset(state.timeOffsetMs + h * 3_600_000))) return;
    toast('info', `Clock advanced +${h >= 24 ? `${h / 24}d` : `${h}h`}`, 'Expiry warnings and expirations were processed.');
  };

  return (
    <div>
      <PageHeader
        eyebrow="Active Grants"
        title="Temporary Access"
        description="Time-bound grants that activate on approval, warn before expiry and remove themselves automatically — with every step written to the audit trail."
        actions={<Link to="/access-requests?new=1" className="btn-primary"><FilePlus2 className="h-4 w-4" /> Request temporary access</Link>}
      />
      <GrantsTabs value="temporary" />

      <div className="mb-6 grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card title="JIT lifecycle trace" subtitle="Follow a grant through Request → Approval → Activation → Expiry warning → Expiration → Audit event" actions={
          <Select aria-label="Grant to trace" value={traceId} onChange={(e) => setTraceId(e.target.value)} className="h-8 w-[240px] text-[13px]">
            {temp.map((a) => <option key={a.id} value={a.id}>{a.id} · {L.empName(a.principalId)} ({a.status})</option>)}
          </Select>
        }>
          {trace ? (
            <>
              <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {STAGES.map((s, i) => {
                  const done = stage.done.has(s.id);
                  const current = !done && (i === 0 || stage.done.has(STAGES[i - 1]!.id));
                  return (
                    <li key={s.id} className="relative h-full">
                      <div className={cx('flex h-full flex-col items-center rounded-xl border p-3 text-center transition', done ? 'border-success-500/40 bg-success-50/60 dark:bg-success-500/[0.07]' : current ? 'border-brand-500 bg-brand-50/60 ring-4 ring-brand-500/10 dark:bg-brand-500/10' : 'border-slate-200 dark:border-white/10')}>
                        <span className={cx('grid h-9 w-9 place-items-center rounded-full', done ? 'bg-success-500 text-white' : current ? 'bg-brand-500 text-white' : 'bg-slate-100 text-slate-400 dark:bg-white/10')}><s.icon className="h-4 w-4" /></span>
                        <span className="mt-2 text-[12.5px] font-semibold">{s.label}</span>
                        <span className="mt-0.5 text-[11px] text-slate-500">{stage.events[s.id] ? fmtDateTime(stage.events[s.id]) : current ? 'Next' : 'Pending'}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-slate-600 dark:text-slate-300">
                <span><b>{L.empName(trace.principalId)}</b> · {trace.privileges.join(', ')} on {scopeLabel(trace, state.databases)}</span>
                <span>Window: {fmtDateTime(trace.grantedAt)} → {fmtDateTime(trace.expiresAt)} ({durationLabel(trace.grantedAt, trace.expiresAt!)})</span>
                {trace.status === 'active' && <Badge tone="amber">expires {relative(trace.expiresAt, now)}</Badge>}
              </div>
            </>
          ) : <EmptyState icon={Timer} title="No temporary grants yet" />}
        </Card>

        {state.demoMode ? <Card title={<span className="flex items-center gap-2">Time simulation <SimulatedTag label="Demo control" /></span>} subtitle="Advance the PRIVEX clock to demonstrate warnings and expirations using real date calculations.">
          <div className="ink p-4">
            <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-muted"><Clock className="h-3.5 w-3.5" /> Simulated now</p>
            <p className="mt-1 font-mono text-xl font-semibold">{fmtDateTime(now.toISOString())}</p>
            <p className="mt-1 text-[12px] text-ink-muted">{state.timeOffsetMs ? `+${durationLabel(new Date(now.getTime() - state.timeOffsetMs).toISOString(), now.toISOString())} ahead of real time` : 'Synchronised with real time'}</p>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {[1, 6, 12, 24, 72, 168].map((h) => (
              <button key={h} className="btn-secondary btn-sm" disabled={!isGovernanceAdmin(state.currentUserId)} onClick={() => shift(h)}><FastForward className="h-3.5 w-3.5" /> +{h >= 24 ? `${h / 24}d` : `${h}h`}</button>
            ))}
          </div>
          <button className="btn-ghost btn-sm mt-2 w-full" disabled={!state.timeOffsetMs || !isGovernanceAdmin(state.currentUserId)} onClick={async () => { if (await actions.setTimeOffset(0)) toast('info', 'Clock reset to real time'); }}><RotateCcw className="h-3.5 w-3.5" /> Reset to real time</button>
          {!isGovernanceAdmin(state.currentUserId) && <p className="mt-3 text-[11.5px] font-medium text-warning-700 dark:text-warning-500">Only a governance administrator can move the demo clock.</p>}
          <p className="mt-3 text-[11.5px] text-slate-500">Expired grants are not re-activated when the clock is reset — just as in production, expiry is permanent.</p>
        </Card> : (
          <Card title="Expiry processing" subtitle="Runs on the server on a schedule.">
            <p className="text-[13px] text-slate-600 dark:text-slate-300">Expiry warnings and expirations are processed by the PRIVEX background jobs against real time. The demo clock is available only when the server runs in demo mode.</p>
          </Card>
        )}
      </div>

      <Card pad={false}>
        <Tabs className="px-4" value={tab} onChange={setTab} tabs={[{ id: 'active', label: 'Active temporary grants', count: active.length }, { id: 'history', label: 'Expired & revoked', count: history.length }]} />
        {tab === 'active' ? (
          <DataTable
            rows={active}
            rowKey={(a) => a.id}
            initialSort={{ key: 'exp', dir: 'asc' }}
            empty={<EmptyState icon={Timer} title="No active temporary access" body="Approved time-bound requests and break-glass grants appear here." />}
            columns={[
              { key: 'who', header: 'Holder', sortValue: (a) => L.empName(a.principalId), render: (a) => <span className="flex items-center gap-2"><Avatar name={L.empName(a.principalId)} size={28} /><span><span className="block text-[13px] font-medium">{L.empName(a.principalId)}</span><span className="mono text-[11px] text-slate-400">{a.id}{a.source === 'emergency' ? ' · break-glass' : ''}</span></span></span> },
              { key: 'res', header: 'Access', render: (a) => <span><span className="block font-mono text-[12px]">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} className="mt-1" /></span> },
              { key: 'start', header: 'Start', sortValue: (a) => a.grantedAt, render: (a) => <span className="text-[12.5px]">{fmtDateTime(a.grantedAt)}</span> },
              { key: 'exp', header: 'Expiry', sortValue: (a) => a.expiresAt!, render: (a) => {
                const total = new Date(a.expiresAt!).getTime() - new Date(a.grantedAt).getTime();
                const pct = ((now.getTime() - new Date(a.grantedAt).getTime()) / total) * 100;
                const left = new Date(a.expiresAt!).getTime() - now.getTime();
                return <span className="block w-40"><span className="flex justify-between text-[12px]"><span>{fmtDateTime(a.expiresAt)}</span></span><Progress className="my-1" value={pct} tone={left < 86_400_000 ? 'red' : left < 3 * 86_400_000 ? 'amber' : 'blue'} /><span className={cx('text-[11.5px] font-medium', left < 86_400_000 ? 'text-critical-600' : 'text-slate-500')}>{relative(a.expiresAt, now)}</span></span>;
              } },
              { key: 'dur', header: 'Duration', render: (a) => <span className="text-[12.5px]">{durationLabel(a.grantedAt, a.expiresAt!)}</span> },
              { key: 'appr', header: 'Approval', render: (a) => {
                const r = state.requests.find((x) => x.id === a.requestId);
                return a.source === 'emergency' ? <Badge tone="red">Break-glass</Badge> : r ? <span className="text-[12px]"><Badge tone="green">Approved</Badge><span className="mt-0.5 block text-slate-500">{r.id} by {L.empName(r.decidedBy)}</span></span> : <Badge>Manual</Badge>;
              } },
              { key: 'just', header: 'Justification', render: (a) => <span className="line-clamp-2 max-w-[220px] text-[12px] text-slate-500">{state.requests.find((x) => x.id === a.requestId)?.justification ?? state.emergencies.find((e) => e.assignmentId === a.id)?.reason ?? '—'}</span> },
              { key: 'act', header: '', render: (a) => {
                const pendingExt = a.extensions.find((x) => x.status === 'Pending');
                return (
                  <span className="flex flex-col items-end gap-1.5">
                    {pendingExt ? <Badge tone="amber"><FileClock className="h-3 w-3" /> +{hoursLabel(pendingExt.requestedHours)} pending</Badge> : <button className="btn-secondary btn-sm" disabled={!(a.principalId === state.currentUserId || isGovernanceAdmin(state.currentUserId))} title={a.principalId === state.currentUserId || isGovernanceAdmin(state.currentUserId) ? undefined : 'Only the holder or a governance administrator can request an extension.'} onClick={(e) => { e.stopPropagation(); setExt(a); setExtReason(''); setExtErr(''); }}><CalendarPlus className="h-3.5 w-3.5" /> Extend</button>}
                    <button className="btn-ghost btn-sm text-critical-600" disabled={!canRevokeGrant(state, state.currentUserId, a.principalId, a.databaseId)} title={canRevokeGrant(state, state.currentUserId, a.principalId, a.databaseId) ? undefined : 'Only the holder, the data owner or a governance administrator can revoke this grant.'} onClick={(e) => { e.stopPropagation(); setRevoke(a); }}><Ban className="h-3.5 w-3.5" /> Revoke</button>
                  </span>
                );
              } },
            ]}
          />
        ) : (
          <DataTable
            rows={history}
            rowKey={(a) => a.id}
            empty={<EmptyState title="No expired grants yet" body={state.demoMode ? 'Use the time simulation to watch a grant expire.' : 'Expired and revoked grants appear here.'} />}
            columns={[
              { key: 'who', header: 'Holder', render: (a) => <span className="text-[13px] font-medium">{L.empName(a.principalId)} <span className="mono text-slate-400">{a.id}</span></span> },
              { key: 'res', header: 'Access', render: (a) => <span><span className="font-mono text-[12px]">{scopeLabel(a, state.databases)}</span> <PrivilegeList privs={a.privileges} /></span> },
              { key: 'w', header: 'Window', render: (a) => <span className="text-[12.5px]">{fmtDateTime(a.grantedAt)} → {fmtDateTime(a.revokedAt ?? a.expiresAt)}</span> },
              { key: 'ext', header: 'Extensions', render: (a) => a.extensions.filter((x) => x.status === 'Approved').length },
              { key: 's', header: 'Outcome', render: (a) => <Badge tone={a.status === 'expired' ? 'slate' : 'red'}>{a.status}</Badge> },
            ]}
          />
        )}
      </Card>

      <Modal open={!!ext} onClose={() => setExt(null)} title="Request an extension" subtitle={ext && `${L.empName(ext.principalId)} · ${scopeLabel(ext, state.databases)} · expires ${relative(ext.expiresAt, now)}`} footer={<><button className="btn-secondary" onClick={() => setExt(null)}>Cancel</button><button className="btn-primary" onClick={async () => {
        if (!ext) return;
        if (extReason.trim().length < 10) { setExtErr('Explain why more time is needed (min. 10 characters).'); return; }
        if (!(await actions.requestExtension(ext.id, extHours, extReason.trim()))) return;
        toast('success', 'Extension requested', 'Sent to the Approval Center.');
        setExt(null);
      }}>Submit extension</button></>}>
        <div className="space-y-4">
          {ext && ext.extensions.filter((x) => x.status === 'Approved').length >= 1 && <p className="rounded-lg bg-warning-50 p-3 text-[13px] text-warning-700 dark:bg-warning-500/10 dark:text-warning-500">This grant has already been extended {ext.extensions.filter((x) => x.status === 'Approved').length} time(s). Repeated extensions are flagged as long-running temporary access.</p>}
          <Field label="Additional time"><Select value={extHours} onChange={(e) => setExtHours(Number(e.target.value))}>{[4, 8, 24, 72, 168].map((h) => <option key={h} value={h}>+{hoursLabel(h)}</option>)}</Select></Field>
          <Field label="Reason" required error={extErr}><Textarea rows={3} value={extReason} onChange={(e) => setExtReason(e.target.value)} /></Field>
        </div>
      </Modal>
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} danger title="Revoke temporary access now?" body={revoke && `PRIVEX records that ${L.empName(revoke.principalId)} no longer holds ${revoke.privileges.join(', ')} on ${scopeLabel(revoke, state.databases)}. If this grant was applied to the database through Database Connections, remove it there with a revoke operation.`} confirmLabel="Revoke" onConfirm={async () => { if (revoke && (await actions.revokeAssignment(revoke.id, 'Revoked early from Temporary Access.'))) { toast('success', 'Access revoked in PRIVEX', `${revoke.id}. Plan a revoke in Database Connections if it was applied to the database.`); } }} />
    </div>
  );
}
