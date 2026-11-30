import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UserPlus, ArrowLeftRight, UserX, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Callout, Card, Field, Input, Segmented, Select } from '../../components/common/ui';
import { OriginBadge, PrivilegeList } from '../../components/common/badges';
import { AccessDiffView } from '../../components/common/AccessDiffView';
import { ConfirmDialog } from '../../components/dialogs/Modal';
import { aggregate, computeEffective, diffAccess, graphWithAssignments, isAssignmentActive, scopeLabel, withMemberships } from '../../services/permissions';
import { cx } from '../../utils/format';
import { usePermissions } from '../../hooks/usePermissions';
import { ADMIN_ONLY_MESSAGE, isGovernanceAdmin } from '../../services/authz';

type Mode = 'joiner' | 'mover' | 'leaver';

export function JML() {
  const [params, setParams] = useSearchParams();
  const mode = (params.get('mode') as Mode) || 'joiner';
  const P = usePermissions();
  return (
    <div className="space-y-5">
      {!P.isAdmin && <Callout tone="amber" icon={AlertTriangle} title="Preview only">{ADMIN_ONLY_MESSAGE}</Callout>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={mode}
          onChange={(m) => setParams({ tab: 'jml', mode: m })}
          options={[
            { id: 'joiner', label: <><UserPlus className="h-4 w-4" /> Joiner</> },
            { id: 'mover', label: <><ArrowLeftRight className="h-4 w-4" /> Mover</> },
            { id: 'leaver', label: <><UserX className="h-4 w-4" /> Leaver</> },
          ]}
        />
        <p className="text-[13px] text-slate-500">Lifecycle changes are previewed as before/after access before anything is applied.</p>
      </div>
      {mode === 'joiner' && <Joiner />}
      {mode === 'mover' && <Mover initial={params.get('emp')} />}
      {mode === 'leaver' && <Leaver initial={params.get('emp')} />}
    </div>
  );
}

function GroupPicker({ selected, onToggle, recommended }: { selected: string[]; onToggle: (id: string) => void; recommended: string[] }) {
  const { state } = useStore();
  const L = useLookup();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {state.groups.map((g) => (
        <label key={g.id} className={cx('flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition', selected.includes(g.id) ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-500/10' : 'border-slate-200 hover:border-slate-300 dark:border-white/10')}>
          <input type="checkbox" className="mt-0.5 accent-brand-500" checked={selected.includes(g.id)} onChange={() => onToggle(g.id)} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-[13px] font-medium">{g.name}{recommended.includes(g.id) && <Badge tone="green">Baseline</Badge>}</span>
            <span className="block text-[11.5px] text-slate-500">{L.deptName(g.departmentId)} · roles: {g.roleIds.map((r) => L.role(r)?.name).join(', ')}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function Joiner() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const [form, setForm] = useState({ name: '', email: '', title: '', departmentId: 'ENG', managerId: 'E002', location: 'Bengaluru' });
  const [groups, setGroups] = useState<string[]>(state.departments.find((d) => d.id === 'ENG')!.baselineGroupIds);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const dept = state.departments.find((d) => d.id === form.departmentId)!;

  const diff = useMemo(() => {
    const subj = { id: 'NEW', name: form.name || 'New joiner', groupIds: groups, roleIds: [] };
    return diffAccess([], computeEffective(subj, state, now), state.databases);
  }, [groups, form.name, state, now]);

  const validate = () => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 3) e.name = 'Enter the full name.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) e.email = 'Enter a valid work email.';
    else if (state.employees.some((x) => x.email.toLowerCase() === form.email.toLowerCase())) e.email = 'An employee with this email already exists.';
    if (form.title.trim().length < 2) e.title = 'Enter a designation.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="New joiner" subtitle="PRIVEX proposes baseline access from the department's standard groups.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required error={errors.name}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Isha Banerjee" /></Field>
          <Field label="Work email" required error={errors.email}><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="isha.banerjee@veridian.example" /></Field>
          <Field label="Designation" required error={errors.title}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Backend Developer" /></Field>
          <Field label="Location"><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
          <Field label="Department" required>
            <Select value={form.departmentId} onChange={(e) => { const d = state.departments.find((x) => x.id === e.target.value)!; setForm({ ...form, departmentId: d.id, managerId: d.headId }); setGroups(d.baselineGroupIds); }}>
              {state.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Manager">
            <Select value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })}>
              {state.employees.filter((e) => e.status === 'active' && e.accountType === 'human').map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Select>
          </Field>
        </div>
        <p className="mb-2 mt-5 text-[13px] font-semibold">Initial group memberships</p>
        <GroupPicker selected={groups} recommended={dept.baselineGroupIds} onToggle={(id) => setGroups((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]))} />
        {groups.some((g) => !dept.baselineGroupIds.includes(g)) && <Callout className="mt-3" tone="amber" icon={AlertTriangle}>Groups outside the {dept.name} baseline were selected. Prefer requesting extra access after day one so it is justified and approved.</Callout>}
        <div className="mt-5 flex justify-end"><button className="btn-primary" disabled={!isGovernanceAdmin(state.currentUserId)} onClick={() => validate() && setConfirm(true)}><UserPlus className="h-4 w-4" /> Review & onboard</button></div>
      </Card>
      <Card title="Day-one access preview" subtitle="Effective access the joiner will receive">
        <AccessDiffView diff={diff} dbs={state.databases} verb="grant" subject={form.name.split(' ')[0] || 'the joiner'} />
      </Card>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Onboard ${form.name}?`}
        confirmLabel="Create employee & grant access"
        body={`${form.name} will join ${dept.name} with ${groups.length} group membership(s), receiving access to ${diff.afterTables} table(s). Each membership is recorded in the audit trail.`}
        onConfirm={async () => {
          const id = await actions.onboardEmployee({ ...form, groupIds: groups });
          if (!id) return;
          toast('success', 'Joiner onboarded', `${form.name} (${id}) created with baseline access.`);
          setForm({ name: '', email: '', title: '', departmentId: form.departmentId, managerId: form.managerId, location: form.location });
        }}
      />
    </div>
  );
}

function Mover({ initial }: { initial: string | null }) {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const candidates = state.employees.filter((e) => e.status === 'active' && e.accountType === 'human');
  const [empId, setEmpId] = useState(initial && candidates.some((c) => c.id === initial) ? initial : 'E012');
  const emp = L.emp(empId)!;
  const [deptId, setDeptId] = useState(emp.departmentId === 'DATA' ? 'FIN' : 'DATA');
  const [title, setTitle] = useState('');
  const [remove, setRemove] = useState<string[]>([]);
  const [add, setAdd] = useState<string[]>([]);
  const [revoke, setRevoke] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const newDept = state.departments.find((d) => d.id === deptId)!;
  const directGrants = state.assignments.filter((a) => a.principalType === 'employee' && a.principalId === emp.id && isAssignmentActive(a, now));

  // PRIVEX mover analysis: what should be removed / added for the new job.
  useEffect(() => {
    const e = state.employees.find((x) => x.id === empId)!;
    setRemove(e.groupIds.filter((g) => {
      const grp = state.groups.find((x) => x.id === g);
      return grp?.departmentId && grp.departmentId !== deptId;
    }));
    setAdd(state.departments.find((d) => d.id === deptId)!.baselineGroupIds.filter((g) => !e.groupIds.includes(g)));
    setRevoke(state.assignments.filter((a) => a.principalType === 'employee' && a.principalId === e.id && isAssignmentActive(a, now) && state.databases.find((d) => d.id === a.databaseId)?.departmentId !== deptId).map((a) => a.id));
    setTitle(e.title);
  }, [empId, deptId]); // eslint-disable-line react-hooks/exhaustive-deps

  const before = useMemo(() => computeEffective(emp, state, now), [emp, state, now]);
  const after = useMemo(() => computeEffective(withMemberships(emp, { removeGroups: remove, addGroups: add }), graphWithAssignments(state, [], revoke), now), [emp, state, now, remove, add, revoke]);
  const diff = useMemo(() => diffAccess(before, after, state.databases), [before, after, state.databases]);
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="Employee transfer" subtitle="PRIVEX identifies access that belongs to the old job.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Employee">
            <Select value={empId} onChange={(e) => setEmpId(e.target.value)}>
              {candidates.map((e) => <option key={e.id} value={e.id}>{e.name} — {L.deptName(e.departmentId)}</option>)}
            </Select>
          </Field>
          <Field label="New department">
            <Select value={deptId} onChange={(e) => setDeptId(e.target.value)}>
              {state.departments.filter((d) => d.id !== emp.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="New designation"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="New manager"><Input value={L.empName(newDept.headId)} disabled /></Field>
        </div>
        <div className="mt-5 space-y-4">
          <div>
            <p className="mb-2 text-[13px] font-semibold">Remove memberships tied to {L.deptName(emp.departmentId)}</p>
            {emp.groupIds.length === 0 && <p className="text-[13px] text-slate-500">No group memberships.</p>}
            {emp.groupIds.map((g) => (
              <label key={g} className="mb-1.5 flex items-center gap-2 text-[13px]"><input type="checkbox" className="accent-critical-500" checked={remove.includes(g)} onChange={() => toggle(remove, setRemove, g)} />{L.group(g)?.name}<span className="text-slate-400">({L.deptName(L.group(g)?.departmentId)})</span></label>
            ))}
          </div>
          <div>
            <p className="mb-2 text-[13px] font-semibold">Direct grants to review</p>
            {directGrants.length === 0 && <p className="text-[13px] text-slate-500">No direct grants.</p>}
            {directGrants.map((a) => (
              <label key={a.id} className="mb-1.5 flex flex-wrap items-center gap-2 text-[13px]">
                <input type="checkbox" className="accent-critical-500" checked={revoke.includes(a.id)} onChange={() => toggle(revoke, setRevoke, a.id)} />
                <span className="font-mono text-[12px]">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} />
                {revoke.includes(a.id) && <Badge tone="red">revoke</Badge>}
              </label>
            ))}
          </div>
          <div>
            <p className="mb-2 text-[13px] font-semibold">Add {newDept.name} baseline</p>
            {state.groups.filter((g) => g.departmentId === deptId).map((g) => (
              <label key={g.id} className="mb-1.5 flex items-center gap-2 text-[13px]"><input type="checkbox" className="accent-brand-500" checked={add.includes(g.id)} disabled={emp.groupIds.includes(g.id)} onChange={() => toggle(add, setAdd, g.id)} />{g.name}{newDept.baselineGroupIds.includes(g.id) && <Badge tone="green">Baseline</Badge>}</label>
            ))}
          </div>
        </div>
        <div className="mt-5 flex justify-end"><button className="btn-primary" onClick={() => setConfirm(true)} disabled={!title.trim() || !isGovernanceAdmin(state.currentUserId)}><ArrowLeftRight className="h-4 w-4" /> Apply transfer</button></div>
      </Card>
      <div className="space-y-6">
        <Card title="Before vs after transfer" subtitle={`${emp.name}: ${L.deptName(emp.departmentId)} → ${newDept.name}`}>
          <AccessDiffView diff={diff} dbs={state.databases} verb="change" subject={emp.name.split(' ')[0]!} title="Transfer impact" />
        </Card>
        <Card title="Side-by-side comparison" pad={false}>
          <div className="grid md:grid-cols-2">
            {[{ t: 'Before', list: aggregate(before) }, { t: 'After', list: aggregate(after) }].map((c, i) => (
              <div key={c.t} className={cx('p-4', i === 0 && 'border-b border-slate-100 dark:border-white/5 md:border-b-0 md:border-r')}>
                <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">{c.t} · {c.list.length} scopes</p>
                <ul className="space-y-1.5">
                  {c.list.map((a) => <li key={a.key} className="flex flex-wrap items-center justify-between gap-1 text-[12px]"><span className="font-mono">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} /></li>)}
                  {!c.list.length && <li className="text-[12.5px] text-slate-500">No access</li>}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Transfer ${emp.name} to ${newDept.name}?`}
        confirmLabel="Apply transfer"
        body={`${remove.length} membership(s) removed, ${add.length} added, ${revoke.length} direct grant(s) revoked. Access to ${diff.removedTables.length} table(s) will be removed.`}
        onConfirm={async () => {
          if (!(await actions.transferEmployee({ employeeId: emp.id, departmentId: deptId, title, managerId: newDept.headId, removeGroupIds: remove, addGroupIds: add, revokeAssignmentIds: revoke }))) return;
          toast('success', 'Mover workflow complete', `${emp.name} transferred to ${newDept.name}. Audit events recorded.`);
        }}
      />
    </div>
  );
}

function Leaver({ initial }: { initial: string | null }) {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [empId, setEmpId] = useState(initial ?? 'E019');
  const [confirm, setConfirm] = useState(false);
  const emp = L.emp(empId)!;
  const eff = useMemo(() => computeEffective(emp, state, now), [emp, state, now]);
  const direct = state.assignments.filter((a) => a.principalType === 'employee' && a.principalId === emp.id && isAssignmentActive(a, now));

  return (
    <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
      <Card title="Leaver de-provisioning" subtitle="Identify and revoke every permission the person holds.">
        <Field label="Employee">
          <Select value={empId} onChange={(e) => setEmpId(e.target.value)}>
            {state.employees.map((e) => <option key={e.id} value={e.id}>{e.name} {e.status !== 'active' ? `(${e.status})` : ''}</option>)}
          </Select>
        </Field>
        <div className="mt-4 space-y-2 text-[13px]">
          <div className="flex justify-between"><span className="text-slate-500">Status</span><Badge tone={emp.status === 'active' ? 'green' : 'red'}>{emp.status}</Badge></div>
          <div className="flex justify-between"><span className="text-slate-500">Group memberships</span><b>{emp.groupIds.length}</b></div>
          <div className="flex justify-between"><span className="text-slate-500">Direct roles</span><b>{emp.roleIds.length}</b></div>
          <div className="flex justify-between"><span className="text-slate-500">Direct grants</span><b>{direct.length}</b></div>
          <div className="flex justify-between"><span className="text-slate-500">Effective permission paths</span><b>{eff.length}</b></div>
        </div>
        {emp.status === 'terminated' && eff.length > 0 && <Callout className="mt-4" tone="red" icon={AlertTriangle} title="Orphaned access detected">{emp.name} is already terminated in HR but still holds {eff.length} effective permissions via group memberships.</Callout>}
        {eff.length === 0 && emp.status === 'terminated' && <Callout className="mt-4" tone="green" icon={CheckCircle2}>No remaining access — de-provisioning is complete.</Callout>}
        <button className="btn-danger mt-5 w-full" disabled={(eff.length === 0 && emp.status === 'terminated') || !isGovernanceAdmin(state.currentUserId)} onClick={() => setConfirm(true)}><UserX className="h-4 w-4" /> Revoke all access & deactivate</button>
      </Card>
      <Card title={`Permissions requiring revocation (${eff.length})`} subtitle="Direct grants are revoked; inherited access is removed by removing the membership that provides it." pad={false}>
        {eff.length === 0 ? <p className="p-6 text-center text-[13px] text-slate-500">Nothing to revoke.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[560px]">
            <thead><tr><th className="th">Resource</th><th className="th">Privileges</th><th className="th">Origin</th><th className="th">Removed by</th></tr></thead>
            <tbody>
              {eff.map((e) => (
                <tr key={e.key} className="tr-hover">
                  <td className="td font-mono text-[12.5px]">{scopeLabel(e, state.databases)}</td>
                  <td className="td"><PrivilegeList privs={e.privileges} /></td>
                  <td className="td"><OriginBadge origin={e.origin} /></td>
                  <td className="td text-[12.5px] text-slate-500">{e.origin === 'direct' ? `Revoke grant ${e.assignment.id}` : `Remove from ${e.path[1]?.label}`}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        danger
        title={`De-provision ${emp.name}?`}
        confirmLabel="Revoke everything"
        body={`Removes ${emp.groupIds.length} group membership(s), ${emp.roleIds.length} role(s) and ${direct.length} direct grant(s), marks the employee as terminated and disables their PRIVEX sign-in. This cannot be undone from PRIVEX.`}
        onConfirm={async () => {
          if (!(await actions.offboardEmployee(emp.id))) return;
          toast('success', 'Leaver workflow complete', `${emp.name}: all access revoked. Related risk findings were re-evaluated.`);
        }}
      />
    </div>
  );
}
