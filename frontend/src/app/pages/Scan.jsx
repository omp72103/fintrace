import React, { useMemo, useRef, useState } from 'react';
import { BarChart, Bar as RBar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { UploadCloud, FileSpreadsheet, ShieldAlert, ShieldCheck, Sigma, Download, Search, RotateCcw, Lock, Flame, BadgeCheck, ListChecks } from 'lucide-react';
import { fmt } from '../api.js';
import '../../styles/scan.css';
import { PageHead, Kpi, Band, Badge } from '../ui.jsx';
import { AX, GRID, TIP, COLORS } from '../charts.jsx';
import { useScanner, sampleUrl } from '../../scan/useScanner.js';
import { alertsToCsv } from '../../scan/engine.js';

const LIM = 15;
const bucket = (b) => (b.lo === 0 ? '0' : String(b.lo).replace(/^0\./, '.'));

function Dropzone({ onFile, onSample, busy }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const pick = (f) => { if (f) onFile(f); };
  return (
    <div className="card pad" style={{ marginBottom: 16 }}>
      <div
        className={`dropzone${over ? ' over' : ''}`} role="button" tabIndex={0} aria-label="Upload a CSV file"
        onClick={() => input.current?.click()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}
      >
        <span className="tile cyan"><UploadCloud size={22} /></span>
        <div>
          <b>Drop a transaction CSV here, or click to choose one</b>
          <div className="small muted">PaySim-style columns: <code>step, type, amount, nameOrig, oldbalanceOrg, nameDest, oldbalanceDest</code>. Optional: <code>isFraud</code> (to compare with the truth) and <code>device_id</code>.</div>
        </div>
        <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <div className="row" style={{ marginTop: 14 }}>
        <span className="small faint" style={{ fontWeight: 800, letterSpacing: '.08em' }}>NO FILE HANDY?</span>
        <button className="btn sm primary" disabled={busy} onClick={() => onSample('sample_with_labels.csv')}><FileSpreadsheet size={14} /> Try sample with fraud labels</button>
        <button className="btn sm" disabled={busy} onClick={() => onSample('sample_no_labels.csv')}><FileSpreadsheet size={14} /> Try sample without labels</button>
        <a className="btn sm ghost" href={sampleUrl('sample_with_labels.csv')} download="fintrace_sample_with_labels.csv"><Download size={14} /> Download the sample CSV</a>
        <span className="small faint" style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6, alignItems: 'center' }}><Lock size={13} /> Scored in your browser. The file never leaves your device.</span>
      </div>
    </div>
  );
}

function Matrix({ c }) {
  return (
    <div>
      <div className="matrix">
        <div /><div className="h">Flagged</div><div className="h">Not flagged</div>
        <div className="h">Fraud</div><div className="c good"><b>{fmt.n(c.tp)}</b>caught</div><div className="c badc"><b>{fmt.n(c.fn)}</b>missed</div>
        <div className="h">Genuine</div><div className="c badc"><b>{fmt.n(c.fp)}</b>false alerts</div><div className="c good"><b>{fmt.n(c.tn)}</b>cleared</div>
      </div>
      <div className="row small muted" style={{ marginTop: 10, gap: 16 }}>
        <span>Precision <b>{fmt.pct(c.precision)}</b> <span className="faint">(of flagged, truly fraud)</span></span>
        <span>Recall <b>{fmt.pct(c.recall)}</b> <span className="faint">(of fraud, caught)</span></span>
      </div>
    </div>
  );
}

function Results({ s, name, ms }) {
  const [band, setBand] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const L = s.labelled;
  const pct = (x) => (s.n ? fmt.pct(x / s.n, 1) : '-');
  const rows = useMemo(() => s.alerts.filter((a) => (!band || a.band === band)
    && (!q.trim() || [a.orig, a.dest, a.device].some((x) => x && String(x).toLowerCase().includes(q.trim().toLowerCase())) || String(a.row) === q.trim())), [s.alerts, band, q]);
  const download = () => {
    const blob = new Blob([alertsToCsv(s.alerts)], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `fintrace_flagged_${name.replace(/\.csv$/i, '')}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const types = Object.entries(s.byType).sort((a, b) => b[1].total - a[1].total);
  const hist = s.hist.map((b) => ({ name: bucket(b), n: b.n, root: Math.sqrt(b.n), range: `${b.lo} to ${Math.min(b.hi, 1)}`, warn: b.lo >= s.thresholds.t_med, bad: b.lo >= s.thresholds.t_high }));
  const notes = [];
  if (s.truncated) notes.push(`Only the first ${fmt.n(s.n + s.skipped)} rows were scored; ${fmt.n(s.truncated)} more were left out to keep the browser fast.`);
  if (s.skipped) notes.push(`${fmt.n(s.skipped)} row(s) were skipped because a number or account was missing.`);
  if (s.unknownTypes.length) notes.push(`Unrecognised transaction type(s): ${s.unknownTypes.join(', ')}. They were scored with no type signal.`);
  if (!s.hasDevice) notes.push('No device_id column, so each sender is treated as using one personal device. The device-sharing signals stay quiet.');
  if (s.steps[1] - s.steps[0] < 48) notes.push('This file spans less than 48 hourly steps, so history signals (repeat receivers, 24h and 72h windows) have little to work with.');

  return (
    <>
      <div className="banner ok" style={{ marginBottom: 16 }}>
        <ShieldCheck size={20} color="#34d399" />
        <div><b>Scan complete: {name}</b>
          <span className="muted">{fmt.n(s.n)} transactions scored in {(ms / 1000).toFixed(1)}s, entirely in your browser. Scores are leads for a human reviewer, not verdicts.</span></div>
      </div>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Sigma} label="Transactions scanned" value={fmt.n(s.n)} sub={`steps ${s.steps[0]} to ${s.steps[1]}`} />
        <Kpi icon={ShieldAlert} tone="warn" label="Flagged for review" value={fmt.n(s.flagged)} sub={`${pct(s.flagged)} of file · ${fmt.n(s.bands.High)} high · ${fmt.n(s.bands.Medium)} medium`} />
        {L
          ? <Kpi icon={BadgeCheck} tone="ok" label="Genuine (per your labels)" value={fmt.n(L.legit)} sub={`${fmt.n(L.fp)} of them flagged by mistake`} />
          : <Kpi icon={BadgeCheck} tone="ok" label="Cleared as genuine (low risk)" value={fmt.n(s.bands.Low)} sub={`${pct(s.bands.Low)} of file`} />}
        {L
          ? <Kpi icon={Flame} tone="bad" label="Fraud (per your labels)" value={fmt.n(L.fraud)} sub={`${fmt.n(L.tp)} caught · ${fmt.n(L.fn)} missed`} />
          : <Kpi icon={Flame} tone="bad" label="Likely fraud (high band)" value={fmt.n(s.bands.High)} sub={`${fmt.n(s.bands.Medium)} more need a closer look`} />}
      </div>

      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <div className="card pad">
          {L ? (
            <>
              <div className="card-head"><h3>How the detector did on your file</h3><span className="small faint">Flagged = Medium or High band</span></div>
              <Matrix c={L} />
              <p className="small faint" style={{ marginTop: 10 }}>At the High band alone: {fmt.n(L.highFraud)} of {fmt.n(L.highFraud + L.highLegit)} flagged were truly fraud ({fmt.pct(L.highPrecision)}). The Medium band is wider on purpose: it favours catching fraud over a quiet queue.</p>
            </>
          ) : (
            <>
              <div className="card-head"><h3>What we can and cannot say</h3></div>
              <p className="muted">Your file has no <code>isFraud</code> column, so FinTrace cannot say how many rows are <i>truly</i> fraud. It can rank them: {fmt.n(s.bands.High)} are in the High band (most likely fraud), {fmt.n(s.bands.Medium)} are Medium (worth a look), and {fmt.n(s.bands.Low)} look ordinary.</p>
              <p className="small faint" style={{ marginTop: 8 }}>Add an <code>isFraud</code> column with 0 or 1 to see caught, missed and false alerts against the truth.</p>
            </>)}
        </div>
        <div className="card pad">
          <div className="card-head"><h3>Risk bands</h3><span className="small faint">frozen thresholds {fmt.d(s.thresholds.t_med, 4)} / {fmt.d(s.thresholds.t_high, 4)}</span></div>
          <div className="stack" style={{ gap: 14 }}>
            {[['High', s.bands.High, 'bad'], ['Medium', s.bands.Medium, 'warn'], ['Low', s.bands.Low, 'ok']].map(([k, v, tone]) => (
              <div key={k}><div className="row between small"><span><Band band={k} /></span><span className="muted"><b>{fmt.n(v)}</b> · {pct(v)}</span></div>
                <div className={`bar ${tone}`}><i style={{ width: `${Math.max(v ? 2 : 0, (v / s.n) * 100)}%` }} /></div></div>))}
          </div>
          <p className="small faint" style={{ marginTop: 12 }}>Flagged amount: <b>{fmt.money(s.flaggedAmount)}</b> of {fmt.money(s.totalAmount)} scanned.</p>
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad">
          <div className="card-head"><h3>Score distribution</h3><span className="small faint">transactions per score range (square-root scale, so small groups stay visible)</span></div>
          <div className="chart-box"><ResponsiveContainer>
            <BarChart data={hist} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
              <CartesianGrid {...GRID} vertical={false} /><XAxis dataKey="name" {...AX} interval={0} tick={{ fill: '#8fa0c2', fontSize: 10 }} /><YAxis {...AX} tickFormatter={(v) => fmt.n(Math.round(v * v))} width={46} />
              <Tooltip {...TIP} labelFormatter={(_, p) => `Score ${p?.[0]?.payload?.range ?? ''}`} formatter={(_, __, item) => [fmt.n(item.payload.n), 'transactions']} />
              <RBar dataKey="root" radius={[4, 4, 0, 0]}>{hist.map((h, i) => <Cell key={i} fill={h.bad ? COLORS.bad : h.warn ? COLORS.warn : COLORS.brand} fillOpacity={0.8} />)}</RBar>
            </BarChart></ResponsiveContainer></div>
        </div>
        <div className="card pad">
          <div className="card-head"><h3>By transaction type</h3></div>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Type</th><th className="num">Rows</th><th className="num">Flagged</th><th className="num">High</th>{L && <th className="num">Fraud in file</th>}</tr></thead>
            <tbody>{types.map(([t, e]) => (
              <tr key={t}><td>{t.replace(/_/g, ' ')}</td><td className="num">{fmt.n(e.total)}</td><td className="num">{fmt.n(e.flagged)}</td><td className="num">{fmt.n(e.high)}</td>{L && <td className="num">{fmt.n(e.fraud)}</td>}</tr>))}</tbody></table></div>
        </div>
      </div>

      <div className="card pad" style={{ marginBottom: 16 }}>
        <div className="card-head"><h3><ListChecks size={16} style={{ verticalAlign: -3, marginRight: 6 }} />Ranked flagged transactions</h3>
          <span className="small faint">{fmt.n(rows.length)} match{s.flaggedTotal > s.alertsShown ? ` · top ${fmt.n(s.alertsShown)} of ${fmt.n(s.flaggedTotal)} shown` : ''}</span></div>
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="seg">{[['', 'All'], ['High', 'High'], ['Medium', 'Medium']].map(([v, l]) => <button key={l} className={band === v ? 'on' : ''} onClick={() => { setBand(v); setPage(0); }}>{l}</button>)}</div>
          <div style={{ position: 'relative', flex: 1, minWidth: 180 }}><Search size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#8fa0c2' }} />
            <input className="field" style={{ paddingLeft: 34 }} placeholder="Search account, device or file row" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} /></div>
          <button className="btn sm" onClick={download}><Download size={14} /> Download flagged (CSV)</button>
        </div>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>#</th><th>Band</th><th className="num">Score</th>{L && <th>In your file</th>}<th>Type</th><th className="num">Amount</th><th>Sender → receiver</th><th>Why it fired</th><th className="num">Row</th></tr></thead>
          <tbody>{rows.slice(page * LIM, page * LIM + LIM).map((a) => (
            <tr key={a.rank}>
              <td className="faint">{a.rank}</td><td><Band band={a.band} /></td><td className="num">{fmt.score(a.score)}</td>
              {L && <td>{a.label === 1 ? <Badge kind="high">Fraud</Badge> : a.label === 0 ? <Badge kind="low">Genuine</Badge> : <span className="faint">-</span>}</td>}
              <td>{a.type.replace(/_/g, ' ')}</td><td className="num">{fmt.money(a.amount)}</td>
              <td className="small"><code>{a.orig}</code> → <code>{a.dest}</code></td>
              <td style={{ minWidth: 260 }}>{a.reasons ? <div className="reasons">{a.reasons.map((r) => <div className="reason" key={r.feature}>{r.text}</div>)}</div> : <span className="faint small">Reasons shown for the top alerts</span>}</td>
              <td className="num faint">{fmt.n(a.row)}</td>
            </tr>))}
            {!rows.length && <tr><td colSpan={L ? 9 : 8} className="center muted" style={{ padding: 30 }}>{s.flagged ? 'No flagged rows match these filters.' : 'Nothing in this file crossed the Medium threshold.'}</td></tr>}
          </tbody></table></div>
        <div className="pager small muted">
          <span>Page {page + 1} of {Math.max(1, Math.ceil(rows.length / LIM))}</span>
          <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <button className="btn sm" disabled={(page + 1) * LIM >= rows.length} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>

      <div className="banner info small">
        <div><b>Read this before trusting the numbers</b>
          <span className="muted">The model learned from simulated, PaySim-style data and its thresholds were frozen on a simulated validation window. History signals (repeat receivers, device sharing, 24h and 72h windows) are computed only from the rows in your file, so the first rows of any file have less context. Treat results on other data as a starting point for investigation, not a measured accuracy.
            {notes.length > 0 && <ul style={{ margin: '8px 0 0 16px', padding: 0 }}>{notes.map((n) => <li key={n}>{n}</li>)}</ul>}</span></div>
      </div>
    </>
  );
}

export default function Scan() {
  const { state, run, reset } = useScanner();
  const busy = state.status === 'running';
  return (
    <div className="page">
      <PageHead title="Scan a file" sub="Upload a transaction CSV and FinTrace scores every row: how many are flagged, how many look genuine, and how many are fraud when your file says so.">
        {state.status === 'done' && <button className="btn" onClick={reset}><RotateCcw size={15} /> Scan another file</button>}
      </PageHead>

      {state.status !== 'done' && <Dropzone busy={busy} onFile={(file) => run({ file })} onSample={(n) => run({ url: sampleUrl(n) })} />}

      {busy && (
        <div className="card pad" style={{ marginBottom: 16 }} role="status" aria-live="polite">
          <div className="row between small"><b>{state.stage}…</b><span className="faint">{state.name}</span></div>
          <div className="bar" style={{ marginTop: 10 }}><i style={{ width: `${Math.max(6, Math.round((state.p || 0) * 100))}%` }} /></div>
        </div>)}

      {state.status === 'error' && (
        <div className="banner warn" role="alert" style={{ marginBottom: 16 }}>
          <ShieldAlert size={20} color="#fbbf24" />
          <div><b>Could not scan {state.name}</b><span className="muted">{state.message}</span></div>
          <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={reset}>Try again</button>
        </div>)}

      {state.status === 'done' && <Results s={state.result} name={state.name} ms={state.ms} />}
    </div>
  );
}
