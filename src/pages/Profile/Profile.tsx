import { Link } from 'react-router-dom';
import { useStore } from '../../context/AppStore';
import { useLookup } from '../../hooks/useLookup';
import { useMetrics } from '../../hooks/useMetrics';
import { Avatar, Badge, Card, EmptyState, KeyValue, PageHeader } from '../../components/common/ui';
import { OriginBadge, PrivilegeList, RequestStatusBadge } from '../../components/common/badges';
import { aggregate, scopeLabel } from '../../services/permissions';
import { fmtDate, relative } from '../../utils/time';

export function Profile() {
  const { state, now } = useStore();
  const L = useLookup();
  const m = useMetrics();
  const me = L.emp(state.currentUserId)!;
  const agg = aggregate(m.effectiveByEmp.get(me.id) ?? []);
  const myReq = state.requests.filter((r) => r.requesterId === me.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const myActions = state.audit.filter((e) => e.actorId === me.id).length;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="User profile" title={me.name} description={`${me.title} · ${L.deptName(me.departmentId)}`} actions={<Link to="/access-requests?new=1" className="btn-primary">Request access</Link>} />
      <div className="grid gap-6 xl:grid-cols-[360px_1fr]">
        <Card>
          <div className="flex flex-col items-center text-center"><Avatar name={me.name} size={80} /><p className="mt-3 text-lg font-bold">{me.name}</p><p className="text-[13px] text-slate-500">{me.email}</p><Badge tone="green" className="mt-2" dot>{me.status}</Badge></div>
          <div className="mt-6"><KeyValue items={[{ k: 'Employee ID', v: me.id }, { k: 'Manager', v: L.empName(me.managerId) }, { k: 'Location', v: me.location }, { k: 'Joined', v: fmtDate(me.hireDate) }, { k: 'Groups', v: me.groupIds.map((g) => L.group(g)?.name).join(', ') || '—' }, { k: 'Actions recorded', v: myActions }]} /></div>
        </Card>
        <div className="space-y-6">
          <Card title="My effective access" subtitle={`${agg.length} scopes`} actions={<Link to={`/access-explorer?person=${me.id}`} className="link text-[13px]">View inheritance graph</Link>} pad={false}>
            {agg.length === 0 ? <EmptyState title="You have no database access" body="Governance administrators work through PRIVEX without standing database access — a least-privilege best practice." /> : (
              <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">{agg.map((a) => <li key={a.key} className="flex flex-wrap items-center gap-2 px-5 py-2.5"><span className="font-mono text-[12.5px]">{scopeLabel(a, state.databases)}</span><PrivilegeList privs={a.privileges} />{a.hasDirect && <OriginBadge origin="direct" />}{a.hasInherited && <OriginBadge origin="group" />}</li>)}</ul>
            )}
          </Card>
          <Card title="My requests" pad={false}>
            {myReq.length === 0 ? <EmptyState title="No requests yet" action={<Link to="/access-requests?new=1" className="btn-primary btn-sm">Request access</Link>} /> : (
              <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">{myReq.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5"><span className="mono font-semibold">{r.id}</span><span className="font-mono text-[12px]">{scopeLabel(r, state.databases)}</span><PrivilegeList privs={r.privileges} /><RequestStatusBadge s={r.status} /><span className="ml-auto text-[12px] text-slate-500">{relative(r.createdAt, now)}</span></li>)}</ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
