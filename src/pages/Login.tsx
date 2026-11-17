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
      <div className="relative hidden overflow-hidden bg-navy-900 p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: 'radial-gradient(60% 50% at 20% 10%, rgba(59,130,246,.28), transparent 70%), radial-gradient(50% 40% at 90% 90%, rgba(18,183,106,.12), transparent 70%)' }} />
        <svg className="pointer-events-none absolute -right-24 top-24 h-[560px] w-[560px] opacity-[0.07]" viewBox="0 0 200 200" aria-hidden>
          {Array.from({ length: 6 }).map((_, i) => <circle key={i} cx="100" cy="100" r={20 + i * 15} fill="none" stroke="white" />)}
        </svg>
        <Logo light className="relative" />
        <div className="relative mt-auto max-w-lg">
          <h1 className="text-[40px] font-bold leading-[1.1] tracking-tight">Secure access.<br />Smarter permissions.<br /><span className="text-brand-400">Complete visibility.</span></h1>
          <p className="mt-5 text-[15px] leading-relaxed text-slate-300">PRIVEX helps organisations understand, control, monitor and govern access to their databases — from effective-permission visibility to just-in-time access and explainable risk detection.</p>
          <div className="mt-10 grid grid-cols-2 gap-4">
            {[
              { i: Network, t: 'Visual permission inheritance' },
              { i: Timer, t: 'Just-in-time temporary access' },
              { i: ShieldCheck, t: 'Explainable risk detection' },
              { i: ScrollText, t: 'Complete, exportable audit trail' },
            ].map((f) => (
              <div key={f.t} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[13px] text-slate-200">
                <f.i className="h-4 w-4 shrink-0 text-brand-400" /> {f.t}
              </div>
            ))}
          </div>
        </div>
        <p className="relative mt-12 text-xs text-slate-500">© PRIVEX · Intelligent Database Access Governance · Academic prototype</p>
      </div>

      <div className="flex items-center justify-center bg-white p-6 dark:bg-navy-950 sm:p-12">
        <div className="w-full max-w-md">
          <Logo className="mb-10 lg:hidden" />
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Sign in to PRIVEX</h2>
          <p className="mt-1.5 text-sm text-slate-500">Choose a demonstration persona. Authentication is simulated single sign-on.</p>

          <div className="mt-7 space-y-2.5" role="radiogroup" aria-label="Persona">
            {PERSONAS.map((p) => {
              const e = state.employees.find((x) => x.id === p.id)!;
              return (
                <button key={p.id} role="radio" aria-label={`${e.name}, ${e.title}`} aria-checked={persona === p.id} onClick={() => setPersona(p.id)} className={cx('flex w-full items-center gap-3 rounded-xl border p-3.5 text-left transition', persona === p.id ? 'border-brand-500 bg-brand-50/60 ring-4 ring-brand-500/10 dark:bg-brand-500/10' : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20')}>
                  <Avatar name={e.name} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">{e.name}</span>
                    <span className="block truncate text-xs text-slate-500">{e.title} · {p.role}</span>
                  </span>
                  <span className={cx('h-4 w-4 rounded-full border-2', persona === p.id ? 'border-brand-500 bg-brand-500 shadow-[inset_0_0_0_2px_white] dark:shadow-[inset_0_0_0_2px_#101828]' : 'border-slate-300 dark:border-white/20')} />
                </button>
              );
            })}
          </div>

          <button className="btn-primary mt-6 h-11 w-full text-[15px]" onClick={signIn} disabled={loading}>
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>Continue with Veridian SSO <ArrowRight className="h-4 w-4" /></>}
          </button>

          <div className="mt-6 flex gap-2.5 rounded-xl bg-slate-50 p-3.5 text-[12.5px] text-slate-600 dark:bg-white/5 dark:text-slate-400">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
            <span>This is an academic prototype. It uses a fictional organisation and simulated operations — it never connects to or changes a real database.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
