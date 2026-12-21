// Checks the JavaScript scanner against Python: features, scores, SHAP and band counts on the sample file.
// Run: node scripts/parity_check.mjs   (after python scripts/export_model.py)
import { readFileSync } from 'node:fs';
import { prepareModel, parseCsv, buildFeatures, scoreAll, shapValues, scan } from '../frontend/src/scan/engine.js';

const root = new URL('../frontend/public/', import.meta.url);
const model = prepareModel(JSON.parse(readFileSync(new URL('model/fintrace_model.json', root), 'utf8')));
const par = JSON.parse(readFileSync(new URL('model/parity.json', root), 'utf8'));
const text = readFileSync(new URL('samples/sample_with_labels.csv', root), 'utf8');

const { rows } = parseCsv(text);
const X = buildFeatures(rows);
const s = scoreAll(model, X, rows.length);

let maxF = 0, maxS = 0, maxSh = 0;
par.rows.forEach((r, k) => {
  for (let j = 0; j < model.nF; j++) maxF = Math.max(maxF, Math.abs(X[r * model.nF + j] - par.features[k][j]));
  maxS = Math.max(maxS, Math.abs(s[r] - par.score[k]));
  const phi = shapValues(model, X.subarray(r * model.nF, r * model.nF + model.nF));
  for (let j = 0; j < model.nF; j++) maxSh = Math.max(maxSh, Math.abs(phi[j] - par.shap[k][j]));
});
let maxAll = 0; for (let i = 0; i < rows.length; i++) maxAll = Math.max(maxAll, Math.abs(s[i] - par.all_scores[i]));
console.log('max |feature diff| (12 rows):', maxF.toExponential(2));
console.log('max |score diff| (12 rows)  :', maxS.toExponential(2));
console.log('max |score diff| (all rows) :', maxAll.toExponential(2));
console.log('max |SHAP diff| (12 rows)   :', maxSh.toExponential(2));

const t0 = Date.now();
const res = scan(text, model);
console.log(`scan: n=${res.n} flagged=${res.flagged} (High ${res.bands.High}, Medium ${res.bands.Medium}) python med/high=${par.n_flagged_med}/${par.n_flagged_high}  ${Date.now() - t0} ms`);
console.log('labelled:', JSON.stringify(res.labelled));
const ok = maxF < 1e-4 && maxAll < 1e-4 && maxSh < 1e-3 && res.flagged === par.n_flagged_med && res.bands.High === par.n_flagged_high;
console.log(ok ? 'PARITY OK' : 'PARITY FAILED');
process.exit(ok ? 0 : 1);
