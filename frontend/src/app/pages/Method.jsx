import React from 'react';
import { useApi, fmt } from '../api.js';
import { PageHead, Loading, ErrorBox, Badge } from '../ui.jsx';

export default function Method() {
  const { data, error, loading, reload } = useApi('/api/model');
  if (loading) return <div className="page"><Loading /></div>;
  if (error) return <div className="page"><ErrorBox error={error} onRetry={reload} /></div>;
  const m = data.metrics, c = m.models[m.champion], b = m.models.logistic_regression;
  return (
    <div className="page">
      <PageHead title="Method and limits" sub="The technical note, short form. Numbers come from the last pipeline run, not from this page's author." />
      <div className="grid g2">
        <div className="card pad"><h3 style={{ marginBottom: 10 }}>Data and provenance</h3>
          <ul className="muted small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li><b>Source:</b> {m.source === 'paysim' ? 'PaySim public simulation.' : 'generated in the PaySim schema (columns, transaction types, drain-then-cash-out fraud signature). It is not PaySim and no figure here is a PaySim result.'}</li>
            <li><b>Size:</b> {fmt.n(m.generated_rows)} transactions over 743 hourly steps; {fmt.n(m.fraud_rows)} labelled fraud ({fmt.pct(m.fraud_rate, 2)}, higher than real PaySim's roughly 0.13% to keep a small demo useful).</li>
            <li><b>Synthetic supplement:</b> customers, KYC fields, devices, merchants and mule accounts are generated and labelled synthetic. No real customer or personal data.</li>
            <li><b>Drop-in:</b> place PaySim's CSV at <code>data/raw/paysim.csv</code> and run the pipeline; devices are then synthesised per account.</li>
          </ul></div>
        <div className="card pad"><h3 style={{ marginBottom: 10 }}>Detection and evaluation</h3>
          <ul className="muted small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li><b>Features:</b> {m.features.length} past-only features (balances before the payment, receiver and device history, sender activity). Post-transaction balances are excluded because they leak the label.</li>
            <li><b>Split:</b> time-aware. Train steps 1-{m.splits.train.steps[1]}, validation to {m.splits.validation.steps[1]}, test after that.</li>
            <li><b>Imbalance:</b> class weights (logistic regression) and positive-class weighting (XGBoost). Judged by PR-AUC against the base rate.</li>
            <li><b>Thresholds:</b> chosen on validation only (High: precision ≥ 80%; Medium: recall ≥ 90%), then frozen.</li>
            <li><b>Result, test window:</b> champion PR-AUC {fmt.d(c.test.pr_auc)} vs baseline {fmt.d(b.test.pr_auc)}; no-skill {fmt.pct(c.test.base_rate, 2)}. Recall at Medium {fmt.pct(c.test.at_medium.recall)}, precision {fmt.pct(c.test.at_medium.precision)}.</li>
          </ul></div>
        <div className="card pad"><h3 style={{ marginBottom: 10 }}>Monitoring</h3>
          <ul className="muted small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li>PSI and KS for chosen features, alert rate, and precision/recall on <b>matured</b> labels (older than {m.label_delay_steps}h) with 95% Wilson intervals.</li>
            <li>Output is phrased as a reason to review. Data change and performance change are reported separately.</li>
            <li>History-based features are flagged when a window includes the first 7 days of the log, where they cannot be meaningful.</li>
          </ul></div>
        <div className="card pad"><h3 style={{ marginBottom: 10 }}>Known limits</h3>
          <ul className="muted small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li>Simulated data. Metrics will not transfer to a real bank, and 30 days gives no real seasonality.</li>
            <li>Reviewed cases skew toward the highest-scored alerts, so reviewed precision is biased.</li>
            <li>Shared devices and merchants are not always fraud, so links are leads. Hubs are not expanded.</li>
            <li>The sign-in is a demo identity for showing roles, not security.</li>
          </ul></div>
      </div>
      <div className="card pad" style={{ marginTop: 16 }}>
        <h3 style={{ marginBottom: 10 }}>Implemented vs proposed</h3>
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Capability</th><th>Status</th></tr></thead><tbody>
          {[['Baseline and challenger detection, time-aware evaluation, SHAP reasons', 'low', 'Implemented'], ['Investigation view: linked records in time order, entity graph, hub guard', 'low', 'Implemented'],
            ['Two-window comparison: PSI, KS, alert rate, matured-label metrics', 'low', 'Implemented'], ['Verdict capture, append-only log, precision by band, human-approved threshold change', 'low', 'Implemented'],
            ['Delayed-label simulation, champion-vs-candidate threshold assessment', 'low', 'Implemented (basic)'], ['Formal drift detectors (ADWIN, DDM), recurring-drift analysis', 'neutral', 'Proposed'],
            ['Entity resolution with uncertain matches, multi-hop path search', 'neutral', 'Proposed'], ['Agentic evidence summaries', 'neutral', 'Proposed, not built'], ['Automatic retraining', 'neutral', 'Deliberately not built']]
            .map(([a, k, s]) => <tr key={a}><td>{a}</td><td><Badge kind={k}>{s}</Badge></td></tr>)}</tbody></table></div>
      </div>
    </div>
  );
}
