import { createContext, forwardRef, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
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
  /** Drops every visible toast (used on sign-out so one user's messages never show to the next). */
  clearToasts: () => void;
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
    // Earlier versions stored only light/dark; keep an explicit dark choice, otherwise default to light.
    if (localStorage.getItem('privex.theme') === 'dark') return 'dark';
  } catch { /* ignore */ }
  return 'light';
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

  const setMode = useCallback((next: ThemeMode) => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (reduce) {
      setModeState(next);
      return;
    }
    if (doc.startViewTransition) {
      // Cross-fade the old and new rendering as whole images: no element passes through
      // a mixed, incorrect intermediate colour. The DOM is switched synchronously inside the callback.
      doc.startViewTransition(() => {
        applyMode(next);
        flushSync(() => setModeState(next));
      });
      return;
    }
    // Fallback: brief colour transition on every element.
    const el = document.documentElement;
    el.classList.add('theme-transition');
    setModeState(next);
    window.setTimeout(() => el.classList.remove('theme-transition'), 260);
  }, []);

  const setSidebarCollapsed = useCallback((v: boolean) => {
    setCollapsed(v);
    try { localStorage.setItem('privex.sidebar', v ? 'collapsed' : 'expanded'); } catch { /* ignore */ }
  }, []);

  // Each toast dismisses itself when its timer bar finishes (see ToastItem); errors stay longest
  // and hovering or focusing a toast pauses its timer. At most four are stacked.
  const toast = useCallback((kind: ToastKind, title: string, body?: string) => {
    const id = ++toastSeq;
    setToasts((t) => [...t, { id, kind, title, body }].slice(-4));
  }, []);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const clearToasts = useCallback(() => setToasts([]), []);

  const theme: Theme = mode === 'dark' ? 'dark' : 'light';
  const value = useMemo(
    () => ({
      theme,
      mode,
      setMode,
      toggleTheme: () => setMode(mode === 'dark' ? 'light' : 'dark'),
      toast,
      clearToasts,
      assistantOpen,
      setAssistantOpen,
      sidebarCollapsed,
      setSidebarCollapsed,
    }),
    [theme, mode, setMode, toast, clearToasts, assistantOpen, sidebarCollapsed, setSidebarCollapsed],
  );

  return (
    <UiContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" role="status" aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => <ToastItem key={t.id} t={t} onDismiss={dismiss} />)}
        </AnimatePresence>
      </div>
    </UiContext.Provider>
  );
}

const TOAST_MS: Record<ToastKind, number> = { success: 4500, info: 5000, warning: 7000, error: 9000 };
const TOAST_ICON = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
const TOAST_COLOR = { success: 'text-success-600 dark:text-success-500', error: 'text-critical-500', info: 'text-info-600 dark:text-info-400', warning: 'text-warning-600 dark:text-warning-500' };
const TOAST_BAR = { success: 'bg-success-500', error: 'bg-critical-500', info: 'bg-info-500', warning: 'bg-warning-500' };

const ToastItem = forwardRef<HTMLDivElement, { t: Toast; onDismiss: (id: number) => void }>(function ToastItem({ t, onDismiss }, ref) {
  const Icon = TOAST_ICON[t.kind];
  return (
    <m.div
      ref={ref}
      layout
      role={t.kind === 'error' ? 'alert' : undefined}
      initial={{ opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }}
      transition={{ type: 'spring', stiffness: 400, damping: 30, mass: 0.7 }}
      className="toast pointer-events-auto relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 shadow-pop backdrop-blur-xl dark:border-white/10 dark:bg-navy-800/95"
    >
      <div className="flex items-start gap-3 p-3.5">
        <Icon className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${TOAST_COLOR[t.kind]}`} />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-slate-900 dark:text-white">{t.title}</p>
          {t.body && <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-slate-400">{t.body}</p>}
        </div>
        <button onClick={() => onDismiss(t.id)} className="rounded-md p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white" aria-label="Dismiss notification">
          <X className="h-4 w-4" />
        </button>
      </div>
      {/* Timer bar: its CSS animation end dismisses the toast; hover/focus pauses it. */}
      <span
        aria-hidden="true"
        className={`toast-timer absolute inset-x-0 bottom-0 h-[2px] opacity-60 ${TOAST_BAR[t.kind]}`}
        style={{ ['--toast-ms' as string]: `${TOAST_MS[t.kind]}ms` }}
        onAnimationEnd={() => onDismiss(t.id)}
      />
    </m.div>
  );
});

export function useUi(): UiValue {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error('useUi must be used within UiProvider');
  return ctx;
}
