import { useCallback, useEffect, useRef, useState } from 'react';

const BASE = import.meta.env.VITE_API_URL || '';
const KEY = 'fintrace.identity';
/** Static demo build (GitHub Pages): no backend, reads come from JSON snapshots under demo/, writes are disabled. */
export const STATIC = import.meta.env.VITE_STATIC === '1';
const DEMO = `${import.meta.env.BASE_URL}demo/`;
const cache = new Map();
const snap = (name) => {
  if (!cache.has(name)) cache.set(name, fetch(DEMO + name).then((r) => { if (!r.ok) throw new Error(`Demo snapshot missing (${name})`); return r.json(); }).catch((e) => { cache.delete(name); throw e; }));
  return cache.get(name);
};

async function staticApi(path, method) {
  if (method !== 'GET') throw new Error('This is a read-only demo on GitHub Pages. Run FinTrace locally (see the README) to record verdicts, propose thresholds and approve them.');
  const u = new URL(path, 'http://x'); const q = u.searchParams; const p = u.pathname;
  if (p === '/api/meta') return snap('meta.json');
  if (p === '/api/overview') return snap('overview.json');
  if (p === '/api/model') return snap('model.json');
  if (p === '/api/audit') return snap('audit.json');
  if (p === '/api/feedback/summary') return snap('feedback_summary.json');
  if (p === '/api/feedback/reviews') return snap('feedback_reviews.json');
  if (p === '/api/drift') {
    if (q.get('ref_start')) throw new Error('Custom windows need the live backend. Pick one of the preset comparisons in this demo.');
    return snap(`drift_${q.get('preset') || 'validation_vs_test'}.json`);
  }
  let m = p.match(/^\/api\/alerts\/(\d+)\/case$/);
  if (m) return snap(`cases/${m[1]}.json`);
  if (p === '/api/alerts') {
    const all = await snap('alerts.json');
    const band = q.get('band'), split = q.get('split'), status = q.get('status'), term = (q.get('q') || '').trim();
    const limit = +(q.get('limit') || 50), offset = +(q.get('offset') || 0);
    const rows = all.items.filter((a) => (!band || a.band === band) && (!split || a.split === split) && (!status || a.status === status)
      && (!term || [a.src_account_id, a.receiver, a.device_id].some((x) => x && String(x).includes(term)) || String(a.txn_id) === term));
    return { ...all, total: rows.length, items: rows.slice(offset, offset + limit) };
  }
  if (p === '/api/thresholds/assess') {
    const { base, grid } = await snap('assess.json');
    const t = +q.get('t_med'); let best = grid[0];
    for (const g of grid) if (Math.abs(Math.log(g.t) - Math.log(t)) < Math.abs(Math.log(best.t) - Math.log(t))) best = g;
    const windows = {};
    for (const k of Object.keys(base.windows)) windows[k] = { ...base.windows[k], candidate: best.windows[k] };
    return { ...base, windows };
  }
  throw new Error(`Not available in the static demo: ${p}`);
}

export const getIdentity = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const saveIdentity = (v) => (v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY));

export async function api(path, { method = 'GET', body } = {}) {
  if (STATIC) return staticApi(path, method);
  const id = getIdentity();
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(id ? { 'X-User': id.name, 'X-Role': id.role } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new Error(data?.detail || `Request failed (${res.status})`);
  return data;
}

/** GET with loading / error / reload. Pass null to skip. */
export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, loading: !!path });
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await api(path);
      if (my === seq.current) setState({ data, error: null, loading: false });
    } catch (e) {
      if (my === seq.current) setState({ data: null, error: e.message, loading: false });
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

export const fmt = {
  n: (x) => (x == null ? '-' : Number(x).toLocaleString('en-IN')),
  pct: (x, d = 0) => (x == null ? '-' : `${(x * 100).toFixed(d)}%`),
  money: (x) => (x == null ? '-' : '₹' + Number(x).toLocaleString('en-IN', { maximumFractionDigits: 0 })),
  score: (x) => (x == null ? '-' : Number(x) >= 0.995 ? '>0.99' : Number(x).toFixed(3)),
  d: (x, k = 3) => (x == null ? '-' : Number(x).toFixed(k)),
  label: (s) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
  ts: (s) => (s ? s.replace(' ', '  ') : '-'),
};
