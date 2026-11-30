import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, Clock, Menu, Moon, Search, Sun, LogOut, Settings, UserCircle2, CheckCheck, Repeat, PanelLeft, Check } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi, type ThemeMode } from '../../context/UiContext';
import { allNav, sectionOf } from './nav';
import { Tooltip } from '../common/Tooltip';
import { Popover, Swap } from '../../motion';
import { globalSearch } from '../../services/search';
import { Avatar, Badge } from '../common/ui';
import { cx } from '../../utils/format';
import { fmtDateTime, relative } from '../../utils/time';
import { clearSession } from '../../pages/Login';

const THEME_OPTIONS: { id: ThemeMode; label: string; hint: string; icon: typeof Sun }[] = [
  { id: 'hybrid', label: 'Hybrid', hint: 'Dark navigation, light workspace', icon: PanelLeft },
  { id: 'light', label: 'Light', hint: 'Light interface throughout', icon: Sun },
  { id: 'dark', label: 'Dark', hint: 'Dark interface throughout', icon: Moon },
];

function useOutside(ref: React.RefObject<HTMLElement>, onOut: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOut();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOut]);
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const { state, now, actions } = useStore();
  const { mode, setMode } = useUi();
  const [themeOpen, setThemeOpen] = useState(false);
  const themeRef = useRef<HTMLDivElement>(null);
  useOutside(themeRef, () => setThemeOpen(false));
  const loc = useLocation();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useOutside(searchRef, () => setSearchOpen(false));
  useOutside(notifRef, () => setNotifOpen(false));
  useOutside(profileRef, () => setProfileOpen(false));

  const me = state.employees.find((e) => e.id === state.currentUserId)!;
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const h = () => setNarrow(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  const results = useMemo(() => globalSearch(state, q), [state, q]);
  const unread = state.notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const current = allNav.find((n) => (n.path === '/' ? loc.pathname === '/' : loc.pathname.startsWith(n.path)));
  const go = (to: string) => {
    nav(to);
    setQ('');
    setSearchOpen(false);
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 dark:border-white/[0.06] dark:bg-navy-950 sm:gap-3 sm:px-6">
      <button className="btn-icon lg:hidden" onClick={onMenu} aria-label="Open navigation">
        <Menu className="h-5 w-5" />
      </button>

      <nav className="hidden min-w-0 items-center gap-1.5 text-[13px] lg:flex" aria-label="Breadcrumb">
        <Link to="/" className="text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">PRIVEX</Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
        <span className="whitespace-nowrap text-slate-500 dark:text-slate-400">{sectionOf(current)}</span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
        <span className="truncate font-medium text-slate-900 dark:text-white" aria-current="page">{current?.label ?? 'Overview'}</span>
      </nav>

      <div ref={searchRef} className="relative ml-auto w-full max-w-md md:ml-6">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSearchOpen(true);
            setActive(0);
          }}
          onFocus={() => setSearchOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            if (e.key === 'Enter' && results[active]) go(results[active]!.to);
            if (e.key === 'Escape') setSearchOpen(false);
          }}
          placeholder={narrow ? 'Search…' : 'Search people, databases, tables, roles, risks…'}
          className="input h-9 bg-slate-50 pl-9 pr-14 shadow-none hover:bg-white focus:bg-white dark:bg-white/[0.04] dark:focus:bg-navy-950"
          aria-label="Global search"
        />
        <span className="kbd pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 sm:inline">Ctrl K</span>
        <Popover open={searchOpen && q.trim().length >= 2} className="menu absolute left-0 right-0 top-11 max-h-[420px] overflow-y-auto p-1.5" origin="top center">
            {results.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-500">No matches for “{q}”.</p>
            ) : (
              results.map((r, i) => (
                <button key={r.kind + r.id} onMouseEnter={() => setActive(i)} onClick={() => go(r.to)} className={cx('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-100', i === active ? 'bg-slate-100 dark:bg-white/[0.07]' : '')}>
                  <Badge tone={r.kind === 'Risk' ? 'red' : r.kind === 'Person' ? 'blue' : r.kind === 'Database' || r.kind === 'Table' ? 'violet' : 'slate'} className="w-[74px] justify-center">{r.kind}</Badge>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">{r.title}</span>
                    <span className="block truncate text-xs text-slate-500">{r.subtitle}</span>
                  </span>
                </button>
              ))
            )}
        </Popover>
      </div>

      {state.timeOffsetMs > 0 && (
        <Link to="/temporary-access" title="Simulated clock is ahead of real time" className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-300 xl:flex">
          <Clock className="h-3.5 w-3.5" /> {fmtDateTime(now.toISOString())}
        </Link>
      )}

      <div ref={notifRef} className="relative">
        <Tooltip label="Notifications">
          <button className={cx('btn-icon relative', notifOpen && 'bg-slate-100 text-slate-900 dark:bg-white/[0.07] dark:text-white')} onClick={() => setNotifOpen((o) => !o)} aria-label={`Notifications (${unread} unread)`} aria-expanded={notifOpen}>
            <Bell className="h-[18px] w-[18px]" />
            {unread > 0 && <Swap k={unread} className="absolute right-1 top-1"><span className="grid h-4 min-w-[16px] place-items-center rounded-full bg-critical-500 px-1 text-[10px] font-semibold text-white ring-2 ring-white dark:ring-navy-950">{unread > 9 ? '9+' : unread}</span></Swap>}
          </button>
        </Tooltip>
        <Popover open={notifOpen} className="menu fixed left-2 right-2 top-14 sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[380px]">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-white/[0.07]">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">PRIVEX notifications</p>
              <button className="btn-ghost btn-sm" onClick={() => actions.markAllNotificationsRead()} disabled={!unread}>
                <CheckCheck className="h-4 w-4" /> Mark all read
              </button>
            </div>
            <div className="max-h-[400px] overflow-y-auto">
              {state.notifications.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-slate-500">You're all caught up. Approvals, expiries and new risks will appear here.</p>
              ) : (
                state.notifications.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => {
                      actions.markNotificationRead(n.id);
                      if (n.link) nav(n.link);
                      setNotifOpen(false);
                    }}
                    className={cx('flex w-full gap-3 border-b border-slate-100 px-4 py-3 text-left transition-colors duration-150 last:border-0 hover:bg-slate-50 dark:border-white/[0.04] dark:hover:bg-white/[0.04]', !n.read && 'bg-brand-50/50 dark:bg-brand-500/[0.06]')}
                  >
                    <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', { info: 'bg-info-500', success: 'bg-success-500', warning: 'bg-warning-500', critical: 'bg-critical-500' }[n.severity])} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold text-slate-900 dark:text-white">{n.title}</span>
                      <span className="block text-[12.5px] text-slate-600 dark:text-slate-400">{n.body}</span>
                      <span className="mt-0.5 block text-[11px] text-slate-400">{relative(n.at, now)}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
        </Popover>
      </div>

      <div ref={themeRef} className="relative">
        <Tooltip label="Appearance">
          <button className={cx('btn-icon', themeOpen && 'bg-slate-100 text-slate-900 dark:bg-white/[0.07] dark:text-white')} onClick={() => setThemeOpen((o) => !o)} aria-label="Appearance" aria-haspopup="menu" aria-expanded={themeOpen}>
            {mode === 'dark' ? <Moon className="h-[18px] w-[18px]" /> : mode === 'light' ? <Sun className="h-[18px] w-[18px]" /> : <PanelLeft className="h-[18px] w-[18px]" />}
          </button>
        </Tooltip>
        <Popover open={themeOpen} className="menu absolute right-0 top-11 w-64 p-1.5" role="menu">
            <p className="px-2.5 pb-1 pt-1 text-[10.5px] font-medium uppercase tracking-[0.1em] text-slate-400">Appearance</p>
            {THEME_OPTIONS.map((o) => (
              <button key={o.id} role="menuitemradio" aria-checked={mode === o.id} className="menu-item py-2" onClick={() => { setMode(o.id); setThemeOpen(false); }}>
                <o.icon className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1"><span className="block font-medium text-slate-900 dark:text-white">{o.label}</span><span className="block text-[11.5px] text-slate-500">{o.hint}</span></span>
                {mode === o.id && <Check className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />}
              </button>
            ))}
        </Popover>
      </div>

      <div ref={profileRef} className="relative">
        <button className="flex items-center rounded-full p-0.5 ring-slate-200 transition hover:ring-2 dark:ring-white/15" onClick={() => setProfileOpen((o) => !o)} aria-label="Profile menu" aria-expanded={profileOpen}>
          <Avatar name={me.name} size={30} />
        </button>
        <Popover open={profileOpen} className="menu absolute right-0 top-11 w-72 p-1.5">
            <div className="flex items-center gap-3 px-2.5 py-2.5">
              <Avatar name={me.name} size={38} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{me.name}</p>
                <p className="truncate text-xs text-slate-500">{me.title}</p>
              </div>
            </div>
            <div className="my-1 border-t border-slate-100 dark:border-white/[0.07]" />
            <p className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-medium uppercase tracking-[0.1em] text-slate-400">Switch demo persona</p>
            {['E001', 'E010', 'E013', 'E002', 'E003'].filter((id) => id !== me.id).map((id) => {
              const p = state.employees.find((e) => e.id === id)!;
              return (
                <button key={id} className="menu-item" onClick={() => { actions.setCurrentUser(id); setProfileOpen(false); }}>
                  <Repeat className="h-3.5 w-3.5 text-slate-400" />
                  <span className="truncate">{p.name}</span>
                  <span className="ml-auto truncate text-[11px] text-slate-400">{p.title.split(' ').slice(0, 2).join(' ')}</span>
                </button>
              );
            })}
            <div className="my-1 border-t border-slate-100 dark:border-white/[0.07]" />
            <Link to="/profile" onClick={() => setProfileOpen(false)} className="menu-item py-2"><UserCircle2 className="h-4 w-4 text-slate-400" /> My profile & access</Link>
            <Link to="/settings" onClick={() => setProfileOpen(false)} className="menu-item py-2"><Settings className="h-4 w-4 text-slate-400" /> Settings</Link>
            <button onClick={() => { setProfileOpen(false); clearSession(); nav('/login'); }} className="menu-item py-2"><LogOut className="h-4 w-4 text-slate-400" /> Sign out</button>
        </Popover>
      </div>
    </header>
  );
}
