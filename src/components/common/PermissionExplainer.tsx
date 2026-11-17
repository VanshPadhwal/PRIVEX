import { Languages, Terminal } from 'lucide-react';
import type { DatabaseAsset, Privilege, Scope } from '../../types';
import { explainPermission, privilegeRisk } from '../../services/explainer';
import { nativeGrant } from '../../services/engines';
import { PrivilegeList, SeverityBadge, EngineBadge } from './badges';

/** PRIVEX Permission Explainer: technical statement ↔ plain English. */
export function PermissionExplainer({ privileges, scope, dbs, principal, subject, compact }: { privileges: Privilege[]; scope: Scope; dbs: DatabaseAsset[]; principal: string; subject?: string; compact?: boolean }) {
  const db = dbs.find((d) => d.id === scope.databaseId);
  if (!db) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-white/10 dark:bg-white/[0.03]">
        <span className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-slate-500"><Terminal className="h-3.5 w-3.5" /> Technical ({db.engine})</span>
        <span className="flex items-center gap-2">
          <EngineBadge engine={db.engine} />
          <SeverityBadge s={privilegeRisk(privileges)} />
        </span>
      </div>
      <pre className="overflow-x-auto whitespace-pre bg-navy-900 px-3.5 py-3 font-mono text-[12px] leading-relaxed text-sky-200">{nativeGrant(db, privileges, scope, principal)}</pre>
      <div className="px-3.5 py-3">
        <p className="mb-1 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400"><Languages className="h-3.5 w-3.5" /> In plain English</p>
        <p className="text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200">{explainPermission(privileges, scope, dbs, subject)}</p>
        {!compact && <div className="mt-2"><PrivilegeList privs={privileges} /></div>}
      </div>
    </div>
  );
}
