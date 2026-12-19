import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

const KIND = { account: '#3b82f6', device: '#a78bfa', merchant: '#fbbf24', agent: '#94a3b8' };
const NAME = { account: 'Account', device: 'Device', merchant: 'Merchant', agent: 'Cash agent' };

function layout(nodes, edges) {
  const n = nodes.length, idx = new Map(nodes.map((d, i) => [d.id, i]));
  const P = nodes.map((_, i) => { const a = (i / n) * Math.PI * 2, y = ((i % 5) - 2) * 0.5; return new THREE.Vector3(Math.cos(a) * 2, y, Math.sin(a) * 2); });
  const E = edges.map((e) => [idx.get(e.source), idx.get(e.target)]).filter(([a, b]) => a != null && b != null);
  for (let it = 0; it < 260; it++) {
    const F = P.map(() => new THREE.Vector3());
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = P[i].clone().sub(P[j]); const l = Math.max(d.length(), 0.15); d.multiplyScalar(1.1 / (l * l * l));
      F[i].add(d); F[j].sub(d);
    }
    for (const [a, b] of E) { const d = P[b].clone().sub(P[a]); const l = d.length(); d.multiplyScalar((l - 2.0) * 0.05 / Math.max(l, 0.01)); F[a].add(d); F[b].sub(d); }
    for (let i = 0; i < n; i++) { F[i].addScaledVector(P[i], -0.02); P[i].addScaledVector(F[i], 0.5); }
  }
  return P;
}

function label(text, color = '#e9effd') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d'); g.font = '700 26px Manrope, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(6,10,22,.72)'; g.beginPath(); g.roundRect(4, 10, 248, 44, 14); g.fill();
  g.fillStyle = color; g.fillText(text, 128, 33);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  s.scale.set(1.9, 0.48, 1); s.renderOrder = 10; return s;
}

export default function EntityGraph3D({ graph }) {
  const box = useRef(null);
  const [tip, setTip] = useState(null);

  useEffect(() => {
    const el = box.current; if (!el || !graph?.nodes?.length) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const W = () => el.clientWidth, H = () => el.clientHeight;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(W(), H());
    el.appendChild(renderer.domElement); renderer.domElement.style.display = 'block';
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(48, W() / H(), 0.1, 100); cam.position.set(0, 1.2, 9.5);
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const pl = new THREE.PointLight(0x22d3ee, 90, 40); pl.position.set(5, 6, 6); scene.add(pl);
    const pl2 = new THREE.PointLight(0x6366f1, 70, 40); pl2.position.set(-6, -3, 4); scene.add(pl2);

    const root = new THREE.Group(); scene.add(root);
    const pos = layout(graph.nodes, graph.edges);
    const center = pos.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pos.length);
    pos.forEach((p) => p.sub(center));
    const rad = Math.max(...pos.map((p) => p.length()), 1); const sc = 3.6 / rad; pos.forEach((p) => p.multiplyScalar(sc));
    const byId = new Map(graph.nodes.map((n, i) => [n.id, i]));
    const meshes = [], halos = [];

    graph.nodes.forEach((n, i) => {
      const r = (n.selected ? 0.32 : 0.2) + Math.min(n.count, 8) * 0.018;
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), new THREE.MeshStandardMaterial({
        color: KIND[n.kind] || '#94a3b8', emissive: n.selected ? '#f43f5e' : KIND[n.kind] || '#94a3b8', emissiveIntensity: n.selected ? 0.75 : 0.22, roughness: 0.35, metalness: 0.25 }));
      m.position.copy(pos[i]); m.userData = n; root.add(m); meshes.push(m);
      if (n.hub) { const t = new THREE.Mesh(new THREE.TorusGeometry(r * 1.9, 0.025, 8, 40), new THREE.MeshBasicMaterial({ color: '#fbbf24' })); t.position.copy(pos[i]); t.rotation.x = Math.PI / 2.4; root.add(t); halos.push(t); }
      if (n.selected) {
        const h = new THREE.Mesh(new THREE.SphereGeometry(r * 1.9, 20, 14), new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.16 })); h.position.copy(pos[i]); root.add(h); halos.push(h);
        const s = label(n.id.length > 10 ? n.id.slice(0, 10) : n.id, '#fecdd3'); s.position.copy(pos[i]).add(new THREE.Vector3(0, r + 0.42, 0)); root.add(s);
      }
    });
    graph.edges.forEach((e) => {
      const a = byId.get(e.source), b = byId.get(e.target); if (a == null || b == null) return;
      const col = e.selected ? '#fb7185' : e.kind === 'pays' ? '#22d3ee' : '#7c83ff';
      const g = new THREE.BufferGeometry().setFromPoints([pos[a], pos[b]]);
      root.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: e.selected ? 1 : e.kind === 'pays' ? 0.6 : 0.3 })));
      if (e.kind === 'pays') {
        const dir = pos[b].clone().sub(pos[a]); const len = dir.length(); dir.normalize();
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 10), new THREE.MeshBasicMaterial({ color: col }));
        cone.position.copy(pos[a]).addScaledVector(dir, len * 0.7); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); root.add(cone);
      }
    });

    let drag = false, lx = 0, ly = 0, idle = 0, zoom = 9.5, run = true, raf = 0;
    const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
    const down = (e) => { drag = true; lx = e.clientX; ly = e.clientY; idle = 0; el.setPointerCapture?.(e.pointerId); };
    const up = () => { drag = false; };
    const move = (e) => {
      const r = el.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      if (drag) { root.rotation.y += (e.clientX - lx) * 0.008; root.rotation.x = Math.max(-1.2, Math.min(1.2, root.rotation.x + (e.clientY - ly) * 0.006)); lx = e.clientX; ly = e.clientY; idle = 0; setTip(null); return; }
      ray.setFromCamera(mouse, cam); const hit = ray.intersectObjects(meshes)[0];
      setTip(hit ? { x: e.clientX - r.left, y: e.clientY - r.top, n: hit.object.userData } : null);
    };
    const wheel = (e) => { e.preventDefault(); zoom = Math.max(5, Math.min(16, zoom + e.deltaY * 0.01)); };
    el.addEventListener('pointerdown', down); window.addEventListener('pointerup', up); el.addEventListener('pointermove', move); el.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(() => { renderer.setSize(W(), H()); cam.aspect = W() / H(); cam.updateProjectionMatrix(); }); ro.observe(el);
    const io = new IntersectionObserver(([en]) => { run = en.isIntersecting; if (run) loop(); }); io.observe(el);

    const clock = new THREE.Clock();
    function loop() {
      cancelAnimationFrame(raf); if (!run) return;
      const t = clock.getElapsedTime(); idle += 1;
      if (!drag && !reduce && idle > 30) root.rotation.y += 0.0042;
      halos.forEach((h, i) => { if (h.geometry.type === 'SphereGeometry') h.scale.setScalar(1 + Math.sin(t * 2.4) * 0.12); else h.rotation.z = t * (0.6 + i * 0.05); });
      cam.position.z += (zoom - cam.position.z) * 0.1; cam.lookAt(0, 0, 0);
      renderer.render(scene, cam); raf = requestAnimationFrame(loop);
    }
    loop();
    return () => {
      run = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      el.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up); el.removeEventListener('pointermove', move); el.removeEventListener('wheel', wheel);
      scene.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach((x) => { x.map?.dispose?.(); x.dispose(); }); });
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [graph]);

  return (
    <div className="graph-box" ref={box} role="img" aria-label={`Entity graph with ${graph?.nodes?.length || 0} linked records`}>
      <div className="graph-hint">drag to rotate · scroll to zoom</div>
      <div className="graph-legend">
        {Object.entries(KIND).map(([k, c]) => <span key={k}><i style={{ display: 'inline-block', width: 9, height: 9, borderRadius: '50%', background: c, marginRight: 5 }} />{NAME[k]}</span>)}
        <span><i style={{ display: 'inline-block', width: 9, height: 9, borderRadius: '50%', background: '#fb7185', marginRight: 5 }} />Selected case</span>
        <span style={{ color: '#fbbf24' }}>◯ Hub (not expanded)</span>
      </div>
      {tip && <div className="graph-tip" style={{ left: tip.x, top: tip.y }}><b>{tip.n.id}</b> · {NAME[tip.n.kind]} · {tip.n.count} link{tip.n.count === 1 ? '' : 's'}{tip.n.hub ? ' · hub' : ''}</div>}
    </div>
  );
}
