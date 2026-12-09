import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Link2, LogOut, Power, ShieldCheck, UserPlus, Users, Copy, Mail } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { orgApi, type CustomRole } from '../../api/org';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Badge, Callout, Card, Field, LoadFailed, loadErrorMessage, Select } from '../../components/common/ui';
import { Skeleton } from '../../motion';
import { ConfirmDialog, Modal } from '../../components/dialogs/Modal';
import { fmtDateTime } from '../../utils/time';
import { APP_ROLES, ROLE_HINTS, roleLabel, type AppRole } from '../../services/roles';

interface Account {
  id: number;
  employee_id: string;
  name: string;
  email: string;
  app_role: AppRole;
  custom_role_id: number | null;
  is_active: boolean;
  has_password: boolean;
  mfa_enabled: boolean;
  locked_until: string | null;
  last_login_at: string | null;
}
/** A one-time activation link to hand over (from account creation or an invitation). */
interface LinkInfo { name: string; email: string; path: string; expiresHours: number }

/**
 * Members of this organisation and their roles (owners and administrators; the server enforces it).
 * Accounts are created without a password: the person sets one through a one-time activation link
 * that the administrator passes on out of band. The link is shown once and never stored in clear.
 */
export function AccountsAdmin() {
  const { state, auth } = useStore();
  const { toast } = useUi();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleFor, setRoleFor] = useState<Account | null>(null);
  const [link, setLink] = useState<LinkInfo | null>(null);
  const [confirm, setConfirm] = useState<{ a: Account; kind: 'active' | 'sessions' | 'mfa' } | null>(null);
  const isOwner = auth.me?.app_role === 'org_owner';
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [accts, roles] = await Promise.all([api.get<Account[]>('/admin/accounts'), orgApi.roles()]);
      setAccounts(accts);
      setCustomRoles(roles.custom);
      setLoadError(null);
    } catch (e) {
      if (!(e instanceof ApiError && e.isAuth)) setLoadError(loadErrorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async <T,>(fn: () => Promise<T>, ok: (r: T) => void) => {
    setBusy(true);
    try {
      ok(await fn());
    } catch (e) {
      toast('error', 'Not changed', e instanceof ApiError ? e.message : 'Unexpected error.');
    } finally {
      setBusy(false);
      void load();
    }
  };

  const withAccount = useMemo(() => new Set((accounts ?? []).map((a) => a.employee_id)), [accounts]);
  const eligible = state.employees.filter((e) => e.status === 'active' && e.accountType === 'human' && !withAccount.has(e.id));
  const assignable = APP_ROLES.filter((r) => r !== 'org_owner' || isOwner);
  const status = (a: Account) =>
    !a.is_active ? <Badge tone="slate">Disabled</Badge> : !a.has_password ? <Badge tone="amber">Awaiting activation</Badge> : a.locked_until && new Date(a.locked_until) > new Date() ? <Badge tone="red">Locked</Badge> : <Badge tone="green" dot>Active</Badge>;

  return (
    <Card
      className="xl:col-span-2"
      title={<span className="flex items-center gap-2"><Users className="h-4 w-4" /> Members and sign-in accounts</span>}
      subtitle="Who can sign in to this workspace and with which role. Data-owner rights come from database ownership, not from here."
      actions={
        <div className="flex gap-2">
          <button className="btn-secondary btn-sm" onClick={() => setInviteOpen(true)}><Mail className="h-3.5 w-3.5" /> Invite</button>
          <button className="btn-secondary btn-sm" onClick={() => setCreateOpen(true)} disabled={!eligible.length} title={eligible.length ? 'Create an account for someone already in the directory' : 'Everyone in the directory already has an account'}><UserPlus className="h-3.5 w-3.5" /> From directory</button>
        </div>
      }
      pad={false}
    >
      {loadError ? (
        <LoadFailed what="Accounts" message={loadError} onRetry={load} />
      ) : !accounts ? (
        <div className="space-y-3 p-5" aria-busy="true"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-[0.08em] text-slate-400">
              <tr className="border-b border-slate-100 dark:border-white/[0.06]"><th className="px-5 py-2.5 font-medium">Person</th><th className="px-3 py-2.5 font-medium">Role</th><th className="px-3 py-2.5 font-medium">Status</th><th className="px-3 py-2.5 font-medium">Last sign-in</th><th className="px-5 py-2.5 text-right font-medium">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {accounts.map((a) => {
                const self = a.employee_id === auth.me?.employee_id;
                const ownerLocked = a.app_role === 'org_owner' && !isOwner;
                const custom = customRoles.find((r) => r.id === a.custom_role_id);
                return (
                  <tr key={a.id}>
                    <td className="px-5 py-2.5"><span className="block font-medium text-slate-900 dark:text-white">{a.name}{self && <span className="ml-1.5 text-[11px] font-normal text-slate-400">(you)</span>}</span><span className="text-[12px] text-slate-500">{a.email}</span></td>
                    <td className="px-3 py-2.5">
                      <Badge tone={a.app_role === 'employee' ? 'slate' : 'violet'}>{roleLabel(a.app_role)}</Badge>
                      {custom && <span className="ml-1.5"><Badge tone="slate">+ {custom.name}</Badge></span>}
                      {a.mfa_enabled && <span className="ml-1.5"><Badge tone="green">2FA</Badge></span>}
                    </td>
                    <td className="px-3 py-2.5">{status(a)}</td>
                    <td className="px-3 py-2.5 text-slate-500">{a.last_login_at ? fmtDateTime(a.last_login_at) : '—'}</td>
                    <td className="px-5 py-2.5">
                      <div className="flex justify-end gap-1.5">
                        {!a.has_password && a.is_active && <button className="btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.post<{ account: Account; activation_path: string; expires_hours: number }>(`/admin/accounts/${a.id}/activation-link`), (r) => setLink({ name: r.account.name, email: r.account.email, path: r.activation_path, expiresHours: r.expires_hours }))} title="Issue a new activation link"><Link2 className="h-3.5 w-3.5" /> Link</button>}
                        <button className="btn-ghost btn-sm" disabled={busy || self || ownerLocked} onClick={() => setRoleFor(a)} title={self ? 'You cannot change your own role' : ownerLocked ? 'Only an owner can change an owner' : undefined}><ShieldCheck className="h-3.5 w-3.5" /> Role</button>
                        <button className="btn-ghost btn-sm" disabled={busy || self || ownerLocked} onClick={() => setConfirm({ a, kind: 'active' })}><Power className="h-3.5 w-3.5" /> {a.is_active ? 'Disable' : 'Enable'}</button>
                        {a.mfa_enabled && <button className="btn-ghost btn-sm" disabled={busy || self || ownerLocked} onClick={() => setConfirm({ a, kind: 'mfa' })} title="Lost device: remove their second factor">Reset 2FA</button>}
                        <button className="btn-ghost btn-sm" disabled={busy || self} onClick={() => setConfirm({ a, kind: 'sessions' })}><LogOut className="h-3.5 w-3.5" /> Sign out</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {createOpen && <CreateAccount eligible={eligible} roles={assignable} busy={busy} onClose={() => setCreateOpen(false)} onCreate={(employee_id, app_role) => act(() => api.post<{ account: Account; activation_path: string; expires_hours: number }>('/admin/accounts', { employee_id, app_role }), (r) => { setCreateOpen(false); setLink({ name: r.account.name, email: r.account.email, path: r.activation_path, expiresHours: r.expires_hours }); })} />}
      {inviteOpen && <InviteMember roles={assignable} busy={busy} onClose={() => setInviteOpen(false)} onInvite={(body) => act(() => orgApi.invite(body), (r) => { setInviteOpen(false); setLink({ name: r.member.name, email: r.member.email, path: r.activationPath, expiresHours: r.expiresHours }); })} />}
      {roleFor && <RoleDialog account={roleFor} roles={assignable} customRoles={customRoles} busy={busy} onClose={() => setRoleFor(null)} onSave={(app_role, custom_role_id) => act(() => api.put(`/admin/accounts/${roleFor.id}/role`, { app_role, custom_role_id }), () => { setRoleFor(null); toast('success', 'Role updated', 'Their sessions ended so the new role applies at once.'); })} />}
      {link && <LinkDialog info={link} onClose={() => setLink(null)} />}
      {confirm && (
        <ConfirmDialog
          open
          danger
          onClose={() => setConfirm(null)}
          title={confirm.kind === 'active' ? `${confirm.a.is_active ? 'Disable' : 'Enable'} ${confirm.a.name}'s sign-in?` : confirm.kind === 'mfa' ? `Reset ${confirm.a.name}'s two-factor authentication?` : `Sign ${confirm.a.name} out everywhere?`}
          body={confirm.kind === 'mfa' ? 'Use this only after confirming their identity, for a lost or replaced device. Their sessions end and they set up a new authenticator at the next sign-in if your organisation requires it.' : confirm.kind === 'active' ? (confirm.a.is_active ? 'Their sessions end immediately and they cannot sign in until re-enabled. Their database access is unchanged: use the Leaver workflow for that.' : 'They can sign in again with their existing password.') : 'Every active session of this account ends now.'}
          confirmLabel="Confirm"
          onConfirm={() => {
            const { a, kind } = confirm;
            void act(
              () => (kind === 'active' ? api.put(`/admin/accounts/${a.id}/active`, { is_active: !a.is_active }) : kind === 'mfa' ? api.post(`/admin/accounts/${a.id}/mfa/reset`) : api.post(`/admin/accounts/${a.id}/revoke-sessions`)),
              () => toast('success', 'Account updated', 'The change is recorded in the audit trail.'),
            );
          }}
        />
      )}
    </Card>
  );
}

function RoleSelect({ value, roles, onChange }: { value: AppRole; roles: AppRole[]; onChange: (r: AppRole) => void }) {
  return (
    <Field label="Role" hint={ROLE_HINTS[value]}>
      <Select value={value} onChange={(e) => onChange(e.target.value as AppRole)}>
        {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
      </Select>
    </Field>
  );
}

function CreateAccount({ eligible, roles, busy, onClose, onCreate }: { eligible: { id: string; name: string; title: string; email: string }[]; roles: AppRole[]; busy: boolean; onClose: () => void; onCreate: (employeeId: string, role: AppRole) => void }) {
  const [emp, setEmp] = useState('');
  const [role, setRole] = useState<AppRole>('employee');
  return (
    <Modal open size="sm" onClose={onClose} title="New sign-in account" subtitle="For an existing person in the directory. No password is set here." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!emp || busy} onClick={() => onCreate(emp, role)}>Create and get activation link</button></>}>
      <div className="space-y-4">
        <Field label="Person" required>
          <Select value={emp} onChange={(e) => setEmp(e.target.value)}>
            <option value="">Select person…</option>
            {eligible.map((e) => <option key={e.id} value={e.id}>{e.name} — {e.title} ({e.email})</option>)}
          </Select>
        </Field>
        <RoleSelect value={role} roles={roles} onChange={setRole} />
      </div>
    </Modal>
  );
}

function InviteMember({ roles, busy, onClose, onInvite }: { roles: AppRole[]; busy: boolean; onClose: () => void; onInvite: (body: { name: string; email: string; app_role: AppRole; title: string }) => void }) {
  const [f, setF] = useState({ name: '', email: '', title: '', app_role: 'employee' as AppRole });
  const valid = f.name.trim().length >= 2 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim());
  return (
    <Modal open size="sm" onClose={onClose} title="Invite a member" subtitle="Adds the person to your directory and creates their account. You receive a one-time activation link to send them." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!valid || busy} onClick={() => onInvite({ ...f, name: f.name.trim(), email: f.email.trim() })}>Invite and get link</button></>}>
      <div className="space-y-4">
        <Field label="Full name" required><input className="input" value={f.name} maxLength={160} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Work e-mail" required><input className="input" type="email" value={f.email} maxLength={254} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Job title"><input className="input" value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <RoleSelect value={f.app_role} roles={roles} onChange={(app_role) => setF({ ...f, app_role })} />
      </div>
    </Modal>
  );
}

function RoleDialog({ account, roles, customRoles, busy, onClose, onSave }: { account: Account; roles: AppRole[]; customRoles: CustomRole[]; busy: boolean; onClose: () => void; onSave: (role: AppRole, customRoleId: number | null) => void }) {
  const [role, setRole] = useState<AppRole>(account.app_role);
  const [custom, setCustom] = useState<string>(account.custom_role_id ? String(account.custom_role_id) : '');
  const changed = role !== account.app_role || (custom ? Number(custom) : null) !== account.custom_role_id;
  return (
    <Modal open size="sm" onClose={onClose} title={`Role of ${account.name}`} subtitle="The change ends their sessions; it applies when they sign in again." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!changed || busy} onClick={() => onSave(role, custom ? Number(custom) : null)}>Save role</button></>}>
      <div className="space-y-4">
        <RoleSelect value={role} roles={roles.includes(account.app_role) ? roles : [account.app_role, ...roles]} onChange={setRole} />
        <Field label="Additional custom role" hint={customRoles.length ? 'Its permissions are added to the role above.' : 'No custom roles defined yet (see Organisation).'}>
          <Select value={custom} onChange={(e) => setCustom(e.target.value)} disabled={!customRoles.length}>
            <option value="">None</option>
            {customRoles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </Field>
        {(role === 'org_owner' || role === 'governance_admin') && <Callout tone="amber">Owners and administrators can approve any access, manage members and change connectors.</Callout>}
      </div>
    </Modal>
  );
}

function LinkDialog({ info, onClose }: { info: LinkInfo; onClose: () => void }) {
  const { toast } = useUi();
  const url = `${window.location.origin}${info.path}`;
  return (
    <Modal open size="md" onClose={onClose} title="One-time activation link" subtitle={`${info.name} · ${info.email}`} footer={<button className="btn-primary" onClick={onClose}>Done</button>}>
      <div className="space-y-3">
        <Callout tone="amber" icon={KeyRound}>Give this link to {info.name.split(' ')[0]} through a trusted channel. It is shown only now, works once, and expires in {info.expiresHours} hours. Anyone with the link can set this account's password.</Callout>
        <div className="flex items-center gap-2">
          <input className="input font-mono text-[12px]" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Activation link" />
          <button className="btn-secondary" onClick={() => { void navigator.clipboard?.writeText(url).then(() => toast('success', 'Link copied'), () => toast('error', 'Copy failed', 'Select the link and copy it manually.')); }}><Copy className="h-4 w-4" /> Copy</button>
        </div>
      </div>
    </Modal>
  );
}
