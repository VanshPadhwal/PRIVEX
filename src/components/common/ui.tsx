import { cloneElement, isValidElement, useState, type ComponentType, type ReactElement, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Inbox, Search, ArrowUpRight, CloudOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { m, AnimatePresence } from 'motion/react';
import { AnimatedNumber, SPRING_SOFT, T } from '../../motion';
import { cx, initials } from '../../utils/format';

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="mb-2 text-[12.5px] font-medium text-brand-600 dark:text-brand-300">{eyebrow}</p>}
        <h1 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.028em] text-slate-900 dark:text-white sm:text-[30px]">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-slate-500 dark:text-slate-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className, title, subtitle, actions, pad = true }: { children: ReactNode; className?: string; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; pad?: boolean }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-6 py-4 dark:border-white/[0.06]">
          <div className="min-w-0 flex-1 basis-60">
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <p className="card-sub mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={pad ? 'p-6' : ''}>{children}</div>
    </section>
  );
}

const tones = {
  slate: 'bg-slate-100 text-slate-600 ring-slate-200/70 dark:bg-white/[0.06] dark:text-slate-300 dark:ring-white/10',
  blue: 'bg-info-50 text-info-700 ring-info-200/80 dark:bg-info-500/10 dark:text-info-400 dark:ring-info-500/25',
  teal: 'bg-brand-50 text-brand-700 ring-brand-200/80 dark:bg-brand-500/10 dark:text-brand-300 dark:ring-brand-500/25',
  green: 'bg-success-50 text-success-700 ring-success-200/80 dark:bg-success-500/10 dark:text-success-500 dark:ring-success-500/25',
  amber: 'bg-warning-50 text-warning-700 ring-warning-200/80 dark:bg-warning-500/10 dark:text-warning-500 dark:ring-warning-500/25',
  red: 'bg-critical-50 text-critical-700 ring-critical-200/80 dark:bg-critical-500/10 dark:text-[#E8A39B] dark:ring-critical-500/25',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200/80 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-500/25',
  navy: 'bg-slate-900 text-white ring-slate-900 dark:bg-white dark:text-slate-900 dark:ring-white',
} as const;
export type Tone = keyof typeof tones;

export function Badge({ children, tone = 'slate', className, dot }: { children: ReactNode; tone?: Tone; className?: string; dot?: boolean }) {
  return (
    <span className={cx('inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-medium ring-1 ring-inset', tones[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function StatCard({ label, value, icon: Icon, hint, tone = 'blue', to, trend }: { label: string; value: ReactNode; icon: ComponentType<{ className?: string }>; hint?: ReactNode; tone?: 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'violet'; to?: string; trend?: ReactNode }) {
  const accent = { blue: 'text-brand-600 dark:text-brand-400', green: 'text-success-600 dark:text-success-500', amber: 'text-warning-600 dark:text-warning-500', red: 'text-critical-600 dark:text-[#E8A39B]', slate: 'text-slate-500 dark:text-slate-400', violet: 'text-violet-600 dark:text-violet-300' }[tone];
  const inner = (
    <div className={cx('card group flex h-full flex-col justify-between gap-5 p-5', to && 'card-hover')}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium leading-snug text-slate-500 dark:text-slate-400">{label}</span>
        <span className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-50 ring-1 ring-inset ring-slate-200/60 transition-transform duration-300 ease-out group-hover:-translate-y-0.5 dark:bg-white/[0.04] dark:ring-white/[0.08]', accent)}>
          <Icon className="h-[15px] w-[15px]" />
        </span>
      </div>
      <div>
        <div className="flex items-end justify-between gap-2">
          <div className="text-[30px] font-semibold leading-none tracking-[-0.03em] text-slate-900 tabular-nums dark:text-white">{typeof value === 'number' ? <AnimatedNumber value={value} /> : value}</div>
          {to && <ArrowUpRight className="h-4 w-4 text-slate-300 opacity-0 transition duration-200 group-hover:translate-x-0.5 group-hover:opacity-100 group-hover:text-brand-600 dark:text-slate-600 dark:group-hover:text-brand-400" />}
        </div>
        {hint && <div className="mt-1.5 text-[12px] text-slate-500 dark:text-slate-400">{hint}</div>}
        {trend}
      </div>
    </div>
  );
  return to ? <Link to={to} className="block rounded-card">{inner}</Link> : inner;
}

export function EmptyState({ icon: Icon = Inbox, title, body, action }: { icon?: ComponentType<{ className?: string }>; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <m.div className="flex flex-col items-center justify-center px-6 py-14 text-center" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={T.slow}>
      <div className="float-soft mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100 dark:bg-brand-500/10 dark:text-brand-300 dark:ring-brand-500/20">
        <Icon className="h-5 w-5" />
      </div>
      <p className="text-[15px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-slate-100">{title}</p>
      {body && <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-slate-500 dark:text-slate-400">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </m.div>
  );
}

/** A section whose data failed to load: says why and offers a retry (never an endless "Loading…"). */
export function LoadFailed({ what, message, onRetry }: { what: string; message: string; onRetry: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="alert">
      <EmptyState
        icon={CloudOff}
        title={`${what} could not be loaded`}
        body={message}
        action={<button className="btn-secondary" disabled={busy} onClick={async () => { setBusy(true); try { await onRetry(); } finally { setBusy(false); } }}>{busy ? 'Retrying…' : 'Try again'}</button>}
      />
    </div>
  );
}

export const loadErrorMessage = (e: unknown) => (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string' ? (e as { message: string }).message : 'The PRIVEX server did not respond.');

export function Avatar({ name, size = 32, tone }: { name: string; size?: number; tone?: string }) {
  const palette = ['#244B3B', '#4D6787', '#565952', '#3E6B55', '#806A4C', '#5F7B9C', '#4F8A62', '#8C5A48', '#66553D'];
  const h = [...name].reduce((s, c) => s + c.charCodeAt(0), 0);
  return (
    <span className="grid shrink-0 place-items-center rounded-full font-semibold text-white" style={{ width: size, height: size, fontSize: size * 0.38, background: tone ?? palette[h % palette.length] }}>
      {initials(name)}
    </span>
  );
}

export function Field({ label, error, hint, children, required }: { label: string; error?: string; hint?: ReactNode; children: ReactNode; required?: boolean }) {
  return (
    <label className="block">
      <span className="label">
        {label}
        {required && <span className="ml-0.5 text-critical-500">*</span>}
      </span>
      {isValidElement(children) ? cloneElement(children as ReactElement<{ 'aria-label'?: string; 'aria-invalid'?: boolean }>, { 'aria-label': (children.props as { 'aria-label'?: string })['aria-label'] ?? label, 'aria-invalid': error ? true : undefined }) : children}
      {/* Validation messages slide in under the field and are announced; hints show when there is no error. */}
      <AnimatePresence initial={false} mode="wait">
        {error ? (
          <m.span key="err" role="alert" className="mt-1 flex items-center gap-1 text-xs font-medium text-critical-600 dark:text-[#E8A39B]" initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0, transition: T.fast }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
            {error}
          </m.span>
        ) : hint ? (
          <m.span key="hint" className="mt-1 block text-xs text-slate-500" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: T.fast }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>{hint}</m.span>
        ) : null}
      </AnimatePresence>
    </label>
  );
}

export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx('input pr-8', className)} {...p}>
      {children}
    </select>
  );
}

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('input', className)} maxLength={p.type === 'date' ? undefined : 200} {...p} />;
}

export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('textarea', className)} maxLength={1000} {...p} />;
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cx('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input className="input pl-9" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder.replace(/…$/, '')} />
    </div>
  );
}

let tabsSeq = 0;
export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void; className?: string }) {
  // Each Tabs instance gets its own shared-layout id so indicators never jump between tab rows.
  const [lid] = useState(() => `tabs-${++tabsSeq}`);
  return (
    <div className={cx('flex w-fit max-w-full gap-0.5 overflow-x-auto overflow-y-hidden rounded-full bg-slate-200/60 p-1 dark:bg-white/[0.06]', className)} role="tablist">
      {tabs.map((t) => {
        const on = value === t.id;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={cx('relative flex h-8 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors duration-200', on ? 'text-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200')}
          >
            {/* The selected pill glides between tabs on a soft spring. */}
            {on && <m.span layoutId={lid} className="absolute inset-0 rounded-full bg-white shadow-[0_1px_2px_rgba(36,37,34,0.08),0_2px_8px_-4px_rgba(36,37,34,0.12)] dark:bg-navy-700" transition={SPRING_SOFT} />}
            <span className="relative flex items-center gap-2 [&_svg]:h-3.5 [&_svg]:w-3.5">{t.label}</span>
            {t.count !== undefined && <span className={cx('relative rounded-full px-1.5 text-[11px] font-medium tabular-nums leading-[18px]', on ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'bg-slate-200/70 text-slate-500 dark:bg-white/10 dark:text-slate-400')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex flex-wrap rounded-full bg-slate-200/60 p-1 dark:bg-white/5">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)} aria-pressed={value === o.id} className={cx('flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition duration-200', value === o.id ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(36,37,34,0.08)] ring-1 ring-slate-200/50 dark:bg-navy-700 dark:text-white dark:ring-white/10' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, tone = 'blue', className }: { value: number; tone?: 'blue' | 'green' | 'amber' | 'red'; className?: string }) {
  const bg = { blue: 'bg-brand-600 dark:bg-brand-400', green: 'bg-success-500', amber: 'bg-warning-500', red: 'bg-critical-500' }[tone];
  return (
    <div className={cx('h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10', className)}>
      <div className={cx('h-full rounded-full transition-all duration-500', bg)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function KeyValue({ items, cols = 2 }: { items: { k: string; v: ReactNode }[]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cx('grid gap-x-6 gap-y-3', cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3')}>
      {items.map((i) => (
        <div key={i.k} className="min-w-0">
          <dt className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">{i.k}</dt>
          <dd className="mt-0.5 break-words text-sm text-slate-800 dark:text-slate-200">{i.v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Callout({ tone = 'blue', icon: Icon, title, children, className }: { tone?: 'blue' | 'amber' | 'red' | 'green' | 'slate'; icon?: ComponentType<{ className?: string }>; title?: ReactNode; children?: ReactNode; className?: string }) {
  const t = {
    blue: 'border-info-200 bg-info-50/70 text-slate-800 dark:border-info-500/25 dark:bg-info-500/[0.08] dark:text-slate-200',
    amber: 'border-warning-200 bg-warning-50 text-slate-800 dark:border-warning-500/25 dark:bg-warning-500/[0.08] dark:text-slate-200',
    red: 'border-critical-200 bg-critical-50 text-slate-800 dark:border-critical-500/25 dark:bg-critical-500/[0.08] dark:text-slate-200',
    green: 'border-success-200 bg-success-50 text-slate-800 dark:border-success-500/25 dark:bg-success-500/[0.08] dark:text-slate-200',
    slate: 'border-slate-200 bg-slate-50 text-slate-800 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-200',
  }[tone];
  const ic = { blue: 'text-info-600 dark:text-info-400', amber: 'text-warning-600 dark:text-warning-500', red: 'text-critical-600 dark:text-critical-500', green: 'text-success-600 dark:text-success-500', slate: 'text-slate-500' }[tone];
  return (
    <div className={cx('flex gap-3 rounded-xl border p-4 text-[13px] leading-relaxed', t, className)}>
      {Icon && <Icon className={cx('mt-0.5 h-[18px] w-[18px] shrink-0', ic)} />}
      <div className="min-w-0">
        {title && <p className="mb-0.5 font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function SimulatedTag({ label = 'Simulated' }: { label?: string }) {
  return <span className="chip bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200/80 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-500/25">{label}</span>;
}
