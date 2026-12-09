import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useOrgIsDemo } from '../../hooks/useOrgIsDemo';
import { BookOpen, PlayCircle, GitBranch, HelpCircle, ChevronDown, Keyboard, FlaskConical } from 'lucide-react';
import { Card, Callout, PageHeader, SimulatedTag } from '../../components/common/ui';
import { cx } from '../../utils/format';

const SCENARIOS = [
  { t: 'Visual permission inheritance', s: 'Open Active Grants → Rahul Sharma. Follow Rahul → Engineering Team → Developer → core_banking_app_rw → core_banking_readonly to see every effective permission and its origin. Click a permission node for the plain-English explanation.', to: '/access-explorer?person=E003' },
  { t: 'Request → approve → audit', s: 'Request SELECT on core-banking-prod › public.accounts for 24 hours (signed in as Rahul), then sign in as the data owner Vikram Desai and approve it in Approvals. The grant appears in Temporary Access and the audit trail.', to: '/access-requests?new=1' },
  { t: 'Just-in-time expiry', s: 'In Temporary Access, trace Rohan Gupta’s grant A27 (expires < 24h). Use the time simulation (+1d) and watch it move through Expiry warning → Expiration → Audit event.', to: '/temporary-access' },
  { t: 'Leaver with orphaned access', s: 'Risk Monitoring shows Suresh Iyengar (terminated) still has access. Remediate with “Run Leaver de-provisioning” — the finding resolves and the risk score improves.', to: '/risk-center' },
  { t: 'Mover comparison', s: 'People & Teams → Joiner · Mover · Leaver → Mover. Transfer Neha Joshi from Finance to Data & Analytics — PRIVEX proposes removing Finance Operations (payments and ledger access), adds the Data Team baseline, and shows the before/after comparison table by table.', to: '/people?tab=jml&mode=mover&emp=E012' },
  { t: 'Segregation of duties', s: 'Amit Patel can both create and approve vendor payments. Open his finding and remove him from Payment Approvers.', to: '/risk-center' },
  { t: 'Least-privilege recommendations', s: 'Active Grants → Least-privilege recommendations. Apply “Narrow Data Team’s database-wide access on core-banking-prod” and see the exposure finding auto-resolve.', to: '/access-explorer?tab=recommendations' },
  { t: 'Apply a grant to a real database', s: 'Database Connections → add a read-only PostgreSQL connection, Test and Discover, plan the change for an active grant (SQL preview only), have the data owner approve it, then execute with explicit confirmation and verify by reading the privileges back.', to: '/connectors' },
  { t: 'Break-glass', s: 'Emergency Access → Activate break-glass with an INC- reference. Then complete the mandatory post-incident review for EMG-001.', to: '/emergency-access' },
  { t: 'Assistant', s: 'Press Ctrl J and ask “Who can access salary_records?” or “What happens if I remove the Developer role?”.', to: '/' },
];

const FAQ = [
  { q: 'Is PRIVEX connected to real databases?', a: 'Only through Database Connections, and only for PostgreSQL. Approving a request records a grant in PRIVEX; the target database changes only when a connector operation for that grant is approved by someone other than its planner, executed with explicit confirmation and verified. MySQL, SQL Server, Oracle and MongoDB connectors are designed but not implemented. The demo organisation, its people and its usage statistics are fictional.' },
  { q: 'How is effective access calculated?', a: 'PRIVEX resolves (1) direct grants to the person, (2) roles assigned directly, and (3) group memberships, including roles granted to groups, recursively following nested roles (cycle-safe). Each resulting permission keeps the full path that produced it.' },
  { q: 'What is the difference between direct and inherited access?', a: 'Direct access is granted to the person themselves. Inherited access arrives through a group or role. Inherited access is removed by removing the membership; PRIVEX previews the side-effects first.' },
  { q: 'How are risks detected?', a: 'Twelve deterministic rules run on the server after every change and on a schedule. Findings keep their ID and status across re-scans; when the underlying condition disappears they are automatically marked as remediated.' },
  { q: 'Is the PRIVEX Assistant an AI model?', a: 'No. It uses deterministic local logic: keyword intent detection plus the same permission engine used everywhere else. No API key or network call is involved.' },
  { q: 'Where is my data stored?', a: 'In the PRIVEX server’s PostgreSQL database. Your browser keeps only display preferences (theme and sidebar); your session is an HttpOnly cookie. Every change is written to the hash-chained audit trail.' },
  { q: 'Who decides what I may do?', a: 'The server, from your signed-in session. Buttons you cannot use are disabled with an explanation, but even a modified browser cannot bypass the checks: the API refuses the request.' },
];

/** Generic first steps for a real (non-demo) organisation, following the navigation sections. */
const GETTING_STARTED = [
  { t: 'Approve where PRIVEX may connect', s: 'Administration › Connector Destinations: request the database host and port; another owner approves it.', to: '/settings/destinations' },
  { t: 'Connect a database', s: 'Infrastructure › Database Connections: add a read-only PostgreSQL connection, test it and discover its permissions.', to: '/connectors' },
  { t: 'Request and approve access', s: 'Access Management › Access Requests to ask; Approvals to decide. Approved grants appear under Active Grants.', to: '/access-requests' },
  { t: 'Review access regularly', s: 'Access Management › Access Reviews: certify or revoke what people hold.', to: '/access-reviews' },
  { t: 'Watch risk and the audit trail', s: 'Security › Risk Monitoring for findings; Audit & Reports › Audit Logs for the tamper-evident record.', to: '/risk-center' },
];

export function Help() {
  const [open, setOpen] = useState<number | null>(0);
  const demo = useOrgIsDemo();
  const steps = demo ? SCENARIOS : GETTING_STARTED;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Help & documentation" title="Using PRIVEX" description={demo ? 'Concepts, guided demonstration scenarios and answers to common questions.' : 'Concepts, first steps and answers to common questions. Press Ctrl K anywhere to find a page or action.'} />
      {demo && <Callout tone="blue" icon={FlaskConical} title="Demo data">In demo mode PRIVEX runs against a fictional organisation (Veridian Finserv) with synthetic usage statistics, and the demo clock can be advanced. Grants, revocations and remediations change PRIVEX's records and audit trail. A real database changes only through an executed connector operation. <SimulatedTag label="Demo data" /></Callout>}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" title={<span className="flex items-center gap-2"><PlayCircle className="h-4 w-4 text-slate-400" /> {demo ? 'Demonstration scenarios' : 'Getting started'}</span>}>
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={s.t} className="flex flex-wrap gap-3 rounded-lg border border-slate-200 p-3.5 transition-colors duration-150 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md border border-slate-200 bg-slate-50 text-[12px] font-medium tabular-nums text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">{i + 1}</span>
                <div className="min-w-[12rem] flex-1"><p className="text-[13.5px] font-semibold">{s.t}</p><p className="mt-0.5 text-[13px] text-slate-600 dark:text-slate-300">{s.s}</p></div>
                <Link to={s.to} className="btn-secondary btn-sm shrink-0 self-start">Open</Link>
              </li>
            ))}
          </ol>
        </Card>
        <div className="space-y-6">
          <Card title={<span className="flex items-center gap-2"><GitBranch className="h-4 w-4 text-slate-400" /> Core concepts</span>}>
            <dl className="space-y-3 text-[13px]">
              {[['Grant', 'A set of privileges on a scope (database, schema or table) given to a person, group or role.'], ['Role', 'A named bundle of grants. Roles can inherit other roles (nesting).'], ['Group', 'A team of people. Groups receive roles and occasionally direct grants.'], ['Effective access', 'Everything a person can actually do once all paths are resolved.'], ['JIT access', 'Temporary grants that expire automatically.'], ['Break-glass', 'Emergency access without approval, always reviewed afterwards.']].map(([k, v]) => <div key={k}><dt className="font-semibold">{k}</dt><dd className="text-slate-600 dark:text-slate-300">{v}</dd></div>)}
            </dl>
          </Card>
          <Card title={<span className="flex items-center gap-2"><Keyboard className="h-4 w-4 text-slate-400" /> Shortcuts</span>}>
            <ul className="space-y-2 text-[13px]"><li className="flex justify-between"><span>Search pages, actions and data</span><span className="kbd">Ctrl K</span></li><li className="flex justify-between"><span>PRIVEX Assistant</span><span className="kbd">Ctrl J</span></li><li className="flex justify-between"><span>Close dialog</span><span className="kbd">Esc</span></li></ul>
          </Card>
        </div>
      </div>
      <Card title={<span className="flex items-center gap-2"><HelpCircle className="h-4 w-4 text-slate-400" /> Frequently asked questions</span>} pad={false}>
        <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
          {FAQ.map((f, i) => (
            <li key={f.q}>
              <button className="flex w-full items-center justify-between px-5 py-3.5 text-left text-[13.5px] font-medium" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>{f.q}<ChevronDown className={cx('h-4 w-4 transition', open === i && 'rotate-180')} /></button>
              {open === i && <p className="px-5 pb-4 text-[13px] text-slate-600 dark:text-slate-300">{f.a}</p>}
            </li>
          ))}
        </ul>
      </Card>
      <p className="flex items-center gap-2 text-[12.5px] text-slate-500"><BookOpen className="h-4 w-4" /> Full documentation: README.md, REQUIREMENTS.md, SYSTEM_DESIGN.md, DESIGN_DECISIONS.md and DEMO_GUIDE.md in the project root.</p>
    </div>
  );
}
