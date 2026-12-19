import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ScanSearch, Network, Activity, ClipboardCheck } from 'lucide-react';
import { dotTexture, fibSphere, textSprite, disposeScene, reduced } from './three-utils.js';

const CHAPTERS = [
  { k: 'DETECT', icon: ScanSearch, h: 'Flag it', p: 'Every transaction gets a risk score from a time-aware model. Only what crosses a frozen threshold becomes an alert, and each alert says why.', b: ['Logistic regression baseline, XGBoost challenger', 'Past-only features, no future leakage', 'Top SHAP reasons on every alert'] },
  { k: 'CONNECT', icon: Network, h: 'Trace it', p: 'Open a case and see the accounts, receivers and devices around it for a week either side, in time order. Every link states its reason.', b: ['Same sender, receiver, device or merchant', 'Popular hubs are shown, not expanded', 'A link is a lead, never proof'] },
  { k: 'MONITOR', icon: Activity, h: 'Watch for change', p: 'Compare two time windows. See whether the data moved, the alert rate moved, or performance on confirmed labels moved. They are different things.', b: ['PSI and KS on chosen features', 'Matured labels only, with 95% intervals', 'A reason to look, not a verdict'] },
  { k: 'FEEDBACK', icon: ClipboardCheck, h: 'Learn from people', p: 'Reviewer verdicts are kept, never edited. They check the detector by risk band. A proposed threshold is assessed, then a named person decides.', b: ['Append-only verdict log', 'Candidate thresholds assessed before adoption', 'No automatic retraining'] },
];
const Z = [0, -36, -72, -108];

export default function StoryScene() {
  const wrap = useRef(null), canvas = useRef(null);
  const [ch, setCh] = useState(0), [prog, setProg] = useState(0);
  const P = useRef(0);

  useEffect(() => {
    const el = canvas.current; if (!el) return; const still = reduced();
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7)); renderer.setSize(el.clientWidth, el.clientHeight); el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(); scene.fog = new THREE.Fog(0x060a16, 16, 52);
    const cam = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 0.1, 160);
    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(4, 10, 8); scene.add(dl);
    const mk = (c, i = 120, d = 36) => { const l = new THREE.PointLight(c, i, d); return l; };
    Z.forEach((z, i) => { const l = mk(i % 2 ? 0x6366f1 : 0x22d3ee); l.position.set(0, 5, z + 4); scene.add(l); });
    const dot = dotTexture();
    const mat = (c, e = 0.2, em) => new THREE.MeshStandardMaterial({ color: c, emissive: em ?? c, emissiveIntensity: e, roughness: 0.4, metalness: 0.3 });

    // ---------- Station 1: DETECT ----------
    const s1 = new THREE.Group(); s1.position.z = Z[0]; s1.scale.setScalar(0.85); scene.add(s1);
    const boxes = []; const COLS = 11, ROWS = 6;
    const flagged = new Map([[8, 'H'], [23, 'H'], [37, 'M'], [44, 'M'], [51, 'H'], [60, 'M']]);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c, f = flagged.get(i);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), mat(f === 'H' ? 0xfb7185 : f === 'M' ? 0xfbbf24 : 0x2a4a9a, f ? 0.7 : 0.12));
      m.position.set((c - (COLS - 1) / 2) * 0.95, 0, (r - (ROWS - 1) / 2) * 0.95 - 1); m.userData = { f, base: f === 'H' ? 2.4 : f === 'M' ? 1.6 : 1, i };
      s1.add(m); boxes.push(m);
    }
    const scan = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 6.4), new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.8, side: THREE.DoubleSide })); scan.rotation.x = -Math.PI / 2; scan.position.y = 0.9; s1.add(scan);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.1, 6.8), mat(0x0e1a3a, 0.1)); plate.position.set(0, -0.45, -1); s1.add(plate);
    const t1 = textSprite('RISK BANDS: LOW · MEDIUM · HIGH', { scale: 3.1 }); t1.position.set(0, 3.4, -1); s1.add(t1);

    // ---------- Station 2: CONNECT ----------
    const s2 = new THREE.Group(); s2.position.z = Z[1]; scene.add(s2);
    const ng = new THREE.Group(); s2.add(ng);
    const np = fibSphere(26, 3.6); const kinds = np.map((_, i) => (i === 5 ? 'hub' : i % 5 === 0 ? 'dev' : i % 3 === 0 ? 'ben' : 'acc'));
    const kc = { acc: 0x3b82f6, dev: 0xa78bfa, ben: 0x22d3ee, hub: 0xfbbf24 };
    np.forEach((p, i) => { const k = kinds[i]; const m = new THREE.Mesh(new THREE.SphereGeometry(k === 'hub' ? 0.5 : 0.25, 22, 16), mat(kc[k], k === 'hub' ? 0.6 : 0.3)); m.position.copy(p); ng.add(m); });
    const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.04, 8, 48), new THREE.MeshBasicMaterial({ color: 0xfbbf24 })); hubRing.position.copy(np[5]); ng.add(hubRing);
    const seg = []; for (let i = 0; i < np.length; i++) for (let j = i + 1; j < np.length; j++) if (np[i].distanceTo(np[j]) < 2.9) seg.push(np[i], np[j]);
    ng.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), new THREE.LineBasicMaterial({ color: 0x4f8bff, transparent: true, opacity: 0.35 })));
    const path = new THREE.CatmullRomCurve3([np[0], np[7], np[14], np[20], np[23]]);
    ng.add(new THREE.Mesh(new THREE.TubeGeometry(path, 60, 0.05, 8, false), new THREE.MeshBasicMaterial({ color: 0xfb7185 })));
    const pulse2 = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); ng.add(pulse2);
    const t2 = textSprite('HUB: SHOWN, NOT EXPANDED', { color: '#fde68a', scale: 2.73 }); t2.position.copy(np[5]).add(new THREE.Vector3(0, 1.4, 0)); ng.add(t2);

    // ---------- Station 3: MONITOR ----------
    const s3 = new THREE.Group(); s3.position.z = Z[2]; s3.scale.setScalar(0.8); scene.add(s3);
    const mkBars = (x, heights, color, hot) => {
      const g = new THREE.Group(); g.position.x = x;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 0.14, 48), mat(0x0e1a3a, 0.12)); disc.position.y = -0.1; g.add(disc);
      const bars = heights.map((h, i) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1, 0.34), mat(hot === i ? 0xfb7185 : color, hot === i ? 0.7 : 0.35)); m.position.set((i - (heights.length - 1) / 2) * 0.46, 0, 0); m.userData = { h, i }; g.add(m); return m; });
      s3.add(g); return bars;
    };
    const H1 = [0.4, 0.9, 1.5, 2.2, 2.7, 2.5, 1.9, 1.2, 0.7, 0.4, 0.2, 0.1], H2 = [0.15, 0.4, 0.8, 1.4, 2.0, 2.5, 2.7, 2.3, 1.7, 1.2, 0.9, 0.7];
    const barsA = mkBars(-4.4, H1, 0x7c83ff, -1), barsB = mkBars(4.4, H2, 0x22d3ee, 11);
    const arcC = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-4.4, 3.4, 0), new THREE.Vector3(0, 6.4, 0), new THREE.Vector3(4.4, 3.4, 0));
    s3.add(new THREE.Mesh(new THREE.TubeGeometry(arcC, 50, 0.04, 8, false), new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.7 })));
    const pulse3 = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); s3.add(pulse3);
    const tA = textSprite('REFERENCE WINDOW', { color: '#c7d2fe', scale: 2.48 }); tA.position.set(-4.4, 4.6, 0); s3.add(tA);
    const tB = textSprite('CURRENT WINDOW', { color: '#a5f3fc', scale: 2.48 }); tB.position.set(4.4, 4.6, 0); s3.add(tB);
    const tC = textSprite('CHANGE ≠ FRAUD', { color: '#fde68a', scale: 2.23 }); tC.position.set(0, 7.2, 0); s3.add(tC);

    // ---------- Station 4: FEEDBACK ----------
    const s4 = new THREE.Group(); s4.position.z = Z[3]; scene.add(s4);
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), mat(0xfbbf24, 0.65)); s4.add(gem);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.07, 12, 96), new THREE.MeshBasicMaterial({ color: 0x22d3ee })); ring.rotation.x = Math.PI / 2.6; s4.add(ring);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.04, 10, 96), new THREE.MeshBasicMaterial({ color: 0x6366f1, transparent: true, opacity: 0.6 })); ring2.rotation.x = Math.PI / 2.1; ring2.rotation.y = 0.4; s4.add(ring2);
    const toks = [0xfb7185, 0x34d399, 0xfbbf24].map((c, i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.36, 22, 16), mat(c, 0.8)); m.userData = { a: (i / 3) * Math.PI * 2 }; s4.add(m); return m; });
    const gate = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2.1, 2.1, 2.1)), new THREE.LineBasicMaterial({ color: 0xfbbf24 })); s4.add(gate);
    const t4 = textSprite('A NAMED PERSON APPROVES', { color: '#fde68a', scale: 3.1 }); t4.position.set(0, 3.6, 0); s4.add(t4);
    const t5 = textSprite('VERDICTS CHECK THE DETECTOR', { color: '#a5f3fc', scale: 3.35 }); t5.position.set(0, -3.4, 0); s4.add(t5);

    const labels = []; scene.traverse((o) => { if (o.isSprite) labels.push(o); });
    const wp = new THREE.Vector3();
    const ro = new ResizeObserver(() => { renderer.setSize(el.clientWidth, el.clientHeight); cam.aspect = el.clientWidth / el.clientHeight; cam.updateProjectionMatrix(); }); ro.observe(el);
    let run = true, raf = 0, smooth = 0; const io = new IntersectionObserver(([e]) => { run = e.isIntersecting; if (run) loop(); }); io.observe(el);
    const clock = new THREE.Clock(); const E = (x) => x * x * (3 - 2 * x);
    function loop() {
      cancelAnimationFrame(raf); if (!run) return;
      const t = clock.getElapsedTime(); const p = P.current; smooth += (p - smooth) * (still ? 1 : 0.07);
      const q = smooth * 3, i0 = Math.min(2, Math.floor(q)), f = Math.min(1, q - i0);
      const g = Math.min(1, Math.max(0, (f - 0.22) / 0.56)); const e = g * g * (3 - 2 * g);
      const zc = (Z[i0] + 14) + ((Z[i0 + 1] + 14) - (Z[i0] + 14)) * e;
      const mobile = el.clientWidth < 760;
      cam.position.set(Math.sin(t * 0.25) * 0.8, mobile ? 4.6 : 3.1, zc);
      cam.lookAt(mobile ? 0 : -3.1, mobile ? 1.8 : 0.4, zc - 14);
      labels.forEach((l) => { l.getWorldPosition(wp); l.material.opacity = Math.max(0, Math.min(1, 1 - (Math.abs(zc - wp.z) - 15) / 5)); });
      // DETECT
      const sx = ((t * 2.6) % 13) - 6.5; scan.position.x = sx;
      boxes.forEach((m) => { const d = Math.abs(m.position.x - sx); const hit = d < 0.9; const f = m.userData.f; const target = (f && sx > m.position.x - 0.2 ? m.userData.base : 1); m.scale.y += (target - m.scale.y) * 0.12; m.position.y = (m.scale.y - 1) * 0.35; m.material.emissiveIntensity = (f ? 0.5 : 0.1) + (hit ? 0.6 : 0) + (f ? Math.sin(t * 4 + m.userData.i) * 0.15 : 0); });
      // CONNECT
      ng.rotation.y = t * 0.18; pulse2.position.copy(path.getPoint((t * 0.22) % 1)); hubRing.rotation.z = t; hubRing.rotation.x = Math.PI / 2.4 + Math.sin(t) * 0.2;
      // MONITOR
      [barsA, barsB].forEach((bars) => bars.forEach((m) => { const h = m.userData.h * (0.92 + Math.sin(t * 1.4 + m.userData.i) * 0.08); m.scale.y = Math.max(0.05, h); m.position.y = h / 2; }));
      pulse3.position.copy(arcC.getPoint((t * 0.3) % 1));
      // FEEDBACK
      gem.rotation.y = t * 0.8; gem.rotation.x = t * 0.4; gate.rotation.y = -t * 0.3; ring.rotation.z = t * 0.2; ring2.rotation.z = -t * 0.14;
      toks.forEach((m, i) => { const a = m.userData.a + t * 0.7; m.position.set(Math.cos(a) * 3.4, Math.sin(a) * Math.sin(Math.PI / 2.6) * 3.4 * 0.0 + Math.sin(a) * 3.4 * Math.cos(Math.PI / 2.6), Math.sin(a) * 3.4 * Math.sin(Math.PI / 2.6)); });
      renderer.render(scene, cam); raf = requestAnimationFrame(loop);
    }
    loop();
    return () => { run = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); dot.dispose(); disposeScene(scene, renderer); };
  }, []);

  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const w = wrap.current; if (!w) return; const r = w.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, -r.top / (r.height - innerHeight))); P.current = p; setProg(p);
        setCh(Math.min(3, Math.round(p * 3)));
      });
    };
    on(); addEventListener('scroll', on, { passive: true }); addEventListener('resize', on);
    return () => { removeEventListener('scroll', on); removeEventListener('resize', on); cancelAnimationFrame(raf); };
  }, []);

  const jump = (i) => { const w = wrap.current; if (!w) return; const top = w.offsetTop + ((i + 0.5) / 4) * (w.offsetHeight - innerHeight); scrollTo({ top, behavior: 'smooth' }); };

  return (
    <section className="story" id="story" ref={wrap} aria-label="How FinTrace works">
      <div className="story-pin">
        <div className="story-canvas" ref={canvas} aria-hidden="true" />
        <div className="story-vignette" aria-hidden="true" />
        <div className="story-top"><span className="eyebrow">The loop</span><span className="faint small">Scroll to fly through it</span></div>
        <div className="story-copy">
          {CHAPTERS.map((c, i) => (
            <article key={c.k} className={`chapter ${i === ch ? 'on' : i < ch ? 'past' : ''}`} aria-hidden={i !== ch}>
              <span className="tile" style={{ marginBottom: 14 }}><c.icon size={20} /></span>
              <div className="eyebrow">0{i + 1} · {c.k}</div>
              <h2>{c.h}</h2><p>{c.p}</p>
              <ul>{c.b.map((x) => <li key={x}>{x}</li>)}</ul>
            </article>))}
        </div>
        <nav className="story-dots" aria-label="Chapters">
          {CHAPTERS.map((c, i) => <button key={c.k} className={i === ch ? 'on' : ''} onClick={() => jump(i)} aria-label={c.k}><i /><span>{c.k}</span></button>)}
        </nav>
        <div className="story-bar" aria-hidden="true"><i style={{ width: `${prog * 100}%` }} /></div>
      </div>
    </section>
  );
}
