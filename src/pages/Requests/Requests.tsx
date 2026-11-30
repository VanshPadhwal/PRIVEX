import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FilePlus2, XCircle, Download, ExternalLink } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Card, EmptyState, KeyValue, PageHeader, SearchInput, Segmented, Tabs } from '../../components/common/ui';
import { PrivilegeList, RequestStatusBadge } from '../../components/common/badges';
import { DataTable } from '../../components/tables/DataTable';
import { ConfirmDialog, Drawer, Modal } from '../../components/dialogs/Modal';
import { PermissionExplainer } from '../../components/common/PermissionExplainer';
import { RequestForm, emptyDraft, validateDraft, type RequestDraft } from './RequestForm';
import { scopeLabel } from '../../services/permissions';
import { fmtDateTime, hoursLabel, relative } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import type { AccessRequest, RequestStatus } from '../../types';
import { isGovernanceAdmin } from '../../services/authz';
import { ActionButton } from '../../components/common/ActionButton';


export function Requests() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<RequestStatus | 'All'>('All');
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(params.get('new') === '1');
  const [draft, setDraft] = useState<RequestDraft>(() => emptyDraft(state.currentUserId));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<AccessRequest | null>(null);
  const [cancel, setCancel] = useState<AccessRequest | null>(null);
  const isAdmin = isGovernanceAdmin(state.currentUserId);

  useEffect(() => {
    if (params.get('new') === '1') {
      setOpen(true);
      setDraft(emptyDraft(state.currentUserId));
    }
  }, [params, state.currentUserId]);

  const rows = useMemo(
    () => state.requests
      .filter((r) => (status === 'All' || r.status === status) && (scope === 'all' || r.requesterId === state.currentUserId))
      .filter((r) => !q || `${r.id} ${L.empName(r.requesterId)} ${r.justification} ${L.dbName(r.databaseId)} ${r.ticketRef ?? ''}`.toLowerCase().includes(q.toLowerCase())),
    [state.requests, status, scope, q, state.currentUserId, L],
  );
  const count = (s: RequestStatus) => state.requests.filter((r) => r.status === s && (scope === 'all' || r.requesterId === state.currentUserId)).length;

  const submit = () => {
    const dup = state.requests.some((r) => r.status === 'Pending' && r.requesterId === draft.requesterId && r.databaseId === draft.databaseId && (r.schema ?? '') === draft.schema && (r.table ?? '') === draft.table && r.privileges.join() === [...draft.privileges].sort().join());
    const e = validateDraft(draft, dup);
    setErrors(e);
    if (Object.keys(e).length) return;
    const id = actions.submitRequest({ requesterId: draft.requesterId, databaseId: draft.databaseId, schema: draft.schema || undefined, table: draft.table || undefined, privileges: draft.privileges, durationHours: draft.durationHours, justification: draft.justification.trim(), ticketRef: draft.ticketRef.trim() || undefined });
    if (!id) { toast('error', 'Request not submitted', 'The request did not pass validation for your persona.'); return; }
    toast('success', `Request ${id} submitted`, 'It is now in the approval queue. An audit event was recorded.');
    setOpen(false);
    setParams({});
    setDraft(emptyDraft(state.currentUserId));
  };

  return (
    <div>
      <PageHeader
        eyebrow="Self-service access"
        title="Access Request Center"
        description="Request exactly the access you need — with plain-English explanations and an impact preview before you submit."
        actions={
          <>
            <ActionButton className="btn-secondary" icon={Download} successLabel="Exported" onAction={() => { downloadCsv('access-requests.csv', ['ID', 'Requester', 'Database', 'Scope', 'Privileges', 'Duration', 'Status', 'Created', 'Decided', 'Decided by', 'Justification', 'Comment'], state.requests.map((r) => [r.id, L.empName(r.requesterId), L.dbName(r.databaseId), scopeLabel(r, state.databases), r.privileges.join(' '), hoursLabel(r.durationHours), r.status, r.createdAt, r.decidedAt, L.empName(r.decidedBy), r.justification, r.comment])); toast('success', 'Requests exported'); }}>Export</ActionButton>
            <button className="btn-primary" onClick={() => { setDraft(emptyDraft(state.currentUserId)); setErrors({}); setOpen(true); }}><FilePlus2 className="h-4 w-4" /> New request</button>
          </>
        }
      />
      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:flex-row md:items-center md:justify-between">
          <SearchInput value={q} onChange={setQ} placeholder="Search requests…" className="md:max-w-xs md:flex-1" />
          <Segmented value={scope} onChange={setScope} options={[{ id: 'all', label: 'All requests' }, { id: 'mine', label: 'My requests' }]} />
        </div>
        <Tabs
          className="px-4"
          value={status}
          onChange={setStatus}
          tabs={[{ id: 'All', label: 'All', count: scope === 'all' ? state.requests.length : state.requests.filter((r) => r.requesterId === state.currentUserId).length }, ...(['Pending', 'Approved', 'Rejected', 'Expired', 'Cancelled'] as RequestStatus[]).map((s) => ({ id: s, label: s, count: count(s) }))]}
        />
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={setDetail}
          initialSort={{ key: 'c', dir: 'desc' }}
          empty={<EmptyState icon={FilePlus2} title="No requests here" body={scope === 'mine' ? 'You have not raised any requests with these filters.' : 'No requests match the current filters.'} action={<button className="btn-primary btn-sm" onClick={() => setOpen(true)}>New request</button>} />}
          columns={[
            { key: 'id', header: 'Request', sortValue: (r) => r.id, render: (r) => <span className="mono font-semibold">{r.id}</span> },
            { key: 'who', header: 'Requester', sortValue: (r) => L.empName(r.requesterId), render: (r) => <span className="flex items-center gap-2"><Avatar name={L.empName(r.requesterId)} size={26} /><span className="text-[13px]">{L.empName(r.requesterId)}</span></span> },
            { key: 'res', header: 'Resource', render: (r) => <span className="font-mono text-[12px]">{scopeLabel(r, state.databases)}</span> },
            { key: 'p', header: 'Permissions', render: (r) => <PrivilegeList privs={r.privileges} /> },
            { key: 'd', header: 'Duration', sortValue: (r) => r.durationHours ?? 1e9, render: (r) => <span className="text-[13px]">{hoursLabel(r.durationHours)}</span> },
            { key: 's', header: 'Status', sortValue: (r) => r.status, render: (r) => <RequestStatusBadge s={r.status} /> },
            { key: 'c', header: 'Submitted', sortValue: (r) => r.createdAt, render: (r) => <span className="text-[12.5px] text-slate-500">{relative(r.createdAt, now)}</span> },
          ]}
        />
      </Card>

      <Modal open={open} onClose={() => { setOpen(false); setParams({}); }} size="xl" title="New access request" subtitle="All requests are routed to the database owner for approval." footer={<><button className="btn-secondary" onClick={() => { setOpen(false); setParams({}); }}>Cancel</button><button className="btn-primary" onClick={submit}>Submit request</button></>}>
        <RequestForm draft={draft} setDraft={(d) => { setDraft(d); if (Object.keys(errors).length) setErrors({}); }} errors={errors} allowRequesterChange={isAdmin} />
      </Modal>

      <Drawer
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail && <span className="flex items-center gap-2">{detail.id} <RequestStatusBadge s={state.requests.find((r) => r.id === detail.id)!.status} /></span>}
        subtitle={detail && `${L.empName(detail.requesterId)} · ${scopeLabel(detail, state.databases)}`}
        footer={detail && (() => {
          const live = state.requests.find((r) => r.id === detail.id)!;
          return (
            <>
              {live.status === 'Pending' && (live.requesterId === state.currentUserId || isAdmin) && <button className="btn-secondary" onClick={() => setCancel(live)}><XCircle className="h-4 w-4" /> Cancel request</button>}
              {live.status === 'Pending' && <Link to={`/approvals?request=${live.id}`} className="btn-primary">Open in Approvals <ExternalLink className="h-4 w-4" /></Link>}
            </>
          );
        })()}
      >
        {detail && (() => {
          const r = state.requests.find((x) => x.id === detail.id)!;
          return (
            <div className="space-y-5">
              <KeyValue items={[
                { k: 'Requester', v: L.empName(r.requesterId) }, { k: 'Duration', v: hoursLabel(r.durationHours) }, { k: 'Submitted', v: fmtDateTime(r.createdAt) }, { k: 'Ticket', v: r.ticketRef ?? '—' },
                { k: 'Decided', v: fmtDateTime(r.decidedAt) }, { k: 'Decided by', v: L.empName(r.decidedBy) }, { k: 'Resulting grant', v: r.assignmentId ?? '—' }, { k: 'Comment', v: r.comment ?? '—' },
              ]} />
              <div><p className="label">Business justification</p><p className="rounded-xl bg-slate-50 p-3 text-[13px] dark:bg-white/5">{r.justification}</p></div>
              <PermissionExplainer privileges={r.privileges} scope={r} dbs={state.databases} principal={L.empName(r.requesterId)} subject={L.empName(r.requesterId).split(' ')[0]} />
            </div>
          );
        })()}
      </Drawer>
      <ConfirmDialog open={!!cancel} onClose={() => setCancel(null)} title={`Cancel ${cancel?.id}?`} body="The request will be withdrawn from the approval queue." confirmLabel="Cancel request" danger onConfirm={() => { if (cancel) { actions.cancelRequest(cancel.id); toast('info', `${cancel.id} cancelled`); setDetail(null); } }} />
    </div>
  );
}
