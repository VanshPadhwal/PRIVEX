/**
 * PRIVEX motion system — one place for timing, easing and reusable motion primitives.
 *
 * Rules: animate transform and opacity only (height only for small disclosures), keep
 * interactions 150–250 ms, never delay an action, and respect prefers-reduced-motion
 * (MotionConfig reducedMotion="user" in main.tsx plus the CSS guard in index.css).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, animate, m, useReducedMotion, type Transition, type Variants } from 'motion/react';
import { cx } from '../utils/format';

/* ── Tokens ─────────────────────────────────────────────────────────────── */
export const DUR = { press: 0.1, fast: 0.15, base: 0.2, slow: 0.26, count: 0.8, chart: 700 } as const;
export const EASE = {
  out: [0.22, 1, 0.36, 1] as const, // decelerate: entrances, most UI
  in: [0.4, 0, 1, 1] as const, // accelerate: exits
  inOut: [0.65, 0, 0.35, 1] as const,
};
export const STAGGER = 0.04;
export const T: Record<'fast' | 'base' | 'slow' | 'exit', Transition> = {
  fast: { type: 'tween', duration: DUR.fast, ease: EASE.out },
  base: { type: 'tween', duration: DUR.base, ease: EASE.out },
  slow: { type: 'tween', duration: DUR.slow, ease: EASE.out },
  exit: { type: 'tween', duration: DUR.fast, ease: EASE.in },
};

/* ── Variants ───────────────────────────────────────────────────────────── */
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: T.slow },
  exit: { opacity: 0, y: 4, transition: T.exit },
};
export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: T.base },
  exit: { opacity: 0, transition: T.exit },
};
/** Floating layers anchored to a trigger (menus, search results, popovers). */
export const popover: Variants = {
  hidden: { opacity: 0, y: -4, scale: 0.98 },
  show: { opacity: 1, y: 0, scale: 1, transition: T.fast },
  exit: { opacity: 0, y: -2, scale: 0.985, transition: { duration: 0.1, ease: EASE.in } },
};
/** List rows that can leave (approved request, expired grant, dismissed alert). */
export const listItem: Variants = {
  hidden: { opacity: 0, y: 4 },
  show: { opacity: 1, y: 0, transition: T.base },
  exit: { opacity: 0, x: -12, transition: T.exit },
};
export const stagger = (step = STAGGER, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: step, delayChildren: delay } },
});

/* ── Primitives ─────────────────────────────────────────────────────────── */
type DivProps = { children?: ReactNode; className?: string; id?: string; 'aria-label'?: string; 'aria-labelledby'?: string };

/** Container whose StaggerItem children enter one after another (first render only). */
export function Stagger({ children, className, step, delay, as = 'div', ...rest }: DivProps & { step?: number; delay?: number; as?: 'div' | 'ul' | 'ol' | 'section' }) {
  const C = m[as];
  return <C className={className} variants={stagger(step, delay)} initial="hidden" animate="show" {...rest}>{children}</C>;
}
export function StaggerItem({ children, className, as = 'div', ...rest }: DivProps & { as?: 'div' | 'li' | 'section' }) {
  const C = m[as];
  return <C className={className} variants={fadeUp} {...rest}>{children}</C>;
}

/** Fade-up once on mount. */
export function Reveal({ children, className, delay = 0 }: DivProps & { delay?: number }) {
  return <m.div className={className} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...T.slow, delay }}>{children}</m.div>;
}

/** Presence wrapper for anchored menus: animates in and out. */
export function Popover({ open, children, className, role, origin = 'top right' }: { open: boolean; children: ReactNode; className?: string; role?: string; origin?: string }) {
  return (
    <AnimatePresence>
      {open && <m.div role={role} className={className} style={{ transformOrigin: origin }} variants={popover} initial="hidden" animate="show" exit="exit">{children}</m.div>}
    </AnimatePresence>
  );
}

/** Height disclosure for small blocks (nav groups, inline errors). */
export function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div className={cx('overflow-hidden', className)} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1, transition: T.base }} exit={{ height: 0, opacity: 0, transition: T.exit }}>
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Cross-fades a value when it changes (status badges, severities) but not on first render,
 * so tables don't flash when they mount.
 */
export function Swap({ k, children, className }: { k: string | number; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <m.span key={k} className={cx('inline-flex', className)} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1, transition: T.base }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
        {children}
      </m.span>
    </AnimatePresence>
  );
}

const fmtNum = (n: number) => Math.round(n).toLocaleString();

/**
 * Counts up to `value`. The DOM text is written directly (no React re-render per frame),
 * the accessible text is always the true value, and later data changes animate from
 * the number currently shown. Reduced motion shows the value immediately.
 */
export function AnimatedNumber({ value, className, format = fmtNum }: { value: number; className?: string; format?: (n: number) => string }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(reduce ? value : 0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduce || shown.current === value) {
      shown.current = value;
      el.textContent = format(value);
      return;
    }
    const first = shown.current === 0;
    const controls = animate(shown.current, value, {
      duration: first ? DUR.count : 0.4,
      ease: EASE.out,
      onUpdate: (v) => { shown.current = v; el.textContent = format(v); },
      onComplete: () => { shown.current = value; el.textContent = format(value); },
    });
    return () => controls.stop();
  }, [value, reduce, format]);
  return (
    <span className={className}>
      <span aria-hidden="true" ref={ref} className="tabular-nums">{format(reduce ? value : shown.current)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}

/** Recharts animation props that follow the motion tokens and reduced-motion preference. */
export function useChartMotion() {
  const reduce = useReducedMotion();
  return { isAnimationActive: !reduce, animationDuration: DUR.chart, animationEasing: 'ease-out' as const };
}

/** True after the first paint — use to skip entrance animations on initial mount. */
export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

/* ── Skeletons ──────────────────────────────────────────────────────────── */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton rounded-md', className)} />;
}

function SkeletonHeader() {
  return (
    <div className="mb-6 space-y-2.5">
      <Skeleton className="h-3 w-40" />
      <Skeleton className="h-6 w-64" />
      <Skeleton className="h-3.5 w-full max-w-xl" />
    </div>
  );
}

/** Route-level placeholders shown while a page's code chunk loads. */
export function PageSkeleton({ variant = 'table' }: { variant?: 'dashboard' | 'table' | 'detail' }) {
  return (
    <div aria-busy="true" aria-label="Loading page" role="status">
      <SkeletonHeader />
      {variant === 'dashboard' ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <Skeleton className="h-[420px] rounded-xl" />
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[112px] rounded-xl" />)}</div>
            <Skeleton className="h-[280px] rounded-xl" />
          </div>
        </div>
      ) : variant === 'detail' ? (
        <div className="grid gap-5 xl:grid-cols-[320px_1fr]">
          <Skeleton className="h-[360px] rounded-xl" />
          <div className="space-y-5"><Skeleton className="h-[180px] rounded-xl" /><Skeleton className="h-[260px] rounded-xl" /></div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="flex gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06]"><Skeleton className="h-9 w-64" /><Skeleton className="h-9 w-40" /></div>
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 border-b border-slate-100 px-4 py-3.5 last:border-0 dark:border-white/[0.05]">
              <Skeleton className="h-7 w-7 rounded-full" /><Skeleton className="h-3.5 w-1/4" /><Skeleton className="h-3.5 w-1/5" /><Skeleton className="ml-auto h-5 w-16" />
            </div>
          ))}
        </div>
      )}
      <span className="sr-only">Loading…</span>
    </div>
  );
}
