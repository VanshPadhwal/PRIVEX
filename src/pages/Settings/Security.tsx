import { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Laptop, History, ShieldCheck, ShieldOff, RefreshCw } from 'lucide-react';
import { ApiError, auth as authApi, type SessionInfo } from '../../api/client';
import { useUi } from '../../context/UiContext';
import { Badge, Callout, Card, Field, LoadFailed, loadErrorMessage } from '../../components/common/ui';
import { Skeleton } from '../../motion';
import { Modal } from '../../components/dialogs/Modal';
import { MfaEnrolment, RecoveryCodes } from '../../components/auth/MfaEnrolment';
import { fmtDateTime } from '../../utils/time';

type MfaStatus = Awaited<ReturnType<typeof authApi.mfaStatus>>;

const device = (ua: string) => {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ua ? 'Other client' : 'Unknown client';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
};

/** The signed-in person's own sign-in security: second factor, active sessions, recent sign-ins. */
export function SecuritySettings() {
  const { toast } = useUi();
  const [mfa, setMfa] = useState<MfaStatus | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [history, setHistory] = useState<{ at: string; ip: string | null; success: boolean }[]>([]);
  const [dialog, setDialog] = useState<'enrol' | 'disable' | 'codes' | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, s, h] = await Promise.all([authApi.mfaStatus(), authApi.sessions(), authApi.loginHistory()]);
      setMfa(m);
      setSessions(s);
      setHistory(h.slice(0, 8));
      setLoadError(null);
    } catch (e) {
      if (!(e instanceof ApiError && e.isAuth)) setLoadError(loadErrorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const endSession = async (id: number) => {
    try {
      await authApi.endSession(id);
      toast('success', 'Session ended');
      void load();
    } catch (e) {
      toast('error', 'Not ended', e instanceof ApiError ? e.message : undefined);
    }
  };

  return (
    <Card className="xl:col-span-2" title={<span className="flex items-center gap-2"><Fingerprint className="h-4 w-4" /> Sign-in security</span>} subtitle="Your second factor, the devices signed in to your account and your recent sign-ins.">
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3">
          <p className="text-[13px] font-medium text-slate-900 dark:text-white">Two-factor authentication</p>
          {loadError ? <LoadFailed what="Sign-in security" message={loadError} onRetry={load} /> : !mfa ? <div className="space-y-3" aria-busy="true"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /></div> : mfa.enabled ? (
            <>
              <p className="flex items-center gap-2 text-[13px]"><Badge tone="green" dot>On</Badge> since {mfa.enabledAt ? fmtDateTime(mfa.enabledAt) : '—'}</p>
              <p className="text-[12.5px] text-slate-500">{mfa.recoveryCodesLeft} unused recovery code{mfa.recoveryCodesLeft === 1 ? '' : 's'}.</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-secondary btn-sm" onClick={() => setDialog('codes')}><RefreshCw className="h-3.5 w-3.5" /> New recovery codes</button>
                {!mfa.requiredByOrganisation && <button className="btn-ghost btn-sm" onClick={() => setDialog('disable')}><ShieldOff className="h-3.5 w-3.5" /> Turn off</button>}
              </div>
              {mfa.requiredByOrganisation && <p className="text-[12px] text-slate-500">Required by your organisation.</p>}
            </>
          ) : (
            <>
              <p className="text-[13px]"><Badge tone="amber">Off</Badge></p>
              <p className="text-[12.5px] text-slate-500">Protect your account with a code from an authenticator app in addition to your password.</p>
              <button className="btn-primary btn-sm" onClick={() => setDialog('enrol')}><ShieldCheck className="h-3.5 w-3.5" /> Turn on</button>
            </>
          )}
        </div>
        <div className="space-y-2 lg:col-span-2">
          <p className="flex items-center gap-2 text-[13px] font-medium text-slate-900 dark:text-white"><Laptop className="h-4 w-4 text-slate-400" /> Active sessions</p>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100 dark:divide-white/[0.06] dark:border-white/[0.06]">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                <span className="min-w-[12rem] flex-1">
                  <span className="block font-medium text-slate-900 dark:text-white">{device(s.userAgent)} {s.current && <Badge tone="green">This session</Badge>}</span>
                  <span className="block text-[12px] text-slate-500">{s.ip ?? 'unknown address'} · active {fmtDateTime(s.lastSeenAt)} · started {fmtDateTime(s.createdAt)}</span>
                </span>
                {!s.current && <button className="btn-ghost btn-sm" onClick={() => void endSession(s.id)}>End</button>}
              </li>
            ))}
            {!sessions.length && <li className="px-3 py-2 text-[13px] text-slate-500">No active sessions.</li>}
          </ul>
          <p className="flex items-center gap-2 pt-2 text-[13px] font-medium text-slate-900 dark:text-white"><History className="h-4 w-4 text-slate-400" /> Recent sign-in attempts</p>
          <ul className="space-y-1 text-[12.5px]">
            {history.map((h, i) => (
              <li key={i} className="flex gap-2">{h.success ? <Badge tone="green">Success</Badge> : <Badge tone="red">Failed</Badge>}<span className="text-slate-500">{fmtDateTime(h.at)} · {h.ip ?? 'unknown address'}</span></li>
            ))}
            {!history.length && <li className="text-slate-500">None recorded.</li>}
          </ul>
        </div>
      </div>

      {dialog === 'enrol' && (
        <Modal open size="md" onClose={() => { setDialog(null); void load(); }} title="Turn on two-factor authentication" subtitle="Other sessions of your account end once it is on.">
          <MfaEnrolment onDone={() => { setDialog(null); toast('success', 'Two-factor authentication is on'); void load(); }} />
        </Modal>
      )}
      {dialog === 'disable' && <DisableDialog onClose={() => { setDialog(null); void load(); }} />}
      {dialog === 'codes' && <CodesDialog onClose={() => { setDialog(null); void load(); }} />}
    </Card>
  );
}

function DisableDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useUi();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try {
      await authApi.mfaDisable(password, code.replace(/\s/g, ''));
      toast('success', 'Two-factor authentication is off');
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Not changed.');
    }
  };
  return (
    <Modal open size="sm" onClose={onClose} title="Turn off two-factor authentication?" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-danger" disabled={!password || code.replace(/\s/g, '').length !== 6} onClick={() => void submit()}>Turn off</button></>}>
      <div className="space-y-3">
        {error && <Callout tone="red">{error}</Callout>}
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Field label="Current authenticator code"><input className="input w-40 font-mono" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function CodesDialog({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try {
      setCodes((await authApi.mfaRecoveryCodes(code.replace(/\s/g, ''))).recoveryCodes);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Not changed.');
    }
  };
  return (
    <Modal open size="sm" onClose={onClose} title="New recovery codes" subtitle="Your previous recovery codes stop working." footer={codes ? <button className="btn-primary" onClick={onClose}>Done</button> : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={code.replace(/\s/g, '').length !== 6} onClick={() => void submit()}>Generate</button></>}>
      {codes ? <RecoveryCodes codes={codes} /> : (
        <div className="space-y-3">
          {error && <Callout tone="red">{error}</Callout>}
          <Field label="Current authenticator code"><input className="input w-40 font-mono" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        </div>
      )}
    </Modal>
  );
}
