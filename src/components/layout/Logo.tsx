import { cx } from '../../utils/format';

/**
 * PRIVEX brand mark: a forest shield carrying a stylised "P" formed by an access-key path,
 * with a small sage "granted" node. `inverse` is the porcelain version for forest panels.
 */
export function LogoMark({ size = 32, className, inverse }: { size?: number; className?: string; inverse?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <path d="M32 4 L55 12.5 V30 C55 44.5 45 55.5 32 60 C19 55.5 9 44.5 9 30 V12.5 Z" fill={inverse ? '#F7F7F4' : '#244B3B'} />
      <path d="M32 4 L55 12.5 V30 C55 44.5 45 55.5 32 60 Z" fill={inverse ? '#E6E6DF' : '#1D3E31'} />
      <path d="M25 19 H35 A8.5 8.5 0 0 1 35 36 H29.5 V45 H25 Z M29.5 23.5 V31.5 H35 A4 4 0 0 0 35 23.5 Z" fill={inverse ? '#244B3B' : '#fff'} />
      <circle cx="42.5" cy="42.5" r="3.4" fill={inverse ? '#6E9A82' : '#A8B8A3'} />
    </svg>
  );
}

/** Wordmark. `onDark` forces light text (dark navigation / ink panels); otherwise follows the surface. */
export function Logo({ collapsed, light, onNav, className }: { collapsed?: boolean; light?: boolean; onNav?: boolean; className?: string }) {
  return (
    <div className={cx('flex items-center gap-2.5', className)}>
      <LogoMark size={30} className="shrink-0" inverse={light} />
      {!collapsed && (
        <div className="leading-none">
          <div className={cx('text-[15.5px] font-semibold tracking-[0.14em]', onNav ? 'text-nav-active' : light ? 'text-white' : 'text-slate-900 dark:text-white')}>PRIVEX</div>
          <div className={cx('mt-[5px] text-[9.5px] font-medium uppercase tracking-[0.16em]', onNav ? 'text-nav-muted' : light ? 'text-white/60' : 'text-slate-500')}>Access Governance</div>
        </div>
      )}
    </div>
  );
}
