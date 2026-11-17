import { differenceInHours, differenceInMinutes, format, formatDistanceStrict } from 'date-fns';

/** The simulated "current time": wall-clock plus the demo time-offset. */
export function simNow(offsetMs: number): Date {
  return new Date(Date.now() + offsetMs);
}

export function addHoursIso(base: Date, hours: number): string {
  return new Date(base.getTime() + hours * 3_600_000).toISOString();
}

export function daysAgoIso(base: Date, days: number, hourOfDay?: number): string {
  const d = new Date(base.getTime() - days * 86_400_000);
  if (hourOfDay !== undefined) d.setHours(hourOfDay, (days * 7) % 60, 0, 0);
  return d.toISOString();
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  return format(new Date(iso), 'dd MMM yyyy');
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  return format(new Date(iso), 'dd MMM yyyy, HH:mm');
}

export function relative(iso: string | null | undefined, now: Date): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  const s = formatDistanceStrict(d, now, { roundingMethod: 'floor' });
  return d.getTime() > now.getTime() ? `in ${s}` : `${s} ago`;
}

export function hoursUntil(iso: string, now: Date): number {
  return differenceInHours(new Date(iso), now);
}

/** Human duration such as "3d 4h" or "45m". */
export function durationLabel(fromIso: string, toIso: string): string {
  const mins = Math.max(0, differenceInMinutes(new Date(toIso), new Date(fromIso)));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${d}d${h ? ` ${h}h` : ''}`;
  if (h > 0) return `${h}h${m ? ` ${m}m` : ''}`;
  return `${m}m`;
}

export function hoursLabel(hours: number | null): string {
  if (hours === null) return 'Permanent';
  if (hours < 24) return `${hours} hours`;
  const d = hours / 24;
  return `${Number.isInteger(d) ? d : d.toFixed(1)} day${d === 1 ? '' : 's'}`;
}
