import * as THREE from 'three';
import { clamp } from '../core/noise.js';

const DRIFT_LEVELS = [0.8, 1.7, 2.7];
const DRIFT_BOOST = [null, [0.7, 0.5], [1.2, 0.6], [1.8, 0.75]];

// One competitor: physics boat + race bookkeeping + gameplay mechanics.
export class Racer {
  constructor({ boat, mesh, name, color, isPlayer = false, ai = null, wake }) {
    Object.assign(this, { boat, mesh, name, color, isPlayer, ai, wake });
    this.idx = -1;
    this.frac = 0;
    this.lap = -1;
    this.cps = [];
    this.finished = false;
    this.finishTime = 0;
    this.lapStart = 0;
    this.lapTimes = [];
    this.position = 0;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.driftRelease = 0;
    this.airTime = 0;
    this.item = null;
    this.itemHeld = 0;
    this.wrongWay = 0;
    this.offTrack = 0;
    this.flipped = 0;
    this.trackDist = 0;
  }
  get progress() { return this.lap + this.frac; }
}

export class Race {
  constructor(world, racers, events, laps) {
    this.world = world;
    this.racers = racers;
    this.events = events; // (type, racer, data) => void
    this.laps = laps;
    this.time = 0;
    this.finishOrder = [];
    this.cps = world.map.checkpoints;
  }

  gridSlots() {
    const tr = this.world.track;
    const slots = [];
    for (let i = 0; i < this.racers.length; i++) {
      const row = Math.floor(i / 2), col = i % 2;
      const back = 20 + row * 13 + col * 4;
      const f = 1 - back / tr.length;
      const p = tr.at(f, {});
      const lat = this.racers.length === 1 ? 0 : col === 0 ? -7 : 7;
      slots.push({ x: p.x + p.nx * lat, z: p.z + p.nz * lat, heading: Math.atan2(p.tz, p.tx), frac: f });
    }
    return slots;
  }

  updateProgress(r) {
    const tr = this.world.track, b = r.boat;
    let near = tr.nearest(b.pos.x, b.pos.z, r.idx, 30, 260);
    if (r.idx < 0 || near.dist > 140) near = tr.nearest(b.pos.x, b.pos.z);
    // inside the shortcut the nearest main-track point is meaningless (it can
    // be anywhere round the loop): map progress along the shortcut onto the
    // stretch of main track it bypasses instead
    r.inShortcut = false;
    const w = this.world;
    if (w.shortcut && w.shortcutRange) {
      const s = w.shortcut.nearest(b.pos.x, b.pos.z);
      if (s.dist < w.map.shortcut.halfWidth + 8 && s.dist + 4 < near.dist) {
        const { from, to } = w.shortcutRange;
        let span = to - from;
        if (span < 0) span += 1;
        let f = from + span * (s.idx / Math.max(1, w.shortcut.count - 1));
        if (f >= 1) f -= 1;
        near = { idx: Math.round(f * tr.count) % tr.count, frac: f, dist: s.dist, lateral: s.lateral };
        r.inShortcut = true;
        r.scIdx = s.idx;
      }
    }
    const prev = r.frac;
    r.idx = near.idx;
    r.frac = near.frac;
    r.trackDist = near.dist;
    r.lateral = near.lateral;
    for (let i = 0; i < this.cps.length; i++) {
      if (r.frac >= this.cps[i] && r.frac < this.cps[i] + 0.08) r.cps[i] = true;
    }
    if (prev > 0.85 && r.frac < 0.15) {
      // crossed the line forwards
      if (r.lap < 0) {
        r.lap = 0; r.lapStart = this.time; r.cps = [];
      } else if (this.cps.every((_, i) => r.cps[i])) {
        r.lap++;
        const lt = this.time - r.lapStart;
        r.lapTimes.push(lt);
        r.lapStart = this.time;
        r.cps = [];
        if (r.lap >= this.laps && !r.finished) {
          r.finished = true;
          r.finishTime = this.time;
          this.finishOrder.push(r);
          this.events('finish', r, { place: this.finishOrder.length });
        } else {
          this.events('lap', r, { lap: r.lap, time: lt });
        }
      }
    } else if (prev < 0.15 && r.frac > 0.85 && r.lap >= 0) {
      // crossed backwards: undo
      r.lap--;
      r.cps = this.cps.map(() => true);
    }
  }

  rank() {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    sorted.forEach((r, i) => (r.position = i + 1));
    return sorted;
  }

  // drift boost, landing bonus, wrong-way / off-track / flipped detection
  updateMechanics(r, dt) {
    const b = r.boat, c = b.controls;
    const drifting = b.wet > 0.1 && b.speed > 13 && Math.abs(b.slip) > 0.2 && Math.abs(c.steer) > 0.35 && c.throttle > 0.3 && b.stunTime <= 0;
    if (drifting) {
      r.driftCharge += dt * clamp(Math.abs(b.slip) / 0.3, 0.6, 1.6);
      r.driftRelease = 0;
    } else if (r.driftCharge > 0) {
      r.driftRelease += dt;
      if (r.driftRelease > 0.18) {
        if (r.driftLevel > 0) {
          const [t, p] = DRIFT_BOOST[r.driftLevel];
          b.boost(t, p);
          this.events('driftBoost', r, { level: r.driftLevel });
        }
        r.driftCharge = 0;
      }
    }
    r.driftLevel = r.driftCharge > DRIFT_LEVELS[2] ? 3 : r.driftCharge > DRIFT_LEVELS[1] ? 2 : r.driftCharge > DRIFT_LEVELS[0] ? 1 : 0;

    if (this.world.checkBoostPad(b, dt)) this.events('boostPad', r, {});

    // air time & landings
    const airborne = b.wet <= 0.02 && !b.grounded;
    if (airborne) r.airTime += dt;
    else {
      if (r.airTime > 0.55) {
        const level = b.up.y > 0.93 && Math.abs(b.fwd.y) < 0.3;
        if (b.up.y < 0.55) {
          b.stunTime = Math.max(b.stunTime, 0.8);
          b.vel.multiplyScalar(0.55);
          this.events('crashLanding', r, {});
        } else if (level) {
          const t = clamp(0.6 + r.airTime * 0.4, 0.8, 1.6);
          b.boost(t, 0.65);
          this.events('perfectLanding', r, { air: r.airTime });
        }
        this.events('splash', r, { strength: clamp(r.airTime, 0.6, 1.8) });
      }
      r.airTime = 0;
    }

    // wrong way
    const tr = this.world.track, sc = this.world.shortcut;
    const onSc = r.inShortcut && sc;
    const tx = onSc ? sc.tx[r.scIdx] : tr.tx[r.idx], tz = onSc ? sc.tz[r.scIdx] : tr.tz[r.idx];
    const along = b.vel.x * tx + b.vel.z * tz;
    if (along < -4 && !r.finished) r.wrongWay += dt; else r.wrongWay = Math.max(0, r.wrongWay - dt * 2);

    // off track (allow the shortcut canyon)
    let off = r.trackDist > this.world.map.track.halfWidth + 40;
    if (off && this.world.shortcut) {
      const s = this.world.shortcut.nearest(b.pos.x, b.pos.z);
      if (s.dist < this.world.map.shortcut.halfWidth + 10) off = false;
    }
    r.offTrack = off ? r.offTrack + dt : 0;
    r.flipped = b.up.y < 0.15 ? r.flipped + dt : 0;
    // beached: sitting dry on land (jumped onto a quay or bank)
    r.beached = b.grounded && !b.onRamp && b.wet <= 0 && b.speed < 6 ? (r.beached || 0) + dt : 0;
    if (r.offTrack > 4 || r.flipped > 2.2 || r.beached > 1.5) this.respawn(r);

    if (r.item) r.itemHeld += dt; else r.itemHeld = 0;
  }

  respawn(r) {
    const tr = this.world.track, b = r.boat;
    let i = tr.wrap(r.idx - 8);
    // never respawn on a ramp
    for (let tries = 0; tries < 20; tries++) {
      const onRamp = this.world.ramps.some((rp) => Math.hypot(rp.x - tr.x[i], rp.z - tr.z[i]) < rp.length);
      if (!onRamp) break;
      i = tr.wrap(i - 5);
    }
    const x = tr.x[i], z = tr.z[i];
    const h = this.world.waves.heightAt(x, z, this.world.time);
    b.place(x, h + 0.4, z, Math.atan2(tr.tz[i], tr.tx[i]));
    b.vel.set(tr.tx[i] * 8, 0, tr.tz[i] * 8);
    b.stunTime = 0.4;
    r.offTrack = 0; r.flipped = 0; r.wrongWay = 0; r.driftCharge = 0; r.airTime = 0;
    r.idx = i; r.frac = i / tr.count;
    if (r.ai) r.ai.reset();
    this.events('respawn', r, {});
  }
}

// Soft sphere collisions between boats (two spheres per hull).
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();
const _ra = new THREE.Vector3(), _rb = new THREE.Vector3(), _va = new THREE.Vector3(), _vb = new THREE.Vector3();
const SPHERES = [-1.6, 1.4];
const RAD = 1.35;
export function collideBoats(boats, dt, onHit) {
  for (let i = 0; i < boats.length; i++) {
    for (let j = i + 1; j < boats.length; j++) {
      const A = boats[i], B = boats[j];
      if (A.pos.distanceToSquared(B.pos) > 64) continue;
      for (const za of SPHERES) for (const zb of SPHERES) {
        _ra.copy(A.fwd).multiplyScalar(-za); _a.copy(A.pos).add(_ra);
        _rb.copy(B.fwd).multiplyScalar(-zb); _b.copy(B.pos).add(_rb);
        _n.subVectors(_b, _a);
        const d = _n.length();
        if (d >= RAD * 2 || d < 1e-4) continue;
        _n.multiplyScalar(1 / d);
        _va.crossVectors(A.angVel, _ra).add(A.vel);
        _vb.crossVectors(B.angVel, _rb).add(B.vel);
        const vrel = _vb.sub(_va).dot(_n);
        const pen = RAD * 2 - d;
        const J = Math.max(0, (pen * 120000 - vrel * 4000) * dt);
        if (J <= 0) continue;
        const m = A.spec.mass;
        A.vel.addScaledVector(_n, -J / m);
        B.vel.addScaledVector(_n, J / m);
        A.angVel.addScaledVector(_va.crossVectors(_ra, _n), -J / 2600);
        B.angVel.addScaledVector(_vb.crossVectors(_rb, _n), J / 2600);
        if (onHit && -vrel > 3) onHit(A, B, -vrel);
      }
    }
  }
}
