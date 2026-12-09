import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Radar, ShieldAlert, ShieldCheck, Search as SearchIcon, ListChecks, Wrench, MessageSquarePlus, ArrowRight, Download, Gauge } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { useLookup } from '../../hooks/useLookup';
import { usePermissions } from '../../hooks/usePermissions';
import { ADMIN_ONLY_MESSAGE } from '../../services/authz';
import { Badge, Callout, Card, EmptyState, Field, KeyValue, PageHeader, SearchInput, Select, StatCard, Textarea } from '../../components/common/ui';
import { FindingStatusBadge, SeverityBadge } from '../../components/common/badges';
import { DataTable } from '../../components/tables/DataTable';
import { ConfirmDialog, Drawer } from '../../components/dialogs/Modal';
import { DETECTION_THRESHOLDS, RISK_TYPE_LABEL, isOpenFinding, riskScore, SEVERITY_ORDER } from '../../services/risk';
import { remediationOptions, type RemediationOption } from '../../services/remediation';
import { fmtDateTime, relative } from '../../utils/time';
import { downloadCsv } from '../../utils/csv';
import type { FindingStatus, RiskType } from '../../types';
import { ActionButton } from '../../components/common/ActionButton';
import { useChartMotion } from '../../motion';

export function RiskCenter() {
  const { state, now, actions } = useStore();
  const { toast } = useUi();
  const L = useLookup();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [sev, setSev] = useState('');
  const [status, setStatus] = useState<'open' | 'all' | 'closed'>('open');
  const [note, setNote] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [newStatus, setNewStatus] = useState<FindingStatus>('Investigating');
  const [confirm, setConfirm] = useState<RemediationOption | null>(null);
  const finding = state.findings.find((f) => f.id === params.get('finding'));
  const P = usePermissions();
  const chart = useChartMotion();

  const rows = useMemo(() => state.findings
    .filter((f) => (status === 'all' || (status === 'open' ? isOpenFinding(f) : !isOpenFinding(f))) && (!type || f.type === type) && (!sev || f.severity === sev))
    .filter((f) => !q || `${f.id} ${f.title} ${f.resource} ${L.empName(f.employeeId)}`.toLowerCase().includes(q.toLowerCase())), [state.findings, status, type, sev, q, L]);

  const open = state.findings.filter(isOpenFinding);
  const byType = (Object.keys(RISK_TYPE_LABEL) as RiskType[]).map((t) => ({ name: RISK_TYPE_LABEL[t], value: open.filter((f) => f.type === t).length })).filter((x) => x.value);
  const score = riskScore(state.findings);
  const options = finding ? remediationOptions(state, finding, now) : [];
  const related = finding ? state.audit.filter((e) => e.details.includes(finding.id)).sort((a, b) => b.timestamp.localeCompare(a.timestamp)) : [];

  return (
    <div>
      <PageHeader
        eyebrow="Explainable risk detection"
        title="Risk Monitoring"
        description="PRIVEX continuously evaluates access against nine detection rules. Every finding shows its evidence, why it matters and how to fix it — and metrics update as soon as a finding is remediated."
        actions={
          <>
            <ActionButton className="btn-secondary" icon={Download} successLabel="Exported" onAction={() => { downloadCsv('risk-findings.csv', ['Risk ID', 'Severity', 'Type', 'Title', 'Affected resource', 'Employee', 'Status', 'Detected', 'Resolved', 'Evidence', 'Remediation'], state.findings.map((f) => [f.id, f.severity, RISK_TYPE_LABEL[f.type], f.title, f.resource, L.empName(f.employeeId), f.status, f.detectedAt, f.resolvedAt, f.evidence.join(' | '), f.remediation])); toast('success', 'Findings exported'); }}>Export</ActionButton>
            <ActionButton className="btn-primary" icon={Radar} successLabel="Scan complete" onAction={async () => { const r = await actions.runScan(); if (!r) return false; toast('success', 'Detection scan complete', `${r.created} new, ${r.autoResolved} resolved, ${r.reopened} reopened · ${r.open} open findings.`); }}>Run detection scan</ActionButton>
          </>
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Risk score" value={`${score}/100`} icon={Gauge} tone={score > 60 ? 'red' : score > 30 ? 'amber' : 'green'} hint="severity-weighted, lower is better" />
        <StatCard label="Critical open" value={open.filter((f) => f.severity === 'Critical').length} icon={ShieldAlert} tone="red" />
        <StatCard label="High open" value={open.filter((f) => f.severity === 'High').length} icon={ShieldAlert} tone="amber" />
        <StatCard label="Under investigation" value={open.filter((f) => f.status === 'Investigating').length} icon={SearchIcon} tone="blue" />
        <StatCard label="Remediated" value={state.findings.filter((f) => f.status === 'Remediated').length} icon={ShieldCheck} tone="green" hint={`${state.findings.filter((f) => f.status === 'Risk Accepted' || f.status === 'False Positive').length} accepted / dismissed`} />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card title="Open findings by detection rule" subtitle="Each bar is a rule PRIVEX evaluates on every access change">
          {byType.length ? (
            <div style={{ height: Math.max(200, byType.length * 30 + 40) }}>
              <ResponsiveContainer>
                <BarChart data={byType} layout="vertical" margin={{ left: 12, right: 16 }}>
                  <CartesianGrid horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="name" width={190} interval={0} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: 'rgba(152,162,179,.1)' }} />
                  <Bar dataKey="value" name="Open findings" radius={[0, 3, 3, 0]} barSize={12} fill="#0F766E" {...chart} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <EmptyState icon={ShieldCheck} title="No open findings" body="Great work — every detected risk is closed." />}
        </Card>
        <Card title="Detection rules" subtitle="Thresholds used by the engine">
          <ul className="space-y-1.5 text-[12.5px] text-slate-600 dark:text-slate-300">
            <li>• Dormant: no sign-in for ≥ {DETECTION_THRESHOLDS.dormantDays} days</li>
            <li>• Unused permission: direct grant idle ≥ {DETECTION_THRESHOLDS.unusedDays} days</li>
            <li>• Long-running temporary: &gt; {DETECTION_THRESHOLDS.longTemporaryDays} days or ≥ 2 extensions</li>
            <li>• Unusual pattern: ≥ {DETECTION_THRESHOLDS.offHoursSessions} off-hours sessions or ≥ 2M rows read / 30d</li>
            <li>• Excessive privilege: production DDL/ADMIN held outside the DBA function</li>
            <li>• Conflicting permissions: segregation-of-duties rule pairs</li>
            <li>• Sensitive exposure: database-wide group grants on Restricted data</li>
            <li>• Shared credentials and former employees with access</li>
          </ul>
        </Card>
      </div>

      <Card pad={false}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] lg:flex-row">
          <SearchInput value={q} onChange={setQ} placeholder="Search findings…" className="lg:max-w-xs lg:flex-1" />
          <Select aria-label="Risk type" value={type} onChange={(e) => setType(e.target.value)} className="lg:w-60"><option value="">All risk types</option>{Object.entries(RISK_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select aria-label="Severity" value={sev} onChange={(e) => setSev(e.target.value)} className="lg:w-40"><option value="">All severities</option>{SEVERITY_ORDER.map((s) => <option key={s}>{s}</option>)}</Select>
          <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as 'open' | 'all' | 'closed')} className="lg:w-44"><option value="open">Open & investigating</option><option value="closed">Closed</option><option value="all">All statuses</option></Select>
        </div>
        <DataTable
          minWidth={920}
          rows={rows}
          rowKey={(f) => f.id}
          onRowClick={(f) => setParams({ finding: f.id })}
          initialSort={{ key: 'sev', dir: 'asc' }}
          empty={<EmptyState icon={ShieldCheck} title="No findings match" body="Adjust the filters, or run a detection scan." />}
          columns={[
            { key: 'id', header: 'Risk ID', sortValue: (f) => f.id, render: (f) => <span className="mono font-semibold">{f.id}</span> },
            { key: 'sev', header: 'Severity', sortValue: (f) => SEVERITY_ORDER.indexOf(f.severity), render: (f) => <SeverityBadge s={f.severity} /> },
            { key: 't', header: 'Finding', sortValue: (f) => f.title, render: (f) => <span><span className="block max-w-[420px] text-[13px] font-medium text-slate-900 dark:text-white">{f.title}</span><span className="text-[11.5px] text-slate-500">{RISK_TYPE_LABEL[f.type]}</span></span> },
            { key: 'r', header: 'Affected resource', render: (f) => <span className="line-clamp-2 max-w-[240px] font-mono text-[11.5px] text-slate-500">{f.resource}</span> },
            { key: 's', header: 'Status', sortValue: (f) => f.status, render: (f) => <FindingStatusBadge s={f.status} /> },
            { key: 'd', header: 'Detected', sortValue: (f) => f.detectedAt, render: (f) => <span className="text-[12.5px] text-slate-500">{relative(f.detectedAt, now)}</span> },
          ]}
        />
      </Card>

      <Drawer open={!!finding} onClose={() => setParams({})} width="max-w-3xl" title={finding && <span className="flex flex-wrap items-center gap-2"><span className="mono">{finding.id}</span><SeverityBadge s={finding.severity} /><FindingStatusBadge s={finding.status} /></span>} subtitle={finding?.title}>
        {finding && (
          <div className="space-y-6">
            <KeyValue cols={3} items={[
              { k: 'Risk type', v: RISK_TYPE_LABEL[finding.type] },
              { k: 'Affected identity', v: finding.employeeId ? <Link className="link" to={`/access-explorer?person=${finding.employeeId}`}>{L.empName(finding.employeeId)}</Link> : finding.groupId ? L.group(finding.groupId)?.name : '—' },
              { k: 'Detected', v: fmtDateTime(finding.detectedAt) },
              { k: 'Affected resource', v: <span className="font-mono text-[12px]">{finding.resource}</span> },
              { k: 'Related grants', v: finding.assignmentIds.join(', ') || '—' },
              { k: 'Resolved', v: finding.resolvedAt ? `${fmtDateTime(finding.resolvedAt)} by ${L.empName(finding.resolvedBy)}` : '—' },
            ]} />
            <div><p className="label">Description</p><p className="text-[13.5px] text-slate-700 dark:text-slate-200">{finding.description}</p></div>
            <div>
              <p className="label flex items-center gap-1.5"><ListChecks className="h-4 w-4" /> Evidence</p>
              <ul className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                {finding.evidence.map((e, i) => <li key={i} className="flex gap-2 font-mono text-[12px] text-slate-700 dark:text-slate-300"><span className="text-slate-400">{String(i + 1).padStart(2, '0')}</span>{e}</li>)}
              </ul>
            </div>
            <Callout tone="blue" icon={ShieldAlert} title="Why this matters">{finding.explanation}</Callout>
            <Callout tone="green" icon={Wrench} title="Recommended remediation">{finding.remediation}</Callout>
            {finding.resolution && <Callout tone="slate" title="Resolution">{finding.resolution}</Callout>}

            {isOpenFinding(finding) && !P.can('risk.manage') && <Callout tone="amber" title="Read-only">{ADMIN_ONLY_MESSAGE}</Callout>}
            {isOpenFinding(finding) && P.can('risk.manage') && (
              <Card title="Remediate" subtitle="Each action is applied to PRIVEX records and the audit trail. Database changes go through Database Connections.">
                {options.length === 0 ? <p className="text-[13px] text-slate-500">No automated remediation is available; use the status controls below.</p> : (
                  <div className="space-y-2.5">
                    {options.map((o) => (
                      <div key={o.id} className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3.5 dark:border-white/10 sm:flex-row sm:items-center">
                        <div className="flex-1"><p className="text-[13px] font-semibold">{o.label}</p><p className="text-[12.5px] text-slate-500">{o.description}</p></div>
                        <button className={o.destructive ? 'btn-danger btn-sm' : 'btn-primary btn-sm'} onClick={() => setConfirm(o)}>Apply <ArrowRight className="h-3.5 w-3.5" /></button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="mt-5 grid gap-3 border-t border-slate-100 pt-4 dark:border-white/[0.06] sm:grid-cols-[200px_1fr_auto] sm:items-end">
                  <Field label="Change status">
                    <Select value={newStatus} onChange={(e) => setNewStatus(e.target.value as FindingStatus)}>
                      {(['Investigating', 'Risk Accepted', 'False Positive', 'Open'] as FindingStatus[]).filter((s) => s !== finding.status).map((s) => <option key={s}>{s}</option>)}
                    </Select>
                  </Field>
                  <Field label="Justification"><input className="input" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} placeholder={newStatus === 'Risk Accepted' ? 'Required: why is this risk acceptable?' : 'Optional note'} /></Field>
                  <button className="btn-secondary" disabled={newStatus === finding.status || ((newStatus === 'Risk Accepted' || newStatus === 'False Positive') && statusNote.trim().length < 10)} onClick={async () => { if (!(await actions.updateFindingStatus(finding.id, newStatus, statusNote.trim()))) return; toast('success', `${finding.id} → ${newStatus}`); setStatusNote(''); }}>Update</button>
                </div>
              </Card>
            )}

            <div>
              <p className="label">Investigation notes</p>
              <div className="space-y-2">
                {finding.notes.map((n, i) => <div key={i} className="rounded-xl bg-slate-50 p-3 text-[13px] dark:bg-white/5"><p>{n.text}</p><p className="mt-1 text-[11.5px] text-slate-400">{L.empName(n.by)} · {fmtDateTime(n.at)}</p></div>)}
                {!finding.notes.length && <p className="text-[13px] text-slate-500">No notes yet.</p>}
              </div>
              {P.can('risk.manage') && <div className="mt-2 flex gap-2">
                <Textarea rows={1} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an investigation note…" />
                <button className="btn-secondary shrink-0" disabled={!note.trim()} onClick={async () => { if (!(await actions.addFindingNote(finding.id, note.trim()))) return; setNote(''); toast('success', 'Note added'); }} aria-label="Add investigation note"><MessageSquarePlus className="h-4 w-4" /></button>
              </div>}
            </div>

            {related.length > 0 && (
              <div>
                <p className="label">Related audit events</p>
                <ul className="space-y-1 text-[12.5px]">{related.map((e) => <li key={e.id} className="flex gap-2"><span className="mono text-slate-400">{e.id}</span><Badge>{e.action}</Badge><span className="text-slate-500">{fmtDateTime(e.timestamp)}</span></li>)}</ul>
              </div>
            )}
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        danger={confirm?.destructive}
        title={confirm?.label ?? ''}
        body={confirm && <>{confirm.description}<br /><br />The finding will be marked <b>Remediated</b> and all risk metrics recalculated.</>}
        confirmLabel="Apply remediation"
        onConfirm={async () => {
          if (!finding || !confirm) return;
          if (await actions.remediateFinding(finding.id, confirm.id)) toast('success', `${finding.id} remediated`, confirm.label);
        }}
      />
    </div>
  );
}
