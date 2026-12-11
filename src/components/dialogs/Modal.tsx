import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useFocusTrap } from './useFocusTrap';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { X, AlertTriangle } from 'lucide-react';
import { cx } from '../../utils/format';

const EASE = [0.22, 1, 0.36, 1] as const;

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
}

function Backdrop({ onClose }: { onClose: () => void }) {
  return (
    <m.div
      className="absolute inset-0 bg-[#242522]/25 backdrop-blur-[3px]"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
    />
  );
}

function Header({ id, title, subtitle, onClose, focus, asHeading = true }: { id: string; title: ReactNode; subtitle?: ReactNode; onClose: () => void; focus?: boolean; asHeading?: boolean }) {
  const T = asHeading ? 'h3' : 'div';
  return (
    <div className={cx('flex items-start justify-between gap-4 border-b px-6 py-4', focus ? 'border-ink-border bg-ink-bg text-ink-text rounded-t-[20px]' : 'border-slate-100 dark:border-white/[0.07]')}>
      <div className="min-w-0">
        <T id={id} className={cx('text-[15px] font-semibold tracking-[-0.01em]', focus ? 'text-ink-text' : 'text-slate-900 dark:text-white')}>{title}</T>
        {subtitle && <div className={cx('mt-0.5 text-[12.5px]', focus ? 'text-ink-muted' : 'text-slate-500 dark:text-slate-400')}>{subtitle}</div>}
      </div>
      <button onClick={onClose} className={cx('btn -mr-2 h-8 w-8 p-0', focus ? 'text-ink-muted hover:bg-ink-elev hover:text-ink-text' : 'btn-icon h-8 w-8')} aria-label="Close">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Centred dialog (bottom sheet on phones). `focus` gives it the dark "ink" header used for
 * high-consequence flows such as break-glass access.
 */
export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', focus }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; focus?: boolean }) {
  useEscape(open, onClose);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(ref, open);
  const w = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size];
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
          <Backdrop onClose={onClose} />
          <m.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className={cx('relative flex max-h-[92vh] outline-none w-full flex-col rounded-t-[20px] bg-white shadow-pop ring-1 ring-slate-900/[0.05] dark:bg-navy-900 dark:ring-white/10 sm:rounded-[20px]', w)}
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.985, transition: { duration: 0.14, ease: EASE } }}
            transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.8 }}
          >
            <Header id={titleId} title={title} subtitle={subtitle} onClose={onClose} focus={focus} />
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
            {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-6 py-4 dark:border-white/[0.07] sm:rounded-b-[20px]">{footer}</div>}
          </m.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-2xl' }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  useEscape(open, onClose);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useFocusTrap(ref, open, 'container');
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <Backdrop onClose={onClose} />
          <m.aside
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className={cx('relative flex h-full outline-none w-full flex-col bg-white shadow-pop ring-1 ring-slate-900/[0.05] dark:bg-navy-900 dark:ring-white/10 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:rounded-[20px]', width)}
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 28, opacity: 0, transition: { duration: 0.16, ease: EASE } }}
            transition={{ type: 'spring', stiffness: 360, damping: 36, mass: 0.8 }}
          >
            <Header id={titleId} title={title} subtitle={subtitle} onClose={onClose} asHeading={false} />
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
            {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-6 py-4 dark:border-white/[0.07] sm:rounded-b-[20px]">{footer}</div>}
          </m.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, body, confirmLabel = 'Confirm', danger, children }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean; children?: ReactNode }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={
        <span className="flex items-center gap-2">
          {danger && <AlertTriangle className="h-[18px] w-[18px] text-critical-500" />}
          {title}
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button
            className={danger ? 'btn-danger' : 'btn-primary'}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {body && <div className="text-[13.5px] leading-relaxed text-slate-600 dark:text-slate-300">{body}</div>}
      {children}
    </Modal>
  );
}
