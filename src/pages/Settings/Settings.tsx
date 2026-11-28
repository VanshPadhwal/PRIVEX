import { useState } from 'react';
import { Moon, Sun, RotateCcw, Database, Clock, UserCog, Info, ShieldCheck, HardDrive, PanelLeft, Palette, Check } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi, type ThemeMode } from '../../context/UiContext';
import { cx } from '../../utils/format';
import { Avatar, Badge, Callout, Card, Field, KeyValue, PageHeader, Segmented, Select } from '../../components/common/ui';
import { ConfirmDialog } from '../../components/dialogs/Modal';
import { DETECTION_THRESHOLDS, SOD_RULES } from '../../services/risk';
import { fmtDateTime } from '../../utils/time';
import { LogoMark } from '../../components/layout/Logo';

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
  const { state, now, actions } = useStore();
  const { mode, setMode, toast, sidebarCollapsed, setSidebarCollapsed } = useUi();
  const [reset, setReset] = useState(false);
  let bytes = 0;
  try { bytes = (localStorage.getItem('privex.state') ?? '').length; } catch { /* ignore */ }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Configuration" title="Settings" description="Appearance, demonstration persona, simulated clock, detection policy and local data." />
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
        <Card title={<span className="flex items-center gap-2"><UserCog className="h-4 w-4" /> Demonstration persona</span>} subtitle="Acting user for approvals, reviews and audit attribution.">
          <Field label="Signed in as">
            <Select value={state.currentUserId} onChange={(e) => { actions.setCurrentUser(e.target.value); toast('success', 'Persona switched', state.employees.find((x) => x.id === e.target.value)?.name); }}>
              {state.employees.filter((e) => e.status === 'active' && e.accountType === 'human').map((e) => <option key={e.id} value={e.id}>{e.name} — {e.title}</option>)}
            </Select>
          </Field>
          <p className="mt-2 text-[12.5px] text-slate-500">Separation of duties is enforced: you cannot approve your own request or review your own break-glass session.</p>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Clock className="h-4 w-4" /> Simulated clock</span>}>
          <KeyValue items={[{ k: 'PRIVEX time', v: fmtDateTime(now.toISOString()) }, { k: 'Offset', v: state.timeOffsetMs ? `+${Math.round(state.timeOffsetMs / 3_600_000)} hours` : 'None' }]} />
          <button className="btn-secondary mt-4" disabled={!state.timeOffsetMs} onClick={() => { actions.setTimeOffset(0); toast('info', 'Clock reset'); }}>Reset to real time</button>
          <p className="mt-2 text-[12.5px] text-slate-500">Advance time from the Temporary Access page to demonstrate expiry.</p>
        </Card>
        <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Detection policy</span>} subtitle="Thresholds used by the PRIVEX risk engine (read-only in the prototype).">
          <KeyValue items={[{ k: 'Dormant account', v: `${DETECTION_THRESHOLDS.dormantDays} days` }, { k: 'Unused permission', v: `${DETECTION_THRESHOLDS.unusedDays} days` }, { k: 'Max temporary access', v: `${DETECTION_THRESHOLDS.longTemporaryDays} days` }, { k: 'Off-hours sessions', v: `${DETECTION_THRESHOLDS.offHoursSessions} / 30d` }, { k: 'Bulk read threshold', v: `${(DETECTION_THRESHOLDS.rowsRead / 1e6).toFixed(0)}M rows / 30d` }, { k: 'Request approval SLA', v: '7 days' }]} />
          <div className="mt-4 space-y-1.5">{SOD_RULES.map((r) => <p key={r.id} className="text-[12.5px]"><Badge tone="violet">{r.id}</Badge> {r.name}</p>)}</div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><HardDrive className="h-4 w-4" /> Local data</span>} subtitle="PRIVEX persists state in this browser's LocalStorage.">
          <KeyValue items={[{ k: 'Stored state', v: `${(bytes / 1024).toFixed(1)} KB` }, { k: 'Audit events', v: state.audit.length }, { k: 'Grants', v: state.assignments.length }, { k: 'Schema version', v: state.version }]} />
          <button className="btn-danger mt-4" onClick={() => setReset(true)}><RotateCcw className="h-4 w-4" /> Reset demo data</button>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Info className="h-4 w-4" /> About</span>}>
          <div className="flex items-center gap-3"><LogoMark size={44} /><div><p className="text-base font-semibold tracking-[0.14em]">PRIVEX</p><p className="text-[12.5px] text-slate-500">Intelligent Database Access Governance · v1.0 (academic prototype)</p></div></div>
          <p className="mt-3 text-[13px] italic text-slate-600 dark:text-slate-300">Secure access. Smarter permissions. Complete visibility.</p>
          <Callout className="mt-4" tone="slate" icon={Database}>All databases, people and activity are fictional mock data. PRIVEX displays engine-native SQL for illustration only and never connects to or modifies any real database.</Callout>
        </Card>
      </div>
      <ConfirmDialog open={reset} onClose={() => setReset(false)} danger title="Reset all demo data?" body="Every request, decision, remediation and audit event you created will be discarded and the seeded organisation restored." confirmLabel="Reset data" onConfirm={() => { actions.resetDemo(); toast('success', 'Demo data reset', 'PRIVEX has been restored to its initial state.'); }} />
      <div className="flex items-center gap-2 text-[12px] text-slate-400"><Avatar name="PRIVEX" size={18} tone="#101828" /> Settings changes are recorded in the audit trail.</div>
    </div>
  );
}
