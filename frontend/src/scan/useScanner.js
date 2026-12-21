import { useCallback, useEffect, useRef, useState } from 'react';

const modelUrl = () => new URL(`${import.meta.env.BASE_URL}model/fintrace_model.json`, window.location.href).href;
export const sampleUrl = (name) => new URL(`${import.meta.env.BASE_URL}samples/${name}`, window.location.href).href;

/** Scan a File (or a sample URL) in a worker. Nothing is uploaded anywhere. */
export function useScanner() {
  const worker = useRef(null);
  const seq = useRef(0);
  const [state, setState] = useState({ status: 'idle' });

  useEffect(() => () => worker.current?.terminate(), []);

  const run = useCallback((input) => {
    worker.current?.terminate();
    const w = new Worker(new URL('./scan.worker.js', import.meta.url), { type: 'module' });
    worker.current = w;
    const id = ++seq.current;
    const label = input.file ? input.file.name : input.url.split('/').pop();
    setState({ status: 'running', stage: 'Starting', p: 0, name: label });
    w.onmessage = (e) => {
      const m = e.data; if (m.id !== id) return;
      if (m.type === 'progress') setState((s) => ({ ...s, status: 'running', stage: m.stage, p: m.p }));
      else if (m.type === 'done') { setState({ status: 'done', name: m.name, ms: m.ms, result: m.result, meta: m.meta }); w.terminate(); }
      else if (m.type === 'error') { setState({ status: 'error', message: m.message, name: label }); w.terminate(); }
    };
    w.onerror = (e) => { setState({ status: 'error', message: e.message || 'The scanner crashed. Try a smaller file.', name: label }); w.terminate(); };
    w.postMessage({ id, modelUrl: modelUrl(), file: input.file, url: input.url });
  }, []);

  const reset = useCallback(() => { worker.current?.terminate(); setState({ status: 'idle' }); }, []);
  return { state, run, reset };
}
