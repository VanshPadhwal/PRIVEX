import { NavLink } from 'react-router-dom';
import { Sparkles, X } from 'lucide-react';
import { Logo } from './Logo';
import { bottomNav, mainNav, type NavItem } from './nav';
import { useMetrics } from '../../hooks/useMetrics';
import { useUi } from '../../context/UiContext';
import { cx } from '../../utils/format';

export function Sidebar({ mobileOpen, onClose }: { mobileOpen: boolean; onClose: () => void }) {
  const m = useMetrics();
  const { setAssistantOpen } = useUi();
  const badges: Record<NonNullable<NavItem['badgeKey']>, { n: number; tone: string }> = {
    pendingApprovals: { n: m.pendingRequests + m.pendingExtensions, tone: 'bg-brand-600' },
    openRisks: { n: m.highRisk, tone: 'bg-critical-600' },
    pendingReviews: { n: m.reviewItemsPending, tone: 'bg-white/15' },
    expiring: { n: m.expiring24, tone: 'bg-warning-700' },
    emergencyReviews: { n: m.emergencyReviews + m.activeEmergencies, tone: 'bg-critical-600' },
  };

  const item = (n: NavItem) => {
    const b = n.badgeKey ? badges[n.badgeKey] : null;
    return (
      <NavLink
        key={n.path}
        to={n.path}
        end={n.path === '/'}
        onClick={onClose}
        className={({ isActive }) =>
          cx(
            'group relative flex items-center gap-3 rounded-lg px-3 py-[7px] text-[13.5px] font-medium transition',
            isActive ? 'bg-white/[0.09] text-white' : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100',
          )
        }
      >
        {({ isActive }) => (
          <>
            {isActive && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-brand-500" />}
            <n.icon className={cx('h-[17px] w-[17px] shrink-0', isActive ? 'text-brand-400' : 'text-slate-500 group-hover:text-slate-300')} />
            <span className="flex-1 truncate">{n.label}</span>
            {b && b.n > 0 && <span className={cx('min-w-[20px] rounded-full px-1.5 text-center text-[11px] font-semibold leading-5 text-white', b.tone)}>{b.n}</span>}
          </>
        )}
      </NavLink>
    );
  };

  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-40 bg-navy-950/60 lg:hidden" onClick={onClose} />}
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col bg-navy-900 transition-transform dark:bg-[#0A101C] lg:static lg:z-auto lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
        style={{ backgroundImage: 'radial-gradient(120% 60% at 0% 0%, rgba(59,130,246,0.10), transparent 60%)' }}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/[0.06] px-5">
          <Logo light />
          <button className="text-slate-400 lg:hidden" onClick={onClose} aria-label="Close navigation">
            <X className="h-5 w-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4" aria-label="Main">
          <p className="px-3 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-slate-500">Governance</p>
          {mainNav.map(item)}
        </nav>
        <div className="border-t border-white/[0.06] px-3 py-3">
          <button
            onClick={() => setAssistantOpen(true)}
            className="mb-2 flex w-full items-center gap-3 rounded-lg border border-brand-500/30 bg-gradient-to-r from-brand-500/20 to-indigo-500/10 px-3 py-2 text-left text-[13.5px] font-medium text-white transition hover:from-brand-500/30"
          >
            <Sparkles className="h-[17px] w-[17px] text-brand-400" />
            PRIVEX Assistant
            <span className="ml-auto kbd border-white/15 bg-white/5 text-slate-400">Ctrl J</span>
          </button>
          <div className="space-y-0.5">{bottomNav.map(item)}</div>
        </div>
      </aside>
    </>
  );
}
