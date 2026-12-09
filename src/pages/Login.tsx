import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck, Network, Timer, ScrollText, ArrowRight, Info, KeyRound, Eye, EyeOff, CheckCircle2 } from 'lucide-react';
import { Logo } from '../components/layout/Logo';
import { useStore } from '../context/AppStore';
import { ApiError, auth as authApi } from '../api/client';
import { orgApi } from '../api/org';
import { MfaEnrolment } from '../components/auth/MfaEnrolment';
import { Callout, Field } from '../components/common/ui';
import { Magnetic, ParallaxLayer, usePointerParallax } from '../motion';

/** Brand panel + form column shared by sign-in, activation and password reset. */
function AuthLayout({ children }: { children: ReactNode }) {
  // Gentle parallax: the background grid and the feature tiles move a few pixels at different depths.
  const { x, y, bind } = usePointerParallax();
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-ink-border bg-ink-bg p-12 text-ink-text lg:flex lg:flex-col" {...bind}>
        {/* Quiet structural detail: a faint grid, no gradients. */}
        <ParallaxLayer x={x} y={y} depth={-10} className="pointer-events-none absolute -inset-4">
          <svg className="h-full w-full opacity-[0.05]" aria-hidden>
            <defs><pattern id="login-grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="currentColor" /></pattern></defs>
            <rect width="100%" height="100%" fill="url(#login-grid)" />
          </svg>
        </ParallaxLayer>
        <Logo onNav className="relative [--nav-active:var(--ink-text)] [--nav-muted:var(--ink-muted)]" />
        <div className="relative mt-auto max-w-lg">
          <h1 className="text-[36px] font-semibold leading-[1.12] tracking-[-0.03em]">Secure access.<br />Smarter permissions.<br /><span className="text-brand-400 [[data-theme=light]_&]:text-brand-600">Complete visibility.</span></h1>
          <p className="mt-5 text-[14.5px] leading-relaxed text-ink-muted">PRIVEX helps organisations understand, control, monitor and govern access to their databases — from effective-permission visibility to just-in-time access and explainable risk detection.</p>
          <ParallaxLayer x={x} y={y} depth={6} className="mt-10 grid grid-cols-2 gap-4">
            {[
              { i: Network, t: 'Visual permission inheritance' },
              { i: Timer, t: 'Just-in-time temporary access' },
              { i: ShieldCheck, t: 'Explainable risk detection' },
              { i: ScrollText, t: 'Tamper-evident audit trail' },
            ].map((f, i) => (
              <div key={f.t} className="ink-tile float-soft flex items-center gap-3 p-3 text-[13px]" style={{ animationDelay: `${i * -1.6}s` }}>
                <f.i className="h-4 w-4 shrink-0 text-brand-400" /> {f.t}
              </div>
            ))}
          </ParallaxLayer>
        </div>
        <p className="relative mt-12 text-xs text-ink-muted">© PRIVEX · Intelligent Database Access Governance</p>
      </div>

      <div className="flex items-center justify-center bg-canvas p-6 dark:bg-navy-950 sm:p-12">
        <div className="w-full max-w-md">
          <Logo className="mb-10 lg:hidden" />
          {children}
        </div>
      </div>
    </div>
  );
}

function PasswordInput({ value, onChange, autoComplete, label = 'Password' }: { value: string; onChange: (v: string) => void; autoComplete: string; label?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input className="input pr-10" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} aria-label={label} maxLength={256} required />
      <button type="button" className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function Login() {
  const { auth } = useStore();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [canRegister, setCanRegister] = useState(false);
  useEffect(() => {
    document.title = 'Sign in · PRIVEX';
    orgApi.registration().then((r) => setCanRegister(r.enabled), () => setCanRegister(false));
  }, []);

  if (auth.status === 'ready') return <Navigate to="/" replace />;
  if (auth.status === 'second_factor') return <SecondFactor />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await auth.signIn(email.trim(), password);
      setPassword('');
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">Sign in to PRIVEX</h2>
      <p className="mt-1.5 text-sm text-slate-500">Use your PRIVEX account. Sessions end after 30 minutes of inactivity.</p>

      {auth.notice && <Callout className="mt-6" tone="amber" icon={Info}>{auth.notice}</Callout>}
      {error && <Callout className="mt-6" tone="red" icon={Info}>{error}</Callout>}

      <form className="mt-7 space-y-4" onSubmit={submit} noValidate>
        <Field label="Email">
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required maxLength={254} autoFocus />
        </Field>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="label mb-0">Password</span>
            <Link to="/forgot-password" className="link text-[12.5px]">Forgot password?</Link>
          </div>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" />
        </div>
        <Magnetic className="flex w-full" strength={3}>
          <button type="submit" className="btn-primary h-10 w-full text-[14px]" disabled={loading || !email.trim() || !password}>
          {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>Sign in <ArrowRight className="h-4 w-4" /></>}
        </button>
        </Magnetic>
      </form>

      <div className="mt-6 flex gap-2.5 rounded-lg border border-slate-200 bg-white p-3.5 text-[12.5px] text-slate-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400">
        <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
        <span>Members are invited by their organisation's owner or administrator and activate their account with a one-time link. In a demo installation, the generated demo account passwords are in <span className="font-mono">backend/.demo-credentials</span> on the server.</span>
      </div>
      {canRegister && <p className="mt-4 text-center text-[13px] text-slate-500">New to PRIVEX? <Link to="/register" className="link">Create a workspace</Link></p>}
    </AuthLayout>
  );
}

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/** Self-service workspace registration: creates an organisation and signs its owner in. */
export function RegisterPage() {
  const { auth } = useStore();
  const nav = useNavigate();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [f, setF] = useState({ org: '', slug: '', name: '', email: '', password: '', confirm: '' });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    document.title = 'Create a workspace · PRIVEX';
    orgApi.registration().then((r) => setEnabled(r.enabled), () => setEnabled(false));
  }, []);

  if (auth.status === 'ready') return <Navigate to="/" replace />;
  const slug = slugTouched ? f.slug : slugify(f.org);
  const valid = f.org.trim().length >= 2 && /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) && f.name.trim().length >= 2 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim()) && f.password.length >= 12 && f.password === f.confirm;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.confirm) return setError('The passwords do not match.');
    setError(null);
    setLoading(true);
    try {
      await orgApi.register({ organization_name: f.org.trim(), slug, owner_name: f.name.trim(), owner_email: f.email.trim(), password: f.password });
      setF({ ...f, password: '', confirm: '' });
      auth.retry(); // the session cookie is set: load the new workspace
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">Create a PRIVEX workspace</h2>
      <p className="mt-1.5 text-sm text-slate-500">A private workspace for your organisation. You become its owner; nothing in it is visible to other workspaces.</p>
      {enabled === false && <Callout className="mt-6" tone="amber" icon={Info}>Self-service registration is not available on this installation. Ask the PRIVEX operator to create your workspace.</Callout>}
      {error && <Callout className="mt-6" tone="red" icon={Info}>{error}</Callout>}
      {enabled && (
        <form className="mt-7 space-y-4" onSubmit={submit} noValidate>
          <Field label="Organisation name"><input className="input" value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} maxLength={160} required autoFocus /></Field>
          <Field label="Workspace address" hint="Lower-case letters, digits and hyphens.">
            <input className="input font-mono" value={slug} onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: e.target.value.toLowerCase() }); }} maxLength={48} required />
          </Field>
          <Field label="Your name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={160} autoComplete="name" required /></Field>
          <Field label="Work e-mail"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} maxLength={254} autoComplete="username" required /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Password" hint="At least 12 characters."><PasswordInput value={f.password} onChange={(password) => setF({ ...f, password })} autoComplete="new-password" /></Field>
            <Field label="Repeat password"><PasswordInput value={f.confirm} onChange={(confirm) => setF({ ...f, confirm })} autoComplete="new-password" label="Repeat password" /></Field>
          </div>
          <button type="submit" className="btn-primary h-10 w-full text-[14px]" disabled={loading || !valid}>
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>Create workspace <ArrowRight className="h-4 w-4" /></>}
          </button>
        </form>
      )}
      <p className="mt-6 text-[13px] text-slate-500">Already have an account? <Link to="/login" className="link">Sign in</Link></p>
    </AuthLayout>
  );
}

/** Second step of sign-in: authenticator code (or recovery code), or MFA set-up when the organisation requires it. */
function SecondFactor() {
  const { auth } = useStore();
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const enroll = auth.me?.mfa_state === 'enroll';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await authApi.mfaVerify(useRecovery ? { recovery_code: code.trim() } : { code: code.replace(/\s/g, '') });
      auth.retry();
      nav('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'mfa_locked') {
        await auth.signOut();
      }
      setError(err instanceof ApiError ? err.message : 'Verification failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">{enroll ? 'Set up two-factor authentication' : 'Two-factor authentication'}</h2>
      <p className="mt-1.5 text-sm text-slate-500">{enroll ? `${auth.me?.organization.name ?? 'Your organisation'} requires a second factor for every account.` : `Signed in as ${auth.me?.email ?? ''}. Enter the code from your authenticator app.`}</p>
      {error && <Callout className="mt-6" tone="red" icon={Info}>{error}</Callout>}
      {enroll ? (
        <div className="mt-7"><MfaEnrolment onDone={() => { auth.retry(); nav('/', { replace: true }); }} /></div>
      ) : (
        <form className="mt-7 space-y-4" onSubmit={submit} noValidate>
          <Field label={useRecovery ? 'Recovery code' : 'Authentication code'}>
            <input className={useRecovery ? 'input font-mono' : 'input font-mono tracking-[0.3em]'} value={code} onChange={(e) => setCode(e.target.value)} inputMode={useRecovery ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={useRecovery ? 40 : 7} autoFocus />
          </Field>
          <button type="submit" className="btn-primary h-10 w-full text-[14px]" disabled={loading || (useRecovery ? code.trim().length < 10 : code.replace(/\s/g, '').length !== 6)}>
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>Verify <ArrowRight className="h-4 w-4" /></>}
          </button>
          <button type="button" className="link text-[13px]" onClick={() => { setUseRecovery((v) => !v); setCode(''); setError(null); }}>{useRecovery ? 'Use the authenticator app instead' : 'Use a recovery code'}</button>
        </form>
      )}
      <button type="button" className="mt-6 text-[13px] text-slate-500 hover:underline" onClick={() => void auth.signOut()}>Cancel and sign out</button>
    </AuthLayout>
  );
}

/** Activation (new account) and password reset share the same "choose a password" form. */
export function TokenPasswordPage({ mode }: { mode: 'activate' | 'reset' }) {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    document.title = `${mode === 'activate' ? 'Activate account' : 'Reset password'} · PRIVEX`;
    // Remove the one-time token from the address bar and history as soon as it has been read.
    if (token) window.history.replaceState(null, '', window.location.pathname);
  }, [mode, token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('The passwords do not match.');
    setError(null);
    setLoading(true);
    try {
      await (mode === 'activate' ? authApi.activate(token, password) : authApi.reset(token, password));
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">{mode === 'activate' ? 'Activate your account' : 'Choose a new password'}</h2>
      <p className="mt-1.5 text-sm text-slate-500">At least 12 characters. Avoid common passwords and your email name.</p>
      {done ? (
        <div className="mt-7 space-y-4">
          <Callout tone="green" icon={CheckCircle2} title={mode === 'activate' ? 'Account activated' : 'Password changed'}>{mode === 'reset' ? 'All your other sessions were signed out.' : 'You can now sign in.'}</Callout>
          <Link to="/login" className="btn-primary h-10 w-full">Go to sign in</Link>
        </div>
      ) : !token ? (
        <Callout className="mt-7" tone="red" icon={Info}>This link is incomplete. Ask your administrator for a new one.</Callout>
      ) : (
        <form className="mt-7 space-y-4" onSubmit={submit}>
          {error && <Callout tone="red" icon={Info}>{error}</Callout>}
          <Field label="New password"><PasswordInput value={password} onChange={setPassword} autoComplete="new-password" label="New password" /></Field>
          <Field label="Repeat password"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" label="Repeat password" /></Field>
          <button type="submit" className="btn-primary h-10 w-full" disabled={loading || password.length < 12 || !confirm}>{loading ? 'Saving…' : mode === 'activate' ? 'Activate account' : 'Set new password'}</button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    document.title = 'Forgot password · PRIVEX';
  }, []);
  return (
    <AuthLayout>
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">Reset your password</h2>
      <p className="mt-1.5 text-sm text-slate-500">Enter your account email. If an active account exists, a reset link is sent.</p>
      {sent ? (
        <Callout className="mt-7" tone="blue" icon={Info}>{sent}</Callout>
      ) : (
        <form className="mt-7 space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setLoading(true);
          try {
            setSent((await authApi.forgot(email.trim())).status);
          } catch (err) {
            setSent(err instanceof ApiError ? err.message : 'Request failed.');
          } finally {
            setLoading(false);
          }
        }}>
          <Field label="Email"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required maxLength={254} /></Field>
          <button type="submit" className="btn-primary h-10 w-full" disabled={loading || !email.trim()}>Send reset link</button>
        </form>
      )}
      <Link to="/login" className="link mt-6 inline-block text-[13px]">Back to sign in</Link>
    </AuthLayout>
  );
}
