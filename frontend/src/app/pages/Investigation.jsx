import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ShieldQuestion, ShieldAlert, ShieldCheck, Clock, Info, FolderOpen } from 'lucide-react';
import { api, useApi, fmt } from '../api.js';
import { useApp } from '../context.jsx';
import { PageHead, Loading, ErrorBox, Band, Badge, Need } from '../ui.jsx';
import EntityGraph3D from '../EntityGraph3D.jsx';

const VERDICTS = [
  ['suspicious', 'Suspicious', ShieldAlert, 'bad'],
  ['likely_legitimate', 'Likely legitimate', ShieldCheck, 'ok'],
  ['needs_further_review', 'Needs further review', ShieldQuestion, 'warn'],
];

export default function Investigation() {
  const { alertId } = useParams();
  return alertId ? <Case id={alertId} /> : <Picker />;
}

function Picker() {
  const { data, error, loading, reload } = useApi('/api/alerts?limit=9&status=new&split=test');
  return (
    <div className="page">
      <PageHead title="Connect" sub="Pick a flagged transaction. FinTrace shows the account, receiver and device around it for 7 days either side, in time order, and says why each record is related." />
      {loading ? <Loading /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <div className="grid g3">{data.items.map((a) => (
          <Link key={a.alert_id} to={`/app/investigate/${a.alert_id}`} className="card pad loop-step card-glow">
            <div className="row between"><Band band={a.band} /><span className="small faint">#{a.alert_id}</span></div>
            <h4 style={{ margin: '10px 0 2px' }}>{fmt.money(a.amount)} · {a.txn_type.replace('_', ' ').toLowerCase()}</h4>
            <p className="small muted"><code>{a.src_account_id}</code> → <code>{a.receiver}</code></p>
            <div className="reasons" style={{ marginTop: 10 }}>{a.top_reasons.slice(0, 2).map((r) => <div className="reason" key={r.feature}>{r.text}</div>)}</div>
          </Link>))}</div>)}
    </div>
  );
}

function Case({ id }) {
  const { data: c, error, loading, reload } = useApi(`/api/alerts/${id}/case`);
  const { identity, can, askLogin, notify } = useApp();
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (loading && !c) return <div className="page"><Loading /></div>;
  if (error) return <div className="page"><ErrorBox error={error} onRetry={reload} /></div>;
  const { alert: a, txn: t, facts: f, links, reviews, investigation } = c;
  const canReview = can('reviewer', 'risk_lead');
  const maxC = Math.max(...a.reasons.map((r) => r.contribution), 0.01);

  const submit = async () => {
    setBusy(true);
    try {
      await api('/api/reviews', { method: 'POST', body: { alert_id: +id, outcome, note } });
      notify('Verdict saved to the append-only log'); setOutcome(''); setNote(''); reload();
    } catch (e) { notify(e.message, 'err'); } finally { setBusy(false); }
  };
  const open = async () => { try { await api('/api/investigations', { method: 'POST', body: { alert_id: +id } }); notify('Case opened'); reload(); } catch (e) { notify(e.message, 'err'); } };

  return (
    <div className="page">
      <PageHead title={`Case · alert #${a.alert_id}`} sub={c.notice}>
        <Band band={a.band} /><Badge kind="neutral">score {fmt.score(a.risk_score)}</Badge>
        <Badge kind={investigation?.status || 'new'}>{investigation ? fmt.label(investigation.status) : 'New'}</Badge>
        <Link to="/app/investigate" className="btn sm">Other cases</Link>
      </PageHead>

      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <div className="stack">
          <div className="card pad">
            <div className="card-head"><h3>The flagged transaction</h3><span className="small faint"><Clock size={12} style={{ verticalAlign: -2 }} /> {fmt.ts(t.ts)} (simulated clock)</span></div>
            <dl className="facts">
              <div><dt>Type</dt><dd>{t.type.replace('_', ' ')}</dd></div><div><dt>Amount</dt><dd>{fmt.money(t.amount)}</dd></div>
              <div><dt>Sender</dt><dd>{t.sender}</dd></div><div><dt>Receiver</dt><dd>{t.receiver || '-'}</dd></div>
              <div><dt>Sender balance before</dt><dd>{fmt.money(t.sender_balance_before)}</dd></div><div><dt>Share of balance moved</dt><dd>{fmt.pct(t.sender_balance_before ? t.amount / t.sender_balance_before : null)}</dd></div>
              <div><dt>Device</dt><dd>{t.device}</dd></div><div><dt>Sender profile (synthetic)</dt><dd>{f.customer ? `${f.customer.segment || '-'} · KYC ${f.customer.kyc_level || '-'}` : '-'}</dd></div>
              <div><dt>Receiver first seen</dt><dd>{f.beneficiary ? fmt.ts(f.beneficiary.first_seen) : '-'}</dd></div>
              <div><dt>Senders who paid this receiver (ever)</dt><dd>{f.beneficiary ? f.beneficiary.distinct_senders_all_time : '-'}</dd></div>
              <div><dt>Accounts that used this device (ever)</dt><dd>{f.device.accounts_all_time}</dd></div>
            </dl>
          </div>
          <div className="card pad">
            <div className="card-head"><h3>Why the detector flagged it</h3><span className="small faint">top SHAP contributions</span></div>
            {a.reasons.map((r) => (
              <div className="contrib" key={r.feature}><span>{r.text}</span><div className="bar"><i style={{ width: `${(r.contribution / maxC) * 100}%` }} /></div></div>))}
            <p className="small faint" style={{ marginTop: 8 }}>These are the model's reasons, not evidence. They explain the score; they do not show intent.</p>
          </div>
        </div>

        <div className="card pad card-glow">
          <div className="card-head"><h3>Your verdict</h3><span className="small faint">append-only</span></div>
          {!identity && <div className="banner info" style={{ marginBottom: 12 }}><div><b>Sign in to record a verdict</b><span className="muted small">Verdicts are stored with your name.</span></div><button className="btn sm primary" style={{ marginLeft: 'auto' }} onClick={askLogin}>Sign in</button></div>}
          <div className="verdicts">
            {VERDICTS.map(([k, label, Icon, tone]) => (
              <button key={k} className={`verdict ${outcome === k ? 'on' : ''}`} disabled={!canReview} onClick={() => setOutcome(k)} aria-pressed={outcome === k}>
                <span className={`tile ${tone}`} style={{ width: 34, height: 34 }}><Icon size={17} /></span>{label}</button>))}
          </div>
          <Need ok={!identity || canReview}>Your role ({identity?.role}) can open and trace cases. A reviewer or risk lead records verdicts.</Need>
          <label className="lbl" htmlFor="note" style={{ marginTop: 14 }}>Note (optional)</label>
          <textarea id="note" className="field" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you check? What would change your mind?" disabled={!canReview} />
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" disabled={!outcome || !canReview || busy} onClick={submit}>Save verdict</button>
            {!investigation && can('investigator', 'reviewer', 'risk_lead') && <button className="btn" onClick={open}><FolderOpen size={14} /> Open case only</button>}
          </div>
          <p className="small faint" style={{ marginTop: 10 }}>A verdict is stored, never edited. It later feeds precision-by-band checks. It does not retrain anything.</p>
          {!!reviews.length && (<><h4 style={{ margin: '18px 0 8px', fontSize: 13 }}>Verdict history for this case</h4>
            <div className="stack">{reviews.map((r) => (<div key={r.review_id} className="banner" style={{ padding: 10 }}><div style={{ width: '100%' }}>
              <div className="row between"><Badge kind={r.outcome} /><span className="small faint">{r.created_at}</span></div>
              <div className="small muted" style={{ marginTop: 4 }}>{r.reviewer}{r.source === 'simulated' ? ' (simulated)' : ''}{r.note ? ` — ${r.note}` : ''}</div></div></div>))}</div></>)}
        </div>
      </div>

      {!!links.hubs.length && (
        <div className="banner warn" style={{ marginBottom: 16 }}><Info size={18} color="#fbbf24" /><div><b>Hub guard</b>
          {links.hubs.map((h) => <span key={h.id + h.reason} className="muted small" style={{ display: 'block' }}><code>{h.id}</code> ({h.kind}): {h.note}</span>)}
          <span className="muted small">Popular merchants, agents and shared devices connect many unrelated people, so they are shown but not expanded.</span></div></div>)}

      <div className="grid g-main">
        <div className="card pad">
          <div className="card-head"><h3>Events in time order</h3><span className="small faint">±{links.window_hours / 24} days · {links.timeline.length} records</span></div>
          <div className="tbl-wrap" style={{ maxHeight: 460, overflowY: 'auto' }}><table className="tbl">
            <thead><tr><th>When</th><th>Type</th><th className="num">Amount</th><th>Sender → receiver</th><th>Device</th><th>Why linked</th></tr></thead>
            <tbody>{links.timeline.map((r) => (
              <tr key={r.txn_id} className={r.selected ? 'timeline-row-sel' : ''}>
                <td className="small" style={{ whiteSpace: 'nowrap' }}>{fmt.ts(r.ts)}</td><td>{r.type.replace('_', ' ')}</td><td className="num">{fmt.money(r.amount)}</td>
                <td className="small"><code>{r.sender}</code> → <code>{r.receiver}</code></td><td className="small"><code>{r.device}</code></td>
                <td>{r.selected ? <Badge kind="high">selected</Badge> : r.reasons.map((x) => <span className="pill" key={x}>{x}</span>)}
                  {r.alert_id && !r.selected && <Link className="small" to={`/app/investigate/${r.alert_id}`} style={{ color: '#22d3ee', marginLeft: 6 }}>alert #{r.alert_id}</Link>}</td>
              </tr>))}</tbody></table></div>
          <p className="small faint" style={{ marginTop: 8 }}>A shared device or receiver is a lead. Households share devices and many people pay the same shop, so a link alone never proves wrongdoing.</p>
        </div>
        <div className="card pad"><div className="card-head"><h3>Linked records</h3><span className="small faint">3D graph</span></div>
          <EntityGraph3D graph={links.graph} /></div>
      </div>
    </div>
  );
}
