import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, makeNoise2D, fbm, smoothstep, clamp, lerp } from '../core/noise.js';
import { getBoulderTemplates } from './scenery.js';

// "Coral Lagoon" dressing: everything that is not the resort island.
//   * reef life seen through the clear shallows (instanced coral, sand/algae patches are in scenery.js)
//   * rocks breaking the surface, marker posts, mooring buoys, anchored yachts + sailboats
//   * beach detail + rocky headlands on the other islands
//   * a hazy mountain / volcano backdrop at the horizon, plus far-off sails
// Solid things register circles in world.rocks (kind 'reef' | 'pillar') and are kept
// >= halfWidth + 6 m from the racing channel and away from the shortcut.

const tl = new THREE.TextureLoader();
const texCache = {};
function tex(id, kind, srgb) {
  const k = id + kind;
  if (texCache[k]) return texCache[k];
  const t = tl.load(`./ph/tex/${id}/${kind}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return (texCache[k] = t);
}

// ---------------------------------------------------------------- geometry kit
const paint = (geo, r, g, b) => {
  const n = geo.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
};
const hex = (s) => { const c = new THREE.Color(s); return [c.r, c.g, c.b]; };
const prep = (geo) => {
  if (geo.index) geo = geo.toNonIndexed();
  geo.deleteAttribute('uv');
  if (!geo.attributes.normal) geo.computeVertexNormals();
  return geo;
};
const merge = (list) => mergeGeometries(list.map(prep), false);
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _S = new THREE.Vector3(), _P = new THREE.Vector3(), _E = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);

function boxPart(w, h, d, x, y, z, col) {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  return paint(g, ...hex(col));
}
// cylinder between two points
function rod(a, b, r0, r1, col, seg = 6) {
  const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  _Q.setFromUnitVectors(_up, dir.normalize());
  _M.compose(_P.copy(a).add(b).multiplyScalar(0.5), _Q, _S.set(1, 1, 1));
  g.applyMatrix4(_M);
  return paint(g, ...(Array.isArray(col) ? col : hex(col)));
}

// ---- corals
const nz = makeNoise2D(777);
function brainCoral() {
  const g = prep(new THREE.IcosahedronGeometry(0.5, 3));
  const p = g.attributes.position, c = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    // labyrinth grooves: ridged noise on three planes
    const n = nz(v.x * 7, v.y * 7) + nz(v.y * 7 + 9, v.z * 7) + nz(v.z * 7 - 4, v.x * 7 + 3);
    const ridge = 1 - Math.abs(n * 0.6);
    const rr = 0.5 * (1 + 0.11 * ridge);
    p.setXYZ(i, v.x * rr, Math.max(-0.12, v.y * rr * 0.72), v.z * rr);
    const k = 0.3 + 0.7 * ridge * ridge;
    c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}
function staghorn(rand) {
  const parts = [];
  const grow = (o, d, len, rad, depth) => {
    const e = o.clone().addScaledVector(d, len);
    const k = 0.78 + depth * 0.07;
    parts.push(rod(o, e, rad, rad * 0.72, [k, k, k], 5));
    if (depth === 0) return;
    const kids = depth === 3 ? 3 : 2;
    for (let i = 0; i < kids; i++) {
      const nd = d.clone().add(new THREE.Vector3((rand() - 0.5) * 1.1, 0.35 + rand() * 0.2, (rand() - 0.5) * 1.1)).normalize();
      grow(e, nd, len * (0.62 + rand() * 0.2), rad * 0.7, depth - 1);
    }
  };
  for (let i = 0; i < 2; i++) grow(new THREE.Vector3((rand() - 0.5) * 0.3, 0, (rand() - 0.5) * 0.3), new THREE.Vector3((rand() - 0.5) * 0.6, 1, (rand() - 0.5) * 0.6).normalize(), 0.34, 0.055, 3);
  return merge(parts);
}
function tableCoral() {
  const stalk = paint(new THREE.CylinderGeometry(0.09, 0.16, 0.24, 7).translate(0, 0.12, 0), 0.55, 0.55, 0.55);
  const top = new THREE.CylinderGeometry(0.66, 0.24, 0.07, 18, 2).translate(0, 0.27, 0);
  const p = top.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i)), r = Math.hypot(p.getX(i), p.getZ(i));
    p.setY(i, p.getY(i) + Math.sin(a * 7) * 0.025 * r + (r > 0.5 ? 0.02 : 0));
    const k = 1 + Math.sin(a * 5 + r * 3) * 0.06;
    p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
  }
  return merge([stalk, paint(top, 1, 1, 1)]);
}
// massive boulder coral (Porites-like): a lumpy dome, darker in the crevices
function moundCoral(seed) {
  const nm = makeNoise2D(seed);
  const g = prep(new THREE.IcosahedronGeometry(0.5, 3));
  const p = g.attributes.position, c = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const lump = nm(v.x * 2.2 + 4, v.z * 2.2 + v.y) * 0.22 + nm(v.x * 5.5, v.y * 5.5 + v.z * 3) * 0.08;
    const rr = 0.5 * (1 + lump);
    p.setXYZ(i, v.x * rr * 1.15, Math.max(-0.08, v.y * rr * 0.8 + 0.06), v.z * rr * 1.15);
    const k = 0.55 + 0.45 * smoothstep(-0.1, 0.25, lump);
    c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}
// tube sponge cluster: open tubes, darker towards the base
function tubeSponge(rand) {
  const parts = [];
  const n = 4 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const a = rand() * 6.28, d = i === 0 ? 0 : 0.08 + rand() * 0.14;
    const h = 0.35 + rand() * 0.55, r = 0.05 + rand() * 0.04;
    const g = new THREE.CylinderGeometry(r * 1.15, r * 0.8, h, 9, 3, true);
    const lean = new THREE.Euler((rand() - 0.5) * 0.35, 0, (rand() - 0.5) * 0.35);
    g.translate(0, h / 2, 0);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(lean));
    g.translate(Math.cos(a) * d, 0, Math.sin(a) * d);
    const pos = g.attributes.position, c = new Float32Array(pos.count * 3);
    for (let k = 0; k < pos.count; k++) { const t = 0.45 + 0.55 * clamp(pos.getY(k) / h, 0, 1); c[k * 3] = c[k * 3 + 1] = c[k * 3 + 2] = t; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(g);
  }
  return merge(parts);
}
// Coral surface: fine polyp bumps (bump-mapped from world-space noise), darker
// crevices near the base, and a saturation lift so reefs read through the water.
function coralMaterial(extra = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, ...extra });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCW; varying float vCL;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 cwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cwp = instanceMatrix * cwp;
        #endif
        vCW = (modelMatrix * cwp).xyz; vCL = position.y;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCW; varying float vCL;
        float cH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float cN(vec3 x) {
          vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(cH(i), cH(i + vec3(1,0,0)), f.x), mix(cH(i + vec3(0,1,0)), cH(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(cH(i + vec3(0,0,1)), cH(i + vec3(1,0,1)), f.x), mix(cH(i + vec3(0,1,1)), cH(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        float polyp(vec3 p) { return cN(p * 16.0) * 0.6 + cN(p * 37.0) * 0.4; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float pv = polyp(vCW);
          float ao = mix(0.42, 1.0, smoothstep(-0.08, 0.38, vCL));
          vec3 c = diffuseColor.rgb * ao * (0.82 + 0.36 * pv);
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = max(mix(vec3(l), c, 1.3), 0.0);
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float hb = polyp(vCW) * 0.035;
          vec3 pdx = dFdx(-vViewPosition), pdy = dFdy(-vViewPosition);
          float hx = dFdx(hb), hy = dFdy(hb);
          vec3 r1 = cross(pdy, normal), r2 = cross(normal, pdx);
          float det = dot(pdx, r1);
          vec3 grad = sign(det) * (hx * r1 + hy * r2);
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  m.customProgramCacheKey = () => 'coral1' + m.side;
  return m;
}
// small low-poly coral head for the dense reef carpet
function lumpCoral(seed, flat = 0.75) {
  const nm = makeNoise2D(seed);
  const g = prep(new THREE.IcosahedronGeometry(0.5, 1));
  const p = g.attributes.position, c = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const lump = nm(v.x * 2.6 + seed, v.z * 2.6 + v.y * 2) * 0.3;
    const rr = 0.5 * (1 + lump);
    p.setXYZ(i, v.x * rr * 1.1, Math.max(-0.06, v.y * rr * flat + 0.04), v.z * rr * 1.1);
    const k = 0.5 + 0.5 * smoothstep(-0.05, 0.3, v.y * rr);
    c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}
function fanTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.strokeStyle = '#fff'; x.fillStyle = '#fff'; x.lineCap = 'round';
  x.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 17; i++) { // radiating veins
    const a = -Math.PI / 2 + (i / 16 - 0.5) * 2.5;
    x.lineWidth = 2.2;
    x.beginPath(); x.moveTo(64, 126); x.lineTo(64 + Math.cos(a) * 118, 126 + Math.sin(a) * 118); x.stroke();
  }
  for (let r = 20; r < 120; r += 11) { // cross links
    x.lineWidth = 1.4; x.beginPath(); x.arc(64, 126, r, -Math.PI / 2 - 1.25, -Math.PI / 2 + 1.25); x.stroke();
  }
  x.beginPath(); x.moveTo(60, 128); x.lineTo(68, 128); x.lineTo(66, 100); x.lineTo(62, 100); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function seagrassGeometry() {
  const parts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 6.28 + (i % 2) * 0.4, d = 0.05 + (i % 3) * 0.05, hgt = 0.45 + ((i * 37) % 10) / 10 * 0.5, lean = 0.2 + (i % 4) * 0.08;
    const g = new THREE.BufferGeometry();
    const bx = Math.cos(a) * d, bz = Math.sin(a) * d, tx = bx + Math.cos(a + 0.5) * lean, tz = bz + Math.sin(a + 0.5) * lean;
    const w = 0.04;
    g.setAttribute('position', new THREE.Float32BufferAttribute([bx - w, 0, bz, bx + w, 0, bz, (bx + tx) / 2 - w * 0.7, hgt * 0.55, (bz + tz) / 2, (bx + tx) / 2 + w * 0.7, hgt * 0.55, (bz + tz) / 2, tx, hgt, tz], 3));
    g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    g.computeVertexNormals();
    const c = new Float32Array(15);
    [0.35, 0.35, 0.5, 0.5, 1].forEach((k, j) => { c[j * 3] = 0.35 * k + 0.3; c[j * 3 + 1] = 0.55 * k + 0.3; c[j * 3 + 2] = 0.25 * k + 0.1; });
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(g);
  }
  return merge(parts);
}
function fanGeometry() {
  const g = new THREE.PlaneGeometry(1, 1, 8, 6);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i) + 0.5;
    p.setXYZ(i, x * 1.05, y, Math.sin(x * 4) * 0.08 + y * y * 0.12);
  }
  g.computeVertexNormals();
  return g;
}

// ---- rocks (procedural, box-projected UVs so the scan texture tiles cleanly)
function rockGeometry(seed, detail = 2) {
  const nr = makeNoise2D(seed);
  let g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = nr(v.x * 1.6 + 3, v.y * 1.6) * 0.34 + nr(v.z * 1.6, v.y * 1.6 + 5) * 0.34 + nr(v.x * 4, v.z * 4) * 0.1;
    const r = 1 + n;
    // blocky faces: flatten towards a chamfered cube-ish shape
    p.setXYZ(i, v.x * r, v.y * r * 0.78 + (v.y < -0.2 ? 0 : 0), v.z * r);
  }
  g = g.toNonIndexed();
  g.computeVertexNormals();
  const pos = g.attributes.position, nor = g.attributes.normal, uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 3) {
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k), y = pos.getY(i + k), z = pos.getZ(i + k);
      const [u, w] = ax > ay && ax > az ? [z, y] : ay > az ? [x, z] : [x, y];
      uv[(i + k) * 2] = u * 0.45; uv[(i + k) * 2 + 1] = w * 0.45;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
// darker, wetter rock at the waterline (world-space height band)
function wetten(m, key) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWY;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 wp4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wp4 = instanceMatrix * wp4;
  #endif
  vWY = (modelMatrix * wp4).y; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  float wet = 1.0 - smoothstep(0.25, 1.5, vWY);
  diffuseColor.rgb *= mix(1.0, 0.42, wet);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.24, 0.12), smoothstep(0.55, 0.0, vWY) * smoothstep(-0.3, 0.1, vWY) * 0.55);`);
  };
  m.customProgramCacheKey = () => 'wet' + key;
  return m;
}

// ---- boats
function hullGeometry(L, B, draft, free, topC, stripeC, bottomC, deckC) {
  const nu = 16, nv = 9, rows = [];
  const half = (t) => {
    if (t > 0.55) return (B / 2) * (1 - Math.pow((t - 0.55) / 0.45, 2.6));
    return (B / 2) * (0.8 + 0.2 * Math.pow(t / 0.55, 0.5));
  };
  const pos = [], col = [], idx = [];
  const cTop = hex(topC), cStr = hex(stripeC), cBot = hex(bottomC), cDeck = hex(deckC);
  const lft = [], rgt = [];
  for (let iu = 0; iu <= nu; iu++) {
    const t = iu / nu, x = (t - 0.5) * L, w = half(t);
    const sheer = 0.28 * free * Math.pow(Math.abs(2 * t - 0.9), 2.2);
    const yDeck = free + sheer;
    const kd = draft * (1 - 0.82 * Math.pow(Math.abs(2 * t - 1.05), 2.4)) * (t > 0.97 ? 0.5 : 1);
    for (const side of [-1, 1]) {
      for (let iv = 0; iv <= nv; iv++) {
        const f = iv / nv, ph = f * Math.PI / 2;
        const lat = side * w * Math.pow(Math.cos(ph), 0.65);
        const y = yDeck - (yDeck + kd) * Math.sin(ph);
        pos.push(x, y, lat);
        const c = y < -0.02 ? cBot : (y > free * 0.18 && y < free * 0.34 ? cStr : cTop);
        col.push(...c);
      }
    }
    lft.push([x, yDeck, -w]); rgt.push([x, yDeck, w]);
  }
  const rowN = (nv + 1) * 2;
  const at = (iu, side, iv) => iu * rowN + (side < 0 ? 0 : nv + 1) + iv;
  for (let iu = 0; iu < nu; iu++) for (const side of [-1, 1]) for (let iv = 0; iv < nv; iv++) {
    const a = at(iu, side, iv), b = at(iu + 1, side, iv), c = at(iu, side, iv + 1), d = at(iu + 1, side, iv + 1);
    if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  // keel closure between sides
  for (let iu = 0; iu < nu; iu++) {
    const a = at(iu, -1, nv), b = at(iu + 1, -1, nv), c = at(iu, 1, nv), d = at(iu + 1, 1, nv);
    idx.push(a, c, b, b, c, d);
  }
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  hg.setIndex(idx);
  hg.computeVertexNormals();
  const hull = prep(hg);
  // deck: flat teak between the rails
  const dp = [], di = [];
  for (let iu = 0; iu <= nu; iu++) { dp.push(...lft[iu], ...rgt[iu]); }
  for (let iu = 0; iu < nu; iu++) { const a = iu * 2; di.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.Float32BufferAttribute(dp.map((v, i) => (i % 3 === 1 ? v - 0.02 : v * (i % 3 === 2 ? 0.93 : 1))), 3));
  dg.setIndex(di);
  const deck = prep(dg);
  deck.computeVertexNormals();
  for (let i = 0; i < deck.attributes.normal.count; i++) deck.attributes.normal.setXYZ(i, 0, 1, 0);
  paint(deck, ...cDeck);
  return [hull, deck];
}

function sailboatGeometry(L, opts = {}) {
  const B = L * 0.32, free = L * 0.125, draft = L * 0.09;
  const parts = [...hullGeometry(L, B, draft, free, opts.hull || '#f4f6f6', opts.stripe || '#1d3f6e', '#6f1d1a', '#c8a36a')];
  const dk = free + 0.02;
  parts.push(boxPart(L * 0.34, free * 0.9, B * 0.6, -L * 0.06, dk + free * 0.45, 0, '#f1f3f3'));
  parts.push(boxPart(L * 0.3, free * 0.28, B * 0.64, -L * 0.06, dk + free * 0.5, 0, '#1b2a36')); // windows
  parts.push(boxPart(L * 0.36, 0.05, B * 0.64, -L * 0.06, dk + free * 0.92, 0, '#d9dcdc'));
  const mastX = L * 0.1, mastH = L * 1.12;
  parts.push(rod(new THREE.Vector3(mastX, dk, 0), new THREE.Vector3(mastX, dk + mastH, 0), L * 0.0065, L * 0.0045, '#c9ced1', 6));
  parts.push(rod(new THREE.Vector3(mastX, dk + mastH * 0.2, 0), new THREE.Vector3(mastX - L * 0.04, dk + mastH * 0.82, 0), 0.01, 0.01, '#c9ced1', 4)); // (spreader stub)
  const boomY = dk + L * 0.16;
  parts.push(rod(new THREE.Vector3(mastX, boomY, 0), new THREE.Vector3(-L * 0.4, boomY, 0), L * 0.012, L * 0.012, '#c9ced1', 6));
  // forestay + backstay
  parts.push(rod(new THREE.Vector3(mastX, dk + mastH, 0), new THREE.Vector3(L * 0.5, dk + 0.1, 0), 0.012, 0.012, '#555a5e', 4));
  parts.push(rod(new THREE.Vector3(mastX, dk + mastH, 0), new THREE.Vector3(-L * 0.46, dk + 0.1, 0), 0.012, 0.012, '#555a5e', 4));
  if (opts.sailsUp) {
    const sail = (pts, c) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
      g.computeVertexNormals();
      return paint(g, ...hex(c));
    };
    const m = L * 0.5;
    parts.push(sail([[mastX - 0.1, boomY, 0.03], [-L * 0.38, boomY, 0.25], [mastX - 0.1, dk + mastH * 0.97, 0.03]], '#fbfbf6'));
    parts.push(sail([[mastX + 0.3, dk + 0.4, 0.05], [L * 0.47, dk + 0.4, 0.3], [mastX + 0.3, dk + mastH * 0.93, 0.05]], '#f4f2ea'));
  } else {
    // furled main on the boom (blue cover), furled jib on the forestay
    parts.push(rod(new THREE.Vector3(mastX - 0.1, boomY + L * 0.03, 0), new THREE.Vector3(-L * 0.38, boomY + L * 0.03, 0), L * 0.03, L * 0.03, opts.cover || '#16385e', 8));
    parts.push(rod(new THREE.Vector3(L * 0.47, dk + 0.3, 0), new THREE.Vector3(mastX + 0.4, dk + mastH * 0.86, 0), L * 0.016, L * 0.016, '#e8e8dc', 6));
  }
  // bow pulpit
  parts.push(rod(new THREE.Vector3(L * 0.43, dk + 0.02, -B * 0.14), new THREE.Vector3(L * 0.43, dk + 0.7, 0), 0.02, 0.02, '#c9ced1', 4));
  parts.push(rod(new THREE.Vector3(L * 0.43, dk + 0.02, B * 0.14), new THREE.Vector3(L * 0.43, dk + 0.7, 0), 0.02, 0.02, '#c9ced1', 4));
  return { geo: merge(parts), L, B };
}
function yachtGeometry(L, opts = {}) {
  const B = L * 0.27, free = L * 0.085, draft = L * 0.05;
  const parts = [...hullGeometry(L, B, draft, free, opts.hull || '#fbfbfa', opts.stripe || '#20252b', '#2a2d33', '#d8c8a8')];
  const dk = free + 0.02;
  parts.push(boxPart(L * 0.52, L * 0.085, B * 0.82, -L * 0.1, dk + L * 0.0425, 0, '#f6f7f7'));
  parts.push(boxPart(L * 0.5, L * 0.032, B * 0.855, -L * 0.1, dk + L * 0.05, 0, '#1b2630')); // glass band
  parts.push(boxPart(L * 0.54, 0.06, B * 0.86, -L * 0.1, dk + L * 0.088, 0, '#e8eaea')); // roof
  parts.push(boxPart(L * 0.3, L * 0.06, B * 0.6, -L * 0.14, dk + L * 0.12, 0, '#f6f7f7'));
  parts.push(boxPart(L * 0.28, L * 0.026, B * 0.63, -L * 0.14, dk + L * 0.123, 0, '#1b2630'));
  parts.push(boxPart(L * 0.32, 0.05, B * 0.66, -L * 0.14, dk + L * 0.152, 0, '#e8eaea'));
  const ay = dk + L * 0.152;
  for (const s of [-1, 1]) parts.push(rod(new THREE.Vector3(-L * 0.2, ay, s * B * 0.2), new THREE.Vector3(-L * 0.2, ay + L * 0.075, s * B * 0.15), 0.035, 0.03, '#d4d8da', 5));
  parts.push(rod(new THREE.Vector3(-L * 0.2, ay + L * 0.075, -B * 0.15), new THREE.Vector3(-L * 0.2, ay + L * 0.075, B * 0.15), 0.03, 0.03, '#d4d8da', 5));
  parts.push(boxPart(0.1, 0.09, 0.7, -L * 0.2, ay + L * 0.09, 0, '#222'));
  parts.push(rod(new THREE.Vector3(-L * 0.08, ay, 0), new THREE.Vector3(-L * 0.08, ay + L * 0.11, 0), 0.025, 0.015, '#d4d8da', 4));
  // bow rail + aft swim platform
  parts.push(boxPart(L * 0.06, 0.04, B * 0.6, -L * 0.5, dk * 0.55, 0, '#cfc3a6'));
  for (const s of [-1, 1]) parts.push(rod(new THREE.Vector3(L * 0.2, dk, s * B * 0.34), new THREE.Vector3(L * 0.44, dk + 0.05, s * B * 0.1), 0.02, 0.02, '#c9ced1', 4));
  return { geo: merge(parts), L, B };
}

// -------------------------------------------------------------------- the module
export function createLagoonDecor(world, opts = {}) {
  const terrain = world.terrain, map = world.map, waves = world.waves;
  const hw = map.track.halfWidth;
  const group = new THREE.Group();
  group.name = 'lagoonDecor';
  const rand = mulberry32(5150);
  const colliders = [];
  const ext = terrain.ext * 0.95;
  const i0 = map.islands[0];
  const ic = Math.cos(i0.rot || 0), is = Math.sin(i0.rot || 0);
  const dn0 = (x, z) => {
    const dx = x - i0.x, dz = z - i0.z;
    return Math.hypot((dx * ic + dz * is) / i0.rx, (-dx * is + dz * ic) / i0.rz);
  };
  const td = (x, z) => terrain.trackDistAt(x, z);
  const sd = (x, z) => terrain.shortcutDistAt(x, z);
  const H = (x, z) => terrain.heightAt(x, z);
  // allowed region: inside the grid, clear of the channel, the shortcut and the resort island
  const free = (x, z, minTd) => Math.abs(x) < ext && Math.abs(z) < ext && td(x, z) >= minTd && sd(x, z) >= 45 && dn0(x, z) > 1.32;
  const solid = []; // placed solids for spacing
  const spaced = (x, z, r) => solid.every((s) => Math.hypot(s.x - x, s.z - z) > s.r + r);
  const addCollider = (x, z, r, kind, y = 0.3) => {
    // never inside the channel / shortcut
    if (td(x, z) < hw + 6 + r || sd(x, z) < 20 + r) return false;
    colliders.push({ x, y, z, r, kind });
    return true;
  };
  const nClust = (x, z, f, o = 0) => terrain.noise(x * f + o, z * f - o);
  const cells = new Map(); // distance-culled chunks
  const CELL = 120;
  const chunk = (name, geo, mat, key) => ({ name, geo, mat, key, items: new Map() });
  const chunkAdd = (c, x, z, m4, col) => {
    const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    if (!c.items.has(k)) c.items.set(k, { cx: (Math.floor(x / CELL) + 0.5) * CELL, cz: (Math.floor(z / CELL) + 0.5) * CELL, m: [], col: [] });
    const e = c.items.get(k);
    e.m.push(m4.clone()); e.col.push(col);
  };
  const culled = []; // {mesh, cx, cz, r}
  const chunkBuild = (c, cullDist, shadow = false) => {
    for (const e of c.items.values()) {
      const im = new THREE.InstancedMesh(c.geo, c.mat, e.m.length);
      e.m.forEach((m, i) => im.setMatrixAt(i, m));
      if (e.col[0]) e.col.forEach((cl, i) => im.setColorAt(i, cl));
      im.castShadow = shadow; im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
      culled.push({ mesh: im, cx: e.cx, cz: e.cz, d: cullDist + CELL * 0.75 });
    }
  };
  const pickCol = (pal, jitter = 0.08, dim = 1) => {
    const c = new THREE.Color(pal[Math.floor(rand() * pal.length)]);
    c.offsetHSL((rand() - 0.5) * jitter, dim < 1 ? 0.12 : 0, (rand() - 0.5) * jitter - (dim < 1 ? 0.06 : 0));
    return c.multiplyScalar(dim);
  };

  // ============================================================ 1. coral reef
  {
    const cMat = coralMaterial();
    const vmat = () => cMat;
    // deeper, natural reef tones (ochre / olive / rust bases with purple, magenta and blue accents)
    const types = {
      brain: { geo: brainCoral(), pal: ['#b8722a', '#7e9a28', '#a0522d', '#c99a3a', '#4f8a2e', '#b0402a', '#8a2f6a', '#6b4a2a'], n: 560, s: [0.9, 2.4], hr: [-5, -0.8] },
      stag: { geo: staghorn(rand), pal: ['#e08a3a', '#e0508f', '#8a5ad8', '#e8c030', '#3aa8d8', '#e85a32', '#b8d040', '#c8a070'], n: 700, s: [1.0, 2.4], hr: [-4.2, -0.8] },
      table: { geo: tableCoral(), pal: ['#b08a50', '#a07848', '#b07850', '#8a7a58', '#9a6a8a', '#c09a60'], n: 220, s: [1.0, 2.8], hr: [-5, -1.5] },
      mound: { geo: moundCoral(91), pal: ['#a07a40', '#8a6a3a', '#9a5a7a', '#6a7a3a', '#b08a4a', '#7a5a8a'], n: 0, s: [1.2, 3.4], hr: [-5.2, -1.2] },
      tube: { geo: tubeSponge(rand), mat: coralMaterial({ side: THREE.DoubleSide }), pal: ['#7a3aa0', '#d0602a', '#a03050', '#e09030', '#4a6ac0', '#c04a8a'], n: 0, s: [0.9, 1.8], hr: [-5.2, -1.6] },
    };
    const fanMat = new THREE.MeshStandardMaterial({ map: fanTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9, transparent: false });
    types.grass = { geo: seagrassGeometry(), mat: new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 }), pal: ['#2c6a2a', '#3f7a2c', '#244f22', '#58702a'], n: 0, s: [1.0, 2.2], hr: [-4.8, -0.8] };
    types.fan = { geo: fanGeometry(), mat: fanMat, pal: ['#a03a88', '#d04a4a', '#e0a030', '#8a3aa0', '#c05a7a'], n: 320, s: [1.0, 2.0], hr: [-5.2, -1.8] };
    // candidate seabed points on a jittered grid (shallow, off the channel / shortcut / resort island)
    const cand = [];
    const GS = 2.7;
    for (let gx = -ext; gx < ext; gx += GS) for (let gz = -ext; gz < ext; gz += GS) {
      const x = gx + (rand() - 0.5) * GS, z = gz + (rand() - 0.5) * GS;
      const h = H(x, z);
      if (h < -5.3 || h > -0.8) continue;
      if (td(x, z) < hw + 9 || sd(x, z) < 40 || dn0(x, z) < 1.32) continue;
      const rf = terrain.reefAt(x, z);
      // reefs wherever they exist; a thin fringe of heads on any other shallow slope
      const dens = rf > 0.04 ? Math.pow(rf, 0.3) : (h > -3.4 ? 0.2 : 0);
      if (dens <= 0) continue;
      cand.push({ x, z, h, dens });
    }
    let coralCount = 0;
    const share = { brain: 0.7, stag: 0.75, table: 0.12, mound: 0.36, tube: 0.18, fan: 0.3, grass: 1.3 };
    for (const [name, t] of Object.entries(types)) {
      const c = chunk(name, t.geo, t.mat || vmat(), name);
      const cn = name.length * 3;
      let made = 0;
      for (const q of cand) {
        if (made >= 4200 || q.h < t.hr[0] || q.h > t.hr[1]) continue;
        const cl = smoothstep(-0.2, 0.3, nClust(q.x, q.z, 0.07, cn)) * 0.95 + 0.05;
        if (rand() > q.dens * cl * share[name]) continue;
        const s = lerp(t.s[0], t.s[1], Math.pow(rand(), 1.3));
        _Q.setFromEuler(_E.set((rand() - 0.5) * 0.18, rand() * 6.28, (rand() - 0.5) * 0.18));
        _M.compose(_P.set(q.x, q.h - 0.04, q.z), _Q, _S.set(s, s * (0.8 + rand() * 0.5), s));
        chunkAdd(c, q.x, q.z, _M, pickCol(t.pal, 0.1, name === 'grass' || name === 'fan' ? 0.62 : 0.85));
        made++;
      }
      coralCount += made;
      chunkBuild(c, 175);
    }
    // dense reef carpet: small coral heads packed across the reef beds so they
    // read as living reef rather than scattered heads on bare sand
    {
      const carpet = [lumpCoral(301, 0.7), lumpCoral(302, 0.95), lumpCoral(303, 0.5)].map((g, i) => chunk('carpet' + i, g, cMat, 'cp' + i));
      const cpal = ['#a8682a', '#7a8a2a', '#8a4a2a', '#b88a3a', '#5a7a2e', '#8a3a6a', '#6a4a8a', '#b04a3a', '#9a7a4a', '#c07a3a'];
      const CS = 1.5;
      let made = 0;
      for (let gx = -ext; gx < ext && made < 9000; gx += CS) for (let gz = -ext; gz < ext; gz += CS) {
        const x = gx + (rand() - 0.5) * CS, z = gz + (rand() - 0.5) * CS;
        const rf = terrain.reefAt(x, z);
        if (rf < 0.12) continue;
        const h = H(x, z);
        if (h < -4.6 || h > -0.9) continue;
        if (td(x, z) < hw + 9 || sd(x, z) < 40 || dn0(x, z) < 1.32) continue;
        const cl = smoothstep(-0.35, 0.25, nClust(x, z, 0.11, 17));
        if (rand() > smoothstep(0.12, 0.5, rf) * (0.35 + 0.6 * cl)) continue;
        const sc = lerp(0.45, 1.3, Math.pow(rand(), 1.6));
        _Q.setFromEuler(_E.set((rand() - 0.5) * 0.3, rand() * 6.28, (rand() - 0.5) * 0.3));
        _M.compose(_P.set(x, h - 0.06, z), _Q, _S.set(sc * (0.8 + rand() * 0.5), sc * (0.6 + rand() * 0.6), sc * (0.8 + rand() * 0.5)));
        chunkAdd(carpet[made % 3], x, z, _M, pickCol(cpal, 0.12, 0.85));
        made++;
      }
      carpet.forEach((c) => chunkBuild(c, 150));
      coralCount += made;
      group.userData.carpet = made;
    }
    group.userData.coral = coralCount;
  }

  // ===================================================== 2. rocks breaking the surface
  const rockMeshes = [];
  {
    const T = getBoulderTemplates();
    const wetMat = T.map((t, i) => {
      const m = t.mat.clone();
      return wetten(m, 'scan' + i);
    });
    let made = 0;
    const want = 26;
    for (let tries = 0; tries < 20000 && made < want; tries++) {
      const x = (rand() * 2 - 1) * ext, z = (rand() * 2 - 1) * ext;
      const h = H(x, z);
      if (h < -3.4 || h > -0.4) continue;
      if (!free(x, z, hw + 12)) continue;
      const rf = terrain.reefAt(x, z);
      if (rf < 0.12 && rand() < 0.75) continue;
      const r = 1.6 + Math.pow(rand(), 1.6) * 3.2;
      if (!spaced(x, z, r + 3)) continue;
      if (!addCollider(x, z, r, 'reef', 0.3)) continue;
      solid.push({ x, z, r });
      made++;
      if (T.length) {
        const t = T[made % T.length];
        const m = new THREE.Mesh(t.geo, wetMat[made % T.length]);
        const base = h - 0.5;
        const top = 0.4 + r * 0.3; // crest above the water
        const k = clamp((top - base) / (t.height * r), 0.25, 1.3);
        m.position.set(x, base, z);
        m.rotation.set((rand() - 0.5) * 0.25, rand() * 6.28, (rand() - 0.5) * 0.25);
        m.scale.set(r * 1.05, r * k, r * 1.05);
        m.castShadow = true; m.receiveShadow = true;
        group.add(m);
        rockMeshes.push(m);
      }
    }
    group.userData.reefRocks = made;
  }

  // =========================================================== 3. islands: shore detail
  {
    const rockMat = wetten(new THREE.MeshStandardMaterial({
      map: tex('rock_face_03', 'diff', true), normalMap: tex('rock_face_03', 'nor'), roughnessMap: tex('rock_face_03', 'arm'),
      color: '#c9c0b6', roughness: 1, envMapIntensity: 0.7,
    }), 'prock');
    const rockGeos = [rockGeometry(11), rockGeometry(23), rockGeometry(37)];
    const rc = rockGeos.map((g, i) => chunk('rock' + i, g, rockMat, 'r' + i));
    const nrm = {};
    // boulder piles on headlands and steep shores of the minor islands
    let piles = 0, nr = 0;
    for (let tries = 0; tries < 60000 && piles < 120; tries++) {
      const x = (rand() * 2 - 1) * ext, z = (rand() * 2 - 1) * ext;
      const h = H(x, z);
      if (h < -0.6 || h > 1.8 || dn0(x, z) < 1.32 || sd(x, z) < 25) continue;
      if (td(x, z) < hw + 7) continue;
      terrain.normalAt(x, z, nrm);
      const rocky = nrm.y < 0.93 || nClust(x, z, 0.03, 2) > 0.1;
      if (!rocky || rand() > 0.5) continue;
      piles++;
      const cnt = 3 + Math.floor(rand() * 5), big = 0.8 + rand() * 1.6;
      for (let k = 0; k < cnt; k++) {
        const a = rand() * 6.28, d = rand() * big * 2.2;
        const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
        const ph = H(px, pz);
        if (ph < -1.6) continue;
        const r = big * (k === 0 ? 1.2 : 0.35 + rand() * 0.7);
        const c = rc[Math.floor(rand() * 3)];
        _Q.setFromEuler(_E.set(rand() * 0.5, rand() * 6.28, rand() * 0.5));
        _M.compose(_P.set(px, ph + r * 0.18, pz), _Q, _S.set(r * (0.9 + rand() * 0.5), r * (0.7 + rand() * 0.5), r * (0.9 + rand() * 0.5)));
        const g = 0.82 + rand() * 0.3;
        chunkAdd(c, px, pz, _M, new THREE.Color(g, g * (0.97 + rand() * 0.05), g * (0.93 + rand() * 0.06)));
        nr++;
        // near the course and sticking out of the water: make it solid
        if (r > 1.0 && td(px, pz) < 60 && ph + r * 0.5 > 0) { if (addCollider(px, pz, r * 0.9, 'reef', ph + r * 0.2)) solid.push({ x: px, z: pz, r }); }
      }
    }
    rc.forEach((c) => chunkBuild(c, 300, false));
    group.userData.boulders = nr;

    // driftwood, coconuts, seaweed lines on the beaches
    const dw = merge([
      paint(new THREE.CylinderGeometry(0.11, 0.08, 1, 6).rotateZ(Math.PI / 2), 0.62, 0.56, 0.5),
      rod(new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(0.28, 0.18, 0.12), 0.035, 0.015, [0.55, 0.5, 0.44], 4),
      rod(new THREE.Vector3(-0.2, 0, 0), new THREE.Vector3(-0.32, 0.12, -0.1), 0.03, 0.012, [0.55, 0.5, 0.44], 4),
    ]);
    const coco = paint(new THREE.IcosahedronGeometry(0.11, 1).scale(1, 0.85, 1), 0.3, 0.2, 0.1);
    const weed = (() => { const g = new THREE.IcosahedronGeometry(0.5, 1); g.scale(1, 0.12, 0.55); return paint(prep(g), 0.14, 0.2, 0.08); })();
    const detail = [
      { geo: dw, n: 90, hr: [0.35, 1.1], s: [1.2, 3.4], col: ['#9a8c7c', '#7d7062', '#b3a594'] },
      { geo: coco, n: 220, hr: [0.5, 2.6], s: [0.8, 1.2], col: ['#4a3118', '#3a2612', '#5a4020'] },
      { geo: weed, n: 420, hr: [0.1, 0.38], s: [0.5, 1.5], col: ['#22300f', '#34411a', '#1e2a14', '#46401f'] },
    ];
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    for (const d of detail) {
      const c = chunk('detail', d.geo, mat, 'd');
      let made = 0;
      for (let tries = 0; tries < d.n * 120 && made < d.n; tries++) {
        const x = (rand() * 2 - 1) * ext, z = (rand() * 2 - 1) * ext;
        const h = H(x, z);
        if (h < d.hr[0] || h > d.hr[1] || dn0(x, z) < 1.32) continue;
        terrain.normalAt(x, z, nrm);
        if (nrm.y < 0.85) continue;
        if (d.geo === weed && rand() > 0.3 + 0.7 * smoothstep(0.3, 0.7, nClust(x, z, 0.04, 9) * 0.5 + 0.5)) continue;
        const s = lerp(d.s[0], d.s[1], rand());
        _Q.setFromEuler(_E.set(0, rand() * 6.28, 0));
        _M.compose(_P.set(x, h + (d.geo === coco ? 0.05 : 0.02), z), _Q, _S.set(s, s, s));
        chunkAdd(c, x, z, _M, pickCol(d.col, 0.04));
        made++;
      }
      chunkBuild(c, 180, false);
    }
  }

  // =================================================== 4. marker posts and mooring buoys
  const buoys = [];
  let buoyMesh = null;
  {
    // cardinal-style marker posts at the seaward edge of the shoals
    const parts = [paint(new THREE.CylinderGeometry(0.22, 0.26, 8.4, 8).translate(0, -1.1, 0), 0.32, 0.25, 0.18)];
    const bands = [['#111418', 1.6, 2.4], ['#e8c21c', 2.4, 3.2], ['#111418', 3.2, 4.0]];
    for (const [c, y0, y1] of bands) parts.push(paint(new THREE.CylinderGeometry(0.34, 0.34, y1 - y0, 10).translate(0, (y0 + y1) / 2, 0), ...hex(c)));
    parts.push(paint(new THREE.ConeGeometry(0.34, 0.6, 10).translate(0, 4.3, 0), ...hex('#e8c21c')));
    parts.push(paint(new THREE.ConeGeometry(0.34, 0.6, 10).rotateX(Math.PI).translate(0, 4.9, 0), ...hex('#111418')));
    const post = merge(parts);
    const pm = new THREE.InstancedMesh(post, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), 24);
    let n = 0;
    const postPts = [];
    for (let tries = 0; tries < 30000 && n < 14; tries++) {
      const x = (rand() * 2 - 1) * ext, z = (rand() * 2 - 1) * ext;
      const h = H(x, z), rf = terrain.reefAt(x, z), t = td(x, z);
      if (h < -4.4 || h > -2.0 || rf < 0.03 || rf > 0.3 || t < hw + 10 || t > hw + 40 || !free(x, z, hw + 10)) continue;
      if (postPts.some((q) => Math.hypot(q[0] - x, q[1] - z) < 70) || !spaced(x, z, 4)) continue;
      if (!addCollider(x, z, 0.7, 'pillar')) continue;
      postPts.push([x, z]); solid.push({ x, z, r: 1 });
      _M.compose(_P.set(x, -0.0, z), _Q.identity(), _S.set(1, 1, 1));
      pm.setMatrixAt(n++, _M);
    }
    pm.count = n; pm.castShadow = false;
    pm.frustumCulled = false;
    group.add(pm);
    group.userData.posts = n;

    // mooring buoys (bob on the waves)
    const bp = [
      paint(new THREE.SphereGeometry(0.5, 14, 10).scale(1, 0.85, 1).translate(0, 0.1, 0), 0.96, 0.96, 0.95),
      paint(new THREE.CylinderGeometry(0.505, 0.505, 0.22, 14).translate(0, 0.1, 0), ...hex('#d8321e')),
      paint(new THREE.CylinderGeometry(0.06, 0.08, 0.7, 6).translate(0, 0.75, 0), 0.4, 0.4, 0.4),
      paint(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 1.15, 0), ...hex('#ffb020')),
    ];
    buoyMesh = new THREE.InstancedMesh(merge(bp), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 }), 48);
    buoyMesh.castShadow = false; buoyMesh.frustumCulled = false; buoyMesh.count = 0;
    group.add(buoyMesh);
  }
  const addBuoy = (x, z) => {
    if (buoys.length >= 48 || !addCollider(x, z, 0.8, 'pillar')) return false;
    buoys.push({ x, z, y: 0, vy: 0, rx: 0, rz: 0, yaw: rand() * 6.28 });
    solid.push({ x, z, r: 2 });
    return true;
  };

  // ============================================================ 5. anchored yachts and sailboats
  const boats = [];
  {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.05, side: THREE.DoubleSide });
    const variants = [
      { make: () => sailboatGeometry(10.5, { cover: '#16385e' }), kind: 'sail' },
      { make: () => sailboatGeometry(12.5, { hull: '#f1efe6', stripe: '#7a1e22', cover: '#e8e6dc' }), kind: 'sail' },
      { make: () => sailboatGeometry(9, { stripe: '#1c6f54', cover: '#1c6f54' }), kind: 'sail' },
      { make: () => yachtGeometry(19, { stripe: '#1b2a4a' }), kind: 'yacht' },
      { make: () => yachtGeometry(25, { stripe: '#20252b' }), kind: 'yacht' },
      { make: () => yachtGeometry(15, { hull: '#f6f2e8', stripe: '#8a6a3a' }), kind: 'yacht' },
    ].map((v) => ({ ...v, g: v.make() }));
    const place = (v, x, z, yaw, collide) => {
      const m = new THREE.Mesh(v.g.geo, mat);
      m.castShadow = true; m.receiveShadow = true;
      m.position.set(x, 0, z);
      m.rotation.order = 'YZX';
      const b = { m, x, z, yaw, L: v.g.L, B: v.g.B, pitch: 0, roll: 0, y: 0, vy: 0, init: false };
      boats.push(b); group.add(m);
      if (collide) {
        const L = v.g.L, r = v.g.B * 0.5 + 0.5;
        const dx = Math.cos(yaw), dz = -Math.sin(yaw);
        for (const f of [-0.3, 0, 0.3]) { const cx = x + dx * L * f, cz = z + dz * L * f; colliders.push({ x: cx, y: 0.4, z: cz, r, kind: 'pillar' }); }
        solid.push({ x, z, r: L * 0.55 });
        // a mooring buoy off the bow
        addBuoy(x + dx * (L * 0.5 + 6), z + dz * (L * 0.5 + 6));
      }
    };
    // walk the course and anchor boats in the open water to either side of it
    const tr = world.track;
    let placed = 0;
    const step = Math.round(38 / tr.spacing);
    const startI = Math.floor(rand() * step);
    for (let i = startI; i < tr.count && placed < 18; i += step) {
      if (rand() < 0.15) continue;
      const side = rand() < 0.5 ? -1 : 1, off = 44 + rand() * 80;
      const x = tr.x[i] - tr.tz[i] * side * off, z = tr.z[i] + tr.tx[i] * side * off;
      const v = variants[Math.floor(rand() * variants.length)];
      const reach = v.g.L * 0.55 + 8;
      if (!free(x, z, hw + 6 + reach) || H(x, z) > -3.6) continue;
      // deep open water all around, not on a reef
      let ok = terrain.reefAt(x, z) < 0.01;
      for (let a = 0; ok && a < 8; a++) ok = H(x + Math.cos(a * 0.785) * reach, z + Math.sin(a * 0.785) * reach) < -3;
      if (!ok || !spaced(x, z, v.g.L * 0.55 + 14)) continue;
      place(v, x, z, rand() * 6.28, true);
      placed++;
    }
    group.userData.boats = placed;
    // extra mooring buoys in the shoals
    for (let tries = 0, n = 0; tries < 20000 && n < 14; tries++) {
      const x = (rand() * 2 - 1) * ext, z = (rand() * 2 - 1) * ext;
      if (!free(x, z, hw + 14) || H(x, z) > -1.6 || !spaced(x, z, 25)) continue;
      if (addBuoy(x, z)) n++;
    }
    // far-off sailboats (sails up) sitting on the open sea beyond the grid
    const farV = [sailboatGeometry(11, { sailsUp: true }), sailboatGeometry(14, { sailsUp: true, hull: '#e9e4d6' }), sailboatGeometry(9, { sailsUp: true })];
    for (let i = 0; i < 9; i++) {
      const a = rand() * 6.28, d = 700 + rand() * 1100;
      const m = new THREE.Mesh(farV[i % 3].geo, mat);
      m.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
      m.rotation.order = 'YZX';
      m.scale.setScalar(1.4);
      boats.push({ m, x: m.position.x, z: m.position.z, yaw: rand() * 6.28, L: farV[i % 3].L, B: farV[i % 3].B, pitch: 0, roll: 0, y: 0, vy: 0, far: true });
      group.add(m);
    }
    // anything we registered must keep clear of the racing channel: final audit
    for (let i = colliders.length - 1; i >= 0; i--) {
      const c = colliders[i];
      if (td(c.x, c.z) < hw + 6 + c.r * 0.5 || sd(c.x, c.z) < 20) colliders.splice(i, 1);
    }
  }
  for (const c of colliders) world.rocks.push(c);

  // =================================================================== 6. horizon
  const horizon = buildHorizon(world, opts, rand);
  group.add(horizon);

  // ----------------------------------------------------------------- frame update
  group.userData.colliders = colliders.length;
  group.userData.boatPos = boats.filter((b) => !b.far).map((b) => [Math.round(b.x), Math.round(b.z)]);
  if (typeof window !== 'undefined') window.__lagoonDecor = group.userData;
  const surf = (x, z, t) => waves.heightAt(x, z, t) + waves.wakeAt(x, z);
  let lastT = null;
  const e = new THREE.Euler();
  return {
    group,
    colliders,
    stats: group.userData,
    update(dtIn, camPos) {
      const t = world.time;
      let dt = lastT === null ? 0.016 : t - lastT;
      lastT = t;
      if (!(dt > 0) || dt > 0.05) dt = 0.016;
      // coral / detail chunks: draw only what is near
      for (const c of culled) {
        const dx = c.cx - camPos.x, dz = c.cz - camPos.z;
        c.mesh.visible = dx * dx + dz * dz < c.d * c.d;
      }
      for (const m of rockMeshes) {
        const dx = m.position.x - camPos.x, dz = m.position.z - camPos.z;
        m.visible = dx * dx + dz * dz < 420 * 420;
      }
      // boats ride the swell (and the wakes of the racers)
      for (const b of boats) {
        const dx = b.x - camPos.x, dz = b.z - camPos.z;
        const d2 = dx * dx + dz * dz;
        if (!b.far && d2 > 450 * 450) { b.m.visible = false; continue; }
        b.m.visible = true;
        if (b.far && d2 > 1600 * 1600 && b.init) continue;
        const L = b.L, cy = Math.cos(b.yaw), sy = -Math.sin(b.yaw);
        const hf = surf(b.x + cy * L * 0.33, b.z + sy * L * 0.33, t), hb = surf(b.x - cy * L * 0.33, b.z - sy * L * 0.33, t);
        const sx = -sy, sz = cy; // local +z axis in world xz
        const hp = surf(b.x + sx * b.B * 0.5, b.z + sz * b.B * 0.5, t), hs = surf(b.x - sx * b.B * 0.5, b.z - sz * b.B * 0.5, t);
        const hc = (hf + hb + hp + hs) * 0.25;
        const tp = Math.atan2(hf - hb, L * 0.66), tr = -Math.atan2(hp - hs, b.B);
        if (!b.init) { b.y = hc; b.pitch = tp; b.roll = tr; b.init = true; }
        const k = Math.min(1, dt * 5);
        b.y += (hc - b.y) * k; b.pitch += (tp - b.pitch) * k; b.roll += (tr - b.roll) * k;
        b.m.position.set(b.x, b.y - 0.1, b.z);
        b.m.rotation.set(b.roll, b.yaw, b.pitch, 'YZX');
      }
      // buoys
      let n = 0;
      for (const bu of buoys) {
        const dx = bu.x - camPos.x, dz = bu.z - camPos.z;
        if (dx * dx + dz * dz < 420 * 420) {
          const h = surf(bu.x, bu.z, t);
          const sx = (surf(bu.x + 0.8, bu.z, t) - surf(bu.x - 0.8, bu.z, t)) / 1.6, sz = (surf(bu.x, bu.z + 0.8, t) - surf(bu.x, bu.z - 0.8, t)) / 1.6;
          bu.vy += ((h - bu.y) * 40 - bu.vy * 4.5) * dt;
          bu.y += bu.vy * dt;
          bu.rz += (-Math.atan(sx) * 0.9 - bu.rz) * Math.min(1, dt * 8);
          bu.rx += (Math.atan(sz) * 0.9 - bu.rx) * Math.min(1, dt * 8);
          _Q.setFromEuler(e.set(bu.rx, bu.yaw, bu.rz, 'YXZ'));
          _M.compose(_P.set(bu.x, bu.y - 0.1, bu.z), _Q, _S.set(1, 1, 1));
          buoyMesh.setMatrixAt(n++, _M);
        }
      }
      buoyMesh.count = n;
      buoyMesh.instanceMatrix.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------------- horizon
// A ring of hazy tropical islands and volcanic peaks far beyond the playable
// grid. Unlit vertex-coloured meshes baked with a little sun shading and a lot
// of atmospheric haze, so they melt into the sky/fog colour (no shadows, no
// fog uniforms, ~20k triangles in all).
function buildHorizon(world, opts, rand) {
  const g = new THREE.Group();
  g.name = 'horizon';
  const fogC = (opts.fogColor ? new THREE.Color(opts.fogColor) : new THREE.Color('#bfe6f5')).clone();
  // fog is mixed after output conversion in the shader: match it in linear space
  const haze = fogC.clone().convertSRGBToLinear();
  const sun = (opts.sunDir ? opts.sunDir.clone() : new THREE.Vector3(0.5, 0.6, 0.6)).normalize();
  const noise = makeNoise2D(9001);
  const cJungle = new THREE.Color('#3a7a3a'), cJungle2 = new THREE.Color('#25562c'), cRock = new THREE.Color('#7b7468'), cVolc = new THREE.Color('#5a4e48'), cSand = new THREE.Color('#e3d6a8');

  const massif = (ang, R, rx, rz, Ht, o = {}) => {
    const N = 60;
    const geo = new THREE.PlaneGeometry(2.6, 2.6, N, N);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position, col = new Float32Array(p.count * 3);
    const cx = Math.cos(ang) * R, cz = Math.sin(ang) * R;
    const yaw = -ang + Math.PI / 2 + (o.twist || 0);
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const seed = rand() * 100;
    const ys = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getZ(i);
      const d = Math.hypot(u, v * (o.ridge || 1));
      const edge = Math.pow(smoothstep(1.28, 0.0, d), o.pow || 1.5);
      const rid = Math.abs(noise(u * 3.2 + seed, v * 3.2)) * 0.5 + Math.abs(noise(u * 7.5 + seed, v * 7.5 + 3)) * 0.2;
      let prof = edge * (0.82 + rid * 0.7);
      if (o.volcano) { const cr = smoothstep(0.16, 0.0, d); prof -= cr * 0.2; prof += smoothstep(0.5, 0.0, d) * 0.15; }
      if (o.spires) prof += Math.max(0, noise(u * 5 + seed, v * 5)) * edge * 0.45;
      ys[i] = -30 + (Ht + 30) * Math.max(0, prof);
      const lx = u * rx, lz = v * rz;
      p.setXYZ(i, cx + lx * cs - lz * sn, ys[i], cz + lx * sn + lz * cs);
    }
    geo.computeVertexNormals();
    const nor = geo.attributes.normal, c = new THREE.Color();
    const far = o.far || 0;
    for (let i = 0; i < p.count; i++) {
      const y = ys[i], f = clamp(y / Ht, 0, 1);
      // vegetation low, bare rock high; the volcano is dark
      c.copy(cJungle).lerp(cJungle2, clamp(noise(p.getX(i) * 0.002 + seed, p.getZ(i) * 0.002) * 0.8 + 0.5, 0, 1));
      c.lerp(cRock, smoothstep(0.45, 0.8, f) * (o.volcano ? 0.9 : 0.6));
      if (o.volcano) c.lerp(cVolc, smoothstep(0.55, 0.95, f) * 0.7);
      c.lerp(cSand, smoothstep(5, 0, y) * 0.8);
      const lit = 0.5 + 0.75 * Math.max(0, nor.getX(i) * sun.x + nor.getY(i) * sun.y + nor.getZ(i) * sun.z);
      c.multiplyScalar(lit);
      // atmospheric perspective: hazier at the foot and further away
      const t = clamp(lerp(0.88 + far * 0.08, 0.38 + far * 0.22, smoothstep(0.0, 0.75, f)), 0, 0.97);
      c.lerp(haze, Math.max(t, 1 - smoothstep(0, 10, y)));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false }));
    m.frustumCulled = false;
    m.renderOrder = -5;
    return m;
  };

  // far ring: tall volcanic peaks and long ridges
  const far = [
    [0.15, 2350, 520, 380, 430, { volcano: true, far: 1 }],
    [0.9, 2300, 800, 300, 260, { ridge: 1.7, far: 1 }],
    [1.6, 2400, 600, 420, 380, { spires: true, far: 1 }],
    [2.25, 2330, 900, 340, 300, { ridge: 1.5, far: 1 }],
    [2.9, 2380, 560, 440, 460, { volcano: true, far: 1 }],
    [3.6, 2300, 780, 320, 240, { ridge: 1.6, far: 1 }],
    [4.2, 2360, 620, 400, 350, { spires: true, far: 1 }],
    [4.85, 2320, 840, 360, 280, { ridge: 1.4, far: 1 }],
    [5.5, 2390, 540, 420, 410, { volcano: true, far: 1 }],
  ];
  for (const f of far) g.add(massif(f[0], f[1], f[2], f[3], f[4], f[5]));
  // nearer, lower, greener islands (less haze) to give the horizon depth
  const near = [
    [0.55, 1450, 330, 200, 90, { pow: 1.2 }],
    [1.25, 1600, 420, 220, 120, { pow: 1.3, ridge: 1.3 }],
    [2.05, 1500, 300, 200, 80, { pow: 1.2 }],
    [3.3, 1650, 460, 240, 140, { pow: 1.4, ridge: 1.4 }],
    [4.5, 1480, 320, 190, 85, { pow: 1.2 }],
    [5.2, 1580, 400, 230, 110, { pow: 1.3 }],
    [6.0, 1520, 280, 180, 70, { pow: 1.2 }],
  ];
  for (const f of near) g.add(massif(f[0], f[1], f[2], f[3], f[4], { ...f[5], far: 0 }));
  return g;
}
