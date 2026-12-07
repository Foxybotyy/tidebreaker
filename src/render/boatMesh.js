import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BOAT_CLASSES } from '../game/boatClasses.js';
import { BoatExhaust } from './exhaustFx.js';

// Tripo hull models, loaded once and cloned per racer. Each is normalised to
// the class length, bow to -Z, keel at the procedural hull's keel depth.
const templates = {};
export async function preloadBoatModels() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(Object.values(BOAT_CLASSES).map(async (cls) => {
    try {
      const gltf = await loader.loadAsync(cls.model);
      templates[cls.id] = normaliseModel(gltf.scene, cls);
    } catch (e) {
      console.warn('boat model failed, using placeholder:', cls.id, e);
    }
  }));
}

function normaliseModel(scene, cls) {
  const holder = new THREE.Group();
  holder.add(scene);
  holder.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(holder);
  // lay the long axis along Z, then flip end-for-end if the bow came out at +Z
  const raw = box.getSize(new THREE.Vector3());
  scene.rotation.y = (raw.x > raw.z ? Math.PI / 2 : 0) + (cls.modelFlip ? Math.PI : 0);
  holder.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  const s = cls.length / size.z;
  scene.scale.setScalar(s);
  holder.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(holder);
  const c = box.getCenter(new THREE.Vector3());
  scene.position.set(-c.x, -box.min.y + (cls.keel ?? -0.45), -c.z + (cls.shiftZ ?? 0));
  scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  return holder;
}

// team colour goes on the bright, unsaturated (white) paint of the texture;
// dark trim, glass and any coloured detail keep their own colours
function tintMaterial(src, color, mode = 'white', scorch = null) {
  const m = src.clone();
  // PBR models carry their own roughness/metal maps (the scalars multiply
  // them); only give plain models a glossy race-paint finish
  if (!m.roughnessMap) m.roughness = Math.min(m.roughness ?? 0.5, 0.35);
  if (!m.metalnessMap) m.metalness = 0.05;
  if (mode === 'red') { m.side = THREE.FrontSide; m.envMapIntensity = 1.2; }
  const tint = new THREE.Color(color);
  // 'white': the team colour goes on the white paint; 'red': it replaces the
  // red livery (keeping the paint's own shading), white/black trim stays
  const chunk = mode === 'red' ? `
{
  vec3 c = diffuseColor.rgb;
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float redness = smoothstep(0.08, 0.25, c.r - max(c.g, c.b)) * smoothstep(0.05, 0.2, mx - mn);
  float shade = c.r / max(0.62, 1e-3);
  diffuseColor.rgb = mix(c, uTint * clamp(shade, 0.15, 1.4), redness);
}` : `
{
  vec3 c = diffuseColor.rgb;
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float w = smoothstep(0.22, 0.5, lum) * (1.0 - smoothstep(0.06, 0.2, sat));
  diffuseColor.rgb = mix(c, uTint * (0.45 + 0.75 * lum), w);
}`;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTint = { value: tint };
    sh.uniforms.uScorch = scorch || { value: 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vScP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvScP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uTint; uniform float uScorch; varying vec3 vScP;
float scH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float scN(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(scH(i), scH(i + vec3(1,0,0)), f.x), mix(scH(i + vec3(0,1,0)), scH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(scH(i + vec3(0,0,1)), scH(i + vec3(1,0,1)), f.x), mix(scH(i + vec3(0,1,1)), scH(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>${chunk}
if (uScorch > 0.001) {
  vec3 sp = vScP * 1.7;
  float sn = scN(sp * 2.0) * 0.55 + scN(sp * 5.0) * 0.3 + scN(sp * 11.0) * 0.15;
  // soot is heaviest toward the stern (+Z) and in streaks; it recedes as uScorch fades
  float stern = smoothstep(-2.5, 3.5, vScP.z) * 0.5 + 0.5;
  float thr = 1.0 - uScorch * 1.15 * stern;
  float charA = smoothstep(thr, thr + 0.25, sn + 0.3 * uScorch);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.011, 0.01), clamp(charA * 0.93, 0.0, 1.0));
}`);
  };
  m.customProgramCacheKey = () => 'boatTintS' + mode;
  return m;
}

// Procedural placeholder speedboat (forward = -Z). Swap for a Blender/Tripo
// GLB later: anything returned here just needs to be a THREE.Object3D whose
// origin is the centre of mass, with the bow pointing to -Z.

function hullGeometry() {
  // cross-sections from stern (z=+3) to bow (z=-3.4): [z, halfBeam, keelDepth, deckHeight]
  const S = [
    [3.0, 1.05, -0.38, 0.45],
    [2.0, 1.1, -0.42, 0.48],
    [0.5, 1.12, -0.45, 0.5],
    [-1.0, 1.02, -0.43, 0.55],
    [-2.2, 0.72, -0.35, 0.62],
    [-3.0, 0.32, -0.15, 0.7],
    [-3.45, 0.02, 0.25, 0.72],
  ];
  // each section: points around: deck-left, chine-left, keel, chine-right, deck-right
  const ring = (s) => {
    const [z, b, k, d] = s;
    return [
      [-b, d, z], [-b * 0.92, k * 0.35, z], [0, k, z], [b * 0.92, k * 0.35, z], [b, d, z],
    ];
  };
  const verts = [];
  const tri = (a, b, c) => verts.push(...a, ...b, ...c);
  for (let i = 0; i < S.length - 1; i++) {
    const r0 = ring(S[i]), r1 = ring(S[i + 1]);
    for (let j = 0; j < 4; j++) {
      tri(r0[j], r1[j], r0[j + 1]);
      tri(r0[j + 1], r1[j], r1[j + 1]);
    }
  }
  // transom
  const rs = ring(S[0]);
  for (let j = 1; j < 4; j++) tri(rs[0], rs[j], rs[j + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeVertexNormals();
  return g;
}

function deckGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-1.05, 3.0);
  shape.lineTo(1.05, 3.0);
  shape.lineTo(1.12, 0.5);
  shape.lineTo(1.02, -1.0);
  shape.lineTo(0.72, -2.2);
  shape.lineTo(0.32, -3.0);
  shape.lineTo(0.0, -3.45);
  shape.lineTo(-0.32, -3.0);
  shape.lineTo(-0.72, -2.2);
  shape.lineTo(-1.02, -1.0);
  shape.lineTo(-1.12, 0.5);
  shape.closePath();
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(Math.PI / 2);
  return g;
}

// Racing outboard, modelled from primitives: a rounded glossy cowling with a
// team-colour top, tapered midsection, a thin foil-section leg, the
// anti-ventilation plate and a three-blade prop. Origin = transom, +Z aft.
function buildOutboard(paint) {
  const g = new THREE.Group();
  const black = new THREE.MeshPhysicalMaterial({ color: '#141518', roughness: 0.28, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08 });
  const metal = new THREE.MeshStandardMaterial({ color: '#8a8f96', roughness: 0.3, metalness: 0.9 });
  // cowling: a lathe profile (egg shape) squashed into a tall rounded block
  const prof = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    prof.push(new THREE.Vector2(Math.max(0.001, Math.sin(Math.PI * Math.pow(t, 0.85)) * 0.5 * (1 - 0.15 * t)), t - 0.5));
  }
  const cowlGeo = new THREE.LatheGeometry(prof, 28);
  cowlGeo.rotateX(Math.PI / 2); // long axis fore-aft
  cowlGeo.scale(0.78, 1.25, 1.1); // width, height, length
  const cowl = new THREE.Mesh(cowlGeo, black);
  cowl.position.set(0, 0.86, 0.42);
  // painted top shell
  const top = new THREE.Mesh(cowlGeo, paint);
  top.scale.set(1.02, 0.42, 1.02);
  top.position.set(0, 1.12, 0.42);
  // midsection taper down to the leg
  const mid = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.13, 0.55, 18), black);
  mid.scale.set(1, 1, 1.8);
  mid.position.set(0, 0.3, 0.42);
  // leg: symmetric foil section extruded downward
  const foil = new THREE.Shape();
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const x = i / N; const yt = 0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
    if (i === 0) foil.moveTo(x, yt); else foil.lineTo(x, yt);
  }
  for (let i = N; i >= 0; i--) {
    const x = i / N; const yt = 0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
    foil.lineTo(x, -yt);
  }
  const legGeo = new THREE.ExtrudeGeometry(foil, { depth: 0.75, bevelEnabled: false, curveSegments: 4 });
  legGeo.rotateX(Math.PI / 2); // extrude down
  legGeo.rotateY(-Math.PI / 2); // chord fore-aft
  legGeo.scale(0.55, 1, 0.55);
  const leg = new THREE.Mesh(legGeo, black);
  leg.position.set(0, 0.05, 0.15);
  // anti-ventilation plate and gearcase torpedo
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.6), metal);
  plate.position.set(0, -0.36, 0.45);
  const torp = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 6, 14), black);
  torp.rotation.x = Math.PI / 2;
  torp.position.set(0, -0.68, 0.42);
  // prop
  const prop = new THREE.Group();
  const blade = new THREE.CircleGeometry(0.17, 12, 0, Math.PI * 0.7);
  for (let k = 0; k < 3; k++) {
    const b = new THREE.Mesh(blade, metal);
    b.rotation.set(0.5, 0, k * Math.PI * 2 / 3);
    prop.add(b);
  }
  prop.position.set(0, -0.68, 0.72);
  metal.side = THREE.DoubleSide;
  g.add(cowl, top, mid, leg, plate, torp, prop);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.prop = prop;
  g.scale.setScalar(0.62);
  return g;
}

export function createBoatMesh(color = '#e8322b', accent = '#ffffff', number = 1, classId = 'inferno') {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const cls = BOAT_CLASSES[classId] || BOAT_CLASSES.comet;
  const tpl = templates[cls.id];
  const scorch = { value: 0 };

  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.1, side: THREE.DoubleSide });
  const white = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.3, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: '#1d1f24', roughness: 0.5 });
  const glass = new THREE.MeshStandardMaterial({ color: '#9fd8ff', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.45 });

  const hull = new THREE.Mesh(hullGeometry(), paint);
  hull.castShadow = true;
  body.add(hull);

  const deck = new THREE.Mesh(deckGeometry(), white);
  deck.position.y = 0.5;
  deck.castShadow = true;
  body.add(deck);

  // racing stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 5.6), new THREE.MeshStandardMaterial({ color, roughness: 0.3 }));
  stripe.position.set(0, 0.62, -0.3);
  body.add(stripe);

  // cockpit
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.35, 1.6), dark);
  cockpit.position.set(0, 0.55, 0.6);
  body.add(cockpit);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 0.06), glass);
  screen.position.set(0, 0.92, -0.25);
  screen.rotation.x = -0.6;
  body.add(screen);

  // driver
  const driver = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.45, 4, 8), new THREE.MeshStandardMaterial({ color: accent === '#ffffff' ? '#222' : accent }));
  torso.position.y = 0.95;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), new THREE.MeshStandardMaterial({ color, roughness: 0.2, metalness: 0.3 }));
  helmet.position.y = 1.5;
  driver.add(torso, helmet);
  driver.position.set(0, 0, 0.75);
  torso.castShadow = helmet.castShadow = true;
  body.add(driver);

  // outboard engine (pivots with steering)
  const engine = buildOutboard(paint);
  engine.position.set(0, 0, 3.0);
  body.add(engine);

  // number plate on both sides
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = accent; g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#111'; g.font = 'bold 54px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 64, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const plateMat = new THREE.MeshBasicMaterial({ map: tex });
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.45), plateMat);
    plate.position.set(side * 1.09, 0.2, -1.2);
    plate.rotation.y = side * Math.PI / 2;
    body.add(plate);
  }

  // shield bubble (hidden until used)
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(4.2, 24, 16),
    new THREE.MeshBasicMaterial({ color: '#66ccff', transparent: true, opacity: 0.22, depthWrite: false })
  );
  shield.scale.set(0.75, 0.55, 1);
  shield.visible = false;
  root.add(shield);

  // night kit: nav lights, stern light and a neon underglow in team colour
  const night = new THREE.Group();
  const navGeo = new THREE.SphereGeometry(0.09, 8, 6);
  const mk = (c, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), toneMapped: false });
  const red = new THREE.Mesh(navGeo, mk('#ff2020', 6)); red.position.set(-0.55, 0.72, -2.4);
  const green = new THREE.Mesh(navGeo, mk('#20ff40', 6)); green.position.set(0.55, 0.72, -2.4);
  const stern = new THREE.Mesh(navGeo, mk('#ffffff', 1.6)); stern.position.set(0, 1.35, 3.25); stern.scale.setScalar(0.6);
  const glowMat = mk(color, 3.5);
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 4.8), glowMat);
    strip.position.set(side * 1.06, 0.4, 0.1);
    strip.rotation.y = side * -0.03;
    night.add(strip);
  }
  night.add(red, green, stern);
  night.visible = false;
  root.add(night);

  if (tpl) {
    // swap the placeholder hull for the class model
    for (const o of [hull, deck, stripe, cockpit, screen]) body.remove(o);
    body.children.filter((o) => o.material === plateMat).forEach((o) => body.remove(o));
    const model = tpl.clone(true);
    const cache = new Map();
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (!cache.has(o.material)) cache.set(o.material, tintMaterial(o.material, color, cls.tint, scorch));
      o.material = cache.get(o.material);
    });
    body.add(model);
    driver.visible = cls.driver;
    if (cls.driverPos) driver.position.set(...cls.driverPos);
    engine.position.set(0, cls.engineY ?? 0, cls.length / 2 - 0.25);
    engine.visible = cls.outboard !== false; // jet-drive models have their own propulsion
  }

  // hull footprint for the water simulation
  const hullFoot = tpl
    ? { halfLen: cls.length / 2, halfBeam: cls.halfBeam ?? 1.2 }
    : { halfLen: 3.2, halfBeam: 1.1 };
  root.userData = { scorch, engine, shield, driver, night, hull: hullFoot, body, cls };
  root.userData.exhaust = tpl ? new BoatExhaust(root, cls) : null;
  return root;
}

export const BOAT_COLORS = [
  ['#e8322b', '#ffffff'], // player red
  ['#1e88e5', '#ffffff'],
  ['#fdd835', '#222222'],
  ['#43a047', '#ffffff'],
  ['#8e24aa', '#ffffff'],
  ['#fb8c00', '#ffffff'],
  ['#00acc1', '#ffffff'],
  ['#f06292', '#ffffff'],
];
