import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Database, Globe2, Network, Plus, ShieldCheck, ShieldX, Server } from 'lucide-react';
import { ApiError } from '../../api/client';
import { destinationsApi, type ConnectorDestination, type DestinationInput } from '../../api/org';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Callout, Card, EmptyState, Field, LoadFailed } from '../../components/common/ui';
import { Skeleton } from '../../motion';
import { ConfirmDialog, Modal } from '../../components/dialogs/Modal';
import { fmtDateTime } from '../../utils/time';
import { cx } from '../../utils/format';

const STATUS_TONE = { pending: 'amber', approved: 'green', rejected: 'slate', revoked: 'red' } as const;
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', revoked: 'Revoked' } as const;
const KIND_LABEL = { hostname: 'Host name', ip: 'IP address', cidr: 'Private network' } as const;
const PORTS: Record<DestinationInput['engine'], number> = { PostgreSQL: 5432, MySQL: 3306, 'SQL Server': 1433, Oracle: 1521, MongoDB: 27017 };

/**
 * Connector destinations: every database PRIVEX connects to needs an owner's approval for this
 * organisation (engine + host/IP/private network + port). The server enforces it on every attempt.
 */
export function ConnectorDestinations({ canRequest, canDecide }: { canRequest: boolean; canDecide: boolean }) {
  const { auth } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [rows, setRows] = useState<ConnectorDestination[] | null>(null);
  const [params, setParams] = useSearchParams();
  const [requestOpen, setRequestOpen] = useState(false);
  useEffect(() => {
    if (params.get('new') !== '1') return;
    if (canRequest) setRequestOpen(true);
    setParams({}, { replace: true });
  }, [params, setParams, canRequest]);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reason, setReason] = useState<{ d: ConnectorDestination; kind: 'reject' | 'revoke' } | null>(null);
  // Approval is explicit: the owner confirms exactly which engine, host and port PRIVEX may reach.
  const [approving, setApproving] = useState<ConnectorDestination | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await destinationsApi.list());
      setLoadError(null);
    } catch (e) {
      // Shown in place (with a retry) rather than as a toast, so a failed load never looks like "Loading…".
      if (!(e instanceof ApiError && e.isAuth)) setLoadError(e instanceof ApiError ? e.message : 'The PRIVEX server did not respond.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast('success', ok, 'Recorded in the audit trail.');
      await load();
    } catch (e) {
      toast('error', 'Not changed', e instanceof ApiError ? e.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  };
  const who = (id: string | null) => (!id ? '—' : id === 'system:migration' ? 'PRIVEX (upgrade)' : L.empName(id));
  const me = auth.me?.employee_id;

  const counts = (['pending', 'approved', 'rejected', 'revoked'] as const).map((st) => ({ st, n: rows?.filter((d) => d.status === st).length ?? 0 }));

  return (
    <div className="space-y-6">
    {rows && rows.length > 0 && (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Destinations by status">
        {counts.map(({ st, n }) => (
          <div key={st} className="card flex items-center justify-between px-5 py-4">
            <span className="text-[13px] font-medium text-slate-500 dark:text-slate-400">{STATUS_LABEL[st]}</span>
            <span className={cx('text-[24px] font-semibold tabular-nums tracking-[-0.02em]', st === 'pending' && n ? 'text-warning-700 dark:text-warning-500' : 'text-slate-900 dark:text-white')}>{n}</span>
          </div>
        ))}
      </div>
    )}
    <Card
      title={<span className="flex items-center gap-2"><Network className="h-4 w-4" /> Destinations</span>}
      subtitle="Requests, decisions and revocations are recorded in the audit trail. Connections to a destination stop as soon as it is revoked."
      actions={canRequest ? <button className="btn-secondary btn-sm" onClick={() => setRequestOpen(true)}><Plus className="h-3.5 w-3.5" /> Request destination</button> : undefined}
      pad={false}
    >
      {loadError ? (
        <LoadFailed what="Connector destinations" message={loadError} onRetry={load} />
      ) : !rows ? <div className="space-y-3 p-6" aria-busy="true"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /></div> : rows.length === 0 ? (
        <EmptyState icon={Globe2} title="No destinations yet" body="PRIVEX connects only to approved destinations. Request the host and port of a database you want to govern; another owner approves it." action={canRequest ? <button className="btn-primary" onClick={() => setRequestOpen(true)}><Plus className="h-4 w-4" /> Request destination</button> : undefined} />
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
          {rows.map((d) => {
            const mine = d.requestedBy === me;
            return (
              <li key={d.id} className="tr-hover grid gap-4 px-6 py-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:items-center">
                <div className="flex min-w-0 items-center gap-3.5">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">{d.kind === 'cidr' ? <Server className="h-[18px] w-[18px]" /> : <Database className="h-[18px] w-[18px]" />}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[13.5px] font-medium text-slate-900 dark:text-white" title={`${d.value}:${d.port}`}>{d.value}<span className="text-slate-400">:{d.port}</span></span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-slate-500">{d.engine} · {KIND_LABEL[d.kind]} <Badge tone={STATUS_TONE[d.status]} dot className="ml-1">{STATUS_LABEL[d.status]}</Badge></span>
                  </span>
                </div>
                <div className="min-w-0 text-[12.5px]">
                  <p className="text-slate-500">Requested by <span className="font-medium text-slate-800 dark:text-slate-200">{who(d.requestedBy)}</span>{d.requestedAt && <> · {fmtDateTime(d.requestedAt)}</>}</p>
                  <p className="mt-0.5 line-clamp-2 text-slate-500" title={d.justification}>{d.justification}</p>
                </div>
                <div className="min-w-0 text-[12.5px] text-slate-500">
                  {d.decidedBy ? <p>{d.status === 'rejected' ? 'Rejected' : 'Approved'} by <span className="font-medium text-slate-800 dark:text-slate-200">{who(d.decidedBy)}</span>{d.decidedAt && <> · {fmtDateTime(d.decidedAt)}</>}</p> : <p>{d.status === 'pending' ? 'Awaiting an owner’s decision' : '—'}</p>}
                  {d.revokedBy && <p className="mt-0.5">Revoked by <span className="font-medium text-slate-800 dark:text-slate-200">{who(d.revokedBy)}</span>{d.revokedAt && <> · {fmtDateTime(d.revokedAt)}</>}</p>}
                  {d.decisionComment && <p className="mt-0.5 italic">“{d.decisionComment}”</p>}
                </div>
                <div className="flex flex-wrap justify-start gap-2 lg:justify-end">
                  {canDecide && d.status === 'pending' && (
                    <>
                      <button className="btn-primary btn-sm" disabled={busy || mine} title={mine ? 'Another owner must decide on your request' : undefined} onClick={() => setApproving(d)}><ShieldCheck className="h-3.5 w-3.5" /> Approve</button>
                      <button className="btn-secondary btn-sm" disabled={busy || mine} title={mine ? 'Another owner must decide on your request' : undefined} onClick={() => setReason({ d, kind: 'reject' })}>Reject</button>
                    </>
                  )}
                  {canDecide && (d.status === 'approved' || d.status === 'pending') && (
                    <button className="btn-ghost btn-sm text-critical-600 hover:bg-critical-50 hover:text-critical-700 dark:text-[#E8A39B] dark:hover:bg-critical-500/10" disabled={busy} onClick={() => setReason({ d, kind: 'revoke' })}><ShieldX className="h-3.5 w-3.5" /> {d.status === 'pending' ? 'Withdraw' : 'Revoke'}</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {reason && (
        <ReasonDialog
          kind={reason.kind}
          target={`${reason.d.value}:${reason.d.port} (${reason.d.engine})`}
          busy={busy}
          onClose={() => setReason(null)}
          onSubmit={(c) => void act(async () => { await (reason.kind === 'reject' ? destinationsApi.decide(reason.d.id, false, c) : destinationsApi.revoke(reason.d.id, c)); setReason(null); }, reason.kind === 'reject' ? 'Destination rejected' : 'Destination revoked')}
        />
      )}
      {requestOpen && <RequestDestination busy={busy} onClose={() => setRequestOpen(false)} onSubmit={(body) => void act(async () => { await destinationsApi.request(body); setRequestOpen(false); }, 'Destination requested')} />}
      <ConfirmDialog
        open={!!approving}
        onClose={() => setApproving(null)}
        title="Approve this destination?"
        confirmLabel="Approve destination"
        body={approving && (
          <div className="space-y-3">
            <p>PRIVEX will be allowed to connect to <span className="font-mono font-medium text-slate-900 dark:text-white">{approving.value}:{approving.port}</span> for <span className="font-medium">{approving.engine}</span> ({KIND_LABEL[approving.kind].toLowerCase()}), as requested by {who(approving.requestedBy)}.</p>
            <p className="text-[12.5px] text-slate-500">Every connection still re-checks DNS and refuses blocked addresses. A host name that resolves to a private address also needs that address or network approved.</p>
          </div>
        )}
        onConfirm={() => { const d = approving; if (d) void act(() => destinationsApi.decide(d.id, true, ''), 'Destination approved'); }}
      />
    </Card>
    <Card title="How destination approval works">
      <ul className="grid gap-4 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300 md:grid-cols-3">
        <li><p className="mb-1 font-semibold text-slate-900 dark:text-white">Two people</p>Someone with connector rights requests a destination; an organisation owner who is not the requester approves or rejects it.</li>
        <li><p className="mb-1 font-semibold text-slate-900 dark:text-white">Exact scope</p>An approval covers one engine, one host name, IP address or private network, and one port. Nothing else is reachable.</li>
        <li><p className="mb-1 font-semibold text-slate-900 dark:text-white">Always refused</p>Loopback, cloud metadata, link-local, multicast, reserved and PRIVEX’s own infrastructure addresses can never be approved.</li>
      </ul>
    </Card>
    </div>
  );
}

function RequestDestination({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (b: DestinationInput) => void }) {
  const [f, setF] = useState<DestinationInput>({ engine: 'PostgreSQL', kind: 'hostname', value: '', port: 5432, justification: '' });
  const valid = f.value.trim().length > 0 && f.port > 0 && f.port < 65536 && f.justification.trim().length >= 20;
  return (
    <Modal open size="md" onClose={onClose} title="Request a connector destination" subtitle="An organisation owner other than you must approve it before PRIVEX connects." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!valid || busy} onClick={() => onSubmit({ ...f, value: f.value.trim(), justification: f.justification.trim() })}>Request approval</button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Database engine">
            <select className="input" value={f.engine} onChange={(e) => { const engine = e.target.value as DestinationInput['engine']; setF({ ...f, engine, port: PORTS[engine] }); }}>
              {Object.keys(PORTS).map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Field>
          <Field label="Kind">
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DestinationInput['kind'] })}>
              <option value="hostname">Host name</option>
              <option value="ip">IP address</option>
              <option value="cidr">Private network (CIDR)</option>
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <Field label={f.kind === 'cidr' ? 'Network' : f.kind === 'ip' ? 'Address' : 'Host name'} hint={f.kind === 'cidr' ? 'Private ranges only, at most /16 (IPv4) or /48 (IPv6), inside the networks your PRIVEX operator allows.' : 'Exact match; no wildcards.'}>
            <input className="input font-mono" value={f.value} maxLength={255} onChange={(e) => setF({ ...f, value: e.target.value })} placeholder={f.kind === 'cidr' ? '10.20.0.0/24' : f.kind === 'ip' ? '203.0.113.10' : 'db.example.com'} />
          </Field>
          <Field label="Port"><input className="input" type="number" min={1} max={65535} value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Justification" hint="Why PRIVEX needs to reach this database (at least 20 characters)."><textarea className="input min-h-[80px]" value={f.justification} maxLength={2000} onChange={(e) => setF({ ...f, justification: e.target.value })} /></Field>
        <Callout tone="slate">Loopback, cloud metadata, link-local and PRIVEX infrastructure addresses can never be approved. Every connection re-checks DNS: a host name that starts resolving elsewhere is refused.</Callout>
      </div>
    </Modal>
  );
}

/** Reject (reason required) or revoke (reason recommended) a destination, in place of a browser prompt. */
function ReasonDialog({ kind, target, busy, onClose, onSubmit }: { kind: 'reject' | 'revoke'; target: string; busy: boolean; onClose: () => void; onSubmit: (comment: string) => void }) {
  const [text, setText] = useState('');
  const reject = kind === 'reject';
  const valid = reject ? text.trim().length >= 5 : true;
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      title={reject ? 'Reject this destination?' : 'Revoke this destination?'}
      subtitle={target}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-danger" disabled={!valid || busy} onClick={() => onSubmit(text.trim())}>{busy ? 'Saving…' : reject ? 'Reject' : 'Revoke now'}</button></>}
    >
      <div className="space-y-3">
        {!reject && <Callout tone="amber">Connections to this destination stop immediately. Expired access on it cannot be removed automatically until it is approved again.</Callout>}
        <Field label={reject ? 'Reason (required)' : 'Reason'} hint={reject ? 'At least 5 characters. Shown to the requester and kept in the audit trail.' : 'Kept in the audit trail.'}>
          <textarea className="input min-h-[80px]" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
