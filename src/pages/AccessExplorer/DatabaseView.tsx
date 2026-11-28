import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, Database, Table2, FolderTree, Lock, Users2, ShieldCheck } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Badge, Callout, Card, KeyValue, Select } from '../../components/common/ui';
import { CriticalityBadge, EngineBadge, EnvBadge, OriginBadge, PrivilegeList, SensitivityBadge } from '../../components/common/badges';
import { DataTable } from '../../components/tables/DataTable';
import { Drawer } from '../../components/dialogs/Modal';
import { PermissionExplainer } from '../../components/common/PermissionExplainer';
import { assignmentBeneficiaries, isAssignmentActive, overlaps, principalName, scopeLabel, whoCanAccess, type AccessHolder } from '../../services/permissions';
import { ENGINE_PROFILES, hierarchyLabels } from '../../services/engines';
import { cx } from '../../utils/format';
import type { Scope } from '../../types';

export function DatabaseView() {
  const { state, now } = useStore();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [holder, setHolder] = useState<AccessHolder | null>(null);
  const dbId = params.get('db') ?? 'DB01';
  const db = L.db(dbId) ?? state.databases[0]!;
  const schema = params.get('schema') ?? undefined;
  const table = params.get('table') ?? undefined;
  const target: Scope = { databaseId: db.id, schema, table };
  const h = hierarchyLabels(db.engine);

  const holders = useMemo(() => whoCanAccess(state, target, now), [state, now, db.id, schema, table]); // eslint-disable-line react-hooks/exhaustive-deps
  const providers = useMemo(
    () => state.assignments.filter((a) => isAssignmentActive(a, now) && a.principalType !== 'employee' && overlaps(a, target)),
    [state.assignments, now, db.id, schema, table], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const tableObj = schema && table ? db.schemas.find((s) => s.name === schema)?.tables.find((t) => t.name === table) : undefined;
  const set = (s?: string, t?: string) => setParams({ tab: 'database', db: db.id, ...(s ? { schema: s } : {}), ...(t ? { table: t } : {}) });

  return (
    <div className="grid gap-6 xl:grid-cols-[300px_1fr]">
      <Card pad={false} className="h-fit">
        <div className="border-b border-slate-100 p-3 dark:border-white/[0.06]">
          <Select value={db.id} onChange={(e) => setParams({ tab: 'database', db: e.target.value })} aria-label="Database">
            {state.databases.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.engine})</option>)}
          </Select>
        </div>
        <div className="p-2 text-[13px]">
          <button onClick={() => set()} className={cx('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-semibold', !schema ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' : 'hover:bg-slate-50 dark:hover:bg-white/5')}>
            <Database className="h-4 w-4" /> {db.name}
          </button>
          {db.schemas.map((s) => (
            <div key={s.name} className="ml-3 border-l border-slate-200 pl-2 dark:border-white/10">
              <button onClick={() => set(s.name)} className={cx('mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left', schema === s.name && !table ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' : 'hover:bg-slate-50 dark:hover:bg-white/5')}>
                <FolderTree className="h-3.5 w-3.5 text-slate-400" /> {s.name} <span className="ml-auto text-[11px] text-slate-400">{h.schema}</span>
              </button>
              {s.tables.map((t) => (
                <button key={t.name} onClick={() => set(s.name, t.name)} className={cx('ml-3 flex w-[calc(100%-0.75rem)] items-center gap-2 rounded-lg px-2.5 py-1.5 text-left', schema === s.name && table === t.name ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-white/5')}>
                  <Table2 className="h-3.5 w-3.5 text-slate-400" /> <span className="truncate">{t.name}</span>
                  {t.columns.some((c) => c.dataClass) && <Lock className="ml-auto h-3 w-3 shrink-0 text-critical-500" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      </Card>

      <div className="min-w-0 space-y-6">
        <Card>
          <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
            <span className="font-medium text-slate-800 dark:text-slate-200">{db.name}</span>
            {schema && <><ChevronRight className="h-3.5 w-3.5" /><span>{schema}</span></>}
            {table && <><ChevronRight className="h-3.5 w-3.5" /><span className="font-medium text-slate-800 dark:text-slate-200">{table}</span></>}
          </div>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white">{tableObj ? `${schema}.${table}` : schema ? `${h.schema}: ${schema}` : db.name}</h2>
              <p className="mt-1 text-sm text-slate-500">{tableObj?.description ?? db.description}</p>
            </div>
            <div className="flex flex-wrap gap-1.5"><EngineBadge engine={db.engine} version={db.version} /><EnvBadge env={db.environment} /><SensitivityBadge s={db.sensitivity} /><CriticalityBadge c={db.criticality} /></div>
          </div>
          <div className="mt-5 border-t border-slate-100 pt-5 dark:border-white/[0.06]">
            <KeyValue cols={3} items={[
              { k: 'Owner', v: L.empName(db.ownerId) },
              { k: 'Host', v: <span className="mono">{db.host}</span> },
              { k: 'Identities with access', v: `${holders.length} (${holders.filter((x) => x.employee.status !== 'active').length} inactive)` },
            ]} />
          </div>
          {tableObj && (
            <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
              <table className="w-full min-w-[480px]">
                <thead><tr><th className="th">{h.column}</th><th className="th">Type</th><th className="th">Classification</th></tr></thead>
                <tbody>
                  {tableObj.columns.map((c) => (
                    <tr key={c.name}><td className="td mono">{c.name}</td><td className="td mono text-slate-500">{c.type}</td><td className="td">{c.dataClass ? <Badge tone="red"><Lock className="h-3 w-3" />{c.dataClass}</Badge> : <span className="text-slate-400">—</span>}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Callout className="mt-5" tone="slate" icon={ShieldCheck} title={`${db.engine} concepts`}>
            {ENGINE_PROFILES[db.engine].principal} · Hierarchy: {ENGINE_PROFILES[db.engine].hierarchy.join(' → ')}. {ENGINE_PROFILES[db.engine].notes}
          </Callout>
        </Card>

        <Card title="Users with access" subtitle="Effective access overlapping this object — direct and inherited" pad={false}>
          <DataTable
            rows={holders}
            rowKey={(r) => r.employee.id}
            onRowClick={setHolder}
            columns={[
              { key: 'name', header: 'Identity', sortValue: (r) => r.employee.name, render: (r) => (
                <span className="flex items-center gap-2.5"><Avatar name={r.employee.name} size={28} /><span><span className="block text-[13px] font-medium">{r.employee.name}</span><span className="block text-[11.5px] text-slate-500">{r.employee.title}</span></span></span>
              ) },
              { key: 'status', header: 'Status', sortValue: (r) => r.employee.status, render: (r) => <Badge tone={r.employee.status === 'active' ? 'green' : 'red'} dot>{r.employee.status}</Badge> },
              { key: 'priv', header: 'Privileges', render: (r) => <PrivilegeList privs={r.privileges} /> },
              { key: 'origin', header: 'Origin', render: (r) => <span className="flex gap-1">{r.entries.some((e) => e.origin === 'direct') && <OriginBadge origin="direct" />}{r.entries.some((e) => e.origin !== 'direct') && <OriginBadge origin="group" />}</span> },
              { key: 'via', header: 'Via', render: (r) => <span className="text-[12.5px] text-slate-500">{[...new Set(r.entries.map((e) => e.viaLabel))].join('; ')}</span> },
            ]}
          />
        </Card>

        <Card title="Roles & groups providing access" subtitle="Grants made to roles or groups that reach this object" pad={false}>
          <DataTable
            rows={providers}
            rowKey={(a) => a.id}
            columns={[
              { key: 'p', header: 'Principal', sortValue: (a) => principalName(state, a), render: (a) => <span className="flex items-center gap-2"><Users2 className="h-4 w-4 text-slate-400" /><span className="font-medium">{principalName(state, a)}</span><Badge tone={a.principalType === 'group' ? 'blue' : 'violet'}>{a.principalType}</Badge></span> },
              { key: 's', header: 'Grant scope', render: (a) => <span className="font-mono text-[12.5px]">{scopeLabel(a, state.databases)}</span> },
              { key: 'pr', header: 'Privileges', render: (a) => <PrivilegeList privs={a.privileges} /> },
              { key: 'n', header: 'People inheriting', sortValue: (a) => assignmentBeneficiaries(state, a).length, render: (a) => assignmentBeneficiaries(state, a).length },
            ]}
          />
        </Card>
      </div>

      <Drawer open={!!holder} onClose={() => setHolder(null)} title={holder?.employee.name} subtitle={`Access to ${scopeLabel(target, state.databases)}`}>
        {holder && (
          <div className="space-y-4">
            {holder.entries.map((e) => (
              <div key={e.key} className="space-y-2">
                <div className="flex items-center gap-2 text-[12.5px] text-slate-500"><OriginBadge origin={e.origin} /> {e.viaLabel} · grant on {scopeLabel(e, state.databases)}</div>
                <PermissionExplainer privileges={e.privileges} scope={e} dbs={state.databases} principal={holder.employee.name} subject={holder.employee.name.split(' ')[0]} compact />
              </div>
            ))}
            <Link to={`/access-explorer?tab=person&person=${holder.employee.id}`} className="btn-secondary w-full">Open {holder.employee.name.split(' ')[0]}'s full inheritance graph</Link>
          </div>
        )}
      </Drawer>
    </div>
  );
}
