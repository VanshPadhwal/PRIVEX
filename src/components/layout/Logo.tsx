import { useId } from 'react';
import { cx } from '../../utils/format';

/**
 * PRIVEX brand mark: a shield whose inner face carries a stylised "P" formed
 * by an access key path, with a green "granted" node — security + permission.
 */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  const gid = `pxg-${useId().replace(/:/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#60A5FA" />
          <stop offset="1" stopColor="#1D4ED8" />
        </linearGradient>
      </defs>
      <path d="M32 3 L56 12 V30 C56 45 45.5 56 32 61 C18.5 56 8 45 8 30 V12 Z" fill="#101828" stroke="rgba(255,255,255,0.12)" />
      <path d="M32 9 L50 16 V30 C50 41.5 42.5 50.5 32 54.5 C21.5 50.5 14 41.5 14 30 V16 Z" fill={`url(#${gid})`} />
      <path d="M25 20 H35 A8 8 0 0 1 35 36 H29 V45 H25 Z M29 24 V32 H35 A4 4 0 0 0 35 24 Z" fill="#fff" />
      <circle cx="42" cy="42" r="3.2" fill="#12B76A" stroke="#101828" strokeWidth="1.2" />
    </svg>
  );
}

export function Logo({ collapsed, light, className }: { collapsed?: boolean; light?: boolean; className?: string }) {
  return (
    <div className={cx('flex items-center gap-2.5', className)}>
      <LogoMark size={34} />
      {!collapsed && (
        <div className="leading-none">
          <div className={cx('text-[19px] font-extrabold tracking-[0.12em]', light ? 'text-white' : 'text-navy-900 dark:text-white')}>PRIVEX</div>
          <div className={cx('mt-1 text-[9.5px] font-medium uppercase tracking-[0.16em]', light ? 'text-slate-400' : 'text-slate-500')}>Access Governance</div>
        </div>
      )}
    </div>
  );
}
