import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { m } from 'motion/react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { AssistantPanel } from './AssistantPanel';
import { allNav } from './nav';
import { hasSession } from '../../pages/Login';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { ROUTES, preloadRoute } from '../../routes';

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const n = allNav.find((x) => (x.path === '/' ? loc.pathname === '/' : loc.pathname.startsWith(x.path)));
    document.title = n && n.path !== '/' ? `${n.label} · PRIVEX` : 'PRIVEX — Intelligent Database Access Governance';
    mainRef.current?.scrollTo(0, 0);
  }, [loc.pathname]);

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

  if (!hasSession()) return <Navigate to="/login" replace />;

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main ref={mainRef} className="flex-1 overflow-y-auto">
          <m.div
            key={loc.pathname}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 lg:py-7"
          >
            <ErrorBoundary resetKey={loc.pathname + loc.search}>
              <Outlet />
            </ErrorBoundary>
          </m.div>
          <footer className="no-print mx-auto max-w-[1440px] border-t border-slate-200/70 px-4 py-4 text-[11.5px] text-slate-400 dark:border-white/[0.05] sm:px-6 lg:px-8">
            PRIVEX · Intelligent Database Access Governance — academic prototype. All data and database operations are simulated; no real database is connected or modified.
          </footer>
        </main>
      </div>
      <AssistantPanel />
    </div>
  );
}
