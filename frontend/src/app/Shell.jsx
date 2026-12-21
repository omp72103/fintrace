import React from 'react';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, ScanSearch, Network, Activity, ClipboardCheck, BookOpen, Sun, Moon, LogIn, ArrowLeft, TrendingUp, UploadCloud } from 'lucide-react';
import { useApp, ROLES } from './context.jsx';
import { STATIC } from './api.js';

const NAV = [
  { to: '/app', end: true, label: 'Overview', short: 'Home', icon: LayoutDashboard },
  { to: '/app/scan', label: 'Scan a file', short: 'Scan', icon: UploadCloud, sub: 'Upload a CSV' },
  { to: '/app/detection', label: 'Detect', short: 'Detect', icon: ScanSearch, sub: 'Ranked alerts' },
  { to: '/app/investigate', label: 'Connect', short: 'Trace', icon: Network, sub: 'Investigation' },
  { to: '/app/drift', label: 'Monitor', short: 'Watch', icon: Activity, sub: 'Drift and change' },
  { to: '/app/feedback', label: 'Feedback', short: 'Learn', icon: ClipboardCheck, sub: 'Verdicts and approval' },
];

export default function Shell() {
  const { identity, askLogin, theme, toggleTheme } = useApp();
  const loc = useLocation();
  return (
    <div className="shell">
      <div className="blobs" aria-hidden="true"><i className="b1" /><i className="b2" /><i className="b3" /></div>
      <aside className="sidebar">
        <Link to="/" className="brand" aria-label="FinTrace home">
          <span className="logo"><TrendingUp size={20} color="#fff" strokeWidth={2.6} /></span>
          <span><b>FinTrace</b><small>Financial crime intelligence</small></span>
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <span className="tile"><n.icon size={16} /></span>
              <span>{n.label}{n.sub && <small className="faint" style={{ display: 'block', fontSize: 10.5, fontWeight: 600 }}>{n.sub}</small>}</span>
            </NavLink>
          ))}
          <NavLink to="/app/method" className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="tile"><BookOpen size={16} /></span><span>Method and limits</span>
          </NavLink>
        </nav>
        <div className="side-foot">
          <div className="banner info small" style={{ padding: 12 }}>
            <div><b style={{ fontSize: 12 }}>Simulated data</b>No real customer information is used anywhere in this prototype.</div>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <Link to="/" className="btn ghost sm" aria-label="Back to site"><ArrowLeft size={14} /> Site</Link>
          <span className="faint small hide-sm" style={{ letterSpacing: '.14em', fontWeight: 800 }}>DETECT · CONNECT · MONITOR · FEEDBACK</span>
          <span className="spacer" />
          {identity ? (
            <button className="who" onClick={askLogin} aria-label="Change identity">
              <span className="avatar">{identity.name[0].toUpperCase()}</span>
              <span className="nm">{identity.name}</span><span className="badge neutral">{ROLES[identity.role].title}</span>
            </button>
          ) : (
            <button className="btn primary sm" onClick={askLogin}><LogIn size={14} /> Sign in (demo)</button>
          )}
          <button className="icon-btn" onClick={toggleTheme} aria-label="Toggle theme">{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
        </header>
        {STATIC && (
          <div className="banner info small" style={{ margin: '14px 28px 0' }}>
            <div><b>Read-only demo, with a live scanner.</b>This GitHub Pages build shows a snapshot of the simulated data, and <Link to="/app/scan" style={{ textDecoration: 'underline' }}>Scan a file</Link> works for real on your own CSV. Recording verdicts, proposing and approving thresholds, and custom drift windows need the backend: run FinTrace locally (see the README).</div>
          </div>
        )}
        <main key={loc.pathname} className="enter"><Outlet /></main>
      </div>

      <nav className="tabbar" aria-label="Primary">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <n.icon size={19} />{n.short}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
