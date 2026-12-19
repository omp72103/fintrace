import * as THREE from 'three';

export function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.85)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

export function textSprite(text, { color = '#e9effd', bg = 'rgba(6,10,22,.78)', scale = 3.2 } = {}) {
  const font = '800 40px Sora, Manrope, system-ui, sans-serif';
  const m = document.createElement('canvas').getContext('2d'); m.font = font;
  const w = Math.ceil(m.measureText(text).width) + 72;
  const c = document.createElement('canvas'); c.width = w; c.height = 96;
  const g = c.getContext('2d'); g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = bg; g.beginPath(); g.roundRect(4, 12, w - 8, 72, 24); g.fill();
  g.strokeStyle = 'rgba(34,211,238,.55)'; g.lineWidth = 2; g.stroke();
  g.fillStyle = color; g.fillText(text, w / 2, 50);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, depthTest: false, fog: false }));
  s.renderOrder = 10; const h = scale * 0.2; s.scale.set(h * (w / 96), h, 1); return s;
}

export function fibSphere(n, r) {
  const out = []; const phi = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) { const y = 1 - (i / (n - 1)) * 2; const rr = Math.sqrt(1 - y * y); const th = phi * i; out.push(new THREE.Vector3(Math.cos(th) * rr * r, y * r, Math.sin(th) * rr * r)); }
  return out;
}

export function disposeScene(scene, renderer) {
  scene.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach((x) => { x.map?.dispose?.(); x.dispose?.(); }); });
  renderer.dispose(); renderer.domElement.remove();
}

export const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
