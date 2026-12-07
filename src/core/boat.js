import * as THREE from 'three';
import { clamp } from './noise.js';

// Rigid-body powerboat simulation.
// Local frame: forward = -Z, right = +X, up = +Y. Origin = centre of mass.
//
// Forces modelled:
//  - buoyancy + heave damping at hull sample points (on Gerstner waves)
//  - hull drag with a planing "hump", lift at speed
//  - lateral hull grip split between bow and stern (bicycle model):
//    the bow digs in when trimmed down / off throttle, lifts when planing
//  - outboard thrust that steers by vectoring at the transom
//  - trim (bow up/down), banking into turns, righting moment
//  - terrain / ramp / rock contacts, air drag, a little air control

const G = 9.81;
const RHO_G = 1000 * G;

export const SPEC = {
  mass: 900,
  inertia: new THREE.Vector3(3400, 3900, 1150), // pitch(x), yaw(y), roll(z)
  maxThrust: 8600,
  reverseThrust: 3200,
  maxSteer: 0.5,
  steerRate: 3.0,
  dragLinear: 22,
  dragQuad: 5.0,
  hump: 1500,
  latLinear: 160,
  latQuadFront: 190,
  latQuadRear: 265,
  lift: 1.2,
  yawDamp: 2500,
  angDamp: 900,
  bank: 85,
  trimTorque: 2600,
  righting: 2600,
  heaveDamp: 1800,
  buoyCap: 0.3, // max submersion depth that still adds buoyancy (m)
  liftOffDamp: 3.2, // heave damping multiplier while rising
  airDrag: 0.35,
};

// [x, y, z, area, group]  group: 0 bow, 1 stern, 2 deck
const HULL = [
  [-0.45, -0.25, -2.6, 1.0, 0], [0.45, -0.25, -2.6, 1.0, 0],
  [-0.95, -0.32, -1.1, 1.9, 0], [0.95, -0.32, -1.1, 1.9, 0],
  [-1.0, -0.36, 0.6, 2.0, 1], [1.0, -0.36, 0.6, 2.0, 1],
  [-0.95, -0.36, 2.4, 1.9, 1], [0.95, -0.36, 2.4, 1.9, 1],
  [-0.9, 0.55, -1.5, 1.2, 2], [0.9, 0.55, -1.5, 1.2, 2],
  [-0.9, 0.55, 1.8, 1.2, 2], [0.9, 0.55, 1.8, 1.2, 2],
];
const CONTACT = [
  ...HULL.map((h) => [h[0], h[1], h[2]]),
  [0, 0.15, -3.3], [0, -0.3, -3.0], [0, -0.3, 3.0],
];

const _w = new THREE.Vector3(), _r = new THREE.Vector3(), _vp = new THREE.Vector3();
const _f = new THREE.Vector3(), _t = new THREE.Vector3(), _tmp = new THREE.Vector3();
const _qi = new THREE.Quaternion(), _dq = new THREE.Quaternion();
const _ground = {};

export class Boat {
  constructor(opts = {}) {
    this.spec = { ...SPEC, ...(opts.spec || {}) };
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.angVel = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, -1);
    this.right = new THREE.Vector3(1, 0, 0);
    this.up = new THREE.Vector3(0, 1, 0);

    this.controls = { throttle: 0, steer: 0, trim: 0, airPitch: 0 };
    this.steerAngle = 0;
    this.trim = 0; // -1 bow down .. +1 bow up

    // gameplay state
    this.thrustMult = 1;
    this.boostTime = 0;
    this.boostPower = 0;
    this.stunTime = 0;
    this.shieldTime = 0;
    this.launchTime = 0; // brief window after a launch where the water can't hold the hull down
    this.recoverTime = 0; // after an explosion launch: extra righting so the boat lands upright
    this.hitBaseY = 0;
    this.locked = true; // engine locked before the start

    // telemetry (read by HUD / effects / AI)
    this.wet = 0;
    this.wetFront = 0;
    this.wetRear = 0;
    this.propInWater = true;
    this.grounded = false;
    this.scraping = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.slip = 0;
    this.airTime = 0;
    this.lastImpact = 0;
    this.F = new THREE.Vector3();
    this.T = new THREE.Vector3();
    // slow running average of the wake height felt at each hull point and the
    // prop (see _wake): subtracting it removes the boat's own steady wake
    this._wakeAvg = new Float32Array(HULL.length + 1);
    this._wakeInit = false;
  }

  // Other boats' wakes at hull point i. The simulated field also holds this
  // boat's own displacement hollow and bow wave, which travel with it and so
  // look steady from on board; a high-pass (raw minus a ~0.6 s running mean
  // per hull point) keeps the wakes you cross and drops your own.
  _wake(i, waves, x, z, dt) {
    if (!waves.wake) return 0;
    const raw = waves.wakeAt(x, z);
    if (!this._wakeInit) this._wakeAvg[i] = raw;
    this._wakeAvg[i] += (raw - this._wakeAvg[i]) * Math.min(1, dt / Boat.WAKE_TC);
    return (raw - this._wakeAvg[i]) * Boat.WAKE_GAIN;
  }

  place(x, y, z, heading) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    // heading: angle of travel direction in xz (atan2(tz, tx))
    // local forward -Z must map to (cos h, 0, sin h)
    this.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading - Math.PI / 2);
    this.steerAngle = 0;
    this._wakeInit = false;
    this._axes();
  }

  _axes() {
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
  }

  _addForceAt(force, r) {
    this.F.add(force);
    this.T.add(_tmp.crossVectors(r, force));
  }

  step(dt, world) {
    const S = this.spec;
    const waves = world.waves;
    const t = world.time;
    const m = S.mass;
    this._axes();
    const F = this.F.set(0, -m * G, 0);
    const T = this.T.set(0, 0, 0);
    const c = this.controls;

    // --- buoyancy -------------------------------------------------------
    let wf = 0, wr = 0, nf = 0, nr = 0;
    // on a sloping river the surface itself rises/falls under a moving hull:
    // damp heave relative to that, or the boat gets dragged under going uphill
    let surfVy = 0;
    const terr = world.terrain;
    if (terr && terr.level) {
      const h = 0.1;
      const l0 = terr.levelAt(this.pos.x, this.pos.z);
      const l1 = terr.levelAt(this.pos.x + this.vel.x * h, this.pos.z + this.vel.z * h);
      if (l0 > -50 && l1 > -50) surfVy = Math.max(-3, Math.min(3, (l1 - l0) / h));
    }
    for (let i = 0; i < HULL.length; i++) {
      const hp = HULL[i];
      _r.set(hp[0], hp[1], hp[2]).applyQuaternion(this.quat);
      _w.copy(_r).add(this.pos);
      _vp.crossVectors(this.angVel, _r).add(this.vel);
      const d = waves.heightAt(_w.x, _w.z, t) + this._wake(i, waves, _w.x, _w.z, dt) - _w.y;
      if (hp[4] === 0) nf++; else if (hp[4] === 1) nr++;
      if (d > 0) {
        if (hp[4] === 0) wf += Math.min(1, d / 0.08);
        else if (hp[4] === 1) wr += Math.min(1, d / 0.08);
        // capped near the surface (keeps the hull from skipping), but a hull
        // pushed well under gets its full displacement back
        const dd = Math.min(d, S.buoyCap) + Math.max(0, d - 0.7);
        const area = hp[3];
        // water clings to a hull lifting out of it (suction / added mass),
        // so rising is damped harder than sinking
        const vy = _vp.y - surfVy;
        const damp = S.heaveDamp * (vy > 0 ? S.liftOffDamp : 1) * (this.launchTime > 0 ? 0.03 : 1);
        const fy = RHO_G * area * dd - area * damp * vy;
        _f.set(0, fy, 0);
        this._addForceAt(_f, _r);
      }
    }
    this.wetFront = wf / nf;
    this.wetRear = wr / nr;
    const wet = (this.wetFront + this.wetRear) * 0.5;
    this.wet = wet;
    const wetEff = Math.min(1, wet * 1.6);

    // --- hydrodynamics --------------------------------------------------
    const vf = this.vel.dot(this.fwd);
    const vl = this.vel.dot(this.right);
    this.forwardSpeed = vf;
    this.lateralSpeed = vl;
    const speed = Math.abs(vf);
    const trim = this.trim;
    const thr = this.locked ? 0 : clamp(c.throttle, -1, 1);

    if (wet > 0) {
      // longitudinal drag + planing hump
      const hump = S.hump * Math.exp(-(((speed - 7) / 3.5) ** 2)) * (1 + 0.35 * trim);
      const drag = S.dragLinear * vf + S.dragQuad * (1 - 0.12 * trim) * vf * speed + Math.sign(vf) * hump;
      _f.copy(this.fwd).multiplyScalar(-drag * wetEff);
      F.add(_f);

      // lateral grip at bow and stern (local lateral velocity at each)
      const planing = clamp((speed - 10) / 20, 0, 1);
      const gripFront = this.wetFront * (1 - 0.35 * trim) * (1 + 0.45 * (1 - Math.max(0, thr))) * (1 - 0.35 * planing);
      const gripRear = this.wetRear * (1 - 0.15 * trim) * (1 - 0.3 * (1 - Math.max(0, thr)) * planing);
      for (let k = 0; k < 2; k++) {
        const z = k === 0 ? -1.3 : 1.6;
        const grip = k === 0 ? gripFront : gripRear;
        const q2 = k === 0 ? S.latQuadFront : S.latQuadRear;
        _r.set(0, 0.12, z).applyQuaternion(this.quat); // lateral pressure centre just above CoM: the hull leans into the turn
        _vp.crossVectors(this.angVel, _r).add(this.vel);
        const lv = _vp.dot(this.right);
        const lat = -(S.latLinear * lv + q2 * lv * Math.abs(lv)) * grip;
        _f.copy(this.right).multiplyScalar(lat);
        this._addForceAt(_f, _r);
      }

      // planing lift, slightly forward of CoM
      if (vf > 0) {
        _r.set(0, 0, -0.3).applyQuaternion(this.quat);
        _f.copy(this.up).multiplyScalar(S.lift * vf * vf * wet);
        this._addForceAt(_f, _r);
      }

      const yawRate = this.angVel.dot(this.up);
      T.addScaledVector(this.up, -S.yawDamp * yawRate * wetEff);
      T.addScaledVector(this.angVel, -S.angDamp * wetEff);
      // bank into the turn (right side down when turning right)
      // (yaw rate capped so collision spins can't roll the hull over)
      const bankYaw = Math.max(-0.8, Math.min(0.8, yawRate));
      T.addScaledVector(this.fwd, -bankYaw * Math.min(speed, 30) * S.bank * 2.0 * wetEff);
      // trim: bow up/down
      T.addScaledVector(this.right, trim * Math.min(1, speed / 14) * S.trimTorque * wetEff);
      // righting moment toward upright
      _tmp.crossVectors(this.up, _w.set(0, 1, 0));
      T.addScaledVector(_tmp, S.righting * wetEff * 1.5);
    }

    // --- explosion-launch recovery: ceiling on the throw + self-righting ----
    if (this.recoverTime > 0) {
      if (this.vel.y > 0 && this.pos.y > this.hitBaseY + 8) this.vel.y *= 0.85;
      if (wet > 0) {
        _tmp.crossVectors(this.up, _w.set(0, 1, 0));
        T.addScaledVector(_tmp, 9000 * wetEff);
        if (this.up.y < -0.3) T.addScaledVector(this.fwd, 9000 * wetEff * (this.right.y >= 0 ? 1 : -1));
        T.addScaledVector(this.angVel, -2500 * wetEff);
      }
    }

    // --- thrust ---------------------------------------------------------
    const target = clamp(c.steer, -1, 1) * S.maxSteer;
    const ds = target - this.steerAngle;
    this.steerAngle += clamp(ds, -S.steerRate * dt, S.steerRate * dt);
    _r.set(0, -0.45, 2.9).applyQuaternion(this.quat);
    _w.copy(_r).add(this.pos);
    const hs = waves.heightAt(_w.x, _w.z, t) + this._wake(HULL.length, waves, _w.x, _w.z, dt);
    this._wakeInit = true;
    this.propInWater = hs > _w.y - 0.25;
    if (this.propInWater && this.stunTime <= 0 && thr !== 0) {
      const boost = this.boostTime > 0 ? 1 + this.boostPower : 1;
      const mag = thr > 0 ? thr * S.maxThrust * boost * this.thrustMult : thr * S.reverseThrust;
      const a = this.steerAngle;
      _f.copy(this.fwd).multiplyScalar(Math.cos(a)).addScaledVector(this.right, -Math.sin(a)).multiplyScalar(mag);
      this._addForceAt(_f, _r);
    }

    // --- air ------------------------------------------------------------
    F.addScaledVector(this.vel, -S.airDrag * this.vel.length());
    if (wet <= 0 && !this.grounded) {
      T.addScaledVector(this.right, c.airPitch * 3200);
      T.addScaledVector(this.up, -c.steer * 1200);
      _tmp.crossVectors(this.up, _w.set(0, 1, 0));
      T.addScaledVector(_tmp, 900);
      T.addScaledVector(this.angVel, -250);
    }

    // --- contacts -------------------------------------------------------
    this.grounded = false;
    this.onRamp = false;
    let scrape = 0;
    for (let i = 0; i < CONTACT.length; i++) {
      const cp = CONTACT[i];
      _r.set(cp[0], cp[1], cp[2]).applyQuaternion(this.quat);
      _w.copy(_r).add(this.pos);
      world.groundAt(_w.x, _w.y, _w.z, _ground);
      if (_w.y < _ground.h) {
        _vp.crossVectors(this.angVel, _r).add(this.vel);
        let gnx = _ground.nx, gny = _ground.ny, gnz = _ground.nz;
        let pen = (_ground.h - _w.y) * gny;
        // steep walls (quays, cliffs) push sideways only, so a hull hitting
        // a wall slides along it instead of being launched up and over
        const wall = !_ground.ramp && gny < 0.7;
        if (wall) {
          const hl = Math.hypot(gnx, gnz) || 1;
          pen = Math.min(pen / hl, 1.2);
          gnx /= hl; gnz /= hl; gny = 0;
        }
        const vn = _vp.x * gnx + _vp.y * gny + _vp.z * gnz;
        let fn = Math.min(200000 * pen - 9000 * vn, 70000);
        if (fn <= 0) continue;
        if (!wall) this.grounded = true;
        if (_ground.ramp) this.onRamp = true;
        if (-vn > this.lastImpact) this.lastImpact = -vn;
        _f.set(gnx, gny, gnz).multiplyScalar(fn);
        // friction
        _vp.addScaledVector(_tmp.set(gnx, gny, gnz), -vn);
        const vt = _vp.length();
        if (vt > 1e-3) {
          // ramps are slick; walls let the hull slide along them
          const mu = _ground.ramp ? 0.04 : wall ? 0.15 : 0.55;
          const ft = Math.min(mu * fn, (m / CONTACT.length) * vt / dt * 0.5);
          _f.addScaledVector(_vp, -ft / vt);
          if (!_ground.ramp) scrape += vt;
        }
        this._addForceAt(_f, _r);
      }
    }
    // rocks (spheres)
    const rocks = world.rocks;
    for (let k = 0; k < rocks.length; k++) {
      const rk = rocks[k];
      const dx = rk.x - this.pos.x, dz = rk.z - this.pos.z;
      const lim = rk.r + 3.6;
      if (dx * dx + dz * dz > lim * lim) continue;
      for (let i = 0; i < CONTACT.length; i++) {
        const cp = CONTACT[i];
        _r.set(cp[0], cp[1], cp[2]).applyQuaternion(this.quat);
        _w.copy(_r).add(this.pos);
        // pillars are vertical cylinders: push sideways only
        _tmp.set(_w.x - rk.x, rk.kind === 'pillar' ? 0 : _w.y - rk.y, _w.z - rk.z);
        const d = _tmp.length();
        if (d >= rk.r || d < 1e-4) continue;
        _tmp.multiplyScalar(1 / d);
        _vp.crossVectors(this.angVel, _r).add(this.vel);
        const vn = _vp.dot(_tmp);
        const fn = Math.min(220000 * (rk.r - d) - 9000 * vn, 90000);
        if (fn <= 0) continue;
        if (-vn > this.lastImpact) this.lastImpact = -vn;
        _f.copy(_tmp).multiplyScalar(fn);
        this._addForceAt(_f, _r);
      }
    }
    this.scraping = scrape;
    if (this.onRamp) {
      // ramps are built for launching: stop the stern kicking the nose down
      // as the bow leaves the lip, and keep the hull straight on the ramp
      T.addScaledVector(this.right, -this.angVel.dot(this.right) * 26000);
      T.addScaledVector(this.fwd, -this.angVel.dot(this.fwd) * 22000);
      _tmp.crossVectors(this.up, _w.set(0, 1, 0));
      T.addScaledVector(this.fwd, _tmp.dot(this.fwd) * 30000);
      this.rampLaunch = 0.35;
    }

    // --- integrate (semi-implicit Euler) ---------------------------------
    this.vel.addScaledVector(F, dt / m);
    this.pos.addScaledVector(this.vel, dt);

    const I = S.inertia;
    _qi.copy(this.quat).invert();
    const tb = _t.copy(T).applyQuaternion(_qi);
    const wb = _w.copy(this.angVel).applyQuaternion(_qi);
    // gyroscopic term w x (I w)
    const iwx = I.x * wb.x, iwy = I.y * wb.y, iwz = I.z * wb.z;
    const gx = wb.y * iwz - wb.z * iwy;
    const gy = wb.z * iwx - wb.x * iwz;
    const gz = wb.x * iwy - wb.y * iwx;
    wb.x += ((tb.x - gx) / I.x) * dt;
    wb.y += ((tb.y - gy) / I.y) * dt;
    wb.z += ((tb.z - gz) / I.z) * dt;
    this.angVel.copy(wb).applyQuaternion(this.quat);
    // clamp crazy spins
    const av = this.angVel.length();
    if (av > 12) this.angVel.multiplyScalar(12 / av);

    const ax = this.angVel.x * dt * 0.5, ay = this.angVel.y * dt * 0.5, az = this.angVel.z * dt * 0.5;
    _dq.set(ax, ay, az, 0).multiply(this.quat);
    this.quat.x += _dq.x; this.quat.y += _dq.y; this.quat.z += _dq.z; this.quat.w += _dq.w;
    this.quat.normalize();
  }

  // Slower, per-frame bookkeeping (trim motor, timers, slip).
  update(dt) {
    const c = this.controls;
    this.trim = clamp(this.trim + c.trim * dt * 0.9, -1, 1);
    if (this.boostTime > 0) this.boostTime -= dt;
    if (this.stunTime > 0) this.stunTime -= dt;
    if (this.recoverTime > 0) this.recoverTime -= dt;
    if (this.launchTime > 0) this.launchTime -= dt;
    if (this.shieldTime > 0) this.shieldTime -= dt;
    const hs = Math.hypot(this.forwardSpeed, this.lateralSpeed);
    this.slip = hs > 2 ? Math.atan2(this.lateralSpeed, Math.max(0.1, this.forwardSpeed)) : 0;
    this.lastImpact *= Math.exp(-dt * 6);
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  // Thrown into the air by an explosion: up + sideways, spinning (yaw + roll + pitch).
  launch(power = 1) {
    const side = Math.random() < 0.5 ? -1 : 1;
    this.vel.multiplyScalar(0.62);
    this.vel.y = Math.max(this.vel.y, 0) + 10.5 * power;
    this.vel.addScaledVector(this.right, side * 5 * power);
    this.angVel.set(0, 0, 0);
    this.angVel.addScaledVector(this.up, side * 5.5 * power);
    this.angVel.addScaledVector(this.fwd, -side * 3.6 * power);
    this.angVel.addScaledVector(this.right, 1.2 + Math.random() * 1.4);
    this.stunTime = 1.6;
    this.recoverTime = 4;
    this.launchTime = 0.45;
    this.hitBaseY = this.pos.y;
  }

  boost(seconds, power) {
    if (seconds * power >= this.boostTime * this.boostPower || this.boostTime <= 0) {
      this.boostPower = power;
    }
    this.boostTime = Math.max(this.boostTime, seconds);
  }
}

// seconds of running mean that the wake high-pass treats as "your own"
Boat.WAKE_TC = 0.6;
// how hard crossed wakes push the hull (1 = exactly the simulated height).
// The 1.6 m read-back grid rounds off the sharp crests a hull really slams
// into, so we scale them back up.
Boat.WAKE_GAIN = 3.0;
