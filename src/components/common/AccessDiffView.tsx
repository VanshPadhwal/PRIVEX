import { ArrowDownRight, ArrowUpRight, Lock, Minus, Plus } from 'lucide-react';
import type { DatabaseAsset } from '../../types';
import type { AccessDiff, TableRef } from '../../services/permissions';
import { explainAccessDiff } from '../../services/explainer';
import { isDiffEmpty } from '../../services/permissions';
import { PrivilegeChip } from './badges';
import { Callout } from './ui';
import { Sparkles } from 'lucide-react';
import { cx } from '../../utils/format';
import { AnimatePresence, m } from 'motion/react';
import { listItem } from '../../motion';

function Row({ ref_, dbs, children }: { ref_: TableRef; dbs: DatabaseAsset[]; children: React.ReactNode }) {
  return (
    <m.li layout="position" variants={listItem} initial="hidden" animate="show" exit="exit" className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
        {ref_.sensitive && <Lock className="h-3.5 w-3.5 shrink-0 text-critical-500" aria-label="Classified data" />}
        <span className="font-mono text-[12px] text-slate-700 [overflow-wrap:anywhere] dark:text-slate-300">
          {dbs.find((d) => d.id === ref_.databaseId)?.name} › {ref_.schema}.{ref_.table}
        </span>
      </span>
      <span className="flex flex-wrap gap-1">{children}</span>
    </m.li>
  );
}

/** Before/after comparison of table-level effective access, with plain-English summary. */
export function AccessDiffView({ diff, dbs, verb, subject, title = 'Access impact preview' }: { diff: AccessDiff; dbs: DatabaseAsset[]; verb: 'grant' | 'revoke' | 'change'; subject: string; title?: string }) {
  const empty = isDiffEmpty(diff);
  return (
    <div className="space-y-3">
      <Callout tone={empty ? 'slate' : diff.sensitiveGained.length ? 'amber' : 'blue'} icon={Sparkles} title={title}>
        {explainAccessDiff(diff, verb, subject)}
        <span className="mt-1 block text-[12px] opacity-75">Tables reachable: {diff.beforeTables} before → {diff.afterTables} after.</span>
      </Callout>
      {!empty && (
        <div className={cx('grid gap-3', (diff.newTables.length > 0 || diff.elevated.length > 0) && (diff.removedTables.length > 0 || diff.reduced.length > 0) && 'md:grid-cols-2')}>
          {(diff.newTables.length > 0 || diff.elevated.length > 0) && (
            <div className="rounded-xl border border-success-500/25 bg-success-50/40 p-3 dark:bg-success-500/[0.05]">
              <p className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-success-600"><ArrowUpRight className="h-3.5 w-3.5" /> Gained</p>
              {/* Rows animate in/out as the requested privileges change (not on first render). */}
              <ul className="divide-y divide-success-500/10">
                <AnimatePresence initial={false}>
                {diff.newTables.map((t) => (
                  <Row key={t.key} ref_={t} dbs={dbs}>{t.privileges.map((p) => <PrivilegeChip key={p} p={p} added />)}</Row>
                ))}
                {diff.elevated.map(({ ref, added }) => (
                  <Row key={ref.key} ref_={ref} dbs={dbs}>
                    {added.map((p) => <PrivilegeChip key={p} p={p} added />)}
                  </Row>
                ))}
                </AnimatePresence>
              </ul>
            </div>
          )}
          {(diff.removedTables.length > 0 || diff.reduced.length > 0) && (
            <div className="rounded-xl border border-critical-500/25 bg-critical-50/40 p-3 dark:bg-critical-500/[0.05]">
              <p className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-critical-600"><ArrowDownRight className="h-3.5 w-3.5" /> Removed</p>
              <ul className="divide-y divide-critical-500/10">
                <AnimatePresence initial={false}>
                {diff.removedTables.map((t) => (
                  <Row key={t.key} ref_={t} dbs={dbs}>{t.privileges.map((p) => <PrivilegeChip key={p} p={p} removed />)}</Row>
                ))}
                {diff.reduced.map(({ ref, removed }) => (
                  <Row key={ref.key} ref_={ref} dbs={dbs}>{removed.map((p) => <PrivilegeChip key={p} p={p} removed />)}</Row>
                ))}
                </AnimatePresence>
              </ul>
            </div>
          )}
        </div>
      )}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-400 [&>span]:whitespace-nowrap">
        <span className="flex items-center gap-1"><Plus className="h-3 w-3" /> privilege added</span>
        <span className="flex items-center gap-1"><Minus className="h-3 w-3" /> privilege removed</span>
        <span className="flex items-center gap-1"><Lock className="h-3 w-3 text-critical-500" /> contains PII / financial / compensation data</span>
      </p>
    </div>
  );
}
