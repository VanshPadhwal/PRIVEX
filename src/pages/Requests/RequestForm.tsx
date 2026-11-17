import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { Callout, Field, Input, Select, Textarea } from '../../components/common/ui';
import { PrivilegeChip } from '../../components/common/badges';
import { PermissionExplainer } from '../../components/common/PermissionExplainer';
import { AccessDiffView } from '../../components/common/AccessDiffView';
import { PRIVILEGE_INFO } from '../../services/explainer';
import { previewGrant } from '../../services/impact';
import { scopeLabel } from '../../services/permissions';
import { ALL_PRIVILEGES, type Privilege } from '../../types';
import { cx } from '../../utils/format';

export const DURATIONS: { label: string; hours: number | null }[] = [
  { label: '4 hours', hours: 4 },
  { label: '8 hours', hours: 8 },
  { label: '24 hours', hours: 24 },
  { label: '3 days', hours: 72 },
  { label: '7 days', hours: 168 },
  { label: '30 days', hours: 720 },
  { label: 'Permanent', hours: null },
];

export interface RequestDraft {
  requesterId: string;
  databaseId: string;
  schema: string;
  table: string;
  privileges: Privilege[];
  durationHours: number | null;
  justification: string;
  ticketRef: string;
}

export function emptyDraft(requesterId: string): RequestDraft {
  return { requesterId, databaseId: '', schema: '', table: '', privileges: ['SELECT'], durationHours: 72, justification: '', ticketRef: '' };
}

export function validateDraft(d: RequestDraft, pendingDuplicate: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.requesterId) e.requesterId = 'Select the employee who needs access.';
  if (!d.databaseId) e.databaseId = 'Select a database.';
  if (!d.privileges.length) e.privileges = 'Select at least one permission.';
  if (d.justification.trim().length < 20) e.justification = 'Provide a business justification of at least 20 characters.';
  if ((d.privileges.includes('ADMIN') || d.privileges.includes('DROP')) && (d.durationHours === null || d.durationHours > 72)) e.durationHours = 'Policy: administrative or DROP privileges are limited to 72 hours.';
  if (pendingDuplicate) e.databaseId = 'An identical request is already pending for this person.';
  return e;
}

export function RequestForm({ draft, setDraft, errors, allowRequesterChange }: { draft: RequestDraft; setDraft: (d: RequestDraft) => void; errors: Record<string, string>; allowRequesterChange: boolean }) {
  const { state, now } = useStore();
  const db = state.databases.find((d) => d.id === draft.databaseId);
  const schema = db?.schemas.find((s) => s.name === draft.schema);
  const scope = { databaseId: draft.databaseId, schema: draft.schema || undefined, table: draft.table || undefined };
  const preview = useMemo(() => previewGrant(state, draft.requesterId, scope, draft.privileges, now), [state, draft, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const requester = state.employees.find((e) => e.id === draft.requesterId);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-4">
        <Field label="Requesting employee" required error={errors.requesterId} hint={!allowRequesterChange ? 'Requests are raised for the signed-in persona.' : undefined}>
          <Select value={draft.requesterId} disabled={!allowRequesterChange} onChange={(e) => setDraft({ ...draft, requesterId: e.target.value })}>
            {state.employees.filter((e) => e.status === 'active').map((e) => <option key={e.id} value={e.id}>{e.name} — {e.title}</option>)}
          </Select>
        </Field>
        <Field label="Database" required error={errors.databaseId}>
          <Select value={draft.databaseId} onChange={(e) => setDraft({ ...draft, databaseId: e.target.value, schema: '', table: '' })}>
            <option value="">Select database…</option>
            {state.databases.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.engine} · {d.environment}</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Schema" hint="Leave as entire database only if truly required.">
            <Select value={draft.schema} disabled={!db} onChange={(e) => setDraft({ ...draft, schema: e.target.value, table: '' })}>
              <option value="">Entire database</option>
              {db?.schemas.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Table / collection">
            <Select value={draft.table} disabled={!schema} onChange={(e) => setDraft({ ...draft, table: e.target.value })}>
              <option value="">All in schema</option>
              {schema?.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </Select>
          </Field>
        </div>
        <div>
          <span className="label">Requested permissions<span className="ml-0.5 text-critical-500">*</span></span>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {ALL_PRIVILEGES.map((p) => {
              const on = draft.privileges.includes(p);
              return (
                <button key={p} type="button" onClick={() => setDraft({ ...draft, privileges: on ? draft.privileges.filter((x) => x !== p) : [...draft.privileges, p] })} className={cx('flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition', on ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-500/10' : 'border-slate-200 hover:border-slate-300 dark:border-white/10')}>
                  <input type="checkbox" readOnly checked={on} className="accent-brand-500" tabIndex={-1} />
                  <span><PrivilegeChip p={p} /><span className="mt-0.5 block text-[11px] text-slate-500">{PRIVILEGE_INFO[p].label}</span></span>
                </button>
              );
            })}
          </div>
          {errors.privileges && <span className="mt-1 block text-xs font-medium text-critical-600">{errors.privileges}</span>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Duration" error={errors.durationHours} hint="Temporary access expires automatically.">
            <Select value={draft.durationHours === null ? 'perm' : String(draft.durationHours)} onChange={(e) => setDraft({ ...draft, durationHours: e.target.value === 'perm' ? null : Number(e.target.value) })}>
              {DURATIONS.map((d) => <option key={d.label} value={d.hours === null ? 'perm' : d.hours}>{d.label}</option>)}
            </Select>
          </Field>
          <Field label="Ticket reference"><Input value={draft.ticketRef} onChange={(e) => setDraft({ ...draft, ticketRef: e.target.value })} placeholder="e.g. PRV-2310" /></Field>
        </div>
        <Field label="Business justification" required error={errors.justification} hint={`${draft.justification.trim().length}/20 characters minimum`}>
          <Textarea rows={3} value={draft.justification} onChange={(e) => setDraft({ ...draft, justification: e.target.value })} placeholder="What will you do with this access, and why is this the minimum needed?" />
        </Field>
      </div>

      <div className="space-y-4">
        {!db || !draft.privileges.length ? (
          <Callout tone="slate" icon={Info} title="PRIVEX preview">Choose a database and permissions to see a plain-English explanation and the access impact before submitting.</Callout>
        ) : (
          <>
            <PermissionExplainer privileges={draft.privileges} scope={scope} dbs={state.databases} principal={requester?.name ?? 'user'} subject={requester?.name.split(' ')[0]} />
            {preview?.fullyCovered ? (
              <Callout tone="green" icon={CheckCircle2} title="Already covered">{requester?.name} already holds {preview.existing.join(', ')} on {scopeLabel(scope, state.databases)} through existing grants. Submitting would create a redundant grant.</Callout>
            ) : preview && preview.existing.length > 0 ? (
              <Callout tone="blue" icon={Info} title="Existing vs requested">Already held: {preview.existing.join(', ')}. Newly requested: {preview.missing.join(', ')}.</Callout>
            ) : null}
            {!draft.schema && <Callout tone="amber" icon={AlertTriangle}>Database-wide access is rarely necessary. Narrowing to a schema or table makes approval faster and reduces risk.</Callout>}
            {preview && <AccessDiffView diff={preview.diff} dbs={state.databases} verb="grant" subject={requester?.name.split(' ')[0] ?? 'the requester'} />}
          </>
        )}
      </div>
    </div>
  );
}
