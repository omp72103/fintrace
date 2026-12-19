import React, { useState } from 'react';
import { ComposedChart, Line, BarChart, Bar as RBar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceArea, Legend } from 'recharts';
import { Activity, Save, Info, Scale } from 'lucide-react';
import { api, useApi, fmt } from '../api.js';
import { useApp } from '../context.jsx';
import { PageHead, Loading, ErrorBox, Badge, Need } from '../ui.jsx';
import { AX, GRID, TIP, COLORS } from '../charts.jsx';

const day = (s) => Math.floor((s - 1) / 24) + 1;

function CI({ label, v, ci, n }) {
  const lo = (ci?.[0] ?? 0) * 100, hi = (ci?.[1] ?? 0) * 100, p = (v ?? 0) * 100;
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="row between small"><span className="muted">{label}</span><b>{v == null ? 'n/a' : fmt.pct(v)} <span className="faint" style={{ fontWeight: 500 }}>({ci?.[0] == null ? '-' : `${fmt.pct(ci[0])} to ${fmt.pct(ci[1])}`}, n={n})</span></b></div>
      <div className="ci">{v != null && <><div className="rng" style={{ left: `${lo}%`, width: `${Math.max(1, hi - lo)}%` }} /><div className="pt" style={{ left: `calc(${p}% - 2px)` }} /></>}</div>
    </div>
  );
}

function WindowCard({ title, w, tone }) {
  return (
    <div className="card pad">
      <div className="card-head"><h3>{title}</h3><span className="small faint">steps {w.start}-{w.end} · days {day(w.start)}-{day(w.end)}</span></div>
      <dl className="facts" style={{ marginBottom: 14 }}>
        <div><dt>Transactions</dt><dd>{fmt.n(w.n)}</dd></div><div><dt>Alert rate</dt><dd>{fmt.pct(w.alert_rate, 2)}</dd></div>
        <div><dt>Mean amount</dt><dd>{fmt.money(w.mean_amount)}</dd></div><div><dt>Labels not matured</dt><dd>{fmt.n(w.immature_n)} txns</dd></div>
      </dl>
      <CI label="Recall (matured labels)" v={w.recall} ci={w.recall_ci} n={w.matured_fraud} />
      <CI label="Precision (matured labels)" v={w.precision} ci={w.precision_ci} n={w.tp + w.fp} />
    </div>
  );
}

export default function Drift() {
  const { identity, can, askLogin, notify } = useApp();
  const [preset, setPreset] = useState('validation_vs_test');
  const [custom, setCustom] = useState({ rs: 1, re: 168, cs: 505, ce: 743 });
  const [applied, setApplied] = useState(null);
  const [sel, setSel] = useState('amount_to_balance');
  const path = preset === 'custom' && applied ? `/api/drift?ref_start=${applied.rs}&ref_end=${applied.re}&cur_start=${applied.cs}&cur_end=${applied.ce}` : preset === 'custom' ? null : `/api/drift?preset=${preset}`;
  const { data: d, error, loading, reload } = useApi(path);
  const meta = useApi('/api/meta');

  const save = async () => {
    try { const r = await api('/api/drift/save', { method: 'POST', body: { ref_start: d.ref.start, ref_end: d.ref.end, cur_start: d.cur.start, cur_end: d.cur.end } }); notify(`Saved ${r.saved} metric rows to the drift log`); }
    catch (e) { notify(e.message, 'err'); }
  };
  const presets = meta.data?.windows || {};
  const f = d?.features.find((x) => x.feature === sel) || d?.features[0];
  const hist = f ? f.bins.map((b, i) => ({ bin: f.kind === 'categorical' ? b.replace('_', ' ') : `D${i + 1}`, Reference: +(f.ref_hist[i] * 100).toFixed(2), Current: +(f.cur_hist[i] * 100).toFixed(2) })) : [];
  const v = d?.verdict;

  return (
    <div className="page">
      <PageHead title="Monitor" sub="Compare two time windows. A change in the data, in the alert rate or in matured-label performance is a reason to look. It is not proof of fraud or of model failure.">
        {d && <button className="btn" onClick={save} disabled={!can('investigator', 'reviewer', 'risk_lead')}><Save size={14} /> Save to drift log</button>}
      </PageHead>
      {!identity && <Need ok={false}>Sign in (top right) to save a comparison to the drift log.</Need>}

      <div className="card pad" style={{ marginBottom: 16 }}>
        <div className="row">
          <div className="seg">
            {Object.entries(presets).map(([k, p]) => <button key={k} className={preset === k ? 'on' : ''} onClick={() => setPreset(k)}>{p.label}</button>)}
            <button className={preset === 'custom' ? 'on' : ''} onClick={() => setPreset('custom')}>Custom</button>
          </div>
          {preset === 'custom' && (
            <div className="row">
              {[['rs', 'Ref from'], ['re', 'to'], ['cs', 'Current from'], ['ce', 'to']].map(([k, l]) => (
                <label key={k} className="small muted row" style={{ gap: 6 }}>{l}<input className="field" type="number" min={1} max={743} style={{ width: 82 }} value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: +e.target.value })} /></label>))}
              <button className="btn sm primary" onClick={() => setApplied(custom)}>Compare</button>
            </div>)}
        </div>
        <p className="small faint" style={{ marginTop: 8 }}>Windows are in hourly steps (1 to 743, about 30 days). Both default windows are out-of-sample, so the model has not seen either.</p>
      </div>

      {loading && !d ? <Loading /> : error ? <ErrorBox error={error} onRetry={reload} /> : d && (<>
        <div className={`banner ${v.needs_review ? 'warn' : 'ok'}`} style={{ marginBottom: 16 }}>
          <Scale size={22} color={v.needs_review ? '#fbbf24' : '#34d399'} />
          <div style={{ width: '100%' }}>
            <b style={{ fontSize: 15 }}>{v.headline}</b>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="small muted">Input data:</span><Badge kind={v.data_status}>{v.data_status}</Badge>
              <span className="small muted">Alert rate:</span><Badge kind={v.alert_rate_changed ? 'changed' : 'stable'}>{d.alert_rate_ratio ? `${d.alert_rate_ratio.toFixed(2)}x` : 'n/a'}</Badge>
              <span className="small muted">Matured-label performance:</span><Badge kind={v.performance.status}>{v.performance.status}</Badge>
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>{v.performance.detail}</p>
            <p className="small faint" style={{ marginTop: 4 }}>Reading it right: <span style={{ fontWeight: 700 }}>data change</span> means inputs look different. <span style={{ fontWeight: 700 }}>Performance change</span> means the detector's recall or precision moved on confirmed labels. Only the second can hint at concept drift, and even then small counts and label delay can mislead.</p>
          </div>
        </div>

        <div className="grid g2" style={{ marginBottom: 16 }}>
          <WindowCard title="Reference window" w={d.ref} />
          <WindowCard title="Current window" w={d.cur} />
        </div>

        <div className="grid g-main" style={{ marginBottom: 16 }}>
          <div className="card pad">
            <div className="card-head"><h3>Data change by feature</h3><span className="small faint">PSI &lt; 0.10 stable · 0.10-0.25 moderate · &gt; 0.25 significant</span></div>
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th>Feature</th><th>PSI</th><th className="num">KS</th><th className="num">Mean ref → cur</th><th>Status</th></tr></thead>
              <tbody>{d.features.map((x) => (
                <tr key={x.feature} className={x.feature === f?.feature ? 'sel' : ''} onClick={() => setSel(x.feature)} style={{ cursor: 'pointer' }}>
                  <td><b>{x.label}</b></td>
                  <td><div className="psi-cell"><div className={`bar ${x.status === 'significant' ? 'bad' : x.status === 'moderate' ? 'warn' : ''}`}><i style={{ width: `${Math.min(100, (x.psi / 0.5) * 100)}%` }} /></div><span className="small">{x.psi.toFixed(3)}</span></div></td>
                  <td className="num">{x.ks == null ? '-' : x.ks.toFixed(3)}</td>
                  <td className="num small">{x.ref_mean == null ? '-' : `${x.ref_mean.toFixed(2)} → ${x.cur_mean.toFixed(2)}`}</td>
                  <td><Badge kind={x.status}>{x.status === 'startup-effect' ? 'start-up effect' : x.status}</Badge></td></tr>))}
              </tbody></table></div>
            <p className="small faint" style={{ marginTop: 8 }}>Click a row to see where the distribution moved. The model's own risk score is shown for context but does not drive the verdict.</p>
          </div>
          <div className="card pad">
            <div className="card-head"><h3>{f?.label}</h3><span className="small faint">share of transactions per bin, %</span></div>
            <div className="chart-box" style={{ height: 250 }}><ResponsiveContainer>
              <BarChart data={hist} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                <CartesianGrid {...GRID} vertical={false} /><XAxis dataKey="bin" {...AX} /><YAxis {...AX} unit="%" /><Tooltip {...TIP} /><Legend wrapperStyle={{ fontSize: 11 }} />
                <RBar dataKey="Reference" fill={COLORS.violet} radius={[3, 3, 0, 0]} /><RBar dataKey="Current" fill={COLORS.cyan} radius={[3, 3, 0, 0]} />
              </BarChart></ResponsiveContainer></div>
            <p className="small faint">{f?.kind === 'categorical' ? 'Categories.' : 'Bins D1-D10 are deciles of the reference window, so reference bars sit near 10%.'}</p>
          </div>
        </div>

        <div className="card pad" style={{ marginBottom: 16 }}>
          <div className="card-head"><h3>Across the month</h3>
            <div className="legend"><span><i style={{ background: COLORS.warn }} />Alert rate %</span><span><i style={{ background: COLORS.bad }} />Confirmed fraud rate % (matured labels)</span></div></div>
          <div className="chart-box"><ResponsiveContainer>
            <ComposedChart data={d.series.map((s) => ({ ...s, ar: +(s.alert_rate * 100).toFixed(2), fr: s.known_fraud_rate == null ? null : +(s.known_fraud_rate * 100).toFixed(2) }))} margin={{ top: 6, right: 4, left: -10, bottom: 0 }}>
              <CartesianGrid {...GRID} vertical={false} />
              <ReferenceArea x1={day(d.ref.start)} x2={day(d.ref.end)} fill="#7c83ff" fillOpacity={0.14} label={{ value: 'reference', fill: '#a5b0ff', fontSize: 10, position: 'insideTopLeft' }} />
              <ReferenceArea x1={day(d.cur.start)} x2={day(d.cur.end)} fill="#22d3ee" fillOpacity={0.14} label={{ value: 'current', fill: '#67e8f9', fontSize: 10, position: 'insideTopRight' }} />
              <XAxis dataKey="day" {...AX} tickFormatter={(x) => `D${x}`} /><YAxis yAxisId="a" {...AX} unit="%" /><YAxis yAxisId="b" orientation="right" {...AX} unit="%" />
              <Tooltip {...TIP} labelFormatter={(x) => `Day ${x}`} />
              <Line yAxisId="a" dataKey="ar" name="Alert rate %" stroke={COLORS.warn} strokeWidth={2.4} dot={false} />
              <Line yAxisId="b" dataKey="fr" name="Confirmed fraud %" stroke={COLORS.bad} strokeWidth={2} dot={false} connectNulls />
            </ComposedChart></ResponsiveContainer></div>
          <p className="small faint">The fraud line stops short of the end because the newest {d.delay}h of labels have not arrived yet. That gap is label delay, not a drop in fraud.</p>
        </div>

        <div className="grid g2">
          <div className="card pad"><div className="card-head"><h3><Info size={15} style={{ verticalAlign: -2 }} /> How to interpret this</h3></div>
            <ul className="muted small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 7 }}>{d.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>
          <div className="card pad"><div className="card-head"><h3>One limitation to keep in mind</h3></div>
            <p className="muted small">The simulated month has one seasonal surge and one change of fraud tactic. A real bank has several seasons, many products and slow-moving customer mix, so it would show far more legitimate change than this. Treat each signal here as a prompt to check with the business, not as a finding.</p>
            <p className="small faint" style={{ marginTop: 8 }}>The chosen threshold was frozen at <b>{fmt.d(d.t_med, 4)}</b> (model version #{d.model_version_id}), so changes in alert rate come from the data, not from retuning.</p></div>
        </div>
      </>)}
    </div>
  );
}
