import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';

type Theme = 'light' | 'dark';
type ToastKind = 'success' | 'error' | 'info' | 'warning';
interface Toast { id: number; kind: ToastKind; title: string; body?: string }

interface UiValue {
  theme: Theme;
  toggleTheme: () => void;
  toast: (kind: ToastKind, title: string, body?: string) => void;
  assistantOpen: boolean;
  setAssistantOpen: (v: boolean) => void;
}

const UiContext = createContext<UiValue | null>(null);

function initialTheme(): Theme {
  try {
    const t = localStorage.getItem('privex.theme');
    if (t === 'dark' || t === 'light') return t;
  } catch { /* ignore */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

let toastSeq = 0;

export function UiProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [assistantOpen, setAssistantOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('privex.theme', theme); } catch { /* ignore */ }
  }, [theme]);

  const toast = useCallback((kind: ToastKind, title: string, body?: string) => {
    const id = ++toastSeq;
    setToasts((t) => [...t, { id, kind, title, body }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const value = useMemo(() => ({ theme, toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), toast, assistantOpen, setAssistantOpen }), [theme, toast, assistantOpen]);

  const icon = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
  const color = { success: 'text-success-500', error: 'text-critical-500', info: 'text-brand-500', warning: 'text-warning-500' };

  return (
    <UiContext.Provider value={value}>
      {children}
      <div className="fixed bottom-4 right-4 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => {
          const Icon = icon[t.kind];
          return (
            <div key={t.id} className="flex animate-slideUp items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-pop dark:border-white/10 dark:bg-navy-800">
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color[t.kind]}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.title}</p>
                {t.body && <p className="mt-0.5 text-[13px] text-slate-600 dark:text-slate-300">{t.body}</p>}
              </div>
              <button onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} className="text-slate-400 hover:text-slate-600" aria-label="Dismiss">
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </UiContext.Provider>
  );
}

export function useUi(): UiValue {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error('useUi must be used within UiProvider');
  return ctx;
}
