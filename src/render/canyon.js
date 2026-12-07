import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, smoothstep, clamp, lerp } from '../core/noise.js';

// Canyon dressing (Glen Canyon / Antelope Canyon / Horseshoe Bend references,
// see docs/canyon-reference.md). Bare desert: NO plants anywhere.
// - rockfall: power-law boulder fields at the cliff foot along the river
//   (procedural angular sandstone blocks + photo-scanned Poly Haven boulders,
//   chalk "bathtub ring" on their lower half, dark wet band at the waterline)
// - sand: sandbars on the inside of bends, wind-rippled drifts on the plateau
// - plateau: balanced-rock hoodoos, slickrock domes, scattered loose blocks
// - a weathered steel-cable footbridge strung rim to rim over the north straight
// - slot canyon: wedged chockstones, light beams and dust motes
// Everything repeated is instanced in spatial chunks and distance-culled.

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _e = new THREE.Euler(), _c = new THREE.Color();
const DUST = new THREE.Color('#ffd8a8');

// --- tunables ---------------------------------------------------------------
const RING_Y = 6.5; // same high-water line as the cliffs (terrainMaterial CANYON_TUNE.ringTop; water is y = 0)
const WIND = new THREE.Vector2(Math.cos(0.35), Math.sin(0.35)); // prevailing wind (x, z); ripples run across it
const COUNTS = { small: 1500, apron: 3200, medium: 110, giants: 5, plateauRocks: 520, domes: 30, drifts: 110, bars: 16 };
const CHUNK = 112; // metres per instancing chunk
const CULL = { small: 230, medium: 420, plateauRocks: 260, domes: 650, drifts: 420 };

// ---------------------------------------------------------------------------
const texCache = new Map();
const tl = new THREE.TextureLoader();
function tex(f, srgb, rx = 1, ry = 1) {
  const key = `${f}|${srgb}|${rx}|${ry}`;
  if (texCache.has(key)) return texCache.get(key);
  const t = tl.load(`./ph/tex/${f}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

function canvasTex(size, draw, srgb) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// wind ripples (5-15 cm apart): crests run across the wind, which blows along +u
function rippleNormalTexture() {
  return canvasTex(256, (ctx, N) => {
    const H = new Float32Array(N * N);
    const TAU = Math.PI * 2;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const ph = TAU * (12 * u + 0.35 * Math.sin(TAU * (2 * v + 0.3 * Math.sin(TAU * u))) + 0.12 * Math.sin(TAU * (5 * u + 3 * v)));
      H[y * N + x] = Math.sin(ph) + 0.28 * Math.sin(2 * ph + 0.8); // slightly asymmetric (steeper lee face)
    }
    const img = ctx.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const g = (xx, yy) => H[((yy + N) % N) * N + ((xx + N) % N)];
      const dx = (g(x + 1, y) - g(x - 1, y)) * 0.9, dy = (g(x, y + 1) - g(x, y - 1)) * 0.9;
      const l = Math.hypot(dx, dy, 1);
      const o = (y * N + x) * 4;
      img.data[o] = (-dx / l * 0.5 + 0.5) * 255;
      img.data[o + 1] = (-dy / l * 0.5 + 0.5) * 255;
      img.data[o + 2] = (1 / l * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, false);
}

function woodTexture() {
  return canvasTex(128, (ctx, N) => {
    const r = mulberry32(5);
    ctx.fillStyle = '#7b6650'; ctx.fillRect(0, 0, N, N);
    for (let i = 0; i < 140; i++) {
      const y = r() * N, l = 0.35 + r() * 0.65;
      ctx.strokeStyle = `rgba(${40 + r() * 40},${30 + r() * 30},${20 + r() * 20},${0.18 + r() * 0.3})`;
      ctx.lineWidth = 0.5 + r() * 1.6;
      ctx.beginPath(); ctx.moveTo(0, y);
      ctx.bezierCurveTo(N * 0.3, y + (r() - 0.5) * 4, N * 0.6, y + (r() - 0.5) * 4, N * l, y + (r() - 0.5) * 3);
      ctx.stroke();
    }
    for (let i = 0; i < 3; i++) { // knots
      const x = r() * N, y = r() * N;
      ctx.fillStyle = 'rgba(30,20,12,0.5)'; ctx.beginPath(); ctx.ellipse(x, y, 3 + r() * 3, 1.5 + r() * 2, 0, 0, 7); ctx.fill();
    }
  }, true);
}

// Chalk ring + wet band + dust on top, optionally world-space triplanar texturing
// (so procedural rocks of any size share the same grain density).
function patchRock(mat, { tri = 0 } = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nvarying vec3 vWn;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { vec3 on_ = objectNormal;
        #ifdef USE_INSTANCING
          on_ = mat3(instanceMatrix) * on_;
        #endif
          vWn = normalize(mat3(modelMatrix) * on_); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 wp_ = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp_ = instanceMatrix * wp_;
        #endif
          vWp = (modelMatrix * wp_).xyz; }`);
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nvarying vec3 vWn;');
    if (tri) {
      f = f.replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec3 bw_ = pow(abs(vWn), vec3(4.0)); bw_ /= (bw_.x + bw_.y + bw_.z);
          vec4 tx_ = texture2D(map, vWp.zy * ${tri.toFixed(3)}) * bw_.x + texture2D(map, vWp.xz * ${tri.toFixed(3)}) * bw_.y + texture2D(map, vWp.xy * ${tri.toFixed(3)}) * bw_.z;
          diffuseColor *= tx_;
        #endif`);
    }
    f = f.replace('#include <color_fragment>', `#include <color_fragment>
      {
        float wob_ = (sin(vWp.x * 2.7 + vWp.z * 1.9) + sin(vWp.x * 6.1 - vWp.z * 4.3) * 0.6) * 0.12;
        float ring_ = 1.0 - smoothstep(${RING_Y.toFixed(2)} - 0.35 + wob_, ${RING_Y.toFixed(2)} + 0.05 + wob_, vWp.y);
        float lum_ = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));
        float film_ = smoothstep(0.35, 0.7, fract(sin(dot(floor(vWp.xz * 0.6), vec2(12.9898, 78.233))) * 43758.5453));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.52, 0.42) * (0.7 + 0.6 * lum_), ring_ * (0.18 + 0.32 * film_));
        float wet_ = 1.0 - smoothstep(0.0, 0.45, vWp.y + wob_ * 0.5);
        diffuseColor.rgb *= 1.0 - 0.45 * wet_;
        float up_ = smoothstep(0.6, 0.95, vWn.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.34, 0.18) * (0.8 + 0.5 * lum_), up_ * 0.38);
      }`);
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `canyonrock${tri}`;
  return mat;
}

// angular, partly-rounded sandstone block (fractured along a few joint planes)
function makeBlockGeo(seed, detail = 2) {
  const r = mulberry32(seed);
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  const pos = g.attributes.position, v = new THREE.Vector3();
  const planes = [];
  const np = 4 + ((r() * 3) | 0);
  for (let i = 0; i < np; i++) planes.push([new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.9, r() - 0.5).normalize(), 0.58 + r() * 0.25]);
  const ax = [0.9 + r() * 0.5, 0.65 + r() * 0.3, 0.8 + r() * 0.45];
  const ph = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nrm = Math.pow(v.x ** 4 + v.y ** 4 + v.z ** 4, 0.25);
    v.multiplyScalar(lerp(1, 1 / nrm, 0.5));
    v.multiplyScalar(1 + 0.07 * Math.sin(v.x * 5 + ph[0]) * Math.sin(v.z * 4.3 + ph[1]) + 0.04 * Math.sin(v.y * 7 + ph[2]));
    for (const [n, off] of planes) {
      const d = v.dot(n) - off;
      if (d > 0) v.addScaledVector(n, -d);
    }
    v.x *= ax[0]; v.y *= ax[1]; v.z *= ax[2];
    if (v.y < -0.45) v.y = -0.45;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g = mergeVertices(g, 1e-4);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// slickrock dome: flat-ish whaleback that sinks into the plateau at its rim
function makeDomeGeo() {
  const g = new THREE.PlaneGeometry(2, 2, 30, 30).rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const d = Math.hypot(x, z) * (1 + 0.14 * Math.sin(a * 3 + 1) + 0.08 * Math.sin(a * 5 - 2));
    const y = d >= 1 ? -0.25 : Math.max(-0.25, Math.pow(1 - d * d, 0.75) * 1.05 - 0.2);
    pos.setY(i, y);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

// wind-drift: crescent mound, gentle windward slope, steep slip face on the lee (+x)
function makeDriftGeo() {
  const N = 24;
  const g = new THREE.PlaneGeometry(2, 2, N, N).rotateX(-Math.PI / 2);
  const pos = g.attributes.position, uv = g.attributes.uv;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let u = x * 0.9 - 0.25;
    if (u > 0) u *= 1.9;
    const horn = 0.18 * Math.abs(z) * (x < 0 ? 0 : 1); // barchan horns trail downwind
    const rr = Math.hypot(u, z / 0.8 + 0.0) + horn * 0;
    const y = rr >= 1 ? -0.18 : Math.max(-0.18, Math.pow(1 - rr * rr, 1.15) - 0.18);
    pos.setY(i, y);
    uv.setXY(i, x * 4, z * 4);
    const t = clamp(y + 0.2, 0, 1);
    col[i * 3] = 0.86 + 0.14 * t; col[i * 3 + 1] = 0.74 + 0.16 * t; col[i * 3 + 2] = 0.55 + 0.2 * t;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// Groups instance data into CHUNK-sized InstancedMeshes (each frustum-culled on
// its own, plus a distance cull in update()).
function buildChunks(group, chunks, items, geo, mat, { far, shadow = false, receive = true }) {
  const cells = new Map();
  for (const it of items) {
    const k = `${Math.floor(it.x / CHUNK)},${Math.floor(it.z / CHUNK)}`;
    let c = cells.get(k);
    if (!c) cells.set(k, (c = []));
    c.push(it);
  }
  for (const list of cells.values()) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    let sx = 0, sz = 0;
    list.forEach((it, i) => {
      _q.setFromEuler(_e.set(it.rx || 0, it.yaw, it.rz || 0));
      _m.compose(_p.set(it.x, it.y, it.z), _q, _s.set(it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, _m);
      if (it.tint !== undefined) mesh.setColorAt(i, _c.setRGB(it.tint * (1 + it.hue * 0.1), it.tint, it.tint * (1 - it.hue * 0.12)));
      sx += it.x; sz += it.z;
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = shadow; mesh.receiveShadow = receive;
    group.add(mesh);
    chunks.push({ mesh, cx: sx / list.length, cz: sz / list.length, rad: mesh.boundingSphere.radius, far });
  }
}

// photo-scanned boulders (Poly Haven CC0), loaded once
const SCANS = ['namaqualand_boulder_04', 'namaqualand_boulder_03', 'boulder_01'];
let scanPromise = null;
function loadScans() {
  if (scanPromise) return scanPromise;
  const loader = new GLTFLoader();
  scanPromise = Promise.all(SCANS.map((id) => loader.loadAsync(`./ph/models/${id}_lod.glb`).catch(() => null))).then((res) => {
    const out = [];
    for (const g of res) {
      if (!g) { out.push(null); continue; }
      let mesh = null;
      g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
      if (!mesh) { out.push(null); continue; }
      const geo = mesh.geometry.clone();
      geo.applyMatrix4(mesh.matrixWorld);
      geo.computeBoundingBox();
      const b = geo.boundingBox, c = b.getCenter(new THREE.Vector3());
      geo.translate(-c.x, -b.min.y, -c.z);
      const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
      geo.scale(1 / half, 1 / half, 1 / half);
      geo.computeBoundingSphere();
      // sandstone tint on top of the scan's own albedo
      const mat = mesh.material.clone();
      mat.color.setRGB(1.55, 1.05, 0.72);
      mat.envMapIntensity = 1;
      patchRock(mat, { tri: 0 });
      out.push({ geo, mat, height: (b.max.y - b.min.y) / half });
    }
    return out;
  });
  return scanPromise;
}

export function createCanyon(world) {
  const map = world.map, terrain = world.terrain;
  const group = new THREE.Group();
  const rand = mulberry32(31337);
  const hw = map.track.halfWidth;
  const shw = map.shortcut ? map.shortcut.halfWidth : 0;
  const ext = terrain.ext;
  const track = world.track;
  const n = {};
  const chunks = [];
  const P = {};
  const rr = (a, b) => a + (b - a) * rand();
  const gauss = () => (rand() + rand() + rand() - 1.5) * 0.8165 * 2;

  const rockRocks = world.rocks || [];
  const nearRock = (x, z, r) => {
    for (const k of rockRocks) if ((k.x - x) ** 2 + (k.z - z) ** 2 < (k.r + r + 1.5) ** 2) return true;
    return false;
  };
  const awayFromSlot = (x, z, r) => !map.shortcut || terrain.shortcutDistAt(x, z) > shw + 8 + r;

  // sample a spot on the river bank at lateral distance d from the channel centreline
  const bankSpot = (dMin, dMax, bias = 1.5) => {
    track.at(rand(), P);
    const side = rand() < 0.5 ? -1 : 1;
    const d = dMin + (dMax - dMin) * Math.pow(rand(), bias);
    return { x: P.x + P.nx * side * d, z: P.z + P.nz * side * d };
  };

  // --- materials --------------------------------------------------------------
  const rockMat = patchRock(new THREE.MeshStandardMaterial({
    color: '#f3b78c', map: tex('cliff_side/diff', true), roughness: 0.96, metalness: 0,
  }), { tri: 0.34 });
  const domeMat = patchRock(new THREE.MeshStandardMaterial({
    color: '#efc796', map: tex('sandstone_cracks/diff', true), roughness: 1, metalness: 0,
  }), { tri: 0.1 });
  const ripple = rippleNormalTexture();
  const sandMat = new THREE.MeshStandardMaterial({
    color: '#e6c08c', roughness: 1, metalness: 0, vertexColors: true,
    normalMap: ripple, normalScale: new THREE.Vector2(1.1, 1.1),
  });
  ripple.repeat.set(6, 6);
  const barMaterial = new THREE.MeshStandardMaterial({
    color: '#ffffff', roughness: 0.95, metalness: 0, vertexColors: true, transparent: true, depthWrite: false,
    normalMap: ripple, normalScale: new THREE.Vector2(0.9, 0.9), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });

  // ====================== ROCKFALL / TALUS ====================================
  const blockGeos = [makeBlockGeo(11, 2), makeBlockGeo(23, 2), makeBlockGeo(37, 2), makeBlockGeo(53, 3)];
  const smallBy = blockGeos.map(() => []);
  const placed = []; // [x, z, r] for big stuff, to avoid overlaps
  const mediums = [], giants = [];

  const tooClose = (x, z, r) => {
    for (const q of placed) if ((q[0] - x) ** 2 + (q[1] - z) ** 2 < (q[2] + r) ** 2 * 0.55) return true;
    return false;
  };
  const ok = (x, z, r, hMin) => {
    const td = terrain.trackDistAt(x, z);
    if (td < hw + 3 + r * 0.8) return null; // never in/near the racing channel
    if (!awayFromSlot(x, z, r)) return null;
    const h = terrain.heightAt(x, z);
    if (h < hMin) return null; // not deeper than ~1 m of water
    terrain.normalAt(x, z, n);
    if (n.y < 0.3) return null;
    return h;
  };

  // giants: house-sized blocks that fell from the cliffs (boulder_01 scan)
  for (let tries = 0; tries < 4000 && giants.length < COUNTS.giants; tries++) {
    const r = rr(4, 6);
    const s = bankSpot(hw + 7 + r * 0.4, hw + 14 + r * 0.3, 1);
    const h = ok(s.x, s.z, r, -0.4);
    if (h === null || h < 0.5 || h > 8) continue;
    if (giants.some((g) => (g.x - s.x) ** 2 + (g.z - s.z) ** 2 < 70 * 70)) continue;
    giants.push({ x: s.x, z: s.z, y: h - r * 0.35, r });
    placed.push([s.x, s.z, r]);
  }
  // medium blocks (scans) and rubble clusters of small blocks
  const clusters = [];
  for (let tries = 0; tries < 6000 && clusters.length < 170; tries++) {
    const s = bankSpot(hw + 5.5, hw + 15, 1.2);
    if (ok(s.x, s.z, 0.5, -0.9) === null) continue;
    clusters.push({ ...s, rad: rr(3, 9) });
  }
  for (let tries = 0; tries < 9000 && mediums.length < COUNTS.medium; tries++) {
    const r = Math.min(3.4, 1 / Math.pow(rand(), 0.62) * 0.9); // power law, mostly 1-2 m
    let x, z;
    if (rand() < 0.7 && clusters.length) {
      const c = clusters[(rand() * clusters.length) | 0];
      x = c.x + gauss() * c.rad; z = c.z + gauss() * c.rad;
    } else { const s = bankSpot(hw + 5, hw + 14, 1.2); x = s.x; z = s.z; }
    const h = ok(x, z, r, -0.9 + r * 0.25);
    if (h === null || tooClose(x, z, r)) continue;
    mediums.push({ x, z, y: h - r * 0.3, r });
    placed.push([x, z, r]);
  }
  for (let tries = 0; tries < 40000 && smallBy.reduce((a, l) => a + l.length, 0) < COUNTS.small; tries++) {
    // power law: many 0.15-0.4 m radius, a tail up to ~0.9 m (diameters 0.3-1.8 m)
    const r = Math.min(0.95, 0.14 / Math.pow(rand(), 0.55));
    let x, z;
    if (rand() < 0.8 && clusters.length) {
      const c = clusters[(rand() * clusters.length) | 0];
      x = c.x + gauss() * c.rad * 1.2; z = c.z + gauss() * c.rad * 1.2;
    } else { const s = bankSpot(hw + 4, hw + 18, 1.0); x = s.x; z = s.z; }
    const h = ok(x, z, r, -0.9 + r * 0.3);
    if (h === null || nearRock(x, z, r)) continue;
    const v = (rand() * smallBy.length) | 0;
    smallBy[v].push({
      x, z, y: h - r * 0.3 * rand(), sx: r * rr(0.8, 1.4), sy: r * rr(0.55, 1.0), sz: r * rr(0.8, 1.4),
      yaw: rand() * 6.28, rx: (rand() - 0.5) * 0.7, rz: (rand() - 0.5) * 0.7, tint: rr(0.78, 1.12), hue: rand() - 0.5,
    });
  }
  // scree apron: a continuous skirt of fallen blocks where the talus meets the
  // cliff, so the wall foot never reads as one clean line
  {
    const cp = {};
    for (let tries = 0; tries < 60000 && smallBy.reduce((a, l) => a + l.length, 0) < COUNTS.small + COUNTS.apron; tries++) {
      track.at(rand(), cp);
      const side = rand() < 0.5 ? -1 : 1;
      const mx = cp.x + cp.nx * side * (hw + 18), mz = cp.z + cp.nz * side * (hw + 18);
      const { talusEnd } = terrain.cliffProfile(mx, mz);
      // piled against the foot, thinning out down the slope
      const d = talusEnd + 1.2 - Math.pow(rand(), 1.8) * 9;
      const x = cp.x + cp.nx * side * d, z = cp.z + cp.nz * side * d;
      const big = rand() < 0.12;
      const r = big ? rr(0.7, 1.6) : Math.min(0.7, 0.12 / Math.pow(rand(), 0.5));
      const h = ok(x, z, r, 0.2);
      if (h === null || nearRock(x, z, r)) continue;
      const v = (rand() * smallBy.length) | 0;
      smallBy[v].push({
        x, z, y: h - r * (0.25 + 0.25 * rand()), sx: r * rr(0.85, 1.2), sy: r * rr(0.6, 0.95), sz: r * rr(0.85, 1.2),
        yaw: rand() * 6.28, rx: (rand() - 0.5) * 0.8, rz: (rand() - 0.5) * 0.8, tint: rr(0.95, 1.25), hue: rand() - 0.3,
      });
    }
  }
  smallBy.forEach((list, i) => buildChunks(group, chunks, list, blockGeos[i], rockMat, { far: CULL.small, shadow: false }));

  // scanned boulders arrive asynchronously (same files scenery.js preloads, so they're cached)
  loadScans().then((scans) => {
    const [s4, s3, b1] = scans;
    const tmpl = [s4, s3].filter(Boolean);
    if (tmpl.length) {
      const per = tmpl.map(() => []);
      mediums.forEach((m, i) => {
        const t = tmpl[i % tmpl.length];
        per[i % tmpl.length].push({
          x: m.x, z: m.z, y: m.y, sx: m.r * rr(0.95, 1.25), sy: m.r * rr(0.65, 1.0), sz: m.r * rr(0.95, 1.25),
          yaw: rand() * 6.28, rx: (rand() - 0.5) * 0.3, rz: (rand() - 0.5) * 0.3, tint: rr(0.85, 1.1), hue: rand() - 0.5,
        });
      });
      per.forEach((list, i) => buildChunks(group, chunks, list, tmpl[i].geo, tmpl[i].mat, { far: CULL.medium, shadow: true }));
    } else {
      // scans missing: fall back to procedural blocks
      const list = mediums.map((m) => ({ x: m.x, z: m.z, y: m.y, sx: m.r, sy: m.r * 0.8, sz: m.r, yaw: rand() * 6.28, rx: (rand() - 0.5) * 0.3, rz: (rand() - 0.5) * 0.3, tint: 1, hue: 0 }));
      buildChunks(group, chunks, list, blockGeos[3], rockMat, { far: CULL.medium, shadow: true });
    }
    const gt = b1 || s3 || s4;
    for (const g of giants) {
      const m = gt ? new THREE.Mesh(gt.geo, gt.mat) : new THREE.Mesh(blockGeos[3], rockMat);
      m.position.set(g.x, g.y, g.z);
      m.rotation.set((rand() - 0.5) * 0.2, rand() * 6.28, (rand() - 0.5) * 0.2);
      m.scale.set(g.r * rr(1.0, 1.3), g.r * rr(0.9, 1.25), g.r * rr(1.0, 1.3));
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  });

  // ====================== SAND ===================================================
  // sandbars on the inside of bends, hugging the waterline
  {
    const cand = [];
    const a = {}, b = {};
    for (let f = 0; f < 1; f += 1 / 400) {
      track.at(f, a); track.at((f + 0.004) % 1, b);
      const cross = a.tx * b.tz - a.tz * b.tx;
      if (Math.abs(cross) > 0.05) {
        const side = ((b.tx - a.tx) * a.nx + (b.tz - a.tz) * a.nz) > 0 ? 1 : -1;
        cand.push({ f, side, k: Math.abs(cross) });
      }
    }
    cand.sort((p, q) => q.k - p.k);
    const bars = [];
    for (const c of cand) {
      if (bars.length >= COUNTS.bars) break;
      if (bars.some((q) => Math.min(Math.abs(q.f - c.f), 1 - Math.abs(q.f - c.f)) < 0.03)) continue;
      bars.push(c);
    }
    const NU = 30, NV = 10;
    for (const bar of bars) {
      const len = rr(0.011, 0.02), wid = rr(8, 13), d0 = hw + 3.2;
      const ph = [rand() * 6, rand() * 6, rand() * 6];
      const pos = new Float32Array((NU + 1) * (NV + 1) * 3), col = new Float32Array((NU + 1) * (NV + 1) * 4), uv = new Float32Array((NU + 1) * (NV + 1) * 2);
      const idx = [];
      for (let i = 0; i <= NU; i++) {
        const u = i / NU;
        track.at(((bar.f - len / 2 + len * u) % 1 + 1) % 1, P);
        for (let j = 0; j <= NV; j++) {
          const v = j / NV, d = d0 + wid * v;
          const x = P.x + P.nx * bar.side * d, z = P.z + P.nz * bar.side * d;
          const h = terrain.heightAt(x, z);
          const k = i * (NV + 1) + j;
          pos[k * 3] = x; pos[k * 3 + 1] = h + 0.06; pos[k * 3 + 2] = z;
          const blob = 0.55 + 0.45 * Math.sin(u * 9 + ph[0] + v * 3) * Math.sin(v * 7 + ph[1] + u * 5);
          let alpha = Math.pow(Math.sin(Math.PI * u), 0.6) * (1 - smoothstep(0.35, 1.0, v) * (0.5 + 0.5 * blob)) * (0.65 + 0.35 * blob);
          alpha *= smoothstep(-0.55, -0.1, h) * (1 - smoothstep(4.5, 7.5, h));
          if (terrain.trackDistAt(x, z) < hw + 2.8) alpha = 0;
          const dry = smoothstep(0.0, 0.9, h); // wet sand at the water, dry above
          col[k * 4] = lerp(0.56, 0.88, dry); col[k * 4 + 1] = lerp(0.36, 0.72, dry); col[k * 4 + 2] = lerp(0.22, 0.5, dry);
          col[k * 4 + 3] = clamp(alpha, 0, 1);
          // texture frame: u along the wind
          uv[k * 2] = (x * WIND.x + z * WIND.y) * 0.18; uv[k * 2 + 1] = (-x * WIND.y + z * WIND.x) * 0.18;
        }
      }
      for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
        const a0 = i * (NV + 1) + j, a1 = a0 + 1, b0 = a0 + NV + 1, b1 = b0 + 1;
        idx.push(a0, a1, b0, a1, b1, b0);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 4));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, barMaterial);
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      group.add(mesh);
      chunks.push({ mesh, cx: mesh.geometry.boundingSphere.center.x, cz: mesh.geometry.boundingSphere.center.z, rad: mesh.geometry.boundingSphere.radius, far: 520 });
    }
  }
  // plateau spots (away from the gorge rim and the slot)
  const plateauSpot = (minTd, minNy) => {
    for (let t = 0; t < 40; t++) {
      const x = (rand() * 2 - 1) * ext * 0.93, z = (rand() * 2 - 1) * ext * 0.93;
      if (terrain.trackDistAt(x, z) < minTd) continue;
      if (map.shortcut && terrain.shortcutDistAt(x, z) < 34) continue;
      terrain.normalAt(x, z, n);
      if (n.y < minNy) continue;
      return { x, z, y: terrain.heightAt(x, z) };
    }
    return null;
  };

  // slickrock domes
  {
    const domeGeo = makeDomeGeo();
    const list = [];
    for (let i = 0; i < COUNTS.domes; i++) {
      const s = plateauSpot(hw + 48, 0.96);
      if (!s) continue;
      const r = rr(7, 26);
      list.push({ x: s.x, z: s.z, y: s.y - 0.25 * Math.min(2.4, r * 0.1), sx: r, sy: r * rr(0.1, 0.2), sz: r * rr(0.7, 1.1), yaw: rand() * 6.28, tint: rr(0.9, 1.1), hue: rand() - 0.3 });
      // a wind-drift tucked against the dome's lee side
    }
    buildChunks(group, chunks, list, domeGeo, domeMat, { far: CULL.domes, shadow: true });
  }
  // sand drifts, wind-aligned (long axis across the wind, slip face downwind)
  const hoodooSpots = [];
  {
    const driftGeo = makeDriftGeo();
    const list = [];
    const windYaw = -Math.atan2(WIND.y, WIND.x);
    for (let i = 0; i < COUNTS.drifts; i++) {
      const s = plateauSpot(hw + 36, 0.93);
      if (!s) continue;
      const L = rr(5, 20);
      list.push({ x: s.x, z: s.z, y: s.y + 0.04, sx: L, sy: L * rr(0.05, 0.12), sz: L * rr(0.5, 0.85), yaw: windYaw + (rand() - 0.5) * 0.5, tint: 1, hue: 0 });
    }
    buildChunks(group, chunks, list, driftGeo, sandMat, { far: CULL.drifts, shadow: false });
  }

  // ====================== HOODOOS ================================================
  const spots = [];
  for (let tries = 0; tries < 20000 && spots.length < 70; tries++) {
    const x = (rand() * 2 - 1) * ext * 0.95, z = (rand() * 2 - 1) * ext * 0.95;
    const td = Math.min(terrain.trackDistAt(x, z), terrain.shortcutDistAt(x, z) + 10);
    if (td < hw + 30) continue;
    terrain.normalAt(x, z, n);
    if (n.y < 0.93) continue;
    spots.push([x, terrain.heightAt(x, z), z]);
  }
  // strata profile: soft layers recede, hard layers stick out, thin neck under a balanced cap
  const bandAt = (y) => Math.sin(y * 9 * Math.PI * 2 + Math.sin(y * 17) * 1.5);
  const prof = [];
  for (let i = 0; i <= 44; i++) {
    const y = i / 44;
    const flare = 1 + 1.0 * Math.exp(-y * 9);
    const neck = lerp(0.66, 0.34, smoothstep(0.3, 0.98, y));
    const b = bandAt(y);
    const band = 0.91 + 0.09 * Math.sign(b) * Math.sqrt(Math.abs(b));
    prof.push(new THREE.Vector2(flare * neck * band, y));
  }
  const shaftGeo = new THREE.LatheGeometry(prof, 22);
  {
    const sp = shaftGeo.attributes.position;
    const colArr = new Float32Array(sp.count * 3);
    for (let i = 0; i < sp.count; i++) {
      const y = sp.getY(i), a = Math.atan2(sp.getZ(i), sp.getX(i));
      const k = 1 + Math.sin(a * 3 + y * 5) * 0.06 + Math.sin(a * 7 - y * 11) * 0.03 + Math.sin(a * 2 - 0.7) * 0.05;
      sp.setX(i, sp.getX(i) * k); sp.setZ(i, sp.getZ(i) * k);
      const hard = smoothstep(-0.2, 0.4, bandAt(y));
      colArr[i * 3] = lerp(0.62, 0.95, hard); colArr[i * 3 + 1] = lerp(0.42, 0.78, hard); colArr[i * 3 + 2] = lerp(0.34, 0.62, hard);
    }
    shaftGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    shaftGeo.computeVertexNormals();
  }
  const capGeo = new THREE.IcosahedronGeometry(1, 3);
  {
    const cp = capGeo.attributes.position, cv = new THREE.Vector3();
    for (let i = 0; i < cp.count; i++) {
      cv.fromBufferAttribute(cp, i);
      const k = 1 + Math.sin(cv.x * 4 + cv.z * 3) * 0.12 + Math.sin(cv.y * 6 - cv.x * 5) * 0.07;
      cv.multiplyScalar(k);
      if (cv.y < -0.1) cv.y = -0.1 + (cv.y + 0.1) * 0.22; // flat undercut underside
      cp.setXYZ(i, cv.x, cv.y, cv.z);
    }
    capGeo.deleteAttribute('uv');
    capGeo.deleteAttribute('normal');
    const merged = mergeVertices(capGeo, 1e-4);
    merged.computeVertexNormals();
    capGeo.copy(merged);
  }
  const hoodooMat = new THREE.MeshStandardMaterial({
    color: '#f0b090', vertexColors: true, map: tex('cliff_side/diff', true, 2, 3), normalMap: tex('cliff_side/nor', false, 2, 3),
    roughnessMap: tex('cliff_side/arm', false, 2, 3), roughness: 1,
  });
  const capMat = patchRock(new THREE.MeshStandardMaterial({
    color: '#e4a888', map: tex('sandstone_cracks/diff', true), roughness: 1,
  }), { tri: 0.22 });
  const shaftL = [], capL = [], cap2L = [];
  spots.forEach(([x, y, z]) => {
    const h = 6 + rand() * 14, r = 1.4 + rand() * 2.2;
    shaftL.push({ x, y: y - 1, z, sx: r, sy: h, sz: r, yaw: rand() * 6, tint: rr(0.85, 1.1), hue: rand() - 0.5 });
    // balanced cap, tilted a little and overhanging the neck (some fins stay bare)
    const bare = rand() < 0.22;
    const cr = r * rr(1.5, 2.0);
    const cap = {
      x: x + (rand() - 0.5) * r * 0.3, y: y - 1 + h + r * 0.1, z: z + (rand() - 0.5) * r * 0.3,
      sx: cr, sy: r * rr(0.5, 0.8), sz: cr * rr(0.8, 1.1), yaw: rand() * 6, rx: (rand() - 0.5) * 0.25, rz: (rand() - 0.5) * 0.25,
      tint: rr(0.85, 1.1), hue: rand() - 0.5,
    };
    if (!bare) {
      capL.push(cap);
      // occasionally a second smaller block perched on top
      if (rand() < 0.2) cap2L.push({ ...cap, y: y - 1 + h + r * 0.75, x, z, sx: cr * 0.5, sy: r * 0.4, sz: cr * 0.45, yaw: rand() * 6 });
    }
    hoodooSpots.push({ x, y, z, r });
  });
  buildChunks(group, chunks, shaftL, shaftGeo, hoodooMat, { far: 900, shadow: true });
  buildChunks(group, chunks, capL, capGeo, capMat, { far: 900, shadow: true });
  buildChunks(group, chunks, cap2L, capGeo, capMat, { far: 900, shadow: true });

  // loose rocks on the plateau: scattered, plus fallen debris around hoodoos
  {
    const smallP = blockGeos.map(() => []);
    for (let i = 0; i < COUNTS.plateauRocks; i++) {
      let x, z, y;
      if (hoodooSpots.length && rand() < 0.45) {
        const hs = hoodooSpots[(rand() * hoodooSpots.length) | 0];
        const a = rand() * 6.28, d = hs.r * rr(1.2, 4.5);
        x = hs.x + Math.cos(a) * d; z = hs.z + Math.sin(a) * d; y = terrain.heightAt(x, z);
        if (terrain.trackDistAt(x, z) < hw + 40) continue;
      } else {
        const s = plateauSpot(hw + 40, 0.9);
        if (!s) continue;
        x = s.x; z = s.z; y = s.y;
      }
      const r = Math.min(1.6, 0.18 / Math.pow(rand(), 0.6));
      smallP[(rand() * smallP.length) | 0].push({
        x, z, y: y - r * 0.25, sx: r * rr(0.8, 1.4), sy: r * rr(0.5, 0.95), sz: r * rr(0.8, 1.4), yaw: rand() * 6.28,
        rx: (rand() - 0.5) * 0.5, rz: (rand() - 0.5) * 0.5, tint: rr(0.85, 1.12), hue: rand() - 0.2,
      });
    }
    smallP.forEach((list, i) => buildChunks(group, chunks, list, blockGeos[i], rockMat, { far: CULL.plateauRocks, shadow: false }));
  }

  // ====================== ROPE BRIDGE ============================================
  // Weathered steel-cable suspension footbridge: steel towers with back-stays
  // bolted to concrete deadmen, main cables with vertical hangers, timber deck
  // with gaps and a few missing planks, three-wire side rails.
  {
    const steel = new THREE.MeshStandardMaterial({ color: '#8f9294', metalness: 0.75, roughness: 0.5 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: '#4d5052', metalness: 0.7, roughness: 0.6 });
    const concrete = new THREE.MeshStandardMaterial({ color: '#a39b8e', roughness: 0.97 });
    const plankMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: woodTexture(), roughness: 0.95 });
    const p = track.at(0.035, {});
    const ex = hw + map.track.bank + 12; // past the ledged cliff top
    const L0 = -(ex - 2), L1 = ex - 2, span = L1 - L0;
    const wx = (s) => p.x + p.nx * s, wz = (s) => p.z + p.nz * s; // along-span -> world
    const yA = terrain.heightAt(wx(L0), wz(L0)) + 0.45, yB = terrain.heightAt(wx(L1), wz(L1)) + 0.45;
    const SAG = 3.2, TOWER = 4.6, HX = 1.38;
    const deckY = (u) => lerp(yA, yB, u) - SAG * 4 * u * (1 - u);
    const mainY = (u) => deckY(u) + 1.15 + (TOWER - 1.15) * (2 * u - 1) ** 2;
    const g = new THREE.Group();
    g.position.set(p.x, 0, p.z);
    g.rotation.y = -Math.atan2(p.tz, p.tx);
    const sOf = (u) => L0 + span * u;
    const add = (geo, mat, x, y, z, rot, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
      m.castShadow = shadow; m.receiveShadow = true;
      g.add(m);
      return m;
    };
    const cable = (pts, r, mat = steel, shadow = false) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(8, pts.length * 2), r, 5, false), mat);
      m.castShadow = shadow; g.add(m);
    };
    const curvePts = (fn, steps = 40) => { const a = []; for (let i = 0; i <= steps; i++) a.push(fn(i / steps)); return a; };

    // deck planks (instanced; gaps ~8 cm; a few missing / skewed)
    const plankGeo = new THREE.BoxGeometry(2.45, 0.055, 0.22);
    const pitch = 0.30, np = Math.floor(span / pitch);
    const planks = new THREE.InstancedMesh(plankGeo, plankMat, np);
    let pc = 0;
    for (let i = 0; i < np; i++) {
      if (rand() < 0.035) continue; // missing plank
      const u = (i + 0.5) / np, s = sOf(u);
      const slope = (deckY(Math.min(1, u + 0.002)) - deckY(Math.max(0, u - 0.002))) / (span * 0.004);
      _q.setFromEuler(_e.set(-Math.atan(slope) + (rand() - 0.5) * 0.04, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.03));
      _m.compose(_p.set((rand() - 0.5) * 0.05, deckY(u), s), _q, _s.set(1, rr(0.85, 1.4), rr(0.9, 1.05)));
      planks.setMatrixAt(pc, _m);
      const v = rr(0.5, 1.0);
      planks.setColorAt(pc, _c.setRGB(v, v * 0.93, v * 0.85));
      pc++;
    }
    planks.count = pc;
    planks.castShadow = planks.receiveShadow = true;
    g.add(planks);

    for (const side of [-1, 1]) {
      // main cable over the tower tops, side rail wires, deck stringer
      cable(curvePts((u) => new THREE.Vector3(side * HX, mainY(u), sOf(u)), 56), 0.035);
      for (const hgt of [1.1, 0.7, 0.3]) cable(curvePts((u) => new THREE.Vector3(side * HX, deckY(u) + hgt, sOf(u)), 40), 0.014, darkSteel);
      cable(curvePts((u) => new THREE.Vector3(side * 1.0, deckY(u) - 0.13, sOf(u)), 40), 0.06, darkSteel, true);
      // towers, base plates and bolts
      for (const [s, y0, dir] of [[L0, yA, -1], [L1, yB, 1]]) {
        const gy = terrain.heightAt(wx(s), wz(s));
        const top = y0 + TOWER + 0.35;
        add(new THREE.CylinderGeometry(0.075, 0.1, top - gy + 0.3, 8), steel, side * HX, (top + gy - 0.3) / 2, s, null);
        add(new THREE.BoxGeometry(0.5, 0.05, 0.5), darkSteel, side * HX, gy + 0.03, s, null);
        add(new THREE.BoxGeometry(0.22, 0.12, 0.3), darkSteel, side * HX, top + 0.04, s, null); // saddle
        for (const [bx, bz] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19]]) add(new THREE.CylinderGeometry(0.025, 0.025, 0.06, 6), darkSteel, side * HX + bx, gy + 0.08, s + bz, null, false);
        // back-stay down to a concrete deadman on the plateau
        const sb = s + dir * 14, gb = terrain.heightAt(wx(sb), wz(sb));
        cable([new THREE.Vector3(side * HX, top, s), new THREE.Vector3(side * (HX + 0.4), (top + gb) / 2 - 0.1, (s + sb) / 2), new THREE.Vector3(side * (HX + 0.7), gb + 0.45, sb)], 0.032);
        add(new THREE.BoxGeometry(1.1, 0.8, 1.5), concrete, side * (HX + 0.7), gb + 0.1, sb, null);
        add(new THREE.TorusGeometry(0.12, 0.025, 6, 10), darkSteel, side * (HX + 0.7), gb + 0.56, sb - dir * 0.2, [Math.PI / 2, 0, 0], false);
      }
    }
    // tower cross-braces and concrete footings
    for (const [s, y0] of [[L0, yA], [L1, yB]]) {
      const top = y0 + TOWER + 0.35, gy = terrain.heightAt(wx(s), wz(s));
      add(new THREE.BoxGeometry(2 * HX, 0.07, 0.07), steel, 0, top - 0.5, s, null);
      add(new THREE.BoxGeometry(2 * HX, 0.07, 0.07), steel, 0, gy + 1.7, s, null);
      add(new THREE.BoxGeometry(3.6, 0.7, 1.6), concrete, 0, gy - 0.1, s, null);
    }
    // hangers + cross-beams (instanced)
    const nh = Math.floor(span / 3.1);
    const hangerGeo = new THREE.CylinderGeometry(0.011, 0.011, 1, 4);
    const hangers = new THREE.InstancedMesh(hangerGeo, darkSteel, nh * 2);
    const beamGeo = new THREE.BoxGeometry(2.8, 0.09, 0.09);
    const beams = new THREE.InstancedMesh(beamGeo, darkSteel, nh);
    let hc = 0;
    for (let i = 0; i < nh; i++) {
      const u = (i + 0.5) / nh, s = sOf(u), dy = deckY(u);
      _m.compose(_p.set(0, dy - 0.1, s), _q.identity(), _s.set(1, 1, 1));
      beams.setMatrixAt(i, _m);
      const hh = mainY(u) - dy;
      for (const side of [-1, 1]) {
        _m.compose(_p.set(side * HX, dy + hh / 2, s), _q.identity(), _s.set(1, hh, 1));
        hangers.setMatrixAt(hc++, _m);
      }
    }
    hangers.castShadow = false; beams.castShadow = true;
    g.add(hangers, beams);
    group.add(g);
  }

  // ====================== SLOT CANYON ============================================
  const beams = [];
  if (world.shortcut) {
    const sc = world.shortcut;
    const stoneMat = rockMat;
    for (const f of [0.22, 0.5, 0.8]) {
      const p = sc.at(f, {});
      const top = terrain.heightAt(p.x + p.nx * 14, p.z + p.nz * 14);
      const stone = new THREE.Mesh(blockGeos[1], stoneMat);
      const y = 22 + rand() * Math.max(5, top - 34);
      stone.position.set(p.x, y, p.z);
      stone.scale.set(4.5, 3.2, 3.8);
      stone.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      stone.castShadow = true;
      group.add(stone);
    }
    // beams: soft additive shafts slanting down from the crack to the water
    const beamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffcf8f'), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const innerMat = beamMat.clone();
    innerMat.opacity = 0.1;
    for (const f of [0.14, 0.36, 0.58, 0.74, 0.9]) {
      const p = sc.at(f, {});
      const top = terrain.heightAt(p.x + p.nx * 12, p.z + p.nz * 12);
      const len = top + 2;
      const rx = 0.12, ry = rand() * 6, rz = 0.1;
      for (const [r0, r1, mat] of [[1.4, 3.2, beamMat], [0.6, 1.5, innerMat]]) {
        const geo = new THREE.CylinderGeometry(r0, r1, len, 12, 1, true).translate(0, -len / 2, 0);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(p.x + p.nx * 1.5, top, p.z + p.nz * 1.5);
        m.rotation.set(rx, ry, rz);
        m.renderOrder = 5;
        group.add(m);
      }
      beams.push({ x: p.x, z: p.z, top });
    }
  }

  // ====================== update =================================================
  let moteTimer = 0, cullTimer = 1;
  function cull(camPos) {
    for (const c of chunks) {
      const d = Math.hypot(c.cx - camPos.x, c.cz - camPos.z) - c.rad;
      c.mesh.visible = d < c.far;
    }
  }
  return {
    group,
    falls: [],
    update(time, fx, dt, camPos) {
      cullTimer += dt;
      if (cullTimer > 0.25) { cullTimer = 0; cull(camPos); }
      moteTimer += dt;
      if (moteTimer < 0.08) return;
      moteTimer = 0;
      // dust drifting in the light shafts when the camera is near
      for (const b of beams) {
        if ((b.x - camPos.x) ** 2 + (b.z - camPos.z) ** 2 > 90 * 90) continue;
        const y = 1 + Math.random() * 10;
        fx.emit(b.x + (Math.random() - 0.5) * 4, y, b.z + (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 0.4, 0.15 + Math.random() * 0.3, (Math.random() - 0.5) * 0.4,
          { color: DUST, life: 2.5 + Math.random() * 2, size: 0.35 + Math.random() * 0.4, grow: 0.2, gravity: -0.02, drag: 0.5, alpha: 0.35 });
      }
    },
  };
}
