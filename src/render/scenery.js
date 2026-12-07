import * as THREE from 'three';
import { mulberry32, smoothstep, clamp } from '../core/noise.js';
import { createTerrainMaterial } from './terrainMaterial.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { hasVegetation } from './vegetation.js';
import { createRamp } from './props/ramp.js';
import { createStartFinish } from './props/startGate.js';
import { createBoostPad, createPadResources } from './props/boostPad.js';
import { createBuoyField, MARK_COLORS } from './props/buoys.js';
import { makeSign } from './props/signs.js';
export { makeSign };

// scanned boulders (Poly Haven, CC0); loaded once, cloned per rock
const BOULDERS = ['namaqualand_boulder_04', 'namaqualand_boulder_03', 'boulder_01'];
const boulderTemplates = [];
export const getBoulderTemplates = () => boulderTemplates;
export async function preloadBoulders() {
  if (boulderTemplates.length) return;
  const loader = new GLTFLoader();
  const res = await Promise.all(BOULDERS.map((id) => loader.loadAsync(`./ph/models/${id}_lod.glb`).catch(() => null)));
  for (const g of res) {
    if (!g) continue;
    let mesh = null;
    g.scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
    if (!mesh) continue;
    // centre on the footprint and scale to a unit "radius" (half the widest
    // horizontal extent) so it can stand in for a collision rock of radius r
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    geo.computeBoundingBox();
    const b = geo.boundingBox;
    const c = b.getCenter(new THREE.Vector3());
    geo.translate(-c.x, -b.min.y, -c.z);
    const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    geo.scale(1 / half, 1 / half, 1 / half);
    geo.computeBoundingSphere();
    const m = mesh.material;
    m.envMapIntensity = 1;
    boulderTemplates.push({ geo, mat: m, height: (b.max.y - b.min.y) / half });
  }
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _e = new THREE.Euler();

const CANYON_STRATA = `
if (vRock.x > 0.01) {
  vec2 q = vWPos.xz;
  float slot = vRock.y;
  // gentle dip and warp so the beds aren't ruler-straight; in the slot the
  // warp is strong enough to swirl them like Antelope Canyon
  float warp = (tNoise(q * 0.012) - 0.5) * 6.0 + (tNoise(q * 0.05) - 0.5) * 1.6;
  warp += slot * (tNoise(q * 0.09 + vWPos.y * 0.04) - 0.5) * 14.0;
  float y = vWPos.y + warp;
  float b1 = sin(y * 0.85) * 0.5 + 0.5;
  float b2 = sin(y * 0.23 + 1.3) * 0.5 + 0.5;
  float b3 = tNoise(vec2(y * 0.6, 0.0) + q * 0.004);
  // formations by height above the water: deep red Wingate/Kayenta low,
  // salmon-orange Navajo through the middle, bleached buff near the rim
  vec3 cLow = mix(SRGB(122., 66., 52.), SRGB(168., 71., 42.), b1);
  vec3 cMid = mix(SRGB(160., 88., 48.), SRGB(217., 132., 70.), b1);
  vec3 c = mix(cLow, cMid, smoothstep(20.0, 36.0, vWPos.y));
  c = mix(c, SRGB(230., 203., 164.), smoothstep(70.0, 130.0, vWPos.y) * 0.5);
  c = mix(c, SRGB(215., 170., 120.), smoothstep(0.72, 1.0, b2) * 0.5);
  c *= 0.9 + 0.2 * b3;
  // ledges every 5.5 m (matches the terrain's strata steps): a thin dark seam
  float led = fract(vWPos.y / 5.5);
  c *= 1.0 - 0.28 * smoothstep(0.86, 0.97, led) * (1.0 - slot);
  // grainy fine detail
  c *= 0.92 + 0.16 * tNoise(vec2(q.x + q.y, vWPos.y) * 0.9);
  if (slot > 0.5) c = mix(c, vec3(0.95, 0.42, 0.14), 0.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, c * vRock.z, vRock.x);
}
`;

export function createTerrainMesh(terrain) {
  const segs = terrain.map.style === 'canyon' ? 700 : 400; // tall cliffs need finer steps
  const size = terrain.size;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const splat = new Float32Array(pos.count * 4); // sand, grass, rock, seabed
  const level = new Float32Array(pos.count); // water surface height above each vertex
  const rock = new Float32Array(pos.count * 3);
  const cSandDeep = new THREE.Color('#b9a77a'), cSandWet = new THREE.Color('#d9c48e');
  const cSand = new THREE.Color('#f1e2b4'), cGrass = new THREE.Color('#4f6b2a'), cGrass2 = new THREE.Color('#2c4a1d');
  const cRock = new THREE.Color('#7b6f63'), cRockDark = new THREE.Color('#4a4038'), cCoral = new THREE.Color('#e48a7a');
  const col = new THREE.Color();
  const cReefBrown = new THREE.Color('#4a3822'), cReefPink = new THREE.Color('#9a5a52'), cReefGreen = new THREE.Color('#2f4c22'), cReefPurple = new THREE.Color('#4f3a6c');
  const cForest = new THREE.Color('#24361a');
  const n = {};
  const canyon = terrain.map.style === 'canyon';
  const cRed = new THREE.Color('#a8533a'), cOrange = new THREE.Color('#d0844e'), cCream = new THREE.Color('#ead0a8');
  const cVarnish = new THREE.Color('#3b2620'), cSlick = new THREE.Color('#e2b88c'), cGlow = new THREE.Color('#ff9a4a');
  const cTalus = new THREE.Color('#c98f60');
  const cWetSand = new THREE.Color('#d9b27a'), cRiverBed = new THREE.Color('#c9a878');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = terrain.heightAt(x, z);
    pos.setY(i, h);
    terrain.normalAt(x, z, n);
    const slope = 1 - n.y;
    const nz = terrain.noise(x * 0.05, z * 0.05);
    if (canyon) {
      const rel = h - terrain.levelAt(x, z);
      const inSlot = terrain.shortcutDistAt(x, z) < 14;
      // Navajo sandstone: salmon/orange body with cream cross-bedded bands;
      // inside the slot the bands swirl (Antelope Canyon)
      const warp = inSlot ? terrain.noise(x * 0.09, z * 0.09) * 6 : nz * 1.5;
      const band = Math.sin(h * 0.8 + warp) * 0.5 + 0.5;
      const band2 = Math.sin(h * 0.19 + 1.3 + warp * 0.3) * 0.5 + 0.5;
      col.copy(cRed).lerp(cOrange, band).lerp(cCream, smoothstep(0.7, 1, band2) * 0.55);
      if (inSlot) col.lerp(cGlow, 0.25 + band * 0.2);
      // desert varnish streaks, bathtub ring, cross-bedding and sand drifts
      // are per pixel in terrainMaterial.js (canyon surface chunk)
      const varnish = 0;
      // cliff faces get their strata per pixel in the shader (a heightfield
      // has too few vertices across a sheer wall to carry horizontal bands)
      rock[i * 3] = smoothstep(0.3, 0.6, slope) * smoothstep(3, 8, rel);
      rock[i * 3 + 1] = inSlot ? 1 : 0;
      rock[i * 3 + 2] = 1 - varnish;
      // pale slickrock on the flat tops, a little scrub
      if (n.y > 0.88 && rel > 30) col.lerp(cSlick, 0.45).lerp(cCream, smoothstep(0.2, 0.7, nz) * 0.25);
      // shore: bare sandy talus (desert: no green anywhere)
      if (rel < 14 && !inSlot) col.lerp(cTalus, 0.75);
      // dry sand above the waterline, damp band is added in the shader;
      // shallow riverbed stays light sand so the water reads turquoise over it
      if (rel < 0.6) col.copy(cWetSand).lerp(cRiverBed, smoothstep(0.3, -3, rel));
      // photo layers: cliffs, riverbed, green riparian shore, slickrock/talus
      const cliffW = rock[i * 3];
      const bedW = smoothstep(-0.2, -1.2, rel) * (1 - cliffW);
      const ripW = 0; // no riparian grass layer in the desert
      splat[i * 4] = Math.max(0, 1 - cliffW - bedW - ripW); splat[i * 4 + 1] = ripW; splat[i * 4 + 2] = cliffW; splat[i * 4 + 3] = bedW;
    } else if (h < -0.6) {
      col.copy(cSandDeep).lerp(cSandWet, smoothstep(-6, -0.6, h));
      if (h > -4 && h < -0.8 && nz > 0.35) col.lerp(cCoral, 0.35);
      // reef beds: mottled coral rubble, algae, seagrass and bare sand patches
      const rf = terrain.reefAt(x, z);
      if (rf > 0 && h > -5.2) {
        const a = terrain.noise(x * 0.09 + 5, z * 0.09 - 3), b = terrain.noise(x * 0.23 - 7, z * 0.23 + 2);
        const k = smoothstep(0.04, 0.3, rf);
        if (a > 0.25) col.lerp(b > 0 ? cReefBrown : cReefPink, k * smoothstep(0.2, 0.45, a) * 0.95);
        else if (a < -0.2) col.lerp(b > 0.1 ? cReefGreen : cReefPurple, k * smoothstep(-0.15, -0.4, a) * 0.95);
        else col.lerp(cReefBrown, k * 0.5).lerp(cSand, k * 0.12 * smoothstep(0.1, -0.1, Math.abs(a) - 0.05)); // rubble, with thin sand channels
      }
    } else if (h < 1.6) {
      col.copy(cSandWet).lerp(cSand, smoothstep(-0.6, 0.8, h));
    } else {
      col.copy(cGrass).lerp(cGrass2, clamp(nz * 0.5 + 0.5, 0, 1));
      col.lerp(cSand, smoothstep(2.6, 1.6, h));
      col.lerp(cRock, smoothstep(0.35, 0.6, slope));
      col.lerp(cRockDark, smoothstep(32, 46, h));
    }
    if (!canyon) {
      // splat weights for the photo materials, matching the tint bands above
      const rockW = smoothstep(0.32, 0.55, slope) * smoothstep(-3, 1, h);
      const bed = smoothstep(-0.3, -1.4, h);
      const grassW = smoothstep(1.6, 2.8, h) * (1 - rockW);
      const sandW = (1 - bed) * (1 - grassW) * (1 - rockW);
      splat[i * 4] = sandW; splat[i * 4 + 1] = grassW; splat[i * 4 + 2] = rockW; splat[i * 4 + 3] = bed * (1 - rockW);
      // the photo albedo brings its own variation: soften the vertex tint's
      // rock darkening so cliffs aren't double-dark
      if (rockW > 0) col.lerp(cRock, rockW * 0.5);
      // shaded forest floor under the jungle canopy (same mask the trees use)
      const jungle = terrain.noise(x * 0.015 + 3.7, z * 0.015 - 1.2);
      const under = smoothstep(-0.5, -0.3, jungle) * smoothstep(2.4, 4, h - terrain.levelAt(x, z)) * (1 - rockW);
      if (under > 0) col.lerp(cForest, under * 0.75);
    }
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
    const lv = terrain.levelAt(x, z);
    level[i] = lv > -50 ? lv : h - 100; // no river here: never wet
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
  geo.setAttribute('aLevel', new THREE.BufferAttribute(level, 1));
  if (canyon) geo.setAttribute('aRock', new THREE.BufferAttribute(rock, 3));
  // canyon cliffs keep their art-directed strata bands; the photo layers add
  // the real rock grain, bumps and roughness on top
  const mat = canyon ? createTerrainMaterial('canyon', CANYON_STRATA) : createTerrainMaterial('lagoon');
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = canyon; // canyon walls throw shade across the river

  // far seabed so the transparent water never shows a void
  const far = new THREE.Mesh(
    new THREE.RingGeometry(size * (canyon ? 0.5 : 0.69), 5000, 64, 1).rotateX(-Math.PI / 2),
    canyon ? new THREE.MeshStandardMaterial({ color: '#b5683a', roughness: 1 }) : new THREE.MeshBasicMaterial({ color: '#08304a' })
  );
  far.position.y = canyon ? (terrain.map.outsideHeight ?? 0) - 0.5 : -28;
  const g = new THREE.Group();
  g.add(mesh, far);
  return g;
}

function palmGeometry() {
  // curved trunk
  const trunkParts = [];
  const segs = 6;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const c = new THREE.CylinderGeometry(0.22 - t0 * 0.08, 0.28 - t0 * 0.08, 1.4, 6);
    const bend = t0 * t0 * 1.6;
    c.translate(bend, 0.7 + i * 1.35, 0);
    c.rotateZ(-t0 * 0.08);
    trunkParts.push(c);
  }
  const trunk = mergeGeoms(trunkParts);
  const leaves = [];
  const top = new THREE.Vector3(1.6, 8.3, 0);
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.ConeGeometry(0.7, 5.2, 4, 1);
    leaf.scale(1, 1, 0.18);
    leaf.translate(0, 2.6, 0);
    leaf.rotateZ(-Math.PI / 2 + 0.55);
    leaf.rotateY((i / 7) * Math.PI * 2);
    leaf.translate(top.x, top.y, top.z);
    leaves.push(leaf);
  }
  return { trunk, leaves: mergeGeoms(leaves) };
}

function mergeGeoms(list) {
  // minimal merge (non-indexed) to avoid pulling in BufferGeometryUtils
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let count = 0;
  for (const g of parts) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

export function createProps(world) {
  const terrain = world.terrain;
  const group = new THREE.Group();
  const rand = mulberry32(2024);
  const lagoonStyle = !world.map.style;

  // --- palms -------------------------------------------------------------
  const palm = palmGeometry();
  const palmSpots = [];
  for (let tries = 0; lagoonStyle && !hasVegetation() && tries < 30000 && palmSpots.length < 650; tries++) {
    const x = (rand() * 2 - 1) * terrain.ext, z = (rand() * 2 - 1) * terrain.ext;
    const h = terrain.heightAt(x, z);
    if (h < 1.0 || h > 16) continue;
    const n = {};
    terrain.normalAt(x, z, n);
    if (n.y < 0.82) continue;
    if (terrain.noise(x * 0.02 + 5, z * 0.02) < -0.15 && h > 4) continue;
    palmSpots.push([x, h, z]);
  }
  const trunks = new THREE.InstancedMesh(palm.trunk, new THREE.MeshStandardMaterial({ color: '#8b6a45', roughness: 1 }), palmSpots.length);
  const leaves = new THREE.InstancedMesh(palm.leaves, new THREE.MeshStandardMaterial({ color: '#3f9b35', roughness: 0.8, side: THREE.DoubleSide }), palmSpots.length);
  palmSpots.forEach(([x, h, z], i) => {
    const s = 0.8 + rand() * 0.6;
    _q.setFromEuler(_e.set(0, rand() * Math.PI * 2, 0));
    _m.compose(_p.set(x, h - 0.3, z), _q, _s.set(s, s, s));
    trunks.setMatrixAt(i, _m);
    leaves.setMatrixAt(i, _m);
    leaves.setColorAt(i, new THREE.Color().setHSL(0.27 + rand() * 0.06, 0.55, 0.32 + rand() * 0.1));
  });
  trunks.castShadow = leaves.castShadow = true;
  if (palmSpots.length) group.add(trunks, leaves);

  // --- rocks (collidable) ------------------------------------------------
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const rp = rockGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const v = _p.fromBufferAttribute(rp, i);
    const k = 1 + (Math.sin(v.x * 5.1) * Math.cos(v.z * 4.3) + Math.sin(v.y * 6.7)) * 0.12;
    rp.setXYZ(i, v.x * k, v.y * k * 0.8, v.z * k);
  }
  rockGeo.computeVertexNormals();
  const rockList = world.rocks;
  const rockMeshes = [];
  if (boulderTemplates.length) {
    // one mesh per rock so each is frustum-culled on its own (the scans are
    // ~120k triangles; only the rocks in view get drawn)
    rockList.forEach((r, i) => {
      const t = boulderTemplates[i % boulderTemplates.length];
      const m = new THREE.Mesh(t.geo, t.mat);
      const base = terrain.heightAt(r.x, r.z) - 0.25 * r.r;
      const top = r.y + 0.8 * r.r;
      const k = clamp((top - base) / (t.height * r.r), 0.55, 1.6);
      m.position.set(r.x, base, r.z);
      m.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
      m.scale.set(r.r * 1.05, r.r * k, r.r * 1.05);
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
      rockMeshes.push(m);
    });
  }
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: '#6f655c', roughness: 0.9, flatShading: true }), Math.max(1, rockList.length));
  rocks.count = rockList.length;
  rockList.forEach((r, i) => {
    _q.setFromEuler(_e.set(rand(), rand() * 6, rand()));
    _m.compose(_p.set(r.x, r.y, r.z), _q, _s.set(r.r, r.r * (1 + rand() * 0.4), r.r));
    rocks.setMatrixAt(i, _m);
  });
  rocks.castShadow = true; rocks.receiveShadow = true;
  if (rockList.length && !rockMeshes.length) group.add(rocks);

  // --- ramps (floating show ramps: see props/ramp.js; physics dims unchanged)
  for (const r of world.ramps) group.add(createRamp(r));

  // --- start / finish gate ---------------------------------------------------
  const sp = world.track.at(0, {});
  const hw = world.map.track.halfWidth + 4;
  const gate = createStartFinish(hw);
  gate.position.set(sp.x, terrain.levelAt(sp.x, sp.z), sp.z);
  gate.rotation.y = -Math.atan2(sp.tz, sp.tx);
  group.add(gate);

  // --- shortcut arch + signs ---------------------------------------------------
  if (terrain.arch) {
    const a = terrain.arch;
    const arch = new THREE.Mesh(new THREE.TorusGeometry(a.span, 3.2, 8, 20, Math.PI), new THREE.MeshStandardMaterial({ color: '#7a6a5c', roughness: 1, flatShading: true }));
    arch.position.set(a.x, 2 + terrain.levelAt(a.x, a.z), a.z);
    arch.rotation.y = -Math.atan2(a.tz, a.tx) + Math.PI / 2;
    arch.castShadow = true;
    group.add(arch);
  }
  if (world.shortcut) {
    const s = world.shortcut;
    const p0 = s.at(0.01, {});
    const sign = makeSign('SHORTCUT →', '#ffdd00');
    const sx = p0.x + p0.nx * 14, sz = p0.z + p0.nz * 14;
    sign.position.set(sx, Math.max(3 + terrain.levelAt(p0.x, p0.z), terrain.heightAt(sx, sz)), sz);
    sign.rotation.y = -Math.atan2(p0.tz, p0.tx) - Math.PI / 2 + 0.4;
    group.add(sign);
  }

  // --- boost pads (glowing chevrons floating on the water) -----------------
  const padTex = createPadResources().tex;
  const pads = world.boostPads.map((bp) => {
    const m = createBoostPad(bp.r);
    m.rotation.y = -Math.atan2(bp.dz, bp.dx) - Math.PI / 2;
    group.add(m);
    return { bp, m };
  });

  // --- buoys along the track edges ---------------------------------------------
  const buoySpots = [];
  const tr = world.track;
  const step = Math.round(22 / tr.spacing);
  const bhw = world.map.track.halfWidth + 1;
  for (let i = 0; i < tr.count; i += step) {
    for (const side of [-1, 1]) {
      const x = tr.x[i] - tr.tz[i] * side * bhw, z = tr.z[i] + tr.tx[i] * side * bhw;
      if (terrain.heightAt(x, z) > terrain.levelAt(x, z) - 1.2) continue;
      // tetrahedron turn marks where the course bends, cylinder marks elsewhere:
      // left edge orange, right edge yellow
      const k = Math.max(1, Math.round(90 / tr.spacing)), n = tr.count;
      const i0 = (i - k + n) % n, i1 = (i + k) % n;
      const turn = Math.abs(Math.atan2(tr.tx[i0] * tr.tz[i1] - tr.tz[i0] * tr.tx[i1], tr.tx[i0] * tr.tx[i1] + tr.tz[i0] * tr.tz[i1]));
      const tet = turn > 0.38;
      buoySpots.push({ x, z, type: tet ? 'tet' : 'cyl', color: tet ? MARK_COLORS.red : side < 0 ? MARK_COLORS.orange : MARK_COLORS.yellow });
    }
  }
  const buoys = createBuoyField(buoySpots);
  group.add(buoys.group);

  // --- floating physics (buoys + pads ride the real surface: waves + boat wakes)
  const FLOAT_RANGE = 250;          // m from camera within which floaters are simulated
  const BUOY_K = 42, BUOY_C = 4.6;  // heave spring / damper (damping ratio ~0.35: a little overshoot)
  const TILT_K = 26, TILT_C = 3.2;  // tilt spring / damper
  const SLOPE_D = 0.8;              // m, slope sampling offset
  const RIPPLE_MIN_REL = 0.7;       // m/s relative vertical speed that starts a ring
  const RIPPLE_GAIN = 3.5, RIPPLE_MAX = 10, RIPPLE_RADIUS = 0.7, RIPPLE_COOLDOWN = 0.25;
  const waves = world.waves;
  const surf = (x, z, t) => waves.heightAt(x, z, t) + waves.wakeAt(x, z);
  const nb = buoySpots.length;
  for (let i = 0; i < nb; i++) {
    const b = buoySpots[i];
    b.y = 0; b.vy = 0; b.rx = 0; b.rz = 0; b.vrx = 0; b.vrz = 0;
    b.prevT = 0; b.cool = 0; b.init = false;
    b.yaw = rand() * Math.PI * 2; b.yawV = (rand() - 0.5) * 0.12;
  }
  for (const p of pads) { p.y = 0; p.vy = 0; p.rx = 0; p.rz = 0; p.init = false; p.baseYaw = p.m.rotation.y; p.m.rotation.order = 'YXZ'; }
  // identity placement so far-away buoys that are never simulated still render
  for (let i = 0; i < nb; i++) {
    const b = buoySpots[i];
    _m.compose(_p.set(b.x, 0.02, b.z), _q.identity(), _s.set(1, 1, 1));
    buoys.set(i, _m);
  }
  buoys.flush();
  let lastTime = null;

  return {
    group,
    update(time, camPos) {
      padTex.offset.y = -time * 0.9;
      let dt = lastTime === null ? 0.016 : time - lastTime;
      lastTime = time;
      if (!(dt > 0)) dt = 0.016;
      if (dt > 0.05) dt = 0.05;
      // far scanned rocks are lost in the haze anyway: skip drawing them
      for (const m of rockMeshes) {
        const dx = m.position.x - camPos.x, dz = m.position.z - camPos.z;
        m.visible = dx * dx + dz * dz < 450 * 450;
      }
      const wake = waves.wake;
      const canRipple = typeof wake?.addRipple === 'function';
      const R2 = FLOAT_RANGE * FLOAT_RANGE;

      // boost pads: lighter, critically-damped ride on the surface
      for (const p of pads) {
        const bp = p.bp, m = p.m;
        const dx = bp.x - camPos.x, dz = bp.z - camPos.z;
        const near = dx * dx + dz * dz < R2;
        if (p.init && !near) continue;
        const h = surf(bp.x, bp.z, time);
        if (!p.init) { p.y = h; p.vy = 0; p.init = true; }
        const sx = (surf(bp.x + 1.5, bp.z, time) - surf(bp.x - 1.5, bp.z, time)) / 3;
        const sz = (surf(bp.x, bp.z + 1.5, time) - surf(bp.x, bp.z - 1.5, time)) / 3;
        p.vy += ((h - p.y) * 60 - p.vy * 13) * dt;
        p.y += p.vy * dt;
        const trz = -Math.atan(sx), trx = Math.atan(sz);
        p.rx += (trx - p.rx) * Math.min(1, dt * 8);
        p.rz += (trz - p.rz) * Math.min(1, dt * 8);
        m.position.set(bp.x, p.y + 0.12, bp.z);
        m.rotation.set(p.rx, p.baseYaw, p.rz);
      }

      // buoys: spring-damper heave + tilt following the real surface
      for (let i = 0; i < nb; i++) {
        const b = buoySpots[i];
        const dx = b.x - camPos.x, dz = b.z - camPos.z;
        if (b.init && dx * dx + dz * dz > R2) { b.prevT = 0; b.far = true; continue; }
        const h = surf(b.x, b.z, time);
        if (!b.init || b.far) {
          // (re)entering range: snap to the surface instead of springing from stale state
          b.y = h; b.vy = 0; b.rx = b.rz = b.vrx = b.vrz = 0; b.prevT = h; b.init = true; b.far = false;
        }
        const sx = (surf(b.x + SLOPE_D, b.z, time) - surf(b.x - SLOPE_D, b.z, time)) / (2 * SLOPE_D);
        const sz = (surf(b.x, b.z + SLOPE_D, time) - surf(b.x, b.z - SLOPE_D, time)) / (2 * SLOPE_D);
        const wvy = (h - b.prevT) / dt; // vertical speed of the water itself
        b.prevT = h;
        // semi-implicit Euler
        b.vy += ((h - b.y) * BUOY_K - b.vy * BUOY_C) * dt;
        b.y += b.vy * dt;
        b.vrz += ((-Math.atan(sx) * 0.9 - b.rz) * TILT_K - b.vrz * TILT_C) * dt;
        b.vrx += ((Math.atan(sz) * 0.9 - b.rx) * TILT_K - b.vrx * TILT_C) * dt;
        b.rz += b.vrz * dt;
        b.rx += b.vrx * dt;
        // slow random yaw drift
        b.yawV += (Math.random() - 0.5) * 0.4 * dt - b.yawV * 0.5 * dt;
        b.yaw += b.yawV * dt;
        // bob rings: the buoy is moving vertically relative to the water (a wake hit it)
        b.cool -= dt;
        if (canRipple && b.cool <= 0) {
          const rel = Math.abs(b.vy - wvy);
          if (rel > RIPPLE_MIN_REL) {
            wake.addRipple(b.x, b.z, Math.min(RIPPLE_MAX, rel * RIPPLE_GAIN), RIPPLE_RADIUS);
            b.cool = RIPPLE_COOLDOWN;
          }
        }
        _q.setFromEuler(_e.set(b.rx, b.yaw, b.rz, 'YXZ'));
        _m.compose(_p.set(b.x, b.y + 0.02, b.z), _q, _s.set(1, 1, 1));
        buoys.set(i, _m);
      }
      buoys.flush();
    },
  };
}
