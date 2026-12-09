import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GitBranch, KeyRound, Layers, ShieldAlert, Users2, FlaskConical, Plus, X, Clock, ArrowRight, Lock } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Badge, Callout, Card, EmptyState, KeyValue, SearchInput, Select, Segmented } from '../../components/common/ui';
import { OriginBadge, PrivilegeList, SeverityBadge } from '../../components/common/badges';
import { InheritanceGraph } from '../../components/charts/InheritanceGraph';
import { DataTable } from '../../components/tables/DataTable';
import { Drawer, Modal } from '../../components/dialogs/Modal';
import { PermissionExplainer } from '../../components/common/PermissionExplainer';
import { AccessDiffView } from '../../components/common/AccessDiffView';
import { aggregate, computeEffective, covers, diffAccess, isDiffEmpty, privilegesOn, scopeLabel, withMemberships, type AggregatedAccess } from '../../services/permissions';
import { privilegeRisk } from '../../services/explainer';
import { isOpenFinding, RISK_TYPE_LABEL } from '../../services/risk';
import { fmtDate, fmtDateTime, relative } from '../../utils/time';
import { cx } from '../../utils/format';
import { ADMIN_ONLY_MESSAGE, isGovernanceAdmin } from '../../services/authz';

export function PersonView() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<AggregatedAccess | null>(null);
  const [graphScope, setGraphScope] = useState<string | null>(null);
  const [view, setView] = useState<'graph' | 'table'>('graph');
  const [whatIf, setWhatIf] = useState<{ kind: 'group' | 'role'; id: string; add: boolean } | null>(null);
  const [addKind, setAddKind] = useState<'group' | 'role'>('group');
  const [addId, setAddId] = useState('');

  const personId = params.get('person') ?? 'E003';
  const emp = L.emp(personId) ?? state.employees[0]!;
  const entries = useMemo(() => computeEffective(emp, state, now), [emp, state, now]);
  const agg = useMemo(() => aggregate(entries), [entries]);
  const findings = state.findings.filter((f) => f.employeeId === emp.id && isOpenFinding(f));
  const directCount = entries.filter((e) => e.origin === 'direct').length;

  const people = state.employees.filter((e) => !q || `${e.name} ${e.title} ${L.deptName(e.departmentId)}`.toLowerCase().includes(q.toLowerCase()));
  const groupIdsAll = state.groups.map((g) => g.id);

  const whatIfDiff = useMemo(() => {
    if (!whatIf) return null;
    const subj = withMemberships(emp, whatIf.kind === 'group' ? (whatIf.add ? { addGroups: [whatIf.id] } : { removeGroups: [whatIf.id] }) : whatIf.add ? { addRoles: [whatIf.id] } : { removeRoles: [whatIf.id] });
    return diffAccess(entries, computeEffective(subj, state, now), state.databases);
  }, [whatIf, emp, entries, state, now]);

  // Everything that applies to the selected object, including broader schema / database grants.
  const covering = selected ? entries.filter((e) => covers(e, selected)) : [];
  const coveringPrivs = selected ? privilegesOn(entries, selected) : [];

  const whatIfLabel = whatIf ? (whatIf.kind === 'group' ? L.group(whatIf.id)?.name : L.role(whatIf.id)?.name) : '';

  return (
    <div className="grid gap-6 xl:grid-cols-[300px_1fr]">
      <Card pad={false} className="h-fit">
        <div className="border-b border-slate-100 p-3 dark:border-white/[0.06]">
          <SearchInput value={q} onChange={setQ} placeholder="Find a person…" />
        </div>
        <ul className="max-h-[300px] overflow-y-auto p-1.5 xl:max-h-[calc(100vh-220px)]">
          {people.map((p) => (
            <li key={p.id}>
              <button onClick={() => { setParams({ tab: 'person', person: p.id }); setSelected(null); setGraphScope(null); }} className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition', p.id === emp.id ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-white/5')}>
                <Avatar name={p.name} size={30} />
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate text-[13px] font-medium', p.id === emp.id ? 'text-brand-700 dark:text-brand-300' : 'text-slate-800 dark:text-slate-200')}>{p.name}</span>
                  <span className="block truncate text-[11.5px] text-slate-500">{p.title}</span>
                </span>
                {p.status !== 'active' && <Badge tone={p.status === 'terminated' ? 'red' : 'amber'}>{p.status}</Badge>}
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <div className="min-w-0 space-y-6">
        <Card>
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-4">
              <Avatar name={emp.name} size={56} />
              <div>
                <h2 className="text-xl font-semibold text-slate-900 dark:text-white">{emp.name}</h2>
                <p className="text-sm text-slate-500">{emp.title} · {L.deptName(emp.departmentId)}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone={emp.status === 'active' ? 'green' : emp.status === 'suspended' ? 'amber' : 'red'} dot>{emp.status}</Badge>
                  {emp.accountType !== 'human' && <Badge tone="violet">{emp.accountType} account</Badge>}
                  {findings.length > 0 && <Badge tone="red"><ShieldAlert className="h-3 w-3" /> {findings.length} open risk{findings.length > 1 ? 's' : ''}</Badge>}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { l: 'Effective scopes', v: agg.length, i: Layers },
                { l: 'Direct grants', v: directCount, i: KeyRound },
                { l: 'Inherited paths', v: entries.length - directCount, i: GitBranch },
                { l: 'Groups', v: emp.groupIds.length, i: Users2 },
                { l: 'Databases', v: new Set(agg.map((a) => a.databaseId)).size, i: Lock },
              ].map((s) => (
                <div key={s.l} className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-white/[0.03]">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400"><s.i className="h-3 w-3" />{s.l}</div>
                  <div className="mt-0.5 text-xl font-semibold text-slate-900 dark:text-white">{s.v}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-5 grid gap-5 border-t border-slate-100 pt-5 dark:border-white/[0.06] md:grid-cols-2">
            <KeyValue items={[
              { k: 'Manager', v: L.empName(emp.managerId) },
              { k: 'Email', v: emp.email },
              { k: 'Last login', v: emp.activity.lastLoginAt ? `${fmtDate(emp.activity.lastLoginAt)} (${relative(emp.activity.lastLoginAt, now)})` : 'Never' },
              { k: 'Hire date', v: fmtDate(emp.hireDate) },
            ]} />
            <div>
              <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Memberships</p>
              <div className="flex flex-wrap gap-1.5">
                {emp.groupIds.map((g) => (
                  <span key={g} className="group inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-brand-50 py-1 pl-2 pr-1 text-[12.5px] font-medium text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300">
                    <Users2 className="h-3 w-3" /> {L.group(g)?.name}
                    <button title="Preview removal" onClick={() => setWhatIf({ kind: 'group', id: g, add: false })} className="rounded p-0.5 opacity-60 hover:bg-brand-100 hover:opacity-100 dark:hover:bg-brand-500/20"><X className="h-3 w-3" /></button>
                  </span>
                ))}
                {emp.roleIds.map((r) => (
                  <span key={r} className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 py-1 pl-2 pr-1 text-[12.5px] font-medium text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300">
                    {L.role(r)?.name}
                    <button title="Preview removal" onClick={() => setWhatIf({ kind: 'role', id: r, add: false })} className="rounded p-0.5 opacity-60 hover:opacity-100"><X className="h-3 w-3" /></button>
                  </span>
                ))}
                {!emp.groupIds.length && !emp.roleIds.length && <span className="text-[13px] text-slate-500">No group or role memberships.</span>}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <FlaskConical className="h-4 w-4 text-violet-500" />
                <span className="text-[12.5px] font-medium text-slate-600 dark:text-slate-300">What-if:</span>
                <Select aria-label="Membership type" value={addKind} onChange={(e) => { setAddKind(e.target.value as 'group' | 'role'); setAddId(''); }} className="h-8 w-28 text-[13px]">
                  <option value="group">Group</option>
                  <option value="role">Role</option>
                </Select>
                <Select aria-label="Group or role to add" value={addId} onChange={(e) => setAddId(e.target.value)} className="h-8 w-[200px] text-[13px]">
                  <option value="">Select to add…</option>
                  {addKind === 'group'
                    ? groupIdsAll.filter((g) => !emp.groupIds.includes(g)).map((g) => <option key={g} value={g}>{L.group(g)?.name}</option>)
                    : state.roles.filter((r) => !emp.roleIds.includes(r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
                <button className="btn-secondary btn-sm" disabled={!addId} onClick={() => setWhatIf({ kind: addKind, id: addId, add: true })}><Plus className="h-3.5 w-3.5" /> Preview impact</button>
              </div>
            </div>
          </div>
          {findings.length > 0 && (
            <div className="mt-5 space-y-2">
              {findings.map((f) => (
                <Link key={f.id} to={`/risk-center?finding=${f.id}`} className="flex items-center gap-3 rounded-xl border border-critical-500/20 bg-critical-50/50 px-3.5 py-2.5 text-[13px] hover:bg-critical-50 dark:bg-critical-500/[0.06]">
                  <SeverityBadge s={f.severity} />
                  <span className="font-medium text-slate-800 dark:text-slate-200">{RISK_TYPE_LABEL[f.type]}</span>
                  <span className="truncate text-slate-500">{f.title}</span>
                  <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-400" />
                </Link>
              ))}
            </div>
          )}
        </Card>

      </div>

      <div className="min-w-0 xl:col-span-2">
        <Card
          title="Permission inheritance"
          subtitle="How each effective permission reaches this person. Hover a node to trace its paths; click a permission to explain it."
          actions={<Segmented value={view} onChange={setView} options={[{ id: 'graph', label: 'Graph' }, { id: 'table', label: 'Table' }]} />}
        >
          {!entries.length ? (
            <EmptyState icon={KeyRound} title={`${emp.name} has no effective database access`} body={emp.status === 'terminated' ? 'All access was removed by the Leaver workflow.' : 'Request access or add the person to a group.'} />
          ) : view === 'graph' ? (
            <>
              <InheritanceGraph entries={entries} dbs={state.databases} selectedScope={graphScope} onSelectScope={(k) => { setGraphScope(k); setSelected(agg.find((a) => a.key === k) ?? null); }} />
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {[...new Map(entries.filter((e) => e.origin !== 'direct').map((e) => [e.viaLabel, e])).values()].slice(0, 4).map((e) => (
                  <div key={e.key} className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-[12.5px] dark:bg-white/[0.03]">
                    <p className="font-mono text-[11.5px] text-slate-500">{[emp.name, ...e.path.slice(1).map((p) => p.label), 'Effective permissions'].join(' → ')}</p>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="-mx-5 -mb-5">
              <DataTable
                rows={agg}
                rowKey={(r) => r.key}
                onRowClick={setSelected}
                pageSize={20}
                columns={[
                  { key: 'res', header: 'Resource', sortValue: (r) => scopeLabel(r, state.databases), render: (r) => <span className="font-mono text-[12.5px]">{scopeLabel(r, state.databases)}</span> },
                  { key: 'priv', header: 'Effective privileges', render: (r) => <PrivilegeList privs={r.privileges} /> },
                  { key: 'origin', header: 'Origin', sortValue: (r) => (r.hasDirect ? 0 : 1), render: (r) => <span className="flex gap-1">{r.hasDirect && <OriginBadge origin="direct" />}{r.hasInherited && <OriginBadge origin="group" />}</span> },
                  { key: 'src', header: 'Source', render: (r) => <span className="text-[12.5px] text-slate-500">{[...new Set(r.entries.map((e) => e.viaLabel))].join('; ')}</span> },
                  { key: 'exp', header: 'Expiry', sortValue: (r) => r.earliestExpiry ?? 'z', render: (r) => (r.earliestExpiry ? <Badge tone="amber"><Clock className="h-3 w-3" /> {relative(r.earliestExpiry, now)}</Badge> : <span className="text-slate-400">Permanent</span>) },
                  { key: 'risk', header: 'Risk', sortValue: (r) => ['Low', 'Medium', 'High', 'Critical'].indexOf(privilegeRisk(r.privileges)), render: (r) => <SeverityBadge s={privilegeRisk(r.privileges)} /> },
                ]}
              />
            </div>
          )}
        </Card>
      </div>

      <Drawer open={!!selected} onClose={() => { setSelected(null); setGraphScope(null); }} title={selected ? scopeLabel(selected, state.databases) : ''} subtitle={`Effective access for ${emp.name}`}>
        {selected && (
          <div className="space-y-5">
            <PermissionExplainer privileges={coveringPrivs} scope={selected} dbs={state.databases} principal={emp.name} subject={emp.name.split(' ')[0]} />
            <div>
              <p className="mb-2 text-[13px] font-semibold text-slate-900 dark:text-white">Where this access comes from ({covering.length} path{covering.length > 1 ? 's' : ''}, including broader grants that cover this object)</p>
              <div className="space-y-2.5">
                {covering.map((e) => (
                  <div key={e.key} className="rounded-xl border border-slate-200 p-3.5 dark:border-white/10">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <OriginBadge origin={e.origin} />
                      <span className="mono text-slate-400">Grant {e.assignment.id}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                      {e.path.map((p, i) => (
                        <span key={p.id + i} className="flex items-center gap-1.5">
                          <span className={cx('rounded-md px-2 py-0.5 font-medium', p.type === 'employee' ? 'bg-slate-900 text-white dark:bg-white/10' : p.type === 'group' ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' : 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300')}>{p.label}</span>
                          <ArrowRight className="h-3 w-3 text-slate-400" />
                        </span>
                      ))}
                      <PrivilegeList privs={e.privileges} />
                    </div>
                    <p className="mt-2 text-[12px] text-slate-500">
                      {e.origin === 'direct' ? 'Granted directly to the person' : `Inherited through ${e.path.length - 1} hop${e.path.length > 2 ? 's' : ''}`} · granted {fmtDate(e.assignment.grantedAt)} by {L.empName(e.assignment.grantedBy)}
                      {e.assignment.expiresAt && ` · expires ${fmtDateTime(e.assignment.expiresAt)}`}
                      {e.assignment.note && ` · “${e.assignment.note}”`}
                    </p>
                  </div>
                ))}
              </div>
            </div>
            {covering.length > 1 && (
              <Callout tone="amber" title="Multiple paths">
                This access is provided by {covering.length} independent paths. Removing only one of them will not remove the access — PRIVEX impact previews account for this.
              </Callout>
            )}
          </div>
        )}
      </Drawer>

      <Modal
        open={!!whatIf}
        onClose={() => setWhatIf(null)}
        size="lg"
        title={whatIf ? `What if ${emp.name.split(' ')[0]} ${whatIf.add ? 'joins' : 'leaves'} ${whatIfLabel}?` : ''}
        subtitle="Access impact preview — calculated before anything changes."
        footer={
          <>
            <button className="btn-secondary" onClick={() => setWhatIf(null)}>Close preview</button>
            <button
              className={whatIf?.add ? 'btn-primary' : 'btn-danger'}
              disabled={!whatIfDiff || isDiffEmpty(whatIfDiff) || !isGovernanceAdmin(state.currentUserId)}
              title={!isGovernanceAdmin(state.currentUserId) ? ADMIN_ONLY_MESSAGE : undefined}
              onClick={async () => {
                if (!whatIf) return;
                if ((await actions.changeMembership(emp.id, whatIf.kind, whatIf.id, whatIf.add, `Applied from Access Explorer what-if by ${L.empName(state.currentUserId)}.`)) === null) return;
                toast('success', whatIf.add ? 'Membership added' : 'Membership removed', `${emp.name} ${whatIf.add ? 'added to' : 'removed from'} ${whatIfLabel}. Recorded in the audit trail.`);
                setWhatIf(null);
                setAddId('');
              }}
            >
              {whatIf?.add ? 'Apply: add membership' : 'Apply: remove membership'}
            </button>
          </>
        }
      >
        {whatIfDiff && whatIf && <AccessDiffView diff={whatIfDiff} dbs={state.databases} verb={whatIf.add ? 'grant' : 'revoke'} subject={emp.name.split(' ')[0]!} />}
      </Modal>
    </div>
  );
}
