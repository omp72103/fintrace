// Runs the scan off the main thread so the page stays responsive on large files.
import { prepareModel, scan, MAX_BYTES } from './engine.js';

let model = null;
const post = (m) => self.postMessage(m);

self.onmessage = async (e) => {
  const { id, modelUrl, file, url } = e.data;
  try {
    if (!model) {
      post({ id, type: 'progress', stage: 'Loading model', p: 0 });
      const r = await fetch(modelUrl);
      if (!r.ok) throw new Error('The model file could not be loaded. Run scripts/export_model.py and rebuild.');
      model = prepareModel(await r.json());
    }
    post({ id, type: 'progress', stage: 'Reading file', p: 0 });
    let text; let name;
    if (file) {
      if (file.size > MAX_BYTES) throw new Error(`This file is ${(file.size / 1048576).toFixed(0)} MB. Please use a file under ${MAX_BYTES / 1048576} MB (about 300,000 rows are scored).`);
      text = await file.text(); name = file.name;
    } else {
      const r = await fetch(url); if (!r.ok) throw new Error('Sample file could not be loaded.');
      text = await r.text(); name = url.split('/').pop();
    }
    const t0 = performance.now();
    const result = scan(text, model, { onProgress: (stage, p) => post({ id, type: 'progress', stage, p }) });
    post({ id, type: 'done', name, ms: Math.round(performance.now() - t0), result, meta: { trainedOn: model.trained_on, test: model.test_metrics } });
  } catch (err) {
    post({ id, type: 'error', message: err.message || String(err) });
  }
};
