import { clamp } from './noise.js';

const _p = {};

// AI captain: follows its own racing path with a lookahead target, brakes
// for corners based on upcoming curvature, avoids boats ahead, trims like a
// human (down in corners, up on straights) and levels out in the air.
export class AIDriver {
  constructor(boat, world, opts = {}) {
    this.boat = boat;
    this.world = world;
    this.skill = opts.skill ?? 0.92;
    this.useShortcut = !!opts.useShortcut && !!world.aiPaths.shortcut;
    this.path = this.useShortcut ? world.aiPaths.shortcut : world.aiPaths.main;
    this.lane = opts.lane ?? 0;
    this.latAccel = 10; // m/s^2 the AI is willing to pull in corners
    this.idx = -1;
    this.lastErr = 0;
    this.stuckTime = 0;
    this.reverseTime = 0;
    this.itemCooldown = 1 + Math.random() * 2;
    this.wobble = Math.random() * 100;
  }

  reset() { this.idx = -1; this.stuckTime = 0; this.reverseTime = 0; }

  update(dt, others) {
    const b = this.boat, path = this.path;
    const c = b.controls;
    const near = path.nearest(b.pos.x, b.pos.z, this.idx, 15, 60);
    if (this.idx < 0 || near.dist > 60) {
      const g = path.nearest(b.pos.x, b.pos.z);
      this.idx = g.idx;
    } else this.idx = near.idx;

    const speed = Math.max(0, b.forwardSpeed);
    let look = 12 + speed * 0.62;
    // don't aim through land: shorten the lookahead until the line is clear
    for (let k = 0; k < 4; k++) {
      const ai = path.wrap(this.idx + Math.round(look / path.spacing));
      let clear = true;
      for (const t of [0.3, 0.55, 0.8]) {
        const mx = b.pos.x + (path.x[ai] - b.pos.x) * t, mz = b.pos.z + (path.z[ai] - b.pos.z) * t;
        const tr = this.world.terrain;
        if (tr.heightAt(mx, mz) > Math.max(tr.levelAt(mx, mz), this.boat.pos.y - 3) - 1.6) { clear = false; break; }
      }
      if (clear) break;
      look *= 0.65;
    }
    const aheadIdx = path.wrap(this.idx + Math.round(look / path.spacing));
    path.at(aheadIdx / path.count, _p);

    // lateral lane offset, fading out in tight corners
    const turnNear = Math.abs(path.turnAhead(this.idx, Math.round(50 / path.spacing)));
    this.wobble += dt * 0.25;
    let lane = this.lane * 7 * clamp(1 - turnNear * 1.5, 0, 1) + Math.sin(this.wobble) * 3;
    // in the narrow canyon, stay on the line
    let inCanyon = false, canyonAhead = false;
    if (this.useShortcut && this.world.shortcut) {
      const sc = this.world.shortcut, shw = this.world.map.shortcut.halfWidth;
      inCanyon = sc.nearest(b.pos.x, b.pos.z).dist < shw + 6;
      // entering soon: the point ~45 m down our path is inside the narrows
      const ai2 = path.wrap(this.idx + Math.round(45 / path.spacing));
      canyonAhead = sc.nearest(path.x[ai2], path.z[ai2]).dist < shw;
      if (inCanyon) lane *= 0.1;
    }

    // avoid boats just ahead
    for (const o of others) {
      if (o === b) continue;
      const dx = o.pos.x - b.pos.x, dz = o.pos.z - b.pos.z;
      const fwd = dx * b.fwd.x + dz * b.fwd.z;
      if (fwd < 0 || fwd > 28) continue;
      const side = dx * b.right.x + dz * b.right.z;
      if (Math.abs(side) < 5) lane += (side >= 0 ? -1 : 1) * (6 - Math.abs(side)) * 1.2;
    }
    // steer around rocks on the line ahead
    for (const rk of this.world.rocks) {
      const dx = rk.x - b.pos.x, dz = rk.z - b.pos.z;
      if (dx * dx + dz * dz > 50 * 50) continue;
      const fwd = dx * b.fwd.x + dz * b.fwd.z;
      if (fwd < 0 || fwd > 45) continue;
      // rock position relative to the path at the target
      const rl = (rk.x - _p.x) * _p.nx + (rk.z - _p.z) * _p.nz;
      const clear = rk.r + 2.6;
      if (Math.abs(rl - lane) < clear) lane = rl + (lane >= rl ? clear : -clear);
    }
    // ramps ahead: hit them square in the middle or not at all; clipping a
    // ramp's edge at speed is how boats get flipped
    for (const rp of this.world.ramps) {
      const dx = rp.x - b.pos.x, dz = rp.z - b.pos.z;
      const fwd = dx * b.fwd.x + dz * b.fwd.z;
      if (fwd < -rp.length / 2 || fwd > 70 || Math.abs(dx * b.right.x + dz * b.right.z) > 30) continue;
      const rl = (rp.x - _p.x) * _p.nx + (rp.z - _p.z) * _p.nz;
      if (Math.abs(lane - rl) < rp.width / 2 + 4) lane = rl;
    }
    if (inCanyon) lane = clamp(lane, -5, 5);
    else { const lim = Math.max(2, this.world.map.track.halfWidth - 5); lane = clamp(lane, -lim, lim); }

    const tx = _p.x + _p.nx * lane, tz = _p.z + _p.nz * lane;
    const dx = tx - b.pos.x, dz = tz - b.pos.z;
    const lx = dx * b.right.x + dz * b.right.z;
    const lf = dx * b.fwd.x + dz * b.fwd.z;
    const err = Math.atan2(lx, lf); // + = target to the right
    const derr = (err - this.lastErr) / Math.max(dt, 1e-3);
    this.lastErr = err;
    // counter-steer against the slide
    const slipFix = -b.slip * 0.6;
    c.steer = clamp(err * 2.4 + derr * 0.12 + slipFix, -1, 1);

    // speed planning: for each stretch ahead, the corner radius gives a max
    // speed; braking distance tells how fast we may go right now.
    const seg = Math.round(30 / path.spacing);
    let want = 46 * this.skill;
    for (let d = 0; d <= 220; d += 10) {
      const i0 = path.wrap(this.idx + Math.round(d / path.spacing));
      const turn = Math.abs(path.turnAhead(i0, seg)) + 1e-3;
      const R = 30 / turn;
      const vCorner = Math.sqrt(this.latAccel * R) * this.skill;
      // ~3.5 m/s^2: what drag plus a dab of reverse really gives
      const v = Math.sqrt(vCorner * vCorner + 2 * 3.5 * d);
      if (v < want) want = v;
    }
    if (inCanyon || canyonAhead) want = Math.min(want, (b.boostTime > 0 ? 29 : 24) * this.skill);
    const turnFar = Math.abs(path.turnAhead(this.idx, Math.round(80 / path.spacing)));
    // The drive steers by vectoring thrust, so power = steering. Brake with
    // reverse only while roughly straight (reverse through a turned drive yaws
    // the boat the wrong way); mid-corner, ease off but keep some drive.
    if (speed > want + 2) c.throttle = Math.abs(c.steer) < 0.5 ? -0.4 : 0.35;
    else if (Math.abs(err) > 1.2) c.throttle = 0.6;
    else if (speed < want) c.throttle = 1;
    else c.throttle = Math.abs(c.steer) > 0.6 ? 0.75 : 0.55;

    // trim: up on straights, down in corners and in the canyon
    const wantTrim = inCanyon ? -0.5 : turnFar > 0.35 || Math.abs(err) > 0.25 ? -0.1 : 0.55;
    c.trim = clamp((wantTrim - b.trim) * 3, -1, 1);

    // in the air: level the nose for a clean landing
    c.airPitch = clamp(-b.fwd.y * 4, -1, 1);
    // airborne: keep the hull lined up with its flight path so it lands
    // straight (landing sideways at speed trips the hull)
    if (b.wet <= 0 && !b.grounded) c.steer = clamp(-b.slip * 2, -0.4, 0.4);

    // unstick / reverse out of walls
    if (!b.locked) {
      if (speed < 2 && Math.abs(b.forwardSpeed) < 2) this.stuckTime += dt; else this.stuckTime = 0;
      if (this.stuckTime > 1.5 && this.reverseTime <= 0) { this.reverseTime = 1.2; this.stuckTime = 0; }
      if (this.reverseTime > 0) {
        this.reverseTime -= dt;
        c.throttle = -1;
        c.steer = -Math.sign(err || 1);
      }
    }
  }
}
