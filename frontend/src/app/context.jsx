import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getIdentity, saveIdentity } from './api.js';
import { Shield, Search, ClipboardCheck } from 'lucide-react';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export const ROLES = {
  investigator: { title: 'Investigator', desc: 'Opens alerts, traces linked records, compares windows.', icon: Search, can: 'Open cases, save drift reports' },
  reviewer: { title: 'Reviewer', desc: 'Records verdicts and proposes threshold changes.', icon: ClipboardCheck, can: 'Verdicts, proposals, simulate delayed labels' },
  risk_lead: { title: 'Risk lead', desc: 'The only role that can approve or reject a model change.', icon: Shield, can: 'Everything, including approval' },
};

export function Providers({ children }) {
  const [identity, setIdentityState] = useState(getIdentity());
  const [theme, setTheme] = useState(() => localStorage.getItem('fintrace.theme') || 'dark');
  const [modal, setModal] = useState(false);
  const [toast, setToast] = useState(null);

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('fintrace.theme', theme); }, [theme]);
  const setIdentity = useCallback((v) => { saveIdentity(v); setIdentityState(v); }, []);
  const notify = useCallback((msg, kind = 'ok') => { setToast({ msg, kind, id: Date.now() }); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4200); return () => clearTimeout(t); }, [toast]);

  const can = useCallback((...roles) => !!identity && roles.includes(identity.role), [identity]);
  return (
    <Ctx.Provider value={{ identity, setIdentity, theme, toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), askLogin: () => setModal(true), can, notify }}>
      {children}
      {modal && <RoleModal onClose={() => setModal(false)} />}
      {toast && <div className={`toast ${toast.kind}`} role="status" key={toast.id}>{toast.msg}</div>}
    </Ctx.Provider>
  );
}

function RoleModal({ onClose }) {
  const { identity, setIdentity } = useApp();
  const [name, setName] = useState(identity?.name || '');
  const [role, setRole] = useState(identity?.role || 'reviewer');
  const ok = name.trim().length >= 2;
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card modal card-glow" role="dialog" aria-modal="true" aria-label="Choose your role">
        <p className="eyebrow">Demo sign-in</p>
        <h2 style={{ fontSize: 22, margin: '4px 0 6px' }}>Who is acting?</h2>
        <p className="muted small" style={{ marginBottom: 14 }}>
          Every verdict and approval is stored with this name. This is a demo identity to show human oversight, not real authentication.
        </p>
        <label className="lbl" htmlFor="nm">Your name</label>
        <input id="nm" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Asha Rao" autoFocus maxLength={60} />
        <div className="stack" style={{ marginTop: 14 }}>
          {Object.entries(ROLES).map(([k, r]) => (
            <button key={k} className={`role-card ${role === k ? 'on' : ''}`} onClick={() => setRole(k)} aria-pressed={role === k}>
              <span className="tile"><r.icon size={18} /></span>
              <span><b>{r.title}</b><br /><span className="muted small">{r.desc}</span><br /><span className="faint small">{r.can}</span></span>
            </button>
          ))}
        </div>
        <div className="row between" style={{ marginTop: 18 }}>
          {identity ? <button className="btn ghost" onClick={() => { setIdentity(null); onClose(); }}>Sign out</button> : <span />}
          <div className="row">
            <button className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={!ok} onClick={() => { setIdentity({ name: name.trim(), role }); onClose(); }}>Continue</button>
          </div>
        </div>
      </div>
    </div>
  );
}
