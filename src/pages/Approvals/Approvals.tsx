import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, m as motion } from 'motion/react';
import { listItem, T } from '../../motion';
import { Check, X, ShieldAlert, AlertTriangle, CheckCircle2, Info, Inbox, Timer, Scale } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { usePermissions } from '../../hooks/usePermissions';
import { Avatar, Badge, Callout, Card, EmptyState, Field, KeyValue, PageHeader, Select, Tabs, Textarea } from '../../components/common/ui';
import { CriticalityBadge, EnvBadge, PrivilegeChip, PrivilegeList, RequestStatusBadge, SensitivityBadge, SeverityBadge } from '../../components/common/badges';
import { PermissionExplainer } from '../../components/common/PermissionExplainer';
import { AccessDiffView } from '../../components/common/AccessDiffView';
import { ConfirmDialog } from '../../components/dialogs/Modal';
import { previewGrant } from '../../services/impact';
import { covers, expandPrivileges, isAssignmentActive, scopeLabel, type EffectiveEntry } from '../../services/permissions';
import { SOD_RULES, isOpenFinding } from '../../services/risk';
import { privilegeRisk } from '../../services/explainer';
import { DURATIONS } from '../Requests/RequestForm';
import { fmtDateTime, hoursLabel, relative } from '../../utils/time';
import { cx } from '../../utils/format';
import { ALL_PRIVILEGES } from '../../types';

function sodViolations(entries: EffectiveEntry[]) {
  return SOD_RULES.filter((r) => entries.some((e) => covers(e, r.a) && expandPrivileges(e.privileges).includes(r.a.privilege)) && entries.some((e) => covers(e, r.b) && expandPrivileges(e.privileges).includes(r.b.privilege)));
}

export function Approvals() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'requests' | 'extensions' | 'history'>('requests');
  const pending = state.requests.filter((r) => r.status === 'Pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const selId = params.get('request') ?? pending[0]?.id;
  const req = state.requests.find((r) => r.id === selId && r.status === 'Pending') ?? pending[0];
  const [comment, setComment] = useState('');
  const [duration, setDuration] = useState<number | null | undefined>(undefined);
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => { setComment(''); setDuration(undefined); setErr(''); }, [req?.id]);

  const preview = useMemo(() => (req ? previewGrant(state, req.requesterId, req, req.privileges, now) : null), [req, state, now]);
  const newSod = useMemo(() => {
    if (!preview) return [];
    const before = sodViolations(preview.before).map((r) => r.id);
    return sodViolations(preview.after).filter((r) => !before.includes(r.id));
  }, [preview]);
  const extensions = state.assignments.filter((a) => isAssignmentActive(a, now)).flatMap((a) => a.extensions.filter((x) => x.status === 'Pending').map((x) => ({ a, x })));
  const history = state.requests.filter((r) => r.decidedBy).sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''));

  const requester = req ? L.emp(req.requesterId) : undefined;
  const db = req ? L.db(req.databaseId) : undefined;
  const P = usePermissions();
  const block = req ? P.blockReason(req.requesterId, req.databaseId) : null;
  const requesterRisks = req ? state.findings.filter((f) => f.employeeId === req.requesterId && isOpenFinding(f)) : [];
  const effDuration = duration === undefined ? req?.durationHours ?? null : duration;

  const decide = (approve: boolean) => {
    if (!req) return;
    if (!approve && comment.trim().length < 5) { setErr('A comment explaining the rejection is required.'); return; }
    setErr('');
    setConfirm(approve ? 'approve' : 'reject');
  };

  return (
    <div>
      <PageHeader eyebrow="Decision support" title="Approval Center" description="Review requests with full context: what is asked, what the requester already has, and exactly what changes if you approve. Every decision is recorded in the audit trail." />
      <Tabs className="mb-6" value={tab} onChange={setTab} tabs={[{ id: 'requests', label: 'Access requests', count: pending.length }, { id: 'extensions', label: 'Extension requests', count: extensions.length }, { id: 'history', label: 'Decision history', count: history.length }]} />

      {tab === 'requests' && (pending.length === 0 ? (
        <Card><EmptyState icon={Inbox} title="No requests awaiting approval" body="When someone requests access, it will appear here with an impact preview." /></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
          <Card pad={false} className="h-fit">
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {/* Decided requests leave the queue; the next one slides up. */}
              <AnimatePresence initial={false}>
              {pending.map((r) => (
                <motion.li key={r.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit">
                  <button onClick={() => setParams({ request: r.id })} className={cx('flex w-full gap-3 px-4 py-3 text-left transition', r.id === req?.id ? 'bg-brand-50/70 dark:bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]')}>
                    <Avatar name={L.empName(r.requesterId)} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2"><span className="truncate text-[13px] font-semibold">{L.empName(r.requesterId)}</span><span className="mono text-[11px] text-slate-400">{r.id}</span></span>
                      <span className="block truncate text-[12px] text-slate-500">{scopeLabel(r, state.databases)}</span>
                      <span className="mt-1 flex items-center gap-1.5"><PrivilegeList privs={r.privileges} /><span className="text-[11px] text-slate-400">{relative(r.createdAt, now)}</span></span>
                    </span>
                  </button>
                </motion.li>
              ))}
              </AnimatePresence>
            </ul>
          </Card>

          {req && requester && db && (
            <motion.div key={req.id} className="min-w-0 space-y-6" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={T.slow}>
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Avatar name={requester.name} size={46} />
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{requester.name} <span className="mono ml-1 text-[12px] font-normal text-slate-400">{req.id}</span></h2>
                      <p className="text-[13px] text-slate-500">{requester.title} · {L.deptName(requester.departmentId)} · manager {L.empName(requester.managerId)}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5"><EnvBadge env={db.environment} /><SensitivityBadge s={db.sensitivity} /><CriticalityBadge c={db.criticality} /><SeverityBadge s={privilegeRisk(req.privileges)} /></div>
                </div>
                <div className="mt-5 grid gap-5 border-t border-slate-100 pt-5 dark:border-white/[0.06] lg:grid-cols-2">
                  <KeyValue items={[{ k: 'Resource', v: <span className="font-mono text-[12.5px]">{scopeLabel(req, state.databases)}</span> }, { k: 'Requested', v: <PrivilegeList privs={req.privileges} /> }, { k: 'Duration', v: hoursLabel(req.durationHours) }, { k: 'Ticket', v: req.ticketRef ?? '—' }, { k: 'Submitted', v: fmtDateTime(req.createdAt) }, { k: 'Data owner', v: L.empName(db.ownerId) }]} />
                  <div><p className="label">Business justification</p><blockquote className="rounded-xl border-l-4 border-brand-500 bg-slate-50 p-3.5 text-[13.5px] leading-relaxed text-slate-700 dark:bg-white/5 dark:text-slate-200">“{req.justification}”</blockquote></div>
                </div>
              </Card>

              <div className="grid gap-6 2xl:grid-cols-2">
                <Card title="What is being requested" subtitle="PRIVEX Permission Explainer">
                  <PermissionExplainer privileges={req.privileges} scope={req} dbs={state.databases} principal={requester.name} subject={requester.name.split(' ')[0]} />
                </Card>
                <Card title={<span className="flex items-center gap-2"><Scale className="h-4 w-4 text-slate-400" /> Existing vs requested access</span>} subtitle={`On ${scopeLabel(req, state.databases)}`}>
                  <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
                    <table className="w-full">
                      <thead><tr><th className="th">Privilege</th><th className="th">Current</th><th className="th">If approved</th></tr></thead>
                      <tbody>
                        {ALL_PRIVILEGES.filter((p) => preview?.existing.includes(p) || expandPrivileges(req.privileges).includes(p)).map((p) => {
                          const has = preview?.existing.includes(p);
                          const will = has || expandPrivileges(req.privileges).includes(p);
                          return (
                            <tr key={p}>
                              <td className="td"><PrivilegeChip p={p} /></td>
                              <td className="td text-[13px]">{has ? <span className="text-success-600">✓ Held</span> : <span className="text-slate-400">—</span>}</td>
                              <td className="td text-[13px]">{will && !has ? <Badge tone="green">+ New</Badge> : will ? <span className="text-slate-500">Unchanged</span> : '—'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {preview?.fullyCovered && <Callout className="mt-3" tone="green" icon={CheckCircle2} title="Already covered">The requester already holds all requested privileges via existing access. Consider rejecting as redundant.</Callout>}
                </Card>
              </div>

              <Card title="Consequences of approving" subtitle="Access impact preview — calculated against the requester's current effective access">
                {preview && <AccessDiffView diff={preview.diff} dbs={state.databases} verb="grant" subject={requester.name.split(' ')[0]!} />}
                <div className="mt-4 space-y-2">
                  {newSod.map((r) => <Callout key={r.id} tone="red" icon={ShieldAlert} title={`Segregation-of-duties conflict: ${r.id}`}>Approving lets {requester.name} both {r.a.label} and {r.b.label} (“{r.name}”).</Callout>)}
                  {requesterRisks.length > 0 && <Callout tone="amber" icon={AlertTriangle} title={`Requester has ${requesterRisks.length} open risk finding(s)`}>{requesterRisks.map((f) => f.title).join(' · ')}</Callout>}
                  {db.environment === 'Production' && req.durationHours === null && expandPrivileges(req.privileges).some((p) => p !== 'SELECT') && <Callout tone="amber" icon={Timer} title="Consider time-bound access">Permanent write access to production is requested. PRIVEX recommends approving for a limited duration instead.</Callout>}
                  {!newSod.length && !requesterRisks.length && <Callout tone="green" icon={CheckCircle2}>No segregation-of-duties conflicts or open risks for this requester.</Callout>}
                </div>
              </Card>

              <Card title="Decision">
                {block && <Callout className="mb-4" tone="red" icon={ShieldAlert} title="You cannot decide on this request">{block}</Callout>}
                {(req.approvalsRequired ?? 1) > 1 && (
                  <Callout className="mb-4" tone={req.approvals?.length ? 'amber' : 'slate'} title={`Needs ${req.approvalsRequired} different approvers · ${req.approvals?.length ?? 0} given`}>
                    {req.approvals?.length ? `Approved so far by ${req.approvals.map((x) => L.empName(x.by)).join(', ')}. Another person must give the next approval.` : 'Your organisation requires a second, independent approval for this request.'}
                    {req.approvals?.some((x) => x.by === state.currentUserId) && <span className="mt-1 block font-medium">You have already approved this request.</span>}
                  </Callout>
                )}
                <div className="grid gap-4 md:grid-cols-[220px_1fr]">
                  <Field label="Approved duration" hint="Approvers may shorten the requested duration.">
                    <Select value={effDuration === null ? 'perm' : String(effDuration)} onChange={(e) => setDuration(e.target.value === 'perm' ? null : Number(e.target.value))}>
                      {DURATIONS.map((d) => <option key={d.label} value={d.hours === null ? 'perm' : d.hours}>{d.label}{d.hours === req.durationHours ? ' (requested)' : ''}</option>)}
                    </Select>
                  </Field>
                  <Field label="Comment" error={err} hint="Required when rejecting. Included in the audit trail.">
                    <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Reason for your decision…" />
                  </Field>
                </div>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <button className="btn-secondary" disabled={!!block} onClick={() => decide(false)}><X className="h-4 w-4" /> Reject</button>
                  <button className="btn-success" disabled={!!block} onClick={() => decide(true)}><Check className="h-4 w-4" /> Approve {effDuration !== null ? `for ${hoursLabel(effDuration)}` : 'permanently'}</button>
                </div>
              </Card>
            </motion.div>
          )}
        </div>
      ))}

      {tab === 'extensions' && (
        <Card pad={false}>
          {extensions.length === 0 ? <EmptyState icon={Timer} title="No pending extension requests" body="Holders of temporary access can request extensions from Temporary Access." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {extensions.map(({ a, x }) => (
                <li key={x.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
                  <Avatar name={L.empName(a.principalId)} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold">{L.empName(a.principalId)} · +{hoursLabel(x.requestedHours)}</p>
                    <p className="text-[12.5px] text-slate-500">{a.privileges.join(', ')} on {scopeLabel(a, state.databases)} · currently expires {relative(a.expiresAt, now)} · {a.extensions.filter((e) => e.status === 'Approved').length} prior extension(s)</p>
                    <p className="mt-1 text-[13px] text-slate-700 dark:text-slate-300">“{x.reason}”</p>
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-secondary btn-sm" disabled={!!P.blockReason(a.principalId, a.databaseId, 'extension')} title={P.blockReason(a.principalId, a.databaseId, 'extension') ?? undefined} onClick={async () => { if (await actions.decideExtension(a.id, x.id, false)) toast('info', 'Extension rejected'); }}>Reject</button>
                    <button className="btn-success btn-sm" disabled={!!P.blockReason(a.principalId, a.databaseId, 'extension')} title={P.blockReason(a.principalId, a.databaseId, 'extension') ?? undefined} onClick={async () => { if (await actions.decideExtension(a.id, x.id, true)) toast('success', 'Extension approved', `New expiry recorded for ${a.id}.`); }}>Approve</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === 'history' && (
        <Card pad={false}>
          <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <RequestStatusBadge s={r.status} />
                <span className="mono font-semibold">{r.id}</span>
                <span className="text-[13px]">{L.empName(r.requesterId)} · {r.privileges.join(', ')} on {scopeLabel(r, state.databases)}</span>
                <span className="ml-auto text-[12.5px] text-slate-500">by {L.empName(r.decidedBy)} · {relative(r.decidedAt, now)}</span>
                {r.comment && <p className="w-full pl-1 text-[12.5px] text-slate-500"><Info className="mr-1 inline h-3.5 w-3.5" />{r.comment}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        danger={confirm === 'reject'}
        title={confirm === 'approve' ? `Approve ${req?.id}?` : `Reject ${req?.id}?`}
        confirmLabel={confirm === 'approve' ? ((req?.approvalsRequired ?? 1) - (req?.approvals?.length ?? 0) > 1 ? 'Record my approval' : 'Approve & grant') : 'Reject request'}
        body={confirm === 'approve' ? `A ${effDuration === null ? 'permanent' : `${hoursLabel(effDuration)} temporary`} grant of ${req?.privileges.join(', ')} will be recorded for ${requester?.name}. The target database changes only when a connector operation is approved and executed.` : `${requester?.name} will be notified that the request was rejected.`}
        onConfirm={async () => {
          if (!req) return;
          const approve = confirm === 'approve';
          const res = await actions.decideRequest(req.id, approve, comment.trim(), duration);
          if (!res) return;
          const partial = approve && typeof res === 'object' && 'grantId' in res && !res.grantId;
          toast(approve ? 'success' : 'info', partial ? `Approval recorded for ${req.id}` : approve ? `${req.id} approved` : `${req.id} rejected`, partial ? 'A second, different approver must approve before access is granted.' : approve ? 'Grant recorded in PRIVEX and audit events written.' : 'Decision recorded in the audit trail.');
          setParams({});
        }}
      />
    </div>
  );
}
