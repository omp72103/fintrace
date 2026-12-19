import React from 'react';
import { Link } from 'react-router-dom';
import { ComposedChart, Bar as RBar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceArea, Legend } from 'recharts';
import { Activity, BellRing, Database, Gauge, ScanSearch, Network, ClipboardCheck, ShieldCheck, AlertTriangle } from 'lucide-react';
import { useApi, fmt } from '../api.js';
import { Kpi, PageHead, Loading, ErrorBox, Badge } from '../ui.jsx';
import { AX, GRID, TIP, COLORS } from '../charts.jsx';

export default function Overview() {
  const { data: o, error, loading, reload } = useApi('/api/overview');
  if (loading) return <div className="page"><Loading /></div>;
  if (error) return <div className="page"><ErrorBox error={error} onRetry={reload} /></div>;
  const day = (step) => Math.floor((step - 1) / 24) + 1;
  const v = o.splits.validation.steps, t = o.splits.test.steps;
  const series = o.series.map((d) => ({ ...d, alertPct: +(d.alert_rate * 100).toFixed(2) }));
  const champ = o.champion === 'xgboost' ? 'XGBoost' : 'Logistic Regression';
  return (
    <div className="page">
      <PageHead title="Overview" sub="One closed loop: flag a transaction, trace what surrounds it, watch for change, and let reviewer verdicts check the detector.">
        <Badge kind="neutral">{o.source === 'paysim' ? 'PaySim data' : 'Synthetic, PaySim schema'}</Badge>
      </PageHead>

      <Link to="/app/drift" className={`banner ${o.drift.needs_review ? 'warn' : 'ok'}`} style={{ marginBottom: 16 }}>
        {o.drift.needs_review ? <AlertTriangle size={20} color="#fbbf24" /> : <ShieldCheck size={20} color="#34d399" />}
        <div><b>Monitoring: {o.drift.needs_review ? 'worth a look' : 'no material change'}</b>
          <span className="muted">{o.drift.headline} This is a reason to investigate, not a verdict.</span></div>
      </Link>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Database} label="Transactions scored" value={fmt.n(o.rows)} sub={`${fmt.n(o.fraud_rows)} labelled fraud (${fmt.pct(o.fraud_rate, 2)})`} />
        <Kpi icon={BellRing} tone="warn" label="Live alerts" value={fmt.n(o.alerts.high + o.alerts.medium)} sub={`${fmt.n(o.alerts.high)} high · ${fmt.n(o.alerts.medium)} medium`} />
        <Kpi icon={Gauge} tone="cyan" label={`${champ} PR-AUC, test`} value={fmt.d(o.test.pr_auc)} sub={`No-skill reference = ${fmt.pct(o.test.base_rate, 2)}`} />
        <Kpi icon={ClipboardCheck} tone="ok" label="Cases with a verdict" value={fmt.n(o.reviewed)} sub="Append-only log" />
      </div>

      <div className="loop-steps" style={{ marginBottom: 16 }}>
        {[
          ['01 · DETECT', 'Flag it', 'Score every transaction. Ranked alerts say why they fired.', '/app/detection', ScanSearch],
          ['02 · CONNECT', 'Trace it', 'Related accounts, receivers and devices in time order, each with a reason.', '/app/investigate', Network],
          ['03 · MONITOR', 'Watch for change', 'Compare two time windows. Data change or performance change?', '/app/drift', Activity],
          ['04 · FEEDBACK', 'Learn from people', 'Verdicts feed a check on the detector. A named person approves changes.', '/app/feedback', ClipboardCheck],
        ].map(([n, h, p, to, Icon]) => (
          <Link key={n} to={to} className="loop-step card-glow card"><span className="tile" style={{ marginBottom: 10 }}><Icon size={18} /></span>
            <div className="n">{n}</div><h4>{h}</h4><p>{p}</p></Link>
        ))}
      </div>

      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <div className="card pad">
          <div className="card-head"><h3>Daily volume and alert rate</h3>
            <div className="legend"><span><i style={{ background: COLORS.brand }} />Transactions</span><span><i style={{ background: COLORS.warn }} />Alert rate %</span></div></div>
          <div className="chart-box"><ResponsiveContainer>
            <ComposedChart data={series} margin={{ top: 6, right: 4, left: -14, bottom: 0 }}>
              <CartesianGrid {...GRID} vertical={false} />
              <ReferenceArea yAxisId="l" x1={day(v[0])} x2={day(v[1])} fill="#7c83ff" fillOpacity={0.1} label={{ value: 'validation', fill: '#92a3c6', fontSize: 10, position: 'insideTopLeft' }} />
              <ReferenceArea yAxisId="l" x1={day(t[0])} x2={day(t[1])} fill="#22d3ee" fillOpacity={0.1} label={{ value: 'test', fill: '#92a3c6', fontSize: 10, position: 'insideTopLeft' }} />
              <XAxis dataKey="day" {...AX} tickFormatter={(d) => `D${d}`} />
              <YAxis yAxisId="l" {...AX} /><YAxis yAxisId="r" orientation="right" {...AX} unit="%" />
              <Tooltip {...TIP} labelFormatter={(d) => `Day ${d}`} />
              <RBar yAxisId="l" dataKey="volume" name="Transactions" fill={COLORS.brand} fillOpacity={0.55} radius={[4, 4, 0, 0]} />
              <Line yAxisId="r" dataKey="alertPct" name="Alert rate %" stroke={COLORS.warn} strokeWidth={2.4} dot={false} />
            </ComposedChart></ResponsiveContainer></div>
          <p className="small faint">Shaded windows are the two out-of-sample periods. Day 26 onward carries a simulated seasonal surge and a change in fraud tactic.</p>
        </div>
        <div className="stack">
          <div className="card pad">
            <div className="card-head"><h3>Active detector</h3><Badge kind={o.active.status === 'approved' ? 'low' : 'neutral'}>{o.active.status}</Badge></div>
            <dl className="facts">
              <div><dt>Model</dt><dd>{champ}</dd></div><div><dt>Version</dt><dd>#{o.active.model_version_id}</dd></div>
              <div><dt>Medium at</dt><dd>{fmt.d(o.active.t_med, 4)}</dd></div><div><dt>High at</dt><dd>{fmt.d(o.active.t_high, 4)}</dd></div>
              <div style={{ gridColumn: '1/-1' }}><dt>Approved by</dt><dd>{o.active.approved_by || 'Initial offline selection (no change approved yet)'}</dd></div>
            </dl>
          </div>
          <div className="card pad">
            <div className="card-head"><h3>Time-aware split</h3></div>
            {['train', 'validation', 'test'].map((k) => {
              const s = o.splits[k]; return (
                <div key={k} style={{ marginBottom: 10 }}>
                  <div className="row between small"><b style={{ textTransform: 'capitalize' }}>{k}</b><span className="muted">steps {s.steps[0]}-{s.steps[1]} · {fmt.n(s.n)} txns · {s.fraud} fraud</span></div>
                  <div className="bar"><i style={{ width: `${(s.n / o.rows) * 100}%` }} /></div>
                </div>);
            })}
            <p className="small faint">Past-only features. Thresholds are frozen on validation. Post-transaction balances are never used.</p>
          </div>
        </div>
      </div>

      <div className="card pad">
        <h3 style={{ marginBottom: 8 }}>What this prototype does not claim</h3>
        <ul className="muted small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
          <li>Data is simulated. Metrics will not transfer to a real bank, and no real customer information is used.</li>
          <li>A drift signal, an anomaly or a graph link is a lead for a person to check. None of them proves fraud or model failure.</li>
          <li>Nothing retrains or changes thresholds automatically. A named risk lead approves every change.</li>
        </ul>
      </div>
    </div>
  );
}
