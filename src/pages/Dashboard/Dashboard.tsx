import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { Users, Database, KeyRound, FileClock, Timer, Hourglass, ShieldAlert, UserX, ArrowRight, FilePlus2, Siren, Radar, ClipboardCheck, Sparkles, Download, Activity } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useMetrics } from '../../hooks/useMetrics';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Badge, Card, EmptyState, PageHeader, StatCard, Progress } from '../../components/common/ui';
import { SeverityBadge, PrivilegeList } from '../../components/common/badges';
import { isAssignmentActive, scopeLabel } from '../../services/permissions';
import { PRIVILEGE_INFO } from '../../services/explainer';
import { isOpenFinding, RISK_TYPE_LABEL } from '../../services/risk';
import { relative, hoursUntil } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import { ORGANISATION_NAME } from '../../data/mock/organisation';
import { cx } from '../../utils/format';
import { actionLabel } from '../AuditTrail/auditMeta';

const SEV_COLORS = { Critical: '#F04438', High: '#F79009', Medium: '#3B82F6', Low: '#98A2B3' };
const CAT_COLORS: Record<string, string> = { Read: '#0EA5E9', Write: '#F59E0B', Execute: '#14B8A6', Structure: '#F97316', Admin: '#F04438' };

export function Dashboard() {
  const { state, now, actions } = useStore();
  const { toast, setAssistantOpen, theme } = useUi();
  const m = useMetrics();
  const L = useLookup();
  const nav = useNavigate();
  const me = L.emp(state.currentUserId)!;

  const activity = useMemo(() => {
    const days: { day: string; label: string; sessions: number; events: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      days.push({ day: key, label: format(d, 'dd MMM'), sessions: state.activity.filter((a) => a.date === key).reduce((s, a) => s + a.sessions, 0), events: state.audit.filter((e) => e.timestamp.slice(0, 10) === key).length });
    }
    return days;
  }, [state.activity, state.audit, now]);

  const riskDist = useMemo(() => (['Critical', 'High', 'Medium', 'Low'] as const).map((s) => ({ name: s, value: state.findings.filter((f) => isOpenFinding(f) && f.severity === s).length })).filter((x) => x.value > 0), [state.findings]);

  const permDist = useMemo(() => {
    const counts: Record<string, number> = { Read: 0, Write: 0, Execute: 0, Structure: 0, Admin: 0 };
    for (const list of m.effectiveByEmp.values()) for (const e of list) for (const p of e.privileges) counts[PRIVILEGE_INFO[p].category] = (counts[PRIVILEGE_INFO[p].category] ?? 0) + 1;
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [m.effectiveByEmp]);

  const expiring = state.assignments.filter((a) => isAssignmentActive(a, now) && a.isTemporary).sort((a, b) => a.expiresAt!.localeCompare(b.expiresAt!)).slice(0, 5);
  const pending = state.requests.filter((r) => r.status === 'Pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4);
  const alerts = state.findings.filter(isOpenFinding).sort((a, b) => ['Critical', 'High', 'Medium', 'Low'].indexOf(a.severity) - ['Critical', 'High', 'Medium', 'Low'].indexOf(b.severity)).slice(0, 5);
  const events = [...state.audit].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 7);
  const posture = 100 - m.riskScore;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${ORGANISATION_NAME} · Governance overview`}
        title={`Good ${now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening'}, ${me.name.split(' ')[0]}`}
        description="Live view of who can access your databases, what needs a decision, and where risk is concentrated. Every figure is calculated from PRIVEX application data."
        actions={
          <>
            <button className="btn-secondary" onClick={() => setAssistantOpen(true)}><Sparkles className="h-4 w-4 text-brand-500" /> Ask PRIVEX</button>
            <Link to="/access-requests?new=1" className="btn-primary"><FilePlus2 className="h-4 w-4" /> Request access</Link>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-8">
        <StatCard label="Employees" value={m.employees} icon={Users} hint={`${m.activeEmployees} active`} to="/people" tone="slate" />
        <StatCard label="Database assets" value={m.databases} icon={Database} hint="5 engines" to="/databases" tone="violet" />
        <StatCard label="Active permissions" value={m.activeGrants} icon={KeyRound} hint={`${m.effectiveTotal} effective paths`} to="/access-explorer" />
        <StatCard label="Pending requests" value={m.pendingRequests} icon={FileClock} hint={m.pendingExtensions ? `+${m.pendingExtensions} extensions` : 'awaiting approval'} to="/approvals" tone="amber" />
        <StatCard label="Temporary grants" value={m.temporary} icon={Timer} hint="just-in-time" to="/temporary-access" tone="blue" />
        <StatCard label="Expiring ≤ 7 days" value={m.expiring} icon={Hourglass} hint={`${m.expiring24} within 24h`} to="/temporary-access" tone="amber" />
        <StatCard label="High-risk findings" value={m.highRisk} icon={ShieldAlert} hint={`${m.openFindings} open in total`} to="/risk-center" tone="red" />
        <StatCard label="Overprivileged accounts" value={m.overprivileged} icon={UserX} hint="from open findings" to="/risk-center" tone="red" />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Access activity" subtitle="Database sessions (all assets) and governance events per day — last 14 days" actions={<Badge tone="slate"><Activity className="h-3 w-3" /> {activity.reduce((s, d) => s + d.sessions, 0).toLocaleString()} sessions</Badge>}>
          <div className="h-[260px]">
            <ResponsiveContainer>
              <ComposedChart data={activity} margin={{ left: -12, right: 4, top: 6 }}>
                <defs>
                  <linearGradient id="sess" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#3B82F6" stopOpacity={0.35} />
                    <stop offset="1" stopColor="#3B82F6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} interval={1} />
                <YAxis yAxisId="l" tickLine={false} axisLine={false} />
                <YAxis yAxisId="r" orientation="right" tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                <Area yAxisId="l" type="monotone" dataKey="sessions" name="DB sessions" stroke="#3B82F6" strokeWidth={2} fill="url(#sess)" />
                <Bar yAxisId="r" dataKey="events" name="Governance events" fill={theme === 'dark' ? '#94A3B8' : '#101828'} radius={[3, 3, 0, 0]} barSize={10} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Risk posture" subtitle="Open findings by severity">
          <div className="flex items-center gap-4">
            <div className="relative h-[170px] w-[170px] shrink-0">
              {riskDist.length ? (
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={riskDist} dataKey="value" innerRadius={55} outerRadius={78} paddingAngle={3} stroke="none">
                      {riskDist.map((d) => <Cell key={d.name} fill={SEV_COLORS[d.name]} />)}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="grid h-full place-items-center rounded-full border-8 border-success-500/30" />
              )}
              <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                <div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">{posture}</div>
                  <div className="text-[10.5px] uppercase tracking-wider text-slate-400">posture score</div>
                </div>
              </div>
            </div>
            <div className="flex-1 space-y-2">
              {(['Critical', 'High', 'Medium', 'Low'] as const).map((s) => {
                const n = state.findings.filter((f) => isOpenFinding(f) && f.severity === s).length;
                return (
                  <div key={s} className="flex items-center justify-between text-[13px]">
                    <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: SEV_COLORS[s] }} />{s}</span>
                    <span className="font-semibold tabular-nums">{n}</span>
                  </div>
                );
              })}
              <div className="pt-2">
                <Progress value={posture} tone={posture > 70 ? 'green' : posture > 40 ? 'amber' : 'red'} />
                <p className="mt-1.5 text-[11.5px] text-slate-500">Score drops by severity-weighted open findings; remediate to raise it.</p>
              </div>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Permission distribution" subtitle="Effective privileges held across the organisation, by category">
          <div className="h-[220px]">
            <ResponsiveContainer>
              <BarChart data={permDist} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid horizontal={false} />
                <XAxis type="number" tickLine={false} axisLine={false} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} width={70} />
                <Tooltip cursor={{ fill: 'rgba(148,163,184,.1)' }} />
                <Bar dataKey="value" name="Privileges" radius={[0, 4, 4, 0]} barSize={18}>
                  {permDist.map((d) => <Cell key={d.name} fill={CAT_COLORS[d.name]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Security alerts" subtitle="Highest-severity open findings" actions={<Link to="/risk-center" className="link text-[13px]">Risk Center</Link>} pad={false}>
          {alerts.length === 0 ? <EmptyState icon={ShieldAlert} title="No open findings" body="Every detected risk has been remediated or accepted." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {alerts.map((f) => (
                <li key={f.id}>
                  <Link to={`/risk-center?finding=${f.id}`} className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                    <SeverityBadge s={f.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-slate-900 dark:text-white">{f.title}</span>
                      <span className="block text-xs text-slate-500">{f.id} · {RISK_TYPE_LABEL[f.type]}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Quick actions">
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { i: FilePlus2, t: 'Request access', on: () => nav('/access-requests?new=1') },
              { i: Siren, t: 'Break-glass access', on: () => nav('/emergency-access?new=1') },
              { i: Radar, t: 'Run risk scan', on: () => { actions.runScan(); toast('success', 'Detection scan complete', 'Findings were reconciled against current access.'); } },
              { i: ClipboardCheck, t: 'Start review', on: () => nav('/access-reviews?new=1') },
              { i: Sparkles, t: 'Ask assistant', on: () => setAssistantOpen(true) },
              {
                i: Download,
                t: 'Export audit CSV',
                on: () => {
                  downloadCsv('audit-trail.csv', ['Event ID', 'Timestamp', 'Actor', 'Action', 'Employee', 'Resource', 'Previous', 'New', 'Details'], [...state.audit].reverse().map((e) => [e.id, e.timestamp, L.empName(e.actorId), e.action, L.empName(e.employeeId), e.resource, e.previousState, e.newState, e.details]));
                  toast('success', 'Audit trail exported', `${state.audit.length} events saved as CSV.`);
                },
              },
            ].map((q) => (
              <button key={q.t} onClick={q.on} className="group flex flex-col items-start gap-2 rounded-xl border border-slate-200 p-3 text-left text-[13px] font-medium text-slate-700 transition hover:border-brand-300 hover:bg-brand-50/40 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5">
                <q.i className="h-[18px] w-[18px] text-brand-500" />
                {q.t}
              </button>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Pending approvals" subtitle={`${m.pendingRequests} awaiting decision`} actions={<Link to="/approvals" className="link text-[13px]">Open queue</Link>} pad={false}>
          {pending.length === 0 ? <EmptyState title="Approval queue is empty" body="New access requests will appear here." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {pending.map((r) => (
                <li key={r.id}>
                  <Link to={`/approvals?request=${r.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                    <Avatar name={L.empName(r.requesterId)} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-slate-900 dark:text-white">{L.empName(r.requesterId)}</span>
                      <span className="block truncate text-xs text-slate-500">{scopeLabel(r, state.databases)}</span>
                    </span>
                    <PrivilegeList privs={r.privileges} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Expiring access" subtitle="Temporary grants, soonest first" actions={<Link to="/temporary-access" className="link text-[13px]">Manage</Link>} pad={false}>
          {expiring.length === 0 ? <EmptyState icon={Timer} title="No temporary grants" body="Just-in-time grants appear here with live countdowns." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {expiring.map((a) => {
                const h = hoursUntil(a.expiresAt!, now);
                return (
                  <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                    <Avatar name={L.empName(a.principalId)} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-slate-900 dark:text-white">{L.empName(a.principalId)}</span>
                      <span className="block truncate text-xs text-slate-500">{a.privileges.join(', ')} · {scopeLabel(a, state.databases)}</span>
                    </span>
                    <Badge tone={h < 24 ? 'red' : h < 72 ? 'amber' : 'slate'}>{relative(a.expiresAt, now)}</Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Recent security events" actions={<Link to="/audit-trail" className="link text-[13px]">Audit trail</Link>} pad={false}>
          <ol className="relative px-5 py-3">
            {events.map((e, i) => (
              <li key={e.id} className="relative flex gap-3 pb-3 last:pb-0">
                {i < events.length - 1 && <span className="absolute left-[5px] top-4 h-full w-px bg-slate-200 dark:bg-white/10" />}
                <span className={cx('mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-white dark:border-navy-900', e.action.includes('REJECT') || e.action.includes('REVOK') || e.action.includes('RISK_DETECTED') || e.action.includes('EMERGENCY') ? 'bg-critical-500' : e.action.includes('APPROV') || e.action.includes('GRANT') || e.action.includes('REMEDIAT') ? 'bg-success-500' : 'bg-brand-500')} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-slate-900 dark:text-white">{actionLabel(e.action)}</span>
                  <span className="block truncate text-xs text-slate-500">{e.resource} · {L.empName(e.actorId)} · {relative(e.timestamp, now)}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="border-t border-slate-100 px-5 py-2.5 text-right dark:border-white/[0.05]">
            <Link to="/audit-trail" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 dark:text-brand-400">View all {state.audit.length} events <ArrowRight className="h-3.5 w-3.5" /></Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
