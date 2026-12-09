import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Moon, Sun, Database, Clock, UserCog, Info, ShieldCheck, HardDrive, PanelLeft, Palette, Check, KeyRound, LogOut, Link2, Lock, ChevronRight } from 'lucide-react';
import { api, auth as authApi, ApiError, type AuditVerification } from '../../api/client';
import { useStore } from '../../context/AppStore';
import { useUi, type ThemeMode } from '../../context/UiContext';
import { cx } from '../../utils/format';
import { Avatar, Badge, Callout, Card, EmptyState, Field, KeyValue, PageHeader, Segmented } from '../../components/common/ui';
import { ConfirmDialog } from '../../components/dialogs/Modal';
import { hasPermission, isGovernanceAdmin } from '../../services/authz';
import { AccountsAdmin } from './AccountsAdmin';
import { OrganizationSettings } from './Organization';
import { SecuritySettings } from './Security';
import { ConnectorDestinations } from './Destinations';
import { roleLabel } from '../../services/roles';
import { DETECTION_THRESHOLDS, SOD_RULES } from '../../services/risk';
import { fmtDateTime } from '../../utils/time';
import { LogoMark } from '../../components/layout/Logo';
import { isVisible, mainNav } from '../../components/layout/nav';
import { useNavAccess } from '../../hooks/usePermissions';
import { useOrgIsDemo } from '../../hooks/useOrgIsDemo';

const MODES: { id: ThemeMode; label: string; hint: string; icon: typeof Sun }[] = [
  { id: 'hybrid', label: 'Hybrid', hint: 'Dark navigation, light workspace (default)', icon: PanelLeft },
  { id: 'light', label: 'Light', hint: 'Light interface throughout', icon: Sun },
  { id: 'dark', label: 'Dark', hint: 'Dark interface throughout', icon: Moon },
];

/** Miniature, static rendering of each theme mode for the picker. */
function ThemePreview({ mode }: { mode: ThemeMode }) {
  const nav = mode === 'light' ? '#FFFFFF' : mode === 'dark' ? '#0D141A' : '#101820';
  const navLine = mode === 'light' ? '#E5E9EE' : '#293642';
  const bg = mode === 'dark' ? '#0B1116' : '#F5F7F9';
  const card = mode === 'dark' ? '#111A22' : '#FFFFFF';
  const line = mode === 'dark' ? '#202D3A' : '#E5E9EE';
  return (
    <svg viewBox="0 0 160 84" className="block w-full rounded-md" aria-hidden>
      <rect width="160" height="84" rx="5" fill={bg} />
      <rect width="40" height="84" fill={nav} stroke={navLine} />
      <rect x="7" y="9" width="10" height="10" rx="2.5" fill="#0F766E" />
      {[28, 38, 48, 58].map((y, i) => <rect key={y} x="7" y={y} width={i === 0 ? 26 : 20} height="4" rx="2" fill={i === 0 ? '#34A091' : navLine} />)}
      <rect x="50" y="10" width="44" height="5" rx="2.5" fill={line} />
      <rect x="50" y="22" width="48" height="26" rx="3" fill={card} stroke={line} />
      <rect x="104" y="22" width="48" height="26" rx="3" fill={card} stroke={line} />
      <rect x="50" y="54" width="102" height="22" rx="3" fill={card} stroke={line} />
      <rect x="128" y="9" width="24" height="8" rx="2" fill="#0F766E" />
    </svg>
  );
}

export function SettingsPage() {
  const { state, now, actions, auth, syncedAt } = useStore();
  const { mode, setMode, toast, sidebarCollapsed, setSidebarCollapsed } = useUi();
  const nav = useNavigate();
  const admin = isGovernanceAdmin(state.currentUserId);
  const canAudit = hasPermission(state.currentUserId, 'audit.read');
  const access = useNavAccess();
  const demoOrg = useOrgIsDemo();
  const adminPages = mainNav.filter((n) => n.section === 'Administration' && n.path.startsWith('/settings/') && isVisible(n, access)).concat(mainNav.filter((n) => n.path === '/settings/policies'));
  const [pw, setPw] = useState({ current: '', next: '', repeat: '' });
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  const [signOutAll, setSignOutAll] = useState(false);
  const [verify, setVerify] = useState<AuditVerification | null>(null);
  const [verifying, setVerifying] = useState(false);

  const changePassword = async () => {
    if (pw.next !== pw.repeat) return setPwErr('The new passwords do not match.');
    setPwErr(null);
    setPwBusy(true);
    try {
      await authApi.changePassword(pw.current, pw.next);
      setPw({ current: '', next: '', repeat: '' });
      toast('success', 'Password changed', 'Your other sessions were signed out.');
    } catch (e) {
      setPwErr(e instanceof ApiError ? e.message : 'Password change failed.');
    } finally {
      setPwBusy(false);
    }
  };
  const runVerify = async () => {
    setVerifying(true);
    try {
      setVerify(await api.get<AuditVerification>('/audit/verify'));
    } catch (e) {
      toast('error', 'Verification failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Your account" title="Settings" description="Appearance, password, two-factor authentication and sessions. Organisation-wide settings have their own pages under Administration." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="xl:col-span-2" title={<span className="flex items-center gap-2"><Palette className="h-4 w-4" /> Appearance</span>} subtitle="Saved in this browser. Hybrid keeps navigation dark and the workspace light.">
          <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
            {MODES.map((o) => (
              <button key={o.id} role="radio" aria-checked={mode === o.id} onClick={() => setMode(o.id)} className={cx('group rounded-lg border p-2.5 text-left transition duration-150', mode === o.id ? 'border-brand-600 ring-[3px] ring-brand-600/10 dark:border-brand-400 dark:ring-brand-400/15' : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20')}>
                <ThemePreview mode={o.id} />
                <span className="mt-2.5 flex items-center gap-2 px-0.5">
                  <o.icon className="h-4 w-4 text-slate-400" />
                  <span className="flex-1 text-[13px] font-medium text-slate-900 dark:text-white">{o.label}</span>
                  {mode === o.id && <Check className="h-4 w-4 text-brand-600 dark:text-brand-400" />}
                </span>
                <span className="block px-0.5 pt-0.5 text-[12px] text-slate-500">{o.hint}</span>
              </button>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-white/[0.06]">
            <span><span className="block text-[13px] font-medium text-slate-900 dark:text-white">Sidebar</span><span className="block text-[12px] text-slate-500">Collapse the desktop navigation to icons.</span></span>
            <Segmented value={sidebarCollapsed ? 'collapsed' : 'expanded'} onChange={(v) => setSidebarCollapsed(v === 'collapsed')} options={[{ id: 'expanded', label: 'Expanded' }, { id: 'collapsed', label: 'Collapsed' }]} />
          </div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><UserCog className="h-4 w-4" /> Account</span>} subtitle="Your role is assigned by your organisation's owners or administrators on the server.">
          <KeyValue items={[{ k: 'Signed in as', v: auth.me?.name ?? '—' }, { k: 'Email', v: auth.me?.email ?? '—' }, { k: 'Organisation', v: auth.me?.organization.name ?? '—' }, { k: 'Role', v: auth.me ? roleLabel(auth.me.app_role) + (auth.me.custom_role ? ` + ${auth.me.custom_role}` : '') : '—' }, { k: 'Owns databases', v: auth.me?.owned_database_ids.length ? auth.me.owned_database_ids.join(', ') : 'None' }, { k: 'Session ends by', v: auth.me ? fmtDateTime(auth.me.session_expires_at) : '—' }]} />
          <form className="mt-5 space-y-3 border-t border-slate-100 pt-4 dark:border-white/[0.06]" onSubmit={(e) => { e.preventDefault(); void changePassword(); }}>
            <p className="flex items-center gap-2 text-[13px] font-medium text-slate-900 dark:text-white"><KeyRound className="h-4 w-4 text-slate-400" /> Change password</p>
            {pwErr && <Callout tone="red">{pwErr}</Callout>}
            <input type="text" autoComplete="username" value={auth.me?.email ?? ''} readOnly hidden />
            <Field label="Current password"><input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} maxLength={256} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="New password" hint="At least 12 characters."><input className="input" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} maxLength={256} /></Field>
              <Field label="Repeat new password"><input className="input" type="password" autoComplete="new-password" value={pw.repeat} onChange={(e) => setPw({ ...pw, repeat: e.target.value })} maxLength={256} /></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary" disabled={pwBusy || !pw.current || pw.next.length < 12 || !pw.repeat}>{pwBusy ? 'Saving…' : 'Change password'}</button>
              <button type="button" className="btn-secondary" onClick={() => setSignOutAll(true)}><LogOut className="h-4 w-4" /> Sign out everywhere</button>
            </div>
          </form>
        </Card>
        {state.demoMode && <Card title={<span className="flex items-center gap-2"><Clock className="h-4 w-4" /> Demonstration clock</span>} subtitle="Server-side time offset, available only in demo mode, used to show expiry.">
          <KeyValue items={[{ k: 'PRIVEX time', v: fmtDateTime(now.toISOString()) }, { k: 'Offset', v: state.timeOffsetMs ? `+${Math.round(state.timeOffsetMs / 3_600_000)} hours` : 'None' }]} />
          <button className="btn-secondary mt-4" disabled={!state.timeOffsetMs || !admin} onClick={async () => { if (await actions.setTimeOffset(0)) toast('info', 'Clock reset'); }}>Reset to real time</button>
          <p className="mt-2 text-[12.5px] text-slate-500">Advance time from Active Grants › Temporary access to demonstrate expiry.</p>
        </Card>}
        <Card title={<span className="flex items-center gap-2"><HardDrive className="h-4 w-4" /> Server data</span>} subtitle="Governance data is stored in the PRIVEX database. This browser keeps only display preferences.">
          <KeyValue items={[{ k: 'Last synchronised', v: syncedAt ? fmtDateTime(syncedAt.toISOString()) : '—' }, { k: 'Audit events visible to you', v: state.audit.length }, { k: 'Grants visible to you', v: state.assignments.length }]} />
          {canAudit && (
            <div className="mt-4 space-y-3">
              <button className="btn-secondary" onClick={runVerify} disabled={verifying}><Link2 className="h-4 w-4" /> {verifying ? 'Verifying…' : 'Verify audit hash chain'}</button>
              {verify && (
                <Callout tone={verify.ok ? 'green' : 'red'} title={verify.ok ? `Chain intact · ${verify.events} events` : `Chain broken at event #${verify.firstBadSeq}`}>
                  {!verify.ok && <span className="block">{verify.reason}</span>}
                  {verify.headHash && <span className="block break-all font-mono text-[11px]">Head {verify.headHash}</span>}
                  <span className="mt-1 block text-[12px] text-slate-500">{verify.limits}</span>
                </Callout>
              )}
            </div>
          )}
        </Card>
        <SecuritySettings />
        <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Organisation settings</span>} subtitle={`Settings that apply to everyone in ${auth.me?.organization.name ?? 'your organisation'}.`} pad={false}>
          <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {adminPages.map((n) => (
              <li key={n.path}>
                <Link to={n.path} className="group flex items-center gap-3 px-5 py-3 transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 dark:hover:bg-white/[0.03] dark:focus-visible:bg-white/[0.03]">
                  <n.icon className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="min-w-0 flex-1"><span className="block text-[13px] font-medium text-slate-900 dark:text-white">{n.label}</span><span className="block truncate text-[12px] text-slate-500">{n.description}</span></span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Info className="h-4 w-4" /> About</span>}>
          <div className="flex items-center gap-3"><LogoMark size={44} /><div><p className="text-base font-semibold tracking-[0.14em]">PRIVEX</p><p className="text-[12.5px] text-slate-500">Intelligent Database Access Governance · v1.0</p></div></div>
          <p className="mt-3 text-[13px] italic text-slate-600 dark:text-slate-300">Secure access. Smarter permissions. Complete visibility.</p>
          <Callout className="mt-4" tone="slate" icon={Database}>{demoOrg ? 'This demonstration organisation, its people and activity are fictional. ' : ''}Generated SQL is a preview: a target database changes only when a connector operation is approved, executed and verified.</Callout>
        </Card>
      </div>
      <ConfirmDialog open={signOutAll} onClose={() => setSignOutAll(false)} title="Sign out everywhere?" body="Every PRIVEX session for your account ends, including this one." confirmLabel="Sign out everywhere" onConfirm={async () => { try { await authApi.logoutAll(); } catch { /* the session ends either way */ } await auth.signOut(); nav('/login'); }} />
      <div className="flex items-center gap-2 text-[12px] text-slate-400"><Avatar name="PRIVEX" size={18} tone="#101828" /> Settings changes are recorded in the audit trail.</div>
    </div>
  );
}

/** Shown when the signed-in person's role does not include a page (the server refuses its data too). */
function NoAccess({ what }: { what: string }) {
  return <Card><EmptyState icon={Lock} title={`${what} is not available to your role`} body="Ask an organisation owner or administrator if you need it." action={<Link to="/" className="btn-secondary">Go to the dashboard</Link>} /></Card>;
}

export function OrganisationPage() {
  const { state } = useStore();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administration" title="Organisation" description="Your workspace: its name, plan limits and, for owners, deletion. Everything in PRIVEX belongs to it and is invisible to other organisations." />
      <OrganizationSettings section="details" canManageMembers={hasPermission(state.currentUserId, 'members.manage')} />
    </div>
  );
}

export function PoliciesPage() {
  const { state } = useStore();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Security" title="Policies" description="The rules PRIVEX applies to requests, approvals and sign-in in your organisation, and the thresholds its risk detection uses." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <OrganizationSettings section="policy" canManageMembers={hasPermission(state.currentUserId, 'members.manage')} />
        <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Risk detection</span>} subtitle="Thresholds used by the PRIVEX risk engine (read-only; configured on the server).">
          <KeyValue items={[{ k: 'Dormant account', v: `${DETECTION_THRESHOLDS.dormantDays} days` }, { k: 'Unused permission', v: `${DETECTION_THRESHOLDS.unusedDays} days` }, { k: 'Max temporary access', v: `${DETECTION_THRESHOLDS.longTemporaryDays} days` }, { k: 'Off-hours sessions', v: `${DETECTION_THRESHOLDS.offHoursSessions} / 30d` }, { k: 'Bulk read threshold', v: `${(DETECTION_THRESHOLDS.rowsRead / 1e6).toFixed(0)}M rows / 30d` }, { k: 'Request approval SLA', v: '7 days' }]} />
          <p className="mb-2 mt-5 text-[13px] font-medium text-slate-900 dark:text-white">Separation-of-duties rules</p>
          <div className="space-y-1.5">{SOD_RULES.map((r) => <p key={r.id} className="text-[12.5px]"><Badge tone="violet">{r.id}</Badge> {r.name}</p>)}</div>
        </Card>
      </div>
    </div>
  );
}

export function AccountsPage() {
  const { state } = useStore();
  const allowed = hasPermission(state.currentUserId, 'members.manage');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administration" title="Users & Roles" description="Who can sign in to PRIVEX, their role, and custom permission sets. Database roles are under People & Teams › Database roles." />
      {allowed ? <><AccountsAdmin /><OrganizationSettings section="roles" canManageMembers /></> : <NoAccess what="Users & Roles" />}
    </div>
  );
}

export function DestinationsPage() {
  const { state } = useStore();
  const canRequest = hasPermission(state.currentUserId, 'connectors.manage') || hasPermission(state.currentUserId, 'org.manage');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administration" title="Connector Destinations" description="PRIVEX connects only to database hosts your organisation has approved: engine, host or address, and port. An owner other than the requester decides." />
      {canRequest ? <ConnectorDestinations canRequest={canRequest} canDecide={hasPermission(state.currentUserId, 'org.manage')} /> : <NoAccess what="Connector Destinations" />}
    </div>
  );
}
