// Boost pad: an inflatable floating mat. Rounded-rectangle PVC tube ring with
// alternating cyan / white panels, taut dark deck inside with printed
// light-chase arrows (emissive, scrolled by padTex.offset.y from the caller).
// Local frame matches the old pad: forward = -z, width across x, origin at the
// water surface.
import * as THREE from 'three';
import { merge, paint, pvcBumpTexture } from './propKit.js';

let shared = null;
function arrowTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 256);
  g.lineCap = 'round'; g.lineJoin = 'round';
  // soft glow pass then hard print pass
  for (const [lw, col, blur] of [[26, 'rgba(0,200,255,0.35)', 14], [15, '#7ff6ff', 0], [6, '#e9ffff', 0]]) {
    g.strokeStyle = col; g.lineWidth = lw; g.shadowColor = '#00d5ff'; g.shadowBlur = blur;
    for (const y of [64, 192]) {
      g.beginPath(); g.moveTo(16, y + 36); g.lineTo(64, y - 18); g.lineTo(112, y + 36); g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function build(r) {
  const W = r * 2, Lh = r * 2.4;
  const tubeR = 0.42, cr = 1.8;
  const a = W / 2 - tubeR, b = Lh / 2 - tubeR;
  // rounded rectangle path (closed)
  const pts = [];
  const cs = [[a - cr, b - cr, 0], [-(a - cr), b - cr, Math.PI / 2], [-(a - cr), -(b - cr), Math.PI], [a - cr, -(b - cr), Math.PI * 1.5]];
  const arc = (c, k) => { const t = c[2] + (k / 8) * Math.PI / 2; return new THREE.Vector3(c[0] + Math.cos(t) * cr, 0, c[1] + Math.sin(t) * cr); };
  for (let ci = 0; ci < 4; ci++) {
    for (let k = 0; k <= 8; k++) pts.push(arc(cs[ci], k));
    const from = arc(cs[ci], 8), to = arc(cs[(ci + 1) % 4], 0);
    for (let k = 1; k <= 5; k++) pts.push(from.clone().lerp(to, k / 6));
  }
  // drop duplicate neighbours so the closed spline stays clean
  const clean = pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-4);
  const curve = new THREE.CatmullRomCurve3(clean, true, 'centripetal');
  const SEG = 192, RAD = 12;
  const ring = new THREE.TubeGeometry(curve, SEG, tubeR, RAD, true);
  const col = new Float32Array(ring.attributes.position.count * 3);
  const c1 = new THREE.Color('#14b8dc'), c2 = new THREE.Color('#f1f4f4');
  for (let i = 0; i <= SEG; i++) {
    const c = (Math.floor(i / (SEG / 16)) % 2) ? c1 : c2;
    for (let j = 0; j <= RAD; j++) { const k = (i * (RAD + 1) + j) * 3; col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b; }
  }
  ring.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // tube uv.x runs 0..1 around the whole ring: stretch it so the weld lines sit between panels
  const ruv = ring.attributes.uv;
  for (let i = 0; i < ruv.count; i++) ruv.setX(i, ruv.getX(i) * 16);
  ring.translate(0, 0.12, 0);

  // grab handles + corner D-rings
  const extra = [];
  for (const [x, z] of [[a, 0], [-a, 0], [0, b], [0, -b]]) {
    const h = new THREE.TorusGeometry(0.22, 0.03, 6, 12, Math.PI);
    h.rotateX(-Math.PI / 2);
    if (x === 0) h.rotateY(Math.PI / 2);
    h.translate(x, 0.12 + tubeR - 0.02, z);
    extra.push(paint(h, '#14161a'));
  }

  // taut deck
  const deck = new THREE.PlaneGeometry(W - 2 * tubeR - 0.1, Lh - 2 * tubeR - 0.1);
  deck.rotateX(-Math.PI / 2);
  deck.translate(0, 0.2, 0);
  const duv = deck.attributes.uv;
  for (let i = 0; i < duv.count; i++) duv.setXY(i, duv.getX(i), duv.getY(i) * 3);
  // glowing edge strips along the long sides
  const strips = [];
  for (const s of [-1, 1]) strips.push(new THREE.PlaneGeometry(0.16, Lh - 2 * tubeR - 0.5).rotateX(-Math.PI / 2).translate(s * (W / 2 - tubeR - 0.45), 0.205, 0));
  return { ring, deck, strips: merge(strips), extra: merge(extra), W, Lh };
}

export function createPadResources() {
  if (shared) return shared;
  const tex = arrowTexture();
  const bump = pvcBumpTexture({ grain: 1 });
  bump.repeat.set(4, 4);
  shared = {
    tex,
    geoms: new Map(),
    ringMat: new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.5, bumpMap: bump, bumpScale: 1.5, sheen: 0.7, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffffff'), emissive: '#0a6a80', emissiveIntensity: 0.35 }),
    deckMat: new THREE.MeshStandardMaterial({ color: '#0b1b26', roughness: 0.55, bumpMap: bump, bumpScale: 1.0, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 2.4 }),
    stripMat: new THREE.MeshBasicMaterial({ color: '#7ff6ff', toneMapped: false }),
    extraMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }),
  };
  return shared;
}

export function createBoostPad(r) {
  const R = createPadResources();
  let G = R.geoms.get(r);
  if (!G) { G = build(r); R.geoms.set(r, G); }
  const g = new THREE.Group();
  const ring = new THREE.Mesh(G.ring, R.ringMat);
  ring.castShadow = true; ring.receiveShadow = true;
  const deck = new THREE.Mesh(G.deck, R.deckMat);
  deck.receiveShadow = true;
  const strips = new THREE.Mesh(G.strips, R.stripMat);
  const extra = new THREE.Mesh(G.extra, R.extraMat);
  g.add(ring, deck, strips, extra);
  return g;
}
