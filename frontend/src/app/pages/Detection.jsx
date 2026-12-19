import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar as RBar, Cell, Legend } from 'recharts';
import { Search } from 'lucide-react';
import { useApi, fmt } from '../api.js';
import { PageHead, Loading, ErrorBox, Band, Badge } from '../ui.jsx';
import { AX, GRID, TIP, COLORS } from '../charts.jsx';

const NAMES = { logistic_regression: 'Logistic Regression (baseline)', xgboost: 'XGBoost (challenger)' };

function Matrix({ c, title }) {
  return (
    <div>
      <div className="small muted" style={{ marginBottom: 6, fontWeight: 700 }}>{title} <span className="faint">threshold {fmt.d(c.threshold, 4)}</span></div>
      <div className="matrix">
        <div /><div className="h">Flagged</div><div className="h">Not flagged</div>
        <div className="h">Fraud</div><div className="c good"><b>{fmt.n(c.tp)}</b>caught</div><div className="c badc"><b>{fmt.n(c.fn)}</b>missed</div>
        <div className="h">Legit</div><div className="c badc"><b>{fmt.n(c.fp)}</b>false alerts</div><div className="c good"><b>{fmt.n(c.tn)}</b>cleared</div>
      </div>
      <div className="row small muted" style={{ marginTop: 8, gap: 16 }}>
        <span>Precision <b>{fmt.pct(c.precision)}</b></span><span>Recall <b>{fmt.pct(c.recall)}</b></span><span>F1 <b>{fmt.d(c.f1, 2)}</b></span>
      </div>
    </div>
  );
}

export default function Detection() {
  const { data: m, error, loading, reload } = useApi('/api/model');
  const [band, setBand] = useState('');
  const [split, setSplit] = useState('test');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const LIM = 20;
  const qs = `/api/alerts?limit=${LIM}&offset=${page * LIM}${band ? `&band=${band}` : ''}${split ? `&split=${split}` : ''}${status ? `&status=${status}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const al = useApi(qs);

  if (loading) return <div className="page"><Loading /></div>;
  if (error) return <div className="page"><ErrorBox error={error} onRetry={reload} /></div>;
  const mj = m.metrics, champ = mj.champion, cm = mj.models[champ];
  const reset = (fn) => (v) => { fn(v); setPage(0); };
  return (
    <div className="page">
      <PageHead title="Detect" sub="Every transaction gets a risk score. Thresholds were fixed on the validation window, then frozen. Results below are on the later, unseen test window.">
        <Badge kind="neutral">Champion: {NAMES[champ]}</Badge>
      </PageHead>

      <div className="card pad" style={{ marginBottom: 16 }}>
        <div className="card-head"><h3>Baseline vs challenger</h3><span className="small faint">Evaluation is time-aware: train steps 1-{mj.splits.train.steps[1]}, validation to {mj.splits.validation.steps[1]}, test after. Fraud is rare, so PR-AUC is judged against the base rate, not against 50%.</span></div>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Model</th><th className="num">PR-AUC val</th><th className="num">PR-AUC test</th><th className="num">ROC-AUC test</th><th className="num">Medium: precision</th><th className="num">Medium: recall</th><th className="num">High: precision</th><th className="num">High: recall</th><th className="num">Alerts (med.)</th></tr></thead>
          <tbody>{Object.entries(mj.models).map(([k, v]) => (
            <tr key={k} className={k === champ ? 'sel' : ''}>
              <td><b>{NAMES[k]}</b> {k === champ && <Badge kind="low">champion</Badge>}</td>
              <td className="num">{fmt.d(v.validation.pr_auc)}</td><td className="num">{fmt.d(v.test.pr_auc)}</td><td className="num">{fmt.d(v.test.roc_auc)}</td>
              <td className="num">{fmt.pct(v.test.at_medium.precision)}</td><td className="num">{fmt.pct(v.test.at_medium.recall)}</td>
              <td className="num">{fmt.pct(v.test.at_high.precision)}</td><td className="num">{fmt.pct(v.test.at_high.recall)}</td><td className="num">{fmt.n(v.test.at_medium.alerts)}</td>
            </tr>))}
          </tbody></table></div>
        <p className="small faint" style={{ marginTop: 8 }}>No-skill PR-AUC on the test window equals its fraud rate ({fmt.pct(cm.test.base_rate, 2)}). Champion chosen on validation PR-AUC only. Test numbers are reported, never tuned on.</p>
      </div>

      <div className="grid g3" style={{ marginBottom: 16 }}>
        <div className="card pad"><div className="card-head"><h3>Test window: confusion matrices</h3></div>
          <div className="stack" style={{ gap: 18 }}><Matrix c={cm.test.at_medium} title="At Medium band" /><Matrix c={cm.test.at_high} title="At High band" /></div></div>
        <div className="card pad"><div className="card-head"><h3>Precision-recall (test)</h3></div>
          <div className="chart-box"><ResponsiveContainer>
            <LineChart margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid {...GRID} /><XAxis type="number" dataKey="recall" domain={[0, 1]} {...AX} label={{ value: 'recall', fill: '#8fa0c2', fontSize: 11, position: 'insideBottom', offset: -2 }} />
              <YAxis type="number" domain={[0, 1]} {...AX} /><Tooltip {...TIP} formatter={(x) => Number(x).toFixed(3)} /><Legend wrapperStyle={{ fontSize: 11 }} />
              {Object.entries(mj.models).map(([k, v], i) => <Line key={k} data={v.pr_test} dataKey="precision" name={k === 'xgboost' ? 'XGBoost' : 'Logistic'} stroke={i ? COLORS.cyan : COLORS.violet} dot={false} strokeWidth={2.4} />)}
            </LineChart></ResponsiveContainer></div></div>
        <div className="card pad"><div className="card-head"><h3>What drives the score</h3><span className="small faint">mean |SHAP|, test</span></div>
          <div className="stack" style={{ gap: 8 }}>{mj.importance.slice(0, 7).map((f) => (
            <div key={f.feature}><div className="row between small"><span>{f.label}</span><span className="faint">{f.value.toFixed(2)}</span></div>
              <div className="bar"><i style={{ width: `${(f.value / mj.importance[0].value) * 100}%` }} /></div></div>))}</div></div>
      </div>

      <div className="card pad">
        <div className="card-head"><h3>Ranked alert queue</h3>
          <span className="small faint">Medium and High only · {fmt.n(al.data?.total)} match</span></div>
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="seg">{[['', 'All'], ['High', 'High'], ['Medium', 'Medium']].map(([v, l]) => <button key={l} className={band === v ? 'on' : ''} onClick={() => reset(setBand)(v)}>{l}</button>)}</div>
          <div className="seg">{[['test', 'Test'], ['validation', 'Validation'], ['', 'Both']].map(([v, l]) => <button key={l} className={split === v ? 'on' : ''} onClick={() => reset(setSplit)(v)}>{l}</button>)}</div>
          <select className="field" style={{ width: 170 }} value={status} onChange={(e) => reset(setStatus)(e.target.value)} aria-label="Status filter">
            <option value="">Any status</option><option value="new">New</option><option value="suspicious">Suspicious</option><option value="likely_legitimate">Likely legitimate</option><option value="needs_further_review">Needs review</option></select>
          <div style={{ position: 'relative', flex: 1, minWidth: 180 }}><Search size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#8fa0c2' }} />
            <input className="field" style={{ paddingLeft: 34 }} placeholder="Search account, device or txn id" value={q} onChange={(e) => reset(setQ)(e.target.value)} /></div>
        </div>
        {al.loading && !al.data ? <Loading rows={2} /> : al.error ? <ErrorBox error={al.error} onRetry={al.reload} /> : (
          <>
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th>Band</th><th className="num">Score</th><th>When (simulated)</th><th>Type</th><th className="num">Amount</th><th>Sender → receiver</th><th>Why it fired</th><th>Status</th><th /></tr></thead>
              <tbody>{al.data.items.map((a) => (
                <tr key={a.alert_id}>
                  <td><Band band={a.band} /></td><td className="num">{fmt.score(a.risk_score)}</td>
                  <td className="small">{fmt.ts(a.ts)}</td><td>{a.txn_type.replace('_', ' ')}</td><td className="num">{fmt.money(a.amount)}</td>
                  <td className="small"><code>{a.src_account_id}</code> → <code>{a.receiver}</code></td>
                  <td style={{ minWidth: 260 }}><div className="reasons">{a.top_reasons.slice(0, 3).map((r) => <div className="reason" key={r.feature}>{r.text}</div>)}</div></td>
                  <td><Badge kind={a.status}>{a.status === 'new' ? 'New' : fmt.label(a.status)}</Badge></td>
                  <td><Link className="btn sm primary" to={`/app/investigate/${a.alert_id}`}>Open case</Link></td>
                </tr>))}
                {!al.data.items.length && <tr><td colSpan={9} className="center muted" style={{ padding: 30 }}>No alerts match these filters.</td></tr>}
              </tbody></table></div>
            <div className="pager small muted">
              <span>Page {page + 1} of {Math.max(1, Math.ceil(al.data.total / LIM))}</span>
              <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn sm" disabled={(page + 1) * LIM >= al.data.total} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </>)}
      </div>
    </div>
  );
}
