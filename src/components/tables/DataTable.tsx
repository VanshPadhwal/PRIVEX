import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { m } from 'motion/react';
import { cx } from '../../utils/format';
import { Swap } from '../../motion';
import { EmptyState } from '../common/ui';

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Value used for sorting; omit to make the column unsortable. */
  sortValue?: (row: T) => string | number;
  className?: string;
  headerClassName?: string;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  empty,
  pageSize = 12,
  initialSort,
  dense,
  selectedKey,
  minWidth = 640,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  pageSize?: number;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  dense?: boolean;
  /** Minimum table width in px before horizontal scrolling kicks in (default 640). */
  minWidth?: number;
  selectedKey?: string | null;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const sv = col.sortValue;
    return [...rows].sort((a, b) => {
      const x = sv(a);
      const y = sv(b);
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.dir === 'asc' ? r : -r;
    });
  }, [rows, sort, columns]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const p = Math.min(page, pages - 1);
  const visible = sorted.slice(p * pageSize, p * pageSize + pageSize);

  if (!rows.length) return <>{empty ?? <EmptyState title="Nothing to show" body="No records match the current filters." />}</>;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0" style={{ minWidth }}>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} className={cx('th', c.headerClassName)}>
                    {c.sortValue ? (
                      <button
                        className="inline-flex items-center gap-1 uppercase hover:text-slate-800 dark:hover:text-slate-200"
                        onClick={() => setSort(active ? { key: c.key, dir: sort!.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' })}
                      >
                        {c.header}
                        {active ? sort!.dir === 'asc' ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" /> : <ChevronsUpDown className="h-3.5 w-3.5 opacity-40" />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          {/* Rows cross-fade when the page or sort changes; individual cells are never animated. */}
          <m.tbody key={`${p}:${sort?.key ?? ''}:${sort?.dir ?? ''}`} initial={{ opacity: 0.35 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
            {visible.map((r) => {
              const k = rowKey(r);
              return (
                <tr
                  key={k}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  aria-selected={selectedKey != null ? selectedKey === k : undefined}
                  className={cx('tr-hover', onRowClick && 'cursor-pointer', selectedKey === k && 'tr-selected')}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={cx('td', dense && 'py-2', c.className)}>
                      {c.render(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </m.tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between px-4 py-3 text-[13px] text-slate-500 dark:text-slate-400">
          <span>
            {p * pageSize + 1}–{Math.min(sorted.length, (p + 1) * pageSize)} of {sorted.length}
          </span>
          <div className="flex items-center gap-1">
            <button className="btn-ghost btn-sm" disabled={p === 0} onClick={() => setPage(p - 1)} aria-label="Previous page">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-2 tabular-nums">Page <Swap k={p}><span>{p + 1}</span></Swap> / {pages}</span>
            <button className="btn-ghost btn-sm" disabled={p >= pages - 1} onClick={() => setPage(p + 1)} aria-label="Next page">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
