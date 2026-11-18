import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, Clock, Menu, Moon, Search, Sun, LogOut, Settings, UserCircle2, CheckCheck, Repeat } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { allNav } from './nav';
import { globalSearch } from '../../services/search';
import { Avatar, Badge } from '../common/ui';
import { cx } from '../../utils/format';
import { fmtDateTime, relative } from '../../utils/time';
import { clearSession } from '../../pages/Login';

function useOutside(ref: React.RefObject<HTMLElement>, onOut: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOut();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOut]);
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const { state, now, actions } = useStore();
  const { theme, toggleTheme } = useUi();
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
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur-md dark:border-white/[0.06] dark:bg-navy-950/80 sm:px-6">
      <button className="btn-ghost h-9 w-9 p-0 lg:hidden" onClick={onMenu} aria-label="Open navigation">
        <Menu className="h-5 w-5" />
      </button>

      <nav className="hidden min-w-0 items-center gap-1.5 text-[13px] lg:flex" aria-label="Breadcrumb">
        <Link to="/" className="font-semibold tracking-wider text-slate-900 dark:text-white">PRIVEX</Link>
        <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
        <span className={cx('truncate', current && current.path !== '/' ? 'text-slate-500' : 'font-medium text-slate-800 dark:text-slate-200')}>{current?.path === '/' || !current ? 'Overview' : 'Governance'}</span>
        {current && current.path !== '/' && (
          <>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            <span className="truncate font-medium text-slate-800 dark:text-slate-200">{current.label}</span>
          </>
        )}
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
          className="input h-9 rounded-full bg-slate-50 pl-9 pr-14 dark:bg-white/5"
          aria-label="Global search"
        />
        <span className="kbd pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 sm:inline">Ctrl K</span>
        {searchOpen && q.trim().length >= 2 && (
          <div className="absolute left-0 right-0 top-11 max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop dark:border-white/10 dark:bg-navy-900">
            {results.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-500">No matches for “{q}”.</p>
            ) : (
              results.map((r, i) => (
                <button key={r.kind + r.id} onMouseEnter={() => setActive(i)} onClick={() => go(r.to)} className={cx('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left', i === active ? 'bg-slate-100 dark:bg-white/10' : '')}>
                  <Badge tone={r.kind === 'Risk' ? 'red' : r.kind === 'Person' ? 'blue' : r.kind === 'Database' || r.kind === 'Table' ? 'violet' : 'slate'} className="w-[74px] justify-center">{r.kind}</Badge>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">{r.title}</span>
                    <span className="block truncate text-xs text-slate-500">{r.subtitle}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {state.timeOffsetMs > 0 && (
        <Link to="/temporary-access" title="Simulated clock is ahead of real time" className="hidden items-center gap-1.5 rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300 xl:flex">
          <Clock className="h-3.5 w-3.5" /> {fmtDateTime(now.toISOString())}
        </Link>
      )}

      <div ref={notifRef} className="relative">
        <button className="btn-ghost relative h-9 w-9 p-0" onClick={() => setNotifOpen((o) => !o)} aria-label={`Notifications (${unread} unread)`}>
          <Bell className="h-[18px] w-[18px]" />
          {unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-[16px] place-items-center rounded-full bg-critical-500 px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
        </button>
        {notifOpen && (
          <div className="fixed left-2 right-2 top-16 rounded-xl sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[380px] border border-slate-200 bg-white shadow-pop dark:border-white/10 dark:bg-navy-900">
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
                    className={cx('flex w-full gap-3 border-b border-slate-50 px-4 py-3 text-left hover:bg-slate-50 dark:border-white/[0.04] dark:hover:bg-white/[0.04]', !n.read && 'bg-brand-50/40 dark:bg-brand-500/[0.05]')}
                  >
                    <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', { info: 'bg-brand-500', success: 'bg-success-500', warning: 'bg-warning-500', critical: 'bg-critical-500' }[n.severity])} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold text-slate-900 dark:text-white">{n.title}</span>
                      <span className="block text-[12.5px] text-slate-600 dark:text-slate-400">{n.body}</span>
                      <span className="mt-0.5 block text-[11px] text-slate-400">{relative(n.at, now)}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <button className="btn-ghost h-9 w-9 p-0" onClick={toggleTheme} aria-label="Toggle theme" title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
        {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
      </button>

      <div ref={profileRef} className="relative">
        <button className="flex items-center gap-2 rounded-full p-0.5 pr-1 hover:bg-slate-100 dark:hover:bg-white/10" onClick={() => setProfileOpen((o) => !o)} aria-label="Profile menu">
          <Avatar name={me.name} size={32} />
        </button>
        {profileOpen && (
          <div className="absolute right-0 top-11 w-72 rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop dark:border-white/10 dark:bg-navy-900">
            <div className="flex items-center gap-3 px-3 py-2.5">
              <Avatar name={me.name} size={38} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{me.name}</p>
                <p className="truncate text-xs text-slate-500">{me.title}</p>
              </div>
            </div>
            <div className="my-1 border-t border-slate-100 dark:border-white/[0.07]" />
            <p className="px-3 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">Switch demo persona</p>
            {['E001', 'E010', 'E013', 'E002', 'E003'].filter((id) => id !== me.id).map((id) => {
              const p = state.employees.find((e) => e.id === id)!;
              return (
                <button key={id} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-[13px] hover:bg-slate-100 dark:hover:bg-white/10" onClick={() => { actions.setCurrentUser(id); setProfileOpen(false); }}>
                  <Repeat className="h-3.5 w-3.5 text-slate-400" />
                  <span className="truncate">{p.name}</span>
                  <span className="ml-auto truncate text-[11px] text-slate-400">{p.title.split(' ').slice(0, 2).join(' ')}</span>
                </button>
              );
            })}
            <div className="my-1 border-t border-slate-100 dark:border-white/[0.07]" />
            <Link to="/profile" onClick={() => setProfileOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] hover:bg-slate-100 dark:hover:bg-white/10"><UserCircle2 className="h-4 w-4 text-slate-400" /> My profile & access</Link>
            <Link to="/settings" onClick={() => setProfileOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] hover:bg-slate-100 dark:hover:bg-white/10"><Settings className="h-4 w-4 text-slate-400" /> Settings</Link>
            <button onClick={() => { setProfileOpen(false); clearSession(); nav('/login'); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] hover:bg-slate-100 dark:hover:bg-white/10"><LogOut className="h-4 w-4 text-slate-400" /> Sign out</button>
          </div>
        )}
      </div>
    </header>
  );
}
