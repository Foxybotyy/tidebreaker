import * as THREE from 'three';
import { FX_TINT, FX_SUN } from './effects.js';

// ---------------------------------------------------------------------------
// Water-borne explosion (mine / torpedo hit): HDR flash + point light, a
// noise-shaded fireball that cools into sooty smoke, a big white water plume
// with falling spray, debris with spark trails, a rising wind-drifting smoke
// column, an expanding shock/foam ring and a hard kick to the water sim.
// Everything is pooled: two instanced billboard meshes, one debris mesh, two
// fixed point lights; nothing is allocated or compiled per explosion.
// ---------------------------------------------------------------------------
const MAXP = 600;   // billboard puffs
const MAXD = 80;    // debris chunks
const MAXR = 12;    // rings
const MAXE = 8;     // simultaneous explosions (ripple scheduling)
const WIND = new THREE.Vector2(2.6, 1.0);

const rr = (a, b) => a + Math.random() * (b - a);
const SPRAY = new THREE.Color(0.93, 0.97, 1.0);
const MISTC = new THREE.Color(0.88, 0.93, 0.97);
const SPARK = new THREE.Color(14, 5.2, 1.0);
const FLAME = new THREE.Color(6.5, 2.2, 0.35);
const FLAME2 = new THREE.Color(9, 4.5, 1.1);
const SOOT = new THREE.Color(0.05, 0.048, 0.045);
const SPARK2 = new THREE.Color(9, 3.2, 0.6);
const TRAIL = new THREE.Color(0.3, 0.3, 0.3);

const NOISE_GLSL = /* glsl */ `
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }
`;

const NOISE3_GLSL = /* glsl */ `
  float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vn3(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm3(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vn3(p); p = p * 2.07 + vec3(11.3, 5.1, 7.7); a *= 0.5; } return s; }
`;

function puffMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSunV: { value: new THREE.Vector3(0, 1, 0) }, uTint: FX_TINT, uCamRot: { value: new THREE.Matrix3() }, uHeat: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec4 aPos;   // xyz centre, w size
      attribute vec4 aData;  // t (0..1 age), seed, kind, alpha
      varying vec2 vUv; varying float vT; varying float vSeed; varying float vKind; varying float vA;
      void main() {
        vUv = uv; vT = aData.x; vSeed = aData.y; vKind = aData.z;
        vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
        float ang = aData.y * 6.2831 + aData.x * (aData.y - 0.5) * 1.6;
        float c = cos(ang), s = sin(ang);
        vec2 q = position.xy * aPos.w;
        mv.xy += vec2(c * q.x - s * q.y, s * q.x + c * q.y);
        // keep the quad in front of big puffs so they don't clip: push toward camera a little
        mv.z += aPos.w * 0.35;
        vA = aData.w * smoothstep(1.5, 7.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vT; varying float vSeed; varying float vKind; varying float vA;
      uniform vec3 uSunV; uniform vec3 uTint; uniform mat3 uCamRot; uniform float uHeat;
      ${NOISE_GLSL}
      ${NOISE3_GLSL}
      vec3 fireRamp(float h) {
        vec3 c = mix(vec3(0.0), vec3(0.9, 0.1, 0.02), smoothstep(0.0, 0.2, h));
        c = mix(c, vec3(3.2, 0.95, 0.12), smoothstep(0.2, 0.5, h));
        c = mix(c, vec3(7.0, 3.6, 0.9), smoothstep(0.5, 0.8, h));
        c = mix(c, vec3(16.0, 12.0, 7.5), smoothstep(0.85, 1.25, h));
        return c;
      }
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float r = sqrt(r2);
        float t = vT;
        if (vKind > 2.5) { // flash
          float edge = (1.0 - r2) * (1.0 - r2);
          float g = exp(-r2 * 3.2) * edge;
          float core = exp(-r2 * 14.0) * edge;
          vec3 col = vec3(18.0, 12.0, 6.0) * g + vec3(30.0) * core;
          gl_FragColor = vec4(col * vA * uHeat, 0.0);
          #include <colorspace_fragment>
          return;
        }
        if (vKind < 0.5 || vKind > 1.5) {
          // ---- raymarched noise volume inside the camera-facing quad ----
          bool smk = vKind > 1.5;
          float half_ = sqrt(max(0.0, 1.0 - r2));
          const int N = 7;
          float stepL = 2.0 * half_ / float(N);
          float jit = h21(gl_FragCoord.xy + vSeed * 91.0);
          vec3 off = vec3(vSeed * 37.0, vSeed * 11.0, vSeed * 23.0);
          float trans = 1.0, hotW = 0.0; vec3 acc = vec3(0.0);
          float heat0 = smk ? 0.5 : 1.15;
          float heatT = clamp(1.0 - t * (smk ? 3.0 : 1.35), 0.0, 1.0) * heat0;
          float erode = 0.65 + 0.8 * t;
          for (int i = 0; i < N; i++) {
            vec3 vp = vec3(p, half_ - (float(i) + jit) * stepL);
            float rr_ = length(vp);
            vec3 wq = uCamRot * vp * (smk ? 3.1 : 2.5) + off + vec3(0.0, -t * (smk ? 0.5 : 1.5), 0.0);
            float n = fbm3(wq);
            float core = 1.0 - rr_;
            float dens = smk
              // billowy cauliflower edges; the core empties out as the smoke disperses
              ? smoothstep(0.0, 0.5, core * (1.0 - 0.4 * t) + (n - 0.5) * erode * 2.4 - 0.2 * t)
              : smoothstep(0.0, 0.55, core * 1.0 + (n - 0.5) * erode * 1.9 - 0.1 * t);
            if (dens < 0.003) continue;
            float temp = heatT * (0.3 + 0.95 * n) * (0.25 + core * 1.1);
            float hotMix = smoothstep(0.05, 0.25, temp);
            // self shadow: one cheap tap towards the sun
            float sh = vn3(uCamRot * (vp + uSunV * 0.45) * 2.5 + off + vec3(0.0, -t * 0.5, 0.0));
            float occl = exp(-clamp(sh * 1.2 + (1.0 - rr_) * 0.5 - 0.1, 0.0, 1.5) * 1.1);
            // fresh soot is near black; aged, dispersed smoke turns a lighter brown-grey,
            // with per-puff variation so overlapping puffs stay readable
            vec3 alb = smk ? vec3(mix(0.045, 0.3, pow(t, 0.7))) * (0.8 + 0.4 * fract(vSeed * 7.31)) * vec3(1.0, 0.97, 0.93)
                           : vec3(mix(0.03, 0.14, t));
            float sunF = clamp(dot(normalize(vp + 1e-4), uSunV) * 0.5 + 0.5, 0.0, 1.0);
            vec3 lit = vec3(0.28, 0.33, 0.43) * (0.6 + 0.4 * uSunV.y) + vec3(1.4, 1.22, 1.0) * occl * (0.4 + 0.6 * sunF) * (smk ? 0.75 + 0.5 * sunF : 1.0);
            vec3 smoke = alb * lit * uTint;
            vec3 samp = mix(smoke, fireRamp(temp), hotMix);
            float a = 1.0 - exp(-dens * stepL * (smk ? 3.6 * (1.0 - 0.5 * t) : 3.0));
            acc += trans * a * samp;
            hotW += trans * a * hotMix;
            trans *= 1.0 - a;
          }
          float cov = 1.0 - trans;
          if (cov < 0.004) discard;
          float hotAvg = hotW / max(cov, 1e-3);
          gl_FragColor = vec4(acc * vA * mix(1.0, uHeat, hotAvg), cov * vA * (1.0 - 0.75 * hotAvg));
          #include <colorspace_fragment>
          return;
        }
        vec2 q = p * 1.45 + vSeed * 31.7;
        float w = fbm(q + vec2(0.0, -t * 1.4));
        float w2 = fbm(q * 2.1 - w * 1.4 + vec2(t * 0.7, 0.0));
        float cell = w * 0.6 + w2 * 0.4;
        float erode = 0.75 + 0.6 * t;
        float body = 1.0 - smoothstep(0.3, 1.0, r + (cell - 0.5) * erode);
        // fake volume lighting from the sun
        vec3 n = vec3(p, sqrt(max(0.0, 1.0 - r2)));
        n.xy += (vec2(w, w2) - 0.5) * 0.9;
        n = normalize(n);
        float d = clamp(dot(n, uSunV) * 0.6 + 0.4, 0.0, 1.0);
        vec3 lit = vec3(0.30, 0.37, 0.48) * (0.7 + 0.3 * n.y) + vec3(1.35, 1.2, 1.02) * d * (0.55 + 0.7 * cell);
        vec3 col; float a;
        if (vKind > 0.5 && vKind < 1.5) {      // water / mist: bright white, soft blue shadows
          vec3 alb = vec3(0.93, 0.97, 1.0);
          col = alb * lit * uTint * 0.95;
          a = pow(body, 1.1) * 0.9 * vA;
          gl_FragColor = vec4(col * a, a);
        } else {                                // fire / smoke
          float heat0 = vKind > 1.5 ? 0.42 : 1.0;
          float h = heat0 * clamp(1.0 - t * (vKind > 1.5 ? 3.2 : 1.55), 0.0, 1.0) * (0.45 + cell * 1.0) * (1.2 - r * 0.8);
          vec3 alb = vKind > 1.5 ? vec3(mix(0.11, 0.55, sqrt(t))) : vec3(mix(0.035, 0.16, t));
          vec3 smoke = alb * lit * uTint;
          float hotMix = smoothstep(0.04, 0.22, h);
          col = mix(smoke, fireRamp(h), hotMix);
          a = pow(body, 1.15) * vA;
          gl_FragColor = vec4(col * a, a * (1.0 - 0.8 * smoothstep(0.12, 0.6, h)));
        }
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}

function ringMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTint: FX_TINT },
    vertexShader: /* glsl */ `
      attribute vec4 aPos;   // xyz centre, w max radius
      attribute vec4 aData;  // t, seed, kind, alpha
      varying vec2 vUv; varying vec4 vD;
      void main() {
        vUv = uv; vD = aData;
        vec3 wp = aPos.xyz + vec3(position.x, 0.0, -position.y) * aPos.w * 2.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec4 vD; uniform vec3 uTint;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float d = length(p);
        if (d > 1.0) discard;
        float t = vD.x;
        float R = 1.0 - pow(1.0 - t, 2.4);
        R = max(R, 0.02);
        float ang = atan(p.y, p.x);
        float n = fbm(vec2(ang * 3.0 + vD.y * 20.0, d * 22.0) + vD.y * 7.0);
        float a;
        if (vD.z < 0.5) {  // thin bright shock front
          float w = 0.028 + 0.03 * t;
          a = exp(-pow((d - R) / w, 2.0)) * (1.0 - t) * (0.55 + 0.6 * n);
          a *= 0.85;
        } else {           // churned foam disc trailing the front
          float inner = R * (0.55 - 0.3 * t);
          float band = smoothstep(inner, R * 0.92, d) * (1.0 - smoothstep(R * 0.92, R, d));
          float fade = 1.0 - smoothstep(0.35, 1.0, t);
          float broken = smoothstep(0.38 + 0.5 * t, 0.75 + 0.35 * t, n + 0.25 * band);
          a = band * broken * fade * 0.9;
        }
        a *= vD.w;
        gl_FragColor = vec4(vec3(0.96, 0.98, 1.0) * uTint * 1.05, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    side: THREE.DoubleSide,
  });
}

function debrisMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSun: FX_SUN, uTint: FX_TINT },
    vertexShader: /* glsl */ `
      attribute float aHeat;
      varying vec3 vN; varying vec3 vC; varying float vH; varying vec3 vP; varying vec3 vV;
      void main() {
        vC = instanceColor; vH = aHeat; vP = position;
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN; varying vec3 vC; varying float vH; varying vec3 vP; varying vec3 vV; uniform vec3 uSun; uniform vec3 uTint;
      void main() {
        vec3 n = normalize(vN);
        float d = max(dot(n, uSun), 0.0);
        vec3 col = vC * (vec3(0.3, 0.34, 0.4) + vec3(1.5, 1.35, 1.2) * d) * uTint;
        // glowing cracks / edges: rim-weighted, blotchy, cooling with age
        float rim = pow(1.0 - abs(dot(n, normalize(vV))), 1.6);
        float blot = 0.5 + 0.5 * sin(vP.x * 11.0 + sin(vP.y * 9.0) * 2.0 + vP.z * 13.0);
        col += vec3(9.0, 2.6, 0.45) * vH * (0.15 + 0.85 * rim * (0.4 + 0.9 * blot));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// irregular chunk: a faceted icosphere with jittered vertices (shared by position so it stays closed)
function chunkGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.attributes.position, map = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = pos.getX(i).toFixed(3) + ',' + pos.getY(i).toFixed(3) + ',' + pos.getZ(i).toFixed(3);
    let j = map.get(k);
    if (!j) { const f = 0.6 + Math.random() * 0.75; j = [f, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.25]; map.set(k, j); }
    pos.setXYZ(i, pos.getX(i) * j[0] + j[1] * 0.5, pos.getY(i) * j[0], pos.getZ(i) * j[0] + j[2] * 0.5);
  }
  g.computeVertexNormals();
  return g;
}

function instancedQuad(max, flat) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('uv', base.attributes.uv);
  const aPos = new Float32Array(max * 4), aData = new Float32Array(max * 4);
  g.setAttribute('aPos', new THREE.InstancedBufferAttribute(aPos, 4).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aData', new THREE.InstancedBufferAttribute(aData, 4).setUsage(THREE.DynamicDrawUsage));
  g.instanceCount = 0;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return { g, aPos, aData };
}

export class ExplosionFx {
  // fx: the shared Particles pool; opts.waterSim for ripples
  constructor(scene, fx, opts = {}) {
    this.scene = scene;
    this.fx = fx;
    this.waterSim = opts.waterSim || null;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    scene.add(this.group);

    // ---- puffs (fireball, smoke, water plume, flash)
    const P = instancedQuad(MAXP);
    this.pg = P.g; this.pPos = P.aPos; this.pData = P.aData;
    this.puffMat = puffMaterial();
    this.puffMesh = new THREE.Mesh(P.g, this.puffMat);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 4;
    this.group.add(this.puffMesh);
    const N = MAXP;
    this.p = {
      x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N),
      vx: new Float32Array(N), vy: new Float32Array(N), vz: new Float32Array(N),
      size: new Float32Array(N), grow: new Float32Array(N), age: new Float32Array(N), life: new Float32Array(N),
      kind: new Float32Array(N), seed: new Float32Array(N), alpha: new Float32Array(N),
      drag: new Float32Array(N), grav: new Float32Array(N), wind: new Float32Array(N), wy: new Float32Array(N),
      on: new Uint8Array(N),
    };
    this.pCur = 0;
    this.order = [];
    this.depth = new Float32Array(N);

    // ---- rings
    const R = instancedQuad(MAXR);
    this.rg = R.g; this.rPos = R.aPos; this.rData = R.aData;
    this.ringMesh = new THREE.Mesh(R.g, ringMaterial());
    this.ringMesh.frustumCulled = false;
    this.ringMesh.renderOrder = 2;
    this.group.add(this.ringMesh);
    this.r = { x: new Float32Array(MAXR), y: new Float32Array(MAXR), z: new Float32Array(MAXR), rad: new Float32Array(MAXR), age: new Float32Array(MAXR), life: new Float32Array(MAXR), kind: new Float32Array(MAXR), seed: new Float32Array(MAXR), alpha: new Float32Array(MAXR), on: new Uint8Array(MAXR) };
    this.rCur = 0;

    // ---- debris
    const geo = chunkGeometry();
    this.dHeat = new Float32Array(MAXD);
    geo.setAttribute('aHeat', new THREE.InstancedBufferAttribute(this.dHeat, 1).setUsage(THREE.DynamicDrawUsage));
    this.debris = new THREE.InstancedMesh(geo, debrisMaterial(), MAXD);
    this.debris.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXD * 3), 3);
    this.debris.count = 0;
    this.debris.frustumCulled = false;
    this.group.add(this.debris);
    this.d = {
      x: new Float32Array(MAXD), y: new Float32Array(MAXD), z: new Float32Array(MAXD),
      vx: new Float32Array(MAXD), vy: new Float32Array(MAXD), vz: new Float32Array(MAXD),
      ax: new Float32Array(MAXD), ay: new Float32Array(MAXD), az: new Float32Array(MAXD),
      sx: new Float32Array(MAXD), sy: new Float32Array(MAXD), sz: new Float32Array(MAXD),
      wx: new Float32Array(MAXD), wy: new Float32Array(MAXD), wz: new Float32Array(MAXD),
      age: new Float32Array(MAXD), on: new Uint8Array(MAXD), hot: new Float32Array(MAXD), fl: new Float32Array(MAXD),
    };
    this.dCur = 0;
    this._m = new THREE.Object3D();
    this._e = new THREE.Euler();
    this._col = new THREE.Color();

    // ---- lights: always in the scene (constant light count => no shader recompiles)
    this.lights = [0, 1].map(() => {
      const l = new THREE.PointLight(0xffa24a, 0, 150, 2);
      l.userData.age = 99;
      scene.add(l);
      return l;
    });
    this.lightCur = 0;

    // ---- explosions awaiting scheduled work (ripples, delayed bursts)
    this.events = [];
    this._fwd = new THREE.Vector3();
    this._sunV = new THREE.Vector3();
  }

  // Compile everything once so the first blast doesn't hitch.
  prewarm(renderer, camera) {
    this.puffMesh.visible = this.ringMesh.visible = this.debris.visible = true;
    this.pg.instanceCount = 1; this.rg.instanceCount = 1; this.debris.count = 1;
    try { renderer.compile(this.group, camera, this.scene); } catch (e) { /* ignore */ }
    this.pg.instanceCount = 0; this.rg.instanceCount = 0; this.debris.count = 0;
  }

  clear() {
    this.p.on.fill(0); this.r.on.fill(0); this.d.on.fill(0); this.events.length = 0;
    for (const l of this.lights) { l.intensity = 0; l.userData.age = 99; }
    this.pg.instanceCount = 0; this.rg.instanceCount = 0; this.debris.count = 0;
  }

  _puff(kind, x, y, z, vx, vy, vz, size, grow, life, delay, alpha, drag, grav, wind = 0, wy = 0) {
    const i = this.pCur; this.pCur = (i + 1) % MAXP;
    const p = this.p;
    p.x[i] = x; p.y[i] = y; p.z[i] = z; p.vx[i] = vx; p.vy[i] = vy; p.vz[i] = vz;
    p.size[i] = size; p.grow[i] = grow; p.age[i] = -delay; p.life[i] = life; p.kind[i] = kind;
    p.seed[i] = Math.random(); p.alpha[i] = alpha; p.drag[i] = drag; p.grav[i] = grav; p.wind[i] = wind; p.wy[i] = wy; p.on[i] = 1;
  }

  _ring(x, y, z, rad, life, kind, alpha) {
    const i = this.rCur; this.rCur = (i + 1) % MAXR;
    const r = this.r;
    r.x[i] = x; r.y[i] = y; r.z[i] = z; r.rad[i] = rad; r.age[i] = 0; r.life[i] = life; r.kind[i] = kind; r.seed[i] = Math.random(); r.alpha[i] = alpha; r.on[i] = 1;
  }

  _debris(x, y, z, vx, vy, vz) {
    const i = this.dCur; this.dCur = (i + 1) % MAXD;
    const d = this.d;
    d.x[i] = x; d.y[i] = y; d.z[i] = z; d.vx[i] = vx; d.vy[i] = vy; d.vz[i] = vz;
    d.ax[i] = rr(0, 6.28); d.ay[i] = rr(0, 6.28); d.az[i] = rr(0, 6.28);
    const s = rr(0.14, 0.6) * (Math.random() < 0.15 ? 1.7 : 1);
    d.sx[i] = s * rr(0.6, 1.8); d.sy[i] = s * rr(0.3, 1.1); d.sz[i] = s * rr(0.6, 1.5);
    d.wx[i] = rr(-9, 9); d.wy[i] = rr(-9, 9); d.wz[i] = rr(-9, 9);
    d.age[i] = 0; d.hot[i] = rr(0.7, 1.5); d.fl[i] = -1; d.on[i] = 1; this._dDirty = true;
    const pick = Math.random();
    // charred hull fibreglass, white gelcoat, rust metal
    if (pick < 0.45) this._col.setRGB(0.03, 0.028, 0.026); else if (pick < 0.75) this._col.setRGB(0.3, 0.3, 0.29); else this._col.setRGB(0.16, 0.07, 0.03);
    this.debris.setColorAt(i, this._col);
    this.debris.instanceColor.needsUpdate = true;
  }

  // Trigger an explosion at world x,y,z (y is only a hint; the blast sits on the water).
  spawn(x, y, z, scale = 1) {
    const fx = this.fx;
    const wy = fx.waterHeight ? fx.waterHeight(x, z) : y;
    const s = scale * 1.45;

    // flash + light (HDR, pumps bloom)
    // flashSize / flashTime: trailer capture trims the flash (a close blast in slow
    // motion would otherwise white out the frame for seconds)
    const fs = this.flashSize ?? 1, ft = this.flashTime ?? 1;
    this._puff(3, x, wy + 2.0, z, 0, 0, 0, 34 * s * fs, 0.45 * ft, 0.38 * ft, 0, 1, 0, 0);
    this._puff(3, x, wy + 2.5, z, 0, 0, 0, 15 * s * fs, 0.25 * ft, 0.2 * ft, 0, 1, 0, 0);
    const l = this.lights[this.lightCur]; this.lightCur = (this.lightCur + 1) % this.lights.length;
    l.position.set(x, wy + 5, z); l.userData.age = 0; l.userData.peak = 7000 * s * fs;

    // fireball core: a few huge hot lobes that swell and lift
    for (let i = 0; i < 6; i++) {
      const a = rr(0, 6.28), o = rr(0, 2.2);
      this._puff(0, x + Math.cos(a) * o, wy + rr(2.5, 5), z + Math.sin(a) * o,
        Math.cos(a) * rr(1, 4) * s, rr(3, 6) * s, Math.sin(a) * rr(1, 4) * s,
        rr(8, 11) * s, rr(1.5, 1.9), rr(1.5, 2.2), 0, 1, 1.2, -2.6, 0.3, wy);
    }
    // rolling lobes thrown up and out that curl upward (the mushroom)
    for (let i = 0; i < 14; i++) {
      const a = rr(0, 6.28), e = rr(0.35, 1.3), sp = rr(7, 14) * s;
      this._puff(0, x + Math.cos(a) * rr(0, 1.5), wy + rr(1.5, 3.5), z + Math.sin(a) * rr(0, 1.5),
        Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 3, Math.sin(a) * Math.cos(e) * sp,
        rr(5.5, 8.5) * s, rr(1.7, 2.3), rr(1.7, 2.8), rr(0, 0.3), rr(0.85, 1.0), 1.7, -3.2, 0.25, wy);
    }
    // cap: delayed ring of lobes rolling outward at the top of the column
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 6.28 + rr(-0.3, 0.3);
      this._puff(0, x + Math.cos(a) * 3, wy + rr(7, 11) * s, z + Math.sin(a) * 3,
        Math.cos(a) * rr(5, 9) * s, rr(3, 6), Math.sin(a) * rr(5, 9) * s,
        rr(7, 10) * s, rr(1.5, 2.0), rr(2.6, 3.8), rr(0.35, 0.9), 0.9, 1.1, -1.6, 0.3, wy);
    }
    // water column: stacked white billows thrown up, domed at the top, then falling back
    const NC = 22;
    for (let i = 0; i < NC; i++) {
      const f = i / (NC - 1);
      const out = (0.4 + f * f * 4.5) * s;
      const a = rr(0, 6.28);
      this._puff(1, x + Math.cos(a) * 0.6, wy + 0.3 + f * 0.8, z + Math.sin(a) * 0.6,
        Math.cos(a) * out, (9 + f * 13) * s * rr(0.9, 1.1), Math.sin(a) * out,
        (5.2 - f * 1.6) * s * rr(0.85, 1.2), rr(1.6, 2.1), rr(2.2, 3.2), f * 0.07, rr(0.85, 1.0), 0.25, 10.5, 0.15, wy);
    }
    // base surge: low wide cloud racing outwards across the water
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 6.28 + rr(-0.2, 0.2), sp = rr(7, 14) * s;
      this._puff(1, x + Math.cos(a) * 1.5, wy + rr(0.6, 1.4), z + Math.sin(a) * 1.5,
        Math.cos(a) * sp, rr(0.8, 3), Math.sin(a) * sp, rr(2.6, 4.2) * s, rr(2.2, 3), rr(1.6, 2.6), rr(0, 0.12), 0.55, 1.6, 0.5, 0.1, wy);
    }
    // thick black smoke column: rises 30+ m, drifts with the wind and lingers
    for (let i = 0; i < 38; i++) {
      const f = i / 37;
      const a = rr(0, 6.28), o = rr(0, 2.6), sp = rr(0.6, 3.2);
      this._puff(2, x + Math.cos(a) * o, wy + 3 + f * 5, z + Math.sin(a) * o,
        Math.cos(a) * sp, rr(8, 17) * (1 - f * 0.35), Math.sin(a) * sp,
        rr(4.5, 7.5) * s, rr(2.0, 3.0), rr(6.5, 10), 0.1 + f * 2.2, rr(0.75, 0.92), 0.33, -1.5, 0.3, wy);
    }

    // spray droplets thrown up and out
    for (let i = 0; i < 420; i++) {
      const a = rr(0, 6.28), up = Math.pow(Math.random(), 0.7);
      const out = rr(1.5, 9.5) * s * (1.2 - up * 0.7), vy = (8 + up * 22) * s;
      fx.emit(x + Math.cos(a) * rr(0, 1.5), wy + 0.2, z + Math.sin(a) * rr(0, 1.5), Math.cos(a) * out, vy, Math.sin(a) * out,
        { color: SPRAY, life: rr(1.5, 3.0), size: rr(0.08, 0.26), grow: 0.25, alpha: 0.75, gravity: 10, drag: 0.3 });
    }
    // heavy outward sheet (the collapsing dome rim)
    for (let i = 0; i < 160; i++) {
      const a = rr(0, 6.28), out = rr(8, 20) * s;
      fx.emit(x + Math.cos(a) * 2, wy + 0.4, z + Math.sin(a) * 2, Math.cos(a) * out, rr(3, 11) * s, Math.sin(a) * out,
        { color: SPRAY, life: rr(0.8, 1.6), size: rr(0.1, 0.3), grow: 0.3, alpha: 0.65, gravity: 10, drag: 0.5 });
    }
    // mist
    for (let i = 0; i < 26; i++) {
      const a = rr(0, 6.28), d = rr(0, 5);
      fx.emit(x + Math.cos(a) * d, wy + rr(0.5, 4), z + Math.sin(a) * d, Math.cos(a) * rr(1, 5), rr(2, 8), Math.sin(a) * rr(1, 5),
        { color: MISTC, life: rr(2, 3.6), size: rr(2.5, 5), grow: 2.8, alpha: 0.22, gravity: 0.6, drag: 1.1 });
    }
    // sparks
    for (let i = 0; i < 200; i++) {
      const a = rr(0, 6.28), e = rr(0.1, 1.4), sp = rr(8, 34) * s;
      fx.emit(x, wy + 1.2, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 3, Math.sin(a) * Math.cos(e) * sp,
        { color: i % 3 ? SPARK : SPARK2, life: rr(0.5, 1.3), size: rr(0.08, 0.16), grow: -0.03, alpha: 1, gravity: 6.5, drag: 0.2 });
    }

    // debris
    const nd = Math.round(30 * Math.min(1.5, s));
    for (let i = 0; i < nd; i++) {
      const a = rr(0, 6.28), sp = rr(6, 26) * s;
      this._debris(x + Math.cos(a), wy + 0.8, z + Math.sin(a), Math.cos(a) * sp, rr(11, 30) * s, Math.sin(a) * sp);
    }

    // shock ring + foam ring
    this._ring(x, wy + 0.22, z, 34 * s, 1.15, 0, 1);
    this._ring(x, wy + 0.2, z, 18 * s, 3.4, 1, 1);

    // water sim: slam in the middle, then rings of ripples racing outwards
    this.waterSim?.addRipple?.(x, z, 14, 3.4 * s);
    this.events.push({ x, z, age: 0, step: 0, s });
    if (this.events.length > MAXE) this.events.shift();
  }

  // Per-frame damage look for hit boats: black smoke + licking flames from the
  // stern while r.burn > 0, and a scorch value (r.scorch -> mesh uniform) that fades.
  updateDamage(racers, dt, camera) {
    const fx = this.fx;
    for (const r of racers) {
      const u = r.mesh?.userData?.scorch;
      if (r.scorch > 0) {
        r.scorch = Math.max(0, r.scorch - dt / 9);
        if (u) u.value = r.scorch * r.scorch * (3 - 2 * r.scorch);
      } else if (u && u.value) u.value = 0;
      if (!(r.burn > 0)) continue;
      r.burn -= dt;
      const b = r.boat;
      if (camera && b.pos.distanceToSquared(camera.position) > 260 * 260) continue;
      const k = Math.max(0, r.burn / (r.burnMax || 5.5));
      const half = r.mesh?.userData?.hull?.halfLen ?? 3.2;
      const sx = b.pos.x + b.fwd.x * (half - 0.5) + b.up.x * 0.55;
      const sy = b.pos.y + b.fwd.y * (half - 0.5) + b.up.y * 0.55;
      const sz = b.pos.z + b.fwd.z * (half - 0.5) + b.up.z * 0.55;
      const vx = b.vel.x * 0.75, vy = b.vel.y * 0.75, vz = b.vel.z * 0.75;
      // smoke: more and denser early, thinning out
      let ns = (dt * 70) * (0.35 + 0.65 * Math.sqrt(k));
      while (ns > 0) {
        if (ns >= 1 || Math.random() < ns) fx.emit(sx + rr(-0.4, 0.4), sy, sz + rr(-0.4, 0.4), vx + rr(-0.8, 0.8), vy + rr(1.5, 3.5), vz + rr(-0.8, 0.8),
          { color: SOOT, life: rr(1.8, 3.0), size: rr(0.8, 1.2), grow: rr(2.6, 3.8), alpha: 0.5 + 0.4 * k, gravity: -1.6, drag: 0.55 });
        ns -= 1;
      }
      // flames lick up from the engine bay, dying out in the last second
      if (k > 0.2) {
        let nf = dt * 110 * Math.min(1, (k - 0.1) * 2.2);
        while (nf > 0) {
          if (nf >= 1 || Math.random() < nf) fx.emit(sx + rr(-0.35, 0.35), sy - 0.1, sz + rr(-0.35, 0.35), vx + rr(-0.6, 0.6), vy + rr(1.6, 3.6), vz + rr(-0.6, 0.6),
            { color: Math.random() < 0.4 ? FLAME2 : FLAME, life: rr(0.25, 0.5), size: rr(0.4, 0.75), grow: -0.8, alpha: 0.9, gravity: -2, drag: 1.2 });
          nf -= 1;
        }
        if (Math.random() < dt * 25) fx.emit(sx, sy, sz, vx + rr(-3, 3), vy + rr(2, 6), vz + rr(-3, 3),
          { color: SPARK, life: rr(0.4, 0.9), size: 0.1, grow: -0.05, alpha: 1, gravity: 7, drag: 0.3 });
      }
    }
  }

  update(dt, camera) {
    dt = Math.min(dt, 0.05);
    const fx = this.fx, wh = fx.waterHeight;
    // sun in view space
    this._sunV.copy(FX_SUN.value).transformDirection(camera.matrixWorldInverse);
    this.puffMat.uniforms.uSunV.value.copy(this._sunV);
    this.puffMat.uniforms.uHeat.value = this.heat ?? 1; // <1 tames the white-hot core (trailer capture)
    this.puffMat.uniforms.uCamRot.value.setFromMatrix4(camera.matrixWorld);

    // ---- point lights
    for (const l of this.lights) {
      const u = l.userData;
      if (u.age < 3.5) {
        u.age += dt;
        const a = u.age;
        l.intensity = u.peak * (Math.exp(-a * 4.5) * 0.6 + Math.max(0, 1 - a / 2.4) * 0.4);
        l.color.setRGB(1, 0.55 + 0.35 * Math.exp(-a * 10), 0.22 + 0.45 * Math.exp(-a * 14));
      } else if (l.intensity !== 0) l.intensity = 0;
    }

    // ---- scheduled ripples
    const ws = this.waterSim;
    for (let k = this.events.length - 1; k >= 0; k--) {
      const e = this.events[k];
      e.age += dt;
      while (e.step < 9 && e.age >= 0.05 + e.step * 0.07) {
        const rad = (3.5 + e.step * 3.4) * e.s, n = 10 + e.step * 2;
        const str = 4.5 * Math.pow(0.82, e.step), off = Math.random() * 6.28;
        if (ws?.addRipple) for (let j = 0; j < n; j++) {
          const a = off + (j / n) * 6.28;
          ws.addRipple(e.x + Math.cos(a) * rad, e.z + Math.sin(a) * rad, str, 1.3 + e.step * 0.2);
        }
        e.step++;
      }
      if (e.step >= 9) this.events.splice(k, 1);
    }

    // ---- puffs
    const p = this.p;
    camera.getWorldDirection(this._fwd);
    const fwx = this._fwd.x, fwy = this._fwd.y, fwz = this._fwd.z;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    let n = 0;
    const order = this.order; order.length = 0;
    for (let i = 0; i < MAXP; i++) {
      if (!p.on[i]) continue;
      p.age[i] += dt;
      const age = p.age[i];
      if (age >= p.life[i]) { p.on[i] = 0; continue; }
      if (age > 0) {
        const dr = Math.exp(-p.drag[i] * dt);
        p.vx[i] *= dr; p.vz[i] *= dr; p.vy[i] = p.vy[i] * dr - p.grav[i] * dt;
        const wk = p.wind[i];
        if (wk > 0) {
          const k = Math.min(1, wk * dt * 2);
          const sh = p.kind[i] === 2 ? 0.6 + Math.max(0, p.y[i] - p.wy[i]) / 14 * (0.7 + p.seed[i] * 0.6) : 1;
          p.vx[i] += (WIND.x * sh - p.vx[i]) * k; p.vz[i] += (WIND.y * sh - p.vz[i]) * k;
        }
        p.x[i] += p.vx[i] * dt; p.y[i] += p.vy[i] * dt; p.z[i] += p.vz[i] * dt;
      }
      if (age < 0) continue;
      this.depth[i] = (p.x[i] - cx) * fwx + (p.y[i] - cy) * fwy + (p.z[i] - cz) * fwz;
      order.push(i);
    }
    order.sort((a, b) => this.depth[b] - this.depth[a]);
    const pp = this.pPos, pd = this.pData;
    for (let j = 0; j < order.length; j++) {
      const i = order[j];
      const t = p.age[i] / p.life[i];
      const e = 1 - (1 - t) * (1 - t);
      const size = p.size[i] * (1 + (p.grow[i] - 1) * e);
      let a = p.alpha[i] * Math.min(1, t * 14) * (1 - smooth(p.kind[i] === 2 ? 0.42 : 0.55, 1.0, t));
      if (p.kind[i] === 1) a *= smooth(p.wy[i] - 1.2, p.wy[i] + 1.5, p.y[i]);
      const k = j * 4;
      pp[k] = p.x[i]; pp[k + 1] = p.y[i]; pp[k + 2] = p.z[i]; pp[k + 3] = size;
      pd[k] = t; pd[k + 1] = p.seed[i]; pd[k + 2] = p.kind[i]; pd[k + 3] = a;
    }
    this.pg.instanceCount = order.length;
    if (order.length) { this.pg.attributes.aPos.needsUpdate = true; this.pg.attributes.aData.needsUpdate = true; }

    // ---- rings
    const r = this.r; n = 0;
    for (let i = 0; i < MAXR; i++) {
      if (!r.on[i]) continue;
      r.age[i] += dt;
      if (r.age[i] >= r.life[i]) { r.on[i] = 0; continue; }
      const k = n * 4;
      const wy = wh ? wh(r.x[i], r.z[i]) : r.y[i];
      this.rPos[k] = r.x[i]; this.rPos[k + 1] = wy + 0.22; this.rPos[k + 2] = r.z[i]; this.rPos[k + 3] = r.rad[i];
      this.rData[k] = r.age[i] / r.life[i]; this.rData[k + 1] = r.seed[i]; this.rData[k + 2] = r.kind[i]; this.rData[k + 3] = r.alpha[i];
      n++;
    }
    this.rg.instanceCount = n;
    if (n) { this.rg.attributes.aPos.needsUpdate = true; this.rg.attributes.aData.needsUpdate = true; }

    // ---- debris
    const d = this.d, m = this._m, eu = this._e; n = 0;
    let anyD = false;
    for (let i = 0; i < MAXD; i++) {
      if (!d.on[i]) { if (this._dDirty) { m.scale.set(0, 0, 0); m.updateMatrix(); this.debris.setMatrixAt(i, m.matrix); } continue; }
      anyD = true;
      d.age[i] += dt;
      this.dHeat[i] = Math.max(0, 1 - d.age[i] / (3.2 * d.hot[i]));
      if (d.fl[i] >= 0) {
        // burning wreckage bobbing on the water
        d.fl[i] -= dt;
        const wyf = wh ? wh(d.x[i], d.z[i]) : 0;
        d.vx[i] *= Math.exp(-1.6 * dt); d.vz[i] *= Math.exp(-1.6 * dt);
        d.x[i] += d.vx[i] * dt; d.z[i] += d.vz[i] * dt;
        d.y[i] = wyf + 0.02 + Math.sin(d.age[i] * 5 + i) * 0.04;
        d.ax[i] += d.wx[i] * 0.1 * dt;
        const sink = d.fl[i] < 0.5 ? d.fl[i] / 0.5 : 1;
        d.y[i] -= (1 - sink) * 0.6;
        this.dHeat[i] = Math.max(this.dHeat[i], 0.55 * Math.min(1, d.fl[i] / 1.5));
        if (Math.random() < 0.55 && d.fl[i] > 0.4) fx.emit(d.x[i] + rr(-0.15, 0.15), d.y[i] + 0.15, d.z[i] + rr(-0.15, 0.15), rr(-0.3, 0.3), rr(1.2, 2.6), rr(-0.3, 0.3),
          { color: Math.random() < 0.5 ? FLAME : FLAME2, life: rr(0.25, 0.5), size: rr(0.3, 0.55), grow: -0.5, alpha: 0.9, gravity: -2, drag: 1 });
        if (Math.random() < 0.35) fx.emit(d.x[i], d.y[i] + 0.3, d.z[i], rr(-0.3, 0.3), rr(1, 2), rr(-0.3, 0.3),
          { color: SOOT, life: rr(1.0, 1.8), size: 0.5, grow: 2.4, alpha: 0.4, gravity: -1.2, drag: 0.6 });
        if (d.fl[i] <= 0) { d.on[i] = 0; m.scale.set(0, 0, 0); m.updateMatrix(); this.debris.setMatrixAt(i, m.matrix); continue; }
        eu.set(d.ax[i], d.ay[i], d.az[i]);
        m.position.set(d.x[i], d.y[i], d.z[i]); m.quaternion.setFromEuler(eu);
        m.scale.set(d.sx[i], d.sy[i], d.sz[i]); m.updateMatrix();
        this.debris.setMatrixAt(i, m.matrix);
        continue;
      }
      d.vy[i] -= 12 * dt;
      d.vx[i] *= 1 - 0.05 * dt; d.vz[i] *= 1 - 0.05 * dt;
      d.x[i] += d.vx[i] * dt; d.y[i] += d.vy[i] * dt; d.z[i] += d.vz[i] * dt;
      d.ax[i] += d.wx[i] * dt; d.ay[i] += d.wy[i] * dt; d.az[i] += d.wz[i] * dt;
      const wy = wh ? wh(d.x[i], d.z[i]) : 0;
      if (d.y[i] < wy - 0.05 && d.vy[i] < 0) {
        const burn = d.hot[i] > 1.0 && Math.random() < 0.75;
        if (burn) { d.fl[i] = rr(2.2, 4.2); d.vx[i] *= 0.3; d.vz[i] *= 0.3; }
        else { d.on[i] = 0; m.scale.set(0, 0, 0); m.updateMatrix(); this.debris.setMatrixAt(i, m.matrix); }
        // splash where it lands
        const sz = Math.max(d.sx[i], d.sz[i]);
        for (let q = 0; q < 14; q++) {
          const a = rr(0, 6.28), o = rr(0.5, 2.5);
          fx.emit(d.x[i], wy, d.z[i], Math.cos(a) * o, rr(2.5, 6.5), Math.sin(a) * o,
            { color: SPRAY, life: rr(0.5, 1.0), size: rr(0.07, 0.16), grow: 0.3, alpha: 0.7, gravity: 10, drag: 0.4 });
        }
        fx.emit(d.x[i], wy + 0.6, d.z[i], 0, 1.2, 0, { color: MISTC, life: 1.2, size: 1.2 + sz * 2, grow: 2.4, alpha: 0.28, gravity: 0.3, drag: 1.2 });
        ws?.addRipple?.(d.x[i], d.z[i], 2.5 + sz * 5, 0.6 + sz);
        if (!burn) continue;
      }
      // spark / smoke trail streaks
      if (d.age[i] < 2.6) {
        fx.emit(d.x[i], d.y[i], d.z[i], d.vx[i] * 0.05 + rr(-0.5, 0.5), rr(-0.3, 0.6), d.vz[i] * 0.05 + rr(-0.5, 0.5),
          { color: SOOT, life: rr(1.0, 1.6), size: 0.6, grow: 2.2, alpha: 0.26, gravity: -0.6, drag: 1.0 });
        if (d.age[i] < 1.8 * d.hot[i]) fx.emit(d.x[i], d.y[i], d.z[i], rr(-0.6, 0.6), rr(-0.2, 0.5), rr(-0.6, 0.6),
          { color: FLAME, life: rr(0.2, 0.4), size: rr(0.35, 0.6), grow: -0.6, alpha: 0.95, gravity: -1.5, drag: 1 });
        if (d.age[i] < 1.1 * d.hot[i]) fx.emit(d.x[i], d.y[i], d.z[i], rr(-0.6, 0.6), rr(-0.2, 0.5), rr(-0.6, 0.6),
          { color: SPARK, life: rr(0.18, 0.35), size: 0.12, grow: -0.2, alpha: 1, gravity: 1, drag: 1 });
      }
      eu.set(d.ax[i], d.ay[i], d.az[i]);
      m.position.set(d.x[i], d.y[i], d.z[i]);
      m.quaternion.setFromEuler(eu);
      m.scale.set(d.sx[i], d.sy[i], d.sz[i]);
      m.updateMatrix();
      this.debris.setMatrixAt(i, m.matrix);
    }
    if (anyD || this._dDirty) { this.debris.instanceMatrix.needsUpdate = true; this.debris.geometry.attributes.aHeat.needsUpdate = true; }
    this._dDirty = anyD;
    this.debris.count = anyD ? MAXD : 0;
  }
}

function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
