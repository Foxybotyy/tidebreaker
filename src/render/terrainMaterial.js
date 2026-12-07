import * as THREE from 'three';

// Photo-scanned ground materials (Poly Haven, CC0) blended per pixel.
// Each vertex carries splat weights (sand, grass, rock, seabed); the vertex
// colour stays the art-directed tint and the photo textures add the real
// surface detail on top of it: albedo variation (texel / texture average),
// normal maps, roughness and AO. Rock is triplanar so cliffs don't smear.

const loader = new THREE.TextureLoader();
const cache = new Map();
let maxAniso = 8;
export function setTerrainAnisotropy(n) { maxAniso = n; }
// shared by every terrain material: main.js updates them each frame
export const TERRAIN_TIME = { value: 0 };
export const TERRAIN_SUN = { value: new THREE.Vector3(0, 1, 0) };

function tex(path, srgb) {
  if (cache.has(path)) return cache.get(path);
  const t = loader.load(path);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  cache.set(path, t);
  return t;
}
const set = (id, maps = ['diff', 'nor', 'arm']) =>
  Object.fromEntries(maps.map((m) => [m, tex(`./ph/tex/${id}/${m}.jpg`, m === 'diff')]));

export function preloadTerrainTextures() {
  const all = [set('coast_sand_01'), set('aerial_grass_rock'), set('rock_face_03'), set('aerial_beach_01', ['diff', 'nor']), set('cliff_side'), set('sandstone_cracks'), set('ganges_river_pebbles', ['diff', 'nor']), set('rocks_ground_05', ['diff', 'nor'])];
  const imgs = all.flatMap((s) => Object.values(s));
  return Promise.all(imgs.map((t) => (t.image && t.image.complete ? null : new Promise((r) => {
    const done = () => r();
    if (t.image) { t.image.addEventListener?.('load', done); t.image.addEventListener?.('error', done); } else setTimeout(done, 0);
  }))));
}

// Four layers per map. Slot names are the lagoon's; the canyon reuses them as
// sand = slickrock/talus, grass = riparian shore, rock = cliffs, bed = riverbed.
const PRESETS = {
  lagoon: { sand: 'coast_sand_01', grass: 'aerial_grass_rock', rock: 'rock_face_03', bed: 'aerial_beach_01', scale: [3.2, 9, 7, 7] },
  // desert: no grass layer (slot reused by the sandy slickrock; weight is always 0)
  canyon: { sand: 'sandstone_cracks', grass: 'sandstone_cracks', rock: 'cliff_side', bed: 'ganges_river_pebbles', scale: [5, 9, 11, 2.5] },
};
// ---- Canyon (Lake Powell / Glen Canyon) surface shading -------------------
// Tunables: water is y = 0. RING_* = bathtub ring top height and wobble.
export const CANYON_TUNE = { ringTop: 6.5, ringVar: 2.0 }; // taller read as a concrete wall from the low race camera

const CANYON_FUNCS = `
#define SRGB(r, g, b) (pow(vec3(r, g, b) / 255.0, vec3(2.2)))
float cHash1(float x) { return fract(sin(x * 12.9898 + 4.1414) * 43758.5453); }
`;

// Runs after the photo layers are blended (alb, wn, rough, N0 exist) and
// before the final normal/roughness are taken. Uses world position only, so it
// works identically on the terrain heightfield and the cliff curtains.
const CANYON_SURFACE = `
{
  float Y = vWPos.y;
  vec2 P2 = vWPos.xz;
  float up = smoothstep(0.62, 0.88, N0.y);       // flat-ish: ledges, benches, sand
  float sheer = 1.0 - smoothstep(0.3, 0.7, N0.y); // steep faces
  float ovh = smoothstep(-0.05, -0.5, N0.y);     // overhang undersides
  float texlum = clamp(dot(alb, vec3(0.3333)), 0.5, 1.5);

  // --- bathtub ring extent: sharp, slightly wavy high-water line ---
  float ringT = ${CANYON_TUNE.ringTop.toFixed(2)}
    + (tNoise(P2 * 0.012 + 31.0) - 0.5) * ${CANYON_TUNE.ringVar.toFixed(2)}
    + (tNoise(P2 * 0.09 + 2.0) - 0.5) * 0.6
    + (tNoise(P2 * 0.8 + vec2(Y * 1.3, 0.0)) - 0.5) * 0.25;
  float ringMask = smoothstep(ringT + 0.04, ringT - 0.04, Y) * smoothstep(-0.2, 0.15, Y);

  // --- cross-bedding: sets several metres thick with curved bounding
  // surfaces, each set a stack of fine laminae dipping 18-30 degrees ---
  {
    float setC = Y * 0.16 + (tNoise(P2 * 0.035) - 0.5) * 5.0 + (tNoise(P2 * 0.011 + 5.0) - 0.5) * 9.0;
    float sid = floor(setC);
    float h1 = cHash1(sid), h2 = cHash1(sid + 17.3), h3 = cHash1(sid + 41.7);
    float az = h1 * 6.2832;
    float dip = radians(18.0 + 12.0 * h2);
    vec3 nl = vec3(sin(dip) * cos(az), cos(dip), sin(dip) * sin(az));
    float ph1 = dot(vWPos, nl) * (4.0 + 3.0 * h3) + h1 * 10.0;
    float ph2 = ph1 * 4.3 + 0.37;
    float aa1 = 1.0 - smoothstep(0.25, 0.6, fwidth(ph1));
    float aa2 = 1.0 - smoothstep(0.25, 0.6, fwidth(ph2));
    float f1 = fract(ph1), f2 = fract(ph2);
    float lam = (cHash1(floor(ph1) + sid * 13.0) - 0.5) * 0.9 + (smoothstep(0.55, 1.0, f1) - 0.4) * 0.6;
    float lam2 = (cHash1(floor(ph2) + sid * 7.0) - 0.5) * 0.8 + (smoothstep(0.6, 1.0, f2) - 0.4) * 0.5;
    float lamAll = lam * aa1 + lam2 * aa2 * 0.5;
    float setEdge = min(fract(setC), 1.0 - fract(setC));
    float seam = smoothstep(0.03, 0.0, setEdge);
    float xb = mix(0.3, 1.0, sheer) * (1.0 - ringMask * 0.6);
    float setTone = 0.92 + 0.16 * h3;
    diffuseColor.rgb *= (1.0 + lamAll * 0.28 * xb) * mix(1.0, setTone, 0.8 * xb) * (1.0 - seam * 0.18 * xb);
    // erosion leaves tiny ledges along each lamina: tilt the normal
    vec3 gl = nl - N0 * dot(nl, N0);
    wn += gl * ((f1 - 0.5) * aa1 + (f2 - 0.5) * aa2 * 0.4) * 0.32 * xb;
  }

  // --- desert varnish: streaks run down from ledge lips ---
  float vm = 0.0;
  {
    float s1 = tNoise(P2 * 0.23);
    float sx = s1 * 0.55 + tNoise(P2 * 0.9 + 4.0) * 0.30 + tNoise(P2 * 2.6 + 9.0) * 0.15;
    float cellv = floor(s1 * 5.0);
    float period = 14.0 + cellv * 11.0;
    float dropd = period - mod(Y + cHash1(cellv) * period, period); // metres below the ledge above
    // thin at the lip, wider and softer lower down
    float thr = mix(0.70, 0.55, smoothstep(0.0, period * 0.7, dropd));
    float core = smoothstep(thr, thr + 0.07, sx);
    float strong = 0.55 + 0.45 * tNoise(P2 * 0.23 + 17.0);
    vm = core * smoothstep(0.0, 2.0, dropd) * (1.0 - smoothstep(0.5 * period, period, dropd)) * strong * sheer;
    vm *= (1.0 - ringMask * 0.85) * smoothstep(1.0, 3.0, Y);
    float pale = smoothstep(0.25, 0.6, dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2)));
    vec3 vcol = mix(SRGB(30., 22., 18.), SRGB(47., 36., 32.), tNoise(P2 * 3.0 + vec2(Y * 0.2, 0.0)));
    vcol = mix(vcol, SRGB(106., 78., 62.), pale * 0.45);
    diffuseColor.rgb = mix(diffuseColor.rgb, vcol * mix(1.0, texlum, 0.5), vm * 0.9);
    rough = mix(rough, 0.55, vm);
  }

  // --- wind-blown sand drifts on up-facing ledges, benches and flats ---
  {
    float pat = tNoise(P2 * 0.06 + 7.0) * 0.6 + tNoise(P2 * 0.23 + 1.0) * 0.4;
    float drift = up * smoothstep(0.25, 0.5, pat) * (1.0 - vm);
    vec3 sandCol = mix(SRGB(216., 180., 132.), SRGB(227., 192., 142.), tNoise(P2 * 0.5));
    vec2 wd = vec2(0.82, 0.57);
    float rph = dot(P2, wd) * 9.0 + tNoise(P2 * 0.8) * 3.5;
    float raa = 1.0 - smoothstep(0.25, 0.6, fwidth(rph));
    float rip = sin(rph * 6.2832) * raa;
    diffuseColor.rgb = mix(diffuseColor.rgb, sandCol * mix(1.0, texlum, 0.5) * (1.0 + 0.1 * rip), drift * 0.85);
    wn += vec3(wd.x, 0.0, wd.y) * cos(rph * 6.2832) * raa * 0.22 * drift;
    rough = mix(rough, 0.95, drift * 0.6);
  }

  // --- bathtub ring: chalky calcium-carbonate band up to the high-water line ---
  {
    float yn = clamp(Y / max(ringT, 1.0), 0.0, 1.0);
    float strk = tNoise(P2 * 1.3 + vec2(Y * 0.12, Y * 0.09));
    float strk2 = tNoise(P2 * 0.35 + vec2(Y * 0.3, 0.0));
    // a thin mineral coating, not paint: patchy, with vertical drip streaks
    float drip = tNoise(vec2(P2.x * 0.9 + P2.y * 0.9, Y * 0.06));
    float cov = mix(0.4, 0.78, smoothstep(0.0, 0.8, yn));
    cov *= 0.45 + 0.75 * strk * (0.6 + 0.4 * drip);
    float bands = 0.5 + 0.5 * sin(Y * 7.0 + tNoise(P2 * 0.3) * 6.0);
    cov *= 0.88 + 0.12 * bands;
    cov *= mix(0.35, 1.0, smoothstep(0.3, 0.62, tNoise(P2 * 0.06 + vec2(Y * 0.05, 3.0)) * 0.7 + tNoise(P2 * 0.4 + 8.0) * 0.3));
    cov = clamp(cov * mix(1.0, 0.7, up) * 0.82, 0.0, 1.0);
    vec3 ringCol = mix(SRGB(192., 168., 138.), SRGB(214., 194., 166.), strk2); // warm buff, not grey/cream
    ringCol = mix(ringCol, SRGB(176., 150., 122.), 0.35 * (1.0 - smoothstep(0.0, 0.35, yn))); // dirty near the water
    ringCol = mix(ringCol, SRGB(214., 190., 160.), 0.25 * smoothstep(0.85, 1.0, yn));          // dusty re-reddened top
    diffuseColor.rgb = mix(diffuseColor.rgb, ringCol * mix(1.0, texlum, 0.8), ringMask * cov); // rock texture shows through
    rough = mix(rough, 0.97, ringMask * cov * 0.8);
  }

  // --- talus / low-water bank: loose scree, broken slabs and dried silt
  // (photo-scanned rubble, recoloured to the canyon's red-brown palette) ---
  {
    float talTop = 7.6 + (tNoise(P2 * 0.05 + 9.0) - 0.5) * 2.4;
    float tal = smoothstep(0.5, 0.78, N0.y) * smoothstep(talTop, talTop - 2.2, Y) * smoothstep(-0.9, -0.15, Y);
    if (tal > 0.001) {
      vec2 ru = vec2(vWPos.x, -vWPos.z) / 2.3;
      vec2 ru2 = mat2(0.8, -0.6, 0.6, 0.8) * ru * 0.41 + 0.31;
      float bl = smoothstep(0.35, 0.65, tNoise(P2 * 0.09 + 3.0));
      vec3 rd = mix(texture2D(tRubD, ru).rgb, texture2D(tRubD, ru2).rgb, bl);
      vec3 ravg = textureLod(tRubD, vec2(0.5), 12.0).rgb;
      float rl = dot(rd, vec3(0.3, 0.55, 0.15)) / max(dot(ravg, vec3(0.3, 0.55, 0.15)), 0.05);
      // light slabs -> buff sandstone chips, dark gravel -> red-brown silt
      float slab = smoothstep(0.98, 1.4, rl);
      vec3 silt = mix(SRGB(118., 74., 50.), SRGB(150., 96., 64.), tNoise(P2 * 0.37));
      vec3 chip = mix(SRGB(166., 112., 78.), SRGB(186., 136., 100.), tNoise(P2 * 0.83 + 5.0));
      vec3 tcol = mix(silt, chip, slab * 0.85) * mix(1.0, rl, 0.5);
      tcol *= 0.86 + 0.28 * macro;
      // scraps of the mineral film still clinging to the slabs
      tcol = mix(tcol, tcol * 1.15 + 0.025, ringMask * slab * 0.5 * smoothstep(0.45, 0.75, tNoise(P2 * 0.6 + 11.0)));
      // damp silt near the water: darker and browner
      float damp = smoothstep(1.8, 0.15, Y);
      tcol *= mix(vec3(1.0), vec3(0.6, 0.56, 0.52), damp * 0.75);
      tcol *= mix(1.0, 0.62, wet);
      diffuseColor.rgb = mix(diffuseColor.rgb, tcol, tal * 0.94);
      vec3 rnT = mix(unpackN(tRubN, ru), unpackN(tRubN, ru2), bl);
      wn = mix(wn, planarN(rnT, N0, 1.35), tal);
      rough = mix(rough, mix(0.93, 0.45, damp * damp), tal);
    }
  }

  // --- darker alcove / overhang colour ---
  diffuseColor.rgb *= 1.0 - 0.4 * ovh;

  // --- wet band right at the waterline ---
  {
    float wb = smoothstep(0.65, 0.05, Y) * smoothstep(-0.35, -0.02, Y);
    diffuseColor.rgb = mix(diffuseColor.rgb, SRGB(138., 90., 56.) * mix(1.0, texlum, 0.6), wb * 0.6);
    diffuseColor.rgb *= 1.0 - 0.25 * wb;
    rough = mix(rough, 0.3, wb);
  }
}
`;

export function createLagoonTerrainMaterial() { return createTerrainMaterial('lagoon'); }

// strataChunk: optional GLSL run first in the colour stage (canyon cliff bands)
export function createTerrainMaterial(preset, strataChunk = '') {
  const P = PRESETS[preset];
  const sand = set(P.sand);
  const grass = set(P.grass);
  const rock = set(P.rock);
  const bed = set(P.bed, ['diff', 'nor']);
  const strata = !!strataChunk;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const U = {
    tSandD: { value: sand.diff }, tSandN: { value: sand.nor }, tSandA: { value: sand.arm },
    tGrassD: { value: grass.diff }, tGrassN: { value: grass.nor }, tGrassA: { value: grass.arm },
    tRockD: { value: rock.diff }, tRockN: { value: rock.nor }, tRockA: { value: rock.arm },
    tBedD: { value: bed.diff }, tBedN: { value: bed.nor },
    uScale: { value: new THREE.Vector4(...P.scale.map((v) => 1 / v)) },
    uTime: TERRAIN_TIME,
    uSunDirT: TERRAIN_SUN,
  };
  if (preset === 'canyon') {
    const rub = set('rocks_ground_05', ['diff', 'nor']);
    U.tRubD = { value: rub.diff }; U.tRubN = { value: rub.nor };
  }
  mat.userData.uniforms = U;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSplat;\nattribute float aLevel;\nvarying vec4 vSplat;\nvarying vec3 vWPos;\nvarying vec3 vWN;\nvarying float vLevel;' + (strata ? '\nattribute vec3 aRock;\nvarying vec3 vRock;' : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = aSplat;\nvLevel = aLevel;\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * normal);' + (strata ? '\nvRock = aRock;' : ''));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vSplat;
varying vec3 vWPos;
varying vec3 vWN;
varying float vLevel;
${strata ? 'varying vec3 vRock;' : ''}
uniform vec4 uScale;
uniform sampler2D tSandD, tSandN, tSandA, tGrassD, tGrassN, tGrassA, tRockD, tRockN, tRockA, tBedD, tBedN;
uniform float uTime;
uniform vec3 uSunDirT;
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1, 0)), f.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), f.x), f.y);
}
// albedo detail relative to the texture's own average (its smallest mip), so
// the art-directed vertex tint keeps the colour and the photo adds the grain
vec3 detail(sampler2D t, vec2 uv, float contrast) {
  vec3 avg = textureLod(t, vec2(0.5), 12.0).rgb + 1e-3;
  vec3 r = texture2D(t, uv).rgb / avg;
  // mostly brightness variation, a little of the photo's own hue shifts
  float l = dot(r, vec3(0.3, 0.55, 0.15));
  return mix(vec3(1.0), mix(vec3(l), r, 0.35), contrast);
}
// anti-tiling: the same texture at two unrelated scales and rotations
vec3 detail2(sampler2D t, vec2 uv, float contrast) {
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.27 + 0.37;
  return detail(t, uv, contrast) * mix(vec3(1.0), detail(t, uv2, 1.0), 0.45 * contrast);
}
${preset === 'canyon' ? CANYON_FUNCS + 'uniform sampler2D tRubD, tRubN;\n' : ''}
vec3 unpackN(sampler2D t, vec2 uv) { return texture2D(t, uv).xyz * 2.0 - 1.0; }
// planar xz map: uv = (x, -z) so tangent = +x, bitangent = -z, T x B = +y
vec3 planarN(vec3 nt, vec3 N, float k) { return N + (vec3(1, 0, 0) * nt.x + vec3(0, 0, -1) * nt.y) * k; }
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
${strataChunk}
vec4 sw = max(vSplat, 0.0);
sw /= max(sw.x + sw.y + sw.z + sw.w, 1e-3);
// sharpen the transitions with a little noise so they aren't soft gradients
float bn = tNoise(vWPos.xz * 0.35) * 0.6 + tNoise(vWPos.xz * 1.7) * 0.4;
sw = pow(sw, vec4(1.6)) * (0.75 + 0.5 * vec4(bn, 1.0 - bn, bn, 0.5));
sw /= max(sw.x + sw.y + sw.z + sw.w, 1e-3);
vec3 N0 = normalize(vWN);
vec3 wn = vec3(0.0);
vec3 alb = vec3(0.0);
float rough = 0.0, ao = 0.0;
// wet band: sand at and just above the waterline is darker and glossy
float above = vWPos.y - vLevel;
float wet = smoothstep(0.9, 0.05, above) * smoothstep(-1.5, -0.1, above);
if (sw.x > 0.01) {
  vec2 uv = vec2(vWPos.x, -vWPos.z) * uScale.x;
  vec3 a = texture2D(tSandA, uv).rgb;
  alb += sw.x * detail2(tSandD, uv, 0.8);
  wn += sw.x * planarN(unpackN(tSandN, uv), N0, 0.9);
  rough += sw.x * mix(a.g, 0.28, wet);
  ao += sw.x * a.r;
}
if (sw.y > 0.01) {
  vec2 uv = vec2(vWPos.x, -vWPos.z) * uScale.y;
  vec3 a = texture2D(tGrassA, uv).rgb;
  alb += sw.y * detail2(tGrassD, uv, 0.9);
  wn += sw.y * planarN(unpackN(tGrassN, uv), N0, 0.8);
  rough += sw.y * a.g;
  ao += sw.y * a.r;
}
if (sw.z > 0.01) {
  // triplanar (whiteout blend)
  vec3 bw = pow(abs(N0), vec3(4.0)); bw /= bw.x + bw.y + bw.z;
  float s = uScale.z;
  vec2 ux = vWPos.zy * s, uy = vec2(vWPos.x, -vWPos.z) * s, uz = vWPos.xy * s;
  vec3 d = detail(tRockD, ux, 1.0) * bw.x + detail(tRockD, uy, 1.0) * bw.y + detail(tRockD, uz, 1.0) * bw.z;
  d *= mix(vec3(1.0), detail(tRockD, uy * 0.21 + 0.5, 1.0), 0.35);
  vec3 nx = unpackN(tRockN, ux), ny = unpackN(tRockN, uy), nz = unpackN(tRockN, uz);
  nx = vec3(nx.xy + N0.zy, abs(nx.z) * N0.x);
  ny = vec3(ny.xy + N0.xz * vec2(1.0, -1.0), abs(ny.z) * N0.y);
  nz = vec3(nz.xy + N0.xy, abs(nz.z) * N0.z);
  vec3 rn = normalize(nx.zyx * bw.x + vec3(ny.x, ny.z, -ny.y) * bw.y + nz.xyz * bw.z);
  vec3 ra = texture2D(tRockA, ux).rgb * bw.x + texture2D(tRockA, uy).rgb * bw.y + texture2D(tRockA, uz).rgb * bw.z;
  alb += sw.z * d;
  wn += sw.z * rn;
  rough += sw.z * mix(ra.g, 0.35, wet);
  ao += sw.z * ra.r;
}
if (sw.w > 0.01) {
  vec2 uv = vec2(vWPos.x, -vWPos.z) * uScale.w;
  alb += sw.w * detail2(tBedD, uv, 0.9);
  wn += sw.w * planarN(unpackN(tBedN, uv), N0, 1.4);
  rough += sw.w * 0.6;
  ao += sw.w;
}
// big soft patches of lighter/darker ground so wide shots don't look uniform
float macro = tNoise(vWPos.xz * 0.008) * 0.6 + tNoise(vWPos.xz * 0.031) * 0.4;
alb *= 0.86 + 0.28 * macro;
diffuseColor.rgb *= alb * mix(1.0, 0.62, wet);
// sun caustics dancing on the seabed (strongest just under the surface)
float under = vLevel - vWPos.y;
if (under > 0.0) {
  vec2 cp = vWPos.xz * 0.55 + uSunDirT.xz * under * 0.4;
  float c1 = tNoise(cp + vec2(uTime * 0.35, uTime * 0.21));
  float c2 = tNoise(cp * 1.37 + vec2(-uTime * 0.27, uTime * 0.31) + 7.3);
  float c3 = tNoise(cp * 2.9 + vec2(uTime * 0.5, -uTime * 0.4) + 2.1);
  float caus = pow(1.0 - abs(c1 - c2), 10.0) * 0.75 + pow(1.0 - abs(c2 - c3), 12.0) * 0.45;
  diffuseColor.rgb *= 1.0 + caus * 1.4 * smoothstep(0.0, 0.4, under) * (1.0 - smoothstep(2.0, 9.0, under)) * max(uSunDirT.y, 0.0);
}
${preset === 'canyon' ? CANYON_SURFACE : ''}
vec3 terrainN = normalize(wn);
float terrainRough = clamp(rough, 0.04, 1.0);
float terrainAO = mix(1.0, ao, 0.85);
`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = terrainRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(terrainN, 0.0)).xyz);')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= terrainAO;\nreflectedLight.indirectSpecular *= terrainAO;\nreflectedLight.directDiffuse *= mix(1.0, terrainAO, 0.5);');
  };
  mat.customProgramCacheKey = () => 'terrain4' + preset + (strata ? 's' : '');
  return mat;
}
