import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mulberry32, clamp } from '../core/noise.js';
import { CLIFF_POW } from '../core/terrain.js';
import { CANYON_TUNE } from './terrainMaterial.js';

// Photogrammetry canyon walls (Poly Haven CC0 cliff scans, recoloured to
// Navajo / Wingate sandstone). The procedural curtain in cliffs.js stays
// behind as backing; these scans are stacked 2-4 tiers high along both river
// walls so the face reads as massive, irregular rock instead of a layer cake.
//
// How it works
//  * Each scan (a 40-90 m long "wall" in source metres) is cut into overlapping
//    WINDOWS (index subsets over shared vertex buffers) with ragged edges, so
//    one scan gives 5-15 different pieces. Every window has 3 LODs (lod0 =
//    the shipped file, lod1/lod2 = <id>_lod1/2.glb, textureless).
//  * planCliffKit() walks both walls of the river and places windows in
//    passes (pass 0 at the talus foot, later passes stacked on top until the
//    rim). Each candidate is scored against the real terrain heightfield:
//    hard rule, no vertex closer than halfWidth + 6 to the track; soft rule,
//    as much of the scan as possible should stand in front of the heightfield
//    wall (anything behind it is buried in solid rock).
//  * One Mesh per placement, geometry swapped by camera distance.

export const KIT = {
  // ---- placement --------------------------------------------------------
  minTrackDist: 6, // every vertex stays >= halfWidth + this from the centreline (m)
  clearance: 0.4, // extra safety margin on top (grid sampling of trackDist, LOD differences)
  scale: [2.5, 6.0], // uniform scale range of a piece
  scaleBias: 0.8, // >1 favours smaller pieces (pow applied to the random)
  yaw: 15, // random yaw jitter, degrees
  step: [0.5, 0.72], // advance along the wall as a fraction of piece width (overlap)
  overlapY: [0.16, 0.30], // vertical overlap between tiers, fraction of piece height
  baseY: -0.8, // bottom of the first tier (sunk into the talus / water edge)
  setback: 1.2, // extra metres back per tier above the first
  candidates: 8, // best-of-N candidates per slot
  minVisible: 0.22, // reject candidates with less than this fraction in front of the terrain
  maxPasses: 5,
  seed: 7771,
  // piece roles, probability per slot
  buttress: 0.10, // pulled out toward the river (protruding fins)
  recess: 0.12, // pushed back (alcoves)
  // ---- LOD / culling (distance to the piece's nearest surface, metres) ----
  radiusK: 0.6, // LOD distance = centre distance - radiusK * radius (the bounding sphere overshoots the real surface)
  lod0: 45, lod1: 150, far: 720,
  castDist: 140, // castShadow only inside this
  // planar reflection pass: coarser LODs and a shorter far plane
  reflect: { lod1: 15, lod2: 70, far: 420 },
};

// source scans: file id, window width/stride in source metres (0 = whole
// scan), role weights per pass (first tier / upper tiers)
export const SOURCES = [
  { id: 'coastal_cliff_04', win: 13, stride: 5.5, w: [3, 2.2] },
  { id: 'coastal_cliff_01', win: 13, stride: 5.5, w: [3, 3] },
  { id: 'coastal_cliff_02', win: 11, stride: 5, w: [2, 2.2] },
  { id: 'namaqualand_cliff_02', win: 10, stride: 5, w: [1.4, 2.2] },
  { id: 'mountainside', win: 0, stride: 0, w: [1.6, 1.4], fin: true },
  { id: 'rock_face_01', win: 0, stride: 0, w: [0.35, 0.9], small: true },
  { id: 'rock_face_02', win: 0, stride: 0, w: [0.25, 0.7], small: true },
];

// ---------------------------------------------------------------------------
// asset loading
// ---------------------------------------------------------------------------
let WINS = null;
let ASSETS = null; // [{ def, raws:[lod0,lod1,lod2], material }]

// GLTF scene -> raw float arrays in source metres (node transform baked in)
function rawFromScene(scene) {
  scene.updateMatrixWorld(true);
  let mesh = null;
  scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  if (!mesh) return null;
  const g = mesh.geometry, m = mesh.matrixWorld, e = m.elements;
  const pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
  const n = pa.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pa, i).applyMatrix4(m);
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    if (na) {
      v.fromBufferAttribute(na, i);
      // rotation part only (the nodes carry uniform scale)
      const x = e[0] * v.x + e[4] * v.y + e[8] * v.z, y = e[1] * v.x + e[5] * v.y + e[9] * v.z, z = e[2] * v.x + e[6] * v.y + e[10] * v.z;
      const l = Math.hypot(x, y, z) || 1;
      nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
    }
    if (ua) { uv[i * 2] = ua.getX(i); uv[i * 2 + 1] = ua.getY(i); }
  }
  const ix = g.index ? g.index.array : null;
  const idx = ix ? Uint32Array.from(ix) : Uint32Array.from({ length: n }, (_, i) => i);
  let material = null;
  const mt = mesh.material;
  if (mt) material = Array.isArray(mt) ? mt[0] : mt;
  return { pos, nor, uv, idx, material };
}

// (node tests feed assets in directly)
export function _setAssets(a) { ASSETS = a; }

export async function preloadCliffKit() {
  if (ASSETS) return ASSETS;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const load = (url) => loader.loadAsync(url).then((g) => rawFromScene(g.scene)).catch(() => null);
  const res = await Promise.all(SOURCES.map(async (def) => {
    const base = `./models/cliffs/${def.id}`;
    const [r0, r1, r2] = await Promise.all([load(`${base}.glb`), load(`${base}_lod1.glb`), load(`${base}_lod2.glb`)]);
    if (!r0) return null;
    const material = makeMaterial(r0.material);
    // a missing LOD falls back to the next finer one
    return { def, raws: [r0, r1 || r0, r2 || r1 || r0], material };
  }));
  ASSETS = res.filter(Boolean);
  return ASSETS;
}

// 2D convex hull (x, z) of a point cloud, edges subdivided to <= step metres:
// the footprint used for the "stay clear of the river" rule
function footprintHull(pts, step) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1));
  const out = [];
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// windows: overlapping sub-meshes of each scan
// ---------------------------------------------------------------------------
// Assign a triangle to a window by its centroid x, with a ragged cut line so
// window edges aren't ruler-straight verticals.
function cutX(w, cy, cz) {
  return 1.1 * (0.6 * Math.sin(cy * 0.75 + w * 2.1 + cz * 0.4) + 0.4 * Math.sin(cy * 1.9 + w * 5.3));
}

export function windowsFor(asset, rand) {
  const { def, raws } = asset;
  const r0 = raws[0];
  const pos = r0.pos, nv = pos.length / 3;
  let xmin = 1e9, xmax = -1e9;
  for (let i = 0; i < nv; i++) { const x = pos[i * 3]; if (x < xmin) xmin = x; if (x > xmax) xmax = x; }
  const ranges = [];
  if (!def.win || xmax - xmin <= def.win * 1.15) ranges.push([-1e9, 1e9]);
  else {
    for (let x0 = xmin; ; x0 += def.stride) {
      let x1 = x0 + def.win;
      if (x1 >= xmax - 0.3) { x1 = 1e9; x0 = Math.max(xmin - 1, xmax - def.win); ranges.push([x0, x1]); break; }
      ranges.push([x0 <= xmin + 0.01 ? -1e9 : x0, x1]);
    }
  }
  // shared GPU attributes per LOD
  const attrs = raws.map((r, li) => (li > 0 && r === raws[li - 1]) ? null : {
    position: new THREE.BufferAttribute(r.pos, 3),
    normal: new THREE.BufferAttribute(r.nor, 3),
    uv: new THREE.BufferAttribute(r.uv, 2),
  });
  for (let li = 1; li < 3; li++) if (!attrs[li]) attrs[li] = attrs[li - 1];

  const wins = [];
  ranges.forEach(([x0, x1], wi) => {
    const idxs = raws.map((r) => {
      const P = r.pos, I = r.idx, out = [];
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const cx = (P[a] + P[b] + P[c]) / 3, cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
        const cut = def.win ? cutX(wi, cy, cz) : 0;
        if (cx >= x0 + (x0 > -1e8 ? cut : 0) && cx < x1 + (x1 < 1e8 ? cutX(wi + 1, cy, cz) : 0)) out.push(I[t], I[t + 1], I[t + 2]);
      }
      return out;
    });
    if (idxs[0].length < 600) return; // sliver
    // stats from lod0 vertices
    const I0 = idxs[0], seen = new Uint8Array(nv), vs = [];
    for (let k = 0; k < I0.length; k++) { const v = I0[k]; if (!seen[v]) { seen[v] = 1; vs.push(v); } }
    let ax = 1e9, bx = -1e9;
    const ys = new Float32Array(vs.length);
    for (let k = 0; k < vs.length; k++) { const v = vs[k]; const x = pos[v * 3]; if (x < ax) ax = x; if (x > bx) bx = x; ys[k] = pos[v * 3 + 1]; }
    ys.sort();
    const yb = ys[Math.floor(ys.length * 0.02)], yt = ys[Math.floor(ys.length * 0.995)];
    const cx = (ax + bx) / 2;
    // samples: 96 random vertices + the front-most vertex of each (x, y) cell
    const smp = [];
    for (let k = 0; k < 96; k++) {
      const v = vs[Math.floor(rand() * vs.length)];
      smp.push([pos[v * 3] - cx, pos[v * 3 + 1] - yb, pos[v * 3 + 2], 1]);
    }
    // footprint (convex hull in plan) for the clearance rule; thinned first
    const fp = [];
    for (let k = 0; k < vs.length; k += 1) { const v = vs[k]; fp.push([pos[v * 3] - cx, pos[v * 3 + 2]]); }
    const hull = footprintHull(fp, 1.2);
    const zs = smp.filter((s) => s[3]).map((s) => s[2]).sort((a, b) => a - b);
    const zMid = zs[zs.length >> 1];
    // bounding sphere (window-local coordinates are source coords: the mesh
    // matrix includes the -cx, -yb recentering, so the sphere is in source space)
    let cxs = 0, cys = 0, czs = 0;
    for (const v of vs) { cxs += pos[v * 3]; cys += pos[v * 3 + 1]; czs += pos[v * 3 + 2]; }
    cxs /= vs.length; cys /= vs.length; czs /= vs.length;
    let rr = 0;
    for (const v of vs) rr = Math.max(rr, Math.hypot(pos[v * 3] - cxs, pos[v * 3 + 1] - cys, pos[v * 3 + 2] - czs));
    const geos = idxs.map((ix, li) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', attrs[li].position);
      g.setAttribute('normal', attrs[li].normal);
      g.setAttribute('uv', attrs[li].uv);
      g.setIndex(new THREE.BufferAttribute(Uint32Array.from(ix), 1));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cxs, cys, czs), rr + 0.5);
      return g;
    });
    wins.push({
      src: asset, def, name: `${def.id}#${wi}`, geos, tris: idxs.map((a) => a.length / 3),
      cx, yb, w: bx - ax, h: yt - yb, samples: smp, hull, zMid,
      sphere: { x: cxs - cx, y: cys - yb, z: czs, r: rr + 0.5 }, // window-local
      kind: def.fin ? 'fin' : def.small ? 'small' : 'panel',
    });
  });
  return wins;
}

// ---------------------------------------------------------------------------
// planning (pure: only needs world.terrain / world.track, so it runs in node)
// ---------------------------------------------------------------------------
function pick(wins, weights, rand) {
  let tot = 0;
  for (const w of wins) tot += weights(w);
  let r = rand() * tot;
  for (const w of wins) { r -= weights(w); if (r <= 0) return w; }
  return wins[wins.length - 1];
}

export function planCliffKit(world, wins, K = KIT) {
  const terrain = world.terrain, track = world.track, map = world.map;
  const hw = map.track.halfWidth;
  const minTd = hw + K.minTrackDist + K.clearance;
  const rand = mulberry32(K.seed);
  const p = {};
  const out = [];
  const coverage = { columns: 0, covered: 0, heights: [] };
  const used = {}; let usedN = 0; // placements per source scan (variety balance)
  const wsum = SOURCES.reduce((a, d) => a + d.w[1], 0);
  const L = track.length;
  const n = Math.round(L / 2);
  const ds = L / n;
  const POWI = 1 / CLIFF_POW;
  const FOOT = 6;

  for (const side of [1, -1]) {
    // wall columns along the track
    const cols = [];
    for (let k = 0; k < n; k++) {
      track.at(k / n, p);
      const nx = p.nx * side, nz = p.nz * side;
      const { talusEnd, cliffEnd } = terrain.cliffProfile(p.x + nx * (hw + 18), p.z + nz * (hw + 18));
      const tx = p.x + nx * cliffEnd, tz = p.z + nz * cliffEnd;
      let ok = Math.abs(terrain.trackDistAt(tx, tz) - cliffEnd) < 3.5 && terrain.trackDistAt(p.x + nx * talusEnd, p.z + nz * talusEnd) > talusEnd - 3;
      for (let d = talusEnd - 4; ok && d <= cliffEnd + 6; d += 3) {
        if (terrain.shortcutDistAt(p.x + nx * d, p.z + nz * d) < 36) ok = false;
      }
      const H = terrain.plateauAt(tx, tz);
      if (H < 25) ok = false;
      cols.push({ x: p.x, z: p.z, nx, nz, talusEnd, cliffEnd, H, ok });
    }
    const hist = [];
    const top = new Float32Array(n).fill(K.baseY); // current top of the stack per column
    const done = (c) => !c.ok;
    const at = (i) => cols[((i % n) + n) % n];
    let start = cols.findIndex((c) => !c.ok);
    if (start < 0) start = 0;

    for (let pass = 0; pass < K.maxPasses; pass++) {
      let placed = 0;
      let i = start + Math.floor(rand() * 8);
      const end = start + n;
      while (i < end) {
        const col = at(i);
        if (done(col)) { i++; continue; }
        const best = bestCandidate(i, pass, col);
        if (!best) { i += 5; continue; }
        commit(best, i);
        placed++;
        i += Math.max(4, Math.round(best.win.w * best.s * lerpR(K.step) / ds));
      }
      if (!placed) break;
    }

    for (let k = 0; k < n; k++) {
      if (!cols[k].ok) continue;
      coverage.columns++;
      if (top[k] >= cols[k].H - 3) coverage.covered++;
      coverage.heights.push(top[k]);
    }

    function lerpR(r) { return r[0] + (r[1] - r[0]) * rand(); }

    function spanMinTop(i, half) {
      let m = 1e9;
      const lo = Math.round(i - half * 0.55), hi = Math.round(i + half * 0.55);
      for (let k = lo; k <= hi; k += 2) {
        const c = at(k);
        if (!c.ok) continue; // beyond the wall's end: ignore
        m = Math.min(m, top[((k % n) + n) % n]);
      }
      return m === 1e9 ? K.baseY : m;
    }

    function slopeDepth(c, y) {
      const t = Math.pow(clamp((y - FOOT) / (c.H - FOOT), 0, 1), POWI);
      return c.talusEnd + t * (c.cliffEnd - c.talusEnd);
    }

    function bestCandidate(i, pass, col) {
      let best = null;
      for (let k = 0; k < K.candidates; k++) {
        const c = evalCandidate(i, pass, col);
        if (c && (!best || c.score > best.score)) best = c;
      }
      return best;
    }

    function evalCandidate(i, pass, col) {
      const w = pick(wins, (x) => (pass === 0 ? x.src.def.w[0] : x.src.def.w[1]) * (x.kind === 'small' && pass === 0 ? 0.4 : 1), rand);
      let s = K.scale[0] + (K.scale[1] - K.scale[0]) * Math.pow(rand(), K.scaleBias);
      if (w.kind === 'small') s = Math.max(s, 3.5) * (1 + rand() * 0.2);
      const half = (w.w * s) / (2 * ds);
      const minTop = spanMinTop(i, half * 2);
      if (minTop >= col.H + 0.5) return null; // this stretch is finished
      let base = pass === 0 ? K.baseY + (rand() - 0.5) * 0.6 : minTop - (K.overlapY[0] + (K.overlapY[1] - K.overlapY[0]) * rand()) * w.h * s;
      base = Math.max(K.baseY, base);
      // never taller than the rim: shrink to fit the last tier
      if (base + w.h * s > col.H + 2.5) {
        const s2 = (col.H + 1.2 - base) / w.h;
        if (s2 < 2.0) return null;
        s = s2;
      }
      const mir = rand() < 0.5 ? -1 : 1;
      const yaw0 = Math.atan2(-col.nx, -col.nz) + (rand() * 2 - 1) * K.yaw * Math.PI / 180;
      const role = rand();
      let out_ = 0.2 + rand() * 1.8; // metres in front of the heightfield wall
      let role_ = 'wall';
      if (pass === 0 || rand() < 0.5) {
        if (role < K.buttress) { out_ = 3 + rand() * 3; role_ = 'buttress'; }
        else if (role < K.buttress + K.recess) { out_ = -(1 + rand() * 3); role_ = 'recess'; }
      }
      if (w.kind === 'fin' && pass === 0) { out_ = 3.5 + rand() * 3; role_ = 'buttress'; }
      out_ -= pass > 0 ? K.setback * Math.min(pass, 3) * 0.4 : 0;
      const ymid = base + w.h * s * 0.45;
      let D = slopeDepth(col, ymid) - out_ + w.zMid * s;
      const cs = Math.cos(yaw0), sn = Math.sin(yaw0);
      const sx = mir * s;
      const sm = w.samples, hl = w.hull;
      const ox0 = col.x, oz0 = col.z;
      // push back until every vertex clears the minimum distance to the track
      let td = 0;
      for (let it = 0; it < 6; it++) {
        const px = ox0 + col.nx * D, pz = oz0 + col.nz * D;
        let m = 1e9;
        for (let q = 0; q < hl.length; q++) {
          const lx = hl[q][0] * sx, lz = hl[q][1] * s;
          const wx = px + cs * lx + sn * lz, wz = pz - sn * lx + cs * lz;
          const d = terrain.trackDistAt(wx, wz);
          if (d < m) m = d;
        }
        td = m;
        if (m >= minTd) break;
        D += (minTd - m) + 0.05;
      }
      if (td < minTd - 0.01) return null;
      // (minTd already includes a safety margin, see KIT.clearance)
      const push = D - (slopeDepth(col, ymid) - out_ + w.zMid * s);
      // fraction of the scan standing clear of the heightfield wall
      const px = ox0 + col.nx * D, pz = oz0 + col.nz * D;
      let vis = 0, cnt = 0, high = 0;
      for (let q = 0; q < sm.length; q++) {
        if (!sm[q][3]) continue;
        const lx = sm[q][0] * sx, lz = sm[q][2] * s;
        const wx = px + cs * lx + sn * lz, wz = pz - sn * lx + cs * lz;
        const Y = base + sm[q][1] * s;
        cnt++;
        if (Y > terrain.heightAt(wx, wz) - 0.2) vis++;
        if (Y > col.H + 3) high++;
      }
      vis /= cnt;
      if (vis < K.minVisible || high / cnt > 0.1) return null;
      // buttresses and recesses are judged on role, not just visibility
      const recent = (hist.indexOf(w.src.def.id) >= 0 ? 0.12 : 0) + (hist[hist.length - 1] === w.name ? 0.3 : 0);
      const share = (used[w.src.def.id] || 0) / Math.max(usedN, 12), target = w.src.def.w[1] / wsum;
      const score = vis * 0.55 - Math.max(0, share - target) * 1.6 - Math.max(0, push - 1.5) * 0.03 + (role_ === 'buttress' ? 0.1 : 0) - recent + rand() * 0.3;
      return { win: w, s, mir, yaw: yaw0, px, pz, base, D, vis, role: role_, pass, side, i, score, half };
    }

    function commit(c, i) {
      const w = c.win;
      used[w.src.def.id] = (used[w.src.def.id] || 0) + 1; usedN++;
      hist.push(w.src.def.id); if (hist.length > 3) hist.shift();
      const hi = Math.ceil(c.half * 1.15);
      const nt = c.base + w.h * c.s;
      for (let k = i - hi; k <= i + hi; k++) {
        const kk = ((k % n) + n) % n;
        if (!cols[kk].ok) continue;
        // taper toward the piece's ends: a rounded top, not a flat shelf
        const f = 1 - Math.abs(k - i) / (hi + 1);
        const tt = c.base + (nt - c.base) * (0.55 + 0.45 * Math.min(1, f * 2.2));
        top[kk] = Math.max(top[kk], tt);
      }
      out.push(c);
    }
  }
  out.coverage = coverage;
  return out;
}

// ---------------------------------------------------------------------------
// recolour: Navajo / Wingate sandstone from the scan's luminance
// ---------------------------------------------------------------------------
const CK_GLSL = `
float ckHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ckNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ckHash(i), ckHash(i + vec2(1, 0)), f.x), mix(ckHash(i + vec2(0, 1)), ckHash(i + vec2(1, 1)), f.x), f.y);
}
float ckH1(float x) { return fract(sin(x * 12.9898 + 4.1414) * 43758.5453); }
#define CKS(r, g, b) (pow(vec3(r, g, b) / 255.0, vec3(2.2)))
`;

const CK_COLOR = `
float ckVm = 0.0;
{
  vec3 sc = diffuseColor.rgb;
  float L = dot(sc, vec3(0.2126, 0.7152, 0.0722));
  float aL = dot(textureLod(map, vec2(0.5), 11.0).rgb, vec3(0.2126, 0.7152, 0.0722)) + 1e-3;
  float rel = clamp(L / aL, 0.2, 2.4);
  // vegetation (green dominant texels) -> flat sand / rock
  float veg = smoothstep(0.1, 0.3, (sc.g - 0.5 * (sc.r + sc.b)) / max(L, 0.02));
  float detail = pow(rel, 1.15);
  detail = mix(detail, mix(1.0, detail, 0.45), veg);
  vec3 P = vCkW;
  vec2 P2 = P.xz;
  float Y = P.y;
  vec3 N0 = normalize(vCkN);
  float up = smoothstep(0.55, 0.85, N0.y);
  float sheer = 1.0 - smoothstep(0.3, 0.7, N0.y);
  float ovh = smoothstep(-0.05, -0.5, N0.y);

  // formation palette by height: Kayenta/Wingate red low, Navajo salmon-orange
  // mid, bleached buff toward the rim (same colours as the curtain in cliffs.js)
  float Yn = Y + (ckNoise(P2 * 0.02 + 5.0) - 0.5) * 9.0 + (ckNoise(P2 * 0.11) - 0.5) * 3.0;
  float tone = ckNoise(P2 * 0.05 + vec2(Y * 0.05, 0.0)) * 0.6 + ckNoise(P2 * 0.3 + vec2(0.0, Y * 0.2)) * 0.4;
  vec3 pal = mix(CKS(122., 66., 52.), mix(CKS(168., 71., 42.), CKS(200., 90., 48.), tone), smoothstep(3.0, 14.0, Yn));
  pal = mix(pal, mix(CKS(184., 104., 58.), CKS(217., 132., 70.), tone), smoothstep(20.0, 36.0, Yn));
  pal = mix(pal, CKS(230., 203., 164.), smoothstep(62.0, 100.0, Yn) * 0.55);
  vec3 col = pal * detail * (0.9 + 0.2 * ckNoise(P2 * 0.013 + 11.0));
  col *= mix(vec3(1.0), sc / max(L, 1e-3), 0.10); // a little of the scan's own hue

  // bathtub ring extent (identical formula to terrainMaterial.js)
  float ringT = ${CANYON_TUNE.ringTop.toFixed(2)}
    + (ckNoise(P2 * 0.012 + 31.0) - 0.5) * ${CANYON_TUNE.ringVar.toFixed(2)}
    + (ckNoise(P2 * 0.09 + 2.0) - 0.5) * 0.6
    + (ckNoise(P2 * 0.8 + vec2(Y * 1.3, 0.0)) - 0.5) * 0.25;
  float ringMask = smoothstep(ringT + 0.04, ringT - 0.04, Y) * smoothstep(-0.2, 0.15, Y);

  // sand lying on ledges, and over what used to be grass
  float sandPat = smoothstep(0.3, 0.55, ckNoise(P2 * 0.07 + 7.0) * 0.6 + ckNoise(P2 * 0.25 + 1.0) * 0.4);
  vec3 sandCol = mix(CKS(216., 180., 132.), CKS(227., 192., 142.), ckNoise(P2 * 0.5));
  col = mix(col, sandCol * mix(0.8, detail, 0.5), up * (0.3 + 0.5 * sandPat));
  col = mix(col, sandCol * (0.7 + 0.3 * detail), veg * 0.85);

  // desert varnish: dark streaks running down from ledge lips on steep faces
  {
    float s1 = ckNoise(P2 * 0.23);
    float sx = s1 * 0.55 + ckNoise(P2 * 0.9 + 4.0) * 0.30 + ckNoise(P2 * 2.6 + 9.0) * 0.15;
    float cellv = floor(s1 * 5.0);
    float period = 14.0 + cellv * 11.0;
    float dropd = period - mod(Y + ckH1(cellv) * period, period);
    float thr = mix(0.70, 0.55, smoothstep(0.0, period * 0.7, dropd));
    float core = smoothstep(thr, thr + 0.07, sx);
    float strong = 0.55 + 0.45 * ckNoise(P2 * 0.23 + 17.0);
    ckVm = core * smoothstep(0.0, 2.0, dropd) * (1.0 - smoothstep(0.5 * period, period, dropd)) * strong * sheer;
    ckVm *= (1.0 - ringMask * 0.85) * smoothstep(1.0, 3.0, Y);
    float pale = smoothstep(0.25, 0.6, dot(col, vec3(0.3, 0.5, 0.2)));
    vec3 vcol = mix(CKS(30., 22., 18.), CKS(47., 36., 32.), ckNoise(P2 * 3.0 + vec2(Y * 0.2, 0.0)));
    vcol = mix(vcol, CKS(106., 78., 62.), pale * 0.45);
    col = mix(col, vcol * mix(1.0, detail, 0.5), ckVm * 0.9);
  }

  // bathtub ring: chalky calcium coating up to the high-water line
  {
    float yn = clamp(Y / max(ringT, 1.0), 0.0, 1.0);
    float strk = ckNoise(P2 * 1.3 + vec2(Y * 0.12, Y * 0.09));
    float strk2 = ckNoise(P2 * 0.35 + vec2(Y * 0.3, 0.0));
    float drip = ckNoise(vec2(P2.x * 0.9 + P2.y * 0.9, Y * 0.06));
    float cov = mix(0.4, 0.78, smoothstep(0.0, 0.8, yn));
    cov *= 0.45 + 0.75 * strk * (0.6 + 0.4 * drip);
    cov *= 0.88 + 0.12 * (0.5 + 0.5 * sin(Y * 7.0 + ckNoise(P2 * 0.3) * 6.0));
    // flaked-off patches let the red rock show through (less 'painted band')
    cov *= mix(0.35, 1.0, smoothstep(0.3, 0.62, ckNoise(P2 * 0.06 + vec2(Y * 0.05, 3.0)) * 0.7 + ckNoise(P2 * 0.4 + 8.0) * 0.3));
    cov = clamp(cov * mix(1.0, 0.7, up) * 0.82, 0.0, 1.0);
    vec3 ringCol = mix(CKS(192., 168., 138.), CKS(214., 194., 166.), strk2);
    ringCol = mix(ringCol, CKS(176., 150., 122.), 0.35 * (1.0 - smoothstep(0.0, 0.35, yn)));
    ringCol = mix(ringCol, CKS(214., 190., 160.), 0.25 * smoothstep(0.85, 1.0, yn));
    col = mix(col, ringCol * mix(1.0, detail, 0.8), ringMask * cov);
  }

  col *= 1.0 - 0.4 * ovh;
  // wet band at the waterline
  {
    float wb = smoothstep(0.65, 0.05, Y) * smoothstep(-0.35, -0.02, Y);
    col = mix(col, CKS(138., 90., 56.) * mix(1.0, detail, 0.6), wb * 0.6) * (1.0 - 0.25 * wb);
  }
  diffuseColor.rgb = col;
}
`;

function makeMaterial(src) {
  const mat = new THREE.MeshStandardMaterial({
    map: src?.map || null,
    normalMap: src?.normalMap || null,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.93, // sandstone: the scan's roughness map is dropped (saves 2k textures)
    metalness: 0,
  });
  for (const t of [mat.map, mat.normalMap]) if (t) t.anisotropy = 8;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCkW;\nvarying vec3 vCkN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCkW = (modelMatrix * vec4(position, 1.0)).xyz;\nvCkN = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCkW;\nvarying vec3 vCkN;\n${CK_GLSL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${CK_COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.55, ckVm);');
  };
  mat.customProgramCacheKey = () => 'cliffkit1';
  return mat;
}

// ---------------------------------------------------------------------------
// scene object
// ---------------------------------------------------------------------------
export function createCliffKit(world) {
  if (!ASSETS || !ASSETS.length || world.map.style !== 'canyon') return null;
  if (!WINS) { const r = mulberry32(KIT.seed + 1); WINS = ASSETS.flatMap((a) => windowsFor(a, r)); } // built once, shared by level rebuilds
  const wins = WINS;
  const plan = planCliffKit(world, wins, KIT);
  const group = new THREE.Group();
  group.name = 'cliffKit';
  const pieces = [];
  const m = new THREE.Matrix4(), mt = new THREE.Matrix4(), mr = new THREE.Matrix4(), ms = new THREE.Matrix4(), mc = new THREE.Matrix4();
  const c = new THREE.Vector3();

  for (const pl of plan) {
    const w = pl.win;
    const mesh = new THREE.Mesh(w.geos[0], w.src.material);
    mesh.matrixAutoUpdate = false;
    // world = T(P) * Ry(yaw) * S(mir*s, s, s) * T(-cx, -yb, 0)
    mt.makeTranslation(pl.px, pl.base, pl.pz);
    mr.makeRotationY(pl.yaw);
    ms.makeScale(pl.mir * pl.s, pl.s, pl.s);
    mc.makeTranslation(-w.cx, -w.yb, 0);
    m.copy(mt).multiply(mr).multiply(ms).multiply(mc);
    mesh.matrix.copy(m);
    mesh.matrixWorld.copy(m);
    mesh.matrixWorldAutoUpdate = true;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.frustumCulled = true;
    // world-space bounds for LOD distance
    const sp = w.geos[0].boundingSphere;
    c.copy(sp.center).applyMatrix4(m);
    const radius = sp.radius * pl.s;
    mesh.userData.win = w.name;
    group.add(mesh);
    pieces.push({
      mesh, win: w, plan: pl, center: c.clone(), radius, d: 1e9, lod: -1, lodMain: -1, cast: false,
    });
  }
  group.updateMatrixWorld(true);

  let reflect = false;
  const cam = new THREE.Vector3();
  const R = KIT.reflect;

  function apply(p) {
    const k = reflect ? R : null;
    const L1 = k ? k.lod1 : KIT.lod0, L2 = k ? k.lod2 : KIT.lod1, F = k ? k.far : KIT.far;
    const d = p.d;
    const lim = [L1, L2, F];
    let lod = 0;
    while (lod < 3 && d > lim[lod]) lod++;
    // 6% hysteresis around a boundary so pieces don't flicker between levels
    if (!reflect) {
      if (p.lodMain >= 0 && Math.abs(p.lodMain - lod) === 1) {
        const b = lim[Math.min(p.lodMain, lod)];
        if (Math.abs(d - b) < b * 0.06) lod = p.lodMain;
      }
      p.lodMain = lod;
    }
    if (lod === 3) {
      if (p.mesh.visible) p.mesh.visible = false;
      p.lod = lod;
      return;
    }
    if (!p.mesh.visible) p.mesh.visible = true;
    if (lod !== p.lod) { p.mesh.geometry = p.win.geos[lod]; p.lod = lod; }
  }

  for (const p of pieces) apply(p); // hidden until the first update(camPos)

  return {
    group,
    pieces,
    plan,
    update(camPos) {
      cam.copy(camPos);
      for (const p of pieces) {
        p.d = Math.max(0, cam.distanceTo(p.center) - p.radius * KIT.radiusK);
        const cast = p.d < KIT.castDist;
        if (cast !== p.cast) { p.mesh.castShadow = cast; p.cast = cast; }
        apply(p);
      }
    },
    // coarser LODs / shorter range for the planar mirror pass
    setReflectPass(on) {
      if (on === reflect) return;
      reflect = on;
      for (const p of pieces) apply(p);
    },
    stats() {
      const t = [0, 0, 0];
      let vis = 0;
      for (const p of pieces) if (p.mesh.visible && p.lod >= 0 && p.lod < 3) { t[p.lod] += p.win.tris[p.lod]; vis++; }
      return { pieces: pieces.length, visible: vis, trisByLod: t, tris: t[0] + t[1] + t[2] };
    },
  };
}
