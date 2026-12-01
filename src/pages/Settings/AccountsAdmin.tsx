import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Link2, LogOut, Power, ShieldCheck, UserPlus, Users, Copy } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Badge, Callout, Card, Field, Select } from '../../components/common/ui';
import { ConfirmDialog, Modal } from '../../components/dialogs/Modal';
import { fmtDateTime } from '../../utils/time';

interface Account {
  id: number;
  employee_id: string;
  name: string;
  email: string;
  app_role: 'governance_admin' | 'employee';
  is_active: boolean;
  has_password: boolean;
  locked_until: string | null;
  last_login_at: string | null;
}
interface Created { account: Account; activation_path: string; expires_hours: number }

/**
 * Sign-in account administration (governance administrators only; the server enforces it).
 * Accounts are created without a password: the person sets one through a one-time activation link
 * that the administrator passes on out of band. The link is shown once and never stored in clear.
 */
export function AccountsAdmin() {
  const { state, auth } = useStore();
  const { toast } = useUi();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [link, setLink] = useState<Created | null>(null);
  const [confirm, setConfirm] = useState<{ a: Account; kind: 'role' | 'active' | 'sessions' } | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await api.get<Account[]>('/admin/accounts'));
    } catch (e) {
      if (!(e instanceof ApiError && e.isAuth)) toast('error', 'Could not load accounts', e instanceof ApiError ? e.message : undefined);
    }
  }, [toast]);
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
  const status = (a: Account) =>
    !a.is_active ? <Badge tone="slate">Disabled</Badge> : !a.has_password ? <Badge tone="amber">Awaiting activation</Badge> : a.locked_until && new Date(a.locked_until) > new Date() ? <Badge tone="red">Locked</Badge> : <Badge tone="green" dot>Active</Badge>;

  return (
    <Card
      className="xl:col-span-2"
      title={<span className="flex items-center gap-2"><Users className="h-4 w-4" /> Sign-in accounts</span>}
      subtitle="Who can sign in to PRIVEX and with which application role. Data-owner rights come from database ownership, not from here."
      actions={<button className="btn-secondary btn-sm" onClick={() => setCreateOpen(true)} disabled={!eligible.length}><UserPlus className="h-3.5 w-3.5" /> New account</button>}
      pad={false}
    >
      {!accounts ? (
        <p className="p-5 text-sm text-slate-500">Loading…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-[0.08em] text-slate-400">
              <tr className="border-b border-slate-100 dark:border-white/[0.06]"><th className="px-5 py-2.5 font-medium">Person</th><th className="px-3 py-2.5 font-medium">Role</th><th className="px-3 py-2.5 font-medium">Status</th><th className="px-3 py-2.5 font-medium">Last sign-in</th><th className="px-5 py-2.5 text-right font-medium">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {accounts.map((a) => {
                const self = a.employee_id === auth.me?.employee_id;
                return (
                  <tr key={a.id}>
                    <td className="px-5 py-2.5"><span className="block font-medium text-slate-900 dark:text-white">{a.name}{self && <span className="ml-1.5 text-[11px] font-normal text-slate-400">(you)</span>}</span><span className="text-[12px] text-slate-500">{a.email}</span></td>
                    <td className="px-3 py-2.5">{a.app_role === 'governance_admin' ? <Badge tone="violet">Administrator</Badge> : <Badge tone="slate">Employee</Badge>}</td>
                    <td className="px-3 py-2.5">{status(a)}</td>
                    <td className="px-3 py-2.5 text-slate-500">{a.last_login_at ? fmtDateTime(a.last_login_at) : '—'}</td>
                    <td className="px-5 py-2.5">
                      <div className="flex justify-end gap-1.5">
                        {!a.has_password && a.is_active && <button className="btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.post<Created>(`/admin/accounts/${a.id}/activation-link`), setLink)} title="Issue a new activation link"><Link2 className="h-3.5 w-3.5" /> Link</button>}
                        <button className="btn-ghost btn-sm" disabled={busy || self} onClick={() => setConfirm({ a, kind: 'role' })} title={self ? 'You cannot change your own role' : undefined}><ShieldCheck className="h-3.5 w-3.5" /> {a.app_role === 'governance_admin' ? 'Make employee' : 'Make admin'}</button>
                        <button className="btn-ghost btn-sm" disabled={busy || self} onClick={() => setConfirm({ a, kind: 'active' })}><Power className="h-3.5 w-3.5" /> {a.is_active ? 'Disable' : 'Enable'}</button>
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

      {createOpen && <CreateAccount eligible={eligible} busy={busy} onClose={() => setCreateOpen(false)} onCreate={(employee_id, app_role) => act(() => api.post<Created>('/admin/accounts', { employee_id, app_role }), (r) => { setCreateOpen(false); setLink(r); })} />}
      {link && <LinkDialog created={link} onClose={() => setLink(null)} />}
      {confirm && (
        <ConfirmDialog
          open
          danger={confirm.kind !== 'role' || confirm.a.app_role === 'employee'}
          onClose={() => setConfirm(null)}
          title={confirm.kind === 'role' ? (confirm.a.app_role === 'governance_admin' ? `Make ${confirm.a.name} an employee?` : `Make ${confirm.a.name} a governance administrator?`) : confirm.kind === 'active' ? `${confirm.a.is_active ? 'Disable' : 'Enable'} ${confirm.a.name}'s sign-in?` : `Sign ${confirm.a.name} out everywhere?`}
          body={confirm.kind === 'role' ? (confirm.a.app_role === 'governance_admin' ? 'They lose administrator rights immediately. The last administrator cannot be demoted.' : 'Administrators can approve any request, change memberships, remediate risks and manage accounts and connectors.') : confirm.kind === 'active' ? (confirm.a.is_active ? 'Their sessions end immediately and they cannot sign in until re-enabled.' : 'They can sign in again with their existing password.') : 'Every active session of this account ends now.'}
          confirmLabel="Confirm"
          onConfirm={() => {
            const { a, kind } = confirm;
            void act(
              () => (kind === 'role' ? api.put(`/admin/accounts/${a.id}/role`, { app_role: a.app_role === 'governance_admin' ? 'employee' : 'governance_admin' }) : kind === 'active' ? api.put(`/admin/accounts/${a.id}/active`, { is_active: !a.is_active }) : api.post(`/admin/accounts/${a.id}/revoke-sessions`)),
              () => toast('success', 'Account updated', 'The change is recorded in the audit trail.'),
            );
          }}
        />
      )}
    </Card>
  );
}

function CreateAccount({ eligible, busy, onClose, onCreate }: { eligible: { id: string; name: string; title: string; email: string }[]; busy: boolean; onClose: () => void; onCreate: (employeeId: string, role: 'employee' | 'governance_admin') => void }) {
  const [emp, setEmp] = useState('');
  const [role, setRole] = useState<'employee' | 'governance_admin'>('employee');
  return (
    <Modal open size="sm" onClose={onClose} title="New sign-in account" subtitle="For an existing person in the directory. No password is set here." footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!emp || busy} onClick={() => onCreate(emp, role)}>Create and get activation link</button></>}>
      <div className="space-y-4">
        <Field label="Person" required>
          <Select value={emp} onChange={(e) => setEmp(e.target.value)}>
            <option value="">Select person…</option>
            {eligible.map((e) => <option key={e.id} value={e.id}>{e.name} — {e.title} ({e.email})</option>)}
          </Select>
        </Field>
        <Field label="Application role">
          <Select value={role} onChange={(e) => setRole(e.target.value as 'employee' | 'governance_admin')}>
            <option value="employee">Employee</option>
            <option value="governance_admin">Governance administrator</option>
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

function LinkDialog({ created, onClose }: { created: Created; onClose: () => void }) {
  const { toast } = useUi();
  const url = `${window.location.origin}${created.activation_path}`;
  return (
    <Modal open size="md" onClose={onClose} title="One-time activation link" subtitle={`${created.account.name} · ${created.account.email}`} footer={<button className="btn-primary" onClick={onClose}>Done</button>}>
      <div className="space-y-3">
        <Callout tone="amber" icon={KeyRound}>Give this link to {created.account.name.split(' ')[0]} through a trusted channel. It is shown only now, works once, and expires in {created.expires_hours} hours. Anyone with the link can set this account's password.</Callout>
        <div className="flex items-center gap-2">
          <input className="input font-mono text-[12px]" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Activation link" />
          <button className="btn-secondary" onClick={() => { void navigator.clipboard?.writeText(url).then(() => toast('success', 'Link copied'), () => toast('error', 'Copy failed', 'Select the link and copy it manually.')); }}><Copy className="h-4 w-4" /> Copy</button>
        </div>
      </div>
    </Modal>
  );
}
