import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Network, Plus } from 'lucide-react';
import { ApiError } from '../../api/client';
import { destinationsApi, type ConnectorDestination, type DestinationInput } from '../../api/org';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Badge, Callout, Card, Field, LoadFailed } from '../../components/common/ui';
import { Skeleton } from '../../motion';
import { Modal } from '../../components/dialogs/Modal';
import { fmtDateTime } from '../../utils/time';

const STATUS_TONE = { pending: 'amber', approved: 'green', rejected: 'slate', revoked: 'red' } as const;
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

  return (
    <Card
      className="xl:col-span-2"
      title={<span className="flex items-center gap-2"><Network className="h-4 w-4" /> Destinations</span>}
      subtitle="Requests, decisions and revocations are recorded in the audit trail. Connections to a destination stop as soon as it is revoked."
      actions={canRequest ? <button className="btn-secondary btn-sm" onClick={() => setRequestOpen(true)}><Plus className="h-3.5 w-3.5" /> Request destination</button> : undefined}
      pad={false}
    >
      {loadError ? (
        <LoadFailed what="Connector destinations" message={loadError} onRetry={load} />
      ) : !rows ? <div className="space-y-3 p-5" aria-busy="true"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /></div> : rows.length === 0 ? (
        <p className="p-5 text-[13px] text-slate-500">No destinations yet. Connections cannot connect until their destination is approved.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-[0.08em] text-slate-400">
              <tr className="border-b border-slate-100 dark:border-white/[0.06]"><th className="px-5 py-2.5 font-medium">Destination</th><th className="px-3 py-2.5 font-medium">Status</th><th className="px-3 py-2.5 font-medium">Requested</th><th className="px-3 py-2.5 font-medium">Decision</th><th className="px-5 py-2.5 text-right font-medium">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {rows.map((d) => (
                <tr key={d.id}>
                  <td className="px-5 py-2.5"><span className="block font-mono text-[12.5px] text-slate-900 dark:text-white">{d.value}:{d.port}</span><span className="text-[12px] text-slate-500">{d.engine} · {d.kind}</span></td>
                  <td className="px-3 py-2.5"><Badge tone={STATUS_TONE[d.status]} dot>{d.status}</Badge></td>
                  <td className="px-3 py-2.5 text-[12px] text-slate-500"><span className="block">{who(d.requestedBy)}</span><span className="block max-w-[260px] truncate" title={d.justification}>{d.justification}</span></td>
                  <td className="px-3 py-2.5 text-[12px] text-slate-500">{d.decidedBy ? `${who(d.decidedBy)} · ${d.decidedAt ? fmtDateTime(d.decidedAt) : ''}` : '—'}{d.revokedBy && <span className="block">revoked by {who(d.revokedBy)}</span>}{d.decisionComment && <span className="block">“{d.decisionComment}”</span>}</td>
                  <td className="px-5 py-2.5">
                    <div className="flex justify-end gap-1.5">
                      {canDecide && d.status === 'pending' && (
                        <>
                          <button className="btn-ghost btn-sm" disabled={busy || d.requestedBy === me} title={d.requestedBy === me ? 'Another owner must decide on your request' : undefined} onClick={() => void act(() => destinationsApi.decide(d.id, true, ''), 'Destination approved')}>Approve</button>
                          <button className="btn-ghost btn-sm" disabled={busy || d.requestedBy === me} onClick={() => setReason({ d, kind: 'reject' })}>Reject</button>
                        </>
                      )}
                      {canDecide && (d.status === 'approved' || d.status === 'pending') && (
                        <button className="btn-ghost btn-sm" disabled={busy} onClick={() => setReason({ d, kind: 'revoke' })}>Revoke</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
    </Card>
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
