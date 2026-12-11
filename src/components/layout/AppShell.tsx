import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { m } from 'motion/react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { AssistantPanel } from './AssistantPanel';
import { navFor } from './nav';
import { rememberPage } from './CommandPalette';
import { useStore } from '../../context/AppStore';
import { Logo } from './Logo';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { ROUTES, preloadRoute } from '../../routes';

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const { auth } = useStore();

  useEffect(() => {
    const n = navFor(loc.pathname);
    document.title = n && n.path !== '/' ? `${n.label} · PRIVEX` : 'PRIVEX — Intelligent Database Access Governance';
    mainRef.current?.scrollTo(0, 0);
    rememberPage(loc.pathname);
  }, [loc.pathname]);

  // The mobile navigation drawer closes with Escape and on navigation.
  useEffect(() => {
    if (!mobileOpen) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setMobileOpen(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [mobileOpen]);
  useEffect(() => setMobileOpen(false), [loc.pathname]);

  // After the first page has rendered, fetch the remaining pages' code in idle time so later
  // navigation is instant and skeletons only appear on a cold first load.
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const run = () => ROUTES.forEach((r) => preloadRoute(r.path));
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(run, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(run, 2500);
    return () => window.clearTimeout(t);
  }, []);

  if (auth.status === 'anonymous' || auth.status === 'second_factor') return <Navigate to="/login" replace />;
  if (auth.status !== 'ready') {
    return (
      <div className="grid min-h-screen place-items-center bg-canvas p-6 dark:bg-navy-950">
        <div className="flex max-w-sm flex-col items-center text-center">
          <Logo className="mb-6" />
          {auth.status === 'loading' ? (
            <>
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand-500/30 border-t-brand-500" aria-hidden />
              <p className="mt-4 text-sm text-slate-500" role="status">Connecting to PRIVEX…</p>
            </>
          ) : (
            <>
              <p className="text-[15px] font-semibold text-slate-900 dark:text-white">The PRIVEX server is unreachable</p>
              <p className="mt-1.5 text-sm text-slate-500">No data is shown until the connection is restored. Check that the API service is running.</p>
              <button className="btn-primary mt-5" onClick={auth.retry}>Try again</button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main ref={mainRef} className="flex-1 overflow-y-auto overflow-x-hidden">
          <m.div
            key={loc.pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto w-full max-w-[1440px] px-4 py-7 sm:px-6 lg:px-10 lg:py-9"
          >
            <ErrorBoundary resetKey={loc.pathname + loc.search}>
              <Outlet />
            </ErrorBoundary>
          </m.div>
          <footer className="no-print mx-auto max-w-[1440px] border-t border-slate-200/70 px-4 py-4 text-[11.5px] text-slate-400 dark:border-white/[0.05] sm:px-6 lg:px-8">
            PRIVEX · Intelligent Database Access Governance — governance data is stored by the PRIVEX server. Grants change a target database only through an approved, executed connector operation.
          </footer>
        </main>
      </div>
      <AssistantPanel />
    </div>
  );
}
