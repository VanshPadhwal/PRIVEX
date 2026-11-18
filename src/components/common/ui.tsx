import { cloneElement, isValidElement, type ComponentType, type ReactElement, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Inbox, Search, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cx, initials } from '../../utils/format';

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand-600 dark:text-brand-400">{eyebrow}</p>}
        <h1 className="text-[26px] font-bold leading-tight tracking-tight text-slate-900 dark:text-white">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-sm text-slate-500 dark:text-slate-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className, title, subtitle, actions, pad = true }: { children: ReactNode; className?: string; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; pad?: boolean }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-white/[0.06]">
          <div className="min-w-0 flex-1 basis-60">
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <p className="card-sub mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

const tones = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-white/[0.06] dark:text-slate-300 dark:ring-white/10',
  blue: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/10 dark:text-brand-400 dark:ring-brand-500/25',
  green: 'bg-success-50 text-success-600 ring-success-500/25 dark:bg-success-500/10 dark:text-success-500 dark:ring-success-500/25',
  amber: 'bg-warning-50 text-warning-600 ring-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500 dark:ring-warning-500/25',
  red: 'bg-critical-50 text-critical-600 ring-critical-500/25 dark:bg-critical-500/10 dark:text-critical-500 dark:ring-critical-500/25',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-500/25',
  navy: 'bg-navy-900 text-white ring-navy-900 dark:bg-white dark:text-navy-900 dark:ring-white',
} as const;
export type Tone = keyof typeof tones;

export function Badge({ children, tone = 'slate', className, dot }: { children: ReactNode; tone?: Tone; className?: string; dot?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function StatCard({ label, value, icon: Icon, hint, tone = 'blue', to, trend }: { label: string; value: ReactNode; icon: ComponentType<{ className?: string }>; hint?: ReactNode; tone?: 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'violet'; to?: string; trend?: ReactNode }) {
  const ring = { blue: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400', green: 'bg-success-50 text-success-600 dark:bg-success-500/10 dark:text-success-500', amber: 'bg-warning-50 text-warning-600 dark:bg-warning-500/10 dark:text-warning-500', red: 'bg-critical-50 text-critical-600 dark:bg-critical-500/10 dark:text-critical-500', slate: 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300', violet: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300' }[tone];
  const inner = (
    <div className="card group flex h-full flex-col gap-3 p-4 transition hover:-translate-y-0.5 hover:shadow-pop">
      <div className="flex items-center justify-between">
        <span className={cx('grid h-9 w-9 place-items-center rounded-xl', ring)}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
        {to && <ArrowUpRight className="h-4 w-4 text-slate-300 transition group-hover:text-brand-500 dark:text-slate-600" />}
      </div>
      <div>
        <div className="text-[26px] font-bold leading-none tracking-tight text-slate-900 dark:text-white">{value}</div>
        <div className="mt-1.5 text-[13px] font-medium text-slate-600 dark:text-slate-300">{label}</div>
        {hint && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>}
        {trend}
      </div>
    </div>
  );
  return to ? <Link to={to} className="block">{inner}</Link> : inner;
}

export function EmptyState({ icon: Icon = Inbox, title, body, action }: { icon?: ComponentType<{ className?: string }>; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-white/5 dark:text-slate-500">
        <Icon className="h-6 w-6" />
      </div>
      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{title}</p>
      {body && <p className="mt-1 max-w-sm text-[13px] text-slate-500 dark:text-slate-400">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Avatar({ name, size = 32, tone }: { name: string; size?: number; tone?: string }) {
  const palette = ['#2563EB', '#4F46E5', '#0369A1', '#0F766E', '#B45309', '#BE185D', '#7C3AED', '#047857', '#C2410C'];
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
      {error ? <span className="mt-1 block text-xs font-medium text-critical-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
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
      <input className="input pl-9" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cx('flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 dark:border-white/[0.07]', className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            '-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition',
            value === t.id ? 'border-brand-500 text-brand-600 dark:text-brand-400' : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
          )}
        >
          {t.label}
          {t.count !== undefined && <span className={cx('rounded-full px-1.5 text-[11px] font-semibold', value === t.id ? 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400' : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/70 p-0.5 dark:border-white/10 dark:bg-white/5">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)} className={cx('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition', value === o.id ? 'bg-white text-slate-900 shadow-sm dark:bg-navy-800 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, tone = 'blue', className }: { value: number; tone?: 'blue' | 'green' | 'amber' | 'red'; className?: string }) {
  const bg = { blue: 'bg-brand-500', green: 'bg-success-500', amber: 'bg-warning-500', red: 'bg-critical-500' }[tone];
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
          <dt className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">{i.k}</dt>
          <dd className="mt-0.5 break-words text-sm text-slate-800 dark:text-slate-200">{i.v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Callout({ tone = 'blue', icon: Icon, title, children, className }: { tone?: 'blue' | 'amber' | 'red' | 'green' | 'slate'; icon?: ComponentType<{ className?: string }>; title?: ReactNode; children?: ReactNode; className?: string }) {
  const t = {
    blue: 'border-brand-200 bg-brand-50/70 text-brand-900 dark:border-brand-500/25 dark:bg-brand-500/[0.08] dark:text-brand-100',
    amber: 'border-warning-500/30 bg-warning-50 text-amber-900 dark:bg-warning-500/[0.08] dark:text-amber-100',
    red: 'border-critical-500/30 bg-critical-50 text-red-900 dark:bg-critical-500/[0.08] dark:text-red-100',
    green: 'border-success-500/30 bg-success-50 text-emerald-900 dark:bg-success-500/[0.08] dark:text-emerald-100',
    slate: 'border-slate-200 bg-slate-50 text-slate-800 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-200',
  }[tone];
  const ic = { blue: 'text-brand-500', amber: 'text-warning-500', red: 'text-critical-500', green: 'text-success-500', slate: 'text-slate-500' }[tone];
  return (
    <div className={cx('flex gap-3 rounded-xl border p-3.5 text-[13px] leading-relaxed', t, className)}>
      {Icon && <Icon className={cx('mt-0.5 h-[18px] w-[18px] shrink-0', ic)} />}
      <div className="min-w-0">
        {title && <p className="mb-0.5 font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function SimulatedTag({ label = 'Simulated' }: { label?: string }) {
  return <span className="chip bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">{label}</span>;
}
