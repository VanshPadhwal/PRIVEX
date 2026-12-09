import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Printer, FileBarChart2 } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { Card, EmptyState, PageHeader, SearchInput, Select } from '../../components/common/ui';
import { DataTable } from '../../components/tables/DataTable';
import { buildReport, REPORT_LIST, resolveReportId, type ReportRow } from '../../services/reports';
import { downloadCsv } from '../../utils/csv';
import { fmtDateTime } from '../../utils/time';
import { cx } from '../../utils/format';
import { LogoMark } from '../../components/layout/Logo';
import { ActionButton } from '../../components/common/ActionButton';

export function Reports() {
  const { state, now } = useStore();
  const { toast } = useUi();
  const [params, setParams] = useSearchParams();
  // Unknown ?report= values fall back to the first report instead of crashing the page.
  const id = resolveReportId(params.get('report'));
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [db, setDb] = useState('');
  const report = useMemo(() => buildReport(state, id, now), [state, id, now]);
  const rows = report.rows.map((r, i) => ({ ...r, idx: i })).filter((r) => (!dept || r.departmentId === dept) && (!db || r.databaseId === db) && (!q || Object.values(r.cells).join(' ').toLowerCase().includes(q.toLowerCase())));

  return (
    <div>
      <PageHeader eyebrow="Reports & analytics" title="Reports" description="Eight governance reports generated from live PRIVEX data. Filter, export to CSV or print for auditors." />
      <div className="grid gap-6 xl:grid-cols-[280px_1fr]">
        <Card pad={false} className="no-print h-fit">
          <ul className="p-1.5">
            {REPORT_LIST.map((r) => (
              <li key={r.id}>
                <button onClick={() => setParams({ report: r.id })} className={cx('flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition', r.id === id ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-white/5')}>
                  <FileBarChart2 className={cx('mt-0.5 h-4 w-4 shrink-0', r.id === id ? 'text-brand-500' : 'text-slate-400')} />
                  <span><span className={cx('block text-[13px] font-medium', r.id === id && 'text-brand-700 dark:text-brand-300')}>{r.title}</span><span className="block text-[11.5px] text-slate-500">{r.description}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <div className="min-w-0 space-y-4">
          <div className="print-only"><div className="flex items-center gap-3"><LogoMark size={36} /><div><p className="text-xl font-semibold">PRIVEX · {report.title}</p><p className="text-sm">Generated {fmtDateTime(now.toISOString())} · {rows.length} rows{state.demoMode ? ' · demo organisation (fictional data)' : ''}</p></div></div></div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {report.summary.map((s) => <div key={s.label} className="card p-4"><p className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">{s.value}</p><p className="text-[12.5px] text-slate-500">{s.label}</p></div>)}
            <div className="card p-4"><p className="text-[22px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">{rows.length}</p><p className="text-[12.5px] text-slate-500">Rows after filters</p></div>
          </div>
          <Card
            title={report.title}
            subtitle={report.description}
            pad={false}
            actions={<span className="no-print flex gap-2"><button className="btn-secondary btn-sm" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print</button><ActionButton className="btn-primary btn-sm" icon={Download} successLabel="Exported" onAction={() => { downloadCsv(`${report.id}-report.csv`, report.columns.map((c) => c.header), rows.map((r) => report.columns.map((c) => r.cells[c.key]))); toast('success', `${report.title} exported`, `${rows.length} rows.`); }}>Export CSV</ActionButton></span>}
          >
            <div className="no-print flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] md:flex-row">
              <SearchInput value={q} onChange={setQ} placeholder="Filter rows…" className="md:max-w-xs md:flex-1" />
              <Select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} className="md:w-48"><option value="">All departments</option>{state.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
              <Select aria-label="Database" value={db} onChange={(e) => setDb(e.target.value)} className="md:w-52"><option value="">All databases</option>{state.databases.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
            </div>
            <div className="no-print">
              <DataTable<ReportRow & { idx: number }>
                minWidth={Math.max(720, report.columns.length * 140)}
                key={report.id}
                rows={rows}
                rowKey={(r) => String(r.idx)}
                pageSize={15}
                dense
                empty={<EmptyState title="No rows" body="No data matches the selected filters." />}
                columns={report.columns.map((c) => ({ key: c.key, header: c.header, sortValue: (r: ReportRow) => r.cells[c.key] ?? '', render: (r: ReportRow) => <span className="text-[12.5px]">{r.cells[c.key]}</span> }))}
              />
            </div>
            <table className="print-only w-full text-[9.5px]">
              <thead><tr>{report.columns.map((c) => <th key={c.key} className="border-b p-1 text-left">{c.header}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i}>{report.columns.map((c) => <td key={c.key} className="border-b p-1">{r.cells[c.key]}</td>)}</tr>)}</tbody>
            </table>
          </Card>
        </div>
      </div>
    </div>
  );
}
