// Inflatable race marks (PVC-coated polyester): upright cylinder marks and
// tetrahedron turn marks. One InstancedMesh per type for the PVC body (tinted
// per instance) plus a companion InstancedMesh that shares the same instance
// matrices for the untinted bits (grab strap, reflective band, mooring line).
// Local origin = still waterline.
import * as THREE from 'three';
import { merge, paint, lathe, lathePaint, rope, cyl, pvcBumpTexture, ropeTexture, canvasTexture, seededRng } from './propKit.js';

export const MARK_COLORS = { orange: '#ff5a1f', yellow: '#ffd400', red: '#d81e1e', white: '#f2f2ee' };

const CYL = { R: 0.5, BOT: -0.42, TOP: 1.3 };

function cylinderBody() {
  const { R, BOT, TOP } = CYL;
  const w = 0.012; // weld ridge half height
  // [radius, y, kind]: kind 1 = print band, 0 = plain. Dense rows around the
  // waterline (y -0.12..0.4) so the algae / scum stain reads as a crisp line.
  const P = [[0.001, BOT, 0], [0.30, BOT, 0], [0.43, BOT + 0.04, 0], [R - 0.02, BOT + 0.15, 0], [R, BOT + 0.28, 0]];
  for (const y of [-0.10, -0.06, -0.03, -0.012]) P.push([R, y, 0]);
  P.push([R + w, 0.0, 0]); // weld ridge at the waterline
  for (const y of [0.012, 0.03, 0.055, 0.085, 0.12, 0.16, 0.21, 0.27, 0.34]) P.push([R, y, 0]);
  P.push([R, 0.34, 1], [R + 0.004, 0.50, 1], [R, 0.66, 1], [R, 0.66, 0]);
  P.push([R, 0.80, 0], [R, 0.95, 0], [R, TOP - 0.2, 0], [R + w * 2, TOP - 0.15, 0], [R, TOP - 0.1, 0],
    [R - 0.05, TOP - 0.03, 0], [R - 0.2, TOP, 0], [0.22, TOP - 0.03, 0], [0.1, TOP - 0.07, 0], [0.001, TOP - 0.085, 0]);
  const g = lathe(P.map((p) => [p[0], p[1]]), 48);
  // gentle inflation wobble (sag between the seams) + deterministic periodic noise
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 0.02) continue;
    const a = Math.atan2(z, x);
    const k = 1 + 0.016 * Math.sin(a * 3 + y * 4.1) + 0.012 * Math.sin(a * 5 - y * 7.3) - 0.03 * Math.pow(Math.max(0, (y - 0.7) / 0.6), 2);
    pos.setXYZ(i, x * k, y, z * k);
  }
  const hash = (a, b) => { const q = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return q - Math.floor(q); };
  const GREEN = new THREE.Color('#3f4a2a'), SCUM = new THREE.Color('#7b6f45');
  lathePaint(g, (c, j, t) => {
    const p = P[j], y = p[1];
    if (p[2]) { c.setScalar(0.05); return; }
    const k = Math.floor(t * 48);
    const streak = 0.45 + 0.55 * hash(k, 3) * (0.6 + 0.4 * hash(k, Math.floor(y * 4)));          // vertical drip streaks
    const edge = y + 0.014 * Math.sin(t * Math.PI * 2 * 3 + 1.3) + 0.01 * (hash(k, 9) - 0.5);       // wobbly waterline
    const under = 1 - THREE.MathUtils.smoothstep(edge, -0.02, 0.025);                             // below the line: algae film
    const scum = Math.exp(-Math.pow((edge - 0.045) / (0.045 + 0.03 * streak), 2));                  // stain band just above
    const drip = (1 - THREE.MathUtils.smoothstep(edge, 0.08, 0.40 + 0.2 * streak)) * (edge > 0 ? 1 : 0) * streak * 0.4;
    const dirty = 0.9 + 0.1 * hash(k, Math.floor(y * 9));
    c.setScalar(0.84 + 0.16 * (1 - THREE.MathUtils.smoothstep(y, 0.9, 1.3))).multiplyScalar(dirty);
    c.lerp(SCUM, Math.min(0.85, scum * 0.62 + drip * 0.5));
    c.lerp(GREEN, under * 0.72);
    c.multiplyScalar(1 - 0.18 * under);
  });
  g.computeVertexNormals();
  return g;
}

function cylinderExtras() {
  const { R, BOT, TOP } = CYL;
  const parts = [];
  // webbing grab handle on the crown
  const h = new THREE.TorusGeometry(0.2, 0.026, 6, 14, Math.PI);
  h.scale(1, 1.0, 1.7); h.translate(0, TOP - 0.06, 0);
  parts.push(paint(h, '#17181a'));
  for (const s of [-1, 1]) parts.push(paint(new THREE.BoxGeometry(0.1, 0.012, 0.09).translate(s * 0.2, TOP - 0.075, 0), '#222'));
  // reflective tape ring + printed "diamond" tape strips
  parts.push(paint(new THREE.CylinderGeometry(R + 0.012, R + 0.012, 0.07, 28, 1, true).translate(0, 0.80, 0), '#d9dde0'));
  // mooring line: bottom eye -> down into the water (slight curve, tan polyprop)
  const eye = new THREE.TorusGeometry(0.06, 0.016, 5, 10);
  eye.rotateX(Math.PI / 2); eye.translate(0, BOT - 0.03, 0);
  parts.push(paint(eye, '#8d9399'));
  const line = rope([[0, BOT, 0], [0.05, BOT - 1.2, 0.02], [0.35, BOT - 3.0, 0.2], [0.9, BOT - 5.2, 0.5]], 0.028, 0.09, 5, 14);
  parts.push(paint(line, '#cbbf9c'));
  return merge(parts);
}

// inflatable tetrahedron: each face is a taut-but-pillowy grid
function tetraBody() {
  const a = 1.9, Rb = a / Math.sqrt(3), H = a * Math.sqrt(2 / 3), Y0 = -0.38;
  const V = [
    new THREE.Vector3(Rb * Math.cos(Math.PI / 2), Y0, Rb * Math.sin(Math.PI / 2)),
    new THREE.Vector3(Rb * Math.cos(Math.PI * 7 / 6), Y0, Rb * Math.sin(Math.PI * 7 / 6)),
    new THREE.Vector3(Rb * Math.cos(Math.PI * 11 / 6), Y0, Rb * Math.sin(Math.PI * 11 / 6)),
    new THREE.Vector3(0, Y0 + H, 0),
  ];
  const faces = [[0, 1, 2], [0, 3, 1], [1, 3, 2], [2, 3, 0]];
  const cen = new THREE.Vector3(0, Y0 + H / 4, 0);
  const N = 9, list = [];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3();
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const f of faces) {
    A.copy(V[f[0]]); B.copy(V[f[1]]); C.copy(V[f[2]]);
    n.copy(B).sub(A).cross(t.copy(C).sub(A)).normalize();
    const mid = A.clone().add(B).add(C).divideScalar(3);
    if (n.dot(mid.clone().sub(cen)) < 0) { n.negate(); const tmp = B.clone(); B.copy(C); C.copy(tmp); }
    const pos = [], uv = [], idx = [];
    const row = [];
    let k = 0;
    const phase = rnd() * 6;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N - i; j++) {
      const b1 = i / N, b2 = j / N, b0 = 1 - b1 - b2;
      const p = new THREE.Vector3().addScaledVector(A, b0).addScaledVector(B, b1).addScaledVector(C, b2);
      const puff = Math.pow(27 * b0 * b1 * b2, 0.6) * 0.17;
      const wr = 1 + 0.12 * Math.sin(b1 * 11 + phase) * Math.sin(b2 * 9 - phase); // soft wrinkles
      p.addScaledVector(n, puff * wr);
      pos.push(p.x, p.y, p.z);
      uv.push(b1 * a / 0.9, b2 * a / 0.9);
      row.push([i, j, k++]);
    }
    const at = {};
    for (const r of row) at[r[0] + ',' + r[1]] = r[2];
    for (let i = 0; i < N; i++) for (let j = 0; j < N - i; j++) {
      idx.push(at[i + ',' + j], at[(i + 1) + ',' + j], at[i + ',' + (j + 1)]);
      if (j < N - i - 1) idx.push(at[(i + 1) + ',' + j], at[(i + 1) + ',' + (j + 1)], at[i + ',' + (j + 1)]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // make sure faces point outward
    const nn = g.attributes.normal;
    const pp = g.attributes.position;
    let d = 0;
    for (let i = 0; i < pp.count; i += 7) d += nn.getX(i) * (pp.getX(i) - cen.x) + nn.getY(i) * (pp.getY(i) - cen.y) + nn.getZ(i) * (pp.getZ(i) - cen.z);
    if (d < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const q = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = q; } g.computeVertexNormals(); }
    // waterline grime + welded-edge shading
    const col = new Float32Array(pp.count * 3);
    const cc = new THREE.Color(), GREEN = new THREE.Color('#3f4a2a'), SCUM = new THREE.Color('#7b6f45');
    const nb = [];
    for (const r of row) nb[r[2]] = (r[0] === 0 || r[1] === 0 || r[0] + r[1] === N) ? 1 : 0;
    for (let i = 0; i < pp.count; i++) {
      const y = pp.getY(i) + 0.012 * Math.sin(pp.getX(i) * 13 + pp.getZ(i) * 9);
      const under = 1 - THREE.MathUtils.smoothstep(y, -0.1, 0.06);
      const scum = Math.exp(-Math.pow((y - 0.08) / 0.09, 2));
      const drip = (1 - THREE.MathUtils.smoothstep(y, 0.12, 0.7)) * 0.2 * (0.5 + 0.5 * Math.sin(pp.getX(i) * 17 + pp.getZ(i) * 11));
      cc.setScalar(0.92 - (nb[i] ? 0.09 : 0));
      cc.lerp(SCUM, Math.min(0.8, scum * 0.55 + drip));
      cc.lerp(GREEN, under * 0.7);
      col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    list.push(g);
  }
  const body = merge(list);
  body.userData.apex = Y0 + H;
  body.userData.Y0 = Y0;
  return body;
}

function tetraExtras(apex, Y0) {
  const parts = [];
  // pennant pole + flag on the apex, webbing grab loop
  parts.push(paint(cyl([0, apex - 0.05, 0], [0, apex + 1.1, 0], 0.014, 5), '#2b2d30'));
  const flag = new THREE.BufferGeometry();
  flag.setAttribute('position', new THREE.Float32BufferAttribute([0, apex + 1.08, 0, 0.62, apex + 0.93, 0.05, 0, apex + 0.72, 0, 0, apex + 1.08, 0, 0, apex + 0.72, 0, 0.62, apex + 0.93, 0.05], 3));
  flag.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 0.5, 0, 0, 0, 1, 0, 0, 1, 0.5], 2));
  flag.computeVertexNormals();
  parts.push(paint(flag, '#ff3a14'));
  const loop = new THREE.TorusGeometry(0.16, 0.024, 6, 12, Math.PI);
  loop.rotateY(Math.PI / 2); loop.translate(0.32, Y0 + 0.42, 0.1);
  parts.push(paint(loop, '#17181a'));
  const eye = new THREE.TorusGeometry(0.07, 0.018, 5, 10);
  eye.rotateX(Math.PI / 2); eye.translate(0, Y0 - 0.02, 0);
  parts.push(paint(eye, '#8d9399'));
  parts.push(paint(rope([[0, Y0, 0], [0.05, Y0 - 1.2, 0.0], [0.4, Y0 - 3.0, 0.25], [0.9, Y0 - 5.0, 0.55]], 0.03, 0.09, 5, 14), '#cbbf9c'));
  return merge(parts);
}

// scuffs, rub marks, UV chalking and gloss variation for PVC / HDPE race marks
function scuffTextures() {
  const r = seededRng(55);
  const W = 1024;
  const map = canvasTexture(W, W, (g) => {
    g.fillStyle = '#f9f9f6'; g.fillRect(0, 0, W, W);
    for (let i = 0; i < 160; i++) { // mottled UV fade
      const cx = r() * W, cy = r() * W, rad = 30 + r() * 140;
      const gg = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      gg.addColorStop(0, `rgba(${r() < 0.5 ? '255,255,255' : '170,170,170'},${0.06 + r() * 0.08})`); gg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gg; g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    for (let i = 0; i < 420; i++) { // rub marks from hulls / bumpers
      g.strokeStyle = `rgba(${r() < 0.7 ? '50,50,50' : '255,255,255'},${0.06 + r() * 0.22})`;
      g.lineWidth = 0.8 + r() * 5; g.lineCap = 'round';
      const x = r() * W, y = r() * W, a = r() * 6.28, l = 10 + r() * 90;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l * 0.6); g.stroke();
    }
    for (let i = 0; i < 30; i++) { // tar / grease dots
      g.fillStyle = `rgba(20,18,12,${0.2 + r() * 0.3})`;
      g.beginPath(); g.ellipse(r() * W, r() * W, 1 + r() * 4, 1 + r() * 3, r() * 3, 0, 7); g.fill();
    }
  });
  map.anisotropy = 8;
  const rough = canvasTexture(W, W, (g) => {
    g.fillStyle = '#6a6a6a'; g.fillRect(0, 0, W, W);   // glossy factory finish
    for (let i = 0; i < 240; i++) { g.fillStyle = `rgba(${r() < 0.75 ? '210,210,210' : '30,30,30'},${0.15 + r() * 0.3})`; const x = r() * W, y = r() * W; g.fillRect(x, y, 6 + r() * 60, 1 + r() * 8); }
    for (let i = 0; i < 40; i++) { const cx = r() * W, cy = r() * W, rad = 40 + r() * 120; const gg = g.createRadialGradient(cx, cy, 0, cx, cy, rad); gg.addColorStop(0, 'rgba(200,200,200,0.35)'); gg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gg; g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2); }
  }, { srgb: false });
  rough.anisotropy = 8;
  return { map, rough };
}

let built = null;
function build() {
  if (built) return built;
  const bump = pvcBumpTexture({ seamsU: [0, 0.5], seamsV: [0.06, 0.94], grain: 1 });
  bump.repeat.set(1, 1);
  const bumpFlat = pvcBumpTexture({ grain: 1.1 });
  const scuff = scuffTextures();
  const mk = (b, rep) => {
    const m = new THREE.MeshPhysicalMaterial({
      color: '#ffffff', roughness: 1, metalness: 0, map: scuff.map, roughnessMap: scuff.rough, bumpMap: b, bumpScale: 1.6,
      clearcoat: 0.35, clearcoatRoughness: 0.28,
      sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffffff'),
      vertexColors: true,
    });
    if (rep) b.repeat.set(rep[0], rep[1]);
    return m;
  };
  const rt = ropeTexture();
  const extraMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, bumpMap: rt, bumpScale: 1.6, roughness: 0.85, color: '#ffffff' });
  const tb = tetraBody();
  built = {
    cyl: { geo: cylinderBody(), extra: cylinderExtras(), mat: mk(bump, [1, 1]), emat: extraMat() },
    tet: { geo: tb, extra: tetraExtras(tb.userData.apex, tb.userData.Y0), mat: mk(bumpFlat, [1, 1]), emat: extraMat() },
  };
  return built;
}

// spots: [{ type: 'cyl'|'tet', color: '#rrggbb' }]; returns { group, set(i, matrix), flush() }
export function createBuoyField(spots) {
  const B = build();
  const group = new THREE.Group();
  const slots = new Array(spots.length);
  const counts = { cyl: 0, tet: 0 };
  spots.forEach((s, i) => { slots[i] = { type: s.type, idx: counts[s.type]++ }; });
  const meshes = {};
  for (const type of ['cyl', 'tet']) {
    const n = counts[type];
    if (!n) continue;
    const body = new THREE.InstancedMesh(B[type].geo, B[type].mat, n);
    const extra = new THREE.InstancedMesh(B[type].extra, B[type].emat, n);
    extra.instanceMatrix = body.instanceMatrix; // same transforms, no double upload
    body.castShadow = true; extra.castShadow = false;
    body.receiveShadow = true;
    meshes[type] = { body, extra };
    group.add(body, extra);
  }
  const c = new THREE.Color();
  spots.forEach((s, i) => meshes[s.type].body.setColorAt(slots[i].idx, c.set(s.color)));
  return {
    group,
    set(i, m) {
      const sl = slots[i];
      meshes[sl.type].body.setMatrixAt(sl.idx, m);
    },
    flush() { for (const k in meshes) meshes[k].body.instanceMatrix.needsUpdate = true; },
  };
}
