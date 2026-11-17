import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { AssistantPanel } from './AssistantPanel';
import { allNav } from './nav';
import { hasSession } from '../../pages/Login';
import { ErrorBoundary } from '../common/ErrorBoundary';

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const n = allNav.find((x) => (x.path === '/' ? loc.pathname === '/' : loc.pathname.startsWith(x.path)));
    document.title = n && n.path !== '/' ? `${n.label} · PRIVEX` : 'PRIVEX — Intelligent Database Access Governance';
    mainRef.current?.scrollTo(0, 0);
  }, [loc.pathname]);

  if (!hasSession()) return <Navigate to="/login" replace />;

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main ref={mainRef} className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1480px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <ErrorBoundary resetKey={loc.pathname + loc.search}>
              <Outlet />
            </ErrorBoundary>
          </div>
          <footer className="no-print mx-auto max-w-[1480px] px-4 pb-6 text-[11.5px] text-slate-400 sm:px-6 lg:px-8">
            PRIVEX · Intelligent Database Access Governance — academic prototype. All data and database operations are simulated; no real database is connected or modified.
          </footer>
        </main>
      </div>
      <AssistantPanel />
    </div>
  );
}
