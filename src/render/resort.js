import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, smoothstep, lerp } from '../core/noise.js';
import { phParams, canvasTexture } from './props/propKit.js';

// Tropical resort on the big central island of the Coral Lagoon:
//  - a long pier the course passes UNDER (deck 5.6 m+ above the water)
//  - a row of overwater bungalows on stilts beside the racing line, joined
//    to the beach by a timber boardwalk
//  - beach bar (palapa), huts, loungers, umbrellas, dinghies, a lighthouse.
// Everything is merged per material per zone (a handful of draw calls),
// repeated bits are instanced. Stilts / pilings are registered as 'pillar'
// colliders in world.rocks (circles); nothing solid sits in the channel.

const PIER_F = 0.07; // track fraction the pier crosses
const ROW_F0 = 0.092, ROW_F1 = 0.142; // bungalow row
const BOARDWALK_F = 0.118;
const BAR_F = 0.118;
const LIGHT_F = 0.163;

// ------------------------------------------------------------------ assets
const props = {}; // id -> [{geo, mat}]
let boulder = null;
export async function preloadResort() {
  const loader = new GLTFLoader();
  const grab = (g, native) => {
    g.scene.updateMatrixWorld(true);
    const out = [];
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      out.push({ geo, mat: o.material });
    });
    // stand on y = 0, centred on xz
    const box = new THREE.Box3();
    for (const p of out) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
    const c = box.getCenter(new THREE.Vector3());
    for (const p of out) p.geo.translate(-c.x, -box.min.y, -c.z);
    return out;
  };
  await Promise.all(['wooden_stool_02', 'lifebuoy', 'wooden_crate_01'].map(async (id) => {
    const g = await loader.loadAsync(`./ph/models/${id}/${id}_2k.gltf`).catch(() => null);
    if (g) props[id] = grab(g);
  }));
  const b = await loader.loadAsync('./ph/models/boulder_01_lod.glb').catch(() => null);
  if (b) {
    const parts = grab(b);
    boulder = parts[0] || null;
    if (boulder) {
      boulder.geo.computeBoundingBox();
      const s = boulder.geo.boundingBox.getSize(new THREE.Vector3());
      boulder.geo.scale(1 / Math.max(s.x, s.z), 1 / Math.max(s.x, s.z), 1 / Math.max(s.x, s.z));
    }
  }
}

// ------------------------------------------------------------------ geometry
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), ZAX = new THREE.Vector3(0, 0, 1);

function finish(g) {
  if (g.index) g = g.toNonIndexed();
  if (!g.attributes.color) {
    const n = g.attributes.position.count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  }
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
  return g;
}
// box with metre-based UVs (tile = metres per texture repeat)
function boxG(sx, sy, sz, tile = 2) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.attributes.uv;
  const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i;
    uv.setXY(k, uv.getX(k) * dims[f][0] / tile, uv.getY(k) * dims[f][1] / tile);
  }
  return finish(g);
}
function cylG(r0, r1, h, seg = 8, tile = 2, hs = 1, open = true) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, hs, open);
  const uv = g.attributes.uv;
  const per = Math.PI * (r0 + r1) / tile;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * per, uv.getY(i) * h / tile);
  return finish(g);
}
function coneG(r, h, seg, tile = 3) {
  const g = new THREE.ConeGeometry(r, h, seg, 3, true);
  const uv = g.attributes.uv;
  const slant = Math.hypot(r, h);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (Math.PI * 2 * r / tile), uv.getY(i) * slant / tile);
  return finish(g);
}
// matrix from pos / yaw / scale
const loc = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, out = new THREE.Matrix4()) =>
  out.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, sy, sz));

function weatherY(g) {
  const p = g.attributes.position, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const wet = smoothstep(1.7, -0.1, y); // splash zone is dark
    const alg = smoothstep(-0.9, -0.1, y) * smoothstep(1.3, 0.5, y); // green band at the waterline
    let r = 1.45, gg = 1.36, b = 1.22; // sun-bleached (textures are dark: push the albedo up)
    r = lerp(r, 0.34, wet); gg = lerp(gg, 0.3, wet); b = lerp(b, 0.26, wet);
    r = lerp(r, 0.28, alg * 0.7); gg = lerp(gg, 0.42, alg * 0.7); b = lerp(b, 0.14, alg * 0.7);
    c.setXYZ(i, r, gg, b);
  }
}

// ------------------------------------------------------------------ resort
export function createResort(world) {
  const terrain = world.terrain, track = world.track;
  const hw = world.map.track.halfWidth;
  const rand = mulberry32(2024);
  const group = new THREE.Group();
  group.name = 'resort';
  const colliders = [];
  const vegExclude = [], vegExtra = [];
  let skipped = 0;

  // ---- materials
  const W = (id, o) => new THREE.MeshStandardMaterial(phParams(id, o));
  const MAT = {
    deck: W('weathered_planks', { roughness: 0.95, color: '#e9dccb' }),
    wood: W('rough_wood', { roughness: 1, color: '#ffffff' }),
    thatch: W('thatch_roof_angled', { roughness: 1, color: '#e6d9b8', normalScale: 1.2 }),
    bamboo: W('bamboo_wall', { roughness: 0.85, color: '#f2e2c2' }),
    plaster: W('white_rough_plaster', { roughness: 0.9, color: '#ffffff' }),
    metal: W('rusty_metal_02', { roughness: 0.8, metal: 0.4, color: '#b9b2a6' }),
    rock: W('rock_face_03', { roughness: 1, color: '#d6cfc5' }),
    glass: new THREE.MeshStandardMaterial({ color: '#2c3d46', roughness: 0.15, metalness: 0.2, emissive: '#ffb25a', emissiveIntensity: 0.22 }),
    lamp: new THREE.MeshStandardMaterial({ color: '#ffe3a8', emissive: '#ffcf7a', emissiveIntensity: 1.6, roughness: 0.4 }),
    cream: new THREE.MeshStandardMaterial({ color: '#f4efe4', roughness: 0.9 }),
    paintRed: new THREE.MeshStandardMaterial({ color: '#b3231c', roughness: 0.55 }),
  };
  MAT.thatch.side = THREE.DoubleSide;
  MAT.thatch.color.setRGB(1.7, 1.5, 1.1); MAT.bamboo.color.setRGB(1.5, 1.35, 1.05); MAT.deck.color.setRGB(1.5, 1.4, 1.25);
  MAT.deck.side = THREE.FrontSide;
  for (const k of ['deck', 'wood', 'thatch', 'bamboo', 'plaster', 'metal', 'rock']) MAT[k].envMapIntensity = 0.8;
  MAT.vc = new THREE.MeshStandardMaterial({ ...phParams('rough_wood', { roughness: 1 }), vertexColors: true });

  // ---- zones: merged geometry per material, culled by distance
  const zones = {};
  const zone = (name) => (zones[name] ||= { name, parts: {}, detail: {}, cx: 0, cz: 0, n: 0 });
  const part = (z, mk, geo, M, opt = {}) => {
    const g = geo.clone().applyMatrix4(M);
    if (opt.weather) weatherY(g);
    if (opt.tint) {
      const c = g.attributes.color, t = new THREE.Color(opt.tint);
      for (let i = 0; i < c.count; i++) c.setXYZ(i, t.r, t.g, t.b);
    }
    const bag = opt.detail ? z.detail : z.parts;
    (bag[mk] ||= []).push(g);
    z.cx += M.elements[12]; z.cz += M.elements[14]; z.n++;
  };
  // oriented beam between two world points
  const beam = (z, mk, a, b, w, h, opt = {}) => {
    const dir = _v2.copy(b).sub(a);
    const len = dir.length();
    _q.setFromUnitVectors(ZAX, dir.normalize());
    const mid = _v.copy(a).add(b).multiplyScalar(0.5);
    _m.compose(mid, _q, _s.set(1, 1, 1));
    part(z, mk, boxG(w, h, len, opt.tile || 2), _m.clone(), opt);
  };
  const P3 = (x, y, z) => new THREE.Vector3(x, y, z);

  // ---- helpers over the track
  const tp = {};
  const frame = (f, d) => {
    track.at(f, tp);
    return { x: tp.x + tp.nx * d, z: tp.z + tp.nz * d, tx: tp.tx, tz: tp.tz, nx: tp.nx, nz: tp.nz, ry: Math.atan2(-tp.tz, tp.tx) };
  };
  const coastD = (f, h) => {
    track.at(f, tp);
    for (let d = 90; d < 300; d += 0.5) if (terrain.heightAt(tp.x + tp.nx * d, tp.z + tp.nz * d) >= h) return d;
    return 150;
  };
  const trackSafe = (x, z, margin = 8) => terrain.trackDistAt(x, z) >= hw + margin && terrain.shortcutDistAt(x, z) >= 25;
  const addCollider = (x, z, r) => {
    if (!trackSafe(x, z)) { skipped++; return false; }
    colliders.push({ x, y: 0.5, z, r, kind: 'pillar', resort: true });
    return true;
  };
  // a timber piling / stilt down to the seabed
  const pile = (z, x, zz, topY, r, collR = 0, opt = {}) => {
    const bed = terrain.heightAt(x, zz);
    if (bed > topY - 0.4) return;
    if (!trackSafe(x, zz, 6)) { skipped++; return; }
    const bot = bed - 0.6;
    const h = topY - bot;
    const g = cylG(r, r * 0.92, h, 7, 1.6, Math.max(2, Math.round(h / 1.2)), true);
    part(z, 'vc', g, loc(x, bot + h / 2, zz, rand() * 6), { weather: true });
    if (collR && bed < 0.4) addCollider(x, zz, collR);
  };

  // ============================================================ PIER
  {
    const z = zone('pier');
    const f0 = frame(PIER_F, 0);
    const ry = Math.atan2(f0.nx, f0.nz); // local +z = n (towards the island)
    const M0 = new THREE.Matrix4().compose(P3(f0.x, 0, f0.z), new THREE.Quaternion().setFromAxisAngle(UP, ry), P3(1, 1, 1));
    // local -> world
    const L = (x, y, zz) => P3(x, y, zz).applyMatrix4(M0);
    const deckY = (d) => lerp(6.8, 1.55, smoothstep(34, 112, d));
    const D_SEA = -62, D_LAND = 112;
    // deck + girders + rails in 4 m segments
    for (let d = D_SEA + 12; d < D_LAND; d += 4) {
      const d1 = Math.min(D_LAND, d + 4);
      const a = L(0, deckY(d), d), b = L(0, deckY(d1), d1);
      a.y += 0; beam(z, 'deck', a, b, 5.2, 0.2, { tile: 2.2 });
      for (const sx of [-1.9, 1.9]) {
        const ga = L(sx, deckY(d) - 0.62, d), gb = L(sx, deckY(d1) - 0.62, d1);
        beam(z, 'vc', ga, gb, 0.32, 0.9, { weather: true });
      }
      // edge fascia + rails
      for (const sx of [-2.5, 2.5]) {
        const ra = L(sx, deckY(d) + 1.05, d), rb = L(sx, deckY(d1) + 1.05, d1);
        beam(z, 'wood', ra, rb, 0.1, 0.1, { detail: true });
        const rc = L(sx, deckY(d) + 0.55, d), rd = L(sx, deckY(d1) + 0.55, d1);
        beam(z, 'wood', rc, rd, 0.06, 0.06, { detail: true });
        const yy = deckY(d);
        part(z, 'wood', boxG(0.12, 1.05, 0.12, 1), new THREE.Matrix4().compose(L(sx, yy + 0.5, d), new THREE.Quaternion().setFromAxisAngle(UP, ry), P3(1, 1, 1)), { detail: true });
      }
    }
    // T-head platform at the seaward end
    {
      const cd = D_SEA + 6;
      const yy = deckY(0);
      part(z, 'deck', boxG(13, 0.22, 12, 2.2), new THREE.Matrix4().compose(L(0, yy, cd), new THREE.Quaternion().setFromAxisAngle(UP, ry), P3(1, 1, 1)));
      for (const sx of [-5.8, 0, 5.8]) beam(z, 'vc', L(sx, yy - 0.62, cd - 5.8), L(sx, yy - 0.62, cd + 5.8), 0.32, 0.9, { weather: true });
      // gazebo: 4 posts + thatch roof
      for (const [sx, sd] of [[-3.2, -2.8], [3.2, -2.8], [-3.2, 2.8], [3.2, 2.8]]) {
        beam(z, 'wood', L(sx, yy, cd + sd), L(sx, yy + 3.0, cd + sd), 0.22, 0.22);
      }
      const roof = coneG(5.2, 2.8, 4, 3);
      part(z, 'thatch', roof, new THREE.Matrix4().compose(L(0, yy + 4.3, cd), new THREE.Quaternion().setFromAxisAngle(UP, ry + Math.PI / 4), P3(1, 1, 1)), {});
      // benches
      for (const sx of [-4.6, 4.6]) part(z, 'wood', boxG(0.5, 0.08, 4, 1), new THREE.Matrix4().compose(L(sx, yy + 0.5, cd), new THREE.Quaternion().setFromAxisAngle(UP, ry), P3(1, 1, 1)), { detail: true });
      // corner piles
      for (const [sx, sd] of [[-5.8, -5.8], [5.8, -5.8], [-5.8, 5.8], [5.8, 5.8], [0, -5.8], [0, 5.8]]) {
        const w = L(sx, 0, cd + sd);
        pile(z, w.x, w.z, yy, 0.4, 0.85);
      }
    }
    // bents (pairs of pilings with bracing); none inside |d| < 33 so the channel stays clear
    const bents = [];
    for (let d = -36; d >= -52; d -= 8) bents.push(d);
    for (let d = 34; d <= D_LAND - 4; d += 8) bents.push(d);
    for (const d of bents) {
      const yy = deckY(d);
      for (const sx of [-1.9, 1.9]) { const w = L(sx, 0, d); pile(z, w.x, w.z, yy - 0.2, 0.38, 0.85); }
      // cross brace above the waterline (X)
      const bed = terrain.heightAt(L(0, 0, d).x, L(0, 0, d).z);
      if (bed < 1.5) {
        beam(z, 'vc', L(-1.9, 1.2, d), L(1.9, yy - 1.2, d), 0.14, 0.2, { weather: true });
        beam(z, 'vc', L(1.9, 1.2, d), L(-1.9, yy - 1.2, d), 0.14, 0.2, { weather: true });
      }
    }
    // lamps + lifebuoys
    for (let d = -40; d < 100; d += 18) {
      const yy = deckY(d);
      for (const sx of [-2.5, 2.5]) {
        beam(z, 'metal', L(sx, yy, d), L(sx, yy + 2.6, d), 0.07, 0.07, { detail: true });
        part(z, 'lamp', boxG(0.22, 0.3, 0.22, 1), new THREE.Matrix4().compose(L(sx, yy + 2.7, d), new THREE.Quaternion().setFromAxisAngle(UP, ry), P3(1, 1, 1)), { detail: true });
      }
    }
    z.landD = D_LAND; z.frame = f0;
    z.lifebuoys = [L(-2.5, deckY(-20) + 0.9, -20), L(2.5, deckY(60) + 0.9, 60), L(2.5, deckY(-4), -4)];
    z.pierL = L; z.pierRy = ry; z.deckY = deckY;
    z.crates = [L(-1.8, deckY(-48) + 0.0, -50), L(-1.6, deckY(-44), -44)];
    z.fixedCenter = L(0, 3, 25);
  }

  // ============================================================ BUNGALOWS
  const dinghySpots = [];
  const loungeSpots = []; // {x,y,z,ry}
  const umbrellaSpots = [];
  {
    const z = zone('bungalows');
    const DB = 46, DW = 59; // bungalow centre / walkway offsets from the centreline
    const floorY = 2.3;
    // lateral walkway along the offset curve
    const fs = [];
    for (let f = ROW_F0 - 0.006; f <= ROW_F1 + 0.006; f += 0.0034) fs.push(f);
    const wp = fs.map((f) => frame(f, DW));
    for (let i = 0; i < wp.length - 1; i++) {
      const a = P3(wp[i].x, floorY - 0.05, wp[i].z), b = P3(wp[i + 1].x, floorY - 0.05, wp[i + 1].z);
      beam(z, 'deck', a, b.clone().add(b.clone().sub(a).multiplyScalar(0.04)), 2.2, 0.16, { tile: 2 });
      for (const s of [-1, 1]) {
        const o = P3(-wp[i].nz * 0, 0, 0);
        const ax = a.x + wp[i].nx * s * 0.95, az = a.z + wp[i].nz * s * 0.95;
        const bx = b.x + wp[i + 1].nx * s * 0.95, bz = b.z + wp[i + 1].nz * s * 0.95;
        beam(z, 'wood', P3(ax, floorY + 0.95, az), P3(bx, floorY + 0.95, bz), 0.07, 0.07, { detail: true });
        beam(z, 'wood', P3(ax, floorY + 0.5, az), P3(bx, floorY + 0.5, bz), 0.05, 0.05, { detail: true });
        part(z, 'wood', boxG(0.09, 0.95, 0.09, 1), loc(ax, floorY + 0.5, az, wp[i].ry), { detail: true });
      }
      if (i % 2 === 0) for (const s of [-1, 1]) pile(z, wp[i].x + wp[i].nx * s * 0.9, wp[i].z + wp[i].nz * s * 0.9, floorY - 0.1, 0.16, 0.5);
    }
    // main boardwalk from the beach out to the walkway
    const dShore = coastD(BOARDWALK_F, 0.8);
    const bwF = frame(BOARDWALK_F, 0);
    {
      const steps = Math.ceil((dShore + 4 - DW) / 3);
      for (let i = 0; i < steps; i++) {
        const d0 = DW + i * 3, d1 = Math.min(dShore + 4, d0 + 3.05);
        const a = frame(BOARDWALK_F, d0), b = frame(BOARDWALK_F, d1);
        const ya = Math.max(floorY - 0.05, 0), yb = ya;
        beam(z, 'deck', P3(a.x, floorY - 0.05, a.z), P3(b.x, floorY - 0.05, b.z), 2.6, 0.16, { tile: 2 });
        for (const s of [-1, 1]) {
          const ax = a.x + a.tx * s * 1.2, az = a.z + a.tz * s * 1.2, bx = b.x + b.tx * s * 1.2, bz = b.z + b.tz * s * 1.2;
          beam(z, 'wood', P3(ax, floorY + 0.95, az), P3(bx, floorY + 0.95, bz), 0.07, 0.07, { detail: true });
          part(z, 'wood', boxG(0.09, 0.95, 0.09, 1), loc(ax, floorY + 0.5, az, a.ry), { detail: true });
          if (i % 2 === 0) pile(z, ax, az, floorY - 0.1, 0.16, 0.5);
        }
      }
      // beach end: sand-side steps
    }
    // bungalows
    const n = 7;
    for (let k = 0; k < n; k++) {
      const f = ROW_F0 + (ROW_F1 - ROW_F0) * (k / (n - 1));
      const fr = frame(f, DB);
      const M = new THREE.Matrix4().compose(P3(fr.x, 0, fr.z), new THREE.Quaternion().setFromAxisAngle(UP, fr.ry), P3(1, 1, 1));
      const Wd = (x, y, zz) => P3(x, y, zz).applyMatrix4(M);
      const at = (x, y, zz, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().multiplyMatrices(M, loc(x, y, zz, ry, sx, sy, sz));
      // local: +x tangent, +z inland, -z toward the racing channel
      part(z, 'deck', boxG(7.4, 0.22, 6.4, 2.2), at(0, floorY, 0));
      part(z, 'deck', boxG(6.4, 0.2, 4.6, 2.2), at(0, floorY - 0.01, -5.4)); // front terrace
      part(z, 'deck', boxG(2.4, 0.18, 2.6, 2.2), at(0, floorY - 0.02, 4.4)); // link to the walkway
      for (const sx of [-3.1, 3.1]) beam(z, 'vc', Wd(sx, floorY - 0.62, -7.5), Wd(sx, floorY - 0.62, 3.1), 0.28, 0.8, { weather: true });
      // walls (bamboo), door, windows
      part(z, 'bamboo', boxG(5.6, 2.5, 4.8, 2.2), at(0, floorY + 1.36, 0.2));
      part(z, 'glass', boxG(1.7, 1.55, 0.06, 1), at(-1.6, floorY + 1.5, -2.22));
      part(z, 'glass', boxG(1.7, 1.55, 0.06, 1), at(1.6, floorY + 1.5, -2.22));
      part(z, 'wood', boxG(0.9, 2.05, 0.08, 1), at(0, floorY + 1.15, -2.22), {});
      part(z, 'glass', boxG(0.06, 1.3, 1.5, 1), at(2.84, floorY + 1.5, 0.4));
      part(z, 'glass', boxG(0.06, 1.3, 1.5, 1), at(-2.84, floorY + 1.5, 0.4));
      // corner posts + roof rafters
      for (const [sx, sz] of [[-2.8, -2.2], [2.8, -2.2], [-2.8, 2.6], [2.8, 2.6]]) part(z, 'wood', boxG(0.2, 2.7, 0.2, 1), at(sx, floorY + 1.46, sz));
      // hip roof: scaled 4-sided cone with overhang, plus a second shallow layer for thickness
      const roofW = 9.6, roofD = 8.4;
      part(z, 'thatch', coneG(6.4, 3.8, 4, 3), at(0, floorY + 2.75 + 1.9, 0.1, Math.PI / 4, roofW / 1.4142 / 6.4, 1, roofD / 1.4142 / 6.4));
      // terrace posts + railing
      for (const sx of [-3.1, 0, 3.1]) part(z, 'wood', boxG(0.1, 0.95, 0.1, 1), at(sx, floorY + 0.55, -7.6), { detail: true });
      beam(z, 'wood', Wd(-3.1, floorY + 1.02, -7.6), Wd(3.1, floorY + 1.02, -7.6), 0.07, 0.07, { detail: true });
      for (const sx of [-3.1, 3.1]) beam(z, 'wood', Wd(sx, floorY + 1.02, -7.6), Wd(sx, floorY + 1.02, -3.1), 0.07, 0.07, { detail: true });
      for (const sx of [-3.1, 3.1]) part(z, 'wood', boxG(0.1, 0.95, 0.1, 1), at(sx, floorY + 0.55, -5.3), { detail: true });
      // stilts: corners + terrace edge
      const pts = [[-3.5, -3.0], [3.5, -3.0], [-3.5, 3.0], [3.5, 3.0], [-3.1, -7.5], [3.1, -7.5], [-3.1, -5.2], [3.1, -5.2], [0, -7.5], [0, 3.0]];
      for (const [sx, sz] of pts) {
        const w = Wd(sx, 0, sz);
        pile(z, w.x, w.z, floorY - 0.1, 0.2, 0.62);
      }
      // ladder into the water on the channel-side corner
      {
        const lx = k % 2 ? 3.35 : -3.35;
        for (const s of [-0.25, 0.25]) beam(z, 'wood', Wd(lx + s * 0 + (lx > 0 ? 0.05 : -0.05), floorY + 0.6, -6.2 + s * 1.2), Wd(lx + (lx > 0 ? 0.05 : -0.05), -1.4, -6.2 + s * 1.2 - 0.0), 0.06, 0.06, { weather: true, detail: true });
        for (let r = 0; r < 6; r++) {
          const yy = floorY - 0.1 - r * 0.7;
          part(z, 'wood', boxG(0.05, 0.05, 0.62, 1), at(lx + (lx > 0 ? 0.05 : -0.05), yy, -6.2), { weather: true, detail: true });
        }
      }
      // lounger spots, lanterns, dinghy
      loungeSpots.push({ p: Wd(-1.6, floorY + 0.11, -5.4), ry: fr.ry + Math.PI, zone: 'bungalows' });
      loungeSpots.push({ p: Wd(1.6, floorY + 0.11, -5.4), ry: fr.ry + Math.PI, zone: 'bungalows' });
      part(z, 'lamp', boxG(0.2, 0.28, 0.2, 1), at(-3.0, floorY + 1.15, -7.6), { detail: true });
      part(z, 'lamp', boxG(0.2, 0.28, 0.2, 1), at(3.0, floorY + 1.15, -7.6), { detail: true });
      if (k % 2 === 0) { const w = Wd(k % 4 === 0 ? -5.6 : 5.6, 0, -2.5); dinghySpots.push({ x: w.x, z: w.z, ry: fr.ry + 0.3 * (k - 3) }); }
      vegExclude.push();
    }
    // two dinghies tied up at the boardwalk
    for (const s of [-1, 1]) { const a = frame(BOARDWALK_F, DW + 18 + (s > 0 ? 14 : 0)); dinghySpots.push({ x: a.x + a.tx * 3.6 * s, z: a.z + a.tz * 3.6 * s, ry: a.ry + Math.PI / 2 + s * 0.2 }); }
    z.dShore = dShore;
  }

  // ============================================================ BEACH
  const barF = frame(BAR_F, coastD(BAR_F, 1.7));
  const platform = (z, cx, cz, ry, w, d, rampTop = 0.28) => {
    // sunken plinth so buildings sit on the slope
    let top = -1e9, bot = 1e9;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
      const x = cx + (Math.cos(ry) * sx * w / 2 + Math.sin(ry) * sz * d / 2), zz = cz + (-Math.sin(ry) * sx * w / 2 + Math.cos(ry) * sz * d / 2);
      const h = terrain.heightAt(x, zz); top = Math.max(top, h); bot = Math.min(bot, h);
    }
    const y1 = top + rampTop, y0 = bot - 0.6;
    part(z, 'deck', boxG(w, y1 - y0, d, 2.2), loc(cx, (y0 + y1) / 2, cz, ry));
    return y1;
  };
  {
    const z = zone('beach');
    // --- beach bar (palapa)
    {
      const cx = barF.x, cz = barF.z, ry = barF.ry;
      const y1 = platform(z, cx, cz, ry, 12, 12, 0.3);
      const M = new THREE.Matrix4().compose(P3(cx, y1, cz), new THREE.Quaternion().setFromAxisAngle(UP, ry), P3(1, 1, 1));
      const at = (x, y, zz, r = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().multiplyMatrices(M, loc(x, y, zz, r, sx, sy, sz));
      const Wd = (x, y, zz) => P3(x, y, zz).applyMatrix4(M);
      // 8 posts, counter arcs, thatch cone
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2 + 0.39;
        part(z, 'wood', cylG(0.17, 0.15, 3.6, 7, 1.5), at(Math.cos(a) * 5, 1.8, Math.sin(a) * 5));
      }
      part(z, 'thatch', coneG(8.4, 4.8, 12, 3), at(0, 3.5 + 2.4, 0));
      part(z, 'thatch', coneG(1.4, 0.9, 12, 3), at(0, 3.5 + 4.9, 0));
      // bar counter: arc of boxes facing the sea (-z), bar top + shelves
      for (let i = 0; i < 9; i++) {
        const a = Math.PI + (i / 8 - 0.5) * 2.2 + Math.PI / 2 * 0; // around -z side
        const ang = -Math.PI / 2 + (i / 8 - 0.5) * 2.4;
        const px = Math.cos(ang) * 3.0, pz = Math.sin(ang) * 3.0;
        part(z, 'bamboo', boxG(1.35, 1.05, 0.55, 1.5), at(px, 0.52, pz, -ang + Math.PI / 2));
        part(z, 'deck', boxG(1.45, 0.08, 0.8, 1.5), at(px, 1.08, pz, -ang + Math.PI / 2));
      }
      for (let i = 0; i < 7; i++) {
        const ang = -Math.PI / 2 + (i / 6 - 0.5) * 1.5;
        part(z, 'wood', boxG(1.0, 0.05, 0.4, 1), at(Math.cos(ang) * 4.6, 1.5 + (i % 2) * 0.5, Math.sin(ang) * 4.6, -ang + Math.PI / 2), { detail: true });
        part(z, 'lamp', boxG(0.14, 0.2, 0.14, 1), at(Math.cos(ang) * 4.6, 2.9, Math.sin(ang) * 4.6), { detail: true });
      }
      z.stools = [];
      for (let i = 0; i < 7; i++) {
        const ang = -Math.PI / 2 + (i / 6 - 0.5) * 2.1;
        z.stools.push(Wd(Math.cos(ang) * 3.95, 0.01, Math.sin(ang) * 3.95));
      }
      // jetty steps + a few umbrellas/tables outside
      for (let i = 0; i < 4; i++) {
        const a = Wd(-7 + i * 4.6, 0, -8.3);
        umbrellaSpots.push({ p: P3(a.x, terrain.heightAt(a.x, a.z), a.z), s: 1.15 + rand() * 0.25 });
      }
      vegExclude.push({ x: cx, z: cz, r: 14 });
      z.barPos = P3(cx, y1, cz);
    }
    // --- beach huts along the dry contour
    const hutF = [0.098, 0.106, 0.130, 0.139, 0.148];
    for (const f of hutF) {
      const d = coastD(f, 2.9);
      const fr = frame(f, d + 2);
      const y1 = platform(z, fr.x, fr.z, fr.ry, 6.4, 6.0, 0.3);
      const M = new THREE.Matrix4().compose(P3(fr.x, y1, fr.z), new THREE.Quaternion().setFromAxisAngle(UP, fr.ry), P3(1, 1, 1));
      const at = (x, y, zz, r = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().multiplyMatrices(M, loc(x, y, zz, r, sx, sy, sz));
      part(z, 'bamboo', boxG(4.2, 2.4, 3.6, 2.2), at(0, 1.2, 0.3));
      part(z, 'wood', boxG(0.9, 1.95, 0.08, 1), at(-0.9, 1.0, -1.53));
      part(z, 'glass', boxG(1.1, 1.0, 0.06, 1), at(1.1, 1.45, -1.53));
      part(z, 'thatch', coneG(4.6, 2.8, 4, 3), at(0, 2.35 + 1.4, 0.2, Math.PI / 4, 7.0 / 1.4142 / 4.6, 1, 6.2 / 1.4142 / 4.6));
      for (const sx of [-2.6, 2.6]) part(z, 'wood', boxG(0.16, 2.6, 0.16, 1), at(sx, 1.3, -2.4), { detail: true });
      vegExclude.push({ x: fr.x, z: fr.z, r: 7.5 });
    }
    // --- loungers + umbrellas on the sand
    for (let f = 0.090; f < 0.152; f += 0.0041) {
      if (Math.abs(f - BAR_F) < 0.009) continue;
      const d = coastD(f, 0.85);
      const fr = frame(f, d - 1.6 + rand() * 1.2);
      const ry = fr.ry + (rand() - 0.5) * 0.3;
      const t = P3(fr.tx, 0, fr.tz);
      for (const s of [-0.85, 0.85]) {
        const x = fr.x + t.x * s, zz = fr.z + t.z * s;
        loungeSpots.push({ p: P3(x, terrain.heightAt(x, zz) + 0.03, zz), ry: ry + Math.PI + (rand() - 0.5) * 0.2 });
      }
      umbrellaSpots.push({ p: P3(fr.x, terrain.heightAt(fr.x, fr.z), fr.z), s: 1 + rand() * 0.3 });
    }
    // exclusion band along the beach so palms don't grow through the loungers
    for (let f = 0.088; f < 0.153; f += 0.006) {
      const d = coastD(f, 1.2);
      const fr = frame(f, d + 4);
      vegExclude.push({ x: fr.x, z: fr.z, r: 9 });
    }
    // resort palms: tall ones framing the beach and huts
    for (let f = 0.086; f < 0.158; f += 0.0034) {
      const d = coastD(f, 2.6 + rand() * 2.0) + 3 + rand() * 8;
      const fr = frame(f, d);
      const x = fr.x + fr.tx * (rand() - 0.5) * 6, zz = fr.z + fr.tz * (rand() - 0.5) * 6;
      if (vegExclude.some((e) => Math.hypot(e.x - x, e.z - zz) < e.r * 0.8)) continue;
      vegExtra.push({ kind: rand() < 0.7 ? 'palmTall' : 'palmCluster', x, z: zz, s: 9 + rand() * 6 });
    }
  }

  // ============================================================ LIGHTHOUSE
  {
    const z = zone('light');
    const fr = frame(LIGHT_F, coastD(LIGHT_F, 3.0) + 4);
    const baseY = terrain.heightAt(fr.x, fr.z);
    const H = 25, r0 = 3.4, r1 = 2.2;
    // tapered tower, red/white bands via vertex colour on the plaster texture
    const tower = new THREE.CylinderGeometry(r1, r0, H, 20, 10, true);
    {
      const uv = tower.attributes.uv, pos = tower.attributes.position;
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const t = (pos.getY(i) + H / 2) / H;
        const band = Math.floor(t * 5 + 0.0001) % 2 === 0; // 0 base white... alternate
        const red = Math.min(4, Math.floor(t * 5 - 1e-4)) % 2 === 1;
        const c = red ? [0.62, 0.07, 0.05] : [0.95, 0.95, 0.93];
        col.set(c, i * 3);
        uv.setXY(i, uv.getX(i) * 4.5, uv.getY(i) * H / 3.2);
      }
      tower.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const tg = finish(tower);
    // bands must be crisp: split quads at band edges is overkill, vertices at 10 height segments
    // already align at multiples of 2 -> t*5 integer boundaries
    part(z, 'plasterVC', tg, loc(fr.x, baseY + H / 2 - 1.2, fr.z));
    part(z, 'plaster', cylG(4.2, 3.6, 2.2, 20, 3, 1, false), loc(fr.x, baseY + 0.2, fr.z));
    // gallery
    const gy = baseY - 1.2 + H;
    part(z, 'metal', cylG(3.6, 3.2, 0.3, 20, 2, 1, false), loc(fr.x, gy, fr.z));
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI * 2;
      part(z, 'metal', boxG(0.06, 1.0, 0.06, 1), loc(fr.x + Math.cos(a) * 3.5, gy + 0.65, fr.z + Math.sin(a) * 3.5));
    }
    part(z, 'metal', cylG(3.52, 3.52, 0.06, 20, 2, 1, true), loc(fr.x, gy + 1.15, fr.z));
    // lantern room + red cap
    part(z, 'glass', cylG(1.55, 1.55, 2.2, 14, 2, 1, true), loc(fr.x, gy + 1.25, fr.z));
    part(z, 'lamp', cylG(0.5, 0.5, 1.2, 10, 1, 1, false), loc(fr.x, gy + 1.2, fr.z));
    part(z, 'paintRed', coneG(2.1, 1.7, 14, 3), loc(fr.x, gy + 3.2, fr.z));
    part(z, 'metal', cylG(0.04, 0.04, 1.6, 5, 1), loc(fr.x, gy + 4.8, fr.z));
    part(z, 'wood', boxG(1.1, 2.3, 0.15, 1), loc(fr.x + Math.cos(fr.ry + 1.6) * 0, baseY + 1.3, fr.z - r0 + 0.5)); // door
    // boulders around the foot
    z.boulders = [];
    for (let i = 0; i < 16; i++) {
      const a = rand() * Math.PI * 2, rr = 4.2 + rand() * 4.5;
      const x = fr.x + Math.cos(a) * rr, zz = fr.z + Math.sin(a) * rr;
      const h = terrain.heightAt(x, zz);
      if (h < -0.4) continue;
      z.boulders.push({ x, y: h - 0.5, z: zz, s: 1.8 + rand() * 3.2, ry: rand() * 6 });
    }
    z.fixedCenter = P3(fr.x, baseY + 8, fr.z);
    vegExclude.push({ x: fr.x, z: fr.z, r: 10 });
    z.lh = { x: fr.x, z: fr.z, y: gy + 1.2 };
  }

  // ============================================================ INSTANCED PROPS
  const instances = []; // {mesh, zoneName}
  const addInst = (zoneName, geo, mat, matrices, opt = {}) => {
    if (!matrices.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => im.setMatrixAt(i, m));
    if (opt.colors) opt.colors.forEach((c, i) => im.setColorAt(i, new THREE.Color(c)));
    im.castShadow = !!opt.shadow; im.receiveShadow = true;
    im.computeBoundingSphere();
    im.userData.zone = zoneName; im.userData.detail = !!opt.detail;
    instances.push(im);
    return im;
  };
  // loungers
  {
    const frame1 = [], cush = [];
    const wd = (g, x, y, zz, rx = 0) => { g.rotateX(rx); g.translate(x, y, zz); return g; };
    const parts = [];
    for (const sx of [-0.3, 0.3]) for (const sz of [-0.85, 0.85]) parts.push(boxG(0.05, 0.28, 0.05, 1).translate(sx, 0.14, sz));
    parts.push(boxG(0.7, 0.06, 1.2, 1).translate(0, 0.3, 0.3));
    const back = boxG(0.7, 0.06, 0.85, 1); back.rotateX(0.95); back.translate(0, 0.62, -0.45); parts.push(back);
    const lg = mergeGeometries(parts.map(finish));
    const cp = [];
    const c1 = boxG(0.62, 0.09, 1.18, 1).translate(0, 0.37, 0.3); cp.push(c1);
    const c2 = boxG(0.62, 0.09, 0.82, 1); c2.rotateX(0.95); c2.translate(0, 0.66, -0.43); cp.push(c2);
    const cg = mergeGeometries(cp.map(finish));
    const mats = loungeSpots.map((s) => new THREE.Matrix4().compose(s.p, new THREE.Quaternion().setFromAxisAngle(UP, s.ry), P3(1, 1, 1)));
    const cols = loungeSpots.map((_, i) => ['#f6f1e6', '#2aa6b5', '#f26d5b', '#f6f1e6', '#f4c542'][i % 5]);
    const zn = (i) => loungeSpots[i].zone || 'beach';
    // group by zone so distance culling stays local
    for (const name of ['bungalows', 'beach']) {
      const idx = loungeSpots.map((s, i) => i).filter((i) => zn(i) === name);
      addInst(name, lg, MAT.wood, idx.map((i) => mats[i]), { detail: true, shadow: true });
      addInst(name, cg, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 }), idx.map((i) => mats[i]), { detail: true, colors: idx.map((i) => cols[i]) });
    }
  }
  // umbrellas (striped canopy + pole)
  {
    const stripes = canvasTexture(256, 8, (g, w, h) => {
      for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#c9c9c9'; g.fillRect(i * 16, 0, 16, h); }
    });
    const canopy = new THREE.ConeGeometry(1.55, 0.55, 16, 1, true);
    canopy.translate(0, 2.05, 0);
    const uvc = canopy.attributes.uv; for (let i = 0; i < uvc.count; i++) uvc.setXY(i, uvc.getX(i), uvc.getY(i));
    const mat = new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.85, side: THREE.DoubleSide });
    const pole = cylG(0.025, 0.025, 2.3, 5, 1).translate(0, 1.15, 0);
    const mats = umbrellaSpots.map((u, i) => new THREE.Matrix4().compose(u.p.clone().add(P3(0, 0, 0)), new THREE.Quaternion().setFromAxisAngle(UP, i), P3(u.s, u.s, u.s)));
    const cols = umbrellaSpots.map((_, i) => ['#ef5b4c', '#1fa3b8', '#f4b83a', '#f7f7f0', '#2f7fd1'][i % 5]);
    addInst('beach', canopy, mat, mats, { detail: true, shadow: true, colors: cols });
    addInst('beach', pole, MAT.metal, mats, { detail: true });
  }
  // dinghies
  let dinghyMesh = null, seatMesh = null;
  const dinghies = dinghySpots.filter((d) => trackSafe(d.x, d.z, 14));
  {
    const hull = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    hull.scale(1.7, 0.62, 0.72);
    const p = hull.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i); if (x > 0) p.setZ(i, p.getZ(i) * (1 - 0.85 * Math.pow(x / 1.7, 2))); }
    hull.computeVertexNormals();
    const hg = hull;
    const seats = mergeGeometries([boxG(0.5, 0.05, 1.0, 1).translate(0.2, 0.0, 0), boxG(0.4, 0.05, 0.8, 1).translate(-0.9, 0.0, 0), boxG(0.4, 0.05, 0.6, 1).translate(1.0, 0.02, 0)].map(finish));
    const mats = dinghies.map(() => new THREE.Matrix4());
    const cols = dinghies.map((_, i) => ['#f3efe4', '#2b79c2', '#d9473a', '#f3efe4', '#e8b43a', '#2aa6a0'][i % 6]);
    dinghyMesh = addInst('bungalows', hg, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.05, side: THREE.DoubleSide }), mats, { colors: cols, shadow: true });
    seatMesh = addInst('bungalows', seats, MAT.wood, mats.map((m) => m.clone()), {});
    if (dinghyMesh) dinghyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (seatMesh) seatMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  // Poly Haven props: stools at the bar, lifebuoys on the pier, crates
  {
    const stools = zones.beach.stools || [];
    const place = (id, pts, zoneName, scale = 1) => {
      if (!props[id]) return;
      const mats = pts.map((p, i) => new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromAxisAngle(UP, i * 2.1), P3(scale, scale, scale)));
      for (const pr of props[id]) addInst(zoneName, pr.geo, pr.mat, mats, { detail: true, shadow: true });
    };
    place('wooden_stool_02', stools, 'beach');
    place('lifebuoy', zones.pier.lifebuoys, 'pier');
    place('wooden_crate_01', zones.pier.crates, 'pier', 1);
    if (!props.wooden_stool_02) { // fallback stools
      const sg = mergeGeometries([cylG(0.17, 0.17, 0.05, 8, 1, 1, false).translate(0, 0.62, 0), cylG(0.03, 0.03, 0.6, 5, 1).translate(0, 0.3, 0)].map(finish));
      addInst('beach', sg, MAT.wood, stools.map((p) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)), { detail: true });
    }
    if (boulder && zones.light.boulders.length) {
      const mats = zones.light.boulders.map((b) => new THREE.Matrix4().compose(P3(b.x, b.y, b.z), new THREE.Quaternion().setFromAxisAngle(UP, b.ry), P3(b.s, b.s, b.s)));
      addInst('light', boulder.geo, boulder.mat, mats, { shadow: true });
    }
  }

  // ============================================================ build meshes
  const matFor = (k) => (k === 'plasterVC' ? MAT.vc2 : MAT[k]);
  MAT.vc2 = new THREE.MeshStandardMaterial({ ...phParams('white_rough_plaster', { roughness: 0.9 }), vertexColors: true });
  const zoneList = [];
  for (const z of Object.values(zones)) {
    const g = new THREE.Group();
    g.name = 'resort_' + z.name;
    const mk = (bag, detail) => {
      for (const [k, list] of Object.entries(bag)) {
        const geo = mergeGeometries(list, false);
        geo.computeBoundingSphere();
        const mat = matFor(k);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = !['glass', 'lamp'].includes(k) && !detail;
        mesh.receiveShadow = true;
        mesh.userData.detail = detail;
        g.add(mesh);
      }
    };
    mk(z.parts, false); mk(z.detail, true);
    const c = z.fixedCenter || new THREE.Vector3(z.cx / Math.max(1, z.n), 0, z.cz / Math.max(1, z.n));
    zoneList.push({ name: z.name, group: g, cx: c.x, cz: c.z, rad: z.name === 'pier' ? 130 : z.name === 'light' ? 40 : 100 });
    group.add(g);
  }
  for (const im of instances) {
    const zn = zoneList.find((z) => z.name === im.userData.zone);
    if (zn) zn.group.add(im);
  }

  // ---- register colliders with physics (world.rocks is terrain.rocks)
  let registered = false;
  const register = () => {
    if (registered) return;
    registered = true;
    for (const c of colliders) world.rocks.push(c);
  };
  register();

  // ---- hooks for the vegetation system
  world.vegExclude = (world.vegExclude || []).concat(vegExclude);
  world.vegExtra = (world.vegExtra || []).concat(vegExtra);

  // ---- per-frame: dinghies bob, distance culling
  const _p = new THREE.Vector3(), _qq = new THREE.Quaternion(), _sc = new THREE.Vector3(1, 1, 1);
  let cullT = 0;
  const update = (dt, cam) => {
    const t = world.time || 0;
    if (dinghyMesh) {
      dinghies.forEach((d, i) => {
        const wy = world.waves.heightAt ? world.waves.heightAt(d.x, d.z, t) : 0;
        _qq.setFromEuler(_e.set(Math.sin(t * 1.3 + i) * 0.05, d.ry + Math.sin(t * 0.4 + i * 2) * 0.1, Math.cos(t * 1.1 + i * 1.7) * 0.06, 'YXZ'));
        _m.compose(_p.set(d.x, wy - 0.18, d.z), _qq, _sc);
        dinghyMesh.setMatrixAt(i, _m);
        seatMesh.setMatrixAt(i, _m);
      });
      dinghyMesh.instanceMatrix.needsUpdate = true;
      seatMesh.instanceMatrix.needsUpdate = true;
      dinghyMesh.computeBoundingSphere?.();
      dinghyMesh.boundingSphere = null; seatMesh.boundingSphere = null;
      dinghyMesh.frustumCulled = seatMesh.frustumCulled = false;
    }
    if (cam) {
      cullT -= dt;
      if (cullT <= 0) {
        cullT = 0.25;
        for (const z of zoneList) {
          const dist = Math.hypot(cam.x - z.cx, cam.z - z.cz);
          z.group.visible = dist < z.rad + 750;
          const near = dist < z.rad + 260;
          z.group.children.forEach((c) => { if (c.userData.detail) c.visible = near; });
        }
      }
    }
  };

  return { group, update, colliders, stats: { colliders: colliders.length, skipped, zones: zoneList.map((z) => z.name) } };
}
