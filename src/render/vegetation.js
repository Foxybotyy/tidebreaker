import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mulberry32, smoothstep } from '../core/noise.js';
import { TERRAIN_TIME } from './terrainMaterial.js';

// Realistic plants: Tripo HD palms + Poly Haven scanned jungle trees/shrubs.
// Near the camera each plant is the real model (instanced per 150 m cell,
// swaying in the wind); further out it becomes an impostor, a camera-facing
// cut-out rendered from that same model, so whole hillsides stay covered.

const KINDS = {
  // near: metres from the camera inside which the full model is drawn
  palmTall: { url: './models/palm-tall.glb', near: 90 },
  palmCluster: { url: './models/palm-cluster.glb', near: 90 },
  jungle: { url: './models/jungle-tree.glb', near: 45 },
  shrub: { url: './models/tropical-shrub.glb', near: 45 },
  pachira: { url: './ph/models/pachira_aquatica_01_lod.glb', near: 35, impostor: false },
  // (Sunset Canyon is bare desert now: its cottonwood/willow/sage models are no longer loaded)
};
const CELL = 80; // small cells so only the plants right around the camera are full models
const templates = {};

export async function preloadVegetation(renderer) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(Object.entries(KINDS).map(async ([id, k]) => {
    const g = await loader.loadAsync(k.url).catch(() => null);
    if (!g) return;
    templates[id] = makeTemplate(g.scene, k, renderer);
  }));
}
export const hasVegetation = (style) => style === 'canyon'
  ? !!(templates.willow && templates.sage)
  : !!(templates.palmTall || templates.jungle);

function makeTemplate(scene, kind, renderer) {
  scene.updateMatrixWorld(true);
  const parts = [];
  const box = new THREE.Box3();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    geo.computeBoundingBox();
    box.union(geo.boundingBox);
    parts.push({ geo, mat: o.material });
  });
  // long axis up: some exports lie on their side
  const size = box.getSize(new THREE.Vector3());
  // plant base: centre of the lowest 6% of vertices (trunks lean, so the
  // bounding-box centre would float the roots off to one side)
  let bx = 0, bz = 0, bn = 0;
  const yCut = box.min.y + size.y * 0.06;
  for (const p of parts) {
    const a = p.geo.attributes.position;
    for (let i = 0; i < a.count; i += 3) if (a.getY(i) < yCut) { bx += a.getX(i); bz += a.getZ(i); bn++; }
  }
  if (bn) { bx /= bn; bz /= bn; } else { bx = (box.min.x + box.max.x) / 2; bz = (box.min.z + box.max.z) / 2; }
  const s = 1 / size.y; // unit height: instances scale to metres
  for (const p of parts) {
    p.geo.translate(-bx, -box.min.y, -bz);
    p.geo.scale(s, s, s);
    p.geo.computeBoundingSphere();
    p.mat = swayMaterial(p.mat);
  }
  const t = { parts, near: kind.near, aspect: Math.max(size.x, size.z) / size.y };
  if (kind.impostor !== false) t.impostor = bakeImpostor(t, renderer);
  return t;
}

// gentle wind: bend proportional to height², per-instance phase
function swayMaterial(src) {
  const m = src.clone();
  m.side = THREE.DoubleSide;
  m.transparent = false;
  m.alphaTest = m.map && m.alphaTest ? m.alphaTest : 0;
  m.depthWrite = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWindTime = TERRAIN_TIME;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 ip = instanceMatrix[3].xyz;
  float ph = ip.x * 0.13 + ip.z * 0.17;
  float hh = transformed.y * transformed.y;
  float gust = sin(uWindTime * 0.9 + ph) * 0.6 + sin(uWindTime * 2.3 + ph * 2.1) * 0.25;
  transformed.x += hh * gust * 0.035;
  transformed.z += hh * cos(uWindTime * 0.7 + ph) * 0.02;
#endif`);
  };
  m.customProgramCacheKey = () => 'sway' + src.uuid;
  return m;
}

// Render the plant once from the side into a transparent texture.
function bakeImpostor(t, renderer) {
  const W = 512, H = Math.round(512 / Math.max(0.35, t.aspect));
  const rt = new THREE.WebGLRenderTarget(W, Math.min(1024, H), { samples: 4, colorSpace: THREE.LinearSRGBColorSpace });
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#dcecff', '#6b6048', 1.6));
  const d = new THREE.DirectionalLight('#fff4e0', 2.6);
  d.position.set(0.5, 1, 0.8);
  scene.add(d);
  const g = new THREE.Group();
  for (const p of t.parts) {
    const m = p.mat.clone();
    m.onBeforeCompile = () => {};
    g.add(new THREE.Mesh(p.geo, m));
  }
  scene.add(g);
  const hw = t.aspect / 2 * 1.04;
  const cam = new THREE.OrthographicCamera(-hw, hw, 1.02, -0.01, -10, 10);
  cam.position.set(0, 0, 5);
  const prev = { rt: renderer.getRenderTarget(), tm: renderer.toneMapping, cc: renderer.getClearAlpha() };
  const cc = renderer.getClearColor(new THREE.Color());
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x506030, 0);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(prev.rt);
  renderer.toneMapping = prev.tm;
  renderer.setClearColor(cc, prev.cc);
  for (const c of g.children) c.material.dispose();
  return { tex: rt.texture, w: hw * 2, h: 1.03, rt };
}

function makeImp(imp) {
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tMap: { value: null }, uSize: { value: new THREE.Vector2() } }]),
    vertexShader: IMP_VS, fragmentShader: IMP_FS, fog: true, side: THREE.DoubleSide,
  });
  m.uniforms.tMap.value = imp.tex;
  m.uniforms.uSize.value.set(imp.w, imp.h);
  return m;
}
const IMP_VS = `
  #include <common>
  #include <fog_pars_vertex>
  uniform vec2 uSize;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 ip = instanceMatrix[3].xyz;
    float sc = length(instanceMatrix[1].xyz);
    vec3 toCam = cameraPosition - ip; toCam.y = 0.0;
    vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(1e-5, 0.0, 0.0));
    vec3 wp = ip + right * position.x * uSize.x * sc + vec3(0.0, position.y * uSize.y * sc, 0.0);
    vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const IMP_FS = `
  #include <common>
  #include <fog_pars_fragment>
  uniform sampler2D tMap;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(tMap, vUv);
    if (c.a < 0.5) discard;
    gl_FragColor = vec4(c.rgb / max(c.a, 1e-3), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// quad from x=-0.5..0.5, y=0..1
const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);

// Scatter plants over the lagoon islands and build per-cell instanced meshes.
export function createVegetation(world) {
  const terrain = world.terrain;
  const group = new THREE.Group();
  const rand = mulberry32(7);
  const n = {};
  const items = []; // {kind, x, y, z, s, yaw, tilt}
  const rule = (kind, count, test, size) => {
    if (!templates[kind]) return;
    let made = 0;
    for (let tries = 0; tries < count * 30 && made < count; tries++) {
      const x = (rand() * 2 - 1) * terrain.ext, z = (rand() * 2 - 1) * terrain.ext;
      const h = terrain.heightAt(x, z);
      terrain.normalAt(x, z, n);
      const v = terrain.noise(x * 0.015 + 3.7, z * 0.015 - 1.2);
      if (!test(h, n.y, v, x, z)) continue;
      if (world.vegExclude && world.vegExclude.some((e) => Math.hypot(e.x - x, e.z - z) < e.r)) continue; // resort grounds
      items.push({ kind, x, y: h - 0.15, z, s: size(), yaw: rand() * Math.PI * 2, tilt: [n.x, n.z] });
      made++;
    }
  };
  const lvl = (x, z) => terrain.levelAt(x, z);
  if (world.map.style === 'canyon') {
    const hw = world.map.track.halfWidth;
    const td = (x, z) => Math.min(terrain.trackDistAt(x, z), terrain.shortcutDistAt?.(x, z) ?? 1e9);
    // riparian strip: willow/tamarisk thickets right at the waterline, cottonwoods just behind
    rule('willow', 1500, (h, ny, v, x, z) => { const d = td(x, z); return d > hw + 3 && d < hw + 15 && h > 0.3 && h < 8 && ny > 0.6; }, () => 2.2 + rand() * 2.2);
    rule('cottonwood', 220, (h, ny, v, x, z) => { const d = td(x, z); return d > hw + 6 && d < hw + 22 && h > 0.6 && h < 9 && ny > 0.8 && v > -0.3; }, () => 10 + rand() * 7);
    // sagebrush scattered over the slickrock plateau
    rule('sage', 2600, (h, ny, v, x, z) => td(x, z) > hw + 24 && ny > 0.88 && rand() < 0.5 + v, () => 0.7 + rand() * 0.9);
  } else {
  // palms line the beaches and the low ground just behind them
  rule('palmTall', 520, (h, ny, v, x, z) => { const a = h - lvl(x, z); return a > 0.7 && a < 9 && ny > 0.8 && rand() < smoothstep(9, 1.5, a); }, () => 9 + rand() * 7);
  rule('palmCluster', 160, (h, ny, v, x, z) => { const a = h - lvl(x, z); return a > 0.9 && a < 7 && ny > 0.82 && rand() < smoothstep(7, 1.5, a); }, () => 11 + rand() * 5);
  // jungle canopy on the hills, in big patches
  // closed canopy: thousands of overlapping crowns wherever the jungle mask is on
  rule('jungle', 5000, (h, ny, v, x, z) => { const a = h - lvl(x, z); return a > 2.6 && ny > 0.55 && v > -0.45; }, () => 9 + rand() * 7);
  // undergrowth
  rule('shrub', 2600, (h, ny, v, x, z) => { const a = h - lvl(x, z); return a > 1.1 && ny > 0.6; }, () => 1.6 + rand() * 1.4);
  rule('pachira', 700, (h, ny, v, x, z) => { const a = h - lvl(x, z); return a > 2.0 && ny > 0.65 && v > -0.4; }, () => 2.5 + rand() * 2.5);
  }

  // hand-placed plants (the resort's palms)
  for (const e of world.vegExtra || []) if (templates[e.kind]) items.push({ kind: e.kind, x: e.x, y: terrain.heightAt(e.x, e.z) - 0.15, z: e.z, s: e.s, yaw: rand() * Math.PI * 2, tilt: [0, 0] });

  // bucket into cells
  const cells = new Map();
  for (const it of items) {
    const key = `${Math.floor(it.x / CELL)},${Math.floor(it.z / CELL)}`;
    if (!cells.has(key)) cells.set(key, { cx: (Math.floor(it.x / CELL) + 0.5) * CELL, cz: (Math.floor(it.z / CELL) + 0.5) * CELL, byKind: {} });
    const c = cells.get(key);
    (c.byKind[it.kind] ||= []).push(it);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sv = new THREE.Vector3(), pv = new THREE.Vector3();
  const impMats = {};
  const cellList = [];
  for (const c of cells.values()) {
    const entry = { cx: c.cx, cz: c.cz, groups: [] };
    for (const [kind, list] of Object.entries(c.byKind)) {
      const t = templates[kind];
      const near = t.parts.map((p) => {
        const im = new THREE.InstancedMesh(p.geo, p.mat, list.length);
        im.castShadow = true; im.receiveShadow = true;
        return im;
      });
      let imp = null;
      if (t.impostor) {
        impMats[kind] ||= makeImp(t.impostor);
        imp = new THREE.InstancedMesh(quad, impMats[kind], list.length);
      }
      list.forEach((it, i) => {
        // lean a little downhill (palms reach for the light over the water)
        const lean = kind.startsWith('palm') ? 0.12 : 0.03;
        e.set(it.tilt[1] * lean * 4 + (rand() - 0.5) * lean, it.yaw, -it.tilt[0] * lean * 4 + (rand() - 0.5) * lean, 'YXZ');
        q.setFromEuler(e);
        m4.compose(pv.set(it.x, it.y, it.z), q, sv.setScalar(it.s));
        for (const im of near) im.setMatrixAt(i, m4);
        if (imp) { m4.compose(pv, new THREE.Quaternion(), sv.setScalar(it.s)); imp.setMatrixAt(i, m4); }
      });
      for (const im of near) { im.computeBoundingSphere(); group.add(im); }
      if (imp) { imp.computeBoundingSphere(); imp.frustumCulled = false; group.add(imp); }
      entry.groups.push({ near, imp, nearDist: t.near });
    }
    cellList.push(entry);
  }

  let saved = null;
  return {
    group,
    count: items.length,
    setReflectPass(on) {
      if (on) {
        saved = [];
        for (const c of cellList) for (const g of c.groups) {
          if (!g.near[0]?.visible) continue;
          saved.push(g);
          for (const im of g.near) im.visible = false;
          if (g.imp) g.imp.visible = true;
        }
      } else if (saved) {
        for (const g of saved) { for (const im of g.near) im.visible = true; if (g.imp) g.imp.visible = false; }
        saved = null;
      }
    },
    update(camPos) {
      for (const c of cellList) {
        const dx = c.cx - camPos.x, dz = c.cz - camPos.z;
        // distance to the cell's nearest edge, so plants don't pop at its far side
        const d = Math.max(0, Math.hypot(dx, dz) - CELL * 0.7);
        for (const g of c.groups) {
          const isNear = d < g.nearDist;
          for (const im of g.near) im.visible = isNear;
          if (g.imp) g.imp.visible = !isNear && d < 2400;
        }
      }
    },
  };
}
