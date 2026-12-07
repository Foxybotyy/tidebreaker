// Desert atmosphere effects for the Sunset Canyon map.
//
// WIRING (main.js), all optional and independent:
//
//   import { createDesertDust, createHeatShimmerPass } from './render/desertFx.js';
//
//   1. Dust / wisps / haze (build per level, canyon only):
//        const dust = map.style === 'canyon' ? createDesertDust(world) : null;
//        if (dust) group.add(dust.group);          // next to canyon.group in the level build
//        level = { ..., dust };                    // keep it with the level so it is disposed with `group`
//      every frame, next to level.canyon?.update(...):
//        level.dust?.update(dt, camera.position, world.time);
//      (optional, once after renderer/camera exist or on resize/fov change, makes the mote
//       size correct at any resolution:  dust.setViewport(renderer.domElement.height, camera.fov);)
//
//   2. Heat shimmer (one ShaderPass, built once at startup):
//        const shimmer = createHeatShimmerPass();
//      Insert it in the composer AFTER the bloom pass and BEFORE the OutputPass:
//        composer.addPass(renderPass); composer.addPass(bloom);
//        composer.addPass(shimmer);               // <--- here
//        composer.addPass(outputPass); composer.addPass(gradePass);
//      per level: shimmer.enabled = map.style === 'canyon';
//      every frame:  shimmer.uniforms.uTime.value = performance.now() / 1000;  (or world.time)
//      optional (keeps the distortion band glued to the horizon when the camera pitches):
//        // pitch = camera elevation angle in radians, positive when looking up
//        shimmer.uniforms.uHorizon.value = 0.5 - Math.tan(pitch) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
//      Strength: shimmer.uniforms.uStrength.value (default 0.0011 = ~1-2 px at 1080p; 0 disables).
//
// Everything is GPU-animated (vertex shaders), so the per-frame CPU cost is a few uniform writes.

import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mulberry32 } from '../core/noise.js';

// --- tunables ---------------------------------------------------------------
const MOTES = 700; // dust motes in the box around the camera
const MOTE_BOX = new THREE.Vector3(70, 32, 70);
const WISP_SOURCES = 18; // rim-edge spots that shed wind-blown sand
const WISP_PER_SOURCE = 36;
const HAZE_LAYERS = [ // [height above the river m, max opacity]
  [2.5, 0.10], [14, 0.07], [34, 0.06], [62, 0.05],
];
const WIND = new THREE.Vector3(Math.cos(0.35), 0, Math.sin(0.35)); // matches canyon.js sand ripples
const HAZE_COLOR = new THREE.Color('#e9b27c');
const MOTE_COLOR = new THREE.Color('#ffdcae');
const SAND_COLOR = new THREE.Color('#e3b887');

function sunDirOf(map) {
  const s = map.sun || { elevation: 15, azimuth: 235 };
  return new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - s.elevation), THREE.MathUtils.degToRad(s.azimuth));
}

export function createDesertDust(world) {
  const map = world.map, terrain = world.terrain, track = world.track;
  const rand = mulberry32(777);
  const group = new THREE.Group();
  const sun = sunDirOf(map);
  const uTime = { value: 0 };
  const uCam = { value: new THREE.Vector3() };
  const uPx = { value: 900 };
  const uSun = { value: sun };
  const uWind = { value: WIND.clone() };

  // ---- (a) drifting motes, wrapped around the camera on the GPU ------------
  const mg = new THREE.BufferGeometry();
  const seed = new Float32Array(MOTES * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = rand();
  mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOTES * 3), 3));
  mg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  mg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); // never culled
  const motes = new THREE.Points(mg, new THREE.ShaderMaterial({
    uniforms: { uTime, uCam, uPx, uSun, uWind, uBox: { value: MOTE_BOX }, uColor: { value: MOTE_COLOR }, uSize: { value: 0.07 }, uOpacity: { value: 0.55 } },
    vertexShader: `
      uniform float uTime, uPx, uSize; uniform vec3 uCam, uSun, uWind, uBox;
      attribute vec4 aSeed; varying float vA;
      void main() {
        vec3 base = aSeed.xyz * uBox;
        vec3 drift = uWind * uTime * (0.35 + aSeed.w * 0.6)
          + vec3(sin(uTime * 0.31 + aSeed.w * 20.0), cos(uTime * 0.23 + aSeed.x * 20.0) * 0.5, sin(uTime * 0.27 + aSeed.y * 20.0)) * 1.2;
        vec3 rel = mod(base + drift - uCam + uBox * 0.5, uBox) - uBox * 0.5;
        vec3 wp = uCam + rel;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        float fade = smoothstep(uBox.x * 0.5, uBox.x * 0.3, length(rel.xz)) * smoothstep(uBox.y * 0.5, uBox.y * 0.3, abs(rel.y));
        vec3 vd = normalize(rel);
        float glow = pow(max(dot(vd, uSun), 0.0), 3.0); // forward-scatter: brighter looking into the sun
        float tw = 0.55 + 0.45 * sin(uTime * (1.0 + aSeed.z * 3.0) + aSeed.w * 50.0);
        vA = fade * (0.2 + 0.8 * glow) * tw;
        gl_PointSize = clamp(uSize * (0.6 + aSeed.z) * uPx / max(0.5, -mv.z), 1.0, 14.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, d) * vA * uOpacity;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  motes.frustumCulled = false;
  motes.renderOrder = 8;
  group.add(motes);

  // ---- wind-blown sand wisps streaming off the rim edges -------------------
  const origins = [];
  {
    const hw = map.track.halfWidth, P = {};
    const plateau = map.plateau;
    for (let tries = 0; tries < 600 && origins.length < WISP_SOURCES; tries++) {
      track.at(rand(), P);
      const side = rand() < 0.5 ? -1 : 1;
      // walk out from the channel until we reach the cliff top (plateau height)
      let d = hw + 14, found = -1;
      for (; d < hw + 70; d += 1) {
        if (terrain.heightAt(P.x + P.nx * side * d, P.z + P.nz * side * d) > plateau - 3) { found = d; break; }
      }
      if (found < 0) continue;
      const x = P.x + P.nx * side * found, z = P.z + P.nz * side * found;
      origins.push([x, terrain.heightAt(x, z) + 0.2, z]);
    }
  }
  const NW = origins.length * WISP_PER_SOURCE;
  const wOrg = new Float32Array(NW * 3), wSeed = new Float32Array(NW * 4);
  for (let i = 0; i < origins.length; i++) {
    const gust = rand();
    for (let k = 0; k < WISP_PER_SOURCE; k++) {
      const j = i * WISP_PER_SOURCE + k;
      wOrg.set(origins[i], j * 3);
      wSeed[j * 4] = rand(); // phase offset along the stream
      wSeed[j * 4 + 1] = rand(); // lateral spread
      wSeed[j * 4 + 2] = rand(); // size
      wSeed[j * 4 + 3] = gust; // per-source gust timing
    }
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.BufferAttribute(wOrg, 3));
  wg.setAttribute('aSeed', new THREE.BufferAttribute(wSeed, 4));
  wg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const wisps = new THREE.Points(wg, new THREE.ShaderMaterial({
    uniforms: { uTime, uCam, uPx, uSun, uWind, uColor: { value: SAND_COLOR }, uOpacity: { value: 0.3 } },
    vertexShader: `
      uniform float uTime, uPx; uniform vec3 uCam, uSun, uWind;
      attribute vec4 aSeed; varying float vA;
      void main() {
        float T = 9.0 + aSeed.z * 4.0;
        float ph = fract(uTime / T + aSeed.x);
        vec3 side = vec3(-uWind.z, 0.0, uWind.x);
        vec3 wp = position + uWind * ph * T * 3.2
          + side * ((aSeed.y - 0.5) * (2.0 + ph * 14.0) + sin(ph * 9.0 + aSeed.x * 30.0) * 1.2)
          + vec3(0.0, ph * 5.0 + sin(ph * 6.0 + aSeed.y * 20.0) * 0.6 - ph * ph * 3.0, 0.0);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        float gust = smoothstep(0.35, 0.8, sin(uTime * 0.13 + aSeed.w * 40.0) * 0.5 + 0.5);
        float dist = length(wp - uCam);
        float life = pow(sin(3.14159 * ph), 1.5);
        float lit = 0.6 + 0.4 * pow(max(dot(normalize(wp - uCam), uSun), 0.0), 2.0);
        vA = life * gust * lit * smoothstep(420.0, 120.0, dist);
        gl_PointSize = clamp((2.0 + ph * 9.0) * (0.6 + aSeed.z) * uPx / max(1.0, -mv.z), 1.0, 160.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.0, d); a *= a * vA * uOpacity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
    transparent: true, depthWrite: false, fog: false,
  }));
  wisps.frustumCulled = false;
  wisps.renderOrder = 7;
  if (NW > 0) group.add(wisps);

  // ---- distant warm haze layers lying in the gorge -------------------------
  const hazeGeo = new THREE.PlaneGeometry(2600, 2600, 1, 1).rotateX(-Math.PI / 2);
  const hazes = [];
  for (const [y, op] of HAZE_LAYERS) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime, uCam, uSun, uColor: { value: HAZE_COLOR }, uOpacity: { value: op }, uY: { value: y } },
      vertexShader: `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        uniform float uTime, uOpacity, uY; uniform vec3 uCam, uSun, uColor; varying vec3 vW;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 q = vW.xz * 0.0045 + vec2(uTime * 0.004, uTime * 0.0025);
          float n = vn(q) * 0.6 + vn(q * 2.3 + 7.0) * 0.4;
          float dist = length(vW.xz - uCam.xz);
          float rad = smoothstep(90.0, 520.0, dist) * (1.0 - smoothstep(850.0, 1250.0, dist)); // fades near the eye and at the sheet's edge
          float vert = smoothstep(0.0, 14.0, abs(uCam.y - uY)); // no flat sheet when the camera is inside it
          vec3 vd = normalize(vW - uCam);
          float glow = 0.65 + 0.7 * pow(max(dot(vd, uSun), 0.0), 3.0);
          float a = uOpacity * (0.45 + 0.9 * n) * rad * vert * glow;
          gl_FragColor = vec4(uColor * (0.9 + 0.5 * glow), clamp(a, 0.0, 0.5));
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const m = new THREE.Mesh(hazeGeo, mat);
    m.position.y = y;
    m.frustumCulled = false;
    m.renderOrder = 6;
    hazes.push(m);
    group.add(m);
  }

  return {
    group,
    // optional: keep mote/wisp point sizes right for the actual render size and fov
    setViewport(heightPx, fovDeg) {
      uPx.value = heightPx * 0.5 / Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
    },
    update(dt, camPos, time) {
      uTime.value = time;
      uCam.value.copy(camPos);
      for (const h of hazes) { h.position.x = camPos.x; h.position.z = camPos.z; }
    },
  };
}

// Subtle heat-haze: horizontal wobble confined to a band just under the horizon
// (far distance over hot rock), none in the sky or in the near foreground.
export function createHeatShimmerPass() {
  return new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uStrength: { value: 0.0011 },
      uHorizon: { value: 0.5 }, // screen-space (0 bottom .. 1 top) height of the horizon line
      uBand: { value: 0.16 }, // how far below the horizon the effect reaches
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform float uTime, uStrength, uHorizon, uBand; varying vec2 vUv;
      void main() {
        float below = uHorizon - vUv.y;
        // peaks just under the horizon, fades to nothing in the sky and toward the foreground
        float w = smoothstep(-0.015, 0.02, below) * (1.0 - smoothstep(0.0, uBand, below));
        w *= 0.35 + 0.65 * (1.0 - smoothstep(0.0, uBand, below)); // a little stronger right at the horizon
        vec2 off = vec2(0.0);
        if (w > 0.001 && uStrength > 0.0) {
          float t = uTime;
          float a = sin(vUv.y * 420.0 + t * 2.7 + sin(vUv.x * 9.0 + t * 0.6) * 2.0);
          float b = sin(vUv.y * 190.0 - t * 1.9 + vUv.x * 23.0);
          off.x = (a * 0.6 + b * 0.4) * uStrength * w;
          off.y = sin(vUv.x * 130.0 + t * 1.5) * uStrength * 0.25 * w;
        }
        gl_FragColor = texture2D(tDiffuse, clamp(vUv + off, 0.001, 0.999));
      }`,
  });
}
