import type { Criticality, DatabaseEngine, Environment, FindingStatus, Privilege, RequestStatus, Sensitivity, Severity } from '../../types';
import { Badge, type Tone } from './ui';
import { PRIVILEGE_INFO } from '../../services/explainer';
import { ENGINE_PROFILES } from '../../services/engines';
import { cx } from '../../utils/format';
import { Swap } from '../../motion';

export const severityTone: Record<Severity, Tone> = { Critical: 'red', High: 'amber', Medium: 'blue', Low: 'slate' };

export function SeverityBadge({ s }: { s: Severity }) {
  // Severity and status changes cross-fade (not on first render) so updates are noticeable.
  return <Swap k={s}><Badge tone={severityTone[s]} dot>{s}</Badge></Swap>;
}

export function RequestStatusBadge({ s }: { s: RequestStatus }) {
  const t: Record<RequestStatus, Tone> = { Pending: 'amber', Approved: 'green', Rejected: 'red', Expired: 'slate', Cancelled: 'slate' };
  return <Swap k={s}><Badge tone={t[s]} dot>{s}</Badge></Swap>;
}

export function FindingStatusBadge({ s }: { s: FindingStatus }) {
  const t: Record<FindingStatus, Tone> = { Open: 'red', Investigating: 'amber', Remediated: 'green', 'Risk Accepted': 'violet', 'False Positive': 'slate' };
  return <Swap k={s}><Badge tone={t[s]}>{s}</Badge></Swap>;
}

export function EnvBadge({ env }: { env: Environment }) {
  const t: Record<Environment, Tone> = { Production: 'red', Staging: 'amber', Development: 'slate', Analytics: 'violet' };
  return <Badge tone={t[env]}>{env}</Badge>;
}

export function SensitivityBadge({ s }: { s: Sensitivity }) {
  const t: Record<Sensitivity, Tone> = { Restricted: 'red', Confidential: 'amber', Internal: 'blue', Public: 'green' };
  return <Badge tone={t[s]}>{s}</Badge>;
}

export function CriticalityBadge({ c }: { c: Criticality }) {
  const t: Record<Criticality, Tone> = { Critical: 'red', High: 'amber', Medium: 'blue', Low: 'slate' };
  return <Badge tone={t[c]}>{c}</Badge>;
}

const privTone: Record<string, string> = {
  Read: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/25',
  Write: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/25',
  Execute: 'bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-500/25',
  Structure: 'bg-orange-50 text-orange-700 ring-orange-200 dark:bg-orange-500/10 dark:text-orange-300 dark:ring-orange-500/25',
  Admin: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/25',
};

export function PrivilegeChip({ p, muted, added, removed }: { p: Privilege; muted?: boolean; added?: boolean; removed?: boolean }) {
  return (
    <span
      title={PRIVILEGE_INFO[p].label}
      className={cx(
        'inline-flex items-center rounded px-1.5 py-[1px] font-mono text-[10.5px] font-semibold ring-1 ring-inset',
        muted ? 'bg-slate-50 text-slate-400 ring-slate-200 dark:bg-white/5 dark:text-slate-500 dark:ring-white/10' : privTone[PRIVILEGE_INFO[p].category],
        added && 'outline outline-2 outline-offset-1 outline-success-500',
        removed && 'line-through opacity-70',
      )}
    >
      {added && '+'}
      {p}
    </span>
  );
}

export function PrivilegeList({ privs, className }: { privs: Privilege[]; className?: string }) {
  return (
    <span className={cx('inline-flex flex-wrap gap-1', className)}>
      {privs.map((p) => (
        <PrivilegeChip key={p} p={p} />
      ))}
    </span>
  );
}

export function EngineBadge({ engine, version }: { engine: DatabaseEngine; version?: string }) {
  const c = ENGINE_PROFILES[engine].accent;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-slate-700 dark:text-slate-300">
      <span className="grid h-5 w-5 place-items-center rounded-md text-[9px] font-bold text-white" style={{ background: c }}>
        {engine === 'PostgreSQL' ? 'PG' : engine === 'MySQL' ? 'My' : engine === 'SQL Server' ? 'MS' : engine === 'Oracle' ? 'Or' : 'Mg'}
      </span>
      {engine}
      {version && <span className="text-slate-400">{version}</span>}
    </span>
  );
}

export function OriginBadge({ origin }: { origin: 'direct' | 'group' | 'role' }) {
  return origin === 'direct' ? <Badge tone="amber">Direct</Badge> : <Badge tone="blue">Inherited</Badge>;
}
