import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { m as motion } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen, Sparkles, X, ChevronRight, ChevronDown } from 'lucide-react';
import { Collapse, SPRING_SOFT, Swap, T, useMounted } from '../../motion';
import { preloadRoute } from '../../routes';
import { Logo, LogoMark } from './Logo';
import { bottomNav, isNavActive, isVisible, mainNav, NAV_SECTIONS, type NavItem } from './nav';
import { useNavAccess } from '../../hooks/usePermissions';
import { useMetrics } from '../../hooks/useMetrics';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Avatar } from '../common/ui';
import { Tooltip } from '../common/Tooltip';
import { cx } from '../../utils/format';

const GROUPS_KEY = 'privex.navSections';

function readClosedGroups(): string[] {
  try { const v = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}

export function Sidebar({ mobileOpen, onClose }: { mobileOpen: boolean; onClose: () => void }) {
  const m = useMetrics();
  const { state } = useStore();
  const { setAssistantOpen, sidebarCollapsed, setSidebarCollapsed } = useUi();
  const me = state.employees.find((e) => e.id === state.currentUserId);
  // The drawer on small screens is always full width; collapsing applies to the docked desktop sidebar.
  const collapsed = sidebarCollapsed && !mobileOpen;
  const mounted = useMounted();
  const loc = useLocation();
  const [closedGroups, setClosedGroups] = useState<string[]>(readClosedGroups);
  const toggleGroup = (g: string) => {
    const next = closedGroups.includes(g) ? closedGroups.filter((x) => x !== g) : [...closedGroups, g];
    setClosedGroups(next);
    try { localStorage.setItem(GROUPS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const access = useNavAccess();
  // Below the lg breakpoint the sidebar is an off-canvas drawer: while closed it must not be
  // reachable with Tab or by screen readers (React 18 has no typed `inert` prop, so set it directly).
  const asideRef = useRef<HTMLElement>(null);
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const h = () => setDesktop(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  const drawerClosed = !desktop && !mobileOpen;
  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    if (drawerClosed) {
      // Focus inside a drawer that is closing would be lost: hand it back to the menu button.
      if (el.contains(document.activeElement)) document.querySelector<HTMLElement>('button[aria-label="Open navigation"]')?.focus();
      el.setAttribute('inert', '');
    }
    else el.removeAttribute('inert');
  }, [drawerClosed]);
  // When the drawer opens, move focus into it (the close button) so keyboard users start there.
  useEffect(() => {
    if (mobileOpen && !desktop) requestAnimationFrame(() => asideRef.current?.querySelector<HTMLElement>('button[aria-label="Close navigation"]')?.focus());
  }, [mobileOpen, desktop]);
  const visibleNav = mainNav.filter((n) => isVisible(n, access));
  const groups = NAV_SECTIONS.map((g) => ({ g, items: visibleNav.filter((n) => n.section === g) })).filter((x) => x.items.length > 0);
  const activeGroup = visibleNav.find((n) => isNavActive(n, loc.pathname))?.section;
  // Keep the current page's entry in view when the navigation list scrolls.
  useEffect(() => {
    const t = window.setTimeout(() => document.querySelector('nav[aria-label="Main"] [aria-current="page"]')?.scrollIntoView({ block: 'nearest' }), 220);
    return () => window.clearTimeout(t);
  }, [loc.pathname]);

  const badges: Record<NonNullable<NavItem['badgeKey']>, { n: number; tone: string; label: string }> = {
    pendingApprovals: { n: m.pendingRequests + m.pendingExtensions, tone: 'bg-brand-600 text-white', label: 'awaiting decision' },
    openRisks: { n: m.highRisk, tone: 'bg-critical-600 text-white', label: 'high-risk findings' },
    pendingReviews: { n: m.reviewItemsPending, tone: 'bg-nav-hover text-nav-text', label: 'items to review' },
    expiring: { n: m.expiring24, tone: 'bg-warning-600 text-white', label: 'expiring within 24h' },
    emergencyReviews: { n: m.emergencyReviews + m.activeEmergencies, tone: 'bg-critical-600 text-white', label: 'need attention' },
  };

  const item = (n: NavItem) => {
    const b = n.badgeKey ? badges[n.badgeKey] : null;
    const count = b && b.n > 0 ? b.n : 0;
    const active = isNavActive(n, loc.pathname);
    return (
      <Tooltip key={n.path} label={count ? `${n.label} · ${count} ${b!.label}` : n.label} side="right" disabled={!collapsed}>
        <Link
          to={n.path}
          aria-current={active ? 'page' : undefined}
          onClick={onClose}
          onMouseEnter={() => preloadRoute(n.path)}
          onFocus={() => preloadRoute(n.path)}
          aria-label={collapsed ? n.label : undefined}
          className={
            cx(
              'group relative flex h-8 items-center rounded-lg text-[13px] font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-400/70',
              collapsed ? 'justify-center px-0' : 'gap-3 px-2.5',
              active ? 'text-nav-active' : 'text-nav-muted hover:bg-nav-hover/70 hover:text-nav-text',
            )
          }
        >
              {active && (
                <motion.span layoutId="nav-active" className="absolute inset-0 rounded-lg bg-nav-elev shadow-[0_1px_2px_rgba(36,37,34,0.06),0_4px_12px_-6px_rgba(36,37,34,0.12)] ring-1 ring-inset ring-nav-border/70" transition={SPRING_SOFT}>
                  <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-nav-accent" />
                </motion.span>
              )}
              <n.icon className={cx('relative h-[17px] w-[17px] shrink-0 transition-[color,transform] duration-150 ease-out group-active:scale-90', active ? 'text-nav-accent' : 'text-nav-muted group-hover:text-nav-text')} />
              {!collapsed && <motion.span className="relative flex-1 truncate" initial={mounted ? { opacity: 0, x: -4 } : false} animate={{ opacity: 1, x: 0 }} transition={{ ...T.base, delay: 0.06 }}>{n.label}</motion.span>}
              {count > 0 && !collapsed && <Swap k={count} className="relative"><span className={cx('min-w-[20px] rounded-md px-1.5 text-center text-[10.5px] font-semibold leading-[18px] tabular-nums', b!.tone)}>{count}</span></Swap>}
              {count > 0 && collapsed && <span className={cx('absolute right-2.5 top-1.5 h-1.5 w-1.5 rounded-full', b!.tone.split(' ')[0])} />}
        </Link>
      </Tooltip>
    );
  };

  return (
    <>
      <div
        className={cx('fixed inset-0 z-40 bg-navy-950/50 backdrop-blur-[1px] transition-opacity duration-200 lg:hidden', mobileOpen ? 'opacity-100' : 'pointer-events-none opacity-0')}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        ref={asideRef}
        className={cx(
          'fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col border-r border-nav-border bg-nav-bg transition-[transform,width] duration-200 ease-out lg:static lg:z-auto lg:translate-x-0',
          collapsed ? 'lg:w-[68px]' : 'lg:w-[248px]',
          mobileOpen ? 'translate-x-0 shadow-pop' : '-translate-x-full',
        )}
        aria-label="Primary"
      >
        <div className={cx('flex h-14 shrink-0 items-center border-b border-nav-border', collapsed ? 'justify-center px-0' : 'justify-between px-4')}>
          {collapsed ? <LogoMark size={28} /> : <Logo onNav />}
          <button className="rounded-md p-1 text-nav-muted transition-colors hover:bg-nav-hover hover:text-nav-text lg:hidden" onClick={onClose} aria-label="Close navigation">
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className={cx('flex-1 overflow-y-auto overflow-x-hidden py-3', collapsed ? 'px-2.5' : 'px-3')} aria-label="Main">
          {groups.map(({ g, items }, gi) => (
            <div key={g} className={cx(gi > 0 && 'mt-3')}>
              {collapsed ? (
                gi > 0 && <div className="mx-2 mb-3 border-t border-nav-border" />
              ) : g === 'Overview' ? null : (
                <button
                  onClick={() => toggleGroup(g)}
                  aria-expanded={!closedGroups.includes(g) || activeGroup === g}
                  className="group/g flex w-full items-center justify-between rounded-md px-2.5 pb-1.5 text-[11.5px] font-semibold text-nav-muted transition-colors hover:text-nav-text"
                >
                  {g}
                  <ChevronDown className={cx('h-3.5 w-3.5 opacity-0 transition-[transform,opacity] duration-200 group-hover/g:opacity-100 group-focus-visible/g:opacity-100', closedGroups.includes(g) && activeGroup !== g && '-rotate-90 opacity-100')} />
                </button>
              )}
              {/* Groups collapse on demand; the group holding the current page always stays open. */}
              <Collapse open={collapsed || !closedGroups.includes(g) || activeGroup === g}>
                <div className="space-y-px">{items.map(item)}</div>
              </Collapse>
            </div>
          ))}
        </nav>

        <div className={cx('shrink-0 space-y-px border-t border-nav-border py-3', collapsed ? 'px-2.5' : 'px-3')}>
          <Tooltip label="PRIVEX Assistant (Ctrl J)" side="right" disabled={!collapsed}>
            <button
              onClick={() => setAssistantOpen(true)}
              aria-label={collapsed ? 'PRIVEX Assistant' : undefined}
              className={cx(
                'mb-2 flex h-[34px] w-full items-center rounded-lg border border-nav-border bg-nav-elev text-[13px] font-medium text-nav-text transition-colors duration-150 hover:border-nav-accent/40 hover:bg-nav-hover',
                collapsed ? 'justify-center' : 'gap-3 px-2.5 text-left',
              )}
            >
              <Sparkles className="h-[16px] w-[16px] shrink-0 text-nav-accent" />
              {!collapsed && <><span className="flex-1">PRIVEX Assistant</span><span className="kbd border-nav-border bg-transparent text-nav-muted dark:border-nav-border dark:bg-transparent">Ctrl J</span></>}
            </button>
          </Tooltip>
          {bottomNav.filter((n) => n.path !== '/profile').map(item)}
          <Tooltip label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} side="right">
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className={cx('hidden h-[34px] w-full items-center rounded-lg text-[13px] font-medium text-nav-muted transition-colors duration-150 hover:bg-nav-hover/70 hover:text-nav-text lg:flex', collapsed ? 'justify-center' : 'gap-3 px-2.5')}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
            >
              {collapsed ? <PanelLeftOpen className="h-[17px] w-[17px]" /> : <><PanelLeftClose className="h-[17px] w-[17px]" /> Collapse</>}
            </button>
          </Tooltip>
        </div>

        {me && (
          <div className={cx('shrink-0 border-t border-nav-border p-2.5')}>
            <Tooltip label={`${me.name} · My profile`} side="right" disabled={!collapsed}>
              <NavLink
                to="/profile"
                onClick={onClose}
                aria-label={collapsed ? 'My profile' : undefined}
                className={({ isActive }) => cx('group flex items-center rounded-lg p-1.5 transition-colors duration-150 hover:bg-nav-hover/70', collapsed ? 'justify-center' : 'gap-2.5', isActive && 'bg-nav-elev')}
              >
                <Avatar name={me.name} size={30} />
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-[13px] font-medium text-nav-active">{me.name}</span>
                      <span className="block truncate text-[11.5px] text-nav-muted">{me.title}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-nav-muted transition-transform duration-150 group-hover:translate-x-0.5" />
                  </>
                )}
              </NavLink>
            </Tooltip>
          </div>
        )}
      </aside>
    </>
  );
}
