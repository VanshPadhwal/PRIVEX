import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';

/** Resolved colour scheme for the workspace (charts etc.). */
type Theme = 'light' | 'dark';
/** User preference: hybrid = dark navigation with a light workspace (default). */
export type ThemeMode = 'hybrid' | 'light' | 'dark';
type ToastKind = 'success' | 'error' | 'info' | 'warning';
interface Toast { id: number; kind: ToastKind; title: string; body?: string }

interface UiValue {
  theme: Theme;
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  toggleTheme: () => void;
  toast: (kind: ToastKind, title: string, body?: string) => void;
  assistantOpen: boolean;
  setAssistantOpen: (v: boolean) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
}

const UiContext = createContext<UiValue | null>(null);
export const MODE_KEY = 'privex.themeMode';

export function readMode(): ThemeMode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (m === 'hybrid' || m === 'light' || m === 'dark') return m;
    // Earlier versions stored only light/dark; keep an explicit dark choice, otherwise default to hybrid.
    if (localStorage.getItem('privex.theme') === 'dark') return 'dark';
  } catch { /* ignore */ }
  return 'hybrid';
}

export function applyMode(mode: ThemeMode) {
  const el = document.documentElement;
  el.dataset.theme = mode;
  el.classList.toggle('dark', mode === 'dark');
}

let toastSeq = 0;

export function UiProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readMode);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [sidebarCollapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('privex.sidebar') === 'collapsed'; } catch { return false; }
  });

  useEffect(() => {
    applyMode(mode);
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
  }, [mode]);

  const setMode = useCallback((m: ThemeMode) => {
    // Brief cross-fade of colours while the mode switches; skipped by the reduced-motion rule in CSS.
    const el = document.documentElement;
    el.classList.add('theme-transition');
    setModeState(m);
    window.setTimeout(() => el.classList.remove('theme-transition'), 260);
  }, []);

  const setSidebarCollapsed = useCallback((v: boolean) => {
    setCollapsed(v);
    try { localStorage.setItem('privex.sidebar', v ? 'collapsed' : 'expanded'); } catch { /* ignore */ }
  }, []);

  const toast = useCallback((kind: ToastKind, title: string, body?: string) => {
    const id = ++toastSeq;
    setToasts((t) => [...t, { id, kind, title, body }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const theme: Theme = mode === 'dark' ? 'dark' : 'light';
  const value = useMemo(
    () => ({
      theme,
      mode,
      setMode,
      toggleTheme: () => setMode(mode === 'dark' ? 'hybrid' : 'dark'),
      toast,
      assistantOpen,
      setAssistantOpen,
      sidebarCollapsed,
      setSidebarCollapsed,
    }),
    [theme, mode, setMode, toast, assistantOpen, sidebarCollapsed, setSidebarCollapsed],
  );

  const icon = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
  const color = { success: 'text-success-600 dark:text-success-500', error: 'text-critical-500', info: 'text-info-600 dark:text-info-400', warning: 'text-warning-600 dark:text-warning-500' };

  return (
    <UiContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" role="status" aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const Icon = icon[t.kind];
            return (
              <m.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: 24, transition: { duration: 0.16 } }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="pointer-events-auto flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-pop dark:border-white/10 dark:bg-navy-800"
              >
                <Icon className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${color[t.kind]}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-semibold text-slate-900 dark:text-white">{t.title}</p>
                  {t.body && <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-slate-400">{t.body}</p>}
                </div>
                <button onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} className="rounded-md p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white" aria-label="Dismiss">
                  <X className="h-4 w-4" />
                </button>
              </m.div>
            );
          })}
        </AnimatePresence>
      </div>
    </UiContext.Provider>
  );
}

export function useUi(): UiValue {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error('useUi must be used within UiProvider');
  return ctx;
}
