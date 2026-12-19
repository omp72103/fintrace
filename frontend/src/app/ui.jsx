import React from 'react';
import { fmt } from './api.js';

export const Badge = ({ kind, children }) => <span className={`badge ${kind}`}>{children ?? fmt.label(kind)}</span>;
export const Band = ({ band }) => <span className={`badge ${String(band).toLowerCase()}`}>{band}</span>;

export function Kpi({ icon: Icon, tone = '', label, value, sub }) {
  return (
    <div className="card kpi">
      <span className={`tile ${tone}`}><Icon size={19} /></span>
      <div><div className="v">{value}</div><div className="l">{label}</div>{sub && <div className="s">{sub}</div>}</div>
    </div>
  );
}

export const PageHead = ({ title, sub, children }) => (
  <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{children}</div></div>
);

export const Loading = ({ rows = 3 }) => (
  <div className="stack">{Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton" style={{ height: 90 + i * 20 }} />)}</div>
);

export const ErrorBox = ({ error, onRetry }) => (
  <div className="banner warn" role="alert"><div><b>Could not load this.</b><span className="muted">{error}</span>
    <div className="small faint" style={{ marginTop: 6 }}>Is the API running? <code>uvicorn fintrace.api:app --port 8000</code></div></div>
    {onRetry && <button className="btn sm" onClick={onRetry} style={{ marginLeft: 'auto' }}>Retry</button>}</div>
);

export const Bar = ({ value, max = 1, tone = '' }) => (
  <div className={`bar ${tone}`}><i style={{ width: `${Math.max(2, Math.min(100, (value / max) * 100))}%` }} /></div>
);

export const Need = ({ ok, children }) => (ok ? null : <p className="small faint" style={{ marginTop: 6 }}>{children}</p>);
