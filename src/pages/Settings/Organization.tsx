import { useCallback, useEffect, useState } from 'react';
import { Building2, Plus, Trash2, Pencil, AlertTriangle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { orgApi, type CustomRole, type Organization, type OrgPolicySettings, type RoleCatalog } from '../../api/org';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Badge, Callout, Card, Field, KeyValue } from '../../components/common/ui';
import { Modal } from '../../components/dialogs/Modal';
import { fmtDateTime } from '../../utils/time';

const PLAN_LABEL: Record<Organization['plan'], string> = { starter: 'Starter', professional: 'Professional', business: 'Business', enterprise: 'Enterprise' };
const usage = (used: number | undefined, max: number | null) => `${used ?? '—'} of ${max ?? 'unlimited'}`;

/** Workspace details, policy and custom roles. Owners change settings; administrators manage roles. */
export function OrganizationSettings({ canManageMembers }: { canManageMembers: boolean }) {
  const { auth } = useStore();
  const { toast } = useUi();
  const nav = useNavigate();
  const isOwner = auth.me?.permissions.includes('org.manage') ?? false;
  const [org, setOrg] = useState<Organization | null>(null);
  const [catalog, setCatalog] = useState<RoleCatalog | null>(null);
  const [policy, setPolicy] = useState<OrgPolicySettings | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [roleEdit, setRoleEdit] = useState<CustomRole | 'new' | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, c] = await Promise.all([orgApi.get(), orgApi.roles()]);
      setOrg(o);
      setPolicy(o.settings);
      setName(o.name);
      setCatalog(c);
    } catch (e) {
      if (!(e instanceof ApiError && e.isAuth)) toast('error', 'Could not load the organisation', e instanceof ApiError ? e.message : undefined);
    }
  }, [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast('success', ok, 'Recorded in the audit trail.');
      await load();
    } catch (e) {
      toast('error', 'Not saved', e instanceof ApiError ? e.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  };

  if (!org || !policy) return <Card className="xl:col-span-2" title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4" /> Organisation</span>}><p className="text-sm text-slate-500">Loading…</p></Card>;

  const num = (k: keyof OrgPolicySettings, label: string, hint: string, min: number, max: number) => (
    <Field label={label} hint={hint}>
      <input className="input" type="number" min={min} max={max} disabled={!isOwner} value={policy[k] as number} onChange={(e) => setPolicy({ ...policy, [k]: Number(e.target.value) })} />
    </Field>
  );

  return (
    <Card className="xl:col-span-2" title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4" /> Organisation</span>} subtitle="Your workspace. Everything in PRIVEX — people, databases, access, audit trail — belongs to it and is invisible to other workspaces.">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <KeyValue items={[
            { k: 'Workspace address', v: <span className="font-mono text-[12.5px]">{org.slug}</span> },
            { k: 'Plan', v: <>{PLAN_LABEL[org.plan]} {org.isDemo && <Badge tone="amber">Demo</Badge>}</> },
            { k: 'Members', v: usage(org.usage?.users, org.limits.maxUsers) },
            { k: 'Database connections', v: usage(org.usage?.connections, org.limits.maxConnections) },
            { k: 'Audit retention', v: `${org.limits.auditRetentionDays} days` },
          ]} />
          {isOwner && (
            <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => orgApi.update({ name: name.trim() }), 'Name saved'); }}>
              <Field label="Organisation name"><input className="input" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} /></Field>
              <button className="btn-secondary" disabled={busy || name.trim().length < 2 || name.trim() === org.name}>Save</button>
            </form>
          )}
          <p className="text-[12.5px] text-slate-500">Plans set usage limits only. Billing is not implemented: plans are assigned by the PRIVEX operator.</p>
        </div>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(() => orgApi.update({ settings: { ...policy, allowed_email_domains: policy.allowed_email_domains.map((d) => d.trim()).filter(Boolean), ip_allowlist: policy.ip_allowlist.map((d) => d.trim()).filter(Boolean) } }), 'Policy saved'); }}>
          <p className="text-[13px] font-medium text-slate-900 dark:text-white">Access policy {!isOwner && <span className="font-normal text-slate-400">(owners can change it)</span>}</p>
          <p className="text-[12.5px] text-slate-500">These can only make the platform limits stricter.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {num('min_justification_chars', 'Minimum justification', 'Characters, 20–500', 20, 500)}
            {num('max_privileged_hours', 'Privileged access limit', 'Hours for ADMIN/DROP, 1–72', 1, 72)}
            {num('max_break_glass_hours', 'Emergency access limit', 'Hours, 1–8', 1, 8)}
            {num('request_sla_days', 'Approval reminder after', 'Days, 1–30', 1, 30)}
          </div>
          <Field label="Allowed e-mail domains for new members" hint="Comma-separated; empty allows any domain.">
            <input className="input" disabled={!isOwner} value={policy.allowed_email_domains.join(', ')} onChange={(e) => setPolicy({ ...policy, allowed_email_domains: e.target.value.split(',') })} />
          </Field>
          <p className="pt-2 text-[13px] font-medium text-slate-900 dark:text-white">Sign-in and approvals</p>
          <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" disabled={!isOwner} checked={policy.require_mfa} onChange={(e) => setPolicy({ ...policy, require_mfa: e.target.checked })} /><span>Require two-factor authentication for every member<span className="block text-[12px] text-slate-500">Members without it must set it up at their next sign-in. Turn it on for your own account first.</span></span></label>
          <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" disabled={!isOwner} checked={policy.auto_revoke_on_expiry} onChange={(e) => setPolicy({ ...policy, auto_revoke_on_expiry: e.target.checked })} /><span>Remove ended access from the database automatically<span className="block text-[12px] text-slate-500">When a grant expires or is revoked in PRIVEX (including the Leaver workflow), PRIVEX removes the privilege on managed connections and verifies it is gone; failures raise a critical finding.</span></span></label>
          <div className="grid gap-3 sm:grid-cols-2">
            {num('password_min_length', 'Minimum password length', 'Characters, 12–128', 12, 128)}
            <Field label="Second approver required for" hint="A different person must also approve.">
              <select className="input" disabled={!isOwner} value={policy.dual_approval} onChange={(e) => setPolicy({ ...policy, dual_approval: e.target.value as OrgPolicySettings['dual_approval'] })}>
                <option value="none">No requests</option>
                <option value="privileged">Privileged access (CREATE, ALTER, DROP, ADMIN)</option>
                <option value="production">Production databases</option>
                <option value="production_or_privileged">Production or privileged</option>
                <option value="all">Every request</option>
              </select>
            </Field>
          </div>
          <Field label="Allowed networks (IP allowlist)" hint="Comma-separated addresses or CIDR ranges; empty allows any. Must include your current address.">
            <input className="input font-mono text-[12.5px]" disabled={!isOwner} value={policy.ip_allowlist.join(', ')} onChange={(e) => setPolicy({ ...policy, ip_allowlist: e.target.value.split(',') })} />
          </Field>
          {isOwner && <button className="btn-primary" disabled={busy}>Save policy</button>}
        </form>
      </div>

      {canManageMembers && catalog && (
        <div className="mt-6 border-t border-slate-100 pt-5 dark:border-white/[0.06]">
          <div className="mb-3 flex items-center justify-between gap-3">
            <span><span className="block text-[13px] font-medium text-slate-900 dark:text-white">Custom roles</span><span className="block text-[12.5px] text-slate-500">Named permission sets you can add to any member on top of their role.</span></span>
            <button className="btn-secondary btn-sm" onClick={() => setRoleEdit('new')}><Plus className="h-3.5 w-3.5" /> New role</button>
          </div>
          {catalog.custom.length === 0 ? <p className="text-[12.5px] text-slate-500">No custom roles yet.</p> : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100 dark:divide-white/[0.06] dark:border-white/[0.06]">
              {catalog.custom.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                  <span className="min-w-[10rem] flex-1"><span className="block text-[13px] font-medium text-slate-900 dark:text-white">{r.name}</span>{r.description && <span className="block text-[12px] text-slate-500">{r.description}</span>}</span>
                  <span className="flex flex-wrap gap-1">{r.permissions.map((p) => <Badge key={p} tone="slate">{p}</Badge>)}</span>
                  <button className="btn-ghost btn-sm" onClick={() => setRoleEdit(r)}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                  <button className="btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => orgApi.deleteRole(r.id), 'Role deleted')}><Trash2 className="h-3.5 w-3.5" /> Delete</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {isOwner && !org.isDemo && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 p-4 dark:border-red-500/30">
          <span><span className="block text-[13px] font-medium text-red-700 dark:text-red-300">Delete this workspace</span><span className="block text-[12.5px] text-slate-500">Everyone is signed out at once. Data is kept for 30 days, then permanently purged.</span></span>
          <button className="btn-danger btn-sm" onClick={() => setDeleteOpen(true)}><AlertTriangle className="h-3.5 w-3.5" /> Delete workspace</button>
        </div>
      )}
      {org.status === 'pending_deletion' && org.retentionUntil && <Callout className="mt-4" tone="red">Deletion requested; data is purged after {fmtDateTime(org.retentionUntil)}.</Callout>}

      {roleEdit && catalog && <RoleEditor role={roleEdit === 'new' ? null : roleEdit} catalog={catalog} busy={busy} onClose={() => setRoleEdit(null)} onSave={(body) => void run(async () => { await (roleEdit === 'new' ? orgApi.createRole(body) : orgApi.updateRole(roleEdit.id, body)); setRoleEdit(null); }, 'Role saved')} />}
      {deleteOpen && <DeleteWorkspace slug={org.slug} busy={busy} onClose={() => setDeleteOpen(false)} onConfirm={async (confirm) => {
        setBusy(true);
        try {
          await orgApi.requestDeletion(confirm);
          await auth.signOut();
          nav('/login');
        } catch (e) {
          toast('error', 'Not deleted', e instanceof ApiError ? e.message : 'Unexpected error.');
        } finally {
          setBusy(false);
        }
      }} />}
    </Card>
  );
}

function RoleEditor({ role, catalog, busy, onClose, onSave }: { role: CustomRole | null; catalog: RoleCatalog; busy: boolean; onClose: () => void; onSave: (body: { name: string; description: string; permissions: string[] }) => void }) {
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const toggle = (k: string) => setPerms((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  return (
    <Modal open size="md" onClose={onClose} title={role ? `Edit ${role.name}` : 'New custom role'} subtitle="Members holding this role must sign in again after a change." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || name.trim().length < 2} onClick={() => onSave({ name: name.trim(), description, permissions: perms })}>Save role</button></>}>
      <div className="space-y-4">
        <Field label="Name" required><input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><input className="input" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} /></Field>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-[13px] font-medium text-slate-900 dark:text-white">Permissions</legend>
          {catalog.permissions.filter((p) => p.key !== 'org.manage').map((p) => (
            <label key={p.key} className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={perms.includes(p.key)} onChange={() => toggle(p.key)} />
              <span><span className="font-mono text-[12px]">{p.key}</span><span className="block text-[12px] text-slate-500">{p.description}</span></span>
            </label>
          ))}
        </fieldset>
      </div>
    </Modal>
  );
}

function DeleteWorkspace({ slug, busy, onClose, onConfirm }: { slug: string; busy: boolean; onClose: () => void; onConfirm: (confirm: string) => void }) {
  const [typed, setTyped] = useState('');
  return (
    <Modal open size="sm" onClose={onClose} title="Delete this workspace?" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-danger" disabled={busy || typed !== slug} onClick={() => onConfirm(typed)}>Delete workspace</button></>}>
      <div className="space-y-3">
        <Callout tone="red">All members are signed out immediately and nobody can sign in. After 30 days the PRIVEX operator permanently purges every record, including the audit trail. Until then, the operator can restore the workspace.</Callout>
        <Field label={`Type ${slug} to confirm`}><input className="input font-mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></Field>
      </div>
    </Modal>
  );
}
