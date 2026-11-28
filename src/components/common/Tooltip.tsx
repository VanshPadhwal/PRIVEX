import { cloneElement, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

type Side = 'top' | 'bottom' | 'right';

/**
 * Small accessible tooltip rendered in a portal so it is never clipped by scroll containers.
 * Shows on hover and keyboard focus after a short delay; the child keeps its own aria-label.
 */
export function Tooltip({ label, side = 'bottom', children, disabled }: { label: string; side?: Side; children: ReactElement; disabled?: boolean }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLElement | null>(null);
  const timer = useRef<number>();

  const show = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (side === 'right') setPos({ x: r.right + 8, y: r.top + r.height / 2 });
      else if (side === 'top') setPos({ x: r.left + r.width / 2, y: r.top - 6 });
      else setPos({ x: r.left + r.width / 2, y: r.bottom + 6 });
    }, 350);
  }, [side]);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setPos(null);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return;
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [pos, hide]);

  const props = children.props as Record<string, unknown>;
  const child = cloneElement(children, {
    ref: (n: HTMLElement | null) => { ref.current = n; },
    onMouseEnter: (e: unknown) => { (props.onMouseEnter as ((e: unknown) => void) | undefined)?.(e); if (!disabled) show(); },
    onMouseLeave: (e: unknown) => { (props.onMouseLeave as ((e: unknown) => void) | undefined)?.(e); hide(); },
    onFocus: (e: unknown) => { (props.onFocus as ((e: unknown) => void) | undefined)?.(e); if (!disabled) show(); },
    onBlur: (e: unknown) => { (props.onBlur as ((e: unknown) => void) | undefined)?.(e); hide(); },
    onClick: (e: unknown) => { (props.onClick as ((e: unknown) => void) | undefined)?.(e); hide(); },
  } as Record<string, unknown>);

  const transform = side === 'right' ? 'translate(0,-50%)' : side === 'top' ? 'translate(-50%,-100%)' : 'translate(-50%,0)';
  return (
    <>
      {child}
      {pos && !disabled && createPortal(
        <div role="tooltip" className="pointer-events-none fixed z-[90] animate-fadeIn whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11.5px] font-medium text-white shadow-pop dark:bg-navy-700" style={{ left: pos.x, top: pos.y, transform }}>
          {label}
        </div>,
        document.body,
      )}
    </>
  );
}
