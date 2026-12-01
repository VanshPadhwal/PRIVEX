import { useState } from 'react';
import { Copy, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { ApiError, auth as authApi } from '../../api/client';
import { Callout, Field } from '../common/ui';

/** One-time recovery codes, shown once after enrolment or regeneration. */
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <Callout tone="amber" icon={KeyRound}>Save these recovery codes somewhere safe, such as a password manager. Each works once if you lose your authenticator. They are shown only now.</Callout>
      <ol className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[13px] dark:border-white/10 dark:bg-white/[0.03]">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ol>
      <button type="button" className="btn-secondary btn-sm" onClick={() => { void navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true)); }}><Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy codes'}</button>
    </div>
  );
}

/**
 * TOTP enrolment: generate a secret on the server, add it to an authenticator app, confirm a code.
 * The secret is shown once; afterwards only the server holds it (encrypted).
 */
export function MfaEnrolment({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (codes) {
    return (
      <div className="space-y-4">
        <Callout tone="green" icon={ShieldCheck}>Two-factor authentication is on.</Callout>
        <RecoveryCodes codes={codes} />
        <button type="button" className="btn-primary" onClick={onDone}>I have saved my recovery codes</button>
      </div>
    );
  }
  if (!setup) {
    return (
      <div className="space-y-3">
        {error && <Callout tone="red">{error}</Callout>}
        <p className="text-[13px] text-slate-600 dark:text-slate-300">You need an authenticator app that supports time-based codes (TOTP), for example a password manager or an authenticator app on your phone.</p>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void run(async () => setSetup(await authApi.mfaSetup()))}><Smartphone className="h-4 w-4" /> Set up authenticator</button>
      </div>
    );
  }
  const grouped = setup.secret.match(/.{1,4}/g)?.join(' ') ?? setup.secret;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => setCodes((await authApi.mfaEnable(code.replace(/\s/g, ''))).recoveryCodes)); }}>
      {error && <Callout tone="red">{error}</Callout>}
      <ol className="list-decimal space-y-2 pl-5 text-[13px] text-slate-600 dark:text-slate-300">
        <li>In your authenticator app, add an account by entering this setup key (time-based):
          <span className="mt-1.5 flex items-center gap-2">
            <code className="rounded bg-slate-100 px-2 py-1 font-mono text-[13px] tracking-wider text-slate-900 dark:bg-white/10 dark:text-white">{grouped}</code>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void navigator.clipboard?.writeText(setup.secret)}><Copy className="h-3.5 w-3.5" /> Copy</button>
          </span>
          <a className="link mt-1 inline-block text-[12.5px]" href={setup.otpauthUri}>Or open it in an authenticator app on this device</a>
        </li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <Field label="Code"><input className="input w-40 font-mono tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} autoFocus /></Field>
      <button type="submit" className="btn-primary" disabled={busy || code.replace(/\s/g, '').length !== 6}>Turn on two-factor authentication</button>
    </form>
  );
}
