import { useMemo, useState } from 'react';
import { Lightbulb, ArrowRight, Check, X } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Badge, Callout, Card, EmptyState, SimulatedTag } from '../../components/common/ui';
import { PrivilegeList } from '../../components/common/badges';
import { AccessDiffView } from '../../components/common/AccessDiffView';
import { ConfirmDialog } from '../../components/dialogs/Modal';
import { generateRecommendations, type Recommendation } from '../../services/recommendations';
import { assignmentBeneficiaries, computeEffective, diffAccess, graphWithAssignments, scopeLabel } from '../../services/permissions';
import { explainPermission } from '../../services/explainer';
import { ADMIN_ONLY_MESSAGE, isGovernanceAdmin } from '../../services/authz';

const KIND_LABEL: Record<Recommendation['kind'], string> = {
  downgrade_to_read: 'Downgrade to read-only',
  remove_redundant: 'Remove redundant grant',
  narrow_scope: 'Narrow scope',
  convert_to_jit: 'Convert to just-in-time',
  remove_unused: 'Remove unused',
};

export function RecommendationsView() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const recs = useMemo(() => generateRecommendations(state, now), [state, now]);
  const admin = isGovernanceAdmin(state.currentUserId);
  const [confirm, setConfirm] = useState<Recommendation | null>(null);

  const impact = (r: Recommendation) => {
    const a = state.assignments.find((x) => x.id === r.assignmentId)!;
    const people = assignmentBeneficiaries(state, a);
    const modified = r.recommended ? [{ ...a, privileges: r.recommended.privileges, schema: r.recommended.scope.schema, table: r.recommended.scope.table }] : [];
    const after = graphWithAssignments(state, modified, [a.id]);
    const first = people[0];
    const diff = first ? diffAccess(computeEffective(first, state, now), computeEffective(first, after, now), state.databases) : null;
    return { people, diff, first };
  };

  return (
    <div className="space-y-5">
      <Callout tone="blue" icon={Lightbulb} title="How recommendations work">
        PRIVEX compares each grant against its usage history, the holder's department and inherited access, and suggests the narrowest grant that still supports the observed workload. {state.demoMode && <><SimulatedTag label="Demo usage data" /> Usage statistics in the demo organisation are synthetic.</>}
      </Callout>
      {recs.length === 0 && <Card><EmptyState icon={Check} title="No least-privilege changes recommended" body="All active grants match observed usage. New recommendations appear as access changes." /></Card>}
      {recs.map((r) => {
        const { people, diff, first } = impact(r);
        return (
          <Card key={r.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="mb-1 flex flex-wrap items-center gap-2"><Badge tone="violet">{KIND_LABEL[r.kind]}</Badge><Badge tone={r.confidence === 'High' ? 'green' : 'amber'}>{r.confidence} confidence</Badge><span className="mono text-slate-400">{r.assignmentId}</span></div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">{r.title}</h3>
                <p className="mt-1 max-w-3xl text-[13px] text-slate-600 dark:text-slate-300">{r.reason}</p>
              </div>
              <div className="flex gap-2">
                <button className="btn-ghost btn-sm" disabled={!admin} title={admin ? undefined : ADMIN_ONLY_MESSAGE} onClick={async () => { if (await actions.dismissRecommendation(r.id)) toast('info', 'Recommendation dismissed'); }}><X className="h-3.5 w-3.5" /> Dismiss</button>
                <button className="btn-primary btn-sm" disabled={!admin} title={admin ? undefined : ADMIN_ONLY_MESSAGE} onClick={() => setConfirm(r)}><Check className="h-3.5 w-3.5" /> Apply</button>
              </div>
            </div>
            <div className="mt-4 grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr]">
              <div className="rounded-xl border border-slate-200 p-3.5 dark:border-white/10">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Current access</p>
                <p className="font-mono text-[12.5px]">{scopeLabel(r.current.scope, state.databases)}</p>
                <PrivilegeList privs={r.current.privileges} className="mt-1.5" />
                <p className="mt-2 text-[12.5px] text-slate-500">{explainPermission(r.current.privileges, r.current.scope, state.databases, 'Holder')}</p>
              </div>
              <div className="hidden items-center md:flex"><ArrowRight className="h-5 w-5 text-slate-300" /></div>
              <div className="rounded-xl border border-success-500/30 bg-success-50/40 p-3.5 dark:bg-success-500/[0.05]">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-success-600">Recommended access</p>
                {r.recommended && r.recommended.privileges.length ? (
                  <>
                    <p className="font-mono text-[12.5px]">{scopeLabel(r.recommended.scope, state.databases)}</p>
                    <PrivilegeList privs={r.recommended.privileges} className="mt-1.5" />
                    <p className="mt-2 text-[12.5px] text-slate-500">{explainPermission(r.recommended.privileges, r.recommended.scope, state.databases, 'Holder')}</p>
                  </>
                ) : (
                  <p className="text-[13px] text-slate-600 dark:text-slate-300">Remove this grant. {r.kind === 'convert_to_jit' ? 'Use Temporary Access for change windows.' : ''}</p>
                )}
                <p className="mt-2 text-[12.5px] font-medium text-success-700 dark:text-success-500">{r.benefit}</p>
              </div>
            </div>
            <p className="mt-3 text-[12.5px] text-slate-500">Affects {people.length} {people.length === 1 ? 'person' : 'people'}: {people.map((p) => p.name).join(', ')}</p>
            {diff && first && <div className="mt-3"><AccessDiffView diff={diff} dbs={state.databases} verb="revoke" subject={first.name.split(' ')[0]!} title={`Impact for ${first.name}${people.length > 1 ? ` (and ${people.length - 1} other${people.length > 2 ? 's' : ''})` : ''}`} /></div>}
          </Card>
        );
      })}
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Apply recommendation?"
        confirmLabel="Apply change"
        danger
        body={confirm && <>This will {confirm.recommended?.privileges.length ? `change grant ${confirm.assignmentId} to ${confirm.recommended.privileges.join(', ')} on ${scopeLabel(confirm.recommended.scope, state.databases)}` : `revoke grant ${confirm.assignmentId}`}. The change is recorded in PRIVEX and the audit trail; apply it to the database itself through a connector operation.</>}
        onConfirm={async () => {
          if (!confirm) return;
          if (!(await actions.applyRecommendation(confirm))) return;
          toast('success', 'Least-privilege change applied', `${confirm.title}. Risk findings were re-evaluated.`);
        }}
      />
    </div>
  );
}
