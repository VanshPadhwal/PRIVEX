export function compact(n: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function initials(name: string): string {
  return name
    .replace(/\(.*?\)/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function plural(n: number, word: string, pluralWord?: string): string {
  return `${n} ${n === 1 ? word : pluralWord ?? word + 's'}`;
}

export function listJoin(items: string[], conj = 'and'): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(', ')} ${conj} ${items[items.length - 1]}`;
}

export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function padId(prefix: string, n: number, width = 3): string {
  return `${prefix}-${String(n).padStart(width, '0')}`;
}

/**
 * Returns `path` only if it is a same-origin app path ("/x/y?z"), otherwise null.
 * Rejects protocol-relative ("//host"), backslash ("/\host") and absolute URLs, which some router
 * versions would treat as external redirects (GHSA-wrjc-x8rr-h8h6).
 */
export function safeInternalPath(path: string | null | undefined): string | null {
  if (!path || path.length > 512) return null;
  return /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : null;
}
