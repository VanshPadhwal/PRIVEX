import { useState } from 'react';
import { Moon, Sun, RotateCcw, Database, Clock, UserCog, Info, ShieldCheck, HardDrive } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Avatar, Badge, Callout, Card, Field, KeyValue, PageHeader, Segmented, Select } from '../../components/common/ui';
import { ConfirmDialog } from '../../components/dialogs/Modal';
import { DETECTION_THRESHOLDS, SOD_RULES } from '../../services/risk';
import { fmtDateTime } from '../../utils/time';
import { LogoMark } from '../../components/layout/Logo';

export function SettingsPage() {
  const { state, now, actions } = useStore();
  const { theme, toggleTheme, toast } = useUi();
  const [reset, setReset] = useState(false);
  let bytes = 0;
  try { bytes = (localStorage.getItem('privex.state') ?? '').length; } catch { /* ignore */ }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Configuration" title="Settings" description="Appearance, demonstration persona, simulated clock, detection policy and local data." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Appearance">
          <Field label="Theme">
            <Segmented value={theme} onChange={(t) => t !== theme && toggleTheme()} options={[{ id: 'light', label: <><Sun className="h-4 w-4" /> Light</> }, { id: 'dark', label: <><Moon className="h-4 w-4" /> Dark</> }]} />
          </Field>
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
          <div className="flex items-center gap-3"><LogoMark size={44} /><div><p className="text-lg font-extrabold tracking-[0.12em]">PRIVEX</p><p className="text-[12.5px] text-slate-500">Intelligent Database Access Governance · v1.0 (academic prototype)</p></div></div>
          <p className="mt-3 text-[13px] italic text-slate-600 dark:text-slate-300">Secure access. Smarter permissions. Complete visibility.</p>
          <Callout className="mt-4" tone="slate" icon={Database}>All databases, people and activity are fictional mock data. PRIVEX displays engine-native SQL for illustration only and never connects to or modifies any real database.</Callout>
        </Card>
      </div>
      <ConfirmDialog open={reset} onClose={() => setReset(false)} danger title="Reset all demo data?" body="Every request, decision, remediation and audit event you created will be discarded and the seeded organisation restored." confirmLabel="Reset data" onConfirm={() => { actions.resetDemo(); toast('success', 'Demo data reset', 'PRIVEX has been restored to its initial state.'); }} />
      <div className="flex items-center gap-2 text-[12px] text-slate-400"><Avatar name="PRIVEX" size={18} tone="#101828" /> Settings changes are recorded in the audit trail.</div>
    </div>
  );
}
