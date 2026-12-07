import * as THREE from 'three';

// Ambient tint for spray and wake foam (dimmed and cooled on night maps).
export const FX_TINT = { value: new THREE.Color(1, 1, 1) };
// direction towards the sun (spray glows when backlit)
export const FX_SUN = { value: new THREE.Vector3(0, 1, 0) };

// ---------------------------------------------------------------------------
// Particle pool rendered as a single Points cloud (spray, sparks, smoke...)
// ---------------------------------------------------------------------------
const LAND_MAX = 40;
export class Particles {
  constructor(max = 4000) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.soft = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.cursor = 0;
    // water-landing hook: onLand(x, z, size) is called (max LAND_MAX per frame,
    // biggest first) when a sizeable droplet falls back through the water
    // surface. waterHeight(x, z) -> y of the surface (defaults to y = 0).
    this.onLand = null;
    this.waterHeight = null;
    this.lands = new Uint8Array(max);
    this._lx = new Float32Array(LAND_MAX); this._lz = new Float32Array(LAND_MAX); this._ls = new Float32Array(LAND_MAX);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('soft', new THREE.BufferAttribute(this.soft, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 }, uTint: FX_TINT, uSunDir: FX_SUN },
      vertexShader: /* glsl */ `
        attribute float size; attribute float alpha; attribute vec3 color; attribute float soft;
        varying float vA; varying vec3 vC; varying float vFwd; varying float vSmall;
        uniform float uScale;
        uniform vec3 uSunDir;
        void main() {
          vC = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // fade out particles right in front of the lens
          vA = alpha * smoothstep(3.0, 9.0, -mv.z);
          // water droplets light up when you look towards the sun through them
          vec3 vd = normalize(position - cameraPosition);
          vFwd = pow(max(dot(vd, uSunDir), 0.0), 6.0);
          vSmall = 1.0 - soft;
          // beads stay pinpoint-small (big round beads read as bubbles); mist can be large
          gl_PointSize = min(size * uScale / max(1.0, -mv.z), mix(110.0, 9.0, vSmall));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vC; varying float vFwd; varying float vSmall;
        uniform vec3 uTint;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = dot(d, d);
          if (r > 0.25) discard;
          // droplets are crisp beads, mist is a soft gaussian puff
          float soft = exp(-r * 14.0);
          float bead = smoothstep(0.25, 0.12, r) * (0.7 + 0.3 * smoothstep(0.08, 0.0, dot(d + 0.12, d + 0.12)));
          // real droplets are clear: faint against the light, glinting toward the sun
          float a = vA * mix(soft, bead * (0.22 + 0.4 * vFwd), vSmall);
          float sat = max(vC.r, max(vC.g, vC.b)) - min(vC.r, min(vC.g, vC.b));
          float water = 1.0 - smoothstep(0.1, 0.4, sat);
          vec3 c = vC * (1.0 + vFwd * 1.4 * water * vSmall);
          // spray/foam (unsaturated) takes the ambient tint; fire stays bright
          gl_FragColor = vec4(c * mix(vec3(1.0), uTint, water), a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  emit(x, y, z, vx, vy, vz, opts) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    const c = opts.color;
    this.col[k] = c.r; this.col[k + 1] = c.g; this.col[k + 2] = c.b;
    this.life[i] = this.maxLife[i] = opts.life ?? 1;
    this.size[i] = opts.size ?? 0.5;
    this.grav[i] = opts.gravity ?? 9.81;
    this.grow[i] = opts.grow ?? 0;
    this.drag[i] = opts.drag ?? 0.5;
    this.alpha[i] = opts.alpha ?? 1;
    // soft = gaussian puff (mist, smoke, fire); otherwise a crisp droplet bead
    this.soft[i] = opts.soft ?? ((opts.size ?? 0.5) >= 0.3 ? 1 : 0);
    this.baseAlpha = this.baseAlpha || new Float32Array(this.max);
    this.baseAlpha[i] = opts.alpha ?? 1;
    // beads of water (not mist/fire/smoke) can land back on the surface
    this.lands[i] = (this.grav[i] >= 8 && this.size[i] >= 0.06 && this.size[i] < 0.4) ? 1 : 0;
  }

  update(dt) {
    const p = this.pos, v = this.vel;
    const cb = this.onLand, wh = this.waterHeight, lands = this.lands;
    let nl = 0, minI = 0;
    const ls = this._ls;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const k = i * 3;
      const dr = Math.exp(-this.drag[i] * dt);
      v[k] *= dr; v[k + 1] = v[k + 1] * dr - this.grav[i] * dt; v[k + 2] *= dr;
      p[k] += v[k] * dt; p[k + 1] += v[k + 1] * dt; p[k + 2] += v[k + 2] * dt;
      if (cb && lands[i] && v[k + 1] < 0 && p[k + 1] < 3) {
        const wy = wh ? wh(p[k], p[k + 2]) : 0;
        if (p[k + 1] <= wy) {
          this.life[i] = 0; this.alpha[i] = 0; lands[i] = 0;
          const sz = this.size[i];
          if (nl < LAND_MAX) {
            this._lx[nl] = p[k]; this._lz[nl] = p[k + 2]; ls[nl] = sz;
            if (++nl === LAND_MAX) { minI = 0; for (let j = 1; j < LAND_MAX; j++) if (ls[j] < ls[minI]) minI = j; }
          } else if (sz > ls[minI]) {
            this._lx[minI] = p[k]; this._lz[minI] = p[k + 2]; ls[minI] = sz;
            minI = 0; for (let j = 1; j < LAND_MAX; j++) if (ls[j] < ls[minI]) minI = j;
          }
          continue;
        }
      }
      this.size[i] += this.grow[i] * dt;
      const t = this.life[i] / this.maxLife[i];
      this.alpha[i] = this.baseAlpha[i] * Math.min(1, t * 2.5);
    }
    for (let j = 0; j < nl; j++) cb(this._lx[j], this._lz[j], ls[j]);
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.soft.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Wake: a foam ribbon trailing each boat, spreading and fading with age.
// ---------------------------------------------------------------------------
const WAKE_N = 60;
export class Wake {
  constructor() {
    this.pts = []; // {x,z,rx,rz,age,str}
    this.timer = 0;
    const g = new THREE.BufferGeometry();
    this.posArr = new Float32Array(WAKE_N * 2 * 3);
    this.alphaArr = new Float32Array(WAKE_N * 2);
    this.uvArr = new Float32Array(WAKE_N * 2 * 2);
    const idx = [];
    for (let i = 0; i < WAKE_N - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alphaArr, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uvArr, 2).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.mesh = new THREE.Mesh(g, Wake.material());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  static material() {
    if (Wake._mat) return Wake._mat;
    Wake._mat = new THREE.ShaderMaterial({
      uniforms: { uTint: FX_TINT },
      vertexShader: /* glsl */ `
        attribute float alpha; varying float vA; varying vec2 vUv;
        void main() { vA = alpha; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec2 vUv;
        uniform vec3 uTint;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float streak = 0.55 + 0.45 * sin(vUv.x * 18.0 + vUv.y * 0.7) * sin(vUv.y * 2.3);
          float centre = smoothstep(0.0, 0.5, edge);
          float rim = smoothstep(0.75, 0.95, 1.0 - edge) * 1.2; // V-shaped outer edges
          float a = vA * clamp(centre * 0.6 * streak + rim, 0.0, 1.0);
          gl_FragColor = vec4(vec3(0.97) * uTint, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    return Wake._mat;
  }

  update(dt, boat, waves, time) {
    for (const p of this.pts) p.age += dt;
    while (this.pts.length && this.pts[0].age > 4.5) this.pts.shift();
    this.timer += dt;
    const stern = boat.pos.clone().addScaledVector(boat.fwd, -2.6);
    const speed = boat.speed;
    if (this.timer > 0.07) {
      this.timer = 0;
      const str = boat.propInWater && boat.wet > 0.05 ? Math.min(1, speed / 14) : 0;
      this.pts.push({ x: stern.x, z: stern.z, rx: boat.right.x, rz: boat.right.z, age: 0, str, d: (this.pts.at(-1)?.d ?? 0) + speed * 0.07 });
      if (this.pts.length > WAKE_N) this.pts.shift();
    }
    const n = this.pts.length;
    for (let i = 0; i < WAKE_N; i++) {
      const p = this.pts[Math.max(0, n - 1 - i)] || { x: stern.x, z: stern.z, rx: 1, rz: 0, age: 9, str: 0, d: 0 };
      const live = i < n;
      const w = 0.9 + p.age * 2.2;
      const h = waves.heightAt(p.x, p.z, time) + 0.06;
      const k = i * 6;
      this.posArr[k] = p.x - p.rx * w; this.posArr[k + 1] = h; this.posArr[k + 2] = p.z - p.rz * w;
      this.posArr[k + 3] = p.x + p.rx * w; this.posArr[k + 4] = h; this.posArr[k + 5] = p.z + p.rz * w;
      const a = live ? p.str * Math.max(0, 1 - p.age / 4.5) * 0.85 : 0;
      this.alphaArr[i * 2] = a; this.alphaArr[i * 2 + 1] = a;
      this.uvArr[i * 4] = 0; this.uvArr[i * 4 + 1] = p.d * 0.15;
      this.uvArr[i * 4 + 2] = 1; this.uvArr[i * 4 + 3] = p.d * 0.15;
    }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
    g.attributes.uv.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Emission helpers
// ---------------------------------------------------------------------------
const WHITE = new THREE.Color(1, 1, 1);
const SPRAY = new THREE.Color(0.92, 0.97, 1.0);
const DRIFT_COLORS = [null, new THREE.Color('#4fc3ff'), new THREE.Color('#ff9a1f'), new THREE.Color('#d05bff')];
const FLAME = new THREE.Color('#ffb347');
const SMOKE = new THREE.Color('#555555');
const FIRE = new THREE.Color('#ff5a1f');

const MIST = new THREE.Color(0.86, 0.92, 0.96);
const rr = (a, b) => a + Math.random() * (b - a);

export function emitBoatFx(fx, boat, dt, driftLevel, hull = { halfLen: 3.2, halfBeam: 1.1 }) {
  const speed = boat.speed;
  const onWater = boat.wet > 0.05;
  const r = boat.right, f = boat.fwd, p = boat.pos, v = boat.vel;
  const L = hull.halfLen, Bm = hull.halfBeam;
  const wl = p.y - 0.25; // roughly the waterline
  if (onWater && speed > 5) {
    const sp = Math.min(1, speed / 40);
    // bow sheet: the hull splits the water about a third back from the bow and
    // throws a thin fan of droplets out and up on both sides
    const n = Math.min(14, speed * dt * 22);
    for (let i = 0; i < n; i++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const at = L * rr(0.05, 0.45);
      const bx = p.x + f.x * at + r.x * side * Bm * 0.95, bz = p.z + f.z * at + r.z * side * Bm * 0.95;
      const out = rr(1.5, 3.0) + speed * rr(0.08, 0.2);
      const up = rr(1.0, 2.2) + speed * rr(0.04, 0.11);
      fx.emit(bx, wl, bz,
        r.x * side * out + v.x * 0.8 - f.x * speed * 0.1, up, r.z * side * out + v.z * 0.8 - f.z * speed * 0.1,
        { color: SPRAY, life: rr(0.35, 0.7), size: rr(0.025, 0.055), grow: 0.02, alpha: 0.55, gravity: 11, drag: 0.6, soft: 0 });
    }
    // whisker spray: a translucent sheet peeling off each chine just aft of the
    // bow, low and flat, fanning out and back (soft, so it reads as a veil)
    for (let k = 0, m = Math.min(6, speed * dt * 6); k < m; k++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const at = L * rr(0.1, 0.4);
      const bx = p.x + f.x * at + r.x * side * Bm, bz = p.z + f.z * at + r.z * side * Bm;
      const out = rr(2.5, 4.5) + speed * 0.12;
      fx.emit(bx, wl + 0.05, bz,
        r.x * side * out + v.x * 0.75, rr(0.8, 1.8) + speed * 0.03, r.z * side * out + v.z * 0.75,
        { color: SPRAY, life: rr(0.3, 0.5), size: rr(0.3, 0.5), grow: 1.1, alpha: 0.045 + 0.03 * sp, gravity: 7, drag: 1.2, soft: 1 });
    }
    // fine mist drifting off the sheets
    for (let k = 0, m = speed * dt * 4; k < m; k++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const bx = p.x + f.x * L * 0.1 + r.x * side * (Bm + 0.8), bz = p.z + f.z * L * 0.1 + r.z * side * (Bm + 0.8);
      fx.emit(bx, wl + 0.6, bz, r.x * side * 2 + v.x * 0.45, rr(0.5, 1.5), r.z * side * 2 + v.z * 0.45,
        { color: MIST, life: rr(0.7, 1.2), size: rr(0.6, 1.0) * (0.6 + sp), grow: 1.4, alpha: 0.03, gravity: 0.6, drag: 1.6 });
    }
    // hard carving: the outside chine throws a curtain of spray
    const carve = Math.abs(boat.slip);
    if (carve > 0.12 && speed > 10) {
      const side = boat.slip > 0 ? -1 : 1;
      const m = Math.min(10, carve * speed * dt * 40);
      for (let i = 0; i < m; i++) {
        const at = rr(-L * 0.9, L * 0.2);
        const bx = p.x + f.x * at + r.x * side * Bm, bz = p.z + f.z * at + r.z * side * Bm;
        fx.emit(bx, wl, bz,
          r.x * side * rr(3, 7) + v.x * 0.6, rr(2, 4.5) + carve * speed * 0.12, r.z * side * rr(3, 7) + v.z * 0.6,
          { color: SPRAY, life: rr(0.5, 0.9), size: rr(0.03, 0.065), grow: 0.02, alpha: 0.5, gravity: 10, drag: 0.5, soft: 0 });
      }
    }
  }
  // rooster tail: a column of water thrown up and back by the prop, taller
  // with speed, collapsing into mist
  if (boat.propInWater && boat.controls.throttle > 0.2 && speed > 3) {
    const sx = p.x - f.x * (L + 0.4), sz = p.z - f.z * (L + 0.4);
    const sp = Math.min(1, speed / 40);
    const n = Math.min(26, speed * dt * 30);
    for (let i = 0; i < n; i++) {
      const back = rr(3, 7) + speed * 0.15;
      fx.emit(sx + rr(-0.25, 0.25), wl, sz + rr(-0.25, 0.25),
        -f.x * back + v.x * 0.85 + rr(-0.8, 0.8), rr(2.5, 4) + sp * rr(4, 8), -f.z * back + v.z * 0.85 + rr(-0.8, 0.8),
        { color: WHITE, life: rr(0.7, 1.2), size: rr(0.03, 0.07), grow: 0.02, alpha: 0.5, gravity: 9.81, drag: 0.4, soft: 0 });
    }
    // the plume body: soft spray that leaves the transom steeply, hangs and
    // falls back in an arch well behind the boat (taller and longer with speed)
    if (speed > 9) {
      const rt = smoothstep01((speed - 9) / 22);
      const m2 = Math.min(10, speed * dt * 12 * rt);
      for (let i = 0; i < m2; i++) {
        const lift = rr(3, 5) + rt * rr(2, 4); // about 2-4 m high: an arch, not a column
        fx.emit(sx + rr(-0.2, 0.2), wl + 0.15, sz + rr(-0.2, 0.2),
          -f.x * rr(3, 6) + v.x * rr(0.72, 0.88) + rr(-0.5, 0.5), lift, -f.z * rr(3, 6) + v.z * rr(0.72, 0.88) + rr(-0.5, 0.5),
          { color: SPRAY, life: rr(0.8, 1.2), size: rr(0.25, 0.4), grow: 0.8, alpha: 0.07 + 0.06 * rt, gravity: 9.81, drag: 0.35, soft: 1 });
      }
    }
    for (let k = 0, m = speed * dt * 2; k < m; k++) {
      fx.emit(sx, wl + 0.5 + sp * 0.8, sz, -f.x * 3 + v.x * 0.7, rr(0.6, 1.6), -f.z * 3 + v.z * 0.7,
        { color: MIST, life: rr(1.0, 1.6), size: rr(0.8, 1.4) * (0.5 + sp), grow: 1.8, alpha: 0.03, gravity: 0.4, drag: 1.4 });
    }
  }
  // drift sparks
  if (driftLevel > 0) {
    const c = DRIFT_COLORS[driftLevel];
    for (let i = 0; i < 3; i++) {
      const side = boat.slip > 0 ? 1 : -1;
      const sx = p.x - f.x * 2.8 + r.x * side * 0.9, sz = p.z - f.z * 2.8 + r.z * side * 0.9;
      fx.emit(sx, p.y + 0.1, sz, (Math.random() - 0.5) * 4 - f.x * 3, 2 + Math.random() * 3, (Math.random() - 0.5) * 4 - f.z * 3,
        { color: c, life: 0.35, size: 0.35, gravity: 12, alpha: 1 });
    }
  }
  // (boost flame: drawn by the jet exhaust flames in exhaustFx.js)
}
const smoothstep01 = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

// Landing / impact splash: a crown of droplets thrown from the hull's
// outline, sheets fanning sideways, a heavy core and lingering mist.
export function emitSplash(fx, x, y, z, strength = 1, boat = null) {
  const s = Math.min(2, strength);
  const f = boat ? boat.fwd : { x: 0, z: 1 }, r = boat ? boat.right : { x: 1, z: 0 };
  const vx = boat ? boat.vel.x * 0.5 : 0, vz = boat ? boat.vel.z * 0.5 : 0;
  // crown droplets round the hull outline
  for (let i = 0; i < Math.floor(140 * s); i++) {
    const a = Math.random() * Math.PI * 2;
    const ex = Math.cos(a), ez = Math.sin(a);
    const ox = r.x * ex * 1.3 + f.x * ez * 3, oz = r.z * ex * 1.3 + f.z * ez * 3;
    const out = rr(2, 7) * s;
    fx.emit(x + ox, y - 0.2, z + oz, ox * out * 0.35 + vx, rr(3, 8) * s, oz * out * 0.35 + vz,
      { color: SPRAY, life: rr(0.7, 1.3), size: rr(0.06, 0.13), grow: 0.03, alpha: 0.65, gravity: 10, drag: 0.4, soft: 0 });
  }
  // side sheets (the hull slaps flat and squirts water out sideways)
  for (const side of [-1, 1]) for (let i = 0; i < Math.floor(40 * s); i++) {
    const at = rr(-2.5, 2.5);
    fx.emit(x + r.x * side * 1.2 + f.x * at, y - 0.2, z + r.z * side * 1.2 + f.z * at,
      r.x * side * rr(5, 11) * s + vx, rr(1.5, 4) * s, r.z * side * rr(5, 11) * s + vz,
      { color: SPRAY, life: rr(0.5, 0.9), size: rr(0.07, 0.14), grow: 0.03, alpha: 0.6, gravity: 10, drag: 0.5, soft: 0 });
  }
  // mist
  for (let i = 0; i < Math.floor(14 * s); i++) {
    const a = Math.random() * Math.PI * 2, d = rr(0, 3);
    fx.emit(x + Math.cos(a) * d, y + rr(0.2, 1.5), z + Math.sin(a) * d, Math.cos(a) * rr(1, 3) + vx * 0.5, rr(1, 3) * s, Math.sin(a) * rr(1, 3) + vz * 0.5,
      { color: MIST, life: rr(1.4, 2.4), size: rr(1.5, 2.8), grow: 2.4, alpha: 0.2, gravity: 0.5, drag: 1.5 });
  }
}

export function emitExplosion(fx, x, y, z) {
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2, s = 4 + Math.random() * 12;
    fx.emit(x, y + 0.5, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 4, Math.sin(a) * Math.cos(e) * s,
      { color: i % 3 ? FIRE : FLAME, life: 0.5 + Math.random() * 0.4, size: 1.0 + Math.random(), grow: 2, gravity: 2, drag: 2, alpha: 1 });
  }
  for (let i = 0; i < 30; i++) {
    fx.emit(x + (Math.random() - 0.5) * 2, y + 1, z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3, 3 + Math.random() * 3, (Math.random() - 0.5) * 3,
      { color: SMOKE, life: 1.6 + Math.random(), size: 1.5, grow: 3, gravity: -0.5, drag: 1, alpha: 0.6 });
  }
  emitSplash(fx, x, y, z, 1.6);
}
