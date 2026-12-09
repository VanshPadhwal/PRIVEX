import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardCheck, Plus, Check, Ban, PencilLine, CalendarClock, AlertTriangle, Download } from 'lucide-react';
import { differenceInDays } from 'date-fns';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Badge, Callout, Card, EmptyState, Field, Input, PageHeader, Progress, Select, Textarea } from '../../components/common/ui';
import { OriginBadge, PrivilegeChip, PrivilegeList } from '../../components/common/badges';
import { Modal } from '../../components/dialogs/Modal';
import { AccessDiffView } from '../../components/common/AccessDiffView';
import { computeEffective, diffAccess, graphWithAssignments, scopeLabel, withMemberships } from '../../services/permissions';
import { explainPermission } from '../../services/explainer';
import { fmtDate } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import { cx } from '../../utils/format';
import { hasPermission } from '../../services/authz';
import type { Privilege, ReviewDecision, ReviewItem } from '../../types';
import { ActionButton } from '../../components/common/ActionButton';

export function AccessReviews() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [selId, setSelId] = useState(state.campaigns[0]?.id ?? '');
  const campaign = state.campaigns.find((c) => c.id === selId) ?? state.campaigns[0];
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [decision, setDecision] = useState<{ item: ReviewItem; d: ReviewDecision } | null>(null);
  const [comment, setComment] = useState('');
  const [mod, setMod] = useState<Privilege[]>([]);
  const [err, setErr] = useState('');
  const [createOpen, setCreateOpen] = useState(params.get('new') === '1');
  const canDecide = campaign && (campaign.reviewerId === state.currentUserId || hasPermission(state.currentUserId, 'reviews.manage'));

  useEffect(() => { if (params.get('new') === '1') setCreateOpen(true); }, [params]);

  const items = useMemo(() => (campaign ? campaign.items.filter((i) => filter === 'all' || !i.decision) : []), [campaign, filter]);
  const byEmp = useMemo(() => {
    const m = new Map<string, ReviewItem[]>();
    for (const i of items) m.set(i.employeeId, [...(m.get(i.employeeId) ?? []), i]);
    return [...m.entries()];
  }, [items]);

  const impact = useMemo(() => {
    if (!decision || decision.d === 'keep') return null;
    const emp = L.emp(decision.item.employeeId)!;
    const before = computeEffective(emp, state, now);
    const i = decision.item;
    let after;
    if (i.origin === 'direct') {
      const a = state.assignments.find((x) => x.id === i.assignmentId)!;
      after = computeEffective(emp, graphWithAssignments(state, decision.d === 'modify' && mod.length ? [{ ...a, privileges: mod }] : [], [a.id]), now);
    } else {
      const subj = withMemberships(emp, i.viaId?.startsWith('G') ? { removeGroups: [i.viaId] } : { removeRoles: [i.viaId!] });
      const extra = decision.d === 'modify' && mod.length ? [{ ...state.assignments.find((x) => x.id === i.assignmentId)!, id: '__mod__', principalType: 'employee' as const, principalId: emp.id, privileges: mod }] : [];
      after = computeEffective(subj, graphWithAssignments(state, extra), now);
    }
    return diffAccess(before, after, state.databases);
  }, [decision, mod, state, now, L]);

  const open = (item: ReviewItem, d: ReviewDecision) => {
    setDecision({ item, d });
    setComment(d === 'keep' ? 'Access confirmed as required for current role.' : '');
    setMod(item.privileges.filter((p) => p === 'SELECT'));
    setErr('');
  };

  const submit = async () => {
    if (!decision || !campaign) return;
    if (decision.d !== 'keep' && comment.trim().length < 5) { setErr('Explain the decision (min. 5 characters).'); return; }
    if (decision.d === 'modify' && (!mod.length || mod.length >= decision.item.privileges.length)) { setErr('Select a reduced set of privileges.'); return; }
    if (!(await actions.reviewDecision(campaign.id, decision.item.id, decision.d, comment.trim(), decision.d === 'modify' ? mod : undefined))) return;
    toast('success', `Decision recorded: ${decision.d}`, decision.d === 'keep' ? 'Access certified.' : 'Access updated and audit events written.');
    setDecision(null);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Access certification"
        title="Access Reviews"
        description="Periodic certification campaigns where accountable reviewers confirm, revoke or reduce each permission. Revocations and modifications are applied immediately."
        actions={<button className="btn-primary" disabled={!hasPermission(state.currentUserId, 'reviews.manage')} title={hasPermission(state.currentUserId, 'reviews.manage') ? undefined : 'Only security officers and administrators can launch review campaigns.'} onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" /> New campaign</button>}
      />

      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {state.campaigns.map((c) => {
          const done = c.items.filter((i) => i.decision).length;
          const pct = c.items.length ? Math.round((done / c.items.length) * 100) : 100;
          const daysLeft = differenceInDays(new Date(c.deadline), now);
          return (
            <button key={c.id} onClick={() => setSelId(c.id)} className={cx('card p-4 text-left transition hover:shadow-pop', c.id === campaign?.id && 'ring-2 ring-brand-500')}>
              <div className="flex items-start justify-between gap-2">
                <span className="mono text-slate-400">{c.id}</span>
                <Badge tone={c.status === 'Completed' ? 'green' : daysLeft < 0 ? 'red' : daysLeft <= 3 ? 'amber' : 'blue'}>{c.status === 'Completed' ? 'Completed' : daysLeft < 0 ? 'Overdue' : `${daysLeft}d left`}</Badge>
              </div>
              <p className="mt-1 text-[14px] font-semibold text-slate-900 dark:text-white">{c.name}</p>
              <p className="mt-0.5 text-[12px] text-slate-500">Reviewer: {L.empName(c.reviewerId)} · due {fmtDate(c.deadline)}</p>
              <div className="mt-3 flex items-center gap-3"><Progress value={pct} tone={pct === 100 ? 'green' : 'blue'} /><span className="text-[12px] font-semibold tabular-nums">{pct}%</span></div>
              <p className="mt-1.5 text-[11.5px] text-slate-500">{done} of {c.items.length} decisions · {new Set(c.items.map((i) => i.employeeId)).size} employees · {c.items.filter((i) => i.decision === 'revoke').length} revoked · {c.items.filter((i) => i.decision === 'modify').length} modified</p>
            </button>
          );
        })}
      </div>

      {!campaign ? <Card><EmptyState icon={ClipboardCheck} title="No review campaigns" body="Create a campaign to certify access." /></Card> : (
        <Card
          title={campaign.name}
          subtitle={campaign.description}
          actions={
            <>
              <Select aria-label="Show items" value={filter} onChange={(e) => setFilter(e.target.value as 'pending' | 'all')} className="h-8 w-36 text-[13px]"><option value="pending">Pending only</option><option value="all">All items</option></Select>
              <ActionButton className="btn-secondary btn-sm" icon={Download} successLabel="Exported" onAction={() => { downloadCsv(`${campaign.id}-review.csv`, ['Item', 'Employee', 'Resource', 'Privileges', 'Origin', 'Via', 'Decision', 'New privileges', 'Comment', 'Decided by', 'Decided at'], campaign.items.map((i) => [i.id, L.empName(i.employeeId), scopeLabel(i, state.databases), i.privileges.join(' '), i.origin, i.viaLabel, i.decision ?? 'pending', i.modifiedPrivileges?.join(' '), i.comment, L.empName(i.decidedBy), i.decidedAt])); toast('success', 'Review exported'); }}>CSV</ActionButton>
            </>
          }
          pad={false}
        >
          {!canDecide && <Callout className="m-4" tone="amber" icon={AlertTriangle} title="Read-only">Only the assigned reviewer ({L.empName(campaign.reviewerId)}) or a governance administrator can record decisions.</Callout>}
          {byEmp.length === 0 ? <EmptyState icon={Check} title="All items reviewed" body="This campaign is complete." /> : byEmp.map(([empId, list]) => {
            const emp = L.emp(empId)!;
            return (
              <div key={empId} className="border-b border-slate-100 last:border-0 dark:border-white/[0.05]">
                <div className="flex items-center gap-3 bg-slate-50/70 px-5 py-2.5 dark:bg-white/[0.02]">
                  <Avatar name={emp.name} size={28} />
                  <span className="text-[13px] font-semibold">{emp.name}</span>
                  <span className="text-[12px] text-slate-500">{emp.title} · {L.deptName(emp.departmentId)}</span>
                  {emp.status !== 'active' && <Badge tone="red">{emp.status}</Badge>}
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-white/[0.04]">
                  {list.map((i) => (
                    <li key={i.id} className="flex flex-col gap-3 px-5 py-3 lg:flex-row lg:items-center">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12.5px]">{scopeLabel(i, state.databases)}</span><PrivilegeList privs={i.privileges} /><OriginBadge origin={i.origin} /></div>
                        <p className="mt-1 text-[12px] text-slate-500">{i.origin === 'direct' ? 'Direct grant' : `via ${i.viaLabel}`} · {explainPermission(i.privileges, i, state.databases, emp.name.split(' ')[0])}</p>
                      </div>
                      {i.decision ? (
                        <div className="text-right text-[12px]">
                          <Badge tone={i.decision === 'keep' ? 'green' : i.decision === 'revoke' ? 'red' : 'amber'}>{i.decision === 'keep' ? 'Kept' : i.decision === 'revoke' ? 'Revoked' : `Modified → ${i.modifiedPrivileges?.join(', ')}`}</Badge>
                          <p className="mt-1 text-slate-500">{L.empName(i.decidedBy)} · {fmtDate(i.decidedAt)}</p>
                          {i.comment && <p className="mt-0.5 max-w-[260px] text-slate-500" title={i.comment}>“{i.comment}”</p>}
                        </div>
                      ) : (
                        <div className="flex shrink-0 gap-1.5">
                          <button className="btn-secondary btn-sm" disabled={!canDecide} onClick={() => open(i, 'keep')}><Check className="h-3.5 w-3.5 text-success-500" /> Keep</button>
                          <button className="btn-secondary btn-sm" disabled={!canDecide || i.privileges.length < 2} title={i.privileges.length < 2 ? 'Single privilege — keep or revoke' : ''} onClick={() => open(i, 'modify')}><PencilLine className="h-3.5 w-3.5 text-warning-500" /> Modify</button>
                          <button className="btn-secondary btn-sm" disabled={!canDecide} onClick={() => open(i, 'revoke')}><Ban className="h-3.5 w-3.5 text-critical-500" /> Revoke</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </Card>
      )}

      <Modal open={!!decision} onClose={() => setDecision(null)} size="lg" title={decision ? `${decision.d === 'keep' ? 'Keep' : decision.d === 'revoke' ? 'Revoke' : 'Modify'} access` : ''} subtitle={decision && `${L.empName(decision.item.employeeId)} · ${scopeLabel(decision.item, state.databases)}`}
        footer={<><button className="btn-secondary" onClick={() => setDecision(null)}>Cancel</button><button className={decision?.d === 'revoke' ? 'btn-danger' : 'btn-primary'} onClick={submit}>Record decision</button></>}>
        {decision && (
          <div className="space-y-4">
            {decision.d !== 'keep' && decision.item.origin !== 'direct' && (
              <Callout tone="amber" icon={AlertTriangle} title="Inherited access">
                This permission is inherited via <b>{decision.item.viaLabel}</b>. {decision.d === 'revoke' ? `PRIVEX will remove ${L.empName(decision.item.employeeId).split(' ')[0]} from ${decision.item.viaLabel.split(' → ')[0]}, which may remove other permissions too — see the impact below.` : 'PRIVEX will remove the membership and replace it with a narrower direct grant.'}
              </Callout>
            )}
            {decision.d === 'modify' && (
              <div>
                <p className="label">Keep only these privileges</p>
                <div className="flex flex-wrap gap-2">
                  {decision.item.privileges.map((p) => (
                    <label key={p} className={cx('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5', mod.includes(p) ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-500/10' : 'border-slate-200 dark:border-white/10')}>
                      <input type="checkbox" className="accent-brand-500" checked={mod.includes(p)} onChange={() => setMod((m) => (m.includes(p) ? m.filter((x) => x !== p) : [...m, p]))} /><PrivilegeChip p={p} />
                    </label>
                  ))}
                </div>
              </div>
            )}
            {impact && <AccessDiffView diff={impact} dbs={state.databases} verb={decision.d === 'revoke' ? 'revoke' : 'change'} subject={L.empName(decision.item.employeeId).split(' ')[0]!} />}
            <Field label="Reviewer comment" required={decision.d !== 'keep'} error={err}><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          </div>
        )}
      </Modal>

      <CreateCampaign open={createOpen} onClose={() => { setCreateOpen(false); setParams({}); }} onCreated={(id) => setSelId(id)} />
    </div>
  );
}

function CreateCampaign({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const [name, setName] = useState('');
  const [reviewer, setReviewer] = useState('E002');
  const [dept, setDept] = useState('ENG');
  const [dbs, setDbs] = useState<string[]>([]);
  const [days, setDays] = useState(14);
  const [err, setErr] = useState('');
  const members = state.employees.filter((e) => e.departmentId === dept);
  const itemCount = members.reduce((n, e) => n + computeEffective(e, state, now).filter((x) => !dbs.length || dbs.includes(x.databaseId)).length, 0);

  return (
    <Modal open={open} onClose={onClose} size="lg" title="New access review campaign" subtitle="PRIVEX snapshots each person's effective permissions into review items."
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={async () => {
        if (name.trim().length < 5) { setErr('Give the campaign a descriptive name.'); return; }
        if (!itemCount) { setErr('The selected scope contains no permissions to review.'); return; }
        const id = await actions.createCampaign({ name: name.trim(), description: `Certification of ${state.departments.find((d) => d.id === dept)?.name} access${dbs.length ? ` to ${dbs.map((d) => state.databases.find((x) => x.id === d)?.name).join(', ')}` : ''}.`, reviewerId: reviewer, employeeIds: members.map((m) => m.id), databaseIds: dbs.length ? dbs : null, deadlineDays: days });
        if (!id) return;
        toast('success', 'Campaign created', `${itemCount} review items assigned.`);
        onCreated(id);
        onClose();
        setName('');
      }}><CalendarClock className="h-4 w-4" /> Launch campaign</button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Campaign name" required error={err}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Q1 2027 Finance Access Certification" /></Field></div>
        <Field label="Department under review"><Select value={dept} onChange={(e) => setDept(e.target.value)}>{state.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
        <Field label="Reviewer"><Select value={reviewer} onChange={(e) => setReviewer(e.target.value)}>{state.employees.filter((e) => e.status === 'active' && e.accountType === 'human').map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
        <Field label="Deadline"><Select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}</Select></Field>
        <div className="sm:col-span-2">
          <p className="label">Databases in scope (none selected = all)</p>
          <div className="flex flex-wrap gap-2">{state.databases.map((d) => <label key={d.id} className={cx('flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px]', dbs.includes(d.id) ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-500/10' : 'border-slate-200 dark:border-white/10')}><input type="checkbox" className="accent-brand-500" checked={dbs.includes(d.id)} onChange={() => setDbs((x) => (x.includes(d.id) ? x.filter((y) => y !== d.id) : [...x, d.id]))} />{d.name}</label>)}</div>
        </div>
      </div>
      <Callout className="mt-4" tone="blue">{members.length} employees · {itemCount} effective permissions will become review items.</Callout>
    </Modal>
  );
}
