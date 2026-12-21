// FinTrace in-browser scanner: CSV -> past-only features -> XGBoost score -> bands -> reasons.
// Pure JavaScript with no DOM access, so it runs in a Web Worker and under Node for parity tests.
// The feature maths is a line-by-line port of fintrace/features.py; scores are checked against Python in scripts/parity_check.mjs.

export const TYPES = ['PAYMENT', 'CASH_IN', 'CASH_OUT', 'TRANSFER', 'DEBIT'];
export const MAX_ROWS = 300000;
export const MAX_BYTES = 90 * 1024 * 1024;

const REQUIRED = ['step', 'type', 'amount', 'nameOrig', 'nameDest', 'oldbalanceOrg', 'oldbalanceDest'];
const ALIASES = {
  step: ['step'], type: ['type', 'txn_type', 'transaction_type'], amount: ['amount', 'amt'],
  nameorig: ['nameorig', 'name_orig', 'sender', 'src_account_id', 'sender_account'],
  namedest: ['namedest', 'name_dest', 'receiver', 'beneficiary_id', 'receiver_account'],
  oldbalanceorg: ['oldbalanceorg', 'old_balance_org', 'sender_balance_before', 'old_bal_orig'],
  oldbalancedest: ['oldbalancedest', 'old_balance_dest', 'receiver_balance_before', 'old_bal_dest'],
  isfraud: ['isfraud', 'is_fraud', 'fraud', 'label', 'is_fraud_label'],
  device_id: ['device_id', 'device', 'deviceid'],
};
const CANON = { step: 'step', type: 'type', amount: 'amount', nameorig: 'nameOrig', namedest: 'nameDest', oldbalanceorg: 'oldbalanceOrg', oldbalancedest: 'oldbalanceDest', isfraud: 'isFraud', device_id: 'device_id' };

// ------------------------------------------------------------------ CSV
function splitLine(line) {
  if (line.indexOf('"') < 0) return line.split(',');
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseCsv(text, { maxRows = MAX_ROWS } = {}) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (lines.length < 2) throw new Error('The file has no data rows. It needs a header line and at least one transaction.');
  const head = splitLine(lines[0]).map((h) => h.trim().toLowerCase());
  const col = {};
  for (const [canon, names] of Object.entries(ALIASES)) {
    const j = head.findIndex((h) => names.includes(h));
    if (j >= 0) col[CANON[canon]] = j;
  }
  const missing = REQUIRED.filter((c) => !(c in col));
  if (missing.length) {
    throw new Error(`Missing column(s): ${missing.join(', ')}. Expected PaySim-style headers: step, type, amount, nameOrig, oldbalanceOrg, nameDest, oldbalanceDest (optional: isFraud, device_id).`);
  }
  const rows = []; let skipped = 0; let labelSeen = false;
  const total = lines.length - 1;
  const take = Math.min(total, maxRows);
  for (let i = 1; i <= take; i++) {
    const ln = lines[i];
    if (!ln.trim()) continue;
    const c = splitLine(ln);
    const step = Number(c[col.step]); const amount = Number(c[col.amount]);
    const obo = Number(c[col.oldbalanceOrg]); const obd = Number(c[col.oldbalanceDest]);
    const orig = (c[col.nameOrig] || '').trim(); const dest = (c[col.nameDest] || '').trim();
    if (!Number.isFinite(step) || !Number.isFinite(amount) || !Number.isFinite(obo) || !Number.isFinite(obd) || !orig || !dest) { skipped++; continue; }
    let y = -1;
    if ('isFraud' in col) {
      const raw = (c[col.isFraud] ?? '').trim().toLowerCase();
      if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'fraud') y = 1;
      else if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'legit' || raw === 'genuine') y = 0;
      if (y >= 0) labelSeen = true;
    }
    const type = (c[col.type] || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    rows.push({ step, type, amount, orig, dest, obo, obd, y, dev: 'device_id' in col ? (c[col.device_id] || '').trim() : '', i: i });
  }
  if (!rows.length) throw new Error('No usable rows: check that step, amount and the balance columns are numbers.');
  // same order the training pipeline uses: by step, ties keep file order
  const sorted = rows.map((r, k) => [r, k]).sort((a, b) => a[0].step - b[0].step || a[1] - b[1]).map((x) => x[0]);
  const hasDevice = 'device_id' in col;
  for (const r of sorted) if (!r.dev) r.dev = `D:${r.orig}`;   // no device in the file: one personal device per account (as in ingest.py)
  return { rows: sorted, skipped, truncated: total > maxRows ? total - maxRows : 0, totalLines: total, hasLabels: labelSeen, hasDevice };
}

// ------------------------------------------------------------------ features (port of features.build)
class Deque {
  constructor() { this.a = []; this.h = 0; }
  get length() { return this.a.length - this.h; }
  push(x) { this.a.push(x); }
  front() { return this.a[this.h]; }
  shift() { const x = this.a[this.h++]; if (this.h > 64 && this.h * 2 > this.a.length) { this.a = this.a.slice(this.h); this.h = 0; } return x; }
}

export function buildFeatures(rows) {
  const n = rows.length; const F = 22;
  const X = new Float64Array(n * F);
  const acctId = new Map(); const devId = new Map();
  const aid = (s) => { let v = acctId.get(s); if (v === undefined) { v = acctId.size; acctId.set(s, v); } return v; };
  const did = (s) => { let v = devId.get(s); if (v === undefined) { v = devId.size; devId.set(s, v); } return v; };

  const origHist = new Map(); const origSum = new Map();
  const paid = new Map(); const destFirst = new Map(); const destRecent = new Map(); const destCnt = new Map();
  const devFirst = new Map(); const acctDevs = new Map(); const devRecent = new Map(); const devCnt = new Map();
  const inflow = new Map(); const inflowSum = new Map();
  const get = (m, k, mk) => { let v = m.get(k); if (v === undefined) { v = mk(); m.set(k, v); } return v; };

  for (let i = 0; i < n; i++) {
    const r = rows[i]; const s = r.step; const a = r.amount;
    const o = aid(r.orig); const d = aid(r.dest); const v = did(r.dev);
    const b = i * F;

    const h = get(origHist, o, () => new Deque());
    let os = origSum.get(o) || 0;
    while (h.length && h.front()[0] < s - 168) { os -= h.front()[1]; h.shift(); }
    let c24 = 0;
    for (let k = h.a.length - 1; k >= h.h; k--) { if (h.a[k][0] >= s - 24) c24++; else break; }
    const orig24 = c24;
    const amtVsHist = h.length ? a / (os / h.length + 1.0) : 1.0;
    origSum.set(o, os);

    const paidSet = get(paid, o, () => new Set());
    const benSeen = paidSet.has(d) ? 1 : 0;
    const benAge = destFirst.has(d) ? Math.min(s - destFirst.get(d), 168) : 0;
    const dq = get(destRecent, d, () => new Deque()); const dc = get(destCnt, d, () => new Map());
    while (dq.length && dq.front()[0] < s - 72) { const oo = dq.shift()[1]; const k = (dc.get(oo) || 0) - 1; if (k <= 0) dc.delete(oo); else dc.set(oo, k); }
    const benSenders = dc.size;

    const accSet = get(acctDevs, o, () => new Set());
    const devSeen = accSet.has(v) ? 1 : 0;
    const devAge = devFirst.has(v) ? Math.min(s - devFirst.get(v), 168) : 0;
    const vq = get(devRecent, v, () => new Deque()); const vc = get(devCnt, v, () => new Map());
    while (vq.length && vq.front()[0] < s - 72) { const oo = vq.shift()[1]; const k = (vc.get(oo) || 0) - 1; if (k <= 0) vc.delete(oo); else vc.set(oo, k); }
    const devAccts = vc.size;

    const iq = get(inflow, o, () => new Deque()); let isum = inflowSum.get(o) || 0;
    while (iq.length && iq.front()[0] < s - 24) { isum -= iq.front()[1]; iq.shift(); }
    inflowSum.set(o, isum);
    const inflow24 = Math.max(isum, 0);

    // update state AFTER computing this row's features
    h.push([s, a]); origSum.set(o, os + a);
    paidSet.add(d);
    if (!destFirst.has(d)) destFirst.set(d, s);
    dq.push([s, o]); dc.set(o, (dc.get(o) || 0) + 1);
    if (!devFirst.has(v)) devFirst.set(v, s);
    accSet.add(v);
    vq.push([s, o]); vc.set(o, (vc.get(o) || 0) + 1);
    if (r.type === 'TRANSFER') { get(inflow, d, () => new Deque()).push([s, a]); inflowSum.set(d, (inflowSum.get(d) || 0) + a); }

    const obo = r.obo; const obd = r.obd;
    X[b + 0] = Math.log1p(a);
    X[b + 1] = ((s % 24) + 24) % 24;
    for (let t = 0; t < 5; t++) X[b + 2 + t] = r.type === TYPES[t] ? 1 : 0;
    X[b + 7] = Math.log1p(Math.max(obo, 0));
    X[b + 8] = Math.min(Math.max(a / (obo + 1.0), 0), 5);
    X[b + 9] = (a >= 0.98 * obo && obo > 0) ? 1 : 0;
    X[b + 10] = Math.log1p(Math.max(obd, 0));
    X[b + 11] = obd === 0 ? 1 : 0;
    X[b + 12] = orig24;
    X[b + 13] = Math.min(Math.max(amtVsHist, 0), 50);
    X[b + 14] = benSeen;
    X[b + 15] = Math.log1p(benAge);
    X[b + 16] = benSenders;
    X[b + 17] = devSeen;
    X[b + 18] = Math.log1p(devAge);
    X[b + 19] = devAccts;
    X[b + 20] = Math.log1p(inflow24);
    X[b + 21] = Math.min(Math.max(a / (inflow24 + 1.0), 0), 20);
  }
  return X;
}

// ------------------------------------------------------------------ model
export function prepareModel(json) {
  const trees = json.trees.map((t) => ({
    f: Int32Array.from(t.f), t: Float32Array.from(t.t), l: Int32Array.from(t.l), r: Int32Array.from(t.r),
    d: Uint8Array.from(t.d), v: Float64Array.from(t.v), c: Float64Array.from(t.c),
  }));
  const bs = json.base_score;
  return { ...json, trees, base: Math.log(bs / (1 - bs)), nF: json.features.length };
}

export function scoreAll(model, X, n, onProgress) {
  const F = model.nF; const out = new Float32Array(n); const x = new Float32Array(F);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < F; j++) x[j] = X[i * F + j];     // float32, like XGBoost
    let m = model.base;
    for (const t of model.trees) {
      let k = 0;
      while (t.l[k] >= 0) { const xv = x[t.f[k]]; k = xv < t.t[k] ? t.l[k] : t.r[k]; }
      m += t.v[k];
    }
    out[i] = 1 / (1 + Math.exp(-m));
    if (onProgress && (i & 8191) === 0) onProgress(i / n);
  }
  return out;
}

// ------------------------------------------------------------------ TreeSHAP (path-dependent, same algorithm as the shap library)
function extend(P, ud, zf, of, fi) {
  P.f[ud] = fi; P.z[ud] = zf; P.o[ud] = of; P.w[ud] = ud === 0 ? 1 : 0;
  for (let i = ud - 1; i >= 0; i--) {
    P.w[i + 1] += of * P.w[i] * (i + 1) / (ud + 1);
    P.w[i] = zf * P.w[i] * (ud - i) / (ud + 1);
  }
}
function unwind(P, ud, pi) {
  const of = P.o[pi]; const zf = P.z[pi]; let next = P.w[ud];
  for (let i = ud - 1; i >= 0; i--) {
    if (of !== 0) { const tmp = P.w[i]; P.w[i] = next * (ud + 1) / ((i + 1) * of); next = tmp - P.w[i] * zf * (ud - i) / (ud + 1); }
    else P.w[i] = (P.w[i] * (ud + 1)) / (zf * (ud - i));
  }
  for (let i = pi; i < ud; i++) { P.f[i] = P.f[i + 1]; P.z[i] = P.z[i + 1]; P.o[i] = P.o[i + 1]; }
}
function unwoundSum(P, ud, pi) {
  const of = P.o[pi]; const zf = P.z[pi]; let next = P.w[ud]; let total = 0;
  for (let i = ud - 1; i >= 0; i--) {
    if (of !== 0) { const tmp = next * (ud + 1) / ((i + 1) * of); total += tmp; next = P.w[i] - tmp * zf * ((ud - i) / (ud + 1)); }
    else total += (P.w[i] / zf) / ((ud - i) / (ud + 1));
  }
  return total;
}
const PATH_CAP = 16; const LEVELS = 16;
const BUF = Array.from({ length: LEVELS }, () => ({ f: new Int32Array(PATH_CAP), z: new Float64Array(PATH_CAP), o: new Float64Array(PATH_CAP), w: new Float64Array(PATH_CAP) }));

function shapTree(t, x, phi, node, ud, lvl, pz, po, pf) {
  const P = BUF[lvl];
  if (lvl > 0) {                                  // copy the parent's path into this level's buffer (no allocation)
    const Q = BUF[lvl - 1];
    for (let i = 0; i < ud; i++) { P.f[i] = Q.f[i]; P.z[i] = Q.z[i]; P.o[i] = Q.o[i]; P.w[i] = Q.w[i]; }
  }
  extend(P, ud, pz, po, pf);
  if (t.l[node] < 0) {
    const leaf = t.v[node];
    for (let i = 1; i <= ud; i++) {
      const w = unwoundSum(P, ud, i);
      phi[P.f[i]] += w * (P.o[i] - P.z[i]) * leaf;
    }
    return;
  }
  const sf = t.f[node];
  const left = t.l[node]; const right = t.r[node];
  const hot = x[sf] < t.t[node] ? left : right;
  const cold = hot === left ? right : left;
  const w = t.c[node];
  const hz = t.c[hot] / w; const cz = t.c[cold] / w;
  let iz = 1; let io = 1;
  let pi = 0;
  while (pi <= ud) { if (P.f[pi] === sf) break; pi++; }
  let u = ud;
  if (pi !== ud + 1) { iz = P.z[pi]; io = P.o[pi]; unwind(P, ud, pi); u -= 1; }
  shapTree(t, x, phi, hot, u + 1, lvl + 1, hz * iz, io, sf);
  shapTree(t, x, phi, cold, u + 1, lvl + 1, cz * iz, 0, sf);
}

export function shapValues(model, xrow) {
  const x = Float32Array.from(xrow); const phi = new Float64Array(model.nF);
  for (const t of model.trees) shapTree(t, x, phi, 0, 0, 0, 1, 1, -1);
  return phi;
}

// ------------------------------------------------------------------ reasons (port of features.reason_text; conditional wording, never accusatory)
const expm1 = Math.expm1;
const num = (v) => Math.round(v).toLocaleString('en-US');
export function reasonText(f, v) {
  switch (f) {
    case 'amount_to_balance': return `Amount is ${Math.round(v * 100)}% of the sender's balance before the payment`;
    case 'drains_account': return v >= 1 ? "Payment empties (or nearly empties) the sender's account" : 'Does not empty the account';
    case 'dev_seen_before': return v < 1 ? 'Device has not been used by this account before' : 'Device is one this account has used before';
    case 'dev_distinct_accounts_72h': return `${Math.trunc(v)} different account(s) used this device in the last 72h`;
    case 'dev_age_log': return v < 0.1 ? 'Device was first seen only now' : `Device first seen ${num(expm1(v))}h ago`;
    case 'ben_seen_before': return v < 1 ? 'Sender has not paid this receiver before' : 'Sender has paid this receiver before';
    case 'ben_age_log': return v < 0.1 ? 'Receiver appears for the first time' : `Receiver first seen ${num(expm1(v))}h ago`;
    case 'ben_distinct_senders_72h': return `${Math.trunc(v)} different sender(s) paid this receiver in the last 72h`;
    case 'inflow_24h_log': return `Sender received about ${num(expm1(v))} in the last 24h`;
    case 'amount_vs_inflow': return `Amount is ${v.toFixed(1)}x the money the sender just received`;
    case 'amount_vs_history': return `Amount is ${v.toFixed(1)}x the sender's usual amount`;
    case 'amount_log': return `Transaction amount is about ${num(expm1(v))}`;
    case 'old_bal_orig_log': return `Sender balance before was about ${num(expm1(v))}`;
    case 'old_bal_dest_log': return `Receiver balance before was about ${num(expm1(v))}`;
    case 'dest_zero_balance': return v >= 1 ? 'Receiver account had a zero balance' : 'Receiver account already held money';
    case 'orig_txn_24h': return `Sender made ${Math.trunc(v)} earlier transaction(s) in the last 24h`;
    case 'hour_of_day': return `Occurred around ${String(Math.trunc(v)).padStart(2, '0')}:00 (simulated clock)`;
    default:
      if (f.startsWith('t_')) { const t = f.slice(2).replace(/_/g, ' ').toLowerCase(); return v >= 1 ? `Transaction type is ${t}` : `Not a ${t}`; }
      return f;
  }
}

export function topReasons(model, X, i, k = 3) {
  const F = model.nF; const row = X.subarray(i * F, i * F + F);
  const phi = shapValues(model, row);
  const idx = Array.from(phi.keys()).sort((a, b) => phi[b] - phi[a]).slice(0, k).filter((j) => phi[j] > 0);
  return idx.map((j) => ({ feature: model.features[j], label: model.labels[model.features[j]], text: reasonText(model.features[j], row[j]), contribution: +phi[j].toFixed(4) }));
}

// ------------------------------------------------------------------ whole scan
export function scan(text, model, { onProgress, reasonsFor = 300, maxRows = MAX_ROWS } = {}) {
  const say = (stage, p = 0) => onProgress && onProgress(stage, p);
  say('Reading file');
  const parsed = parseCsv(text, { maxRows });
  const { rows } = parsed; const n = rows.length;
  say('Building features', 0);
  const X = buildFeatures(rows);
  say('Scoring', 0);
  const scores = scoreAll(model, X, n, (p) => say('Scoring', p));
  const { t_med: tMed, t_high: tHigh } = model.thresholds;
  const band = new Uint8Array(n);                 // 0 low, 1 medium, 2 high
  const bands = { High: 0, Medium: 0, Low: 0 };
  for (let i = 0; i < n; i++) { band[i] = scores[i] >= tHigh ? 2 : scores[i] >= tMed ? 1 : 0; bands[['Low', 'Medium', 'High'][band[i]]]++; }
  const flagged = bands.High + bands.Medium;

  let labelled = null;
  if (parsed.hasLabels) {
    let tp = 0, fp = 0, fn = 0, tn = 0, hp = 0, hf = 0, unl = 0; let fraudAmt = 0; let caughtAmt = 0;
    for (let i = 0; i < n; i++) {
      const y = rows[i].y; if (y < 0) { unl++; continue; }
      const f = band[i] >= 1;
      if (y === 1) { fraudAmt += rows[i].amount; if (f) { tp++; caughtAmt += rows[i].amount; } else fn++; } else if (f) fp++; else tn++;
      if (band[i] === 2) { if (y === 1) hp++; else hf++; }
    }
    const fraud = tp + fn; const legit = fp + tn;
    labelled = { fraud, legit, tp, fp, fn, tn, unlabelled: unl, precision: tp + fp ? tp / (tp + fp) : null, recall: fraud ? tp / fraud : null,
      highPrecision: hp + hf ? hp / (hp + hf) : null, highFraud: hp, highLegit: hf, fraudAmount: fraudAmt, caughtAmount: caughtAmt };
  }

  // ranked flagged rows; reasons for the top ones only (SHAP costs time)
  const order = [];
  for (let i = 0; i < n; i++) if (band[i] >= 1) order.push(i);
  order.sort((a, b) => scores[b] - scores[a]);
  const alerts = [];
  say('Explaining top alerts', 0);
  const cap = Math.min(order.length, 2000);
  for (let q = 0; q < cap; q++) {
    const i = order[q]; const r = rows[i];
    alerts.push({ rank: q + 1, row: r.i + 1, score: scores[i], band: band[i] === 2 ? 'High' : 'Medium', step: r.step, type: r.type, amount: r.amount,
      orig: r.orig, dest: r.dest, device: r.dev, label: r.y, reasons: q < reasonsFor ? topReasons(model, X, i) : null });
    if (q < reasonsFor && (q & 15) === 0) say('Explaining top alerts', q / Math.min(reasonsFor, cap));
  }

  // score histogram (log-ish buckets) and per-type breakdown
  const edges = [0, 0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0001];
  const hist = edges.slice(0, -1).map((lo, k) => ({ lo, hi: edges[k + 1], n: 0 }));
  for (let i = 0; i < n; i++) { const s = scores[i]; let k = 0; while (k < hist.length - 1 && s >= edges[k + 1]) k++; hist[k].n++; }
  const byType = {};
  let flaggedAmount = 0; let totalAmount = 0;
  for (let i = 0; i < n; i++) {
    const t = rows[i].type || 'UNKNOWN'; const e = byType[t] || (byType[t] = { total: 0, flagged: 0, high: 0, fraud: 0 });
    e.total++; totalAmount += rows[i].amount;
    if (band[i] >= 1) { e.flagged++; flaggedAmount += rows[i].amount; }
    if (band[i] === 2) e.high++;
    if (rows[i].y === 1) e.fraud++;
  }
  const unknownTypes = Object.keys(byType).filter((t) => !TYPES.includes(t));
  const steps = [rows[0].step, rows[n - 1].step];

  return {
    n, skipped: parsed.skipped, truncated: parsed.truncated, hasLabels: parsed.hasLabels, hasDevice: parsed.hasDevice, steps,
    thresholds: model.thresholds, bands, flagged, labelled, alerts, hist, byType, unknownTypes, totalAmount, flaggedAmount,
    alertsShown: alerts.length, flaggedTotal: order.length,
  };
}

export function alertsToCsv(alerts) {
  const esc = (s) => { s = String(s ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['rank', 'file_row', 'band', 'risk_score', 'step', 'type', 'amount', 'nameOrig', 'nameDest', 'device_id', 'isFraud_in_file', 'reason_1', 'reason_2', 'reason_3'];
  const lines = [head.join(',')];
  for (const a of alerts) {
    const r = a.reasons || [];
    lines.push([a.rank, a.row, a.band, a.score.toFixed(5), a.step, a.type, a.amount, a.orig, a.dest, a.device, a.label < 0 ? '' : a.label, r[0]?.text, r[1]?.text, r[2]?.text].map(esc).join(','));
  }
  return lines.join('\n');
}
