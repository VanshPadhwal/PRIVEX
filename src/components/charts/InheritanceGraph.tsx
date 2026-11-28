import { useMemo, useState } from 'react';
import type { DatabaseAsset } from '../../types';
import { aggregate, scopeKey, type EffectiveEntry } from '../../services/permissions';
import { cx } from '../../utils/format';
import { useUi } from '../../context/UiContext';

interface GNode { id: string; layer: number; label: string; sub: string; kind: 'employee' | 'group' | 'role' | 'scope'; order: number; privileged?: boolean }

const COL_W = 184;
const COL_GAP = 44;
const ROW_H = 54;
const NODE_H = 40;

function trunc(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

/**
 * Visual permission inheritance: Employee → Groups → Roles → (nested roles) → Effective scope.
 * Hover any node to highlight every path that flows through it.
 */
export function InheritanceGraph({ entries, dbs, onSelectScope, selectedScope }: { entries: EffectiveEntry[]; dbs: DatabaseAsset[]; onSelectScope?: (key: string) => void; selectedScope?: string | null }) {
  const dark = useUi().theme === 'dark';
  const [hover, setHover] = useState<string | null>(null);

  const { nodes, edges, layers, height, paths } = useMemo(() => {
    const nodeMap = new Map<string, GNode>();
    let order = 0;
    const paths: string[][] = [];
    for (const e of entries) {
      e.path.forEach((p, i) => {
        const id = `${p.type}:${p.id}`;
        const prev = nodeMap.get(id);
        if (!prev) nodeMap.set(id, { id, layer: i, label: p.label, sub: p.type === 'employee' ? 'Employee' : p.type === 'group' ? 'Group' : 'Role', kind: p.type, order: order++ });
        else prev.layer = Math.max(prev.layer, i);
      });
    }
    const maxLayer = Math.max(0, ...[...nodeMap.values()].map((n) => n.layer));
    const scopeLayer = maxLayer + 1;
    for (const a of aggregate(entries)) {
      const db = dbs.find((d) => d.id === a.databaseId);
      const obj = !a.schema ? 'entire database' : !a.table ? `${a.schema}.*` : `${a.schema}.${a.table}`;
      nodeMap.set(`scope:${a.key}`, { id: `scope:${a.key}`, layer: scopeLayer, label: `${db?.name ?? a.databaseId}`, sub: `${obj} · ${a.privileges.join(', ')}`, kind: 'scope', order: order++, privileged: a.privileges.some((p) => ['ADMIN', 'ALTER', 'DROP', 'CREATE', 'DELETE'].includes(p)) });
    }
    const edgeSet = new Map<string, { from: string; to: string; direct: boolean }>();
    for (const e of entries) {
      const ids = e.path.map((p) => `${p.type}:${p.id}`);
      ids.push(`scope:${scopeKey(e)}`);
      paths.push(ids);
      for (let i = 0; i < ids.length - 1; i++) {
        const k = `${ids[i]}>${ids[i + 1]}`;
        if (!edgeSet.has(k)) edgeSet.set(k, { from: ids[i]!, to: ids[i + 1]!, direct: e.origin === 'direct' });
      }
    }
    const layers: GNode[][] = Array.from({ length: scopeLayer + 1 }, () => []);
    for (const n of nodeMap.values()) layers[n.layer]!.push(n);
    layers.forEach((l) => l.sort((a, b) => a.order - b.order));
    const maxRows = Math.max(...layers.map((l) => l.length));
    const height = Math.max(maxRows * ROW_H + 20, 140);
    return { nodes: nodeMap, edges: [...edgeSet.values()], layers, height, paths };
  }, [entries, dbs]);

  const pos = (id: string) => {
    const n = nodes.get(id)!;
    const col = layers[n.layer]!;
    const idx = col.indexOf(n);
    const colHeight = col.length * ROW_H;
    const top = (height - colHeight) / 2;
    return { x: n.layer * (COL_W + COL_GAP) + 8, y: top + idx * ROW_H + (ROW_H - NODE_H) / 2 };
  };

  const highlighted = useMemo(() => {
    const key = hover ?? selectedScope ? (hover ?? `scope:${selectedScope}`) : null;
    if (!key) return null;
    const set = new Set<string>();
    for (const p of paths) if (p.includes(key)) for (let i = 0; i < p.length - 1; i++) set.add(`${p[i]}>${p[i + 1]}`);
    return set;
  }, [hover, selectedScope, paths]);

  if (!entries.length) return null;
  const width = layers.length * (COL_W + COL_GAP) - COL_GAP + 16;
  const headers = layers.map((_, i) => (i === 0 ? 'Identity' : i === layers.length - 1 ? 'Effective permission' : i === 1 ? 'Group / role' : 'Inherited role'));

  return (
    <div className="overflow-x-auto">
      {/* Scales down to fit the card, but never below 860px so labels stay legible. */}
      <svg viewBox={`0 -26 ${width} ${height + 26}`} width="100%" style={{ minWidth: Math.min(width, 860), maxWidth: width }} role="img" aria-label="Permission inheritance graph">
        {headers.map((h, i) => (
          <text key={h + i} x={i * (COL_W + COL_GAP) + 8} y={-10} fontSize={10.5} fontWeight={600} letterSpacing="0.06em" fill="#98A2B3">{h.toUpperCase()}</text>
        ))}
        {edges.map((e) => {
          const a = pos(e.from);
          const b = pos(e.to);
          const x1 = a.x + COL_W;
          const y1 = a.y + NODE_H / 2;
          const x2 = b.x;
          const y2 = b.y + NODE_H / 2;
          const k = `${e.from}>${e.to}`;
          const on = highlighted?.has(k);
          const dim = highlighted && !on;
          return (
            <path
              key={k}
              d={`M${x1},${y1} C${x1 + COL_GAP * 0.9},${y1} ${x2 - COL_GAP * 0.9},${y2} ${x2},${y2}`}
              fill="none"
              stroke={e.direct ? '#D69E2E' : '#16897D'}
              strokeWidth={on ? 2.4 : 1.4}
              strokeDasharray={e.direct ? '5 4' : undefined}
              opacity={dim ? 0.12 : on ? 1 : 0.55}
              style={{ transition: 'opacity .15s' }}
            />
          );
        })}
        {[...nodes.values()].map((n) => {
          const { x, y } = pos(n.id);
          const isScope = n.kind === 'scope';
          const sel = isScope && selectedScope && n.id === `scope:${selectedScope}`;
          const fill = n.kind === 'employee' ? '#101820' : dark ? (n.kind === 'group' ? '#10302D' : n.kind === 'role' ? '#1D2337' : n.privileged ? '#331A1C' : '#132C1D') : n.kind === 'group' ? '#E6F4F1' : n.kind === 'role' ? '#F0F2F9' : n.privileged ? '#FDF1F1' : '#EDF7F0';
          const stroke = n.kind === 'employee' ? '#293642' : n.kind === 'group' ? '#0F766E' : n.kind === 'role' ? '#5F6CB3' : n.privileged ? '#DC4444' : '#15803D';
          return (
            <g
              key={n.id}
              transform={`translate(${x},${y})`}
              onMouseEnter={() => setHover(n.id)}
              onMouseLeave={() => setHover(null)}
              onClick={isScope && onSelectScope ? () => onSelectScope(n.id.slice(6)) : undefined}
              className={cx(isScope && onSelectScope && 'cursor-pointer')}
            >
              <rect width={COL_W} height={NODE_H} rx={7} fill={fill} stroke={stroke} strokeWidth={sel ? 2.5 : 1} />
              <rect width={4} height={NODE_H - 16} x={0} y={8} rx={2} fill={stroke} opacity={n.kind === 'employee' ? 0 : 1} />
              <text x={12} y={17} fontSize={12} fontWeight={600} fill={n.kind === 'employee' || dark ? '#F1F5F8' : '#18232D'}>{trunc(n.label, 23)}</text>
              <text x={12} y={31} fontSize={10.5} fill={n.kind === 'employee' || dark ? '#91A0AE' : '#697586'} fontFamily={isScope ? 'JetBrains Mono, monospace' : undefined}>{trunc(n.sub, 26)}</text>
              <title>{`${n.label} — ${n.sub}`}</title>
            </g>
          );
        })}
      </svg>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-[11.5px] text-slate-500">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-6 bg-brand-500" /> Inherited path</span>
        <span className="flex items-center gap-1.5"><span className="h-0 w-6 border-t-2 border-dashed border-warning-500" /> Direct grant</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-brand-600 bg-[#E6F4F1]" /> Group</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-[#5F6CB3] bg-[#F0F2F9]" /> Role</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-success-500 bg-success-50" /> Standard access</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-critical-500 bg-critical-50" /> Write / privileged access</span>
      </div>
    </div>
  );
}
