import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Network, Timer, ScrollText, ArrowRight, Info } from 'lucide-react';
import { Logo } from '../components/layout/Logo';
import { useStore } from '../context/AppStore';
import { Avatar } from '../components/common/ui';
import { cx } from '../utils/format';

const SESSION_KEY = 'privex.session';

export function hasSession(): boolean {
  try {
    return localStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return true;
  }
}

export function clearSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

const PERSONAS = [
  { id: 'E001', role: 'Governance administrator — full access to every module' },
  { id: 'E010', role: 'Data owner & approver for Finance databases' },
  { id: 'E013', role: 'Data owner & approver for HR & Payroll' },
  { id: 'E003', role: 'Employee — requests access, sees own permissions' },
];

export function Login() {
  const { state, actions } = useStore();
  const nav = useNavigate();
  const [persona, setPersona] = useState(state.currentUserId);
  useEffect(() => {
    document.title = 'Sign in · PRIVEX';
  }, []);
  const [loading, setLoading] = useState(false);

  const signIn = () => {
    setLoading(true);
    setTimeout(() => {
      try { localStorage.setItem(SESSION_KEY, '1'); } catch { /* ignore */ }
      if (persona !== state.currentUserId) actions.setCurrentUser(persona);
      nav('/', { replace: true });
    }, 650);
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-ink-border bg-ink-bg p-12 text-ink-text lg:flex lg:flex-col">
        {/* Quiet structural detail: a faint grid, no gradients. */}
        <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.05]" aria-hidden>
          <defs><pattern id="login-grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="currentColor" /></pattern></defs>
          <rect width="100%" height="100%" fill="url(#login-grid)" />
        </svg>
        <Logo onNav className="relative [--nav-active:var(--ink-text)] [--nav-muted:var(--ink-muted)]" />
        <div className="relative mt-auto max-w-lg">
          <h1 className="text-[36px] font-semibold leading-[1.12] tracking-[-0.03em]">Secure access.<br />Smarter permissions.<br /><span className="text-brand-400 [[data-theme=light]_&]:text-brand-600">Complete visibility.</span></h1>
          <p className="mt-5 text-[14.5px] leading-relaxed text-ink-muted">PRIVEX helps organisations understand, control, monitor and govern access to their databases — from effective-permission visibility to just-in-time access and explainable risk detection.</p>
          <div className="mt-10 grid grid-cols-2 gap-4">
            {[
              { i: Network, t: 'Visual permission inheritance' },
              { i: Timer, t: 'Just-in-time temporary access' },
              { i: ShieldCheck, t: 'Explainable risk detection' },
              { i: ScrollText, t: 'Complete, exportable audit trail' },
            ].map((f) => (
              <div key={f.t} className="ink-tile flex items-center gap-3 p-3 text-[13px]">
                <f.i className="h-4 w-4 shrink-0 text-brand-400" /> {f.t}
              </div>
            ))}
          </div>
        </div>
        <p className="relative mt-12 text-xs text-ink-muted">© PRIVEX · Intelligent Database Access Governance · Academic prototype</p>
      </div>

      <div className="flex items-center justify-center bg-canvas p-6 dark:bg-navy-950 sm:p-12">
        <div className="w-full max-w-md">
          <Logo className="mb-10 lg:hidden" />
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">Sign in to PRIVEX</h2>
          <p className="mt-1.5 text-sm text-slate-500">Choose a demonstration persona. Authentication is simulated single sign-on.</p>

          <div className="mt-7 space-y-2.5" role="radiogroup" aria-label="Persona">
            {PERSONAS.map((p) => {
              const e = state.employees.find((x) => x.id === p.id)!;
              return (
                <button key={p.id} role="radio" aria-label={`${e.name}, ${e.title}`} aria-checked={persona === p.id} onClick={() => setPersona(p.id)} className={cx('flex w-full items-center gap-3 rounded-lg border p-3 text-left transition duration-150', persona === p.id ? 'border-brand-600 bg-white ring-[3px] ring-brand-600/10 dark:border-brand-400 dark:bg-brand-500/10 dark:ring-brand-400/15' : 'border-slate-200 bg-white hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.02] dark:hover:border-white/20')}>
                  <Avatar name={e.name} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">{e.name}</span>
                    <span className="block text-xs text-slate-500">{e.title} · {p.role}</span>
                  </span>
                  <span className={cx('h-4 w-4 rounded-full border-2', persona === p.id ? 'border-brand-600 bg-brand-600 shadow-[inset_0_0_0_2px_white] dark:border-brand-400 dark:bg-brand-400 dark:shadow-[inset_0_0_0_2px_#111A22]' : 'border-slate-300 dark:border-white/20')} />
                </button>
              );
            })}
          </div>

          <button className="btn-primary mt-6 h-10 w-full text-[14px]" onClick={signIn} disabled={loading}>
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>Continue with Veridian SSO <ArrowRight className="h-4 w-4" /></>}
          </button>

          <div className="mt-6 flex gap-2.5 rounded-lg border border-slate-200 bg-white p-3.5 text-[12.5px] text-slate-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <span>This is an academic prototype. It uses a fictional organisation and simulated operations — it never connects to or changes a real database.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
