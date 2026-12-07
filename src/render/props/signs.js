// Weathered painted-steel sign board on two square-tube posts. Same footprint as
// the old placeholder (board 8 x 2 m centred 3 m up, posts reaching below the
// ground line so it can be planted on a shore or standing in shallows).
import * as THREE from 'three';
import { merge, paint, boxUV, cyl, phParams } from './propKit.js';

function paintTexture(text, color) {
  const W = 1024, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#17181a'; g.fillRect(0, 0, W, H);
  g.strokeStyle = color; g.lineWidth = 18; g.strokeRect(20, 20, W - 40, H - 40);
  g.fillStyle = color; g.font = 'bold 150px system-ui, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, W / 2, H / 2 + 8);
  // sun-faded top half
  const fade = g.createLinearGradient(0, 0, 0, H);
  fade.addColorStop(0, 'rgba(120,110,95,0.28)'); fade.addColorStop(1, 'rgba(120,110,95,0)');
  g.fillStyle = fade; g.fillRect(0, 0, W, H);
  // rust streaks running down from the bolts / edges
  let s = 12345;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 26; i++) {
    const x = r() * W, y0 = r() < 0.5 ? 0 : r() * H * 0.5, len = 40 + r() * 140;
    const grd = g.createLinearGradient(0, y0, 0, y0 + len);
    grd.addColorStop(0, 'rgba(120,64,28,0.45)'); grd.addColorStop(1, 'rgba(120,64,28,0)');
    g.fillStyle = grd; g.fillRect(x, y0, 2 + r() * 5, len);
  }
  // chipped paint: punch holes (revealing the bare, rusty steel plate behind)
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 520; i++) {
    const edge = r() < 0.55;
    const x = edge ? (r() < 0.5 ? r() * 70 : W - r() * 70) : r() * W;
    const y = edge ? r() * H : (r() < 0.5 ? r() * 60 : H - r() * 60);
    const rad = 1 + Math.pow(r(), 3) * 16;
    g.globalAlpha = 0.5 + r() * 0.5;
    g.beginPath();
    for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 2, rr = rad * (0.5 + r()); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.8); }
    g.closePath(); g.fill();
  }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeSign(text, color) {
  const grp = new THREE.Group();
  const rust = new THREE.MeshStandardMaterial(phParams('rusty_metal_02', { color: '#b9a99a', roughness: 1, metal: 1, normalScale: 1.2 }));
  const paintMat = new THREE.MeshStandardMaterial({ map: paintTexture(text, color), roughness: 0.55, metalness: 0.15, alphaTest: 0.35, side: THREE.FrontSide });
  const BW = 8, BH = 2, BY = 3, BT = 0.09;

  const plate = new THREE.Mesh(boxUV(new THREE.BoxGeometry(BW, BH, BT), 1.6), rust);
  plate.position.y = BY; plate.castShadow = plate.receiveShadow = true;
  grp.add(plate);
  for (const side of [1, -1]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(BW - 0.04, BH - 0.04), paintMat);
    p.position.set(0, BY, side * (BT / 2 + 0.004));
    if (side < 0) p.rotation.y = Math.PI;
    p.receiveShadow = true;
    grp.add(p);
  }
  // angle-iron rim, posts, brackets, bolt heads: one merged steel mesh
  const parts = [];
  const rim = '#6e5a49';
  parts.push(paint(new THREE.BoxGeometry(BW + 0.12, 0.09, 0.2).translate(0, BY + BH / 2 + 0.02, 0), rim));
  parts.push(paint(new THREE.BoxGeometry(BW + 0.12, 0.09, 0.2).translate(0, BY - BH / 2 - 0.02, 0), rim));
  for (const sx of [-1, 1]) {
    parts.push(paint(new THREE.BoxGeometry(0.09, BH + 0.1, 0.2).translate(sx * (BW / 2 + 0.02), BY, 0), rim));
    // post (square tube) + two clamps
    parts.push(paint(new THREE.BoxGeometry(0.2, 5.9, 0.2).translate(sx * 2.7, BY + BH / 2 - 3.95 + 1.0, -0.2), '#8a7867'));
    for (const y of [BY + 0.55, BY - 0.55]) parts.push(paint(new THREE.BoxGeometry(0.34, 0.12, 0.34).translate(sx * 2.7, y, -0.2), '#5b5047'));
  }
  for (let i = 0; i < 14; i++) {
    const x = -BW / 2 + 0.25 + (i / 13) * (BW - 0.5);
    for (const y of [BY + BH / 2 - 0.12, BY - BH / 2 + 0.12]) for (const sz of [1, -1]) {
      parts.push(paint(cyl([x, y, sz * (BT / 2 + 0.01)], [x, y, sz * (BT / 2 + 0.04)], 0.035, 6).rotateX(0), '#4a4038'));
    }
  }
  const hw = new THREE.Mesh(merge(parts.map((g) => boxUV(g, 1.2))), new THREE.MeshStandardMaterial({ ...phParams('rusty_metal_02', { color: '#ffffff', roughness: 1, metal: 1 }), vertexColors: true }));
  hw.castShadow = hw.receiveShadow = true;
  grp.add(hw);
  return grp;
}
