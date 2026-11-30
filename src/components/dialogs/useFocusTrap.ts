import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps keyboard focus inside an open dialog: focuses the first field (`initial: 'first'`, for forms)
 * or the dialog container (`initial: 'container'`, for read-only panels such as detail drawers),
 * cycles Tab / Shift+Tab within it, and returns focus to the element that opened it on close.
 */
export function useFocusTrap(ref: RefObject<HTMLElement>, open: boolean, initial: 'first' | 'container' = 'first') {
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const focusables = () => [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null || el === document.activeElement);

    // Wait one frame so the dialog is in the DOM (it animates in from opacity 0).
    const raf = requestAnimationFrame(() => {
      const root = ref.current;
      if (!root || root.contains(document.activeElement)) return;
      if (initial === 'container') { root.focus({ preventScroll: true }); return; }
      const first = focusables().find((el) => !el.hasAttribute('data-autofocus-skip') && el.getAttribute('aria-label') !== 'Close') ?? focusables()[0];
      (first ?? root).focus({ preventScroll: true });
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !ref.current) return;
      const list = focusables();
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !ref.current.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !ref.current.contains(active))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      // Restore focus to the opener if it is still on the page.
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open, ref, initial]);
}
