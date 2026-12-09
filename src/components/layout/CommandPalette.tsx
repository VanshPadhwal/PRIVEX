import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import { ArrowRight, CornerDownLeft, FilePlus2, Globe2, LogOut, Moon, PlugZap, Radar, Search, ClipboardCheck, Siren, Sparkles, History } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useNavAccess } from '../../hooks/usePermissions';
import { useFocusTrap } from '../dialogs/useFocusTrap';
import { globalSearch } from '../../services/search';
import { allNav, isVisible, navFor, sectionOf } from './nav';
import { Badge } from '../common/ui';
import { cx } from '../../utils/format';

type Icon = ComponentType<{ className?: string }>;
interface Command {
  id: string;
  group: 'Recent' | 'Pages' | 'Actions' | 'Data';
  title: string;
  subtitle: string;
  icon?: Icon;
  badge?: string;
  keywords?: string;
  run: () => void | Promise<void>;
}

const RECENT_KEY = 'privex.recentPages';
const readRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
};

/** Remember the pages a person visits (most recent first) for the palette's "Recent" group. */
export function rememberPage(pathname: string) {
  const n = navFor(pathname);
  if (!n) return;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([n.path, ...readRecent().filter((p) => p !== n.path)].slice(0, 5)));
  } catch {
    /* storage unavailable: no recents */
  }
}

/**
 * Ctrl K / Cmd K: jump to any page you can use, run an action you are allowed to take, or search
 * people, databases, tables, roles, requests and findings. Arrow keys move, Enter runs, Esc closes.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, actions, auth } = useStore();
  const { toast, setAssistantOpen, mode, setMode } = useUi();
  const access = useNavAccess();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useFocusTrap(ref, open);

  // Reset and focus the input on every open, even when reopened during the closing animation.
  // Focus before the next key event so typing straight after Ctrl K is never lost.
  useLayoutEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    setQ('');
    setActive(0);
    const raf = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', esc);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', esc); };
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => nav(to);
    const pages = allNav.filter((n) => isVisible(n, access));
    const pageCmd = (n: (typeof pages)[number], group: Command['group']): Command => ({ id: `${group}:${n.path}`, group, title: n.label, subtitle: n.description, icon: n.icon, badge: sectionOf(n), run: go(n.path) });
    const can = access.can;
    const acts: (Command & { allowed: boolean })[] = [
      { id: 'a:request', group: 'Actions', title: 'Request database access', subtitle: 'Ask for permissions on a database, schema or table', icon: FilePlus2, run: go('/access-requests?new=1'), allowed: true },
      { id: 'a:breakglass', group: 'Actions', title: 'Request emergency (break-glass) access', subtitle: 'Time-boxed access for an incident, reviewed afterwards', icon: Siren, run: go('/emergency-access?new=1'), allowed: true },
      { id: 'a:review', group: 'Actions', title: 'Start an access review', subtitle: 'Launch a certification campaign', icon: ClipboardCheck, run: go('/access-reviews?new=1'), allowed: can('reviews.manage') },
      {
        id: 'a:scan', group: 'Actions', title: 'Run a risk scan', subtitle: 'Reconcile security findings with current access', icon: Radar, allowed: can('risk.manage'),
        run: async () => {
          const r = await actions.runScan();
          if (r) toast('success', 'Risk scan complete', `${r.created} new, ${r.autoResolved} resolved, ${r.open} open.`);
        },
      },
      { id: 'a:connection', group: 'Actions', title: 'Add a database connection', subtitle: 'Connect a PostgreSQL database (read-only to start)', icon: PlugZap, run: go('/connectors?new=1'), allowed: can('connectors.manage') },
      { id: 'a:destination', group: 'Actions', title: 'Request a connector destination', subtitle: 'Ask an owner to approve a database host and port', icon: Globe2, run: go('/settings/destinations?new=1'), allowed: can('connectors.manage') || can('org.manage') },
      { id: 'a:assistant', group: 'Actions', title: 'Ask the PRIVEX Assistant', subtitle: 'Question your governance data (Ctrl J)', icon: Sparkles, run: () => setAssistantOpen(true), allowed: true },
      { id: 'a:theme', group: 'Actions', title: mode === 'dark' ? 'Switch to the hybrid theme' : 'Switch to the dark theme', subtitle: 'Appearance', icon: Moon, keywords: 'theme dark light appearance', run: () => setMode(mode === 'dark' ? 'hybrid' : 'dark'), allowed: true },
      { id: 'a:signout', group: 'Actions', title: 'Sign out', subtitle: 'End this session', icon: LogOut, run: async () => { await auth.signOut(); nav('/login'); }, allowed: true },
    ];
    const allowed = acts.filter((a) => a.allowed);
    const s = q.trim().toLowerCase();
    if (!s) {
      const recent = readRecent().map((p) => pages.find((n) => n.path === p)).filter((n): n is NonNullable<typeof n> => !!n).map((n) => ({ ...pageCmd(n, 'Recent'), icon: History }));
      return [...recent, ...allowed.slice(0, 4), ...pages.map((n) => pageCmd(n, 'Pages'))];
    }
    const hit = (c: Command) => `${c.title} ${c.subtitle} ${c.badge ?? ''} ${c.keywords ?? ''}`.toLowerCase().includes(s);
    const data: Command[] = globalSearch(state, q)
      .filter((r) => r.kind !== 'Page')
      .slice(0, 12)
      .map((r) => ({ id: `d:${r.kind}:${r.id}`, group: 'Data', title: r.title, subtitle: r.subtitle, badge: r.kind, run: go(r.to) }));
    return [...pages.map((n) => pageCmd(n, 'Pages')).filter(hit), ...allowed.filter(hit), ...data];
  }, [q, state, access, nav, actions, toast, setAssistantOpen, mode, setMode, auth]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    void c.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, commands.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(commands.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(commands[active]); }
  };

  let lastGroup = '';
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[12vh]" onKeyDown={onKey}>
          <m.div className="absolute inset-0 bg-[#0B1116]/45 backdrop-blur-[2px]" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} />
          <m.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            className="relative flex max-h-[70vh] w-full max-w-[620px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-pop dark:border-white/10 dark:bg-navy-900"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="flex items-center gap-3 border-b border-slate-100 px-4 dark:border-white/[0.07]">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                ref={inputRef}
                className="h-12 w-full bg-transparent text-[14px] text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
                placeholder="Search pages, actions, people, databases, tables…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                role="combobox"
                aria-expanded="true"
                aria-controls="command-palette-list"
                aria-activedescendant={commands[active] ? `cmd-${active}` : undefined}
                aria-autocomplete="list"
                autoComplete="off"
                spellCheck={false}
              />
              <span className="kbd shrink-0">Esc</span>
            </div>
            <div ref={listRef} id="command-palette-list" role="listbox" aria-label="Results" className="flex-1 overflow-y-auto p-1.5">
              {commands.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-[13.5px] font-medium text-slate-900 dark:text-white">No results for “{q}”</p>
                  <p className="mt-1 text-[12.5px] text-slate-500">Try a page name, a person, a database or a table. Only pages and actions your role allows are listed.</p>
                </div>
              ) : (
                commands.map((c, i) => {
                  const header = c.group !== lastGroup ? c.group : null;
                  lastGroup = c.group;
                  return (
                    <div key={c.id}>
                      {header && <p className="px-2.5 pb-1 pt-2.5 text-[10.5px] font-medium uppercase tracking-[0.1em] text-slate-400">{header}</p>}
                      <div
                        id={`cmd-${i}`}
                        data-idx={i}
                        role="option"
                        aria-selected={i === active}
                        onMouseMove={() => setActive(i)}
                        onClick={() => run(c)}
                        className={cx('flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors duration-100', i === active ? 'bg-slate-100 dark:bg-white/[0.07]' : '')}
                      >
                        {c.icon ? <c.icon className="h-4 w-4 shrink-0 text-slate-400" /> : <ArrowRight className="h-4 w-4 shrink-0 text-slate-300" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-slate-900 dark:text-white">{c.title}</span>
                          <span className="block truncate text-[12px] text-slate-500">{c.subtitle}</span>
                        </span>
                        {c.badge && <Badge tone="slate" className="shrink-0">{c.badge}</Badge>}
                        {i === active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <div className="flex items-center gap-4 border-t border-slate-100 px-4 py-2 text-[11.5px] text-slate-500 dark:border-white/[0.07]">
              <span><span className="kbd">↑</span> <span className="kbd">↓</span> move</span>
              <span><span className="kbd">Enter</span> open</span>
              <span><span className="kbd">Esc</span> close</span>
              <span className="ml-auto hidden sm:inline">Data search covers what your role can see</span>
            </div>
          </m.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
