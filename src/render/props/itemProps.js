// Visuals for item pickups and weapons: a rugged waterproof case on a foam
// float ring (item box), a lathe-turned torpedo, a moored contact mine.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { merge, paint, lathe, lathePaint, cyl, phParams, pvcBumpTexture } from './propKit.js';

// ------------------------------------------------------------ item case
function badgeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#141414'; g.fillRect(0, 0, 256, 256);
  const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  g.fillStyle = '#ffd21a'; rr(10, 10, 236, 236, 34); g.fill();
  // hazard hatch ring
  g.save(); rr(10, 10, 236, 236, 34); g.clip();
  g.strokeStyle = '#141414'; g.lineWidth = 12;
  for (let i = -256; i < 512; i += 34) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke(); }
  g.restore();
  g.fillStyle = '#ffd21a'; rr(34, 34, 188, 188, 20); g.fill();
  g.fillStyle = '#141414'; g.font = 'bold 190px system-ui, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('?', 128, 138);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

let caseAssets = null;
export function itemCaseAssets() {
  if (caseAssets) return caseAssets;
  const W = 2.1, H = 1.5, D = 1.7;
  const body = [];
  const shell = new RoundedBoxGeometry(W, H, D, 2, 0.2);
  body.push(paint(shell, '#6a2bd6'));
  // lid parting line + raised rib bands
  body.push(paint(new RoundedBoxGeometry(W + 0.03, 0.045, D + 0.03, 1, 0.02).translate(0, 0.18, 0), '#1a1030'));
  for (const x of [-0.55, 0.55]) body.push(paint(new RoundedBoxGeometry(0.1, H + 0.04, D + 0.04, 1, 0.03).translate(x, 0, 0), '#5a22b8'));
  // corner bumpers
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    body.push(paint(new RoundedBoxGeometry(0.42, 0.42, 0.42, 1, 0.12).translate(sx * (W / 2 - 0.12), sy * (H / 2 - 0.12), sz * (D / 2 - 0.12)), '#17181b'));
  }
  // carry handle
  const hnd = new THREE.TorusGeometry(0.42, 0.055, 8, 16, Math.PI);
  hnd.scale(1, 0.55, 1); hnd.rotateY(Math.PI / 2); hnd.translate(0, H / 2 - 0.04, 0);
  body.push(paint(hnd, '#17181b'));
  for (const z of [-0.42, 0.42]) body.push(paint(new RoundedBoxGeometry(0.2, 0.12, 0.16, 1, 0.03).translate(0, H / 2 - 0.02, z), '#17181b'));
  // butterfly latches front and back
  for (const sz of [-1, 1]) for (const x of [-0.55, 0.55]) {
    body.push(paint(new RoundedBoxGeometry(0.3, 0.34, 0.1, 1, 0.03).translate(x, 0.16, sz * (D / 2 + 0.03)), '#9aa0a6'));
    body.push(paint(new THREE.BoxGeometry(0.2, 0.06, 0.14).translate(x, 0.34, sz * (D / 2 + 0.06)), '#555a60'));
  }
  // retro-reflective tape around the narrow ends and across the lid
  const tape = '#e8edf0';
  for (const sx of [-1, 1]) body.push(paint(new THREE.BoxGeometry(0.014, 0.1, D - 0.5).translate(sx * (W / 2 + 0.004), -0.35, 0), tape));
  for (const sz of [-1, 1]) body.push(paint(new THREE.BoxGeometry(W - 1.2, 0.1, 0.014).translate(0, -0.45, sz * (D / 2 + 0.004)), tape));
  // foam float collar (orange / white panels)
  const ring = new THREE.TorusGeometry(1.42, 0.27, 8, 28);
  ring.rotateX(Math.PI / 2); ring.translate(0, -H / 2 - 0.05, 0);
  const rc = new Float32Array(ring.attributes.position.count * 3);
  const co = new THREE.Color('#ff6a1a'), cw = new THREE.Color('#f2f2ee');
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 28; j++) {
    const c = Math.floor(j / 3.5) % 2 ? co : cw;
    const k = (i * 29 + j) * 3; rc[k] = c.r; rc[k + 1] = c.g; rc[k + 2] = c.b;
  }
  ring.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  body.push(ring);
  // tie the ring to the case with four straps
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    body.push(paint(cyl([sx * (W / 2 - 0.05), -H / 2 + 0.2, sz * (D / 2 - 0.05)], [sx * 1.3, -H / 2 - 0.05, sz * 1.05], 0.03, 4), '#17181b'));
  }
  const plastic = merge(body);

  // "?" badges on the four sides and the lid
  const dec = [];
  const mk = (w, h, pos, rotY, rotX) => {
    const g = new THREE.PlaneGeometry(w, h);
    if (rotX) g.rotateX(rotX);
    if (rotY) g.rotateY(rotY);
    g.translate(...pos);
    return g;
  };
  dec.push(mk(1.15, 1.15, [0, 0.0, D / 2 + 0.012], 0));
  dec.push(mk(1.15, 1.15, [0, 0.0, -D / 2 - 0.012], Math.PI));
  dec.push(mk(1.15, 1.15, [W / 2 + 0.012, 0.0, 0], Math.PI / 2));
  dec.push(mk(1.15, 1.15, [-W / 2 - 0.012, 0.0, 0], -Math.PI / 2));
  dec.push(mk(1.3, 1.3, [0, H / 2 + 0.012, 0], 0, -Math.PI / 2));
  const decal = merge(dec.map((g) => paint(g, '#ffffff')));
  const geo = mergeGeometries([plastic, decal], true);

  const bump = pvcBumpTexture({ grain: 2.2 });
  bump.repeat.set(3, 3);
  const tex = badgeTexture();
  const mats = [
    new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.4, bumpMap: bump, bumpScale: 1.2, emissive: '#2a0a66', emissiveIntensity: 0.5 }),
    new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  ];
  caseAssets = { geo, mats };
  return caseAssets;
}

// ------------------------------------------------------------ torpedo (nose = local -z)
let torpAssets = null;
export function torpedoAssets() {
  if (torpAssets) return torpAssets;
  const P = [
    [0.001, -1.2], [0.1, -1.2], [0.15, -1.12], [0.2, -0.95], [0.255, -0.65], [0.27, -0.35],
    [0.27, 0.30], [0.272, 0.30], [0.272, 0.46], [0.27, 0.46], [0.27, 0.70],
    [0.255, 0.86], [0.225, 0.98], [0.17, 1.08], [0.1, 1.15], [0.001, 1.2],
  ];
  const body = lathe(P, 20);
  lathePaint(body, (c, j) => {
    const t = P[j][1];
    if (t > 0.30 && t < 0.47) c.set('#f2c200');
    else if (t >= 0.94) c.set('#c8321e');
    else if (t < -0.9) c.set('#2d3136');
    else c.set('#58656e');
  });
  body.rotateX(-Math.PI / 2); // nose -> -z
  const parts = [body];
  // tail fins + shroud ring + contra-rotating props
  for (let k = 0; k < 4; k++) {
    const f = new THREE.BoxGeometry(0.03, 0.3, 0.5);
    f.translate(0, 0.27 + 0.1, 0.85);
    f.rotateZ((k * Math.PI) / 2);
    parts.push(paint(f, '#2d3136'));
  }
  const ring = new THREE.TorusGeometry(0.19, 0.022, 6, 14);
  ring.translate(0, 0, 1.18);
  parts.push(paint(ring, '#2d3136'));
  for (let k = 0; k < 4; k++) {
    const b = new THREE.BoxGeometry(0.03, 0.17, 0.07);
    b.translate(0, 0.09, 1.23);
    b.rotateZ((k * Math.PI) / 2 + 0.3);
    parts.push(paint(b, '#b08d3c'));
  }
  const geo = merge(parts);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.38, emissive: '#ff2a08', emissiveIntensity: 0.12 });
  torpAssets = { geo, mat };
  return torpAssets;
}

// ------------------------------------------------------------ moored mine
let mineAssets = null;
export function mineAssetsGet() {
  if (mineAssets) return mineAssets;
  const R = 0.9;
  const shell = new THREE.SphereGeometry(R, 28, 18);
  const hw = [];
  // Hertz horns on a fibonacci sphere (not the underside)
  const dirs = [];
  const N = 22;
  for (let i = 0; i < N; i++) {
    const y = 1 - (i + 0.5) * (2 / N);
    const rr = Math.sqrt(1 - y * y), a = i * 2.39996;
    const d = new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr);
    if (d.y < -0.55) continue;
    dirs.push(d);
  }
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), m = new THREE.Matrix4(), s1 = new THREE.Vector3(1, 1, 1);
  for (const d of dirs) {
    const horn = new THREE.CylinderGeometry(0.07, 0.1, 0.2, 7);
    const cap = new THREE.SphereGeometry(0.08, 7, 5); cap.translate(0, 0.1, 0);
    const base = new THREE.CylinderGeometry(0.13, 0.15, 0.06, 8); base.translate(0, -0.1, 0);
    const h = mergeGeometries([horn.toNonIndexed(), cap.toNonIndexed(), base.toNonIndexed()]);
    q.setFromUnitVectors(up, d);
    m.compose(d.clone().multiplyScalar(R + 0.07), q, s1);
    h.applyMatrix4(m);
    hw.push(paint(h, '#9a9588'));
  }
  const belt = new THREE.TorusGeometry(R * 1.004, 0.035, 6, 36); belt.rotateX(Math.PI / 2);
  hw.push(paint(belt, '#6b5a46'));
  const eye = new THREE.TorusGeometry(0.12, 0.03, 6, 12); eye.translate(0, -R - 0.06, 0);
  hw.push(paint(eye, '#5a4a3a'));
  // chain stub hanging underneath
  for (let i = 0; i < 4; i++) {
    const l = new THREE.TorusGeometry(0.07, 0.018, 5, 8, Math.PI * 2);
    l.scale(1, 1.5, 1); if (i % 2) l.rotateY(Math.PI / 2); l.translate(0, -R - 0.22 - i * 0.16, 0);
    hw.push(paint(l, '#5a4a3a'));
  }
  // light stalk + cage on top
  hw.push(paint(cyl([0, R - 0.05, 0], [0, R + 0.22, 0], 0.05, 6), '#3b3b3b'));
  const hardware = merge(hw);
  const geo = mergeGeometries([paint(shell.toNonIndexed(), '#ffffff'), hardware], true);
  const mats = [
    new THREE.MeshStandardMaterial({ ...phParams('rusty_metal_02', { color: '#7a6a5a', roughness: 1, metal: 1, normalScale: 1.2 }) }),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.5 }),
  ];
  const lightGeo = new THREE.SphereGeometry(0.2, 10, 8);
  const lightMat = new THREE.MeshBasicMaterial({ color: '#ff2020', toneMapped: false });
  mineAssets = { geo, mats, lightGeo, lightMat };
  return mineAssets;
}
