import { useCallback, useEffect, useRef, useState } from 'react';

const BASE = import.meta.env.VITE_API_URL || '';
const KEY = 'fintrace.identity';

export const getIdentity = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const saveIdentity = (v) => (v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY));

export async function api(path, { method = 'GET', body } = {}) {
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
