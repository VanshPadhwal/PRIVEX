import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Building2, UserCog, Users2, ShieldCheck, Network, UserMinus, UserCheck, Download } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { useMetrics } from '../../hooks/useMetrics';
import { Avatar, Badge, Card, KeyValue, PageHeader, SearchInput, Select, Tabs } from '../../components/common/ui';
import { PrivilegeList, SeverityBadge } from '../../components/common/badges';
import { DataTable } from '../../components/tables/DataTable';
import { Drawer, ConfirmDialog } from '../../components/dialogs/Modal';
import { aggregate, groupMembers, roleHolders, scopeLabel, isAssignmentActive } from '../../services/permissions';
import { isOpenFinding } from '../../services/risk';
import { fmtDate, relative } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import { JML } from './JML';
import { isGovernanceAdmin } from '../../services/authz';
import type { Employee } from '../../types';
import { ActionButton } from '../../components/common/ActionButton';

type Tab = 'directory' | 'departments' | 'groups' | 'roles' | 'jml';

export function People() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const m = useMetrics();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'directory';
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [status, setStatus] = useState('');
  const [profile, setProfile] = useState<Employee | null>(null);
  const [confirmStatus, setConfirmStatus] = useState<Employee | null>(null);
  const groupSel = params.get('group');
  const roleSel = params.get('role');

  const rows = useMemo(
    () => state.employees.filter((e) => (!dept || e.departmentId === dept) && (!status || e.status === status) && (!q || `${e.name} ${e.email} ${e.title}`.toLowerCase().includes(q.toLowerCase()))),
    [state.employees, dept, status, q],
  );
  const profileEmp = profile ? L.emp(profile.id) : undefined;

  return (
    <div>
      <PageHeader
        eyebrow="Identity governance"
        title="People & Teams"
        description="Employee directory, organisational structure, group and role memberships — plus Joiner, Mover and Leaver workflows that keep access aligned with each person's job."
        actions={
          <ActionButton className="btn-secondary" icon={Download} successLabel="Exported" onAction={() => {
            downloadCsv('people.csv', ['ID', 'Name', 'Email', 'Title', 'Department', 'Manager', 'Status', 'Account type', 'Groups', 'Effective permissions', 'Last login'], state.employees.map((e) => [e.id, e.name, e.email, e.title, L.deptName(e.departmentId), L.empName(e.managerId), e.status, e.accountType, e.groupIds.map((g) => L.group(g)?.name).join('; '), m.effectiveByEmp.get(e.id)?.length ?? 0, e.activity.lastLoginAt ?? 'never']));
            toast('success', 'Directory exported');
          }}>Export CSV</ActionButton>
        }
      />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={(t) => setParams({ tab: t })}
        tabs={[
          { id: 'directory', label: <><Users2 className="h-4 w-4" /> Directory</>, count: state.employees.length },
          { id: 'departments', label: <><Building2 className="h-4 w-4" /> Departments</>, count: state.departments.length },
          { id: 'groups', label: <><Network className="h-4 w-4" /> Groups</>, count: state.groups.length },
          { id: 'roles', label: <><ShieldCheck className="h-4 w-4" /> Database roles</>, count: state.roles.length },
          { id: 'jml', label: <><UserCog className="h-4 w-4" /> Joiner · Mover · Leaver</> },
        ]}
      />

      {tab === 'directory' && (
        <Card pad={false}>
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:flex-row">
            <SearchInput value={q} onChange={setQ} placeholder="Search name, email or designation…" className="md:max-w-sm md:flex-1" />
            <Select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} className="md:w-48"><option value="">All departments</option>{state.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
            <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="md:w-40"><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="terminated">Terminated</option></Select>
          </div>
          <DataTable
            rows={rows}
            rowKey={(e) => e.id}
            onRowClick={setProfile}
            pageSize={20}
            columns={[
              { key: 'n', header: 'Employee', sortValue: (e) => e.name, render: (e) => <span className="flex items-center gap-2.5"><Avatar name={e.name} size={30} /><span><span className="block text-[13px] font-medium text-slate-900 dark:text-white">{e.name}</span><span className="block text-[11.5px] text-slate-500">{e.email}</span></span></span> },
              { key: 't', header: 'Designation', sortValue: (e) => e.title, render: (e) => <span className="text-[13px]">{e.title}</span> },
              { key: 'd', header: 'Department', sortValue: (e) => L.deptName(e.departmentId), render: (e) => L.deptName(e.departmentId) },
              { key: 'm', header: 'Manager', sortValue: (e) => L.empName(e.managerId), render: (e) => <span className="text-[13px] text-slate-600 dark:text-slate-300">{L.empName(e.managerId)}</span> },
              { key: 'g', header: 'Teams', render: (e) => <span className="text-[12.5px] text-slate-500">{e.groupIds.map((g) => L.group(g)?.name).join(', ') || '—'}</span> },
              { key: 'p', header: 'Access', sortValue: (e) => m.effectiveByEmp.get(e.id)?.length ?? 0, render: (e) => <span className="font-semibold tabular-nums">{aggregate(m.effectiveByEmp.get(e.id) ?? []).length}</span> },
              { key: 's', header: 'Status', sortValue: (e) => e.status, render: (e) => <span className="flex gap-1"><Badge tone={e.status === 'active' ? 'green' : e.status === 'suspended' ? 'amber' : 'red'} dot>{e.status}</Badge>{e.accountType !== 'human' && <Badge tone="violet">{e.accountType}</Badge>}</span> },
            ]}
          />
        </Card>
      )}

      {tab === 'departments' && (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {state.departments.map((d) => {
            const members = state.employees.filter((e) => e.departmentId === d.id);
            const dbs = state.databases.filter((x) => x.departmentId === d.id);
            return (
              <Card key={d.id} title={d.name} subtitle={`${d.code} · ${d.costCenter}`}>
                <p className="text-[13px] text-slate-600 dark:text-slate-300">{d.description}</p>
                <div className="mt-4"><KeyValue items={[{ k: 'Head', v: L.empName(d.headId) }, { k: 'Members', v: `${members.length} (${members.filter((x) => x.status === 'active').length} active)` }, { k: 'Baseline groups', v: d.baselineGroupIds.map((g) => L.group(g)?.name).join(', ') }, { k: 'Owned databases', v: dbs.map((x) => x.name).join(', ') || '—' }]} /></div>
                <div className="mt-4 flex -space-x-2">{members.slice(0, 8).map((e) => <span key={e.id} className="rounded-full ring-2 ring-white dark:ring-navy-900" title={e.name}><Avatar name={e.name} size={28} /></span>)}</div>
              </Card>
            );
          })}
        </div>
      )}

      {tab === 'groups' && (
        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <Card pad={false}>
            <DataTable
              rows={state.groups}
              rowKey={(g) => g.id}
              selectedKey={groupSel}
              onRowClick={(g) => setParams({ tab: 'groups', group: g.id })}
              columns={[
                { key: 'n', header: 'Group', sortValue: (g) => g.name, render: (g) => <span><span className="block font-medium text-slate-900 dark:text-white">{g.name}</span><span className="block text-[11.5px] text-slate-500">{g.description}</span></span> },
                { key: 'd', header: 'Department', render: (g) => L.deptName(g.departmentId) },
                { key: 'r', header: 'Grants roles', render: (g) => <span className="flex flex-wrap gap-1">{g.roleIds.map((r) => <Badge key={r} tone="violet">{L.role(r)?.name}</Badge>)}</span> },
                { key: 'm', header: 'Members', sortValue: (g) => groupMembers(state, g.id).length, render: (g) => groupMembers(state, g.id).length },
              ]}
            />
          </Card>
          {groupSel && L.group(groupSel) && (
            <Card title={L.group(groupSel)!.name} subtitle={`Owner: ${L.empName(L.group(groupSel)!.ownerId)}`}>
              <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Members</p>
              <ul className="space-y-1.5">
                {groupMembers(state, groupSel).map((e) => (
                  <li key={e.id}><Link to={`/access-explorer?person=${e.id}`} className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-slate-50 dark:hover:bg-white/5"><Avatar name={e.name} size={26} /><span className="text-[13px]">{e.name}</span>{e.status !== 'active' && <Badge tone="red">{e.status}</Badge>}</Link></li>
                ))}
              </ul>
              <p className="mb-2 mt-4 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Direct group grants</p>
              {state.assignments.filter((a) => a.principalType === 'group' && a.principalId === groupSel && isAssignmentActive(a, now)).map((a) => (
                <div key={a.id} className="mb-1.5 flex flex-wrap items-center gap-2 text-[12.5px]"><span className="font-mono">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} /></div>
              ))}
              {!state.assignments.some((a) => a.principalType === 'group' && a.principalId === groupSel && a.status === 'active') && <p className="text-[13px] text-slate-500">None — access comes from roles.</p>}
            </Card>
          )}
        </div>
      )}

      {tab === 'roles' && (
        <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
          <Card pad={false}>
            <DataTable
              rows={state.roles}
              rowKey={(r) => r.id}
              selectedKey={roleSel}
              onRowClick={(r) => setParams({ tab: 'roles', role: r.id })}
              pageSize={15}
              columns={[
                { key: 'n', header: 'Role', sortValue: (r) => r.name, render: (r) => <span><span className="block font-medium text-slate-900 dark:text-white">{r.name}</span><span className="block text-[11.5px] text-slate-500">{r.description}</span></span> },
                { key: 'k', header: 'Type', sortValue: (r) => r.kind, render: (r) => <Badge tone={r.kind === 'administrative' ? 'red' : r.kind === 'business' ? 'blue' : 'violet'}>{r.kind}</Badge> },
                { key: 'p', header: 'Inherits from', render: (r) => <span className="text-[12.5px] text-slate-500">{r.parentRoleIds.map((p) => L.role(p)?.name).join(', ') || '—'}</span> },
                { key: 'h', header: 'Holders', sortValue: (r) => roleHolders(state, r.id).length, render: (r) => roleHolders(state, r.id).length },
              ]}
            />
          </Card>
          {roleSel && L.role(roleSel) && (() => {
            const r = L.role(roleSel)!;
            const grants = state.assignments.filter((a) => a.principalType === 'role' && a.principalId === r.id && isAssignmentActive(a, now));
            const children = state.roles.filter((x) => x.parentRoleIds.includes(r.id));
            return (
              <Card title={r.name} subtitle={r.nativeName ? `Native name: ${r.nativeName}` : 'Business role (PRIVEX-managed)'}>
                <p className="text-[13px] text-slate-600 dark:text-slate-300">{r.description}</p>
                <p className="mb-2 mt-4 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Role hierarchy</p>
                <div className="space-y-1 text-[13px]">
                  {children.map((c) => <div key={c.id} className="text-slate-500">↑ inherited by <span className="font-medium text-slate-800 dark:text-slate-200">{c.name}</span></div>)}
                  <div className="font-semibold text-violet-700 dark:text-violet-300">● {r.name}</div>
                  {r.parentRoleIds.map((p) => <div key={p} className="pl-4 text-slate-500">↳ inherits <span className="font-medium text-slate-800 dark:text-slate-200">{L.role(p)?.name}</span></div>)}
                </div>
                <p className="mb-2 mt-4 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Own grants</p>
                {grants.length ? grants.map((a) => <div key={a.id} className="mb-1.5 flex flex-wrap items-center gap-2 text-[12.5px]"><span className="font-mono">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} /></div>) : <p className="text-[13px] text-slate-500">No own grants — permissions come from inherited roles.</p>}
                <p className="mb-2 mt-4 text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">Holders ({roleHolders(state, r.id).length})</p>
                <div className="flex flex-wrap gap-1.5">{roleHolders(state, r.id).map((e) => <Link key={e.id} to={`/access-explorer?person=${e.id}`}><Badge tone={e.status === 'active' ? 'slate' : 'red'}>{e.name}</Badge></Link>)}</div>
              </Card>
            );
          })()}
        </div>
      )}

      {tab === 'jml' && <JML />}

      <Drawer
        open={!!profileEmp}
        onClose={() => setProfile(null)}
        title={profileEmp?.name}
        subtitle={profileEmp && `${profileEmp.title} · ${L.deptName(profileEmp.departmentId)}`}
        footer={profileEmp && (
          <>
            {profileEmp.status !== 'terminated' && isGovernanceAdmin(state.currentUserId) && <button className="btn-secondary" onClick={() => setConfirmStatus(profileEmp)}>{profileEmp.status === 'active' ? <><UserMinus className="h-4 w-4" /> Suspend</> : <><UserCheck className="h-4 w-4" /> Reinstate</>}</button>}
            {isGovernanceAdmin(state.currentUserId) && <Link to={`/people?tab=jml&mode=mover&emp=${profileEmp.id}`} className="btn-secondary" onClick={() => setProfile(null)}>Transfer</Link>}
            <Link to={`/access-explorer?person=${profileEmp.id}`} className="btn-primary">Open in Active Grants</Link>
          </>
        )}
      >
        {profileEmp && (() => {
          const eff = m.effectiveByEmp.get(profileEmp.id) ?? [];
          const agg = aggregate(eff);
          const risks = state.findings.filter((f) => f.employeeId === profileEmp.id && isOpenFinding(f));
          return (
            <div className="space-y-5">
              <div className="flex items-center gap-4"><Avatar name={profileEmp.name} size={56} /><div><Badge tone={profileEmp.status === 'active' ? 'green' : 'red'} dot>{profileEmp.status}</Badge><p className="mt-1 text-[13px] text-slate-500">{profileEmp.email} · {profileEmp.location}</p></div></div>
              <KeyValue items={[
                { k: 'Employee ID', v: profileEmp.id }, { k: 'Manager', v: L.empName(profileEmp.managerId) }, { k: 'Hire date', v: fmtDate(profileEmp.hireDate) }, { k: 'Last login', v: relative(profileEmp.activity.lastLoginAt, now) },
                { k: 'Groups', v: profileEmp.groupIds.map((g) => L.group(g)?.name).join(', ') || '—' }, { k: 'Direct roles', v: profileEmp.roleIds.map((r) => L.role(r)?.name).join(', ') || '—' },
                { k: 'Logins (30d)', v: profileEmp.activity.loginCount30d }, { k: 'Off-hours sessions (30d)', v: profileEmp.activity.offHoursSessions30d },
              ]} />
              <div>
                <p className="mb-2 text-[13px] font-semibold">Access summary — {agg.length} scopes on {new Set(agg.map((a) => a.databaseId)).size} databases</p>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
                  {agg.map((a) => <li key={a.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12.5px]"><span className="font-mono">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} /></li>)}
                  {!agg.length && <li className="px-3 py-4 text-center text-[13px] text-slate-500">No effective access.</li>}
                </ul>
              </div>
              {risks.length > 0 && <div><p className="mb-2 text-[13px] font-semibold">Open risks</p>{risks.map((f) => <Link key={f.id} to={`/risk-center?finding=${f.id}`} className="mb-1.5 flex items-center gap-2 text-[13px] hover:underline"><SeverityBadge s={f.severity} /> {f.title}</Link>)}</div>}
            </div>
          );
        })()}
      </Drawer>
      <ConfirmDialog
        open={!!confirmStatus}
        onClose={() => setConfirmStatus(null)}
        danger={confirmStatus?.status === 'active'}
        title={confirmStatus?.status === 'active' ? `Suspend ${confirmStatus?.name}?` : `Reinstate ${confirmStatus?.name}?`}
        body={confirmStatus?.status === 'active' ? 'Their PRIVEX sessions end immediately and sign-in is blocked. Memberships are kept so the account can be reinstated.' : 'The account will be able to sign in again.'}
        confirmLabel={confirmStatus?.status === 'active' ? 'Suspend account' : 'Reinstate'}
        onConfirm={async () => {
          if (!confirmStatus) return;
          const next = confirmStatus.status === 'active' ? 'suspended' : 'active';
          if (!(await actions.setEmployeeStatus(confirmStatus.id, next))) return;
          toast('success', next === 'suspended' ? 'Account suspended' : 'Account reinstated', confirmStatus.name);
          setProfile(null);
        }}
      />
    </div>
  );
}
