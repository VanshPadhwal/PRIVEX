import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Check } from 'lucide-react';
import { cx } from '../../utils/format';

type State = 'idle' | 'loading' | 'success';

/**
 * Button with built-in loading and success feedback.
 *
 * The action runs immediately on click — feedback never delays it. A returned promise shows a
 * spinner until it settles; afterwards the leading icon briefly turns into a check. The label and
 * width stay the same so nothing shifts, and the state is announced to screen readers.
 */
export function ActionButton({
  onAction,
  children,
  icon: Icon,
  className = 'btn-secondary',
  successLabel = 'Done',
  loading: loadingProp,
  disabled,
  type = 'button',
  title,
  'aria-label': ariaLabel,
}: {
  onAction?: () => void | boolean | Promise<unknown>;
  children: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  className?: string;
  /** Spoken (and shown on icon-only buttons) after success. */
  successLabel?: string;
  /** Externally controlled loading state (e.g. form submission in progress). */
  loading?: boolean;
  disabled?: boolean;
  type?: 'button' | 'submit';
  title?: string;
  'aria-label'?: string;
}) {
  const [state, setState] = useState<State>('idle');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const busy = loadingProp || state === 'loading';

  const run = async () => {
    if (!onAction || busy) return;
    window.clearTimeout(timer.current);
    const result = onAction();
    // `false` means the action was refused (validation etc.): no success state.
    if (result === false) return;
    if (result instanceof Promise) {
      setState('loading');
      try { await result; } catch { setState('idle'); return; }
    }
    setState('success');
    timer.current = window.setTimeout(() => setState('idle'), 1600);
  };

  const iconKey = busy ? 'loading' : state === 'success' ? 'success' : 'idle';
  return (
    <button type={type} className={cx(className, state === 'success' && 'ring-2 ring-success-500/25')} onClick={run} disabled={disabled || busy} title={title} aria-label={ariaLabel} aria-busy={busy || undefined}>
      {(Icon || busy || state === 'success') && (
        <span className="relative grid h-4 w-4 place-items-center">
          <AnimatePresence mode="wait" initial={false}>
            <m.span key={iconKey} className="grid place-items-center" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ duration: 0.12 }}>
              {busy ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent opacity-80" />
              ) : state === 'success' ? (
                <Check className="h-4 w-4 text-current" strokeWidth={2.5} />
              ) : Icon ? (
                <Icon className="h-4 w-4" />
              ) : null}
            </m.span>
          </AnimatePresence>
        </span>
      )}
      {children}
      <span className="sr-only" aria-live="polite">{busy ? 'Working…' : state === 'success' ? successLabel : ''}</span>
    </button>
  );
}
