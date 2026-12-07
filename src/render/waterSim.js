import * as THREE from 'three';

// GPU water interaction: a wave-equation heightfield that follows the camera
// focus. Every boat pushes a hull-shaped pressure footprint into it, so the
// bow wave, the V-shaped wake, ripples round a idling hull, wakes crossing
// each other and bouncing off canyon walls all come out of the simulation
// rather than being painted on.
//
// Texture channels of the main field (uSim):
//   R = height (m), G = vertical velocity (m/s),
//   B = foam (0..1.6; > ~0.6 fresh dense white water, 0.05..0.4 long-lived lace),
//   A = slick (0..~1; glassy churned-water lane left behind boats).
// Foam and slick are advected by the surface flow field, so trails stretch,
// curl and drift. Dense foam dies in a couple of seconds, lace lingers 15-25 s
// and breaks up through slowly evolving noise; slick lasts ~30 s.
//
// Surface flow (uSimFlow, same UV mapping as uSim): RG = horizontal water
// velocity in m/s (world x, world z). It is driven by the wave slope (so foam
// sloshes back and forth in the wake), by the hull dragging water along and
// by a strong prop jet behind the transom, and it is damped and diffused.
//
// Ripples: addRipple() queues droplet / buoy-bob impulses, applied on the next
// update's first sim step.

const RES = 768; // texels per side
const CELL = 0.4; // metres per texel -> 307 m square
const SIZE = RES * CELL;
const MAX_BOATS = 8;
const MAX_RIPPLES = 48;
const C = 11; // wave speed m/s (wake half-angle = asin(C / boat speed))
const STEP = 1 / 120;
const READ = 192; // read-back grid (1.6 m cells) for the boat physics

// tuning
const VISC = 0.15; // wave damping (1/s); lower = small rings travel further
const G_EFF = 40; // slope -> horizontal acceleration (m/s^2 per unit slope)
const FLOW_DAMP = 0.5; // flow decay (1/s) ~ 2 s
const RIPPLE_GAIN = 1.5; // m/s of vertical kick per unit ripple strength

const quadVS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// shared by the flow pass and the main step
const commonFS = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uHeight;   // terrain (R) + resting level (G)
  uniform vec4 uMap;           // ext, cell, res, outsideLevel
  uniform vec2 uCentre;        // world xz of this frame's sim centre
  uniform vec2 uShift;         // texel shift since last step
  uniform float uDt, uTime;
  uniform vec4 uBoatA[${MAX_BOATS}]; // x, z, fwd.x, fwd.z
  uniform vec4 uBoatB[${MAX_BOATS}]; // halfLen, halfBeam, draft (m), speed
  uniform vec4 uBoatC[${MAX_BOATS}]; // slam impulse, wet, prop (0..1), spare
  uniform int uBoats;

  const float RES = ${RES.toFixed(1)};
  const float CELL = ${CELL.toFixed(3)};
  const float SIZE = ${SIZE.toFixed(2)};

  vec2 mapUV(vec2 p) { return ((p + uMap.x) / uMap.y + 0.5) / uMap.z; }
  bool inMap(vec2 p) { return abs(p.x) < uMap.x && abs(p.y) < uMap.x; }
  float dry(vec2 p) {
    // 1 where there is land (or no water) at this point
    if (!inMap(p)) return uMap.w < -50.0 ? 1.0 : 0.0;
    vec2 t = texture2D(uHeight, mapUV(p)).rg;
    return step(t.g - 0.15, t.r);
  }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // smoothstep that also works with edge0 > edge1 (GLSL leaves that undefined
  // and some GPUs/drivers return 0, which silently killed reversed ramps)
  float rs(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }

  // hull footprint (1 inside, soft edge): rounded bow, fuller stern.
  // e = distance outside the outline in metres
  float hullF(vec2 d, vec2 f, float hl, float hb, out float e) {
    vec2 r = vec2(-f.y, f.x);
    float ax = dot(d, f) / hl, across = dot(d, r);
    float beam = hb * (ax > 0.0 ? sqrt(max(0.0, 1.0 - ax * ax * ax * ax)) : 1.0 - 0.15 * ax * ax);
    e = max(abs(ax) - 1.0, 0.0) * hl + max(abs(across) - beam, 0.0);
    return 1.0 - smoothstep(0.0, 0.9, e);
  }
`;

// horizontal surface flow
const flowFS = /* glsl */ commonFS + `
  uniform sampler2D uPrev;     // wave field (height gradient drives the flow)
  uniform sampler2D uFlowPrev; // previous flow

  float prevH(vec2 uv) {
    vec2 q = uv + uShift / RES;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
    return texture2D(uPrev, q).r;
  }
  vec2 prevF(vec2 uv) {
    vec2 q = uv + uShift / RES;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec2(0.0);
    return texture2D(uFlowPrev, q).rg;
  }

  void main() {
    vec2 px = 1.0 / vec2(RES);
    vec2 world = uCentre + (vUv - 0.5) * RES * CELL;
    if (dry(world) > 0.5) { gl_FragColor = vec4(0.0); return; }

    vec2 u = prevF(vUv);
    vec2 avg = (prevF(vUv + vec2(px.x, 0.0)) + prevF(vUv - vec2(px.x, 0.0))
              + prevF(vUv + vec2(0.0, px.y)) + prevF(vUv - vec2(0.0, px.y))) * 0.25;
    u = mix(u, avg, 0.06);

    // linearised shallow water: slope accelerates the surface water, so foam
    // sloshes to and fro as wake waves pass
    vec2 grad = vec2(prevH(vUv + vec2(px.x, 0.0)) - prevH(vUv - vec2(px.x, 0.0)),
                     prevH(vUv + vec2(0.0, px.y)) - prevH(vUv - vec2(0.0, px.y))) / (2.0 * CELL);
    u -= ${G_EFF.toFixed(2)} * grad * uDt;
    u *= exp(-${FLOW_DAMP.toFixed(3)} * uDt);

    for (int i = 0; i < ${MAX_BOATS}; i++) {
      if (i >= uBoats) break;
      vec4 A = uBoatA[i], B = uBoatB[i], Cc = uBoatC[i];
      vec2 d = world - A.xy;
      float hl = B.x, hb = B.y;
      float reach = hl + hb + 30.0;
      if (dot(d, d) > reach * reach) continue;
      vec2 f = A.zw, r = vec2(-f.y, f.x);
      float along = dot(d, f), across = dot(d, r);
      float sp = B.w, wet = Cc.y;
      float e;
      hullF(d, f, hl, hb, e);

      // the hull drags the water along with it
      float dragW = rs(1.0, 0.0, e) * wet; // only right at the hull, so foam shed off the sides can fly outward
      u = mix(u, f * sp * 0.55, clamp(dragW * 6.0 * uDt, 0.0, 1.0));

      float behind = -(along + hl);
      // displaced water is thrown outward off the aft hull sides; foam shed at
      // the chines rides it out into the two white arms of the V wake
      {
        float side = abs(across);
        float wSide = smoothstep(hb * 0.35, hb * 0.95, side) * (1.0 - smoothstep(hb + 4.0, hb + 10.0, side));
        float wAlong = rs(hl * 0.35, -hl * 0.1, along) * (1.0 - smoothstep(10.0, 24.0, behind));
        float outV = min(7.0, sp * 0.24) * wet * smoothstep(4.0, 14.0, sp);
        vec2 target = r * sign(across) * outV + f * sp * 0.06;
        u = mix(u, target, clamp(wSide * wAlong * 9.0 * uDt, 0.0, 1.0));
      }

      // prop jet: a fast stream thrown backwards, widening and slowing away
      if (behind > -0.5 && behind < 24.0 && Cc.z > 0.01) {
        float w = hb * 0.6 + max(behind, 0.0) * 0.16;
        float lat = exp(-(across * across) / (w * w));
        float wgt = lat * smoothstep(-0.5, 0.8, behind) * (1.0 - smoothstep(14.0, 24.0, behind));
        float mag = Cc.z * (2.5 + 0.2 * sp) * exp(-max(behind, 0.0) / 9.0); // world-frame jet: slow enough that the white bed stays packed behind the transom
        vec2 target = -f * mag + r * (across / w) * 0.12 * mag;
        u = mix(u, target, clamp(wgt * 10.0 * uDt, 0.0, 1.0));
      }
    }

    vec2 edgeD = min(vUv, 1.0 - vUv) * RES;
    float absorb = smoothstep(0.0, 40.0, min(edgeD.x, edgeD.y));
    u *= mix(0.9, 1.0, absorb);
    gl_FragColor = vec4(clamp(u, vec2(-7.0), vec2(7.0)), 0.0, 1.0);
  }
`;

const stepFS = /* glsl */ commonFS + `
  uniform sampler2D uPrev;
  uniform sampler2D uFlow;     // freshly stepped surface flow (new frame)
  uniform vec4 uRip[${MAX_RIPPLES}]; // x, z, strength, radius
  uniform int uRipN;

  const float C2 = ${(C * C).toFixed(2)};

  vec4 prev(vec2 uv) {
    vec2 q = uv + uShift / RES;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec4(0.0);
    return texture2D(uPrev, q);
  }

  float hash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  // smooth value noise; z is time so the pattern evolves without flicker
  float vnoise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                   mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                   mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
  }

  void main() {
    vec2 px = 1.0 / vec2(RES);
    vec4 s = prev(vUv);
    float h = s.r, v = s.g;
    vec2 flow = texture2D(uFlow, vUv).rg;
    // foam and slick ride the surface flow (semi-Lagrangian, bilinear)
    vec4 sa = prev(vUv - flow * uDt / SIZE);
    float foam = sa.b, slick = sa.a;
    vec2 world = uCentre + (vUv - 0.5) * RES * CELL;

    // walls and shores: reflect (h pinned to 0 on land)
    if (dry(world) > 0.5) { gl_FragColor = vec4(0.0, 0.0, foam * 0.9, slick * 0.9); return; }

    vec4 n0 = prev(vUv + vec2(px.x, 0.0)), n1 = prev(vUv - vec2(px.x, 0.0));
    vec4 n2 = prev(vUv + vec2(0.0, px.y)), n3 = prev(vUv - vec2(0.0, px.y));
    float lap = (n0.r + n1.r + n2.r + n3.r - 4.0 * h) / (CELL * CELL);

    // semi-implicit wave equation with light viscosity
    v += C2 * lap * uDt;
    v *= exp(-${VISC.toFixed(3)} * uDt);
    // hold large-scale offsets down so the field never drifts
    v -= h * 0.5 * uDt;

    // ripple rings: Gaussian kick (positive strength pushes the surface down)
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      if (i >= uRipN) break;
      vec4 R = uRip[i];
      vec2 dd = world - R.xy;
      v -= R.z * ${RIPPLE_GAIN.toFixed(2)} * exp(-dot(dd, dd) / (R.w * R.w));
    }

    // boats: pressure footprint + foam / slick sources
    float deposit = 0.0, slickDep = 0.0;
    for (int i = 0; i < ${MAX_BOATS}; i++) {
      if (i >= uBoats) break;
      vec4 A = uBoatA[i], B = uBoatB[i], Cc = uBoatC[i];
      vec2 d = world - A.xy;
      vec2 f = A.zw, r = vec2(-f.y, f.x);
      float along = dot(d, f), across = dot(d, r);
      float hl = B.x, hb = B.y;
      float ax = along / hl;
      float e;
      float inside = hullF(d, f, hl, hb, e);
      float sp = B.w, wet = Cc.y;
      if (e < 4.0) {
        // the hull shoves water aside: push down inside the footprint and up
        // just around it by the same volume (footprint minus its local
        // average). Moving through the field this raises a real bow wave and
        // sheds a V of crests and troughs behind the boat.
        float e2;
        float R = 1.4;
        float avg = (hullF(d + vec2(R, 0.0), f, hl, hb, e2) + hullF(d - vec2(R, 0.0), f, hl, hb, e2)
                   + hullF(d + vec2(0.0, R), f, hl, hb, e2) + hullF(d - vec2(0.0, R), f, hl, hb, e2)
                   + hullF(d + vec2(R, R) * 0.707, f, hl, hb, e2) + hullF(d - vec2(R, R) * 0.707, f, hl, hb, e2)
                   + hullF(d + vec2(R, -R) * 0.707, f, hl, hb, e2) + hullF(d - vec2(R, -R) * 0.707, f, hl, hb, e2)) / 8.0;
        float depthAt = B.z * (0.55 + 0.45 * rs(1.0, -0.4, ax));
        // faster boats shove harder (dynamic pressure), idling ones just sit
        float push = 50.0 + sp * 3.0;
        v += (avg - inside) * depthAt * wet * push * uDt;
        v -= Cc.x * inside; // landing slam: one-off kick
      }
      // foam: chines/bow (edge band), transom wash, slam ring
      float edge = rs(1.6, 0.2, e) * (1.0 - inside * 0.6);
      float spF = smoothstep(4.0, 22.0, sp) * wet;
      float bowZone = smoothstep(-0.2, 0.7, ax);
      deposit += edge * spF * (0.35 + 0.65 * bowZone) * 2.2;
      // wake-arm source: white water peeling off the aft chines, both sides
      float armBand = smoothstep(hb - 0.5, hb + 0.1, abs(across)) * (1.0 - smoothstep(hb + 0.9, hb + 2.2, abs(across)));
      float armAlong = rs(0.5, -0.1, ax) * (1.0 - rs(-1.15, -1.9, ax));
      float armBoil = 0.7 + 0.6 * hash(floor(vec2(dot(world, f) * 0.5, across * 1.2)) + floor(uTime * 9.0));
      deposit += armBand * armAlong * armBoil * spF * smoothstep(8.0, 26.0, sp) * 11.0;
      slickDep += edge * spF * 3.0 + inside * wet * smoothstep(2.0, 10.0, sp) * 1.2;
      // prop wash: a widening turbulent strip right behind the transom
      float behind = -(along + hl);
      if (behind > -0.5 && behind < 22.0) {
        // churned white water from the props, boiling out wider behind the boat
        // a narrow core right behind the props/jets, flaring out slowly; streaky
        // (boil cells stretched along the boat) rather than a solid white sheet
        float w = hb * 0.8 + behind * 0.14;
        vec2 bc = vec2(dot(world, f) * 0.4, across * 1.4);
        float boil = 0.7 + 0.6 * hash(floor(bc) + floor(uTime * 8.0));
        float strip = (1.0 - smoothstep(w * 0.55, w, abs(across))) * (1.0 - smoothstep(10.0, 26.0, behind));
        deposit += strip * boil * max(Cc.z, 0.5) * smoothstep(5.0, 22.0, sp) * 12.0; // idling props don't whiten the river
        // the churned lane is wider and longer-reaching than the white water
        float lane = (1.0 - smoothstep(w * 0.8, w * 1.4, abs(across))) * (1.0 - smoothstep(14.0, 22.0, behind));
        slickDep += lane * Cc.z * (0.4 + 0.6 * smoothstep(3.0, 15.0, sp)) * 8.0;
      }
      deposit += Cc.x * 60.0 * rs(hb * 3.0, 0.0, length(d));
      slickDep += Cc.x * 20.0 * rs(hb * 3.0, 0.0, length(d));
    }

    h += v * uDt;

    // foam: deposited, born (rarely, in patches) on steep fast crests,
    // spread a little, then two-stage life: dense white water dies in ~2 s
    // leaving lace that lingers ~20 s and breaks up via slow noise
    float slope = length(vec2(n0.r - n1.r, n2.r - n3.r)) / (2.0 * CELL);
    float breaking = smoothstep(0.45, 0.8, slope) * smoothstep(1.5, 3.0, abs(v));
    if (breaking > 0.0) {
      float pat = vnoise3(vec3(world * 0.6 + 17.0, uTime * 0.2));
      breaking *= smoothstep(0.55, 0.75, pat);
    }
    float spread = (n0.b + n1.b + n2.b + n3.b) * 0.25;
    foam = mix(foam, spread, 0.02);
    foam += (deposit + breaking * 1.0) * uDt;
    float nz = 0.6 * vnoise3(vec3(world * 0.85, uTime * 0.12)) + 0.4 * vnoise3(vec3(world * 2.6 + 41.0, uTime * 0.2));
    float hole = rs(0.55, 0.3, nz);
    float dense = smoothstep(0.4, 0.75, foam);
    float rate = mix(0.09 * (1.0 + 2.5 * hole), 1.3, dense); // dense white breaks up within ~15 m of a fast boat
    foam *= exp(-rate * uDt);
    // tiny constant drain so half-float rounding never freezes old lace
    foam = max(0.0, foam - 0.006 * uDt * (1.0 - dense));
    foam = clamp(foam, 0.0, 1.6);

    // slick: churned, glassy water; spreads a touch, fades over ~30 s
    float slickAvg = (n0.a + n1.a + n2.a + n3.a) * 0.25;
    slick = mix(slick, slickAvg, 0.02);
    slick += slickDep * uDt;
    slick = max(0.0, slick - (0.012 + 0.03 * slick) * uDt);
    slick = min(slick, 0.98);

    // absorb at the edges of the sim area so waves leave instead of bouncing
    vec2 edgeD = min(vUv, 1.0 - vUv) * RES;
    float absorb = smoothstep(0.0, 40.0, min(edgeD.x, edgeD.y));
    h *= mix(0.9, 1.0, absorb);
    v *= mix(0.9, 1.0, absorb);
    foam *= mix(0.97, 1.0, absorb);
    slick *= mix(0.97, 1.0, absorb);

    gl_FragColor = vec4(clamp(h, -3.0, 3.0), clamp(v, -12.0, 12.0), foam, slick);
  }
`;

export class WaterSim {
  constructor(renderer) {
    this.renderer = renderer;
    const opts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false, stencilBuffer: false,
    };
    this.rt = [new THREE.WebGLRenderTarget(RES, RES, opts), new THREE.WebGLRenderTarget(RES, RES, opts)];
    this.cur = 0;
    this.flow = [new THREE.WebGLRenderTarget(RES, RES, opts), new THREE.WebGLRenderTarget(RES, RES, opts)];
    this.fcur = 0;
    this.centre = new THREE.Vector2(); // snapped sim centre (world)
    this.acc = 0;
    this.time = 0;
    this.boatA = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4());
    this.boatB = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4());
    this.boatC = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4());
    this.slam = new Map(); // boat -> pending impulse
    this.rip = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4());
    this.ripN = 0;

    // uniform objects shared by the flow pass and the main step
    const shared = {
      uHeight: { value: null },
      uMap: { value: new THREE.Vector4() },
      uCentre: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() },
      uDt: { value: STEP }, uTime: { value: 0 },
      uBoatA: { value: this.boatA }, uBoatB: { value: this.boatB }, uBoatC: { value: this.boatC },
      uBoats: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: quadVS, fragmentShader: stepFS,
      uniforms: {
        ...shared,
        uPrev: { value: null }, uFlow: { value: null },
        uRip: { value: this.rip }, uRipN: { value: 0 },
      },
      depthTest: false, depthWrite: false,
    });
    this.flowMat = new THREE.ShaderMaterial({
      vertexShader: quadVS, fragmentShader: flowFS,
      uniforms: { ...shared, uPrev: { value: null }, uFlowPrev: { value: null } },
      depthTest: false, depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.flowQuad = new THREE.Mesh(this.quad.geometry, this.flowMat);
    this.flowScene = new THREE.Scene();
    this.flowScene.add(this.flowQuad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // what the water shader reads
    this.uniforms = {
      uSim: { value: this.rt[0].texture },
      uSimFlow: { value: this.flow[0].texture }, // RG = surface velocity (m/s, world x/z), same UV as uSim
      uSimInfo: { value: new THREE.Vector4(0, 0, SIZE, 0) }, // centre.x, centre.z, size, enabled
    };

    // CPU copy of the wake heights for the boat physics: the field is
    // averaged down to READ x READ cells and read back asynchronously
    // (a frame or two late, which the physics never notices)
    this.readRT = new THREE.WebGLRenderTarget(READ, READ, { ...opts });
    this.readMat = new THREE.ShaderMaterial({
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uSrc;
        void main() {
          // 4 taps between texel centres = average of a 4x4 block
          vec2 o = vec2(1.0 / ${RES.toFixed(1)});
          float h = texture2D(uSrc, vUv + vec2(-o.x, -o.y)).r + texture2D(uSrc, vUv + vec2(o.x, -o.y)).r
                  + texture2D(uSrc, vUv + vec2(-o.x, o.y)).r + texture2D(uSrc, vUv + vec2(o.x, o.y)).r;
          gl_FragColor = vec4(h * 0.25, 0.0, 0.0, 1.0);
        }`,
      uniforms: { uSrc: { value: null } },
      depthTest: false, depthWrite: false,
    });
    this.readQuad = new THREE.Mesh(this.quad.geometry, this.readMat);
    this.readScene = new THREE.Scene();
    this.readScene.add(this.readQuad);
    this.readBuf = new Uint16Array(READ * READ * 4);
    this.grid = new Float32Array(READ * READ);
    this.gridCentre = new THREE.Vector2();
    this.gridValid = false;
    this.reading = false;
    this.clear();
  }

  // wake height (m) at world x,z from the last read-back, 0 outside the field
  heightAt(x, z) {
    if (!this.gridValid) return 0;
    const cs = SIZE / READ;
    const u = (x - this.gridCentre.x) / cs + READ / 2 - 0.5, v = (z - this.gridCentre.y) / cs + READ / 2 - 0.5;
    if (u < 1 || v < 1 || u > READ - 2 || v > READ - 2) return 0;
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, g = this.grid;
    const a = g[j * READ + i], b = g[j * READ + i + 1], c = g[(j + 1) * READ + i], d = g[(j + 1) * READ + i + 1];
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
  }

  _readBack() {
    if (this.reading || !this.renderer.readRenderTargetPixelsAsync) return;
    const r = this.renderer;
    this.readMat.uniforms.uSrc.value = this.rt[this.cur].texture;
    const old = r.getRenderTarget();
    r.setRenderTarget(this.readRT);
    r.render(this.readScene, this.cam);
    r.setRenderTarget(old);
    const cx = this.centre.x, cz = this.centre.y;
    this.reading = true;
    r.readRenderTargetPixelsAsync(this.readRT, 0, 0, READ, READ, this.readBuf).then(() => {
      const b = this.readBuf, g = this.grid;
      for (let i = 0; i < READ * READ; i++) g[i] = THREE.DataUtils.fromHalfFloat(b[i * 4]);
      this.gridCentre.set(cx, cz);
      this.gridValid = true;
      this.reading = false;
    }).catch(() => { this.reading = false; });
  }

  static get size() { return SIZE; }

  setWorld(world, heightTex, uMap) {
    this.mat.uniforms.uHeight.value = heightTex;
    this.mat.uniforms.uMap.value.copy(uMap);
    this.clear();
  }

  clear() {
    const r = this.renderer, old = r.getRenderTarget(), cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    for (const t of this.rt) { r.setRenderTarget(t); r.clear(true, false, false); }
    for (const t of this.flow) { r.setRenderTarget(t); r.clear(true, false, false); }
    r.setRenderTarget(old);
    r.setClearColor(cc, ca);
    this.primed = false;
    this.gridValid = false;
    this.ripN = 0;
  }

  // a hard landing: kick the surface down under the hull and throw foam
  slamAt(boat, strength) {
    this.slam.set(boat, Math.max(this.slam.get(boat) || 0, strength));
  }

  // queue a ring: a Gaussian kick to the surface at world x,z, applied on the
  // first sim step of the next update(). Positive strength pushes the water
  // down (a falling droplet / bobbing buoy): ~1 small ring, 5-10 a hard bob.
  // Up to 48 per frame; extras and points outside the field are ignored.
  addRipple(x, z, strength, radius = 0.5) {
    if (this.ripN >= MAX_RIPPLES) return;
    if (!(Math.abs(x - this.centre.x) < SIZE * 0.5 - 3) || !(Math.abs(z - this.centre.y) < SIZE * 0.5 - 3)) return;
    if (!Number.isFinite(strength)) return;
    this.rip[this.ripN++].set(x, z, strength, Math.max(0.3, radius));
  }

  update(dt, focus, racers) {
    // follow the focus in whole texels so the field doesn't smear
    const cx = Math.round(focus.x / CELL) * CELL, cz = Math.round(focus.z / CELL) * CELL;
    if (!this.primed) { this.centre.set(cx, cz); this.primed = true; }
    let n = 0;
    for (const r of racers) {
      const b = r.boat;
      if (n >= MAX_BOATS) break;
      if (Math.abs(b.pos.x - cx) > SIZE * 0.55 || Math.abs(b.pos.z - cz) > SIZE * 0.55) continue;
      const cls = r.mesh.userData.hull || { halfLen: 3.1, halfBeam: 1.1 };
      const fl = Math.hypot(b.fwd.x, b.fwd.z) || 1;
      this.boatA[n].set(b.pos.x, b.pos.z, b.fwd.x / fl, b.fwd.z / fl);
      // draft shrinks as the hull climbs onto the plane
      const draft = 0.75 * (1 - 0.35 * Math.min(1, b.speed / 22));
      this.boatB[n].set(cls.halfLen, cls.halfBeam, draft, b.speed);
      const wet = Math.min(1, b.wet * 1.6);
      this.boatC[n].set(0, wet, b.propInWater ? Math.max(0.15, Math.abs(b.controls.throttle)) : 0, 0);
      r._simIdx = n;
      n++;
    }
    this.mat.uniforms.uBoats.value = n;

    this.acc = Math.min(this.acc + dt, STEP * 4);
    const r = this.renderer, old = r.getRenderTarget();
    const u = this.mat.uniforms, fu = this.flowMat.uniforms;
    let first = true;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.time += STEP;
      // the slam impulses apply on one step only
      for (const rc of racers) {
        if (rc._simIdx === undefined) continue;
        const s = this.slam.get(rc.boat);
        if (s && first) this.boatC[rc._simIdx].x = s * 0.2; else this.boatC[rc._simIdx].x = 0;
      }
      u.uShift.value.set(first ? (cx - this.centre.x) / CELL : 0, first ? (cz - this.centre.y) / CELL : 0);
      // texture v runs with world +z (uv.y = 0 at the min-z edge)
      u.uCentre.value.set(cx, cz);
      u.uTime.value = this.time;
      u.uRipN.value = first ? this.ripN : 0;

      // 1) surface flow (reads the previous height, writes the new flow)
      fu.uPrev.value = this.rt[this.cur].texture;
      fu.uFlowPrev.value = this.flow[this.fcur].texture;
      r.setRenderTarget(this.flow[1 - this.fcur]);
      r.render(this.flowScene, this.cam);
      this.fcur = 1 - this.fcur;

      // 2) waves, foam and slick (foam/slick advected by the new flow)
      u.uPrev.value = this.rt[this.cur].texture;
      u.uFlow.value = this.flow[this.fcur].texture;
      r.setRenderTarget(this.rt[1 - this.cur]);
      r.render(this.scene, this.cam);
      this.cur = 1 - this.cur;
      if (first) this.centre.set(cx, cz);
      first = false;
    }
    if (!first) { this.slam.clear(); this.ripN = 0; }
    for (const rc of racers) rc._simIdx = undefined;
    r.setRenderTarget(old);
    this.uniforms.uSim.value = this.rt[this.cur].texture;
    this.uniforms.uSimFlow.value = this.flow[this.fcur].texture;
    this.uniforms.uSimInfo.value.set(this.centre.x, this.centre.y, SIZE, 1);
    this._readBack();
  }

  dispose() {
    for (const t of this.rt) t.dispose();
    for (const t of this.flow) t.dispose();
    this.readRT.dispose();
    this.mat.dispose(); this.flowMat.dispose(); this.readMat.dispose();
  }
}
