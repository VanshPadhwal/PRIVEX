import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plug, PlugZap, Plus, RefreshCw, Search, ShieldCheck, ShieldAlert, Play, CheckCircle2, XCircle, KeyRound, Power, ListChecks, Info, TerminalSquare } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { ApiError } from '../../api/client';
import { connectorsApi, type Capability, type Connection, type Discovery, type NewConnection, type Operation, type OperationStatus, type VerifyResult } from '../../api/connectors';
import { Badge, Callout, Card, EmptyState, Field, Input, KeyValue, PageHeader, Select, Tabs, type Tone } from '../../components/common/ui';
import { Drawer, Modal } from '../../components/dialogs/Modal';
import { EngineBadge, PrivilegeList } from '../../components/common/badges';
import { hasPermission } from '../../services/authz';
import { fmtDateTime, relative } from '../../utils/time';
import type { PermissionAssignment, Privilege } from '../../types';

const OP_TONE: Record<OperationStatus, Tone> = { planned: 'amber', approved: 'blue', rejected: 'slate', executing: 'violet', executed: 'violet', verified: 'green', failed: 'red' };
const CONN_TONE: Record<Connection['status'], Tone> = { untested: 'slate', ok: 'green', failed: 'red', disabled: 'slate' };
type OpTab = 'pending' | 'ready' | 'done' | 'all';

/**
 * Real database connections and the controlled permission-change workflow:
 * plan (SQL generated and previewed) → approve (owner or admin, never the planner) → execute
 * (explicit confirmation) → verify (privileges read back from the target catalogue).
 * Every rule is enforced by the server; this page only offers the steps the server would accept.
 */
export function Connectors() {
  const { state, auth } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const admin = hasPermission(state.currentUserId, 'connectors.manage');
  const owned = useMemo(() => new Set(auth.me?.owned_database_ids ?? []), [auth.me]);
  const canOperate = useCallback((dbId: string) => admin || owned.has(dbId), [admin, owned]);

  const [caps, setCaps] = useState<Record<string, Capability> | null>(null);
  const [conns, setConns] = useState<Connection[]>([]);
  const [ops, setOps] = useState<Operation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<OpTab>('pending');
  const [params, setParams] = useSearchParams();
  const [addOpen, setAddOpen] = useState(false);
  // ?new=1 (from the command palette) opens the add-connection form for those allowed to add one.
  useEffect(() => {
    if (params.get('new') !== '1') return;
    if (admin) setAddOpen(true);
    setParams({}, { replace: true });
  }, [params, setParams, admin]);
  const [planOpen, setPlanOpen] = useState(false);
  const [discovery, setDiscovery] = useState<{ conn: Connection; data: Discovery } | null>(null);
  const [rolesByConn, setRolesByConn] = useState<Record<number, string[]>>({});
  const [detail, setDetail] = useState<Operation | null>(null);
  const [rechecks, setRechecks] = useState<Record<number, { at: string; result: VerifyResult }>>({});
  const [rotate, setRotate] = useState<Connection | null>(null);
  const [retarget, setRetarget] = useState<Connection | null>(null);
  const [modeChange, setModeChange] = useState<Connection | null>(null);

  const fail = useCallback((title: string, e: unknown) => toast('error', title, e instanceof ApiError ? e.message : 'Unexpected error.'), [toast]);

  const load = useCallback(async () => {
    try {
      const [c, l, o] = await Promise.all([connectorsApi.capabilities(), connectorsApi.list(), connectorsApi.operations()]);
      setCaps(c);
      setConns(l);
      setOps(o);
    } catch (e) {
      if (!(e instanceof ApiError && e.isAuth)) fail('Could not load connectors', e);
    } finally {
      setLoaded(true);
    }
  }, [fail]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async <T,>(key: string, fn: () => Promise<T>, ok?: (r: T) => void, failTitle = 'Action failed') => {
    setBusy(key);
    try {
      const r = await fn();
      ok?.(r);
      await load();
      return r;
    } catch (e) {
      fail(failTitle, e);
      await load();
      return null;
    } finally {
      setBusy(null);
    }
  };

  const connFor = (id: number) => conns.find((c) => c.id === id);
  const opsShown = ops.filter((o) =>
    tab === 'all' ? true : tab === 'pending' ? o.status === 'planned' : tab === 'ready' ? o.status === 'approved' : ['verified', 'failed', 'rejected', 'executed'].includes(o.status),
  );
  const liveDetail = detail ? ops.find((o) => o.id === detail.id) ?? detail : null;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Controlled execution"
        title="Database Connections"
        description="Connect governed databases, then apply PRIVEX grants to them through planned, approved, confirmed and verified operations."
        actions={
          <>
            <button className="btn-secondary" onClick={() => void load()} disabled={!!busy}><RefreshCw className="h-4 w-4" /> Refresh</button>
            {(admin || owned.size > 0) && <button className="btn-secondary" onClick={() => setPlanOpen(true)} disabled={!conns.some((c) => canOperate(c.databaseId) && c.status !== 'disabled')}><ListChecks className="h-4 w-4" /> Plan change</button>}
            {admin && <button className="btn-primary" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> Add connection</button>}
          </>
        }
      />

      <Callout tone="blue" icon={Info} title="Approving an access request does not change a database">
        It records a grant in PRIVEX. A target database changes only when an operation for that grant is planned, approved by its data owner or a governance administrator (never by the person who planned it), explicitly executed on a connection in <b>managed</b> mode, and verified by reading the privileges back.
      </Callout>

      <Card title={<span className="flex items-center gap-2"><Plug className="h-4 w-4" /> Connections</span>} subtitle="Credentials are encrypted at rest and never shown again. New connections start read-only." pad={false}>
        {!loaded ? (
          <p className="p-5 text-sm text-slate-500">Loading…</p>
        ) : conns.length === 0 ? (
          <EmptyState icon={Plug} title="No connections" body={admin ? 'Add a connection to a PostgreSQL database to discover and manage its permissions.' : 'No connector is configured for a database you own. A governance administrator adds connections.'} />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {conns.map((c) => {
              const db = L.db(c.databaseId);
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
                  <div className="min-w-[220px] flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-white">
                      {db?.name ?? c.databaseId}
                      {db && <EngineBadge engine={db.engine} version={c.serverVersion?.match(/\d+(?:\.\d+)+/)?.[0]} />}
                    </p>
                    <p className="mt-0.5 font-mono text-[12px] text-slate-500">{c.username}@{c.host}:{c.port}/{c.dbname} · ssl {c.sslMode}</p>
                    {c.lastError && <p className="mt-1 text-[12px] text-critical-600 dark:text-[#F08080]">{c.lastError}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={c.mode === 'managed' ? 'amber' : 'teal'}>{c.mode === 'managed' ? 'Managed' : 'Read-only'}</Badge>
                    <Badge tone={CONN_TONE[c.status]} dot>{c.status === 'ok' ? 'Connected' : c.status[0].toUpperCase() + c.status.slice(1)}</Badge>
                    <span className="text-[12px] text-slate-400">{c.lastTestedAt ? `tested ${relative(c.lastTestedAt, new Date())}` : 'never tested'}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canOperate(c.databaseId) && (
                      <>
                        <button className="btn-secondary btn-sm" disabled={!!busy || c.status === 'disabled'} onClick={() => run(`test${c.id}`, () => connectorsApi.test(c.id), (r) => r.ok ? toast('success', 'Connection OK', [r.serverVersion, r.currentUser && `as ${r.currentUser}`, ...r.warnings].filter(Boolean).join(' · ')) : toast('error', 'Connection failed', r.error ?? undefined), 'Test failed')}>
                          <PlugZap className="h-3.5 w-3.5" /> {busy === `test${c.id}` ? 'Testing…' : 'Test'}
                        </button>
                        <button className="btn-secondary btn-sm" disabled={!!busy || c.status === 'disabled'} onClick={() => run(`disc${c.id}`, () => connectorsApi.discover(c.id), (data) => { setDiscovery({ conn: c, data }); setRolesByConn((m) => ({ ...m, [c.id]: data.roles.filter((r) => !r.superuser && r.role !== c.username).map((r) => r.role) })); }, 'Discovery failed')}>
                          <Search className="h-3.5 w-3.5" /> {busy === `disc${c.id}` ? 'Reading…' : 'Discover'}
                        </button>
                      </>
                    )}
                    {admin && (
                      <>
                        <button className="btn-secondary btn-sm" disabled={!!busy || c.status === 'disabled'} onClick={() => setModeChange(c)}>{c.mode === 'managed' ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />} {c.mode === 'managed' ? 'Make read-only' : 'Allow changes'}</button>
                        <button className="btn-secondary btn-sm" disabled={!!busy} onClick={() => setRetarget(c)}><Plug className="h-3.5 w-3.5" /> Edit target</button>
                        <button className="btn-secondary btn-sm" disabled={!!busy} onClick={() => setRotate(c)}><KeyRound className="h-3.5 w-3.5" /> Rotate secret</button>
                        <button className="btn-ghost btn-sm" disabled={!!busy} onClick={() => run(`dis${c.id}`, () => connectorsApi.update(c.id, { disabled: c.status !== 'disabled' }), () => toast('info', c.status === 'disabled' ? 'Connection re-enabled' : 'Connection disabled'))}><Power className="h-3.5 w-3.5" /> {c.status === 'disabled' ? 'Enable' : 'Disable'}</button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title={<span className="flex items-center gap-2"><TerminalSquare className="h-4 w-4" /> Permission-change operations</span>} subtitle="Generated SQL is a preview until the operation is approved and executed." pad={false}>
        <div className="border-b border-slate-100 px-5 pt-3 dark:border-white/[0.06]">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'pending', label: 'Awaiting approval', count: ops.filter((o) => o.status === 'planned').length },
              { id: 'ready', label: 'Ready to execute', count: ops.filter((o) => o.status === 'approved').length },
              { id: 'done', label: 'Completed' },
              { id: 'all', label: 'All', count: ops.length },
            ]}
          />
        </div>
        {opsShown.length === 0 ? (
          <EmptyState icon={ListChecks} title="No operations here" body="Plan a change from an active PRIVEX grant (to apply it) or a revoked or expired one (to remove it)." />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {opsShown.map((o) => (
              <li key={o.id}>
                <button className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03]" onClick={() => setDetail(o)}>
                  <span className="w-16 font-mono text-[12.5px] text-slate-500">OP-{o.id}</span>
                  <span className="min-w-[200px] flex-1 text-[13.5px]">
                    <span className="font-medium text-slate-900 dark:text-white">{o.kind === 'grant' ? 'Grant' : 'Revoke'} {o.spec.privileges.join(', ')}</span>
                    <span className="text-slate-500"> · role <span className="font-mono">{o.targetRole}</span> · {L.dbName(connFor(o.connectionId)?.databaseId)} · {o.grantId}</span>
                  </span>
                  {o.highRisk && <Badge tone="red">High risk</Badge>}
                  <Badge tone={OP_TONE[o.status]} dot>{o.status}</Badge>
                  <span className="text-[12px] text-slate-400">by {L.empName(o.requestedBy)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {caps && (
        <Card title="Engine support" subtitle="Only engines marked implemented can be connected. The others are documented designs and are refused by the server.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="text-[11px] uppercase tracking-[0.08em] text-slate-400"><tr><th className="py-2 pr-4 font-medium">Engine</th><th className="py-2 pr-4 font-medium">Status</th><th className="py-2 font-medium">Grantable privileges / notes</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {Object.entries(caps).map(([engine, c]) => (
                  <tr key={engine} className="align-top">
                    <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-white">{engine}</td>
                    <td className="py-2.5 pr-4"><Badge tone={c.status === 'implemented' ? 'green' : 'slate'}>{c.status === 'implemented' ? 'Implemented' : 'Design only'}</Badge></td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-300">
                      {c.privileges ? Object.entries(c.privileges).map(([p, s]) => `${p} (${s})`).join(', ') : c.notes}
                      {c.unsupported && <span className="mt-1 block text-[12px] text-slate-500">Not grantable: {Object.keys(c.unsupported).join(', ')}</span>}
                      {c.planned_privileges && <span className="mt-1 block text-[12px] text-slate-500">Planned mapping: {Object.entries(c.planned_privileges).map(([p, s]) => `${p} → ${s}`).join(' · ')}{c.planned_unsupported && ` · not planned: ${Object.keys(c.planned_unsupported).join(', ')}`}</span>}
                      {c.design && <span className="mt-1 block font-mono text-[11.5px] text-slate-400">{c.design}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {addOpen && <AddConnection onClose={() => setAddOpen(false)} caps={caps} existing={conns} onCreate={(body) => run('add', () => connectorsApi.create(body), () => { toast('success', 'Connection added', 'It is read-only until an administrator allows changes. Test it next.'); setAddOpen(false); }, 'Could not add connection')} />}
      {planOpen && (
        <PlanChange
          onClose={() => setPlanOpen(false)}
          conns={conns.filter((c) => canOperate(c.databaseId) && c.status !== 'disabled')}
          grants={state.assignments}
          roles={rolesByConn}
          busy={busy === 'plan'}
          onPlan={(grantId, kind, role) => run('plan', () => connectorsApi.plan(grantId, kind, role), (o) => { toast('success', `OP-${o.id} planned`, `${o.statements.length} statement(s) generated. It now needs approval by someone else.`); setPlanOpen(false); setTab('pending'); setDetail(o); }, 'Could not plan the change')}
        />
      )}
      {discovery && <DiscoveryDrawer conn={discovery.conn} data={discovery.data} dbName={L.dbName(discovery.conn.databaseId)} onClose={() => setDiscovery(null)} />}
      {liveDetail && (
        <OperationDrawer
          op={liveDetail}
          conn={connFor(liveDetail.connectionId)}
          dbName={L.dbName(connFor(liveDetail.connectionId)?.databaseId)}
          me={state.currentUserId}
          recheck={rechecks[liveDetail.id]}
          canAct={!!connFor(liveDetail.connectionId) && canOperate(connFor(liveDetail.connectionId)!.databaseId)}
          busy={busy}
          name={L.empName}
          onClose={() => setDetail(null)}
          onDecide={(approve, comment) => run(`dec${liveDetail.id}`, () => connectorsApi.decide(liveDetail.id, approve, comment), (o) => toast(approve ? 'success' : 'info', `OP-${o.id} ${o.status}`), 'Decision failed')}
          onExecute={(text) => run(`exe${liveDetail.id}`, () => connectorsApi.execute(liveDetail.id, text), (o) => o.status === 'verified' ? toast('success', `OP-${o.id} executed and verified`, 'The target database now matches the PRIVEX grant.') : toast('error', `OP-${o.id} ${o.status}`, o.error ?? undefined), 'Execution refused')}
          onVerify={() => run(`ver${liveDetail.id}`, () => connectorsApi.verify(liveDetail.id), (r) => { setRechecks((m) => ({ ...m, [liveDetail.id]: { at: new Date().toISOString(), result: r } })); toast(r.ok ? 'success' : 'warning', r.ok ? 'Database matches' : 'Drift detected', r.ok ? `All ${r.checks.length} privilege checks match.` : `${r.checks.filter((c) => c.present !== (liveDetail.kind === 'grant')).length} of ${r.checks.length} privilege checks differ.`); }, 'Verification failed')}
        />
      )}
      {retarget && <EditTarget conn={retarget} onClose={() => setRetarget(null)} onSave={(t) => run('tgt', () => connectorsApi.update(retarget.id, t), () => { toast('success', 'Connection target updated', 'It is back to untested and read-only. Test it, then allow changes again if needed.'); setRetarget(null); }, 'Update failed')} />}
      {rotate && <RotateSecret conn={rotate} onClose={() => setRotate(null)} onSave={(pw) => run('rot', () => connectorsApi.update(rotate.id, { password: pw }), () => { toast('success', 'Secret rotated', 'Test the connection to confirm it.'); setRotate(null); }, 'Rotation failed')} />}
      {modeChange && (
        <Modal
          open
          size="sm"
          onClose={() => setModeChange(null)}
          title={modeChange.mode === 'managed' ? 'Make this connection read-only?' : 'Allow PRIVEX to change permissions?'}
          footer={<><button className="btn-secondary" onClick={() => setModeChange(null)}>Cancel</button><button className={modeChange.mode === 'managed' ? 'btn-primary' : 'btn-danger'} disabled={!!busy} onClick={() => run('mode', () => connectorsApi.update(modeChange.id, { mode: modeChange.mode === 'managed' ? 'read_only' : 'managed' }), () => { toast('success', 'Connection mode changed'); setModeChange(null); }, 'Could not change mode')}>{modeChange.mode === 'managed' ? 'Make read-only' : 'Allow changes'}</button></>}
        >
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {modeChange.mode === 'managed'
              ? 'Approved operations can no longer be executed on this database. Testing, discovery and verification keep working.'
              : `Approved operations for ${L.dbName(modeChange.databaseId)} can then be executed against the real database. Each execution still needs its own approval and explicit confirmation. The change is audited.`}
          </p>
        </Modal>
      )}
    </div>
  );
}

function AddConnection({ onClose, onCreate, caps, existing }: { onClose: () => void; onCreate: (b: NewConnection) => void; caps: Record<string, Capability> | null; existing: Connection[] }) {
  const { state } = useStore();
  const [f, setF] = useState<NewConnection>({ database_id: '', host: '', port: 5432, dbname: '', username: '', password: '', ssl_mode: 'prefer' });
  const supported = (engine: string) => caps?.[engine]?.status === 'implemented';
  const ident = /^[A-Za-z_][A-Za-z0-9_$]*$/;
  const valid = f.database_id && /^[A-Za-z0-9.-]+$/.test(f.host) && f.port > 0 && f.port < 65536 && ident.test(f.dbname) && ident.test(f.username) && f.password.length > 0;
  return (
    <Modal open onClose={onClose} title="Add database connection" subtitle="Use a dedicated least-privileged account, never a superuser." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!valid} onClick={() => onCreate({ ...f, password: f.password })}>Add read-only connection</button></>}>
      <div className="space-y-4">
        <Field label="Governed database" required>
          <Select value={f.database_id} onChange={(e) => setF({ ...f, database_id: e.target.value })}>
            <option value="">Select database…</option>
            {state.databases.map((d) => {
              const taken = existing.some((c) => c.databaseId === d.id);
              return <option key={d.id} value={d.id} disabled={!supported(d.engine) || taken}>{d.name} · {d.engine}{taken ? ' (connected)' : supported(d.engine) ? '' : ' (not supported yet)'}</option>;
            })}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <Field label="Host" required hint="Hostname or IP address."><Input value={f.host} onChange={(e) => setF({ ...f, host: e.target.value.trim() })} placeholder="db.internal.example" maxLength={255} /></Field>
          <Field label="Port" required><Input type="number" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} min={1} max={65535} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Database name" required><Input value={f.dbname} onChange={(e) => setF({ ...f, dbname: e.target.value.trim() })} maxLength={63} /></Field>
          <Field label="Connector account" required><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.trim() })} maxLength={63} autoComplete="off" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Password" required hint="Encrypted at rest; never displayed again."><Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" maxLength={512} /></Field>
          <Field label="TLS">
            <Select value={f.ssl_mode} onChange={(e) => setF({ ...f, ssl_mode: e.target.value as NewConnection['ssl_mode'] })}>
              {['verify-full', 'verify-ca', 'require', 'prefer', 'disable'].map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          </Field>
        </div>
        <Callout tone="slate">The connection starts in read-only mode: PRIVEX can test it, discover permissions and verify grants, but cannot execute changes until an administrator allows it.</Callout>
      </div>
    </Modal>
  );
}

function principalLabel(g: PermissionAssignment, L: ReturnType<typeof useLookup>) {
  if (g.principalType === 'employee') return L.empName(g.principalId);
  if (g.principalType === 'group') return L.group(g.principalId)?.name ?? g.principalId;
  return L.role(g.principalId)?.name ?? g.principalId;
}

function PlanChange({ onClose, onPlan, conns, grants, roles, busy }: { onClose: () => void; onPlan: (grantId: string, kind: 'grant' | 'revoke', role: string) => void; conns: Connection[]; grants: PermissionAssignment[]; roles: Record<number, string[]>; busy: boolean }) {
  const L = useLookup();
  const [kind, setKind] = useState<'grant' | 'revoke'>('grant');
  const [grantId, setGrantId] = useState('');
  const [role, setRole] = useState('');
  const dbIds = new Set(conns.map((c) => c.databaseId));
  const eligible = grants.filter((g) => dbIds.has(g.databaseId) && (kind === 'grant' ? g.status === 'active' : g.status !== 'active'));
  const g = eligible.find((x) => x.id === grantId);
  const conn = g && conns.find((c) => c.databaseId === g.databaseId);
  const known = conn ? roles[conn.id] : undefined;
  const validRole = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(role);
  return (
    <Modal open onClose={onClose} title="Plan a database change" subtitle="PRIVEX generates the SQL from the grant. Nothing runs until someone else approves it and it is executed." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!g || !validRole || busy} onClick={() => g && onPlan(g.id, kind, role)}>{busy ? 'Generating…' : 'Generate plan'}</button></>}>
      <div className="space-y-4">
        <Field label="Change">
          <Select value={kind} onChange={(e) => { setKind(e.target.value as 'grant' | 'revoke'); setGrantId(''); }}>
            <option value="grant">Apply an active PRIVEX grant to the database</option>
            <option value="revoke">Remove a revoked or expired grant from the database</option>
          </Select>
        </Field>
        <Field label="PRIVEX grant" required hint={eligible.length ? undefined : 'No eligible grants on a connected database you can manage.'}>
          <Select value={grantId} onChange={(e) => setGrantId(e.target.value)}>
            <option value="">Select grant…</option>
            {eligible.map((x) => <option key={x.id} value={x.id}>{x.id} · {principalLabel(x, L)} · {L.dbName(x.databaseId)}{x.schema ? ` › ${x.schema}${x.table ? `.${x.table}` : ''}` : ''} · {x.privileges.join(', ')}</option>)}
          </Select>
        </Field>
        {g && (
          <div className="rounded-lg border border-slate-200 p-3 dark:border-white/10">
            <PrivilegeList privs={g.privileges as Privilege[]} />
            <p className="mt-2 text-[12px] text-slate-500">PRIVEX does not create database roles or map people to them automatically. Choose the existing database role that represents {principalLabel(g, L)}.</p>
          </div>
        )}
        <Field label="Target database role" required hint={known ? 'Roles found by the last discovery (superusers and the connector account excluded).' : 'Run Discover on the connection to pick from existing roles.'}>
          {known ? (
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Select role…</option>
              {known.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          ) : (
            <Input value={role} onChange={(e) => setRole(e.target.value.trim())} placeholder="analyst_role" maxLength={63} className="font-mono" />
          )}
        </Field>
      </div>
    </Modal>
  );
}

function DiscoveryDrawer({ conn, data, dbName, onClose }: { conn: Connection; data: Discovery; dbName: string; onClose: () => void }) {
  const [q, setQ] = useState('');
  const grants = data.tableGrants.filter((g) => !q || `${g.grantee} ${g.schema}.${g.table} ${g.privilege}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Drawer open onClose={onClose} title={`Discovered permissions · ${dbName}`} subtitle={`Read-only snapshot of ${conn.host}:${conn.port}/${conn.dbname}`}>
      <div className="space-y-5">
        <KeyValue cols={3} items={[{ k: 'Schemas', v: data.schemas.length }, { k: 'Tables', v: data.tables.length }, { k: 'Roles', v: data.roles.length }, { k: 'Table grants', v: data.tableGrants.length }, { k: 'Role memberships', v: data.memberships.length }]} />
        <div>
          <p className="label">Roles</p>
          <div className="flex flex-wrap gap-1.5">{data.roles.map((r) => <Badge key={r.role} tone={r.superuser ? 'red' : r.login ? 'blue' : 'slate'}>{r.role}{r.superuser ? ' · superuser' : r.login ? ' · login' : ''}</Badge>)}</div>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-3"><p className="label mb-0">Table privileges</p><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="max-w-[220px]" /></div>
          <div className="max-h-[420px] overflow-auto rounded-lg border border-slate-200 dark:border-white/10">
            <table className="w-full text-left text-[12.5px]">
              <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-[0.06em] text-slate-400 dark:bg-navy-900"><tr><th className="px-3 py-2 font-medium">Grantee</th><th className="px-3 py-2 font-medium">Object</th><th className="px-3 py-2 font-medium">Privilege</th></tr></thead>
              <tbody className="divide-y divide-slate-100 font-mono dark:divide-white/[0.06]">
                {grants.slice(0, 300).map((g, i) => <tr key={i}><td className="px-3 py-1.5">{g.grantee}</td><td className="px-3 py-1.5">{g.schema}.{g.table}</td><td className="px-3 py-1.5">{g.privilege}{g.grantable ? ' (grantable)' : ''}</td></tr>)}
              </tbody>
            </table>
          </div>
          {grants.length > 300 && <p className="mt-1 text-[12px] text-slate-500">Showing 300 of {grants.length}.</p>}
        </div>
      </div>
    </Drawer>
  );
}

function OperationDrawer({ op, conn, dbName, me, recheck, canAct, busy, name, onClose, onDecide, onExecute, onVerify }: {
  op: Operation; conn?: Connection; dbName: string; me: string; recheck?: { at: string; result: VerifyResult }; canAct: boolean; busy: string | null; name: (id?: string | null) => string;
  onClose: () => void; onDecide: (approve: boolean, comment: string) => void; onExecute: (confirmText?: string) => void; onVerify: () => void;
}) {
  const [comment, setComment] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [ack, setAck] = useState(false);
  const [typed, setTyped] = useState('');
  const own = op.requestedBy === me;
  const checks = recheck?.result.checks ?? op.result?.verification?.checks ?? [];
  return (
    <Drawer open onClose={onClose} title={`OP-${op.id} · ${op.kind === 'grant' ? 'Grant' : 'Revoke'} on ${dbName}`} subtitle={`Grant ${op.grantId} → database role ${op.targetRole}`}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2"><Badge tone={OP_TONE[op.status]} dot>{op.status}</Badge>{op.highRisk && <Badge tone="red">High risk</Badge>}{conn && <Badge tone={conn.mode === 'managed' ? 'amber' : 'teal'}>{conn.mode === 'managed' ? 'Managed connection' : 'Read-only connection'}</Badge>}</div>
        <KeyValue items={[{ k: 'Planned by', v: name(op.requestedBy) }, { k: 'Decision', v: op.approvedBy ? `${name(op.approvedBy)} · ${fmtDateTime(op.approvedAt!)}` : '—' }, { k: 'Executed', v: op.executedBy ? `${name(op.executedBy)} · ${fmtDateTime(op.executedAt!)}` : '—' }, { k: 'Verified', v: op.verifiedAt ? fmtDateTime(op.verifiedAt) : '—' }]} />
        <div>
          <p className="label">Generated SQL {op.status === 'planned' || op.status === 'approved' ? '(preview — not executed)' : ''}</p>
          <pre className="max-h-64 overflow-auto rounded-lg bg-slate-950 p-3.5 font-mono text-[12px] leading-relaxed text-slate-100">{op.statements.join('\n') || '-- no statements'}</pre>
        </div>
        {op.spec.unsupported.length > 0 && <Callout tone="amber" title="Not applied (no grantable equivalent)">{op.spec.unsupported.join(', ')}</Callout>}
        {op.spec.notes.length > 0 && <Callout tone="slate">{op.spec.notes.map((n) => <span key={n} className="block">{n}</span>)}</Callout>}
        {op.error && <Callout tone="red" icon={XCircle} title="Error">{op.error}</Callout>}
        {checks.length > 0 && (
          <div>
            <p className="label">{recheck ? `Latest check · ${fmtDateTime(recheck.at)} · ${recheck.result.ok ? 'matches' : 'drift detected'}` : 'Verification at execution (read back from the database)'}</p>
            <ul className="space-y-1 text-[12.5px]">{checks.map((c, i) => <li key={i} className="flex items-center gap-2">{c.present === (op.kind === 'grant') ? <CheckCircle2 className="h-4 w-4 text-success-600" /> : <XCircle className="h-4 w-4 text-critical-600" />}<span className="font-mono">{c.privilege} on {c.object}</span><span className="text-slate-500">{c.present ? 'present' : 'absent'}</span></li>)}</ul>
          </div>
        )}

        {canAct && op.status === 'planned' && (
          own ? (
            <Callout tone="slate">You planned this change, so someone else (the data owner or a governance administrator) must approve it.</Callout>
          ) : (
            <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-white/[0.06]">
              <Field label="Decision comment"><Input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder="Optional" /></Field>
              <div className="flex gap-2">
                <button className="btn-primary" disabled={!!busy} onClick={() => onDecide(true, comment.trim())}><CheckCircle2 className="h-4 w-4" /> Approve</button>
                <button className="btn-secondary" disabled={!!busy} onClick={() => onDecide(false, comment.trim())}><XCircle className="h-4 w-4" /> Reject</button>
              </div>
            </div>
          )
        )}
        {canAct && op.status === 'approved' && (
          <div className="border-t border-slate-100 pt-4 dark:border-white/[0.06]">
            {conn?.mode !== 'managed' && <Callout className="mb-3" tone="amber">This connection is read-only. An administrator must allow changes before the operation can run.</Callout>}
            <button className="btn-danger" disabled={!!busy || conn?.mode !== 'managed'} onClick={() => { setAck(false); setTyped(''); setConfirmOpen(true); }}><Play className="h-4 w-4" /> Execute on database…</button>
          </div>
        )}
        {canAct && ['verified', 'failed', 'executed'].includes(op.status) && op.executedAt && (
          <button className="btn-secondary" disabled={!!busy} onClick={onVerify}><RefreshCw className="h-4 w-4" /> Verify again (detect drift)</button>
        )}
      </div>

      <Modal
        open={confirmOpen}
        size="sm"
        onClose={() => setConfirmOpen(false)}
        title="Change permissions on a real database?"
        footer={<><button className="btn-secondary" onClick={() => setConfirmOpen(false)}>Cancel</button><button className="btn-danger" disabled={!ack || (op.highRisk && typed.trim() !== `EXECUTE ${op.id}`) || !!busy} onClick={() => { setConfirmOpen(false); onExecute(op.highRisk ? typed.trim() : undefined); }}>Execute {op.statements.length} statement(s)</button></>}
      >
        <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
          <p>The statements above run in one transaction on <b>{dbName}</b> ({conn?.host}:{conn?.port}/{conn?.dbname}). If any fails, all are rolled back. PRIVEX then reads the privileges back to verify.</p>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have reviewed the generated SQL and want to run it.</label>
          {op.highRisk && <Field label={`High-risk change: type EXECUTE ${op.id}`}><Input value={typed} onChange={(e) => setTyped(e.target.value)} className="font-mono" autoComplete="off" /></Field>}
        </div>
      </Modal>
    </Drawer>
  );
}

function EditTarget({ conn, onClose, onSave }: { conn: Connection; onClose: () => void; onSave: (t: Pick<NewConnection, 'host' | 'port' | 'dbname' | 'username' | 'ssl_mode'>) => void }) {
  const [t, setT] = useState({ host: conn.host, port: conn.port, dbname: conn.dbname, username: conn.username, ssl_mode: conn.sslMode as NewConnection['ssl_mode'] });
  const ident = /^[A-Za-z_][A-Za-z0-9_$]*$/;
  const valid = /^[A-Za-z0-9.-]+$/.test(t.host) && t.port > 0 && t.port < 65536 && ident.test(t.dbname) && ident.test(t.username);
  return (
    <Modal open size="md" onClose={onClose} title="Edit connection target" subtitle="For example when the database moves to another host." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!valid} onClick={() => onSave(t)}>Save target</button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <Field label="Host" required><Input value={t.host} onChange={(e) => setT({ ...t, host: e.target.value.trim() })} maxLength={255} /></Field>
          <Field label="Port" required><Input type="number" value={t.port} onChange={(e) => setT({ ...t, port: Number(e.target.value) })} min={1} max={65535} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Database name" required><Input value={t.dbname} onChange={(e) => setT({ ...t, dbname: e.target.value.trim() })} maxLength={63} /></Field>
          <Field label="Connector account" required><Input value={t.username} onChange={(e) => setT({ ...t, username: e.target.value.trim() })} maxLength={63} autoComplete="off" /></Field>
        </div>
        <Field label="TLS">
          <Select value={t.ssl_mode} onChange={(e) => setT({ ...t, ssl_mode: e.target.value as NewConnection['ssl_mode'] })}>
            {['verify-full', 'verify-ca', 'require', 'prefer', 'disable'].map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
        </Field>
        <Callout tone="amber">Changing the target resets the connection to untested and read-only. If the account changed, rotate the secret too.</Callout>
      </div>
    </Modal>
  );
}

function RotateSecret({ conn, onClose, onSave }: { conn: Connection; onClose: () => void; onSave: (pw: string) => void }) {
  const [pw, setPw] = useState('');
  return (
    <Modal open size="sm" onClose={onClose} title="Rotate connector secret" subtitle={`${conn.username}@${conn.host}`} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!pw} onClick={() => onSave(pw)}>Save new secret</button></>}>
      <Field label="New password" hint="Change it on the database first. The connection returns to untested."><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" maxLength={512} /></Field>
    </Modal>
  );
}
