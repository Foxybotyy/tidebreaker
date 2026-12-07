import * as THREE from 'three';

// Long-lived boat trails. A world-fixed (non scrolling) low-resolution map of
// the whole level, one fullscreen pass per update at <= ~25 Hz. Every boat
// (near or far, no distance limit) stamps its swept path into it: a prop-wash
// strip behind the transom, two weak diverging Kelvin arms and a smooth glassy
// "slick" over the churned lane. The map then evolves: dense foam collapses in
// seconds, thin lace lingers for ~30 s and breaks up into streaks, the slick
// fades over ~45 s, both spread slowly sideways and may drift with a current.
//
// Texture channels (HalfFloat RGBA):
//   R = foam lace amount, 0..1.5 (>0.6 is dense/fresh white water, <=0.6 lace)
//   G = slick (glassy, wave-damped lane), 0..1
//   B = fresh churn / turbulence, 0..1 (decays in ~4 s; prop-wash boil)
//   A = spare (1)
// World uv = (p.xz - vec2(minX, minZ)) / size. Texture v runs with world +z.

const MAX_BOATS = 8;
const MIN_STEP = 1 / 25; // seconds between passes
const TAN_KELVIN = Math.tan(19.5 * Math.PI / 180);
const COS_KELVIN = Math.cos(19.5 * Math.PI / 180);

const quadVS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const stepFS = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPrev;
  uniform sampler2D uHeight;   // terrain (R) + resting level (G)
  uniform vec4 uMap;           // ext, cell, res, outsideLevel
  uniform float uHasH;
  uniform vec4 uInfo;          // minX, minZ, size, res
  uniform float uDt, uTime;
  uniform vec2 uDrift;         // map current, m/s
  uniform vec4 uSeg[${MAX_BOATS}];   // prevX, prevZ, curX, curZ
  uniform vec4 uBoatB[${MAX_BOATS}]; // fwd.x, fwd.z, halfLen, halfBeam
  uniform vec4 uBoatC[${MAX_BOATS}]; // strength, prop (0..1), speed, spare
  uniform int uBoats;

  const float TAN_K = ${TAN_KELVIN.toFixed(5)};
  const float COS_K = ${COS_KELVIN.toFixed(5)};

  vec2 mapUV(vec2 p) { return ((p + uMap.x) / uMap.y + 0.5) / uMap.z; }
  float dry(vec2 p) {
    if (uHasH < 0.5) return 0.0;
    if (abs(p.x) >= uMap.x || abs(p.y) >= uMap.x) return uMap.w < -50.0 ? 1.0 : 0.0;
    vec2 t = texture2D(uHeight, mapUV(p)).rg;
    return step(t.g - 0.15, t.r);
  }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void main() {
    float size = uInfo.z, res = uInfo.w;
    vec2 px = vec2(1.0 / res);
    vec2 world = uInfo.xy + vUv * size;

    // land: no trails
    if (dry(world) > 0.5) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

    // advect (constant current), then a small 4-tap spread
    vec2 uv0 = vUv - uDrift * (uDt / size);
    vec4 c = texture2D(uPrev, uv0);
    vec4 nb = (texture2D(uPrev, uv0 + vec2(px.x, 0.0)) + texture2D(uPrev, uv0 - vec2(px.x, 0.0))
             + texture2D(uPrev, uv0 + vec2(0.0, px.y)) + texture2D(uPrev, uv0 - vec2(0.0, px.y))) * 0.25;
    float k = uDt * 30.0; // spread constants are per 1/30 s
    float foam = mix(c.r, nb.r, clamp(0.025 * k, 0.0, 0.5));
    float slick = mix(c.g, nb.g, clamp(0.04 * k, 0.0, 0.5));
    float churn = mix(c.b, nb.b, clamp(0.05 * k, 0.0, 0.5));

    // foam: dense part collapses in ~3 s; thin lace lingers 25-40 s and is
    // eroded by slow value noise so it turns streaky rather than uniform
    float base = min(foam, 0.6);
    float excess = foam - base;
    excess *= exp(-uDt / 0.9);
    float n1 = vnoise(world * 0.30 + vec2(uTime * 0.020, -uTime * 0.013));
    float n2 = vnoise(world * 0.85 + vec2(-uTime * 0.03, uTime * 0.02));
    float lace = clamp(n1 * 0.65 + n2 * 0.35, 0.0, 1.0);
    float rate = (1.0 / 40.0) * (0.35 + 2.2 * smoothstep(0.65, 0.2, lace));
    base *= exp(-rate * uDt);
    foam = base + excess;
    if (foam < 0.015) foam = 0.0;

    slick *= exp(-uDt / 20.0);
    if (slick < 0.01) slick = 0.0;
    churn *= exp(-uDt / 4.0);
    if (churn < 0.01) churn = 0.0;

    // deposits (max-blended so the result is independent of step rate/speed)
    for (int i = 0; i < ${MAX_BOATS}; i++) {
      if (i >= uBoats) break;
      vec4 sg = uSeg[i], B = uBoatB[i], Cc = uBoatC[i];
      vec2 P0 = sg.xy, P1 = sg.zw, S = P1 - P0;
      float L2 = dot(S, S);
      float t = L2 > 1e-6 ? clamp(dot(world - P0, S) / L2, 0.0, 1.0) : 1.0;
      vec2 dq = world - (P0 + S * t);
      if (dot(dq, dq) > 2600.0) continue; // > ~51 m from the swept path

      vec2 f = B.xy, r = vec2(-f.y, f.x);
      float hl = B.z, hb = B.w;
      float str = Cc.x, prop = Cc.y;
      float along = dot(world - P1, f);
      float across = dot(dq, r);
      float ac = abs(across);
      float behind = -along - hl;        // metres behind the transom
      float bpos = max(behind, 0.0);

      // prop wash: a widening white strip right behind the transom
      float w = hb * 1.2 + 0.25 * bpos;
      float strip = 1.0 - smoothstep(w * 0.6, w, ac);
      float lenF = smoothstep(-0.5, 1.0, behind) * (1.0 - smoothstep(10.0, 25.0, behind));
      float laceD = 0.55 + 0.9 * vnoise(world * 1.1) * (0.6 + 0.4 * vnoise(world * 3.1 + 7.0));
      float dens = 1.45 - 0.75 * smoothstep(0.0, 25.0, bpos);
      float washW = str * (0.35 + 0.65 * prop);
      float wash = strip * lenF * washW;
      foam = max(foam, clamp(wash * dens * laceD, 0.0, 1.5));
      churn = max(churn, wash * (0.5 + 0.5 * prop));

      // Kelvin arms: thin weak lines diverging at ~19.5 deg, gone by ~40 m
      float lineAc = hb + TAN_K * bpos;
      float dl = abs(ac - lineAc) * COS_K;
      float hw = 0.8 + 0.02 * bpos;
      float arm = (1.0 - smoothstep(0.0, hw, dl)) * smoothstep(0.0, 3.0, behind)
                * (1.0 - smoothstep(0.0, 40.0, bpos));
      float armN = 0.35 + 0.9 * vnoise(world * 1.7 + 3.0);
      foam = max(foam, clamp(arm * 0.5 * str * armN, 0.0, 0.6));

      // slick over the whole churned lane (hull footprint to ~30 m astern)
      float ws = hb * 1.1 + 0.15 * bpos;
      float lenS = smoothstep(-2.0 * hl, -1.6 * hl, behind) * (1.0 - smoothstep(20.0, 32.0, behind));
      float sl = (1.0 - smoothstep(ws * 0.7, ws * 1.3, ac)) * lenS * str;
      slick = max(slick, sl * 0.9);
    }

    gl_FragColor = vec4(clamp(foam, 0.0, 1.5), clamp(slick, 0.0, 1.0), clamp(churn, 0.0, 1.0), 1.0);
  }
`;

export class TrailMap {
  constructor(renderer, world) {
    this.renderer = renderer;
    const ext = world.terrain.ext;
    this.ext = ext;
    this.size = ext * 2;
    this.res = Math.max(512, Math.min(2048, Math.round(this.size / 1.0)));
    this.cell = this.size / this.res;
    this.minX = -ext;
    this.minZ = -ext;

    const opts = {
      type: THREE.FloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false, stencilBuffer: false,
    };
    this.rt = [new THREE.WebGLRenderTarget(this.res, this.res, opts), new THREE.WebGLRenderTarget(this.res, this.res, opts)];
    this.cur = 0;
    this.acc = 0;
    this.time = 0;
    this.drift = new THREE.Vector2(0, 0); // map current, m/s (set directly if wanted)
    this.prevPos = new Map(); // racer -> {x, z}

    this.seg = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4());
    this.boatB = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4());
    this.boatC = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4());

    this._noHeight = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this._noHeight.needsUpdate = true;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: quadVS, fragmentShader: stepFS,
      uniforms: {
        uPrev: { value: null }, uHeight: { value: this._noHeight },
        uMap: { value: new THREE.Vector4() }, uHasH: { value: 0 },
        uInfo: { value: new THREE.Vector4(this.minX, this.minZ, this.size, this.res) },
        uDt: { value: MIN_STEP }, uTime: { value: 0 },
        uDrift: { value: this.drift },
        uSeg: { value: this.seg }, uBoatB: { value: this.boatB }, uBoatC: { value: this.boatC },
        uBoats: { value: 0 },
      },
      depthTest: false, depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // what the water shader reads
    this.uniforms = {
      uTrail: { value: this.rt[0].texture },
      uTrailInfo: { value: new THREE.Vector4(this.minX, this.minZ, this.size, 1) },
    };
    this.clear();
  }

  // heightTex: terrain height texture (R = height, G = resting level);
  // uMap: Vector4(ext, cell, res, outsideLevel) as for waterSim
  setHeight(heightTex, uMap) {
    this.mat.uniforms.uHeight.value = heightTex || this._noHeight;
    this.mat.uniforms.uHasH.value = heightTex ? 1 : 0;
    if (uMap) this.mat.uniforms.uMap.value.copy(uMap);
  }

  clear() {
    const r = this.renderer, old = r.getRenderTarget(), cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    for (const t of this.rt) { r.setRenderTarget(t); r.clear(true, false, false); }
    r.setRenderTarget(old);
    r.setClearColor(cc, ca);
    this.prevPos.clear();
    this.acc = 0;
    this.uniforms.uTrail.value = this.rt[this.cur].texture;
  }

  update(dt, racers) {
    this.acc += Math.min(dt, 0.25);
    if (this.acc < MIN_STEP) return;
    const step = Math.min(this.acc, 0.1);
    this.acc = 0;
    this.time += step;

    // gather boats (all of them, wherever they are)
    let n = 0;
    const seen = new Set();
    for (const r of racers) {
      const b = r.boat;
      if (!b) continue;
      seen.add(r);
      const x = b.pos.x, z = b.pos.z;
      let prev = this.prevPos.get(r);
      let px = x, pz = z;
      if (prev) {
        if (Math.hypot(x - prev.x, z - prev.z) <= 30) { px = prev.x; pz = prev.z; }
      } else {
        prev = { x, z };
        this.prevPos.set(r, prev);
      }
      prev.x = x; prev.z = z;
      if (n >= MAX_BOATS) continue;

      const wet = Math.min(1, (b.wet === undefined ? 1 : b.wet) * 1.6);
      const sp = Math.abs(b.speed || 0);
      const str = THREE.MathUtils.smoothstep(sp, 5, 20) * wet;
      if (str < 0.01) continue;
      const cls = (r.mesh && r.mesh.userData && r.mesh.userData.hull) || { halfLen: 3.1, halfBeam: 1.1 };
      const fl = Math.hypot(b.fwd.x, b.fwd.z) || 1;
      const thr = b.controls ? Math.abs(b.controls.throttle || 0) : 1;
      this.seg[n].set(px, pz, x, z);
      this.boatB[n].set(b.fwd.x / fl, b.fwd.z / fl, cls.halfLen || 3.1, cls.halfBeam || 1.1);
      this.boatC[n].set(str, b.propInWater ? Math.max(0.15, thr) : 0, sp, 0);
      n++;
    }
    if (this.prevPos.size > seen.size) {
      for (const k of this.prevPos.keys()) if (!seen.has(k)) this.prevPos.delete(k);
    }

    const u = this.mat.uniforms;
    u.uBoats.value = n;
    u.uDt.value = step;
    u.uTime.value = this.time;
    u.uPrev.value = this.rt[this.cur].texture;

    const r = this.renderer, old = r.getRenderTarget();
    r.setRenderTarget(this.rt[1 - this.cur]);
    r.render(this.scene, this.cam);
    r.setRenderTarget(old);
    this.cur = 1 - this.cur;
    this.uniforms.uTrail.value = this.rt[this.cur].texture;
  }

  dispose() {
    for (const t of this.rt) t.dispose();
    this.mat.dispose();
    this.quad.geometry.dispose();
    this._noHeight.dispose();
  }
}
