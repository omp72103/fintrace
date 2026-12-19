import React, { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar as RBar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ErrorBar, Cell, LabelList } from 'recharts';
import { ClipboardCheck, Users, Bot, CheckCheck, Check, X, History } from 'lucide-react';
import { api, useApi, fmt } from '../api.js';
import { useApp } from '../context.jsx';
import { Kpi, PageHead, Loading, ErrorBox, Badge, Need } from '../ui.jsx';
import { AX, GRID, TIP, COLORS } from '../charts.jsx';

const toT = (s) => +(10 ** (-4 + (s / 1000) * 3.995)).toFixed(5);
const toS = (t) => Math.round(((Math.log10(Math.max(t, 1e-4)) + 4) / 3.995) * 1000);

function Delta({ a, b, lowerBetter, pct, digits = 0 }) {
  if (a == null || b == null) return <span className="faint">-</span>;
  const d = b - a; const good = lowerBetter ? d < 0 : d > 0;
  const f = (x) => (pct ? fmt.pct(x) : x.toFixed(digits));
  return <span><b>{f(b)}</b> <span className="small faint">from {f(a)}</span> {Math.abs(d) > 1e-9 && <span className={good ? 'delta-up' : 'delta-down'}>{d > 0 ? '▲' : '▼'}</span>}</span>;
}

export default function Feedback() {
  const { identity, can, askLogin, notify } = useApp();
  const sum = useApi('/api/feedback/summary'); const log = useApi('/api/feedback/reviews');
  const model = useApi('/api/model'); const audit = useApi('/api/audit'); const ov = useApi('/api/overview');
  const [sm, setSm] = useState(null); const [sh, setSh] = useState(null);
  const [assess, setAssess] = useState(null); const [why, setWhy] = useState(''); const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [touched, setTouched] = useState(false);

  const active0 = ov.data?.active || {};
  useEffect(() => { if (ov.data && sm == null) { setSm(toS(ov.data.active.t_med)); setSh(toS(ov.data.active.t_high)); } }, [ov.data, sm]);
  const tMed = sm == null ? null : (touched ? toT(sm) : active0.t_med), tHigh = sm == null ? null : (touched ? Math.max(toT(sh), tMed) : active0.t_high);
  useEffect(() => {
    if (tMed == null) return; const t = setTimeout(() => { api(`/api/thresholds/assess?t_med=${tMed}&t_high=${tHigh}`).then(setAssess).catch(() => {}); }, 280); return () => clearTimeout(t);
  }, [tMed, tHigh, model.data]);

  const reloadAll = () => { sum.reload(); log.reload(); model.reload(); audit.reload(); ov.reload(); };
  const run = async (fn, ok) => { setBusy(true); try { const r = await fn(); notify(typeof ok === 'function' ? ok(r) : ok); reloadAll(); } catch (e) { notify(e.message, 'err'); } finally { setBusy(false); } };

  const bands = useMemo(() => sum.data ? ['High', 'Medium'].map((b) => { const x = sum.data.by_band[b]; return { band: b, precision: x.precision == null ? null : +(x.precision * 100).toFixed(1), err: x.ci[0] == null ? [0, 0] : [(x.precision - x.ci[0]) * 100, (x.ci[1] - x.precision) * 100], n: x.decisive }; }) : [], [sum.data]);

  if (sum.loading && !sum.data) return <div className="page"><Loading /></div>;
  if (sum.error) return <div className="page"><ErrorBox error={sum.error} onRetry={reloadAll} /></div>;
  const s = sum.data, active = ov.data?.active, versions = model.data?.versions || [];
  const proposals = versions.filter((v) => v.status === 'proposed');
  const reviewer = can('reviewer', 'risk_lead'), lead = can('risk_lead');

  return (
    <div className="page">
      <PageHead title="Feedback and approval" sub="Reviewer verdicts are kept in an append-only log and used to check the detector. Nothing retrains. A threshold change is assessed first, then approved or rejected by a named risk lead.">
        <button className="btn" disabled={!reviewer || busy} onClick={() => run(() => api('/api/feedback/simulate', { method: 'POST', body: { n: 40 } }), (r) => `Added ${r.added} simulated late-confirmed verdicts`)}><Bot size={15} /> Simulate delayed feedback</button>
      </PageHead>
      {!reviewer && <Need ok={false}>{identity ? `Your role (${identity.role}) can read this page. Reviewers record outcomes and propose changes; only a risk lead approves.` : 'Sign in to take part in review. '}{!identity && <button className="btn sm" onClick={askLogin}>Sign in</button>}</Need>}

      <div className="grid g4" style={{ margin: '16px 0' }}>
        <Kpi icon={ClipboardCheck} label="Verdicts recorded" value={fmt.n(s.total_reviews)} sub="latest per case" />
        <Kpi icon={Users} tone="cyan" label="By people" value={fmt.n(s.by_source.human || 0)} sub="human reviewers" />
        <Kpi icon={Bot} tone="warn" label="Simulated" value={fmt.n(s.by_source.simulated || 0)} sub="demo of delayed labels" />
        <Kpi icon={CheckCheck} tone="ok" label="Agreement with late label" value={s.label_agreement.rate == null ? 'n/a' : fmt.pct(s.label_agreement.rate)} sub={`${s.label_agreement.n} matured cases`} />
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad">
          <div className="card-head"><h3>Reviewed precision by risk band</h3><span className="small faint">suspicious ÷ (suspicious + likely legitimate)</span></div>
          <div className="chart-box" style={{ height: 220 }}><ResponsiveContainer>
            <BarChart data={bands} margin={{ top: 16, right: 12, left: -10, bottom: 0 }}>
              <CartesianGrid {...GRID} vertical={false} /><XAxis dataKey="band" {...AX} /><YAxis domain={[0, 100]} {...AX} unit="%" /><Tooltip {...TIP} formatter={(v) => `${v}%`} />
              <RBar dataKey="precision" radius={[8, 8, 0, 0]} maxBarSize={80}>
                {bands.map((b) => <Cell key={b.band} fill={b.band === 'High' ? COLORS.bad : COLORS.warn} />)}
                <LabelList dataKey="n" position="insideBottom" formatter={(n) => `n=${n}`} fill="#fff" fontSize={11} />
                <ErrorBar dataKey="err" width={6} stroke="#e9effd" strokeWidth={1.6} /></RBar>
            </BarChart></ResponsiveContainer></div>
          <p className="small faint">{s.caveat}</p>
        </div>
        <div className="card pad">
          <div className="card-head"><h3>Verdict log</h3><span className="small faint"><History size={12} style={{ verticalAlign: -2 }} /> append-only</span></div>
          <div className="tbl-wrap" style={{ maxHeight: 250, overflowY: 'auto' }}><table className="tbl">
            <thead><tr><th>When</th><th>Case</th><th>Verdict</th><th>By</th></tr></thead>
            <tbody>{(log.data || []).map((r) => (<tr key={r.review_id}><td className="small">{r.created_at}</td><td className="small">#{r.alert_id}</td><td><Badge kind={r.outcome} /></td><td className="small">{r.reviewer}{r.source === 'simulated' && <span className="faint"> (sim)</span>}</td></tr>))}
              {!log.data?.length && <tr><td colSpan={4} className="center muted" style={{ padding: 24 }}>No verdicts yet. Open a case, or simulate delayed feedback above.</td></tr>}</tbody></table></div>
        </div>
      </div>

      <div className="card pad card-glow" style={{ marginBottom: 16 }}>
        <div className="card-head"><h3>Threshold lab</h3><span className="small faint">Try a candidate. Nothing changes until a risk lead approves.</span></div>
        {active && sm != null && (
          <div className="grid g2">
            <div>
              <div className="slider-row"><label className="lbl" style={{ margin: 0 }} htmlFor="sm">Medium at</label><input id="sm" type="range" min={0} max={1000} value={sm} onChange={(e) => { setTouched(true); setSm(+e.target.value); }} /><b>{tMed}</b></div>
              <div className="slider-row"><label className="lbl" style={{ margin: 0 }} htmlFor="sh">High at</label><input id="sh" type="range" min={0} max={1000} value={sh} onChange={(e) => { setTouched(true); setSh(+e.target.value); }} /><b>{tHigh}</b></div>
              <p className="small faint">Active now: medium {fmt.d(active.t_med, 4)}, high {fmt.d(active.t_high, 4)} (version #{active.model_version_id}). Sliders are logarithmic.</p>
              <label className="lbl" htmlFor="why" style={{ marginTop: 12 }}>Rationale (shown to the approver)</label>
              <textarea id="why" className="field" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Reviewed medium-band precision is low, so test a higher cut to reduce workload." />
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn primary" disabled={!reviewer || busy || why.trim().length < 15} onClick={() => run(() => api('/api/thresholds/propose', { method: 'POST', body: { t_med: tMed, t_high: tHigh, rationale: why } }), 'Saved as PROPOSED. Awaiting a risk lead.').then(() => setWhy(''))}>Save as proposed</button>
                <span className="small faint">{why.trim().length < 15 ? 'Rationale needs 15+ characters.' : ''}</span></div>
            </div>
            <div>
              {assess ? (<div className="tbl-wrap"><table className="tbl"><thead><tr><th>Candidate vs active</th><th>Validation</th><th>Test (matured)</th></tr></thead><tbody>
                {[['Alerts per 1,000 txns', 'alerts_per_1000', true, false, 1], ['Fraud caught', 'tp', false, false, 0], ['Fraud missed', 'fn', true, false, 0], ['False alerts', 'fp', true, false, 0], ['Precision', 'precision', false, true], ['Recall', 'recall', false, true]].map(([l, k, lb, pc, dg]) => (
                  <tr key={k}><td>{l}</td>{['validation', 'test'].map((w) => <td key={w}><Delta a={assess.windows[w].current[k]} b={assess.windows[w].candidate[k]} lowerBetter={lb} pct={pc} digits={dg} /></td>)}</tr>))}
              </tbody></table></div>) : <div className="skeleton" style={{ height: 200 }} />}
              <ul className="small faint" style={{ margin: '10px 0 0', paddingLeft: 18, display: 'grid', gap: 3 }}>{(assess?.limitations || []).slice(0, 3).map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
          </div>)}
      </div>

      <div className="grid g2">
        <div className="card pad">
          <div className="card-head"><h3>Awaiting approval</h3>{!lead && <span className="small faint">Only a risk lead can decide</span>}</div>
          {proposals.length ? <div className="stack">{proposals.map((p) => (
            <div key={p.model_version_id} className="banner warn" style={{ display: 'block' }}>
              <div className="row between"><b>Version #{p.model_version_id}: medium {fmt.d(p.t_med, 4)}, high {fmt.d(p.t_high, 4)}</b><Badge kind="medium">proposed</Badge></div>
              <p className="small muted" style={{ margin: '6px 0' }}>{p.rationale}</p>
              {p.assessment && <p className="small faint">Test window, matured labels: recall {fmt.pct(p.assessment.windows.test.current.recall)} → {fmt.pct(p.assessment.windows.test.candidate.recall)}, alerts per 1,000 {p.assessment.windows.test.current.alerts_per_1000.toFixed(1)} → {p.assessment.windows.test.candidate.alerts_per_1000.toFixed(1)}.</p>}
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn ok sm" disabled={!lead || busy} onClick={() => run(() => api(`/api/thresholds/${p.model_version_id}/decision`, { method: 'POST', body: { approve: true } }), `Approved by ${identity.name}. New thresholds are live.`)}><Check size={14} /> Approve</button>
                <input className="field" style={{ width: 200, height: 30, padding: '4px 10px' }} placeholder="Reason if rejecting" value={reason} onChange={(e) => setReason(e.target.value)} />
                <button className="btn bad sm" disabled={!lead || busy} onClick={() => run(() => api(`/api/thresholds/${p.model_version_id}/decision`, { method: 'POST', body: { approve: false, reason } }), 'Proposal rejected and recorded.')}><X size={14} /> Reject</button>
              </div></div>))}</div> : <p className="muted small">No proposals waiting. Save a candidate from the lab above.</p>}
          <h4 style={{ margin: '18px 0 8px', fontSize: 13 }}>Version history</h4>
          <div className="tbl-wrap"><table className="tbl"><thead><tr><th>#</th><th>Status</th><th className="num">Medium</th><th className="num">High</th><th>Approved by</th></tr></thead>
            <tbody>{versions.map((v) => <tr key={v.model_version_id}><td>{v.model_version_id}</td><td><Badge kind={v.status === 'approved' || v.status === 'champion' ? 'low' : v.status === 'rejected' ? 'high' : 'neutral'}>{v.status}</Badge></td><td className="num">{fmt.d(v.t_med, 4)}</td><td className="num">{fmt.d(v.t_high, 4)}</td><td className="small">{v.approved_by || '-'}</td></tr>)}</tbody></table></div>
        </div>
        <div className="card pad">
          <div className="card-head"><h3>Audit trail</h3></div>
          <div className="stack" style={{ maxHeight: 420, overflowY: 'auto' }}>{(audit.data || []).map((e, i) => (
            <div key={i} className="row small" style={{ gap: 10, alignItems: 'flex-start' }}>
              <span className="faint" style={{ minWidth: 118 }}>{e.at}</span><span><b>{e.who}</b> <span className="pill">{e.kind}</span> {e.text}</span></div>))}
            {!audit.data?.length && <p className="muted small">Nothing yet.</p>}</div>
        </div>
      </div>
    </div>
  );
}
