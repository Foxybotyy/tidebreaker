import * as THREE from 'three';
import { makeNoise2D, fbm } from '../core/noise.js';

// Builds the terrain height texture shared by the water shader.
export function makeHeightTexture(terrain) {
  // R = terrain height, G = resting water level
  const res = terrain.res;
  const data = new Uint16Array(res * res * 2);
  for (let i = 0; i < res * res; i++) {
    data[i * 2] = THREE.DataUtils.toHalfFloat(terrain.h[i]);
    data[i * 2 + 1] = THREE.DataUtils.toHalfFloat(terrain.level ? terrain.level[i] : 0);
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RGFormat, THREE.HalfFloatType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Tileable ripple normal map generated from noise. Anisotropic: the features
// are elongated along texture-y (the shader lays texture-x along the wind /
// swell direction), so it reads as wind ripples with crests across the wind
// rather than round blobs. RGB = normal, A = height.
function makeRippleTexture() {
  const N = 512;
  const noise = makeNoise2D(77);
  const h = new Float32Array(N * N);
  const RA = 2.6, RB = 1.15; // torus radii: high frequency along x, low along y
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const a = (x / N) * Math.PI * 2, b = (y / N) * Math.PI * 2;
      const u = Math.cos(a) * RA, v = Math.sin(a) * RA;
      const s = Math.cos(b) * RB, t = Math.sin(b) * RB;
      // broad shapes + warped mid octaves + fine capillary detail
      const wx = noise(u * 0.7 + 3.1 + s, v * 0.7 + t) * 0.6;
      const wy = noise(u * 0.7 + t + 9.7, v * 0.7 + s + 5.3) * 0.6;
      h[y * N + x] = fbm(noise, u + s * 1.6 + 10 + wx, v + t * 1.6 + 20 + wy, 6)
        + 0.5 * fbm(noise, u * 3 + t * 2.5, v * 3 + s * 2.5, 4)
        + 0.22 * fbm(noise, u * 8 + s * 5 + 40, v * 8 + t * 5 + 50, 3);
    }
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const hx = h[y * N + ((x + 1) % N)] - h[y * N + ((x - 1 + N) % N)];
      const hy = h[((y + 1) % N) * N + x] - h[((y - 1 + N) % N) * N + x];
      let nx = -hx * 5.0, ny = -hy * 5.0, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const k = (y * N + x) * 4;
      data[k] = ((nx / l) * 0.5 + 0.5) * 255;
      data[k + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      data[k + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      data[k + 3] = Math.max(0, Math.min(255, (h[y * N + x] * 0.5 + 0.5) * 255));
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Tileable foam texture: Worley cells (F2 - F1) give the lacy, bubbly network
// real white water breaks into; two octaves, stored in R (fine) and G (coarse).
function makeFoamTexture() {
  const N = 256;
  const rnd = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const cells = (g) => {
    const pts = [];
    for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) pts.push([(i + rnd()) / g, (j + rnd()) / g]);
    return { g, pts };
  };
  const worley = (c, u, v) => {
    const { g, pts } = c;
    const ci = Math.floor(u * g), cj = Math.floor(v * g);
    let f1 = 9, f2 = 9;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = (ci + di + g) % g, j = (cj + dj + g) % g;
      const p = pts[j * g + i];
      let dx = p[0] - u, dy = p[1] - v;
      dx -= Math.round(dx); dy -= Math.round(dy);
      const d = Math.hypot(dx, dy) * g;
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    return f2 - f1;
  };
  const a = cells(18), b = cells(7);
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u0 = x / N, v0 = y / N, k = (y * N + x) * 4;
    // periodic domain warp so the cells are irregular, not a tidy Worley grid
    const TAU = Math.PI * 2;
    let u = u0 + 0.030 * Math.sin(TAU * (v0 * 3 + 0.13)) + 0.014 * Math.sin(TAU * (v0 * 8 + u0 * 2 + 0.4));
    let v = v0 + 0.030 * Math.sin(TAU * (u0 * 3 + 0.71)) + 0.014 * Math.sin(TAU * (u0 * 7 - v0 * 3 + 0.9));
    u -= Math.floor(u); v -= Math.floor(v);
    data[k] = Math.min(255, worley(a, u, v) * 300);
    data[k + 1] = Math.min(255, worley(b, u, v) * 260);
    data[k + 2] = 0; data[k + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// defines three's cube-UV sampling chunk needs for a PMREM texture
function cubeUVDefines(env) {
  if (!env) return {};
  const h = env.image.height;
  const maxMip = Math.log2(h) - 2;
  return {
    ENVMAP_TYPE_CUBE_UV: '',
    CUBEUV_TEXEL_WIDTH: (1 / (3 * Math.max(Math.pow(2, maxMip), 7 * 16))).toFixed(8),
    CUBEUV_TEXEL_HEIGHT: (1 / h).toFixed(8),
    CUBEUV_MAX_MIP: maxMip.toFixed(1),
    USE_ENV: '',
  };
}

// Non-uniform grid: dense near the centre (camera), coarse at the horizon.
function makeWaterGeometry(R = 2600, N = 520) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((N + 1) * (N + 1) * 3);
  const f = (u) => R * (0.06 * u + 0.94 * u * u * u);
  let k = 0;
  for (let j = 0; j <= N; j++) {
    const v = (j / N) * 2 - 1;
    for (let i = 0; i <= N; i++) {
      const u = (i / N) * 2 - 1;
      pos[k++] = f(u); pos[k++] = 0; pos[k++] = f(v);
    }
  }
  const idx = new Uint32Array(N * N * 6);
  k = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R * 2);
  return g;
}

const _blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
_blackTex.needsUpdate = true;

// opts: { sunColor, sunStrength, fogDensity, lightMap, lightExt, lightStrength, foam,
//         env, envStrength, reflection, reflectionLevel, reflStrength,
//         sim:   { uSim, uSimInfo, uSimFlow? }  uSim A = slick (0..1); uSimFlow RG = surface velocity m/s
//         trail: { uTrail, uTrailInfo } }       world-fixed long-trail map: R = foam lace, G = slick;
//                                               uTrailInfo = (minX, minZ, size, enabled); uv = (p - xy) / size
// Everything in sim/trail beyond uSim/uSimInfo is optional and falls back safely.
export function createWater(world, heightTex, sunDir, skyTop, skyHorizon, opts = {}) {
  const map = world.map;
  const waves = world.waves.waves;
  const wv = waves.map((w) => new THREE.Vector4(w.dx, w.dz, w.k, w.amp));
  const wq = new THREE.Vector4(...waves.map((w) => w.Q), 0).setW(waves[3]?.Q ?? 0);
  wq.set(waves[0].Q, waves[1].Q, waves[2].Q, waves[3].Q);
  const ext = world.terrain.ext, cell = world.terrain.cell, res = world.terrain.res;

  const uniforms = {
    uTime: { value: 0 },
    uWaves: { value: wv },
    uQ: { value: wq },
    uSwellDir: { value: new THREE.Vector2(...map.swell.dir) },
    uSwellRange: { value: new THREE.Vector2(map.swell.a, map.swell.b) },
    uSwellAmp: { value: new THREE.Vector2(map.swell.base, map.swell.extra) },
    uHeight: { value: heightTex },
    // u = ((x + ext)/cell + 0.5) / res
    // w = water level outside the terrain grid
    uMap: { value: new THREE.Vector4(ext, cell, res, world.terrain.level ? -100 : 0) },
    uRipple: { value: makeRippleTexture() },
    uSunDir: { value: sunDir.clone() },
    uSunColor: { value: new THREE.Color(opts.sunColor || '#fff0d0').multiplyScalar(opts.sunStrength ?? 4.5) },
    uLightMap: { value: opts.lightMap || _blackTex },
    uLight: { value: new THREE.Vector4(opts.lightExt || 1, opts.lightStrength || 0, opts.foam ?? 1, 0) },
    uDeep: { value: new THREE.Color(map.colors.deep) },
    uShallow: { value: new THREE.Color(map.colors.shallow) },
    uSand: { value: new THREE.Color(map.colors.sandWater) },
    uSkyTop: { value: skyTop.clone() },
    uSkyHorizon: { value: skyHorizon.clone() },
    uFogColor: { value: new THREE.Color(map.colors.fog) },
    uFogDensity: { value: opts.fogDensity ?? 0.0011 },
    uCamPos: { value: new THREE.Vector3() },
    uFoamTex: { value: makeFoamTexture() },
    uEnv: { value: opts.env || _blackTex },
    uEnvStrength: { value: opts.envStrength ?? 1 },
    // boat-interaction simulation (shared uniform objects, updated by WaterSim)
    uSim: opts.sim ? opts.sim.uSim : { value: _blackTex },
    uSimInfo: opts.sim ? opts.sim.uSimInfo : { value: new THREE.Vector4(0, 0, 1, 0) },
    uSimFlow: opts.sim?.uSimFlow ?? { value: _blackTex },
    // sim alpha only means "slick" once the new sim (which also provides uSimFlow) is in
    uSlickOn: { value: opts.sim?.uSimFlow ? 1 : 0 },
    // long-trail world map (R foam lace, G slick); uv = (p - xy) / z, w = enabled
    uTrail: opts.trail?.uTrail ?? { value: _blackTex },
    uTrailInfo: opts.trail?.uTrailInfo ?? { value: new THREE.Vector4(0, 0, 1, 0) },
    // planar mirror (flat water only)
    uRefl: opts.reflection ? opts.reflection.uniforms.uRefl : { value: _blackTex },
    uReflMat: opts.reflection ? opts.reflection.uniforms.uReflMat : { value: new THREE.Matrix4() },
    uReflOn: opts.reflection ? opts.reflection.uniforms.uReflOn : { value: 0 },
    uReflLevel: { value: opts.reflectionLevel ?? 0 },
    uReflStrength: { value: opts.reflStrength ?? 0.5 },
    // depth (m) where the water turns from turquoise to deep, and where it closes up opaque
    uDepthRange: { value: new THREE.Vector3(...(map.colors.depthRange || [2.5, 14, 7])) },
  };

  const common = /* glsl */ `
    uniform float uTime;
    uniform vec4 uWaves[4];
    uniform vec4 uQ;
    uniform vec2 uSwellDir, uSwellRange, uSwellAmp;
    uniform sampler2D uHeight;
    uniform vec4 uMap;
    vec2 mapUV(vec2 p) { return ((p + uMap.x) / uMap.y + 0.5) / uMap.z; }
    bool inMap(vec2 p) { return abs(p.x) < uMap.x && abs(p.y) < uMap.x; }
    float terrainH(vec2 p) { return texture2D(uHeight, mapUV(p)).r; }
    float levelH(vec2 p) { return inMap(p) ? texture2D(uHeight, mapUV(p)).g : uMap.w; }
    float ampScale(vec2 p) {
      float s = uSwellAmp.x + uSwellAmp.y * smoothstep(uSwellRange.x, uSwellRange.y, dot(p, uSwellDir));
      float depth = levelH(p) - terrainH(p);
      return s * clamp((depth - 0.5) / 5.0, 0.2, 1.0);
    }
    // boat-interaction field: R height, G velocity, B foam
    uniform sampler2D uSim;
    uniform vec4 uSimInfo; // centre.xz, size, enabled
    vec2 simUV(vec2 p) { return (p - uSimInfo.xy) / uSimInfo.z + 0.5; }
    float simFade(vec2 uv) {
      vec2 e = min(uv, 1.0 - uv);
      return uSimInfo.w * smoothstep(0.0, 0.06, min(e.x, e.y));
    }
  `;

  const vertexShader = /* glsl */ `
    ${common}
    varying vec3 vWorld;
    varying vec3 vNormal;
    varying float vCrest;
    varying float vDist;
    varying float vSteep;
    varying vec2 vFlow;
    varying float vSimH;
    varying vec2 vRest;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vec2 p = wp.xz;
      vRest = p; // rest position, before Gerstner displacement
      float dist = length(p - cameraPosition.xz);
      // fade waves out toward the horizon (and they are under-sampled there)
      float fade = 1.0 - smoothstep(500.0, 1400.0, dist);
      float s = ampScale(p) * fade;
      vec3 disp = vec3(0.0);
      vec3 tangent = vec3(1.0, 0.0, 0.0);
      vec3 binormal = vec3(0.0, 0.0, 1.0);
      float ampSum = 0.0;
      for (int i = 0; i < 4; i++) {
        vec4 w = uWaves[i];
        float Q = uQ[i];
        float k = w.z;
        float A = w.w * s;
        float omega = sqrt(9.81 * k);
        float f = k * dot(w.xy, p) - omega * uTime;
        float c = cos(f), sn = sin(f);
        disp.x += Q * A * w.x * c;
        disp.z += Q * A * w.y * c;
        disp.y += A * sn;
        tangent += vec3(-Q * w.x * w.x * k * A * sn, w.x * k * A * c, -Q * w.x * w.y * k * A * sn);
        binormal += vec3(-Q * w.x * w.y * k * A * sn, w.y * k * A * c, -Q * w.y * w.y * k * A * sn);
        ampSum += A;
      }
      // resting level (rivers with waterfalls) and its slope
      float lv = levelH(p);
      float e = uMap.y * 1.5;
      vec2 lg = vec2(levelH(p + vec2(e, 0.0)) - levelH(p - vec2(e, 0.0)), levelH(p + vec2(0.0, e)) - levelH(p - vec2(0.0, e))) / (2.0 * e);
      if (abs(lg.x) > 5.0 || abs(lg.y) > 5.0) lg = vec2(0.0); // edge of the -100 "no water" area
      vSteep = length(lg);
      vFlow = vSteep > 1e-4 ? -lg / vSteep : vec2(0.0);
      wp.xyz += disp;
      wp.y += lv;
      // wakes and ripples from the boats
      vec2 su = simUV(p);
      float sf = simFade(su);
      float simH = sf > 0.0 ? texture2D(uSim, su).r * sf : 0.0;
      wp.y += simH;
      vSimH = simH;
      vWorld = wp.xyz;
      vNormal = normalize(cross(binormal, tangent) + vec3(-lg.x, 0.0, -lg.y));
      vCrest = ampSum > 0.01 ? disp.y / ampSum : 0.0;
      vDist = dist;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    ${common}
    uniform sampler2D uRipple;
    uniform sampler2D uLightMap;
    uniform vec4 uLight;
    uniform vec3 uSunDir, uSunColor, uDeep, uShallow, uSand, uSkyTop, uSkyHorizon, uFogColor;
    uniform float uFogDensity;
    uniform sampler2D uFoamTex;
    uniform sampler2D uEnv;
    uniform float uEnvStrength;
    uniform sampler2D uRefl;
    uniform mat4 uReflMat;
    uniform float uReflOn, uReflLevel, uReflStrength;
    uniform vec3 uDepthRange;
    uniform sampler2D uSimFlow;
    uniform float uSlickOn;
    uniform sampler2D uTrail;
    uniform vec4 uTrailInfo; // minX, minZ, size, enabled
    varying vec3 vWorld;
    varying vec3 vNormal;
    varying float vCrest;
    varying float vDist;
    varying float vSteep;
    varying vec2 vFlow;
    varying float vSimH;
    varying vec2 vRest;

    #ifdef USE_ENV
    #include <cube_uv_reflection_fragment>
    #endif

    vec3 skyColor(vec3 d) {
      float t = clamp(d.y, 0.0, 1.0);
      return mix(uSkyHorizon, uSkyTop, pow(t, 0.6));
    }

    // ---- tuning ----
    const float WAKE_GAIN = 1.6;     // visibility of the sim's wake waves in the normals
    const float SLICK_RIPPLE = 0.92; // how much fine ripple detail a slick removes
    const float SLICK_WOBBLE = 0.7;  // how much a slick calms the planar reflection wobble
    const float TRAIL_FOAM = 0.5;    // long-trail foam strength relative to sim foam
    const float LACE_STRETCH = 3.2;  // lace elongation along the flow

    void main() {
      vec2 p = vWorld.xz;     // displaced position: terrain / depth lookups
      vec2 pr = vRest;        // rest position: sim, ripples, foam ride the swell with the surface
      float depth = vWorld.y - terrainH(p);

      // wind / swell frame for the ripples
      vec2 wd = normalize(uSwellDir + vec2(1e-5));
      vec2 wp = vec2(-wd.y, wd.x);
      vec2 pw = vec2(dot(pr, wd), dot(pr, wp));

      // boat wakes: height gradient for normals, velocity for churn, foam, slick
      vec2 su = simUV(pr);
      float sf = simFade(su);
      vec4 sim = vec4(0.0);
      vec2 sg = vec2(0.0);
      vec2 flow = vec2(0.0);
      if (sf > 0.0) {
        // 1.5 cell offsets: bilinear taps blend a 1-cell and 2-cell central difference
        float du = 0.6 / uSimInfo.z;
        sim = texture2D(uSim, su) * sf;
        float hx1 = texture2D(uSim, su + vec2(du, 0.0)).r, hx0 = texture2D(uSim, su - vec2(du, 0.0)).r;
        float hz1 = texture2D(uSim, su + vec2(0.0, du)).r, hz0 = texture2D(uSim, su - vec2(0.0, du)).r;
        sg = vec2(hx1 - hx0, hz1 - hz0) / 1.2 * sf * WAKE_GAIN;
        flow = texture2D(uSimFlow, su).rg * sf;
      }
      sim.a *= uSlickOn;

      // long-trail map: world-fixed, covers the whole level
      vec2 trail = vec2(0.0);
      if (uTrailInfo.w > 0.5) {
        vec2 tuv = (pr - uTrailInfo.xy) / uTrailInfo.z;
        vec2 inb = step(vec2(0.0), tuv) * step(tuv, vec2(1.0));
        trail = texture2D(uTrail, clamp(tuv, 0.0, 1.0)).rg * (inb.x * inb.y);
        trail.r *= 1.0 - smoothstep(700.0, 1500.0, vDist);
        trail.g *= 1.0 - smoothstep(500.0, 1400.0, vDist);
      }
      float slick = clamp(max(sim.a, trail.g), 0.0, 1.0);
      float foamAmt = clamp(max(sim.b, trail.r * TRAIL_FOAM), 0.0, 1.6);
      float churn = clamp(sim.b * 0.8 + abs(sim.g) * 0.25, 0.0, 1.0);

      // detail ripples: wind-aligned scrolling layers, chopped up harder in churned water
      vec4 r1 = texture2D(uRipple, pw * 0.045 + vec2(uTime * 0.014, uTime * 0.004));
      vec4 r2 = texture2D(uRipple, pw * 0.11 + vec2(uTime * 0.026, -uTime * 0.012));
      vec4 r3 = texture2D(uRipple, pw * 0.31 + vec2(uTime * 0.058, uTime * 0.021));
      float calm = 1.0 - slick * SLICK_RIPPLE;
      vec2 dn1 = r1.xy * 2.0 - 1.0, dn2 = r2.xy * 2.0 - 1.0, dn3 = r3.xy * 2.0 - 1.0;
      vec2 dnT = dn1 * (1.0 - slick * 0.35) + dn2 * 0.6 * calm + dn3 * (0.25 + churn * 0.9) * calm;
      vec2 dn = dnT.x * wd + dnT.y * wp; // texture frame -> world
      float detail = 1.0 - smoothstep(60.0, 600.0, vDist);
      float closeUp = 1.0 - smoothstep(25.0, 140.0, vDist);

      // ---- foam amounts (computed before lighting so foam can bump the normal) ----
      float foamTex = r1.a * 0.6 + r2.a * 0.6;
      // shoreline swash: each wave runs up the beach as a band of lacy foam that
      // thins as it travels landward, then a fresh one follows
      float swashPhase = fract(depth * 0.55 - uTime * 0.22 + foamTex * 0.35);
      float swashBand = smoothstep(0.0, 0.12, swashPhase) * (1.0 - smoothstep(0.12, 0.55, swashPhase));
      float shoreLace = texture2D(uFoamTex, pr * 0.35 + vec2(uTime * 0.01)).r * 0.65 + texture2D(uFoamTex, pr * 0.09).g * 0.5;
      float shoreAmt = (1.0 - smoothstep(0.0, 1.8, depth)) * (0.35 + 0.65 * swashBand);
      float shore = uLight.z * smoothstep(1.0 - shoreAmt * 0.75, 1.15 - shoreAmt * 0.75, shoreLace) * shoreAmt;
      // a thin wet line of fizz right at the edge
      shore = max(shore, uLight.z * (1.0 - smoothstep(0.0, 0.12, depth)) * 0.55 * smoothstep(0.4, 0.8, shoreLace));
      float crest = smoothstep(0.55, 0.95, vCrest + (foamTex - 0.5) * 0.4) * smoothstep(0.6, 1.4, ampScale(p));
      // waterfalls and rapids: streaky white water running down the slope
      float fall = 0.0;
      if (vSteep > 0.015) {
        float along = dot(p, vFlow), across = dot(p, vec2(-vFlow.y, vFlow.x));
        float streaks = texture2D(uRipple, vec2(across * 0.08, along * 0.02 - uTime * 0.9)).a;
        fall = smoothstep(0.015, 0.06, vSteep) * (0.25 + 0.5 * streaks);
        fall = max(fall, smoothstep(0.25, 0.8, vSteep) * (0.75 + 0.25 * streaks));
      }

      // boat white water. The lace pattern is stretched along the surface flow so
      // thinning foam reads as streaming bubbles; the coordinates are domain
      // warped by the ripple noise so no regular cell pattern survives.
      float fl = length(flow);
      vec2 fdir = normalize(mix(wd, flow / max(fl, 1e-4), smoothstep(0.08, 0.7, fl)) + vec2(1e-5));
      vec2 fper = vec2(-fdir.y, fdir.x);
      vec2 pwarp = pr + (r2.xy - 0.5) * 2.2 + (r3.xy - 0.5) * 0.5;
      float fa = dot(pwarp, fdir) - uTime * 0.06, fc = dot(pwarp, fper);
      float stretch = 1.0 + (LACE_STRETCH - 1.0) * smoothstep(0.0, 0.5, fl + 0.2 * (1.0 - smoothstep(0.0, 0.4, foamAmt)));
      float lace = texture2D(uFoamTex, vec2(fc * 0.42, fa * 0.42 / stretch)).r * 0.25
                 + texture2D(uFoamTex, vec2(fc * 0.11 + 0.37, fa * 0.11 / stretch)).g * 0.3
                 + r1.a * 0.3 + r2.a * 0.45 + r3.a * 0.35;
      float thr = 1.12 - foamAmt * 0.6; // fresh wake reads white with lacy holes; old foam thins to streaks
      float wakeFoam = smoothstep(thr, thr + 0.28, lace) * smoothstep(0.02, 0.15, foamAmt);
      float dense = smoothstep(0.95, 1.5, foamAmt); // only the freshest boil is solid white
      // even the freshest white water is streaky: boils and bubble lanes with aerated turquoise between
      wakeFoam = max(wakeFoam, dense * smoothstep(0.5, 0.85, lace + (foamAmt - 1.2) * 0.3));
      float foam = clamp(shore + crest * 0.85 + fall, 0.0, 1.0);
      foam = max(foam, wakeFoam * 0.95);
      float wakeSoft = wakeFoam * smoothstep(0.0, 0.25, foamAmt); // soft edges where it thins
      float bumpy = clamp(wakeSoft * (0.45 + 0.55 * dense), 0.0, 1.0);

      // surface normal: swell + wake waves + ripples, foam bumpy, slick glassy
      vec3 n = normalize(vNormal + vec3(-sg.x, 0.0, -sg.y)
                         + vec3(dn.x, 0.0, dn.y) * (0.13 + churn * 0.2) * detail); // stronger reads as white scratches
      vec2 foamBump = (dn3 * (0.5 + lace * 0.5) + dn2 * 0.4);
      vec2 foamBumpW = foamBump.x * wd + foamBump.y * wp;
      vec3 nF = normalize(n + vec3(foamBumpW.x, 0.0, foamBumpW.y) * 0.5 * bumpy * closeUp + vec3(0.0, 0.0, 0.0));

      vec3 V = normalize(cameraPosition - vWorld);
      float NdV = max(dot(n, V), 0.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);

      // body colour: sand -> turquoise -> deep blue with depth
      vec3 body = mix(uSand, uShallow, smoothstep(0.0, 3.0, depth));
      body = mix(body, uDeep, smoothstep(uDepthRange.x, uDepthRange.y, depth));
      // light scattering through crests
      float sss = pow(max(0.0, vCrest), 2.0) * max(0.0, dot(V, -uSunDir) * 0.5 + 0.5);
      body += uShallow * sss * 0.45;
      // wake crests standing up between eye and sun glow green-blue
      float wakeSss = smoothstep(0.0, 0.5, vSimH) * max(0.0, dot(V, -uSunDir) * 0.5 + 0.5);
      body += uShallow * wakeSss * 0.6;
      // aerated water under and around foam: a faint greenish-turquoise halo that
      // reaches past the white itself (thin foam / gaps show it most)
      float halo = clamp(foamAmt * 1.4, 0.0, 1.0) * (1.0 - 0.6 * foam);
      body = mix(body, uShallow * 1.5 * vec3(0.8, 1.15, 1.0) + vec3(0.03, 0.09, 0.07), halo * 0.55);
      body *= 0.55 + 0.45 * max(0.0, dot(n, uSunDir));
      // a boat slick is a touch darker and clearer: you see into the water
      body *= 1.0 - slick * 0.14;

      vec3 R = reflect(-V, n);
      R.y = abs(R.y);
      #ifdef USE_ENV
      vec3 refl = textureCubeUV(uEnv, R, 0.04 + churn * 0.25 * (1.0 - slick)).rgb * uEnvStrength;
      #else
      vec3 refl = skyColor(R);
      #endif
      float reflK = 0.85;
      if (uReflOn > 0.5) {
        // mirror image of the canyon, rippled by the surface normals (less
        // distortion far away, where the ripples are sub-pixel; calmer in a slick)
        vec4 rc = uReflMat * vec4(vWorld.x, uReflLevel, vWorld.z, 1.0);
        float wob = (0.04 + churn * 0.06) * mix(1.0, 0.35, smoothstep(20.0, 250.0, vDist)) * (1.0 - slick * SLICK_WOBBLE);
        vec2 ruv = rc.xy / rc.w + (n.xz - vNormal.xz * 0.5) * wob;
        vec3 pm = texture2D(uRefl, clamp(ruv, vec2(0.001), vec2(0.999))).rgb;
        // soft-clip the bright hazy sky so it mirrors as sky, not a white sheet
        float lum = dot(pm, vec3(0.3, 0.5, 0.2));
        pm *= uReflStrength / (1.0 + max(0.0, lum * uReflStrength - 0.55) * 1.6);
        refl = mix(refl, pm, 1.0 - churn * 0.5);
        reflK = 0.82;
      }
      // slick reads as a mirror streak: fresnel pushed up a little
      float fres = clamp(fresnel + slick * 0.12 * (1.0 - fresnel), 0.0, 1.0);
      vec3 col = mix(body, refl, fres * reflK);

      // sun glint: broad lobe from the smooth normal, plus sparkle from a
      // sharp micro-ripple layer that breaks the reflection into tiny highlights
      vec3 H = normalize(uSunDir + V);
      float nh = max(dot(n, H), 0.0);
      float spec = pow(nh, 380.0) * 2.2 + pow(nh, 60.0) * 0.08;
      vec4 r4 = texture2D(uRipple, pw * 1.7 + vec2(uTime * 0.09, uTime * 0.05));
      vec4 r5 = texture2D(uRipple, pw * 0.83 + vec2(-uTime * 0.05, uTime * 0.07));
      vec2 gm = (r4.xy * 2.0 - 1.0) * 0.55 + (r5.xy * 2.0 - 1.0) * 0.35;
      vec2 gmW = gm.x * wd + gm.y * wp;
      float glitterAtt = (1.0 - smoothstep(60.0, 420.0, vDist)) * (1.0 - slick * 0.85);
      vec3 nG = normalize(n + vec3(gmW.x, 0.0, gmW.y) * 0.5 * glitterAtt);
      float ngh = max(dot(nG, H), 0.0);
      float lobe = pow(nh, 14.0);
      spec += pow(ngh, 1400.0) * 16.0 * (0.15 + lobe) * glitterAtt;
      col += uSunColor * spec;

      // neon reflections: streak the top-down light map away from the camera,
      // wobbled by the ripples
      if (uLight.y > 0.0) {
        vec2 away = normalize(p - cameraPosition.xz + vec2(1e-4));
        vec3 neon = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          float d = float(i) * 2.6;
          vec2 q = p + away * d + n.xz * (5.0 + d * 0.6);
          neon += texture2D(uLightMap, (q + uLight.x) / (2.0 * uLight.x)).rgb * (1.0 - float(i) * 0.12);
        }
        col += neon * uLight.y * (0.15 + fresnel);
      }

      // foam is lit, not flat white: sun + sky + a little wrap, bump-shaded,
      // and slightly translucent so the turquoise halo shows through thin lace
      float nl = max(0.0, dot(nF, uSunDir));
      float nlw = max(0.0, dot(nF, uSunDir) * 0.5 + 0.5);
      vec3 foamCol = vec3(0.95, 0.98, 1.0) * (0.62 + 0.55 * nl + 0.2 * nlw) + skyColor(vec3(0.0, 1.0, 0.0)) * 0.15;
      foamCol = mix(foamCol, foamCol * vec3(0.86, 1.0, 0.97) + uShallow * 0.12, (1.0 - dense) * 0.6); // thin foam is tinted by the water under it
      foamCol += uSunColor * pow(max(dot(nF, H), 0.0), 24.0) * 0.05 * dense;
      float foamMix = foam * mix(0.82, 0.95, dense);
      col = mix(col, foamCol, foamMix);

      // clear in the shallows (the sand and caustics show through), closing
      // up to a deep opaque blue
      float alpha = mix(0.12, 0.97, smoothstep(0.0, uDepthRange.z, depth));
      alpha *= 1.0 - slick * 0.12 * (1.0 - foam);
      alpha = max(alpha, foam);
      alpha = max(alpha, fres);

      float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
      col = mix(col, uFogColor, fogF);
      alpha = mix(alpha, 1.0, fogF);
      gl_FragColor = vec4(col, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    defines: cubeUVDefines(opts.env),
    transparent: true, depthWrite: true,
  });
  const mesh = new THREE.Mesh(makeWaterGeometry(), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  return {
    mesh, uniforms,
    update(time, camera) {
      uniforms.uTime.value = time;
      // snap so vertices don't swim (centre spacing ~0.9m)
      const snap = 4;
      mesh.position.set(Math.round(camera.position.x / snap) * snap, 0, Math.round(camera.position.z / snap) * snap);
    },
  };
}
