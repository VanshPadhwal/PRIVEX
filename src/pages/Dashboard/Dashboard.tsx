import { useMemo, useState } from 'react';
import { AnimatePresence, m as motion } from 'motion/react';
import { AnimatedNumber, Magnetic, Stagger, Tilt, StaggerItem, listItem, useChartMotion, T } from '../../motion';
import { Link, useNavigate } from 'react-router-dom';
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { Users, Database, KeyRound, FileClock, Timer, Hourglass, ShieldAlert, ArrowRight, FilePlus2, Siren, Radar, ClipboardCheck, Sparkles, Download, Activity, ChevronRight, UserX } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useMetrics } from '../../hooks/useMetrics';
import { useLookup } from '../../hooks/useLookup';
import { Avatar, Badge, Card, EmptyState, PageHeader, SimulatedTag, StatCard } from '../../components/common/ui';
import { PrivilegeList, EnvBadge, EngineBadge, SensitivityBadge } from '../../components/common/badges';
import { isAssignmentActive, scopeLabel } from '../../services/permissions';
import { PRIVILEGE_INFO } from '../../services/explainer';
import { isOpenFinding, RISK_TYPE_LABEL } from '../../services/risk';
import { relative, hoursUntil } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import { hasPermission } from '../../services/authz';
import { useOrgIsDemo } from '../../hooks/useOrgIsDemo';
import { cx } from '../../utils/format';
import { actionLabel } from '../AuditTrail/auditMeta';

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'] as const;
const SEV_COLORS = { Critical: '#C65D55', High: '#B88A43', Medium: '#5F7B9C', Low: '#A1A39A' };
const CAT_COLORS: Record<string, string> = { Read: '#5F7B9C', Write: '#B88A43', Execute: '#3E6B55', Structure: '#9C8360', Admin: '#C65D55' };

export function Dashboard() {
  const { state, now, actions, auth } = useStore();
  const can = (p: string) => hasPermission(state.currentUserId, p);
  const demoOrg = useOrgIsDemo();
  const { toast, setAssistantOpen, theme } = useUi();
  const m = useMetrics();
  const L = useLookup();
  const nav = useNavigate();
  const me = L.emp(state.currentUserId)!;
  const dark = theme === 'dark';
  const chart = useChartMotion();
  // Hovering a legend entry highlights that series and dims the other.
  const [focusSeries, setFocusSeries] = useState<string | null>(null);
  const dim = (key: string) => (focusSeries && focusSeries !== key ? 0.25 : 1);

  const activity = useMemo(() => {
    const days: { day: string; label: string; sessions: number; events: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      days.push({ day: key, label: format(d, 'dd MMM'), sessions: state.activity.filter((a) => a.date === key).reduce((s, a) => s + a.sessions, 0), events: state.audit.filter((e) => e.timestamp.slice(0, 10) === key).length });
    }
    return days;
  }, [state.activity, state.audit, now]);

  const open = useMemo(() => state.findings.filter(isOpenFinding), [state.findings]);
  const sevCounts = SEVERITIES.map((s) => ({ s, n: open.filter((f) => f.severity === s).length }));

  const permDist = useMemo(() => {
    const counts: Record<string, number> = { Read: 0, Write: 0, Execute: 0, Structure: 0, Admin: 0 };
    for (const list of m.effectiveByEmp.values()) for (const e of list) for (const p of e.privileges) counts[PRIVILEGE_INFO[p].category] = (counts[PRIVILEGE_INFO[p].category] ?? 0) + 1;
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [m.effectiveByEmp]);

  // Database inventory summary: people with effective access and open findings per asset.
  const inventory = useMemo(() => state.databases.map((db) => {
    let people = 0;
    for (const list of m.effectiveByEmp.values()) if (list.some((e) => e.databaseId === db.id)) people++;
    return { db, people, findings: open.filter((f) => f.databaseId === db.id).length };
  }), [state.databases, m.effectiveByEmp, open]);

  const expiring = state.assignments.filter((a) => isAssignmentActive(a, now) && a.isTemporary).sort((a, b) => a.expiresAt!.localeCompare(b.expiresAt!)).slice(0, 5);
  const pending = state.requests.filter((r) => r.status === 'Pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const alerts = [...open].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)).slice(0, 5);
  const events = [...state.audit].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 6);
  const posture = 100 - m.riskScore;
  // The ink panel is light in light mode, so status text needs the darker semantic shade there.
  // Focus panels are deep forest in every theme, so status text always uses the light shades.
  const inkLight = false;
  const postureState = posture >= 70 ? { t: 'Healthy', c: inkLight ? 'text-success-700' : 'text-success-500' } : posture >= 40 ? { t: 'Needs attention', c: inkLight ? 'text-warning-700' : 'text-warning-500' } : { t: 'At risk', c: inkLight ? 'text-critical-600' : 'text-[#E8A39B]' };
  const totalOpen = open.length || 1;

  return (
    <Stagger className="space-y-5" step={0.06}>
      <PageHeader
        eyebrow={`${auth.me?.organization.name ?? 'Your organisation'} · Governance overview`}
        title={`Good ${now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening'}, ${me.name.split(' ')[0]}`}
        description="Who can access your databases, what needs a decision, and where risk is concentrated — calculated live from PRIVEX application data."
        actions={
          <>
            <button className="btn-secondary" onClick={() => setAssistantOpen(true)}><Sparkles className="h-4 w-4 text-brand-600 dark:text-brand-400" /> Ask PRIVEX</button>
            <Magnetic><Link to="/access-requests?new=1" className="btn-primary"><FilePlus2 className="h-4 w-4" /> Request access</Link></Magnetic>
          </>
        }
      />

      <StaggerItem className="grid gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Security overview: the one dark focus panel on the page. */}
        <Tilt className="h-full">
        <section className="ink flex h-full flex-col p-6" aria-labelledby="sec-overview">
          <div className="flex items-center justify-between gap-3">
            <h2 id="sec-overview" className="flex items-center gap-2 whitespace-nowrap text-[14px] font-semibold"><ShieldAlert className="h-4 w-4 text-brand-400" /> Security overview</h2>
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11.5px] text-ink-muted"><span className="h-1.5 w-1.5 rounded-full bg-success-500" /> Live<span className="hidden sm:inline"> from {state.findings.length} detections</span></span>
          </div>
          <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-3">
            <div>
              <p className="text-[11.5px] text-ink-muted">Posture score</p>
              <p className="mt-1 flex items-baseline gap-1.5"><AnimatedNumber value={posture} className="text-[40px] font-semibold leading-none tracking-[-0.03em]" /><span className="text-sm text-ink-muted">/ 100</span></p>
            </div>
            <div className="pb-1">
              <motion.p key={postureState.t} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={T.base} className={cx('text-[13px] font-medium', postureState.c)}>{postureState.t}</motion.p>
              <p className="text-[12px] text-ink-muted">{m.openFindings} open findings, severity-weighted</p>
            </div>
          </div>
          <div className="mt-4">
            <div className="flex h-2 overflow-hidden rounded-full bg-ink-elev" role="img" aria-label={sevCounts.map((x) => `${x.s} ${x.n}`).join(', ')}>
              {sevCounts.filter((x) => x.n).map((x, i) => <motion.span key={x.s} className="h-full origin-left first:rounded-l-full last:rounded-r-full" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.5, delay: 0.15 + i * 0.08, ease: T.base.ease }} style={{ width: `${(x.n / totalOpen) * 100}%`, background: SEV_COLORS[x.s] }} />)}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-muted">
              {sevCounts.map((x) => <span key={x.s} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: SEV_COLORS[x.s] }} />{x.s} <span className="font-medium tabular-nums text-ink-text">{x.n}</span></span>)}
            </div>
          </div>
          <div className="mt-5 grid grid-cols-3 gap-2.5">
            {[
              { k: 'High-risk', v: m.highRisk, to: '/risk-center', i: ShieldAlert },
              { k: 'Over-privileged', v: m.overprivileged, to: '/risk-center', i: UserX },
              { k: 'Break-glass', v: m.activeEmergencies + m.emergencyReviews, to: '/emergency-access', i: Siren },
            ].map((t) => (
              <Link key={t.k} to={t.to} className="ink-tile group min-w-0 px-2.5 py-2.5 transition-[border-color,transform] duration-150 hover:-translate-y-px hover:border-brand-500/40 sm:px-3">
                <p className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-muted"><t.i className="hidden h-3.5 w-3.5 shrink-0 sm:block" /><span className="leading-tight">{t.k}</span></p>
                <p className="mt-1 text-xl font-semibold"><AnimatedNumber value={t.v} /></p>
              </Link>
            ))}
          </div>
          <div className="mt-5 flex-1">
            <p className="mb-2 text-[12px] font-semibold text-ink-muted">Top open findings</p>
            {alerts.length === 0 ? <p className="py-3 text-[13px] text-ink-muted">No open findings — every detected risk is remediated or accepted.</p> : (
              <ul className="-mx-2">
                <AnimatePresence initial={false}>
                {alerts.map((f) => (
                  <motion.li key={f.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit">
                    <Link to={`/risk-center?finding=${f.id}`} className="group flex items-center gap-3 rounded-md px-2 py-2 transition-colors duration-150 hover:bg-ink-elev">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: SEV_COLORS[f.severity] }} title={f.severity} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{f.title}</span>
                        <span className="block truncate text-[11.5px] text-ink-muted">{f.severity} · {RISK_TYPE_LABEL[f.type]}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5" />
                    </Link>
                  </motion.li>
                ))}
                </AnimatePresence>
              </ul>
            )}
          </div>
          <Link to="/risk-center" className={cx('mt-3 inline-flex items-center gap-1 self-start text-[13px] font-medium transition-colors', inkLight ? 'text-brand-600 hover:text-brand-700' : 'text-brand-400 hover:text-brand-300')}>Open Risk Monitoring <ArrowRight className="h-3.5 w-3.5" /></Link>
        </section>
        </Tilt>

        <div className="flex flex-col gap-5">
          <Stagger className="grid grid-cols-2 gap-4 sm:grid-cols-3" step={0.045} delay={0.05}>
            <StaggerItem className="h-full"><StatCard label="Employees" value={m.employees} icon={Users} hint={`${m.activeEmployees} active`} to="/people" tone="slate" /></StaggerItem>
            <StaggerItem className="h-full"><StatCard label="Database assets" value={m.databases} icon={Database} hint={(() => { const n = new Set(state.databases.map((d) => d.engine)).size; return n ? `${n} ${n === 1 ? 'engine' : 'engines'}` : 'None registered yet'; })()} to="/databases" tone="slate" /></StaggerItem>
            <StaggerItem className="h-full"><StatCard label="Active permissions" value={m.activeGrants} icon={KeyRound} hint={`${m.effectiveTotal} effective paths`} to="/access-explorer" /></StaggerItem>
            <StaggerItem className="h-full"><StatCard label="Pending approvals" value={m.pendingRequests} icon={FileClock} hint={m.pendingExtensions ? `+${m.pendingExtensions} extensions` : 'Awaiting approval'} to="/approvals" tone="amber" /></StaggerItem>
            <StaggerItem className="h-full"><StatCard label="Temporary grants" value={m.temporary} icon={Timer} hint="Just-in-time" to="/temporary-access" /></StaggerItem>
            <StaggerItem className="h-full"><StatCard label="Expiring ≤ 7 days" value={m.expiring} icon={Hourglass} hint={`${m.expiring24} within 24h`} to="/temporary-access" tone="amber" /></StaggerItem>
          </Stagger>
          <Card className="flex-1" title="Access activity" subtitle={<>Database sessions and governance events per day, last 14 days{demoOrg && <> · <SimulatedTag label="Synthetic session data" /></>}</>} actions={<Badge tone="slate"><Activity className="h-3 w-3" /> {activity.reduce((s, d) => s + d.sessions, 0).toLocaleString()} sessions</Badge>}>
            {activity.every((d) => d.sessions === 0 && d.events === 0) ? (
              <EmptyState icon={Activity} title="No activity in the last 14 days" body="Database sessions appear once usage statistics are collected; governance events appear as people request, approve and review access." />
            ) : (
            <div className="h-[250px]">
              <ResponsiveContainer>
                <ComposedChart data={activity} margin={{ left: -12, right: 4, top: 6 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} interval={1} />
                  <YAxis yAxisId="l" tickLine={false} axisLine={false} />
                  <YAxis yAxisId="r" orientation="right" tickLine={false} axisLine={false} allowDecimals={false} />
                  <Tooltip cursor={{ stroke: dark ? 'rgba(255,255,255,.15)' : '#E6E6DF' }} animationDuration={150} />
                  <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, cursor: 'default' }} onMouseEnter={(o: { dataKey?: unknown }) => setFocusSeries(String(o.dataKey ?? ''))} onMouseLeave={() => setFocusSeries(null)} />
                  <Area yAxisId="l" type="monotone" dataKey="sessions" name="DB sessions" stroke={dark ? '#8DAF9B' : '#244B3B'} strokeWidth={1.75} fill={dark ? '#8DAF9B' : '#3E6B55'} fillOpacity={0.08 * dim('sessions')} strokeOpacity={dim('sessions')} {...chart} />
                  <Bar yAxisId="r" dataKey="events" name="Governance events" fill={dark ? '#383934' : '#D9CBB5'} radius={[2, 2, 0, 0]} barSize={8} fillOpacity={dim('events')} {...chart} animationBegin={150} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            )}
          </Card>
        </div>
      </StaggerItem>

      <StaggerItem className="grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
        <Card title="Pending approvals" subtitle={`${m.pendingRequests} awaiting decision`} actions={<Link to="/approvals" className="link text-[13px]">Open queue</Link>} pad={false}>
          {pending.length === 0 ? <EmptyState title="Approval queue is empty" body="New access requests will appear here." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              <AnimatePresence initial={false}>
              {pending.map((r) => (
                <motion.li key={r.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit">
                  <Link to={`/approvals?request=${r.id}`} className="flex items-center gap-3 px-5 py-3 transition-colors duration-150 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                    <Avatar name={L.empName(r.requesterId)} size={28} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-slate-900 dark:text-white">{L.empName(r.requesterId)}</span>
                      <span className="block truncate text-xs text-slate-500">{scopeLabel(r, state.databases)} · {relative(r.createdAt, now)}</span>
                    </span>
                    <PrivilegeList privs={r.privileges} className="hidden justify-end sm:inline-flex" />
                  </Link>
                </motion.li>
              ))}
              </AnimatePresence>
            </ul>
          )}
        </Card>

        <Card title="Expiring access" subtitle="Temporary grants, soonest first" actions={<Link to="/temporary-access" className="link text-[13px]">Manage</Link>} pad={false}>
          {expiring.length === 0 ? <EmptyState icon={Timer} title="No temporary grants" body="Just-in-time grants appear here with live countdowns." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              <AnimatePresence initial={false}>
              {expiring.map((a) => {
                const h = hoursUntil(a.expiresAt!, now);
                return (
                  <motion.li key={a.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit" className="flex items-center gap-3 px-5 py-3">
                    <Avatar name={L.empName(a.principalId)} size={28} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-slate-900 dark:text-white">{L.empName(a.principalId)}</span>
                      <span className="block truncate text-xs text-slate-500">{a.privileges.join(', ')} · {scopeLabel(a, state.databases)}</span>
                    </span>
                    <Badge tone={h < 24 ? 'red' : h < 72 ? 'amber' : 'slate'}>{relative(a.expiresAt, now)}</Badge>
                  </motion.li>
                );
              })}
              </AnimatePresence>
            </ul>
          )}
        </Card>

        <Card title="Permission distribution" subtitle="Effective privileges held across the organisation, by category">
          <div className="h-[230px]">
            <ResponsiveContainer>
              <BarChart data={permDist} layout="vertical" margin={{ left: 4, right: 16 }}>
                <CartesianGrid horizontal={false} />
                <XAxis type="number" tickLine={false} axisLine={false} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} width={70} />
                <Tooltip cursor={{ fill: dark ? 'rgba(255,255,255,.04)' : 'rgba(152,162,179,.1)' }} animationDuration={150} />
                <Bar dataKey="value" name="Privileges" radius={[0, 3, 3, 0]} barSize={14} {...chart}>
                  {permDist.map((d) => <Cell key={d.name} fill={CAT_COLORS[d.name]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </StaggerItem>

      <StaggerItem className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Database inventory" subtitle="Registered assets, who can reach them and open findings" actions={<Link to="/databases" className="link text-[13px]">View inventory</Link>} pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-0">
              <thead>
                <tr><th className="th">Database</th><th className="th">Engine</th><th className="th">Environment</th><th className="th">Sensitivity</th><th className="th text-right">People</th><th className="th text-right">Findings</th></tr>
              </thead>
              <tbody>
                {inventory.map(({ db, people, findings }) => (
                  <tr key={db.id} className="tr-hover cursor-pointer" onClick={() => nav(`/databases?db=${db.id}`)}>
                    <td className="td py-2.5"><Link to={`/databases?db=${db.id}`} className="font-medium text-slate-900 hover:text-brand-700 dark:text-white dark:hover:text-brand-300" onClick={(e) => e.stopPropagation()}>{db.name}</Link><span className="block text-[11.5px] text-slate-500">{L.empName(db.ownerId)}</span></td>
                    <td className="td py-2.5"><EngineBadge engine={db.engine} /></td>
                    <td className="td py-2.5"><EnvBadge env={db.environment} /></td>
                    <td className="td py-2.5"><SensitivityBadge s={db.sensitivity} /></td>
                    <td className="td py-2.5 text-right tabular-nums">{people}</td>
                    <td className="td py-2.5 text-right tabular-nums">{findings ? <span className="font-medium text-critical-600 dark:text-[#E8A39B]">{findings}</span> : <span className="text-slate-400">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Recent activity" subtitle="Latest governance events" actions={<Link to="/audit-trail" className="link text-[13px]">Audit trail</Link>} pad={false}>
          <Stagger as="ol" className="px-5 py-4" step={0.05} delay={0.25}>
            {events.map((e, i) => (
              <StaggerItem as="li" key={e.id} className="relative flex gap-3 pb-3.5 last:pb-0">
                {i < events.length - 1 && <span className="absolute left-[4px] top-4 h-full w-px bg-slate-200 dark:bg-white/10" />}
                <span className={cx('relative mt-[5px] h-[9px] w-[9px] shrink-0 rounded-full ring-[3px] ring-white dark:ring-navy-900', e.action.includes('REJECT') || e.action.includes('REVOK') || e.action.includes('RISK_DETECTED') || e.action.includes('EMERGENCY') ? 'bg-critical-500' : e.action.includes('APPROV') || e.action.includes('GRANT') || e.action.includes('REMEDIAT') ? 'bg-success-500' : 'bg-slate-400')} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-slate-900 dark:text-white">{actionLabel(e.action)}</span>
                  <span className="block truncate text-xs text-slate-500">{e.resource} · {L.empName(e.actorId)} · {relative(e.timestamp, now)}</span>
                </span>
              </StaggerItem>
            ))}
          </Stagger>
          <div className="border-t border-slate-100 px-5 py-2.5 dark:border-white/[0.05]">
            <Link to="/audit-trail" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 transition-colors hover:text-brand-700 dark:text-brand-300">View all {state.audit.length} events <ArrowRight className="h-3.5 w-3.5" /></Link>
          </div>
        </Card>
      </StaggerItem>

      <StaggerItem>
        <Card title="Quick actions" subtitle="Common governance tasks" pad={false}>
          <ul className="grid gap-1 p-2 sm:grid-cols-2 xl:grid-cols-3">
            {[
              { i: FilePlus2, t: 'Request access', d: 'Ask for database permissions', on: () => nav('/access-requests?new=1') },
              { i: Siren, t: 'Break-glass access', d: 'Time-boxed emergency access', on: () => nav('/emergency-access?new=1') },
              { show: can('risk.manage'), i: Radar, t: 'Run risk scan', d: 'Reconcile findings with current access', on: async () => { const r = await actions.runScan(); if (r) toast('success', 'Detection scan complete', `${r.created} new, ${r.autoResolved} resolved · ${r.open} open findings.`); } },
              { show: can('reviews.manage'), i: ClipboardCheck, t: 'Start review', d: 'Launch an access certification', on: () => nav('/access-reviews?new=1') },
              { i: Sparkles, t: 'Ask assistant', d: 'Question your governance data', on: () => setAssistantOpen(true) },
              {
                i: Download,
                t: 'Export audit CSV',
                d: can('audit.read') ? `${state.audit.length} events` : `${state.audit.length} events visible to you`,
                on: () => {
                  downloadCsv('audit-trail.csv', ['Event ID', 'Timestamp', 'Actor', 'Action', 'Employee', 'Resource', 'Previous', 'New', 'Details'], [...state.audit].reverse().map((e) => [e.id, e.timestamp, L.empName(e.actorId), e.action, L.empName(e.employeeId), e.resource, e.previousState, e.newState, e.details]));
                  toast('success', 'Audit trail exported', `${state.audit.length} events saved as CSV.`);
                },
              },
            ].filter((q) => (q as { show?: boolean }).show !== false).map((q) => (
              <li key={q.t}>
                <button onClick={q.on} className="group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-slate-50 dark:hover:bg-white/[0.04]">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-slate-200 bg-white text-slate-500 transition-colors duration-150 group-hover:border-brand-200 group-hover:text-brand-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400 dark:group-hover:text-brand-300"><q.i className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-slate-900 dark:text-white">{q.t}</span>
                    <span className="block truncate text-[12px] text-slate-500">{q.d}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-slate-500 dark:text-slate-600" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </StaggerItem>
    </Stagger>
  );
}
