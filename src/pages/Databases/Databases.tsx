import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, ChevronDown, Database as DbIcon, FolderTree, Table2, Columns3, Lock, Download, Layers } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Card, KeyValue, PageHeader, SearchInput, Select, Tabs } from '../../components/common/ui';
import { CriticalityBadge, EngineBadge, EnvBadge, SensitivityBadge } from '../../components/common/badges';
import { DataTable } from '../../components/tables/DataTable';
import { Drawer } from '../../components/dialogs/Modal';
import { ENGINE_PROFILES, hierarchyLabels, nativeGrant, nativePrivilegeName } from '../../services/engines';
import { isAssignmentActive, whoCanAccess } from '../../services/permissions';
import { ALL_PRIVILEGES, type DatabaseAsset, type DatabaseEngine } from '../../types';
import { compact, cx } from '../../utils/format';
import { downloadCsv } from '../../utils/csv';
import { ActionButton } from '../../components/common/ActionButton';

export function Databases() {
  const { state, now } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [engine, setEngine] = useState('');
  const [env, setEnv] = useState('');
  const [tab, setTab] = useState<'inventory' | 'engines'>('inventory');
  const selected = params.get('db') ? L.db(params.get('db')!) : undefined;

  const stats = useMemo(() => new Map(state.databases.map((d) => {
    const users = whoCanAccess(state, { databaseId: d.id }, now).length;
    const roleIds = new Set([...state.roles.filter((r) => r.databaseId === d.id).map((r) => r.id), ...state.assignments.filter((a) => a.databaseId === d.id && a.principalType === 'role' && isAssignmentActive(a, now)).map((a) => a.principalId)]);
    return [d.id, { users, roles: roleIds.size, tables: d.schemas.reduce((n, s) => n + s.tables.length, 0) }];
  })), [state, now]);

  const rows = state.databases.filter((d) => (!engine || d.engine === engine) && (!env || d.environment === env) && (!q || `${d.name} ${d.host} ${d.description}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <div>
      <PageHeader
        eyebrow="Governed assets"
        title="Database Inventory"
        description="Every governed database across PostgreSQL, MySQL, SQL Server, Oracle and MongoDB — normalised into one governance model while preserving each engine's native permission concepts."
        actions={<ActionButton className="btn-secondary" icon={Download} successLabel="Exported" onAction={() => { downloadCsv('database-inventory.csv', ['ID', 'Name', 'Engine', 'Version', 'Environment', 'Owner', 'Criticality', 'Sensitivity', 'Users', 'Roles', 'Tables', 'Host'], state.databases.map((d) => [d.id, d.name, d.engine, d.version, d.environment, L.empName(d.ownerId), d.criticality, d.sensitivity, stats.get(d.id)!.users, stats.get(d.id)!.roles, stats.get(d.id)!.tables, d.host])); toast('success', 'Inventory exported'); }}>Export CSV</ActionButton>}
      />
      <Tabs className="mb-6" value={tab} onChange={setTab} tabs={[{ id: 'inventory', label: <><DbIcon className="h-4 w-4" /> Inventory</>, count: state.databases.length }, { id: 'engines', label: <><Layers className="h-4 w-4" /> Engine permission models</>, count: 5 }]} />

      {tab === 'inventory' ? (
        <Card pad={false}>
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:flex-row">
            <SearchInput value={q} onChange={setQ} placeholder="Search databases…" className="md:max-w-sm md:flex-1" />
            <Select value={engine} onChange={(e) => setEngine(e.target.value)} className="md:w-48"><option value="">All engines</option>{Object.keys(ENGINE_PROFILES).map((e) => <option key={e}>{e}</option>)}</Select>
            <Select value={env} onChange={(e) => setEnv(e.target.value)} className="md:w-44"><option value="">All environments</option>{['Production', 'Analytics', 'Staging', 'Development'].map((e) => <option key={e}>{e}</option>)}</Select>
          </div>
          <DataTable
            rows={rows}
            rowKey={(d) => d.id}
            onRowClick={(d) => setParams({ db: d.id })}
            columns={[
              { key: 'n', header: 'Database', sortValue: (d) => d.name, render: (d) => <span><span className="block font-medium text-slate-900 dark:text-white">{d.name}</span><span className="block max-w-[230px] truncate font-mono text-[11px] text-slate-500" title={d.host}>{d.host}</span></span> },
              { key: 'e', header: 'Engine', sortValue: (d) => d.engine, render: (d) => <EngineBadge engine={d.engine} version={d.version} /> },
              { key: 'env', header: 'Environment', sortValue: (d) => d.environment, render: (d) => <EnvBadge env={d.environment} /> },
              { key: 'o', header: 'Owner', sortValue: (d) => L.empName(d.ownerId), render: (d) => <span className="text-[13px]">{L.empName(d.ownerId)}</span> },
              { key: 'c', header: 'Criticality', sortValue: (d) => ['Low', 'Medium', 'High', 'Critical'].indexOf(d.criticality), render: (d) => <CriticalityBadge c={d.criticality} /> },
              { key: 's', header: 'Sensitivity', sortValue: (d) => ['Public', 'Internal', 'Confidential', 'Restricted'].indexOf(d.sensitivity), render: (d) => <SensitivityBadge s={d.sensitivity} /> },
              { key: 'u', header: 'Users', sortValue: (d) => stats.get(d.id)!.users, render: (d) => <span className="font-semibold tabular-nums">{stats.get(d.id)!.users}</span> },
              { key: 'r', header: 'Roles', sortValue: (d) => stats.get(d.id)!.roles, render: (d) => <span className="tabular-nums">{stats.get(d.id)!.roles}</span> },
            ]}
          />
        </Card>
      ) : (
        <EngineModels />
      )}

      <Drawer open={!!selected} onClose={() => setParams({})} width="max-w-3xl" title={selected && <span className="flex items-center gap-2">{selected.name} <EnvBadge env={selected.environment} /></span>} subtitle={selected?.description} footer={selected && <Link to={`/access-explorer?tab=database&db=${selected.id}`} className="btn-primary">Explore who can access this database</Link>}>
        {selected && <DatabaseDetail db={selected} users={stats.get(selected.id)!.users} roles={stats.get(selected.id)!.roles} />}
      </Drawer>
    </div>
  );
}

function DatabaseDetail({ db, users, roles }: { db: DatabaseAsset; users: number; roles: number }) {
  const L = useLookup();
  const h = hierarchyLabels(db.engine);
  const [open, setOpen] = useState<Record<string, boolean>>({ [db.schemas[0]!.name]: true });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2"><EngineBadge engine={db.engine} version={db.version} /><SensitivityBadge s={db.sensitivity} /><CriticalityBadge c={db.criticality} /></div>
      <KeyValue cols={3} items={[{ k: 'Owner', v: L.empName(db.ownerId) }, { k: 'Owning department', v: L.deptName(db.departmentId) }, { k: 'Host', v: <span className="mono">{db.host}</span> }, { k: 'Users with access', v: users }, { k: 'Roles', v: roles }, { k: `${h.schema}s`, v: db.schemas.length }]} />
      <div>
        <p className="mb-2 text-[13px] font-semibold">Catalogue: {h.database} → {h.schema} → {h.table} → {h.column}</p>
        <div className="rounded-xl border border-slate-200 p-2 text-[13px] dark:border-white/10">
          <div className="flex items-center gap-2 px-2 py-1.5 font-semibold"><DbIcon className="h-4 w-4 text-slate-400" /> {db.name}</div>
          {db.schemas.map((s) => (
            <div key={s.name} className="ml-3 border-l border-slate-200 pl-2 dark:border-white/10">
              <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-white/5" onClick={() => setOpen((o) => ({ ...o, [s.name]: !o[s.name] }))}>
                {open[s.name] ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                <FolderTree className="h-3.5 w-3.5 text-slate-400" /> <span className="font-medium">{s.name}</span> <span className="text-[11.5px] text-slate-400">{s.description}</span>
              </button>
              {open[s.name] && s.tables.map((t) => (
                <div key={t.name} className="ml-5 border-l border-slate-200 pl-2 dark:border-white/10">
                  <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-white/5" onClick={() => setOpen((o) => ({ ...o, [`${s.name}.${t.name}`]: !o[`${s.name}.${t.name}`] }))}>
                    {open[`${s.name}.${t.name}`] ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <Table2 className="h-3.5 w-3.5 text-slate-400" /> <span className="font-mono text-[12.5px]">{t.name}</span>
                    <span className="ml-auto text-[11.5px] text-slate-400">{compact(t.rowCount)} rows</span>
                    {t.columns.some((c) => c.dataClass) && <Lock className="h-3 w-3 text-critical-500" />}
                  </button>
                  {open[`${s.name}.${t.name}`] && (
                    <ul className="mb-1 ml-6 space-y-0.5 border-l border-slate-200 pl-3 dark:border-white/10">
                      {t.columns.map((c) => (
                        <li key={c.name} className="flex items-center gap-2 py-0.5 text-[12px]">
                          <Columns3 className="h-3 w-3 text-slate-400" /><span className="font-mono">{c.name}</span><span className="font-mono text-slate-400">{c.type}</span>
                          {c.dataClass && <Badge tone="red" className="ml-auto">{c.dataClass}</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-2 text-[13px] font-semibold">Normalised privilege → {db.engine} native concept</p>
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
          <table className="w-full">
            <thead><tr><th className="th">PRIVEX privilege</th><th className="th">{db.engine} equivalent</th></tr></thead>
            <tbody>{ALL_PRIVILEGES.map((p) => <tr key={p}><td className="td mono">{p}</td><td className="td mono text-slate-600 dark:text-slate-300">{nativePrivilegeName(db.engine, p)}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="mt-2 text-[12.5px] text-slate-500">{ENGINE_PROFILES[db.engine].roleConcept} Admin model: {ENGINE_PROFILES[db.engine].adminConcept}</p>
      </div>
    </div>
  );
}

function EngineModels() {
  const { state } = useStore();
  const engines = Object.keys(ENGINE_PROFILES) as DatabaseEngine[];
  return (
    <div className="space-y-6">
      <Card title="One governance model, five native permission systems" subtitle="PRIVEX normalises access to Scope (database → schema → table) × Privilege, and translates back to each engine's syntax for display. Statements are illustrative and never executed.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead><tr><th className="th">Engine</th><th className="th">Principal</th><th className="th">Object hierarchy</th><th className="th">Roles</th><th className="th">Administration</th></tr></thead>
            <tbody>
              {engines.map((e) => (
                <tr key={e} className="align-top">
                  <td className="td"><EngineBadge engine={e} /></td>
                  <td className="td text-[13px]">{ENGINE_PROFILES[e].principal}</td>
                  <td className="td text-[13px]">{ENGINE_PROFILES[e].hierarchy.join(' → ')}</td>
                  <td className="td text-[13px]">{ENGINE_PROFILES[e].roleConcept}</td>
                  <td className="td text-[13px]">{ENGINE_PROFILES[e].adminConcept}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        {engines.map((e) => {
          const db = state.databases.find((d) => d.engine === e)!;
          const s = db.schemas[0]!;
          const t = s.tables[0]!;
          return (
            <Card key={e} title={<span className="flex items-center gap-2"><EngineBadge engine={e} /></span>} subtitle={`Same normalised grant — SELECT, UPDATE on ${s.name}.${t.name} — in ${e}`}>
              <pre className={cx('overflow-x-auto rounded-xl bg-navy-900 p-3.5 font-mono text-[12px] leading-relaxed text-sky-200')}>{nativeGrant(db, ['SELECT', 'UPDATE'], { databaseId: db.id, schema: s.name, table: t.name }, 'rahul.sharma')}</pre>
              <p className="mt-2 text-[12.5px] text-slate-500">{ENGINE_PROFILES[e].notes}</p>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
