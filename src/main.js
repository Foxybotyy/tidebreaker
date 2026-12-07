import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { World } from './core/world.js';
import { Boat } from './core/boat.js';
import { AIDriver } from './core/ai.js';
import { clamp } from './core/noise.js';
import { MAPS, MAP_ORDER } from './maps/index.js';
import { createWater, makeHeightTexture } from './render/water.js';
import { createTerrainMesh, createProps, preloadBoulders } from './render/scenery.js';
import { preloadTerrainTextures, setTerrainAnisotropy, TERRAIN_TIME, TERRAIN_SUN } from './render/terrainMaterial.js';
import { createNightSky } from './render/nightSky.js';
import { preloadVegetation, createVegetation, hasVegetation } from './render/vegetation.js';
import { createLagoonDecor } from './render/lagoonDecor.js';
import { createResort, preloadResort } from './render/resort.js';
import { createCliffs } from './render/cliffs.js';
import { createCliffKit, preloadCliffKit } from './render/cliffKit.js';
import { createGates } from './render/gates.js';
import { createDesertDust, createHeatShimmerPass } from './render/desertFx.js';
import { TrailMap } from './render/trailMap.js';
import { createReflection } from './render/reflection.js';
import { createCanyon } from './render/canyon.js';
import { createBoatMesh, BOAT_COLORS, preloadBoatModels } from './render/boatMesh.js';
import { BOAT_CLASSES, CLASS_ORDER } from './game/boatClasses.js';

function classSpec(cls) {
  const s = { ...cls.spec };
  if (s.inertia) s.inertia = new THREE.Vector3(...s.inertia);
  return s;
}
import { ExplosionFx } from './render/explosionFx.js';
import { Particles, Wake, emitBoatFx, emitSplash, emitExplosion, FX_TINT, FX_SUN } from './render/effects.js';
import { WaterSim } from './render/waterSim.js';
import { Racer, Race, collideBoats } from './game/race.js';
import { ItemSystem } from './game/items.js';
import { Input } from './game/input.js';
import { GameAudio } from './game/audio.js';
import { HUD, fmtTime } from './game/hud.js';

const $ = (id) => document.getElementById(id);
const DT = 1 / 120;
const AI_NAMES = ['Marlin', 'Barracuda', 'Stingray', 'Mako', 'Wahoo', 'Tarpon', 'Kingfish'];
const DIFFICULTY = {
  easy: { skill: [0.8, 0.88], shortcut: 0.0, rocket: 0.1 },
  normal: { skill: [0.88, 0.97], shortcut: 0.25, rocket: 0.3 },
  hard: { skill: [0.96, 1.04], shortcut: 0.45, rocket: 0.6 },
};
const CUP_POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
const ordinal = (n) => `${n}${['st', 'nd', 'rd'][n - 1] || 'th'}`;

// ---------------------------------------------------------------------------
// renderer / scene (persistent across maps)
// ---------------------------------------------------------------------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.3, 8000);

// post: bloom (strong on night maps, a soft glow on sun glints by day) and a
// filmic grade (warmth, contrast, vignette). Multisampled so edges stay clean.
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));

// ---------------------------------------------------------------------------
// Canyon lighting (all canyon-only; the lagoon never touches these)
// Every feature has its own switch. Cost notes: GTAO = one extra depth/normal
// scene draw + AO + denoise at AO_SCALE resolution (the main cost, ~1-2 ms);
// shadow map size/extent = fill rate + memory; bounce fill = negligible.
// ---------------------------------------------------------------------------
const CANYON_LIGHT = {
  ao: true, // screen-space ambient occlusion (GTAO) on/off
  aoScale: 0.5, // AO buffer resolution relative to the screen (0.5 = half)
  aoRadius: 4.0, // metres: occlusion search radius (large rock forms)
  aoThickness: 3.0, // metres: depth difference counted as an occluder
  aoDistanceExponent: 1.4, // >1 weights near occluders more (distance falloff)
  aoFallOff: 0.9, // 0..1 how fast far samples fade
  aoSamples: 12,
  aoIntensity: 0.85, // blend strength 0..1
  aoDenoise: { radius: 6, samples: 12, lumaPhi: 10, depthPhi: 2, normalPhi: 3 },
  shadowExtent: 150, // half-size (m) of the shadow box around the player
  shadowMap: 4096, // clamped to the GPU limit; 8192 for max crispness
  shadowBias: -0.0004,
  shadowNormalBias: 0.07, // scaled with texel size, kills acne on grazing walls
  shadowSnap: true, // snap shadow camera to texel grid (no shimmer)
  bounce: true, // warm fill light from the side opposite the sun
  bounceColor: '#ff9a5c',
  bounceIntensity: 0.65,
  bounceElevation: -0.15, // y of the fill direction (slightly from below)
  hemiSky: '#5c82bd', // cool skylight in shade
  hemiGround: '#d2753e', // warm bounce off sunlit sandstone
  hemiIntensity: 0.62,
};
const gtao = new GTAOPass(scene, camera, Math.round(window.innerWidth * CANYON_LIGHT.aoScale), Math.round(window.innerHeight * CANYON_LIGHT.aoScale));
gtao.enabled = false;
{
  // AO buffers at reduced resolution regardless of what the composer asks for
  const baseSetSize = gtao.setSize.bind(gtao);
  gtao.setSize = (w, h) => baseSetSize(Math.max(2, Math.round(w * CANYON_LIGHT.aoScale)), Math.max(2, Math.round(h * CANYON_LIGHT.aoScale)));
  // keep the water surface (transparent shader, no meaningful normals) and
  // anything that is not solid rock out of the AO depth/normal pre-pass
  const baseHide = gtao.overrideVisibility.bind(gtao);
  const baseShow = gtao.restoreVisibility.bind(gtao);
  let hidden = null;
  gtao.overrideVisibility = () => {
    baseHide();
    hidden = [];
    const w = level?.water?.mesh;
    if (w && w.visible) { w.visible = false; hidden.push(w); }
    // see-through effects (jet flames, glows, smoke, spray) must not occlude:
    // drawn solid into the AO pre-pass they leave dark blocks around them
    scene.traverse((o) => {
      if (!o.visible) return;
      const m = o.material;
      if (o.isSprite || (m && !Array.isArray(m) && m.transparent && !m.depthWrite)) { o.visible = false; hidden.push(o); }
    });
  };
  gtao.restoreVisibility = () => {
    baseShow();
    if (hidden) for (const o of hidden) o.visible = true;
    hidden = null;
  };
}
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.9, 0.5, 0.8);
composer.addPass(bloom);
// heat haze over the far desert (canyon only; enabled per level)
const shimmer = createHeatShimmerPass();
shimmer.enabled = false;
composer.addPass(shimmer);
composer.addPass(new OutputPass());
const gradePass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uWarm: { value: 0 }, uContrast: { value: 1 }, uSat: { value: 1 }, uVignette: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uWarm, uContrast, uSat, uVignette; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(l), c, uSat);
      c = (c - 0.5) * uContrast + 0.5;
      // warm highlights, slightly cooler shadows (golden-hour film look)
      c += vec3(0.06, 0.02, -0.04) * uWarm * smoothstep(0.2, 0.9, l) + vec3(-0.01, 0.0, 0.02) * uWarm * (1.0 - l);
      vec2 d = vUv - 0.5;
      c *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
});
composer.addPass(gradePass);
let useBloom = false;

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloom.resolution.set(window.innerWidth / 2, window.innerHeight / 2);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});
const reflection = createReflection(renderer, 0.5);
window.addEventListener('resize', () => { reflection.resize(); level?.dust?.setViewport?.(renderer.domElement.height, camera.fov); });
function render() {
  // dev hook: window.__cam = {x,y,z,lx,ly,lz} pins the camera (screenshots)
  const k = window.__cam;
  if (k) { camera.position.set(k.x, k.y, k.z); camera.lookAt(k.lx, k.ly, k.lz); }
  if (level?.reflect) {
    // the mirror image uses the cheap tree cut-outs (it's rippled anyway)
    level.vegetation?.setReflectPass(true);
    level.cliffKit?.setReflectPass(true);
    reflection.render(scene, camera, 0, [level.water.mesh, fx.points]);
    level.vegetation?.setReflectPass(false);
    level.cliffKit?.setReflectPass(false);
  }
  if (useBloom) composer.render(); else renderer.render(scene, camera);
}

const hemi = new THREE.HemisphereLight('#cfeeff', '#d8c69a', 0.9);
scene.add(hemi);
// warm bounce fill (canyon): no shadows, opposite the sun
const bounce = new THREE.DirectionalLight('#ff9a5c', 0);
bounce.visible = false;
scene.add(bounce);
const sun = new THREE.DirectionalLight('#fff1dc', 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 500;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
// player headlight for night races
const headlight = new THREE.SpotLight('#dfe9ff', 60, 110, 0.42, 0.6, 1.3);
headlight.position.set(0, 1.2, -2.6);
headlight.target.position.set(0, -1.5, -30);

const fx = new Particles(16000);
const waterSim = new WaterSim(renderer);
// droplets falling back into the water leave little rings in the wave sim
fx.onLand = (x, z, s) => { if (typeof waterSim.addRipple === 'function') waterSim.addRipple(x, z, Math.min(2.5, s * 10), 0.35 + s); };
fx.waterHeight = (x, z) => (world ? world.waves.heightAt(x, z) + world.waves.wakeAt(x, z) : 0);
let trailMap = null; // world-wide long boat trails (foam lace + glassy slick)
scene.add(fx.points);
const explosions = new ExplosionFx(scene, fx, { waterSim });
explosions.prewarm(renderer, camera);
const input = new Input();
const audio = new GameAudio();
const pmrem = new THREE.PMREMGenerator(renderer);
const envCache = new Map();

// ---------------------------------------------------------------------------
// levels
// ---------------------------------------------------------------------------
let level = null;
let world = null;
let hud = null;
let items = null;
let sunDir = new THREE.Vector3();
let shadowTexel = 0.07, snapSun = false;
const _sunFocus = new THREE.Vector3(), _sunX = new THREE.Vector3(), _sunY = new THREE.Vector3(), _sunZ = new THREE.Vector3();
const events = (type, r, data) => onEvent(type, r, data);

// lighting defaults (the sunny lagoon); maps override any of these
const DAY = {
  exposure: 0.62, fogDensity: 0.0011, envIntensity: 0.7,
  hemiSky: '#cfeeff', hemiGround: '#d8c69a', hemiIntensity: 0.9,
  sunColor: '#fff1dc', sunIntensity: 3.2,
  skyTop: '#3f86d0', skyHorizon: '#cbe7f6',
  waterSunColor: '#fff0d0', waterSun: 4.5,
  sky: { turbidity: 3.5, rayleigh: 1.1, mie: 0.004, mieG: 0.82 },
};

function makeDaySky(dir, s) {
  const sky = new Sky();
  sky.scale.setScalar(10000);
  const u = sky.material.uniforms;
  u.turbidity.value = s.turbidity;
  u.rayleigh.value = s.rayleigh;
  u.mieCoefficient.value = s.mie;
  u.mieDirectionalG.value = s.mieG;
  u.sunPosition.value.copy(dir);
  return sky;
}

// Photographed skies (Poly Haven HDRIs). The map's sun is moved to wherever
// the sun is in the photo so shadows, glare and sky all agree.
const hdris = new Map();
async function preloadHdris() {
  const ids = [...new Set(Object.values(MAPS).map((m) => m.lighting?.hdri).filter(Boolean))];
  const loader = new RGBELoader().setDataType(THREE.FloatType);
  await Promise.all(ids.map(async (id) => {
    const tex = await loader.loadAsync(`./ph/hdri/${id}.hdr`).catch(() => null);
    if (!tex) return;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const { width: W, height: H, data } = tex.image;
    let best = -1, bi = 0;
    for (let i = 0; i < W * H; i++) {
      const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
      if (l > best) { best = l; bi = i; }
    }
    // equirect uv as three samples it (flipY: first data row is the top)
    const u = ((bi % W) + 0.5) / W, v = 1 - (Math.floor(bi / W) + 0.5) / H;
    const a = (u - 0.5) * Math.PI * 2, e = (v - 0.5) * Math.PI;
    const sunDir = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e));
    // average sky colour in a band: v in [v0, v1]
    const band = (v0, v1) => {
      const c = [0, 0, 0]; let n = 0;
      for (let y = Math.floor((1 - v1) * H); y < Math.floor((1 - v0) * H); y++) for (let x = 0; x < W; x += 4) {
        const i = (y * W + x) * 4;
        const l = data[i] + data[i + 1] + data[i + 2];
        if (l > 30) continue; // skip the sun
        c[0] += data[i]; c[1] += data[i + 1]; c[2] += data[i + 2]; n++;
      }
      return new THREE.Color().setRGB(c[0] / n, c[1] / n, c[2] / n);
    };
    hdris.set(id, { tex, sunDir, horizon: band(0.5, 0.53), zenith: band(0.85, 1.0) });
  }));
}

function disposeGroup(g) {
  g.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k of ['map', 'uLightMap']) if (m[k]?.dispose) m[k].dispose();
      m.dispose();
    }
  });
}

function buildLevel(id) {
  if (level) {
    scene.remove(level.group);
    disposeGroup(level.group);
    level.heightTex.dispose();
  }
  trailMap?.dispose();
  trailMap = null;
  for (const r of racers) { scene.remove(r.mesh, r.wake.mesh); }
  racers = [];
  fx.clear?.();
  explosions.clear();

  world = new World(MAPS[id]);
  const map = world.map;
  const night = !!map.night;
  const L = { ...DAY, ...(map.lighting || {}) };
  sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - map.sun.elevation), THREE.MathUtils.degToRad(map.sun.azimuth));
  const hdri = !night && L.hdri ? hdris.get(L.hdri) : null;
  if (hdri) {
    sunDir.copy(hdri.sunDir);
    // a sun right on the horizon would leave a deep gorge entirely in shade:
    // lift the light a little (the sun disc in the photo stays where it is)
    const minEl = THREE.MathUtils.degToRad(L.sunMinElevation ?? 0);
    if (Math.asin(sunDir.y) < minEl) {
      const hz = Math.hypot(sunDir.x, sunDir.z);
      sunDir.set(sunDir.x / hz * Math.cos(minEl), Math.sin(minEl), sunDir.z / hz * Math.cos(minEl));
    }
  }
  const group = new THREE.Group();

  // sky, environment, lights, fog
  if (hdri) {
    scene.background = hdri.tex;
    scene.backgroundIntensity = L.hdriIntensity ?? 1;
  } else {
    scene.background = null;
    group.add(night ? createNightSky(L, sunDir) : makeDaySky(sunDir, L.sky));
  }
  if (!envCache.has(id) && hdri) envCache.set(id, pmrem.fromEquirectangular(hdri.tex).texture);
  if (!envCache.has(id)) {
    const envScene = new THREE.Scene();
    envScene.add(night ? createNightSky(L, sunDir) : makeDaySky(sunDir, L.sky));
    if (night) {
      // neon glow all around the horizon so paint and glass pick up colour
      const cols = ['#ff2bd6', '#22e8ff', '#ffe03a', '#a46bff'];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(900, 160), new THREE.MeshBasicMaterial({ color: new THREE.Color(cols[i % 4]).multiplyScalar(0.6), side: THREE.DoubleSide }));
        m.position.set(Math.cos(a) * 1500, 60, Math.sin(a) * 1500);
        m.lookAt(0, 60, 0);
        envScene.add(m);
      }
    }
    envCache.set(id, pmrem.fromScene(envScene, 0, 1, 20000).texture);
  }
  scene.environment = envCache.get(id);
  scene.environmentIntensity = L.envIntensity;
  scene.fog = new THREE.FogExp2(map.colors.fog, L.fogDensity);
  // haze takes the photo's horizon colour so distant islands melt into the sky
  const skyK = L.hdriIntensity ?? 1;
  if (hdri && !L.keepFogColor) scene.fog.color.copy(hdri.horizon).multiplyScalar(skyK * (L.hazeTint ?? 1));
  renderer.toneMappingExposure = L.exposure;
  hemi.color.set(L.hemiSky);
  hemi.groundColor.set(L.hemiGround);
  hemi.intensity = L.hemiIntensity;
  sun.color.set(L.sunColor);
  sun.intensity = L.sunIntensity;
  // shadow box around the camera focus: deep gorges need a bigger one so the
  // cliff shade doesn't end in a visible line
  const canyonLit = map.style === 'canyon' && !night;
  const CL = CANYON_LIGHT;
  const se = canyonLit ? CL.shadowExtent : (L.shadowExtent ?? 70);
  sc.left = -se; sc.right = se; sc.top = se; sc.bottom = -se; sc.updateProjectionMatrix();
  let ms = canyonLit ? Math.min(CL.shadowMap, renderer.capabilities.maxTextureSize) : (se > 100 ? 4096 : 2048);
  shadowTexel = (se * 2) / ms;
  snapSun = canyonLit && CL.shadowSnap;
  sun.shadow.bias = canyonLit ? CL.shadowBias : -0.0004;
  sun.shadow.normalBias = canyonLit ? CL.shadowNormalBias * Math.max(1, shadowTexel / 0.07) : 0.04;
  if (canyonLit) {
    hemi.color.set(CL.hemiSky); hemi.groundColor.set(CL.hemiGround); hemi.intensity = CL.hemiIntensity;
    bounce.visible = CL.bounce;
    bounce.color.set(CL.bounceColor);
    bounce.intensity = CL.bounceIntensity;
    bounce.position.set(-sunDir.x, 0, -sunDir.z).normalize().setY(CL.bounceElevation).normalize();
  } else bounce.visible = false;
  gtao.enabled = canyonLit && CL.ao;
  if (gtao.enabled) {
    gtao.updateGtaoMaterial({ radius: CL.aoRadius, thickness: CL.aoThickness, distanceExponent: CL.aoDistanceExponent, distanceFallOff: CL.aoFallOff, samples: CL.aoSamples, scale: 1 });
    gtao.updatePdMaterial(CL.aoDenoise);
    gtao.blendIntensity = CL.aoIntensity;
  }
  if (sun.shadow.mapSize.x !== ms) { sun.shadow.mapSize.set(ms, ms); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  // every map goes through the post chain; day maps get a gentle glow
  useBloom = true;
  const B = L.bloom || { strength: 0.22, radius: 0.55, threshold: 1.1 };
  bloom.strength = B.strength; bloom.radius = B.radius; bloom.threshold = B.threshold;
  const G = L.grade || {};
  gradePass.uniforms.uWarm.value = G.warm ?? 0;
  gradePass.uniforms.uContrast.value = G.contrast ?? 1.04;
  gradePass.uniforms.uSat.value = G.sat ?? 1.05;
  gradePass.uniforms.uVignette.value = G.vignette ?? 0.25;
  headlight.visible = night;
  if (night) FX_TINT.value.setRGB(0.16, 0.18, 0.26); else FX_TINT.value.setRGB(1, 1, 1);
  FX_SUN.value.copy(sunDir);
  TERRAIN_SUN.value.copy(sunDir);

  // world visuals
  const heightTex = makeHeightTexture(world.terrain);
  group.add(createTerrainMesh(world.terrain));
  const canyon = map.style === 'canyon' ? createCanyon(world) : null;
  const dust = map.style === 'canyon' ? createDesertDust(world) : null;
  if (dust) { group.add(dust.group); dust.setViewport?.(renderer.domElement.height, camera.fov); }
  shimmer.enabled = map.style === 'canyon';
  if (canyon) group.add(canyon.group);
  const cliffs = createCliffs(world);
  if (cliffs) group.add(cliffs.group);
  const cliffKit = map.style === 'canyon' ? createCliffKit(world) : null; // photogrammetry wall scans over the procedural curtain
  if (cliffKit) group.add(cliffKit.group);
  window.__cliffKit = cliffKit ? { group: cliffKit.group, pieces: cliffKit.pieces, plan: cliffKit.plan, stats: cliffKit.stats } : undefined;
  // planar reflections need one flat water plane (not stepped rivers / night)
  const flatWater = !world.terrain.level && !night;
  trailMap = new TrailMap(renderer, world);
  trailMap.setHeight(heightTex, new THREE.Vector4(world.terrain.ext, world.terrain.cell, world.terrain.res, world.terrain.level ? -100 : 0));
  const water = createWater(
    world, heightTex, sunDir, hdri ? hdri.zenith.clone().multiplyScalar(skyK) : new THREE.Color(L.skyTop), hdri ? hdri.horizon.clone().multiplyScalar(skyK) : new THREE.Color(L.skyHorizon),
    {
      sunColor: L.waterSunColor, sunStrength: L.waterSun, fogDensity: L.fogDensity,
      sim: waterSim.uniforms, env: envCache.get(id), envStrength: L.waterEnv ?? 0.4,
      reflection: flatWater ? reflection : null, reflStrength: L.waterRefl ?? 0.5,
      trail: trailMap.uniforms,
    }
  );
  group.add(water.mesh);
  waterSim.setWorld(world, heightTex, water.uniforms.uMap.value);
  world.waves.wake = waterSim; // boats feel each other's wakes
  const props = createProps(world);
  group.add(props.group);
  // the canyon is bare desert: plants only on the lagoon
  const resort = !night && !map.style ? createResort(world) : null; // before the plants: it clears ground for itself
  if (resort) group.add(resort.group);
  const vegetation = !night && !map.style ? createVegetation(world) : null;
  if (vegetation) group.add(vegetation.group);
  // reefs, rocks, moored boats, beach detail and the hazy horizon (lagoon only)
  const decor = !night && !map.style ? createLagoonDecor(world, { fogColor: scene.fog.color, sunDir }) : null;
  if (decor) group.add(decor.group);
  const gates = createGates(world);
  group.add(gates.group);
  scene.add(group);

  hud = new HUD(world);
  items = new ItemSystem(world, group, fx, events);
  level = { id, map, night, resort, group, water, props, canyon, cliffKit, dust, heightTex, vegetation, decor, gates, reflect: flatWater };
  showBest();
}

async function loadLevel(id, text) {
  if (level && level.id === id) return;
  $('loadtext').textContent = text || `Building ${MAPS[id].name}…`;
  $('loading').classList.remove('hidden');
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  buildLevel(id);
  $('loading').classList.add('hidden');
}

// ---------------------------------------------------------------------------
// race setup
// ---------------------------------------------------------------------------
let racers = [];
let race = null;
let player = null;
let state = 'loading';
let settings = { difficulty: 'normal', laps: 3, mode: 'single', map: 'lagoon', boat: localStorage.getItem('tb_boat') || 'inferno' };
if (!BOAT_CLASSES[settings.boat]) settings.boat = 'inferno';
let cup = null; // { round, points: {name: pts}, results: [] }
let countdown = 0;
let throttlePressAt = -1;
let finishTimer = 0;
let raceClock = 0;
let camMode = 0;
// Speed Run: solo, one lap, arch gates; a missed gate costs RUN_PENALTY seconds
const RUN_PENALTY = 2;
let run = { passed: 0, missed: 0, penalty: 0 };
const isRun = () => settings.mode === 'speedrun';

function buildRacers() {
  for (const r of racers) { scene.remove(r.mesh); scene.remove(r.wake.mesh); }
  racers = [];
  const diff = DIFFICULTY[settings.difficulty];
  const solo = isRun();
  const playerSlot = 5; // start mid-pack: you have to fight for it
  let aiI = 0;
  for (let slot = 0; slot < 8; slot++) {
    const isPlayer = slot === playerSlot;
    if (solo && !isPlayer) continue;
    const colorIdx = isPlayer ? 0 : 1 + aiI;
    const [color, accent] = BOAT_COLORS[colorIdx];
    // the field is a mix of classes; the player drives the one they picked
    const cls = BOAT_CLASSES[isPlayer ? settings.boat : CLASS_ORDER[(aiI + 1) % CLASS_ORDER.length]];
    const boat = new Boat({ spec: classSpec(cls) });
    boat.classId = cls.id;
    const mesh = createBoatMesh(color, accent, isPlayer ? 1 : colorIdx + 1, cls.id);
    mesh.userData.night.visible = level.night;
    const wake = new Wake();
    scene.add(mesh, wake.mesh);
    let ai = null;
    const name = isPlayer ? 'YOU' : AI_NAMES[aiI];
    if (!isPlayer) {
      const t = (7 - aiI) / 7;
      const skill = diff.skill[0] + (diff.skill[1] - diff.skill[0]) * (1 - Math.abs(t - (aiI % 2 ? 0.2 : 0.8)));
      ai = new AIDriver(boat, world, { skill, lane: (aiI % 3) - 1, useShortcut: Math.random() < diff.shortcut });
      ai.rocketChance = diff.rocket;
      ai.latAccel = cls.aiLatAccel;
      aiI++;
    }
    const r = new Racer({ boat, mesh, name, color, isPlayer, ai, wake });
    racers.push(r);
    if (isPlayer) {
      player = r;
      mesh.add(headlight, headlight.target);
    }
  }
  race = new Race(world, racers, events, solo ? 1 : settings.laps);
  // in a cup, the grid is set by the standings so far: leader starts at the back
  let order = racers.slice();
  if (cup && cup.round > 0) {
    order.sort((a, b) => (cup.points[a.name] || 0) - (cup.points[b.name] || 0));
  }
  const slots = race.gridSlots();
  order.forEach((r, i) => {
    const s = slots[i];
    const h = world.waves.heightAt(s.x, s.z, world.time);
    r.boat.place(s.x, h + 0.3, s.z, s.heading);
    r.boat.locked = true;
    r.idx = -1;
    race.updateProgress(r);
  });
  items.reset();
  // speed run: no item boxes, gates up; otherwise the reverse
  for (const b of items.boxes) { b.mesh.visible = !solo; b.active = !solo; }
  run = { passed: 0, missed: 0, penalty: 0 };
  if (level?.gates) { level.gates.reset(); level.gates.group.visible = solo; }
  hud?.el.classList.toggle('speedrun', solo);
}

// ---------------------------------------------------------------------------
// events -> HUD / audio / fx
// ---------------------------------------------------------------------------
let shake = 0;
function distAtten(x, z) {
  const d = Math.hypot(x - camera.position.x, z - camera.position.z);
  return clamp(1 - d / 220, 0, 1);
}
function onEvent(type, r, data) {
  const me = r === player;
  switch (type) {
    case 'pickup': if (me) audio.sfx('pickup'); break;
    case 'useItem':
      if (data.item === 'torpedo') audio.sfx('fire', distAtten(r.boat.pos.x, r.boat.pos.z));
      if (me && data.item === 'nitro') { audio.sfx('boost'); hud.toast('NITRO!', '#ffb347'); }
      if (me && data.item === 'shield') { audio.sfx('shield'); hud.toast('SHIELD UP', '#66ccff'); }
      break;
    case 'lockon': if (me) { hud.toast(`âš  ${data.by.name.toUpperCase()} LOCKED ON`, '#ff5a3c'); audio.sfx('warn'); } break;
    case 'driftBoost':
      if (me) { audio.sfx('boost', 0.6 + data.level * 0.2); hud.toast(['', 'DRIFT BOOST', 'SUPER BOOST', 'MEGA BOOST'][data.level], ['', '#4fc3ff', '#ff9a1f', '#d05bff'][data.level]); }
      break;
    case 'boostPad': if (me) { audio.sfx('boost', 0.8); hud.toast('BOOST PAD', '#7ff6ff'); } break;
    case 'perfectLanding': if (me) { hud.toast('PERFECT LANDING!', '#7dff9a'); audio.sfx('boost', 0.7); } break;
    case 'crashLanding': if (me) { hud.toast('WIPEOUT', '#ff5a3c'); shake = 0.6; } break;
    case 'splash':
      emitSplash(fx, r.boat.pos.x, r.boat.pos.y, r.boat.pos.z, data.strength, r.boat);
      waterSim.slamAt(r.boat, data.strength * 6);
      audio.sfx('splash', distAtten(r.boat.pos.x, r.boat.pos.z) * data.strength);
      if (me) shake = Math.max(shake, 0.25 * data.strength);
      break;
    case 'explode':
      if (cine?.recording) {
        // keep close blasts readable: smaller flash when near the lens, and the flash
        // lasts the same on screen in slow motion
        const dc = Math.hypot(data.x - camera.position.x, data.z - camera.position.z);
        explosions.flashSize = clamp(0.3 + dc / 160, 0.3, 1);
        explosions.flashTime = clamp(cineTimeScale(cine.frame / cine.fps) * 1.3, 0.35, 1);
      } else { explosions.flashSize = 1; explosions.flashTime = 1; }
      explosions.spawn(data.x, data.y, data.z, data.scale || 1);
      if (cine?.recording) {
        // for the offline sound track: distance from the lens and stereo position
        const d = Math.hypot(data.x - camera.position.x, (data.y || 0) - camera.position.y, data.z - camera.position.z);
        _cv.set(data.x, data.y || 0, data.z);
        cine.tel.events.push({ t: cine.frame / cine.fps, type: 'explode', d: +d.toFixed(1), pan: +screenPan(_cv).toFixed(3), scale: data.scale || 1 });
      }
      if (cine?.recording) {
        // a blast close to the lens kicks the camera
        const d = Math.hypot(data.x - camera.position.x, (data.y || 0) - camera.position.y, data.z - camera.position.z);
        const k = clamp(1 - d / 90, 0, 1);
        if (k > 0) cineKick(5 * k * (data.scale || 1), 1.2 * k * k + 0.15 * k);
      }
      audio.sfx('explode', distAtten(data.x, data.z));
      {
        const dd = Math.hypot(data.x - camera.position.x, data.z - camera.position.z);
        shake = Math.max(shake, 2.2 * clamp(1 - dd / 140, 0, 1));
      }
      break;
    case 'hit':
      if (cine?.recording) {
        const bp = r.boat.pos;
        const dl = bp.distanceTo(camera.position);
        cine.tel.events.push({ t: cine.frame / cine.fps, type: 'launch', d: +dl.toFixed(1), pan: +screenPan(bp).toFixed(3) });
        if (cine.autoSlow?.hit && dl < 90) cineAutoSlow(cine.autoSlow.hit);
      }
      if (me) { hud.toast(data.by && data.by !== r ? `HIT BY ${data.by.name.toUpperCase()}` : 'BOOM', '#ff5a3c'); shake = Math.max(shake, 1.6); }
      else if (data.by === player) hud.toast(`HIT ${r.name.toUpperCase()}!`, '#ffd54f');
      break;
    case 'blocked':
      if (me) hud.toast('BLOCKED!', '#66ccff');
      audio.sfx('shield');
      break;
    case 'lap':
      if (me) {
        const last = data.lap === race.laps - 1;
        hud.message(last ? 'FINAL LAP' : `LAP ${data.lap + 1}`, 1.4, 'small');
        hud.toast(fmtTime(data.time), '#ffffff');
        audio.sfx('lap');
      }
      break;
    case 'finish':
      if (me) {
        audio.sfx('finish');
        hud.message(isRun() ? fmtTime(r.finishTime + run.penalty) : `${ordinal(data.place)}!`, 3, 'go');
        state = 'finished';
        finishTimer = 0;
        player.ai = new AIDriver(player.boat, world, { skill: 0.8 });
      }
      break;
    case 'respawn': if (me) hud.toast('RESPAWN', '#cccccc'); break;
  }
}

// ---------------------------------------------------------------------------
// menus
// ---------------------------------------------------------------------------
function seg(id, key, parse, after) {
  for (const b of $(id).querySelectorAll('button')) {
    b.addEventListener('click', () => {
      $(id).querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      settings[key] = parse(b.dataset.v);
      after?.();
    });
  }
}
seg('diff', 'difficulty', (v) => v);
seg('laps', 'laps', (v) => parseInt(v, 10));
seg('mode', 'mode', (v) => v, () => {
  const isCup = settings.mode === 'cup';
  const solo = isRun();
  $('maps').classList.toggle('cup', isCup);
  $('cupinfo').classList.toggle('hidden', !isCup);
  $('runinfo').classList.toggle('hidden', !solo);
  // a speed run is always one lap with no AI
  $('diff').closest('.row').classList.toggle('menu-hide', solo);
  $('laps').closest('.row').classList.toggle('menu-hide', solo);
  for (const c of $('maps').querySelectorAll('.mapcard')) c.classList.toggle('on', isCup || c.dataset.v === settings.map);
  $('start').textContent = isCup ? 'START CUP' : solo ? 'START RUN' : 'RACE';
  showBest();
  if (state === 'menu') buildRacers();
});
for (const card of $('maps').querySelectorAll('.mapcard')) {
  card.addEventListener('click', async () => {
    if (settings.mode === 'cup' || state !== 'menu') return;
    settings.map = card.dataset.v;
    for (const c of $('maps').querySelectorAll('.mapcard')) c.classList.toggle('on', c === card);
    await loadLevel(settings.map);
    buildRacers();
  });
}

// boat picker: one card per class with stat pips
{
  const pips = (n) => '<i class="on"></i>'.repeat(n) + '<i></i>'.repeat(5 - n);
  $('boats').innerHTML = CLASS_ORDER.map((id, n) => {
    const c = BOAT_CLASSES[id];
    return `<button class="boatcard${id === settings.boat ? ' on' : ''}" data-v="${id}">
      <span class="bidx">${String(n + 1).padStart(2, '0')}</span><div class="boatname">${c.name}</div><div class="boatkind">${c.kind}</div>
      <div class="stat"><span>SPEED</span><b>${pips(c.stats.speed)}</b></div>
      <div class="stat"><span>ACCEL</span><b>${pips(c.stats.accel)}</b></div>
      <div class="stat"><span>HANDLING</span><b>${pips(c.stats.handling)}</b></div></button>`;
  }).join('');
  for (const card of $('boats').querySelectorAll('.boatcard')) {
    card.addEventListener('click', () => {
      if (state !== 'menu') return;
      settings.boat = card.dataset.v;
      localStorage.setItem('tb_boat', settings.boat);
      for (const c of $('boats').querySelectorAll('.boatcard')) c.classList.toggle('on', c === card);
      buildRacers();
    });
  }
}

const bestKey = (id) => `tidebreaker.best.${id}`;
const runKey = (id) => `tidebreaker.speedrun.${id}`;
function showBest() {
  for (const el of document.querySelectorAll('[data-best]')) {
    const solo = isRun();
    const b = parseFloat(localStorage.getItem((solo ? runKey : bestKey)(el.dataset.best)));
    el.textContent = isFinite(b) ? `${solo ? 'Best run' : 'Best lap'} ${fmtTime(b)}` : '';
  }
  $('best').textContent = '';
}

async function toMenu() {
  cup = null;
  state = 'menu';
  $('results').classList.add('hidden');
  $('pause').classList.add('hidden');
  hud?.show(false);
  if (settings.mode !== 'cup') await loadLevel(settings.map);
  $('menu').classList.remove('hidden');
  showBest();
  buildRacers();
}

function startRace() {
  audio.init();
  $('menu').classList.add('hidden');
  $('results').classList.add('hidden');
  buildRacers();
  hud.show(true);
  state = 'countdown';
  countdown = 0;
  throttlePressAt = -1;
  raceClock = 0;
  camSnap = true;
  trailMap?.clear(); // fresh water for every race
  waterSim.clear();
}

async function startCupRound() {
  const id = MAP_ORDER[cup.round];
  $('menu').classList.add('hidden');
  $('results').classList.add('hidden');
  await loadLevel(id, `Championship Â· Race ${cup.round + 1}/${MAP_ORDER.length} Â· ${MAPS[id].name}`);
  startRace();
  hud.message(`RACE ${cup.round + 1}/${MAP_ORDER.length}`, 1.6, 'small');
}

$('start').addEventListener('click', () => {
  if (settings.mode === 'cup') {
    cup = { round: 0, points: {}, done: false };
    startCupRound();
  } else startRace();
});
$('again').addEventListener('click', () => {
  if (cup && !cup.done) { cup.round++; startCupRound(); }
  else if (cup && cup.done) { cup = { round: 0, points: {}, done: false }; startCupRound(); }
  else startRace();
});
$('tomenu').addEventListener('click', toMenu);
$('resume').addEventListener('click', () => togglePause(false));
$('quit').addEventListener('click', toMenu);

let prePause = 'racing';
function togglePause(on) {
  if (on && (state === 'racing' || state === 'countdown')) {
    prePause = state; state = 'paused';
    $('pause').classList.remove('hidden');
  } else if (!on && state === 'paused') {
    state = prePause;
    $('pause').classList.add('hidden');
  }
}

function showRunResults() {
  const N = level.gates.count;
  const raw = player.finished ? player.finishTime : race.time;
  const total = raw + run.penalty;
  const prev = parseFloat(localStorage.getItem(runKey(level.id)));
  const newBest = player.finished && (!isFinite(prev) || total < prev);
  if (newBest) localStorage.setItem(runKey(level.id), String(total));
  const row = (a, b, cls = '') => `<tr class="${cls}"><td></td><td>${a}</td><td></td><td>${b}</td></tr>`;
  $('restable').innerHTML = [
    row('Gates', `${run.passed} / ${N}`),
    row('Course time', fmtTime(raw)),
    row(`Missed gates · ${run.missed} × ${RUN_PENALTY}s`, run.penalty ? `+${run.penalty.toFixed(2)}` : '0.00'),
    row('<b>Final time</b>', `<b>${fmtTime(total)}</b>`, 'me'),
    row('Best run', fmtTime(newBest ? total : prev)),
  ].join('');
  $('restitle').textContent = newBest ? 'NEW RECORD!' : run.missed === 0 ? 'CLEAN RUN!' : 'SPEED RUN';
  $('ressub').textContent = `${level.map.name} · ${run.missed === 0 ? 'every gate threaded' : `${run.missed} gate${run.missed > 1 ? 's' : ''} missed`}`;
  $('again').textContent = 'RUN AGAIN';
  $('results').classList.remove('hidden');
}

function showResults() {
  state = 'results';
  if (isRun()) { showRunResults(); return; }
  const ranked = race.rank();
  const avgLap = (r) => (r.lapTimes.length ? r.lapTimes.reduce((a, b) => a + b, 0) / r.lapTimes.length : 70);
  const timeOf = (r) => (r.finished ? fmtTime(r.finishTime) : '~' + fmtTime(race.time + (race.laps - r.progress) * avgLap(r)));
  const dot = (r) => `<span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${r.color};margin-right:8px"></span>`;

  // personal best for this map
  const best = Math.min(...player.lapTimes);
  const prev = parseFloat(localStorage.getItem(bestKey(level.id)));
  const newBest = isFinite(best) && (!isFinite(prev) || best < prev);
  if (newBest) localStorage.setItem(bestKey(level.id), String(best));

  let rows;
  if (cup) {
    ranked.forEach((r, i) => { cup.points[r.name] = (cup.points[r.name] || 0) + CUP_POINTS[i]; });
    const last = cup.round === MAP_ORDER.length - 1;
    cup.done = last;
    const standings = racers.slice().sort((a, b) => cup.points[b.name] - cup.points[a.name]);
    const racePos = new Map(ranked.map((r, i) => [r, i]));
    rows = standings.map((r, i) => `<tr class="${r === player ? 'me' : ''}"><td>${i + 1}</td><td>${dot(r)}${r.name}</td><td style="opacity:.7">${ordinal(racePos.get(r) + 1)} Â· ${timeOf(r)}</td><td style="opacity:.8">+${CUP_POINTS[racePos.get(r)]}</td><td class="pts">${cup.points[r.name]}</td></tr>`);
    const myRank = standings.indexOf(player) + 1;
    if (last) {
      $('restitle').textContent = myRank === 1 ? 'CHAMPION!' : `CUP: ${ordinal(myRank)} OVERALL`;
      $('ressub').textContent = `Championship final standings Â· ${standings[0].name === 'YOU' ? 'you take the cup' : `${standings[0].name} takes the cup`}`;
      $('again').textContent = 'NEW CUP';
    } else {
      $('restitle').textContent = `RACE ${cup.round + 1}: ${ordinal(player.position)}`;
      $('ressub').textContent = `Championship standings after ${level.map.name} Â· next: ${MAPS[MAP_ORDER[cup.round + 1]].name}`;
      $('again').textContent = 'NEXT RACE';
    }
  } else {
    rows = ranked.map((r) => {
      const bl = r.lapTimes.length ? fmtTime(Math.min(...r.lapTimes)) : '--';
      return `<tr class="${r === player ? 'me' : ''}"><td>${r.position}</td><td>${dot(r)}${r.name}</td><td style="opacity:.7">best ${bl}</td><td>${timeOf(r)}</td></tr>`;
    });
    $('restitle').textContent = player.position === 1 ? 'VICTORY!' : `FINISHED ${ordinal(player.position)}`;
    $('ressub').textContent = level.map.name;
    $('again').textContent = 'RACE AGAIN';
  }
  if (newBest) $('ressub').textContent += ` Â· NEW BEST LAP ${fmtTime(best)}`;
  $('restable').innerHTML = rows.join('');
  $('results').classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// camera
// ---------------------------------------------------------------------------
let camSnap = true;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const camOff = new THREE.Vector3(), _tmpOff = new THREE.Vector3();
let camHeading = 0, camRoll = 0;
const _v = new THREE.Vector3();
// solid things the chase camera must not sit inside: [x, z, radius, topY] per blocker
const _blk = [];
function camBlockers(x, z, range) {
  _blk.length = 0;
  const r2 = range * range;
  const rocks = world.rocks || [];
  for (const c of rocks) {
    const dx = c.x - x, dz = c.z - z;
    if (dx * dx + dz * dz > r2) continue;
    // pillars/piles/posts stand tall; reef rocks only block up to their crown
    const top = c.kind === 'pillar' ? 1e3 : (c.y ?? 0) + c.r * 0.6;
    _blk.push(c.x, c.z, c.r, top);
  }
  const G = level?.gates;
  if (G?.group.visible) {
    for (const g of G.gates) {
      for (const s of [-1, 1]) {
        const px = g.x + g.nx * s * (g.half + 0.5), pz = g.z + g.nz * s * (g.half + 0.5);
        const dx = px - x, dz = pz - z;
        if (dx * dx + dz * dz < r2) _blk.push(px, pz, 0.6, 1e3);
      }
    }
  }
  return _blk;
}
function updateCamera(dt, t) {
  const dc = window.__debugCam;
  if (dc) {
    camera.position.set(dc.x, dc.h, dc.z + 0.01);
    if (dc.lx !== undefined) camera.lookAt(dc.lx, dc.ly ?? 0, dc.lz);
    else camera.lookAt(dc.x, 0, dc.z);
    camera.fov = 60; camera.updateProjectionMatrix();
    return;
  }
  if (state === 'menu' || state === 'loading' || !player) {
    if (level.map.style) {
      // slow fly-through down the canals / canyon
      const f = (t * 0.0045) % 1;
      const p = world.track.at(f, {}), q = world.track.at((f + 0.025) % 1, {});
      const lp = world.terrain.levelAt(p.x, p.z), lq = world.terrain.levelAt(q.x, q.z);
      camera.position.set(p.x, lp + 7 + Math.sin(t * 0.3) * 1.5, p.z);
      camera.lookAt(q.x, lq + 3, q.z);
    } else {
      const p = world.track.at(0.99, {});
      const a = t * 0.06;
      camera.position.set(p.x + Math.cos(a) * 70, 22 + Math.sin(t * 0.2) * 4, p.z + Math.sin(a) * 70);
      camera.lookAt(p.x, 2, p.z);
    }
    camera.up.set(0, 1, 0);
    camera.fov = 60; camera.updateProjectionMatrix();
    camSnap = true;
    return;
  }
  const b = player.boat;
  const heading = Math.atan2(b.fwd.z, b.fwd.x);
  if (camSnap) camHeading = heading;
  let d = heading - camHeading;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  camHeading += d * (1 - Math.exp(-dt * (b.stunTime > 0 ? 1.5 : 5)));
  const fx_ = Math.cos(camHeading), fz = Math.sin(camHeading);
  const speed = b.speed;
  const presets = [
    // low and close: the boat fills the frame and the water rushes past
    { back: 7.5 + speed * 0.05, up: 2.8, look: 8, lift: 1.0 },
    { back: 17 + speed * 0.1, up: 6.5, look: 10, lift: 1.0 },
    { back: -0.2, up: 1.55, look: 30, lift: 0.9 },
  ];
  const P = presets[camMode];
  _v.set(b.pos.x - fx_ * P.back, b.pos.y + P.up, b.pos.z - fz * P.back);
  if (camMode === 2) _v.copy(b.pos).addScaledVector(b.up, 1.55).addScaledVector(b.fwd, -0.1);
  else {
    // a wall between boat and camera (tall canyon walls in a corner):
    // slide the camera in along the boom instead of popping up over the rim
    const ox = b.pos.x, oy = b.pos.y + 1.5, oz = b.pos.z;
    // posts, piles and gate pillars near the boom also push the camera in
    const near = camBlockers(ox, oz, P.back + 4);
    for (let s = 1; s <= 12; s++) {
      const f = s / 12;
      const x = ox + (_v.x - ox) * f, y = oy + (_v.y - oy) * f, z = oz + (_v.z - oz) * f;
      let hit = world.terrain.heightAt(x, z) > y - 1.2;
      for (let i = 0; i < near.length && !hit; i += 4) {
        const dx = x - near[i], dz = z - near[i + 1], rr = near[i + 2] + 0.8;
        hit = dx * dx + dz * dz < rr * rr && near[i + 3] > y - 0.6;
      }
      if (hit) {
        const g = Math.max(0.25, (s - 1.5) / 12);
        _v.set(ox + (_v.x - ox) * g, oy + (_v.y - oy) * g, oz + (_v.z - oz) * g);
        break;
      }
    }
  }
  const minY = Math.max(world.waves.heightAt(_v.x, _v.z, world.time), world.terrain.heightAt(_v.x, _v.z)) + 1.0;
  if (_v.y < minY) _v.y = minY;
  // smooth the camera's offset from the boat, not its world position, so
  // speed doesn't drag it further back (the boat stays big in frame)
  const k = camSnap || camMode === 2 ? 1 : 1 - Math.exp(-dt * 6);
  camOff.lerp(_tmpOff.subVectors(_v, b.pos), k);
  camPos.copy(b.pos).add(camOff);
  if (camPos.y < minY) camPos.y = minY;
  if (camSnap) { camPos.copy(_v); camOff.subVectors(_v, b.pos); }
  const look = _v.set(b.pos.x + fx_ * P.look, b.pos.y + P.lift, b.pos.z + fz * P.look);
  if (camMode === 2) look.copy(b.pos).addScaledVector(b.fwd, P.look).addScaledVector(b.up, 1.2);
  camLook.lerp(look, camSnap || camMode === 2 ? 1 : 1 - Math.exp(-dt * 10));
  camSnap = false;
  camera.position.copy(camPos);
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    shake = Math.max(0, shake - dt * 1.8);
  }
  if (camMode === 2) camera.up.copy(b.up); else camera.up.set(0, 1, 0);
  camera.lookAt(camLook);
  // the chase camera leans a little with the hull, so banking into a turn
  // reads as weight (the horizon tips against the lean)
  if (camMode !== 2) {
    const bank = Math.asin(clamp(b.right.y, -1, 1));
    camRoll += (bank * 0.3 - camRoll) * (1 - Math.exp(-dt * 5));
    camera.rotateZ(camRoll);
  } else camRoll = 0;
  const targetFov = 64 + clamp(speed / 40, 0, 1) * 10 + (b.boostTime > 0 ? 8 : 0);
  camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 4));
  camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------------------
// main loop
// ---------------------------------------------------------------------------
let last = performance.now();
let acc = 0;
let hudTimer = 0;
let lastCount = -1;
let ranked = [];

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!level) return;
  if (cine) { if (!cine.started) render(); return; } // the capture driver steps the game itself
  tick(dt, now);
}

function tick(dt, now) {
  const ctl = input.read(dt);
  if (ctl.pause) togglePause(state !== 'paused');
  if (ctl.mute) audio.setMuted(!audio.muted);
  if (ctl.camera) { camMode = (camMode + 1) % 3; camSnap = true; }
  if (state === 'paused') { render(); return; }

  const racing = state === 'countdown' || state === 'racing' || state === 'finished';

  // ---- countdown & rocket start
  if (state === 'countdown') {
    countdown += dt;
    const n = 3 - Math.floor(countdown);
    if (n !== lastCount && n > 0) { hud.message(String(n), 0.9); audio.sfx('count'); lastCount = n; }
    if (ctl.throttle > 0.5 && throttlePressAt < 0) throttlePressAt = countdown;
    if (ctl.throttle <= 0.5) throttlePressAt = -1;
    if (countdown >= 3) {
      state = 'racing';
      lastCount = -1;
      hud.message('GO!', 1, 'go');
      audio.sfx('go');
      for (const r of racers) r.boat.locked = false;
      if (throttlePressAt >= 2.45 && throttlePressAt <= 3.0) {
        player.boat.boost(1.5, 0.85); hud.toast('ROCKET START!', '#ffd54f'); audio.sfx('boost');
      } else if (throttlePressAt >= 0 && throttlePressAt < 1.7) {
        player.boat.stunTime = 1.0; hud.toast('FLOODED THE ENGINE', '#ff5a3c');
      }
      for (const r of racers) if (r.ai && Math.random() < r.ai.rocketChance) r.boat.boost(1.5, 0.85);
    }
  }
  if (state === 'racing' || state === 'finished') raceClock += dt;

  // ---- controls
  if (racing) {
    if (!player.ai) {
      const c = player.boat.controls;
      c.throttle = ctl.throttle; c.steer = ctl.steer; c.trim = ctl.trim; c.airPitch = ctl.airPitch;
      if (ctl.item && state === 'racing') items.use(player, ranked);
      if (ctl.respawn && state === 'racing') race.respawn(player);
    }
    const boats = racers.map((r) => r.boat);
    for (const r of racers) {
      if (r.ai) {
        r.ai.update(dt, boats);
        if (state === 'countdown') { r.boat.controls.throttle = 0; }
        const gap = r.progress - player.progress;
        r.boat.thrustMult = r.isPlayer ? 1 : clamp(1 - gap * 0.5, 0.94, 1.06);
      }
    }
  } else {
    for (const r of racers) { r.boat.controls.throttle = 0; r.boat.controls.steer = 0; }
  }

  // ---- physics
  acc += dt;
  let steps = 0;
  const boats = racers.map((r) => r.boat);
  while (acc >= DT && steps < 8) {
    world.time += DT;
    world.waves.time = world.time;
    for (const b of boats) b.step(DT, world);
    collideBoats(boats, DT, (a, b, v) => { if (a === player.boat || b === player.boat) { audio.sfx('bump', clamp(v / 10, 0.2, 1)); shake = Math.max(shake, 0.15); } });
    acc -= DT; steps++;
  }
  if (steps === 8) acc = 0;

  // ---- race logic
  if (racing) race.time = raceClock;
  for (const r of racers) {
    r.boat.update(dt);
    if (racing) {
      race.updateProgress(r);
      if (state !== 'countdown') race.updateMechanics(r, dt);
    }
  }
  const solo = isRun();
  if (racing) {
    ranked = race.rank();
    if (state !== 'countdown' && !solo) {
      items.update(dt, racers, ranked, world.time);
      for (const r of racers) if (r.ai && !r.isPlayer) items.aiUse(r, ranked);
    }
  }
  // ---- speed run gates: judged as the player's track position passes each one
  if (solo && level.gates) {
    if (state === 'racing' && player.lap === 0) {
      level.gates.judge(player.frac, player.boat.pos.x, player.boat.pos.z, (ok, n) => {
        if (ok) {
          run.passed++;
          audio.sfx('pickup');
          hud.toast(`GATE ${n}`, '#7dff9a');
        } else {
          run.missed++;
          run.penalty += RUN_PENALTY;
          audio.sfx('warn');
          hud.toast(`MISSED +${RUN_PENALTY}s`, '#ff5a3c');
        }
      });
    }
    level.gates.update(dt, world.time);
  }
  if (state === 'finished') {
    finishTimer += dt;
    if (finishTimer > (solo ? 3.5 : 5) || (!solo && racers.every((r) => r.finished))) showResults();
  }

  // ---- visuals
  for (const r of racers) {
    const b = r.boat, m = r.mesh;
    m.position.copy(b.pos);
    m.quaternion.copy(b.quat);
    m.userData.engine.rotation.y = -b.steerAngle * 0.8;
    m.userData.shield.visible = b.shieldTime > 0;
    const near = b.pos.distanceToSquared(camera.position) < 300 * 300;
    if (near) emitBoatFx(fx, b, dt, r.driftLevel, m.userData.hull);
    m.userData.exhaust?.update(dt, world.time, b.controls.throttle, b.boostTime > 0, b.pos.distanceToSquared(camera.position) < 450 * 450);
    // the wave sim (near) and the trail map (everywhere) draw the wakes now
    r.wake.mesh.visible = false;
  }
  fx.update(dt);
  explosions.updateDamage(racers, dt, camera);
  explosions.update(dt, camera);
  waterSim.update(dt, player ? player.boat.pos : camera.position, racers);
  trailMap?.update(dt, racers);
  level.water.update(world.time, camera);
  TERRAIN_TIME.value = world.time;
  level.vegetation?.update(camera.position);
  level.resort?.update(dt, camera.position);
  level.props.update(world.time, camera.position);
  level.decor?.update(dt, camera.position);
  level.canyon?.update(world.time, fx, dt, camera.position);
  level.cliffKit?.update(camera.position);
  level.dust?.update(dt, camera.position, world.time);
  shimmer.uniforms.uTime.value = world.time;
  if (cine?.started) cineCamera(dt); else updateCamera(dt, now / 1000);
  const focus = player ? player.boat.pos : camera.position;
  _sunFocus.copy(focus);
  if (snapSun) {
    // snap the shadow box to whole shadow-map texels in light space: no crawling edges
    _sunZ.copy(sunDir); _sunX.set(0, 1, 0).cross(_sunZ).normalize(); _sunY.crossVectors(_sunZ, _sunX);
    const a = Math.round(_sunFocus.dot(_sunX) / shadowTexel) * shadowTexel;
    const b = Math.round(_sunFocus.dot(_sunY) / shadowTexel) * shadowTexel;
    const c = _sunFocus.dot(_sunZ);
    _sunFocus.set(0, 0, 0).addScaledVector(_sunX, a).addScaledVector(_sunY, b).addScaledVector(_sunZ, c);
  }
  sun.position.copy(_sunFocus).addScaledVector(sunDir, 250);
  sun.target.position.copy(_sunFocus);

  if (cine?.started) cineRecord(dt);
  if (player && racing && !cine) {
    audio.update(player.boat, state !== 'countdown');
    hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 1 / 15;
      if (solo) {
        // the clock includes penalties; the finished time freezes on the line
        const t = player.finished ? player.finishTime : raceClock;
        hud.update(1 / 15, player, ranked, race, t + run.penalty);
        $('gatenum').textContent = run.passed;
        $('gatetotal').textContent = level.gates.count;
        $('penalty').textContent = run.penalty ? `+${run.penalty}s penalty` : '';
        $('laptimes').innerHTML = '';
      } else hud.update(1 / 15, player, ranked, race, raceClock);
      hud.drawMinimap(racers, player, items, solo ? level.gates : null);
    }
  }
  render();
}

// ---------------------------------------------------------------------------
// cinema capture: frame-locked stepping for offline trailer renders.
// ?seed=N seeds Math.random from page load so a low-res preview and the 4K
// render play out identically; the director (render/cinema.js) flies the camera.
// ---------------------------------------------------------------------------
let cine = null;
function mulberry32(a) {
  return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function setRenderSize(w, h) {
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  composer.setPixelRatio?.(1);
  composer.setSize(w, h);
  bloom.resolution.set(w / 2, h / 2);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  reflection.resize();
  level?.dust?.setViewport?.(h, camera.fov);
}
function heroRacer() { return (cine?.heroIndex != null && racers[cine.heroIndex]) || player; }
function cineCamera(dt) {
  const boats = racers.map((r) => r.boat);
  if (cine.reinit) { cine.director.reinit?.(); cine.reinit = false; }
  cine.director.update(dt, { camera, world: { terrain: world.terrain, waves: world.waves, track: world.track, time: world.time }, boats, heroIndex: racers.indexOf(heroRacer()), videoDt: cine.vdt ?? dt });
  // never let the lens pass through another boat (pack racing, ramps)
  const hb = heroRacer().boat, p = camera.position;
  for (const b of boats) {
    if (b === hb) continue;
    const dx = p.x - b.pos.x, dy = p.y - b.pos.y, dz = p.z - b.pos.z;
    const d = Math.hypot(dx, dy, dz), R = 4.2;
    if (d < R && d > 1e-3) { const k = R / d; p.set(b.pos.x + dx * k, b.pos.y + Math.max(dy * k, 0.8), b.pos.z + dz * k); }
  }
  // ...or an item box
  for (const bx of items.boxes) {
    if (!bx.mesh?.visible) continue;
    const q = bx.mesh.getWorldPosition(_cv);
    const dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
    const d = Math.hypot(dx, dy, dz), R = 4.6;
    if (d < R && d > 1e-3) { const k = R / d; p.set(q.x + dx * k, q.y + dy * k, q.z + dz * k); }
  }
  // FOV punches and impact shake (video time, so they read the same in slow motion)
  const now = cine.frame / cine.fps;
  let fk = 0, sk = 0;
  cine.kicks = cine.kicks.filter((k) => now - k.t0 < 2.5);
  for (const k of cine.kicks) {
    const a = now - k.t0;
    fk += k.fov * (a < 0.07 ? a / 0.07 : Math.exp(-(a - 0.07) / 0.32));
    sk += k.shake * Math.exp(-a / 0.35);
  }
  if (fk || sk) {
    if (sk > 0.002) {
      const n = (f, o) => Math.sin(now * f + o) * 0.6 + Math.sin(now * f * 2.3 + o * 1.7) * 0.4;
      const amp = Math.min(sk, 2);
      camera.position.x += n(47, 1) * 0.16 * amp;
      camera.position.y += n(53, 2) * 0.12 * amp;
      camera.position.z += n(41, 3) * 0.16 * amp;
      camera.rotateZ(n(37, 4) * 0.022 * amp);
      camera.rotateX(n(43, 5) * 0.012 * amp);
    }
    camera.fov = clamp(camera.fov + fk, 15, 100);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
}
function cineAutoSlow(o) {
  const t = cine.frame / cine.fps;
  if (cineTimeScale(t) < 0.99 || t - (cine.lastAuto ?? -9) < (o.gap ?? 2)) return;
  cine.lastAuto = t;
  cine.slows.push({ t0: t, scale: o.scale ?? 0.25, in: o.in ?? 0.1, hold: o.hold ?? 1.2, out: o.out ?? 0.4 });
}
function cineKick(fov = 6, shake = 0.5) { if (cine) cine.kicks.push({ t0: cine.frame / cine.fps, fov, shake }); }
// slow-motion curve at video time t: 1 = real time
function cineTimeScale(t) {
  let ts = 1;
  for (const s of cine.slows) {
    const a = t - s.t0, inn = s.in ?? 0.12, hold = s.hold ?? 1, out = s.out ?? 0.35, sc = s.scale ?? 0.25;
    if (a < 0 || a > inn + hold + out) continue;
    let k;
    if (a < inn) k = a / inn; else if (a < inn + hold) k = 1; else k = 1 - (a - inn - hold) / out;
    k = k * k * (3 - 2 * k);
    ts = Math.min(ts, 1 + (sc - 1) * k);
  }
  return ts;
}
// put a racer on the track at fraction f, lane metres right of the line, moving at speed
function cinePlace(r, f, lane, speed) {
  const tr = world.track, p = tr.at(((f % 1) + 1) % 1, {});
  const x = p.x + p.nx * lane, z = p.z + p.nz * lane;
  const b = r.boat;
  b.place(x, world.waves.heightAt(x, z, world.time) + 0.1, z, Math.atan2(p.tz, p.tx));
  b.vel.set(p.tx * speed, 0, p.tz * speed);
  b.stunTime = 0; b.recoverTime = 0; b.launchTime = 0; b.boostTime = 0; b.shieldTime = 0;
  r.idx = tr.nearest(x, z).idx; r.frac = r.idx / tr.count;
  r.offTrack = 0; r.flipped = 0; r.wrongWay = 0; r.beached = 0; r.airTime = 0; r.burn = 0; r.scorch = 0;
  r.item = null;
  r.ai?.reset();
}
// the rival best placed in the current frame: on screen, in range of the lens
function cinePickRival(e) {
  const h = heroRacer();
  let best = null, bd = 1e9;
  for (const r of racers) {
    if (r === h || r.boat.recoverTime > 0 || r.finished) continue;
    const bp = r.boat.pos, d = bp.distanceTo(camera.position);
    if (d < (e.min ?? 6) || d > (e.max ?? 120)) continue;
    _cv.copy(bp).project(camera);
    if (_cv.z > 1 || Math.abs(_cv.x) > (e.frame ?? 0.8) || Math.abs(_cv.y) > 0.85) continue;
    const score = Math.abs(d - (e.dist ?? 25)) + Math.abs(_cv.x) * 10;
    if (score < bd) { bd = score; best = r; }
  }
  return best;
}
const _cv = new THREE.Vector3();
function screenPan(p) { _cv.copy(p).project(camera); return clamp(_cv.x, -1, 1); }
function cineRecord(dt) {
  const c = cine, h = heroRacer().boat;
  if (!c.recording) { c.prevCamDist = null; return; }
  const camDist = h.pos.distanceTo(camera.position);
  const relV = c.prevCamDist == null ? 0 : (c.prevCamDist - camDist) / dt;
  c.prevCamDist = camDist;
  const others = [];
  for (const r of racers) {
    if (r.boat === h) continue;
    const d = r.boat.pos.distanceTo(camera.position);
    const pd = c.prevOther.get(r) ?? d; c.prevOther.set(r, d);
    if (d < 400) others.push({ d: +d.toFixed(2), spd: +r.boat.speed.toFixed(2), pan: +screenPan(r.boat.pos).toFixed(3), relV: +((pd - d) / dt).toFixed(2) });
  }
  others.sort((a, b) => a.d - b.d);
  c.tel.frames.push({
    t: +(c.frame / c.fps).toFixed(4), spd: +h.speed.toFixed(2), thr: +Math.max(0, h.controls.throttle).toFixed(2), boost: h.boostTime > 0 ? 1 : 0,
    yaw: +h.angVel.y.toFixed(3), air: heroRacer().airTime > 0 ? 1 : 0, wet: +h.wet.toFixed(2), camDist: +camDist.toFixed(2), camRelV: +clamp(relV, -120, 120).toFixed(2),
    pan: +screenPan(h.pos).toFixed(3), others: others.slice(0, 7), ts: +(c.ts ?? 1).toFixed(3), cut: c.director.cut ? 1 : 0,
  });
  const now = c.frame / c.fps;
  for (const r of racers) {
    const b = r.boat, st = c.rs.get(r) || { air: false, d: 1e9, relV: 0, last: -9 };
    const d = b.pos.distanceTo(camera.position), relV = (st.d - d) / dt;
    if (st.air && r.airTime === 0 && st.airT > 0.4 && Math.abs(b.vel.y) > 3) c.tel.events.push({ t: now, type: 'splash', d: +d.toFixed(1), pan: +screenPan(b.pos).toFixed(3), v: +Math.abs(b.vel.y).toFixed(1) });
    if (st.relV > 8 && relV <= 0 && d < 11 && now - st.last > 1 && !c.director.cut) {
      c.tel.events.push({ t: now, type: 'whoosh', d: +d.toFixed(1), pan: +screenPan(b.pos).toFixed(3), v: +st.relV.toFixed(1) });
      st.last = now;
    }
    st.airT = r.airTime > 0 ? r.airTime : st.air ? st.airT : 0;
    st.air = r.airTime > 0; st.d = d; st.relV = c.director.cut ? 0 : relV;
    c.rs.set(r, st);
  }
  // hero boost ignition / landing slam
  if (h.boostTime > 0 && !c.wasBoost) c.tel.events.push({ t: c.frame / c.fps, type: 'boost' });
  const hAir = heroRacer().airTime > 0;
  if (c.wasAir && !hAir) c.tel.events.push({ t: c.frame / c.fps, type: 'land', v: +Math.abs(h.vel.y).toFixed(2) });
  // slow motion on the hero's take-off
  if (!c.wasAir && hAir && c.autoSlow?.jump && h.speed > 20 && world.ramps.some((rp) => Math.hypot(rp.x - h.pos.x, rp.z - h.pos.z) < rp.length * 1.5)) cineAutoSlow(c.autoSlow.jump);
  c.wasBoost = h.boostTime > 0; c.wasAir = hAir;
}
function cineEvent(e) {
  const h = heroRacer();
  const hb = h.boat;
  if (e.do === 'boost') hb.boost(e.time ?? 2.5, e.power ?? 0.9);
  else if (e.do === 'torpedo' || e.do === 'strike') {
    // fire a torpedo; 'strike' locks it onto the rival best placed in the shot
    const target = e.do === 'strike' ? cinePickRival(e) : null;
    h.item = 'torpedo'; items.use(h, ranked);
    const tp = items.torpedoes[items.torpedoes.length - 1];
    if (tp && target) tp.target = target;
    if (tp && e.speed) tp.speed = e.speed;
    cine.tel.events.push({ t: cine.frame / cine.fps, type: 'fire', kind: 'torpedo', d: +hb.pos.distanceTo(camera.position).toFixed(1), pan: +screenPan(hb.pos).toFixed(3) });
    if (e.punch !== false) cineKick(e.punch ?? 4, 0.35);
  } else if (e.do === 'mine') {
    h.item = 'mine'; items.use(h, ranked);
    const m = items.mines[items.mines.length - 1];
    if (m && e.arm != null) m.arm = e.arm;
    if (m && e.trap) {
      let best = null, bd = 1e9;
      for (const r of racers) {
        if (r === h) continue;
        const dx = r.boat.pos.x - hb.pos.x, dz = r.boat.pos.z - hb.pos.z, d = Math.hypot(dx, dz);
        if (dx * hb.fwd.x + dz * hb.fwd.z < 0 && d < 60 && d < bd) { bd = d; best = r; }
      }
      if (best) {
        const rb = best.boat, k = bd * (e.lead ?? 0.5);
        m.x = rb.pos.x + rb.vel.x / Math.max(rb.speed, 1) * k; m.z = rb.pos.z + rb.vel.z / Math.max(rb.speed, 1) * k;
      }
    }
    cine.tel.events.push({ t: cine.frame / cine.fps, type: 'fire', kind: 'mine', d: +hb.pos.distanceTo(camera.position).toFixed(1), pan: +screenPan(hb.pos).toFixed(3) });
  } else if (e.do === 'blast') {
    // a rival in frame is blown into the air
    const r = cinePickRival(e);
    if (r) {
      r.boat.shieldTime = 0;
      items.hit(r, h, 'torpedo');
      if (e.power) r.boat.vel.y *= e.power;
      onEvent('explode', null, { x: r.boat.pos.x, y: r.boat.pos.y, z: r.boat.pos.z, scale: e.scale ?? 1.3 });
    }
  } else if (e.do === 'slowmo') cine.slows.push({ t0: cine.frame / cine.fps, scale: e.scale, in: e.in, hold: e.hold, out: e.out });
  else if (e.do === 'punch') {
    cineKick(e.fov ?? 6, e.shake ?? 0.6);
    cine.tel.events.push({ t: cine.frame / cine.fps, type: 'impact', strength: e.shake ?? 0.6 });
  } else if (e.do === 'stage') {
    // reposition the pack for the next take: hero at track fraction f (or before a ramp),
    // rivals at metres along the track from the hero
    const tr = world.track;
    let f = e.f ?? 0, lane = e.lane ?? 0;
    if (e.ramp != null) {
      const rp = world.ramps[e.ramp];
      const nr = tr.nearest(rp.x, rp.z);
      f = nr.frac - (e.before ?? 60) / tr.length;
      lane = e.lane ?? nr.lateral;
    }
    cinePlace(h, f, lane, e.speed ?? 38);
    const others = racers.filter((r) => r !== h);
    (e.rivals || []).forEach((sp, i) => {
      const r = others[i];
      if (r) { cinePlace(r, f + (sp.along ?? 0) / tr.length, sp.lane ?? 0, sp.speed ?? 34); r.finished = false; }
    });
    // let the hulls settle before the cut lands
    const rec = cine.recording, d = cine.director;
    cine.recording = false; cine.director = { update() {} };
    const n = Math.round((e.settle ?? 0.35) * cine.fps);
    for (let i = 0; i < n; i++) tick(1 / cine.fps, world.time * 1000);
    cine.recording = rec; cine.director = d;
    if (e.boost) hb.boost(e.boost, e.power ?? 0.9);
    cine.reinit = true;
  }
  else if (e.do === 'boom') {
    // a blast off to the side / ahead of the hero (distant fireworks for the frame)
    const x = hb.pos.x + hb.fwd.x * (e.ahead ?? 60) + hb.right.x * (e.side ?? 0);
    const z = hb.pos.z + hb.fwd.z * (e.ahead ?? 60) + hb.right.z * (e.side ?? 0);
    onEvent('explode', null, { x, y: world.waves.heightAt(x, z, world.time), z, scale: e.scale ?? 1.2 });
  } else if (e.do === 'hitRival') {
    // blow up the nearest rival ahead of the hero (within range), else the nearest one
    let best = null, bd = 1e9;
    for (const r of racers) {
      if (r === h || r.boat.recoverTime > 0) continue;
      const dx = r.boat.pos.x - hb.pos.x, dz = r.boat.pos.z - hb.pos.z;
      const d = Math.hypot(dx, dz), ahead = dx * hb.fwd.x + dz * hb.fwd.z;
      const score = (ahead > 0 ? 0 : 400) + Math.abs(d - (e.dist ?? 45));
      if (d > (e.min ?? 35) && d < (e.max ?? 220) && score < bd) { bd = score; best = r; }
    }
    if (best) { best.boat.shieldTime = 0; items.hit(best, null, 'mine'); onEvent('explode', null, { x: best.boat.pos.x, y: best.boat.pos.y, z: best.boat.pos.z }); }
  }
}
function cineStepOnce(dt) {
  const c = cine;
  if (c.recording) {
    const t = c.frame / c.fps;
    while (c.events.length && c.events[0].t <= t + 1e-6) cineEvent(c.events.shift());
    c.ts = cineTimeScale(t);
  }
  c.vdt = dt;
  tick(dt * (c.recording ? c.ts : 1), world.time * 1000);
}
const cineApi = {
  // seeds Math.random (call before starting the race) — same seed → same race
  seed(n) { Math.random = mulberry32(n >>> 0); },
  begin({ director, shots = [], events = [], w = 3840, h = 2160, fps = 60, heroIndex = null, autoSlow = null } = {}) {
    cine = { director, fps, frame: 0, started: true, recording: false, events: events.slice().sort((a, b) => a.t - b.t),
      tel: { fps, map: level.id, frames: [], events: [] }, prevOther: new Map(), wasBoost: false, wasAir: false,
      heroIndex, kicks: [], slows: [], ts: 1, rs: new Map(), reinit: false, autoSlow };
    if (race) race.laps = 999; // a trailer never finishes the race
    explosions.heat = 0.35;
    director.setShots(shots);
    heroRacer().ghost = true; // rivals' weapons don't knock the hero out of the shot
    audio.setMuted(true);
    document.body.classList.add('cine');
    setRenderSize(w, h);
  },
  // advance without capturing (race warm-up): the director is not advanced
  preroll(seconds) {
    const n = Math.round(seconds * cine.fps), dt = 1 / cine.fps;
    const d = cine.director; cine.director = { update() {} };
    cine.vdt = dt;
    for (let i = 0; i < n; i++) { tick(dt, world.time * 1000); }
    cine.director = d;
  },
  startRecording() { cine.recording = true; cine.frame = 0; },
  // one video frame: step, render; returns the canvas for capture
  step() {
    const dt = 1 / cine.fps;
    cineStepOnce(dt);
    cine.frame++;
    return { frame: cine.frame - 1, shot: cine.director.shotIndex, done: cine.director.done };
  },
  get telemetry() { return cine?.tel; },
  get canvas() { return renderer.domElement; },
  end() { cine = null; explosions.heat = 1; document.body.classList.remove('cine'); setRenderSize(window.innerWidth, window.innerHeight); renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); },
};
{
  const sp = new URLSearchParams(location.search).get('seed');
  if (sp) cineApi.seed(+sp);
}

$('loadtext').textContent = 'Fuelling the boats…';
setTerrainAnisotropy(renderer.capabilities.getMaxAnisotropy());
await Promise.all([preloadBoatModels(), preloadTerrainTextures(), preloadBoulders(), preloadHdris(), preloadVegetation(renderer), preloadCliffKit(), preloadResort()]);
await loadLevel(settings.map);
toMenu();
requestAnimationFrame(frame);

// debug handle
window.__game = {
  cine: cineApi,
  get level() { return level; },
  autopilot(skill = 1, useShortcut = false) { player.ai = new AIDriver(player.boat, world, { skill, useShortcut });player.ai.latAccel = BOAT_CLASSES[player.boat.classId].aiLatAccel; },
  useItem() { items.use(player, ranked); },
  async load(id) { settings.map = id; await loadLevel(id); buildRacers(); },
  get world() { return world; }, get racers() { return racers; }, get player() { return player; }, get state() { return state; },
  boom(dist = 20, scale = 1) { const b = player.boat; explosions.spawn(b.pos.x + b.fwd.x * dist, b.pos.y, b.pos.z + b.fwd.z * dist, scale); },
  explosions,
  // debug: blow up racer i (0 = player) with a mine-style hit + explosion
  hit(i = 0) { const r = racers[i]; if (!r) return; r.boat.shieldTime = 0; items.hit(r, null, 'mine'); onEvent('explode', null, { x: r.boat.pos.x, y: r.boat.pos.y, z: r.boat.pos.z }); },
  get cup() { return cup; }, scene, camera, renderer, waterSim,
};
