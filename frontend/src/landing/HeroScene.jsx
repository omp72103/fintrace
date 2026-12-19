import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { dotTexture, fibSphere, disposeScene, reduced } from './three-utils.js';

export default function HeroScene() {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const still = reduced();
    const mobile = el.clientWidth < 760;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8)); renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x060a16, 0.032);
    const cam = new THREE.PerspectiveCamera(52, el.clientWidth / el.clientHeight, 0.1, 140); cam.position.set(0, 1.5, 15);
    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const l1 = new THREE.PointLight(0x22d3ee, 140, 60); l1.position.set(8, 6, 8); scene.add(l1);
    const l2 = new THREE.PointLight(0x6366f1, 120, 60); l2.position.set(-9, -2, 4); scene.add(l2);

    // perspective floor grid that streams toward the viewer
    const grid = new THREE.GridHelper(160, 80, 0x22d3ee, 0x3b82f6); grid.position.y = -6; grid.material.transparent = true; grid.material.opacity = 0.32; scene.add(grid);
    const grid2 = new THREE.GridHelper(160, 80, 0x6366f1, 0x6366f1); grid2.position.y = 14; grid2.material.transparent = true; grid2.material.opacity = 0.1; scene.add(grid2);

    // transaction network
    const net = new THREE.Group(); net.position.set(mobile ? 0 : 5.2, mobile ? 3.4 : 0.6, 0); scene.add(net);
    const pts = fibSphere(mobile ? 46 : 78, 5.2).map((p) => p.multiplyScalar(0.75 + Math.random() * 0.4));
    const cols = new Float32Array(pts.length * 3), c = new THREE.Color();
    pts.forEach((_, i) => { c.set(i % 9 === 0 ? '#a78bfa' : i % 4 === 0 ? '#22d3ee' : '#3b82f6'); cols.set([c.r, c.g, c.b], i * 3); });
    const pg = new THREE.BufferGeometry().setFromPoints(pts); pg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    net.add(new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.42, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    const seg = [];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (pts[i].distanceTo(pts[j]) < 2.9) seg.push(pts[i], pts[j]);
    net.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), new THREE.LineBasicMaterial({ color: 0x4f8bff, transparent: true, opacity: 0.2 })));

    // a flagged path (red) and a pulse travelling along it
    const chain = [3, 17, 31, 44, 12, 27].map((k) => pts[k % pts.length]);
    const curve = new THREE.CatmullRomCurve3(chain);
    net.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.04, 8, false), new THREE.MeshBasicMaterial({ color: 0xfb7185 })));
    const flagged = chain.map((p) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 14), new THREE.MeshStandardMaterial({ color: 0xfb7185, emissive: 0xf43f5e, emissiveIntensity: 1 })); m.position.copy(p); net.add(m); return m; });
    const pulse = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff })); net.add(pulse);

    // drifting wireframe "transactions"
    const cubes = []; for (let i = 0; i < (mobile ? 8 : 16); i++) {
      const s = 0.4 + Math.random() * 0.9;
      const m = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(s, s, s)), new THREE.LineBasicMaterial({ color: i % 3 ? 0x22d3ee : 0x7c83ff, transparent: true, opacity: 0.55 }));
      m.position.set((Math.random() - 0.5) * 30, -4 + Math.random() * 12, -6 - Math.random() * 16); m.userData = { sp: 0.1 + Math.random() * 0.25, rot: Math.random() * 0.01 + 0.003 };
      scene.add(m); cubes.push(m);
    }

    const mouse = { x: 0, y: 0 }; const onMove = (e) => { mouse.x = (e.clientX / innerWidth - 0.5) * 2; mouse.y = (e.clientY / innerHeight - 0.5) * 2; };
    addEventListener('pointermove', onMove, { passive: true });
    const ro = new ResizeObserver(() => { renderer.setSize(el.clientWidth, el.clientHeight); cam.aspect = el.clientWidth / el.clientHeight; cam.updateProjectionMatrix(); }); ro.observe(el);
    let run = true, raf = 0; const io = new IntersectionObserver(([e]) => { run = e.isIntersecting; if (run) loop(); }); io.observe(el);
    const clock = new THREE.Clock();
    function loop() {
      cancelAnimationFrame(raf); if (!run) return;
      const t = clock.getElapsedTime(); const sy = Math.min(scrollY / innerHeight, 1.5);
      if (!still) {
        grid.position.z = (t * 2.2) % 2; grid2.position.z = -((t * 1.1) % 2);
        net.rotation.y = t * 0.12 + sy * 1.4; net.rotation.x = Math.sin(t * 0.2) * 0.12 + sy * 0.3;
        flagged.forEach((m, i) => { m.material.emissiveIntensity = 0.8 + Math.sin(t * 3 + i) * 0.5; m.scale.setScalar(1 + Math.sin(t * 3 + i) * 0.18); });
        pulse.position.copy(curve.getPoint((t * 0.18) % 1));
        cubes.forEach((m) => { m.position.y += m.userData.sp * 0.02; m.rotation.x += m.userData.rot; m.rotation.y += m.userData.rot * 1.4; if (m.position.y > 9) m.position.y = -5; });
      }
      cam.position.x += (mouse.x * 1.4 - cam.position.x) * 0.04; cam.position.y += (1.5 - mouse.y * 0.9 + sy * 1.5 - cam.position.y) * 0.04; cam.position.z = 15 + sy * 4; cam.lookAt(0, 0.4, 0);
      renderer.render(scene, cam); raf = requestAnimationFrame(loop);
    }
    loop();
    return () => { run = false; cancelAnimationFrame(raf); removeEventListener('pointermove', onMove); ro.disconnect(); io.disconnect(); disposeScene(scene, renderer); };
  }, []);
  return <div className="hero-canvas" ref={ref} aria-hidden="true" />;
}
