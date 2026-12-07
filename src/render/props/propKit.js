// Shared helpers for the race props: Poly Haven PBR maps, procedural fabric /
// rope textures, and small geometry builders (all build-time, never per frame).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const loader = new THREE.TextureLoader();
const texCache = new Map();
let ANISO = 8;
export function setPropAnisotropy(n) { ANISO = n; }

function tex(path, srgb) {
  if (texCache.has(path)) return texCache.get(path);
  const t = loader.load(path);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texCache.set(path, t);
  return t;
}

// Poly Haven (CC0) PBR set -> MeshStandardMaterial parameters. `arm` packs
// AO (R), roughness (G), metalness (B). UVs are tiled in geometry (boxUV), so
// the textures are shared at repeat 1.
export function phParams(id, o = {}) {
  const p = {
    map: tex(`./ph/tex/${id}/diff.jpg`, true),
    normalMap: tex(`./ph/tex/${id}/nor.jpg`, false),
    roughnessMap: tex(`./ph/tex/${id}/arm.jpg`, false),
    aoMap: tex(`./ph/tex/${id}/arm.jpg`, false),
    roughness: o.roughness ?? 1,
    metalness: o.metal ?? 0,
    aoMapIntensity: o.ao ?? 1,
    color: o.color ?? '#ffffff',
  };
  if (o.metal) p.metalnessMap = p.roughnessMap;
  if (o.normalScale) p.normalScale = new THREE.Vector2(o.normalScale, o.normalScale);
  return p;
}

// ---------------------------------------------------------------- geometry
export function paint(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

// merge into one non-indexed geometry with position/normal/uv/(color)
export function merge(list) {
  const out = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) n.deleteAttribute(k);
    if (!n.attributes.normal) n.computeVertexNormals();
    if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
    return n;
  });
  if (out.some((g) => g.attributes.color)) for (const g of out) if (!g.attributes.color) paint(g, '#ffffff');
  return mergeGeometries(out, false);
}

// world-space box projection UVs: `tile` metres per texture repeat
export function boxUV(geo, tile, ox = 0, oy = 0) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x; v = z; } else if (ax >= az) { u = z; v = y; } else { u = x; v = y; }
    uv[i * 2] = u / tile + ox; uv[i * 2 + 1] = v / tile + oy;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3(), _q = new THREE.Quaternion();
const _mm = new THREE.Matrix4(), _pp = new THREE.Vector3(), _ss = new THREE.Vector3(1, 1, 1);
// cylinder from point a to point b
export function cyl(a, b, r, seg = 6, r2 = r) {
  _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _d.length();
  const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, false);
  _q.setFromUnitVectors(_up, _d.normalize());
  _mm.compose(_pp.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _q, _ss);
  g.applyMatrix4(_mm);
  return g;
}

// box with its local x along a->b (z up-vector stays world y); w = width(z), d = depth(y)
export function beam(a, b, d, w) {
  _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _d.length();
  const g = new THREE.BoxGeometry(len, d, w);
  _q.setFromUnitVectors(new THREE.Vector3(1, 0, 0), _d.normalize());
  _mm.compose(_pp.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _q, _ss);
  g.applyMatrix4(_mm);
  return g;
}

// LatheGeometry with v = arc length / total (so textures don't stretch) and
// an array of cumulative fractions per profile point
export function lathe(points, segs) {
  const pts = points.map((p) => new THREE.Vector2(p[0], p[1]));
  const g = new THREE.LatheGeometry(pts, segs);
  const cum = [0];
  for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + pts[j].distanceTo(pts[j - 1]));
  const total = cum[cum.length - 1] || 1;
  const uv = g.attributes.uv;
  for (let i = 0; i <= segs; i++) for (let j = 0; j < pts.length; j++) uv.setY(i * pts.length + j, cum[j] / total);
  g.userData.cum = cum.map((c) => c / total);
  g.userData.total = total;
  g.userData.nPts = pts.length;
  g.userData.segs = segs;
  return g;
}
// per-profile-point colour for a lathe
export function lathePaint(g, fn) {
  const n = g.userData.nPts, segs = g.userData.segs;
  const col = new Float32Array(g.attributes.position.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i <= segs; i++) for (let j = 0; j < n; j++) {
    fn(c, j, i / segs);
    const k = (i * n + j) * 3;
    col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

// rope as a tube through points; u (along) is scaled so the lay repeats every `lay` m
export function rope(points, r, lay = 0.1, radial = 5, segs = 24) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, segs, r, radial, false);
  const len = curve.getLength();
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len / lay);
  return g;
}

// ---------------------------------------------------------------- textures
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// bump for coated PVC fabric: fine orange-peel grain; optional weld seams at
// u fractions (vertical) and v fractions (horizontal)
export function pvcBumpTexture({ seamsU = [], seamsV = [], size = 512, grain = 1 } = {}) {
  const c = canvas(size, size), g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, size, size);
  const r = rng(7);
  const img = g.getImageData(0, 0, size, size), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 128 + (r() - 0.5) * 34 * grain;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  // woven scrim hint
  g.globalAlpha = 0.07; g.fillStyle = '#fff';
  for (let x = 0; x < size; x += 4) g.fillRect(x, 0, 1, size);
  g.fillStyle = '#000';
  for (let y = 0; y < size; y += 4) g.fillRect(0, y, size, 1);
  g.globalAlpha = 1;
  const seam = (x, y, w, h) => {
    g.fillStyle = '#2a2a2a'; g.fillRect(x, y, w, h);           // weld valley
    g.fillStyle = '#c8c8c8';                                    // raised flanks
    if (w < h) { g.fillRect(x - 3, y, 3, h); g.fillRect(x + w, y, 3, h); } else { g.fillRect(x, y - 3, w, 3); g.fillRect(x, y + h, w, 3); }
  };
  for (const u of seamsU) seam(Math.round(u * size) - 1, 0, 3, size);
  for (const v of seamsV) seam(0, Math.round(v * size) - 1, size, 3);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO;
  return t;
}

let ropeCache = null;
export function ropeTexture() {
  if (ropeCache) return ropeCache;
  const c = canvas(64, 64), g = c.getContext('2d');
  g.fillStyle = '#d8cdb0'; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = '#6e6244'; g.lineWidth = 7;
  for (let i = -2; i < 6; i++) {
    g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16 + 64, 64); g.stroke();
  }
  g.strokeStyle = '#f2ead4'; g.lineWidth = 3;
  for (let i = -2; i < 6; i++) {
    g.beginPath(); g.moveTo(i * 16 + 8, 0); g.lineTo(i * 16 + 72, 64); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  ropeCache = t;
  return t;
}

export function ropeMaterial(color = '#ffffff') {
  const t = ropeTexture();
  return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 1.5, roughness: 0.95, color });
}

let hazardCache = null;
export function hazardTexture() {
  if (hazardCache) return hazardCache;
  const c = canvas(128, 128), g = c.getContext('2d');
  g.fillStyle = '#f2b600'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#16140f';
  for (let i = -4; i < 8; i++) {
    g.beginPath();
    g.moveTo(i * 32, 0); g.lineTo(i * 32 + 16, 0); g.lineTo(i * 32 + 80, 128); g.lineTo(i * 32 + 64, 128);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  hazardCache = t;
  return t;
}

// semi-transparent scuffs / tyre-black streaks for worn decks (u along the
// travel direction)
export function wearTexture() {
  const c = canvas(256, 1024), g = c.getContext('2d');
  g.clearRect(0, 0, 256, 1024);
  const r = rng(99);
  for (let i = 0; i < 260; i++) {
    const x = 20 + r() * 216, y = r() * 1024, len = 20 + r() * 160;
    g.strokeStyle = `rgba(${r() < 0.6 ? '15,12,8' : '255,244,214'},${0.05 + r() * 0.18})`;
    g.lineWidth = 0.6 + r() * 3.2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 10, y + len); g.stroke();
  }
  // wet-boat sheen band down the middle where hulls land
  const grd = g.createLinearGradient(0, 0, 256, 0);
  grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(10,8,4,0.16)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 1024);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  return t;
}

// shared steel materials
let steelMat = null, galvMat = null;
export function steel() {
  return steelMat || (steelMat = new THREE.MeshStandardMaterial({ ...phParams('metal_plate', { metal: 1, roughness: 1, color: '#9aa0a6' }), vertexColors: true }));
}
export function aluminium() {
  return galvMat || (galvMat = new THREE.MeshStandardMaterial({ color: '#cfd3d6', metalness: 0.92, roughness: 0.34, vertexColors: true }));
}

// rotomoulded HDPE float: capsule along +x, ribbed
export function floatGeometry(r, len, ribs = 3) {
  const half = len / 2 - r;
  const pts = [];
  pts.push([0.001, -half - r]);
  for (let k = 1; k <= 6; k++) { const a = (k / 6) * Math.PI / 2; pts.push([Math.sin(a) * r, -half - Math.cos(a) * r]); }
  // ribs along the barrel
  const n = 12 + ribs * 2;
  for (let k = 1; k < n; k++) {
    const y = -half + (k / n) * 2 * half;
    const rib = Math.pow(Math.abs(Math.sin((k / n) * Math.PI * (ribs + 1))), 10);
    pts.push([r * (1 - 0.045 * rib), y]);
  }
  for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI / 2; pts.push([Math.max(0.001, Math.cos(a) * r), half + Math.sin(a) * r]); }
  const g = lathe(pts, 18);
  g.rotateZ(-Math.PI / 2); // axis y -> x
  return g;
}

// ================================================================ realism kit
// Poly Haven map by id/name (diff|nor|arm), shared + cached
export function phTexture(id, name, srgb = false) { return tex(`./ph/tex/${id}/${name}.jpg`, srgb); }

export function seededRng(seed) { return rng(seed); }

// small helper: draw into a canvas and wrap it as a texture
export function canvasTexture(w, h, draw, { srgb = true, repeat = true, aniso = ANISO } = {}) {
  const c = canvas(w, h);
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

// Brushed aluminium (extruded tube / plate): streak grain runs along the tube
// (u = around the tube, v = along it for cylinders), pitted scratches, clear
// anodised sheen. Albedo is multiplied by vertex colour, so paint parts light.
let brushedMat = null;
export function brushedAluminium() {
  if (brushedMat) return brushedMat;
  const r = rng(31);
  const map = canvasTexture(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h), d = img.data;
    const col = new Float32Array(w);
    for (let x = 0; x < w; x++) col[x] = (r() - 0.5) * 40 + Math.sin(x * 0.4) * 6;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = 214 + col[x] + (r() - 0.5) * 12;
      const k = (y * w + x) * 4;
      d[k] = v; d[k + 1] = v + 1; d[k + 2] = v + 3; d[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // scratches + dull oxidation blotches
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = `rgba(${r() < 0.5 ? '40,42,46' : '255,255,255'},${0.08 + r() * 0.2})`;
      g.lineWidth = 0.5 + r() * 1.2;
      const x = r() * w, y = r() * h, len = 6 + r() * 70;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 8, y + len); g.stroke();
    }
    for (let i = 0; i < 18; i++) {
      const gr = g.createRadialGradient(r() * w, r() * h, 0, r() * w, r() * h, 30);
      g.fillStyle = 'rgba(90,92,96,0.06)';
      g.beginPath(); g.arc(r() * w, r() * h, 8 + r() * 24, 0, 7); g.fill();
    }
  });
  const rough = canvasTexture(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h), d = img.data;
    const col = new Float32Array(w);
    for (let x = 0; x < w; x++) col[x] = (r() - 0.5) * 60;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = 124 + col[x] + (r() - 0.5) * 24;
      const k = (y * w + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  brushedMat = new THREE.MeshStandardMaterial({
    map, roughnessMap: rough, bumpMap: rough, bumpScale: 0.6, metalness: 0.62, roughness: 1, vertexColors: true,
  });
  return brushedMat;
}

// waterline grime on a float/hull geometry (positions already in final
// space): wet dark below the waterline, algae/scum stain band just above,
// vertical drip streaks fading up, sun-bleached top. Writes a colour attribute
// (multiplies the base material colour, so pass the base hue).
export function grimeColors(geo, base = '#ffffff', waterY = 0, seed = 5) {
  const pos = geo.attributes.position;
  const n = pos.count, col = new Float32Array(n * 3);
  const b = new THREE.Color(base), c = new THREE.Color();
  const dark = new THREE.Color('#3b4a2c'), scum = new THREE.Color('#6a6a3c'), bleach = new THREE.Color('#ffffff');
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7 + seed * 17.3) * 43758.5453; return s - Math.floor(s); };
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const yy = y - waterY + (Math.sin(x * 2.3 + z * 1.7) * 0.015 + Math.sin(x * 7.1 - z * 4.3) * 0.008); // wobbly waterline
    const streak = 0.5 + 0.5 * Math.sin(x * 11.3 + z * 9.1 + hash(Math.floor(x * 3), Math.floor(z * 3)) * 6);
    c.copy(b);
    const wet = THREE.MathUtils.smoothstep(-yy, -0.04, 0.12);               // 1 well under water
    const stain = Math.exp(-Math.pow((yy - 0.03) / (0.07 + 0.08 * streak), 2)); // band hugging the line
    const drips = THREE.MathUtils.smoothstep(0.55 - yy * 1.4, 0.0, 1.0) * streak * 0.18 * (yy > 0 ? 1 : 0);
    c.lerp(dark, THREE.MathUtils.clamp(wet * 0.72 + 0.0, 0, 0.78));
    c.lerp(scum, THREE.MathUtils.clamp(stain * 0.62 + drips, 0, 0.7));
    const top = THREE.MathUtils.smoothstep(yy, 0.35, 1.0) * 0.12;            // UV chalking on the crown
    c.lerp(bleach, top);
    const mott = 0.94 + hash(Math.floor(x * 9), Math.floor(z * 9)) * 0.1;      // slight mottling
    col[i * 3] = c.r * mott; col[i * 3 + 1] = c.g * mott; col[i * 3 + 2] = c.b * mott;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// rotomoulded HDPE / PVC grain bump with a few moulding scuffs; own repeat
export function plasticGrainTexture(repeatU = 4, repeatV = 4, grain = 1) {
  const r = rng(11);
  const t = canvasTexture(512, 512, (g, w, h) => {
    const img = g.createImageData(w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const v = 128 + (r() - 0.5) * 46 * grain; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    g.putImageData(img, 0, 0);
    g.filter = 'blur(1.2px)'; g.globalAlpha = 0.55; g.drawImage(g.canvas, 0, 0); g.filter = 'none'; g.globalAlpha = 1;
    for (let i = 0; i < 60; i++) {
      g.strokeStyle = `rgba(${r() < 0.5 ? '40,40,40' : '230,230,230'},${0.15 + r() * 0.3})`;
      g.lineWidth = 0.6 + r() * 1.4;
      const x = r() * w, y = r() * h;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 60, y + (r() - 0.5) * 60); g.stroke();
    }
  }, { srgb: false });
  t.repeat.set(repeatU, repeatV);
  return t;
}
