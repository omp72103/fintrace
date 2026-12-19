import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Moon, Sun, ShieldCheck, ScanSearch, Network, Activity, ClipboardCheck, Scale, Lock, FlaskConical, Eye, ChevronDown } from 'lucide-react';
import { useApp } from '../app/context.jsx';
import { fmt } from '../app/api.js';
import HeroScene from './HeroScene.jsx';
const StoryScene = lazy(() => import('./StoryScene.jsx'));

/* reveal-on-scroll: adds .in once the element enters the viewport */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('[data-reveal]');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.18, rootMargin: '0px 0px -6% 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  });
}

function useCount(target, on) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!on || target == null) return; let raf, t0;
    const step = (t) => { t0 ??= t; const p = Math.min(1, (t - t0) / 1300); setV(target * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [target, on]);
  return v;
}

function Stat({ label, value, to, render, note, on }) {
  const v = useCount(value, on);
  return (
    <div className="lstat">
      <div className="lstat-v grad-text">{value == null ? to : render(v)}</div>
      <div className="lstat-l">{label}</div>
      {note && <div className="faint small">{note}</div>}
    </div>
  );
}

const FEATURES = [
  { icon: ScanSearch, k: 'DETECT', t: 'Risk you can read', d: 'Time-aware models score every payment. An alert tells the reviewer why, in plain words, not just a number.', tone: '' },
  { icon: Network, k: 'CONNECT', t: 'Links with reasons', d: 'Shared devices, receivers and merchants within a week, laid out in time order. Popular hubs are shown but not chased.', tone: 'cyan' },
  { icon: Activity, k: 'MONITOR', t: 'Change, honestly read', d: 'Compare two windows. Data change and performance change are reported apart, on labels old enough to trust.', tone: 'warn' },
  { icon: ClipboardCheck, k: 'FEEDBACK', t: 'People stay in charge', d: 'Verdicts are append-only. A threshold change is assessed, proposed, then approved by a named risk lead.', tone: 'ok' },
];

const PRINCIPLES = [
  { icon: Scale, t: 'A reason to look, not a verdict', d: 'Drift and link signals open questions. They never declare fraud or model failure.' },
  { icon: Eye, t: 'Explainable by default', d: 'Every alert carries its top reasons. Every link carries why it exists.' },
  { icon: Lock, t: 'No silent model changes', d: 'No auto-retraining. The database itself refuses an approved version with no named approver.' },
  { icon: FlaskConical, t: 'Honest about the data', d: 'The demo data is synthetic in the PaySim format. Results are labelled that way everywhere.' },
];

export default function Landing() {
  const { theme, toggleTheme } = useApp();
  const [ov, setOv] = useState(null); const [on, setOn] = useState(false);
  const strip = useRef(null); const [navSolid, setNavSolid] = useState(false);
  useReveal();

  useEffect(() => {
    fetch('/api/overview').then((r) => (r.ok ? r.json() : Promise.reject())).then(setOv).catch(() => setOv(null));
    const onS = () => setNavSolid(scrollY > 40); onS(); addEventListener('scroll', onS, { passive: true });
    return () => removeEventListener('scroll', onS);
  }, []);
  useEffect(() => {
    if (!strip.current) return; const io = new IntersectionObserver(([e]) => e.isIntersecting && setOn(true), { threshold: 0.4 }); io.observe(strip.current); return () => io.disconnect();
  }, []);

  const t = ov?.test;
  return (
    <div className="landing">
      <header className={`lnav ${navSolid ? 'solid' : ''}`}>
        <Link to="/" className="brand"><span className="logo"><ShieldCheck size={18} /></span><b>FinTrace</b></Link>
        <nav className="lnav-links" aria-label="Sections"><a href="#story">How it works</a><a href="#features">Capabilities</a><a href="#principles">Principles</a><a href="#honest">Limits</a></nav>
        <div className="row" style={{ gap: 8 }}>
          <button className="icon-btn" onClick={toggleTheme} aria-label="Toggle theme">{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
          <Link className="btn primary sm" to="/app">Open app <ArrowRight size={14} /></Link>
        </div>
      </header>

      <section className="hero">
        <HeroScene />
        <div className="hero-fade" aria-hidden="true" />
        <div className="hero-copy">
          <span className="chip fade-up"><i /> WCE Hackathon 2027 · Adaptive financial crime intelligence</span>
          <h1 className="fade-up d1"><span className="nb">Find fraud.</span><span className="nb grad-text">Trace it. Keep watch.</span><span className="nb">Learn from people.</span></h1>
          <p className="fade-up d2">FinTrace flags risky payments, shows how accounts and devices connect, watches for change over time and records every human decision. It is built to help a reviewer, not replace one.</p>
          <div className="row fade-up d3">
            <Link className="btn primary lg" to="/app">Explore the live app <ArrowRight size={16} /></Link>
            <a className="btn lg ghost" href="#story">See how it works</a>
          </div>
          <div className="hero-note fade-up d3 faint small">Demo data is synthetic. No real customers. Scroll for the 3D tour.</div>
        </div>
        <a className="scroll-cue" href="#strip" aria-label="Scroll down"><ChevronDown size={18} /></a>
      </section>

      <section className="strip" id="strip" ref={strip}>
        <div className="strip-in" data-reveal>
          <Stat on={on} label="Transactions in the demo month" value={ov?.rows} to="140,634" render={(v) => fmt.n(Math.round(v))} note="synthetic, PaySim schema" />
          <Stat on={on} label="Fraud rate (labelled)" value={ov ? ov.fraud_rate * 100 : null} to="0.45%" render={(v) => `${v.toFixed(2)}%`} note="deliberately imbalanced" />
          <Stat on={on} label="Test PR-AUC, champion" value={t?.pr_auc} to="0.69" render={(v) => v.toFixed(2)} note={t ? `vs ${fmt.pct(t.base_rate, 1)} no-skill` : 'vs 0.8% no-skill'} />
          <Stat on={on} label="Recall at Medium, test" value={t ? t.at_medium.recall * 100 : null} to="74%" render={(v) => `${Math.round(v)}%`} note="out-of-sample, frozen threshold" />
        </div>
        {!ov && <p className="center faint small" style={{ marginTop: 10 }}>Showing the figures from the last pipeline run. Start the API to see them live.</p>}
      </section>

      <Suspense fallback={<div className="story-fallback" />}><StoryScene /></Suspense>

      <section className="sec" id="features">
        <div className="sec-head" data-reveal><span className="eyebrow">Four capabilities</span><h2>One loop from a flagged payment to a human decision</h2><p className="muted">Each capability does one job and hands a clear result to the next.</p></div>
        <div className="flip-grid">
          {FEATURES.map((f, i) => (
            <article key={f.k} className="flip" data-reveal style={{ '--i': i }}>
              <div className="flip-in card card-glow">
                <span className={`tile ${f.tone}`}><f.icon size={20} /></span>
                <div className="eyebrow" style={{ marginTop: 14 }}>{f.k}</div>
                <h3>{f.t}</h3><p className="muted">{f.d}</p>
              </div>
            </article>))}
        </div>
      </section>

      <section className="sec showcase">
        <div className="show-copy" data-reveal>
          <span className="eyebrow">Built for the reviewer</span>
          <h2>A workspace, not a score table</h2>
          <p className="muted">Open a case and see the facts, the top reasons, the linked records in time order and a 3D map of the entities around it. Record a verdict. The log keeps it, and never edits it.</p>
          <ul className="ticks"><li>Alert queue with risk bands and plain-language reasons</li><li>Time-ordered timeline across senders, receivers and devices</li><li>Role-gated verdicts, proposals and approvals</li></ul>
          <Link className="btn primary" to="/app/investigate">Open a case <ArrowRight size={15} /></Link>
        </div>
        <div className="show-3d" data-reveal aria-hidden="true">
          <div className="laptop"><div className="lid"><div className="screen">
            <div className="scr-bar"><i /><i /><i /><span>FinTrace · case view</span></div>
            <div className="scr-body"><div className="scr-side"><b /><b /><b /><b /></div>
              <div className="scr-main"><div className="scr-kpis"><i /><i /><i /></div><div className="scr-chart"><svg viewBox="0 0 200 60" preserveAspectRatio="none"><path d="M0 48 C20 44 30 20 50 30 S85 50 105 26 S150 8 200 18" /><path className="b" d="M0 54 C30 50 50 46 80 44 S140 40 200 36" /></svg></div><div className="scr-rows"><i /><i /><i /></div></div></div>
          </div></div><div className="base" /></div>
          <div className="cube-wrap"><div className="cube"><span>Detect</span><span>Connect</span><span>Monitor</span><span>Feedback</span><span>Review</span><span>Audit</span></div></div>
          <div className="phone"><div className="ph-n" /><div className="ph-b"><i /><i /><i /><u /></div></div>
        </div>
      </section>

      <section className="sec" id="principles">
        <div className="sec-head" data-reveal><span className="eyebrow">Design principles</span><h2>What it will and will not do</h2></div>
        <div className="grid g4 prin">
          {PRINCIPLES.map((p, i) => (<div key={p.t} className="card pad prin-card" data-reveal style={{ '--i': i }}><span className="tile cyan"><p.icon size={18} /></span><h3>{p.t}</h3><p className="muted small">{p.d}</p></div>))}
        </div>
      </section>

      <section className="sec" id="honest">
        <div className="honest card card-glow" data-reveal>
          <div><span className="eyebrow">Straight talk</span><h2>What this is, and is not</h2></div>
          <ul className="ticks warn">
            <li>The data is generated in the PaySim format because the public file could not be downloaded here. Drop in the real CSV and rerun one command.</li>
            <li>One simulated month cannot show real seasonality. Drift results are signals to check, not findings.</li>
            <li>Reviewed precision is biased towards the highest-scored alerts, and the app says so.</li>
            <li>The role sign-in is a demonstration of human oversight, not security.</li>
          </ul>
        </div>
      </section>

      <section className="cta" data-reveal>
        <h2>See the loop run on live data</h2><p className="muted">Open a flagged payment, trace what is around it, compare two windows, and approve a threshold change as a named person.</p>
        <Link className="btn primary lg" to="/app">Open FinTrace <ArrowRight size={16} /></Link>
      </section>
      <footer className="lfoot"><span className="faint small">FinTrace · built for the WCE Hackathon 2027 problem statement · synthetic demo data</span></footer>
    </div>
  );
}
