import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Siren, ShieldAlert, ClipboardCheck, Ban, Clock, NotebookPen, AlertOctagon } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Callout, Card, EmptyState, Field, Input, KeyValue, PageHeader, Select, StatCard, Textarea } from '../../components/common/ui';
import { PrivilegeChip, PrivilegeList } from '../../components/common/badges';
import { Modal, ConfirmDialog } from '../../components/dialogs/Modal';
import { PermissionExplainer } from '../../components/common/PermissionExplainer';
import { scopeLabel } from '../../services/permissions';
import { durationLabel, fmtDateTime, relative } from '../../utils/time';
import { cx } from '../../utils/format';
import { canDecideOnDatabase, decisionBlockReason, isGovernanceAdmin } from '../../services/authz';
import { ALL_PRIVILEGES, type EmergencyAccess, type Privilege } from '../../types';

export function EmergencyAccessPage() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get('new') === '1');
  const [form, setForm] = useState({ requesterId: state.currentUserId, databaseId: 'DB01', schema: '', privileges: ['SELECT', 'UPDATE'] as Privilege[], reason: '', incidentRef: '', durationHours: 2 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [review, setReview] = useState<EmergencyAccess | null>(null);
  const [outcome, setOutcome] = useState<'Justified' | 'Not justified' | 'Needs follow-up'>('Justified');
  const [notes, setNotes] = useState('');
  const [revoke, setRevoke] = useState<EmergencyAccess | null>(null);
  const [actionNote, setActionNote] = useState<Record<string, string>>({});

  useEffect(() => { if (params.get('new') === '1') setOpen(true); }, [params]);
  const db = L.db(form.databaseId)!;
  const activeList = state.emergencies.filter((e) => e.status === 'Active');
  const pendingReview = state.emergencies.filter((e) => e.status !== 'Active' && e.review.status === 'Pending');

  const validate = () => {
    const e: Record<string, string> = {};
    if (!/^INC-\d{3,}$/.test(form.incidentRef.trim())) e.incidentRef = 'Use the incident number format INC-1234.';
    if (form.reason.trim().length < 20) e.reason = 'Describe the incident and why normal approval cannot wait (min. 20 characters).';
    if (!form.privileges.length) e.privileges = 'Select the minimum privileges required.';
    if (state.emergencies.some((x) => x.status === 'Active' && x.requesterId === form.requesterId && x.databaseId === form.databaseId)) e.databaseId = 'This person already has active break-glass access to this database.';
    setErrors(e);
    return !Object.keys(e).length;
  };
  const close = () => { setOpen(false); setStep(1); setTyped(''); setParams({}); };

  return (
    <div>
      <PageHeader
        eyebrow="Break-glass access"
        title="Emergency Access"
        description="When an incident cannot wait for approval, break-glass access activates immediately — time-boxed, fully recorded, and subject to a mandatory post-incident review."
        actions={<button className="btn-danger" onClick={() => setOpen(true)}><Siren className="h-4 w-4" /> Activate break-glass</button>}
      />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Active break-glass sessions" value={activeList.length} icon={Siren} tone="red" />
        <StatCard label="Reviews pending" value={pendingReview.length} icon={ClipboardCheck} tone="amber" hint="mandatory after every activation" />
        <StatCard label="Total activations" value={state.emergencies.length} icon={AlertOctagon} tone="slate" />
        <StatCard label="Reviewed" value={state.emergencies.filter((e) => e.review.status === 'Completed').length} icon={ShieldAlert} tone="green" />
      </div>
      <Callout className="mb-6" tone="red" icon={ShieldAlert} title="Break-glass policy">Use only for active production incidents. Access bypasses approval but is limited to 8 hours, notifies the security team, records every action and must be reviewed after it ends. Misuse is a disciplinary matter.</Callout>

      {state.emergencies.length === 0 ? <Card><EmptyState icon={Siren} title="No emergency access has been used" /></Card> : (
        <div className="space-y-4">
          {state.emergencies.map((e) => (
            <Card key={e.id}>
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                <div className="flex flex-1 items-start gap-3">
                  <span className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-xl', e.status === 'Active' ? 'animate-pulse bg-critical-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-white/10')}><Siren className="h-5 w-5" /></span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><span className="mono font-semibold">{e.id}</span><Badge tone="slate">{e.incidentRef}</Badge><Badge tone={e.status === 'Active' ? 'red' : 'slate'} dot>{e.status}</Badge><Badge tone={e.review.status === 'Completed' ? 'green' : 'amber'}>{e.review.status === 'Completed' ? `Reviewed: ${e.review.outcome}` : 'Review pending'}</Badge></div>
                    <p className="mt-1 text-[13.5px] font-medium">{L.empName(e.requesterId)} · <span className="font-mono text-[12.5px]">{scopeLabel(e, state.databases)}</span> <PrivilegeList privs={e.privileges} /></p>
                    <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">{e.reason}</p>
                    <p className="mt-1 text-[12px] text-slate-500">{fmtDateTime(e.activatedAt)} → {fmtDateTime(e.expiresAt)} ({durationLabel(e.activatedAt, e.expiresAt)}){e.status === 'Active' && <b className="text-critical-600"> · ends {relative(e.expiresAt, now)}</b>}</p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {e.status === 'Active' && (e.requesterId === state.currentUserId || canDecideOnDatabase(state, state.currentUserId, e.databaseId)) && <button className="btn-secondary btn-sm" onClick={() => setRevoke(e)}><Ban className="h-3.5 w-3.5" /> End now</button>}
                  {e.status !== 'Active' && e.review.status === 'Pending' && <button className="btn-primary btn-sm" onClick={() => { setReview(e); setNotes(''); setOutcome('Justified'); }}><ClipboardCheck className="h-3.5 w-3.5" /> Complete review</button>}
                </div>
              </div>
              <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 dark:border-white/[0.06] lg:grid-cols-2">
                <div>
                  <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Recorded actions</p>
                  <ol className="space-y-1.5">{e.actions.map((a, i) => <li key={i} className="flex gap-2 text-[12.5px]"><Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="text-slate-500">{fmtDateTime(a.at)}</span><span className="text-slate-700 dark:text-slate-300">{a.text}</span></li>)}</ol>
                  {e.status === 'Active' && (e.requesterId === state.currentUserId || isGovernanceAdmin(state.currentUserId)) && (
                    <div className="mt-2 flex gap-2">
                      <input className="input h-8 text-[13px]" value={actionNote[e.id] ?? ''} onChange={(ev) => setActionNote({ ...actionNote, [e.id]: ev.target.value })} placeholder="Log an action taken (e.g. query executed)…" />
                      <button className="btn-secondary btn-sm" disabled={!actionNote[e.id]?.trim()} onClick={() => { actions.logEmergencyAction(e.id, actionNote[e.id]!.trim()); setActionNote({ ...actionNote, [e.id]: '' }); }}><NotebookPen className="h-3.5 w-3.5" /></button>
                    </div>
                  )}
                </div>
                {e.review.status === 'Completed' && <div><p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Post-incident review</p><KeyValue items={[{ k: 'Outcome', v: e.review.outcome }, { k: 'Reviewer', v: L.empName(e.review.reviewerId) }, { k: 'Completed', v: fmtDateTime(e.review.completedAt) }, { k: 'Notes', v: e.review.notes }]} /></div>}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal focus open={open} onClose={close} size="lg" title={<span className="flex items-center gap-2"><Siren className="h-[18px] w-[18px] text-critical-500" /> Activate break-glass access</span>} subtitle="Bypasses normal approval. Every field is mandatory and recorded."
        footer={step === 1 ? <><button className="btn-secondary" onClick={close}>Cancel</button><button className="btn-danger" onClick={() => validate() && setStep(2)}>Continue</button></> : <><button className="btn-secondary" onClick={() => setStep(1)}>Back</button><button className="btn-danger" disabled={typed.trim() !== form.incidentRef.trim()} onClick={() => {
          const id = actions.activateEmergency({ requesterId: isGovernanceAdmin(state.currentUserId) ? form.requesterId : state.currentUserId, databaseId: form.databaseId, schema: form.schema || undefined, privileges: form.privileges, reason: form.reason.trim(), incidentRef: form.incidentRef.trim(), durationHours: form.durationHours });
          if (!id) { toast('error', 'Break-glass not activated', 'The request did not pass policy checks for your persona.'); return; }
          toast('warning', `${id} activated`, `Break-glass access is live for ${form.durationHours}h. Security has been notified.`);
          close();
          setForm({ ...form, reason: '', incidentRef: '' });
        }}>Activate now</button></>}>
        {step === 1 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Requesting employee" required hint={isGovernanceAdmin(state.currentUserId) ? undefined : 'Break-glass is self-service: you can only activate it for yourself.'}><Select value={isGovernanceAdmin(state.currentUserId) ? form.requesterId : state.currentUserId} disabled={!isGovernanceAdmin(state.currentUserId)} onChange={(e) => setForm({ ...form, requesterId: e.target.value })}>{state.employees.filter((e) => e.status === 'active' && e.accountType === 'human').map((e) => <option key={e.id} value={e.id}>{e.name} — {e.title}</option>)}</Select></Field>
            <Field label="Incident reference" required error={errors.incidentRef}><Input value={form.incidentRef} onChange={(e) => setForm({ ...form, incidentRef: e.target.value.toUpperCase() })} placeholder="INC-4520" /></Field>
            <Field label="Database" required error={errors.databaseId}><Select value={form.databaseId} onChange={(e) => setForm({ ...form, databaseId: e.target.value, schema: '' })}>{state.databases.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.environment})</option>)}</Select></Field>
            <Field label="Schema"><Select value={form.schema} onChange={(e) => setForm({ ...form, schema: e.target.value })}><option value="">Entire database</option>{db.schemas.map((s) => <option key={s.name}>{s.name}</option>)}</Select></Field>
            <div className="sm:col-span-2">
              <span className="label">Required permission<span className="text-critical-500">*</span></span>
              <div className="flex flex-wrap gap-2">{ALL_PRIVILEGES.map((p) => <label key={p} className={cx('flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1', form.privileges.includes(p) ? 'border-critical-500 bg-critical-50/60 dark:bg-critical-500/10' : 'border-slate-200 dark:border-white/10')}><input type="checkbox" className="accent-critical-500" checked={form.privileges.includes(p)} onChange={() => setForm({ ...form, privileges: form.privileges.includes(p) ? form.privileges.filter((x) => x !== p) : [...form.privileges, p] })} /><PrivilegeChip p={p} /></label>)}</div>
              {errors.privileges && <span className="mt-1 block text-xs font-medium text-critical-600">{errors.privileges}</span>}
            </div>
            <Field label="Expiry" required hint="Hard maximum: 8 hours."><Select value={form.durationHours} onChange={(e) => setForm({ ...form, durationHours: Number(e.target.value) })}>{[1, 2, 4, 8].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? 's' : ''} — until {fmtDateTime(new Date(now.getTime() + h * 3_600_000).toISOString())}</option>)}</Select></Field>
            <div className="sm:col-span-2"><Field label="Emergency reason" required error={errors.reason}><Textarea rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="What is broken, what is the business impact, and why can't this wait for approval?" /></Field></div>
          </div>
        ) : (
          <div className="space-y-4">
            <PermissionExplainer privileges={form.privileges} scope={{ databaseId: form.databaseId, schema: form.schema || undefined }} dbs={state.databases} principal={L.empName(form.requesterId)} subject={L.empName(form.requesterId).split(' ')[0]} />
            <Callout tone="red" icon={AlertOctagon} title="Confirm activation">Access starts immediately for {form.durationHours} hour(s) without approval. The security team is notified and a post-incident review becomes mandatory. Type <b className="font-mono">{form.incidentRef}</b> to confirm.</Callout>
            <Input value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} placeholder={form.incidentRef} aria-label="Type incident reference to confirm" />
          </div>
        )}
      </Modal>

      <Modal open={!!review} onClose={() => setReview(null)} title={`Post-incident review — ${review?.id}`} subtitle={review && `${review.incidentRef} · ${L.empName(review.requesterId)}`} footer={<><button className="btn-secondary" onClick={() => setReview(null)}>Cancel</button><button className="btn-primary" disabled={notes.trim().length < 15 || !!(review && decisionBlockReason(state, state.currentUserId, review.requesterId, review.databaseId, 'break-glass session'))} onClick={() => { if (review) { actions.completeEmergencyReview(review.id, outcome, notes.trim()); toast('success', 'Review completed', `${review.id} closed as “${outcome}”.`); setReview(null); } }}>Complete review</button></>}>
        {review && (
          <div className="space-y-4">
            {decisionBlockReason(state, state.currentUserId, review.requesterId, review.databaseId, 'break-glass session') && <Callout tone="red" icon={ShieldAlert}>{review.requesterId === state.currentUserId ? 'The person who used break-glass access cannot review it.' : decisionBlockReason(state, state.currentUserId, review.requesterId, review.databaseId, 'break-glass session')} Switch persona.</Callout>}
            <div className="rounded-xl bg-slate-50 p-3 text-[13px] dark:bg-white/5"><p className="font-medium">Stated reason</p><p className="mt-1 text-slate-600 dark:text-slate-300">{review.reason}</p></div>
            <div><p className="label">Actions recorded during the session</p><ul className="space-y-1 text-[12.5px]">{review.actions.map((a, i) => <li key={i}>• {fmtDateTime(a.at)} — {a.text}</li>)}</ul></div>
            <Field label="Outcome" required><Select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}><option>Justified</option><option>Needs follow-up</option><option>Not justified</option></Select></Field>
            <Field label="Review notes" required hint="Minimum 15 characters. Include whether actions matched the stated purpose."><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
        )}
      </Modal>
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} danger title={`End ${revoke?.id} now?`} body="The break-glass grant is revoked immediately and the post-incident review becomes due." confirmLabel="End session" onConfirm={() => { if (revoke) { actions.revokeEmergency(revoke.id); toast('success', `${revoke.id} ended`); } }} />
    </div>
  );
}
