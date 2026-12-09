import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, ChevronDown, Database as DbIcon, FolderTree, Table2, Columns3, Lock, Download, Layers } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Card, EmptyState, KeyValue, PageHeader, SearchInput, Select, Tabs } from '../../components/common/ui';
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
  const [tab, setTab] = useState<'inventory' | 'engines'>(params.get('view') === 'engines' ? 'engines' : 'inventory');
  const nav = useNavigate();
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
      <DatabaseTabs value={tab} onChange={(t) => (t === 'catalogue' ? nav('/databases/catalogue') : setTab(t))} />

      {tab === 'inventory' ? (
        <Card pad={false}>
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:flex-row">
            <SearchInput value={q} onChange={setQ} placeholder="Search databases…" className="md:max-w-sm md:flex-1" />
            <Select aria-label="Engine" value={engine} onChange={(e) => setEngine(e.target.value)} className="md:w-48"><option value="">All engines</option>{Object.keys(ENGINE_PROFILES).map((e) => <option key={e}>{e}</option>)}</Select>
            <Select aria-label="Environment" value={env} onChange={(e) => setEnv(e.target.value)} className="md:w-44"><option value="">All environments</option>{['Production', 'Analytics', 'Staging', 'Development'].map((e) => <option key={e}>{e}</option>)}</Select>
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
  const [open, setOpen] = useState<Record<string, boolean>>(db.schemas[0] ? { [db.schemas[0].name]: true } : {});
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
          // An example needs a governed database of this engine with at least one table.
          const db = state.databases.find((d) => d.engine === e && d.schemas.some((x) => x.tables.length > 0));
          const s = db?.schemas.find((x) => x.tables.length > 0);
          const t = s?.tables[0];
          if (!db || !s || !t) return null;
          return (
            <Card key={e} title={<span className="flex items-center gap-2"><EngineBadge engine={e} /></span>} subtitle={`Same normalised grant — SELECT, UPDATE on ${s.name}.${t.name} — in ${e}`}>
              <pre className={cx('overflow-x-auto rounded-xl bg-navy-900 p-3.5 font-mono text-[12px] leading-relaxed text-sky-200')}>{nativeGrant(db, ['SELECT', 'UPDATE'], { databaseId: db.id, schema: s.name, table: t.name }, 'example_user')}</pre>
              <p className="mt-2 text-[12.5px] text-slate-500">{ENGINE_PROFILES[e].notes}</p>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

type DbTab = 'inventory' | 'catalogue' | 'engines';

/** Shared tabs for Database Inventory and Schemas & Tables (which has its own route). */
function DatabaseTabs({ value, onChange }: { value: DbTab; onChange: (t: DbTab) => void }) {
  const { state } = useStore();
  const tables = state.databases.reduce((n, d) => n + d.schemas.reduce((m, s) => m + s.tables.length, 0), 0);
  return (
    <Tabs
      className="mb-6"
      value={value}
      onChange={onChange}
      tabs={[
        { id: 'inventory', label: <><DbIcon className="h-4 w-4" /> Inventory</>, count: state.databases.length },
        { id: 'catalogue', label: <><FolderTree className="h-4 w-4" /> Schemas & tables</>, count: tables },
        { id: 'engines', label: <><Layers className="h-4 w-4" /> Engine permission models</>, count: Object.keys(ENGINE_PROFILES).length },
      ]}
    />
  );
}

/** Every schema and table across the governed databases, searchable, with sensitive columns flagged. */
export function Catalogue() {
  const { state } = useStore();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [dbId, setDbId] = useState('');
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const rows = useMemo(() => state.databases.flatMap((db) => db.schemas.flatMap((s) => s.tables.map((t) => ({
    key: `${db.id}:${s.name}.${t.name}`, db, schema: s.name, table: t,
    sensitive: t.columns.filter((c) => c.dataClass).length,
  })))), [state.databases]);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!dbId || r.db.id === dbId) && (!sensitiveOnly || r.sensitive > 0) && (!needle || `${r.schema}.${r.table.name} ${r.table.description} ${r.db.name} ${r.table.columns.map((c) => c.name).join(' ')}`.toLowerCase().includes(needle)));

  return (
    <div>
      <PageHeader eyebrow="Governed assets" title="Schemas & Tables" description="Every schema and table PRIVEX knows about across your governed databases. Search by table, column or database; sensitive columns are flagged." />
      <DatabaseTabs value="catalogue" onChange={(t) => (t === 'catalogue' ? undefined : nav(t === 'engines' ? '/databases?view=engines' : '/databases'))} />
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:flex-row md:items-center">
          <SearchInput value={q} onChange={setQ} placeholder="Search tables, columns or databases…" className="md:max-w-sm md:flex-1" />
          <Select value={dbId} onChange={(e) => setDbId(e.target.value)} className="md:w-56" aria-label="Database"><option value="">All databases</option>{state.databases.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
          <label className="flex items-center gap-2 text-[13px] text-slate-600 dark:text-slate-300"><input type="checkbox" checked={sensitiveOnly} onChange={(e) => setSensitiveOnly(e.target.checked)} /> Sensitive columns only</label>
        </div>
        {rows.length === 0 ? (
          <EmptyState icon={FolderTree} title="No schemas or tables yet" body="They appear when a governed database is registered with its catalogue, or discovered through a database connection." />
        ) : (
          <DataTable
            rows={shown}
            rowKey={(r) => r.key}
            onRowClick={(r) => nav(`/databases?db=${r.db.id}`)}
            empty={<EmptyState title="No matching tables" body="Try a different search or filter." />}
            columns={[
              { key: 't', header: 'Table', sortValue: (r) => `${r.schema}.${r.table.name}`, render: (r) => <span><span className="block font-mono text-[12.5px] font-medium text-slate-900 dark:text-white">{r.schema}.{r.table.name}</span><span className="block max-w-[320px] truncate text-[12px] text-slate-500" title={r.table.description}>{r.table.description}</span></span> },
              { key: 'd', header: 'Database', sortValue: (r) => r.db.name, render: (r) => <span><span className="block text-[13px]">{r.db.name}</span><EngineBadge engine={r.db.engine} /></span> },
              { key: 'env', header: 'Environment', sortValue: (r) => r.db.environment, render: (r) => <EnvBadge env={r.db.environment} /> },
              { key: 'rows', header: 'Rows', sortValue: (r) => r.table.rowCount, render: (r) => <span className="tabular-nums">{compact(r.table.rowCount)}</span> },
              { key: 'cols', header: 'Columns', sortValue: (r) => r.table.columns.length, render: (r) => <span className="tabular-nums">{r.table.columns.length}</span> },
              { key: 's', header: 'Sensitive', sortValue: (r) => r.sensitive, render: (r) => (r.sensitive ? <Badge tone="red"><Lock className="h-3 w-3" /> {r.sensitive}</Badge> : <span className="text-slate-400">—</span>) },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
