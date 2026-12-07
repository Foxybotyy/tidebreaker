// Tidebreaker cinematic camera director.
//
// Drives the camera for the offline-rendered, frame-locked trailer. Call
// update(1/60, ctx) exactly once per video frame. Hard cuts between shots (all
// smoothing state is reset on the first frame of a shot), critically damped
// springs inside a shot, deterministic handheld noise, no per-frame allocation.
//
//   const dir = createDirector();
//   dir.setShots([{ type:'chase', dur:4 }, { type:'flyby', dur:3, side:8 }]);
//   while (true) { dir.update(1/60, ctx); if (dir.done) break; render(); }
//
// ctx = { camera, world:{ terrain, waves, track, time }, boats:[Boat...], heroIndex }
//
// Director API
//   setShots(shots)  restart with a new shot list
//   update(dt, ctx)  advance time, write ctx.camera (position, orientation, fov)
//   shotIndex, shotTime, shot, time, done (read-only getters)
//   cut              true only on the frame a new shot started (reset blur/FX)
//   `done` turns true on the update() call AFTER the last frame of the last shot
//   (that call does not touch the camera), so a loop renders exactly
//   shotDuration(shots)*60 frames.
//
// Common shot fields
//   type          shot type (below)             dur    seconds (required)
//   target        'hero' (default) | boat index
//   fov           vertical degrees, default 50  fovTo  animate fov to this value
//   zoom          alternative to fovTo: fovTo = fov / zoom   (slow push-in: 1.3)
//   fovEase       'smooth' (default) | 'cubic' | 'linear'
//   ease          easing for from->to blends: 'cubic' (default) | 'smooth' | 'linear'
//   roll, rollTo  dutch angle in degrees (rollTo eased over the shot)
//   shake         handheld amount 0..1 (per-type default; 0 = off)
//   posRate, lookRate, turnRate   spring stiffness overrides (rad/s)
//   Offsets are in the subject's (smoothed-heading) frame: back = behind,
//   side = right(+)/left(-), up = metres above the boat/water.
//
// Shot types and params (defaults)
//   chase     back 9 (+speedBack 0.03/ (m/s)), up 2.2, side 0, lookAhead 6, lookUp 1.0,
//             rollFollow 0.25 (fraction of hull bank copied to camera roll).
//             posRate 5, lookRate 6, turnRate 4: turns swing the boat in frame.
//   tracking  side 7 (negative = left), up 1.0, back 0, lookAhead 1.5, lookUp 0.7,
//             drift:{from:{back,side,up}, to:{back,side,up}} slow eased move. turnRate 2.5.
//   front     ahead 14, up 1.5, side 0, approach 0 (m/s the boat gains on the lens,
//             min distance 3.5), lookUp 0.8. Boat charges the camera.
//   flyby     fixed in the world, placed at shot start ahead of the boat on its predicted
//             track path: lead 2.5 (s of travel; or leadDist m), side 8 (+right/-left; the
//             opposite/closer side is tried if terrain blocks it), up 1.0. Look follows
//             with lookRate 10 so the boat rips past. Use zoom/fovTo for a slow zoom.
//   drone     high aerial. Follow style: from {back 30, up 38, side 0} -> to {back 20,
//             up 26, side 0}, lookAhead 3. Orbit style (style:'orbit' or orbitDeg given):
//             r 30, h 25, startDeg 0, orbitDeg 120. posRate 3.5, turnRate 2.5.
//   orbit     low orbit around the moving boat: radius 8, up 2, startDeg 20, endDeg 160
//             (0 = directly behind, +90 = starboard, 180 = in front), lookUp 0.8.
//   exhaust   tight rear 3/4 on the stern: back 4.5, side 1.6, up 0.9, lookBack 1.5,
//             lookUp 0.5, shake 0.4, posRate 9, lookRate 10, turnRate 6.
//   static    fixed: pos:[x,y,z] (posTo:[..] for a slow dolly) or {trackF, side, up(abs y)};
//             look:[x,y,z] (lookTo:[..] slow pan) or lookTarget:'hero'|index (lookRate 6,
//             lookUp 0.8). Never pulled in by terrain (only lifted if inside the ground).
//   reveal    chase-like framing (back 10, up 1.8, side 0, lookAhead 5, optional
//             to:{back,side,up} push) starting tilted away: fromPitch 55 deg up, fromYaw 0,
//             hold 0.25 s, then eased tilt/pan down to the boat by the end of the shot.
//
// Safety: camera stays >= 0.62 m above waves.heightAt, and boom-style shots march the
// segment boat->camera through terrain.heightAt (as main.js does), pulling the camera in
// (soft on the target, hard on the final position) so it never sits inside walls.

import * as THREE from 'three';

const DEG = Math.PI / 180;
const MIN_WATER = 0.62;

export function shotDuration(shots) {
  let t = 0;
  for (const s of shots) t += s.dur;
  return t;
}

// ---------------------------------------------------------------- helpers
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const v = (x, d) => (x === undefined || x === null ? d : x);
const smoothstep = (t) => t * t * (3 - 2 * t);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function ease(kind, t) {
  t = clamp(t, 0, 1);
  if (kind === 'linear') return t;
  if (kind === 'smooth') return smoothstep(t);
  return easeInOutCubic(t);
}

// exact critically damped spring step (scalar)
function damp1(x, vel, target, w, dt) {
  const e = Math.exp(-w * dt);
  const d = x - target;
  const tmp = (vel + w * d) * dt;
  return [target + (d + tmp) * e, (vel - w * tmp) * e];
}
const _d1 = [0, 0];
function damp1s(x, vel, target, w, dt) {
  const e = Math.exp(-w * dt);
  const d = x - target;
  const tmp = (vel + w * d) * dt;
  _d1[0] = target + (d + tmp) * e;
  _d1[1] = (vel - w * tmp) * e;
  return _d1;
}
function damp3(p, vel, tgt, w, dt) {
  let r = damp1s(p.x, vel.x, tgt.x, w, dt); p.x = r[0]; vel.x = r[1];
  r = damp1s(p.y, vel.y, tgt.y, w, dt); p.y = r[0]; vel.y = r[1];
  r = damp1s(p.z, vel.z, tgt.z, w, dt); p.z = r[0]; vel.z = r[1];
}
void damp1;

// deterministic smooth noise in about [-1, 1]
function noise(t, seed, k) {
  const a = seed * (k + 1.37);
  return 0.55 * Math.sin(t * 0.61 * (1 + 0.17 * k) + a)
    + 0.30 * Math.sin(t * 1.13 * (1 + 0.11 * k) + a * 2.1 + 1.3)
    + 0.15 * Math.sin(t * 1.97 * (1 + 0.07 * k) + a * 3.3 + 2.9);
}

// per-type defaults
const DEF = {
  chase:    { posW: 5,   lookW: 6,  headW: 4,   shake: 0.3 },
  tracking: { posW: 6,   lookW: 7,  headW: 2.5, shake: 0.25 },
  front:    { posW: 6,   lookW: 8,  headW: 3,   shake: 0.3 },
  flyby:    { posW: 0,   lookW: 10, headW: 4,   shake: 0.15 },
  drone:    { posW: 3.5, lookW: 5,  headW: 2.5, shake: 0.2 },
  orbit:    { posW: 5,   lookW: 7,  headW: 3,   shake: 0.2 },
  exhaust:  { posW: 9,   lookW: 10, headW: 6,   shake: 0.4 },
  static:   { posW: 0,   lookW: 6,  headW: 4,   shake: 0.1 },
  reveal:   { posW: 5,   lookW: 6,  headW: 4,   shake: 0.1 },
};

// ---------------------------------------------------------------- director
export function createDirector() {
  let shots = [];
  let idx = -1, shotT = 0, T = 0, isDone = false;

  // scratch (never reallocated)
  const A = new THREE.Vector3(), F = new THREE.Vector3(), R = new THREE.Vector3();
  const O = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Vector3();
  const POS = new THREE.Vector3(), LOOK = new THREE.Vector3(), DIR = new THREE.Vector3();
  const AX = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const trOut = {};
  const D = {
    pos: new THREE.Vector3(), look: new THREE.Vector3(),
    posMode: 'rel', lookMode: 'rel', posW: 5, lookW: 6, pull: true,
    rollFollow: 0, reveal: false, revealE: 1,
  };

  // per-shot state
  const S = {
    init: true, ay: 0, ayV: 0, head: 0, headV: 0,
    off: new THREE.Vector3(), offV: new THREE.Vector3(),
    lo: new THREE.Vector3(), loV: new THREE.Vector3(),
    fix: new THREE.Vector3(), roll: 0, rollV: 0, seed: 1,
  };

  let terrain = null, waves = null, track = null, wtime = 0;

  function blocked(x, y, z) { return terrain.heightAt(x, z) > y - 1.0; }

  // march origin -> p; if the terrain intrudes, pull p towards the origin.
  function pullIn(o, p, steps, minG) {
    if (!terrain) return;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      const x = o.x + (p.x - o.x) * f, y = o.y + (p.y - o.y) * f, z = o.z + (p.z - o.z) * f;
      if (blocked(x, y, z)) {
        const g = Math.max(minG, (s - (minG > 0 ? 1.5 : 1)) / steps);
        p.set(o.x + (p.x - o.x) * g, o.y + (p.y - o.y) * g, o.z + (p.z - o.z) * g);
        return;
      }
    }
  }
  function segmentClear(o, p) {
    for (let s = 1; s <= 16; s++) {
      const f = s / 16;
      if (blocked(o.x + (p.x - o.x) * f, o.y + (p.y - o.y) * f, o.z + (p.z - o.z) * f)) return false;
    }
    return true;
  }

  function startShot(i) {
    idx = i; shotT = 0; api.cut = true;
    S.init = true; S.seed = 3.17 + i * 7.31;
  }

  function pickBoat(ctx, s) {
    const t = s.target;
    const i = (t === undefined || t === 'hero') ? ctx.heroIndex : t;
    return ctx.boats[i] || ctx.boats[ctx.heroIndex] || ctx.boats[0];
  }

  // offset blend helper for from -> to {back, side, up}
  function blendOff(from, to, e, out) {
    out.back = lerp(from.back, to ? v(to.back, from.back) : from.back, e);
    out.side = lerp(from.side, to ? v(to.side, from.side) : from.side, e);
    out.up = lerp(from.up, to ? v(to.up, from.up) : from.up, e);
  }
  const _from = { back: 0, side: 0, up: 0 }, _to = { back: 0, side: 0, up: 0 }, _o = { back: 0, side: 0, up: 0 };

  // camera at A - F*back + R*side + up (world y offset)
  function relPos(out, back, side, up) {
    return out.set(A.x - F.x * back + R.x * side, A.y + up, A.z - F.z * back + R.z * side);
  }

  function placeFlyby(s, boat, world) {
    const sp = Math.max(boat.speed, 12);
    const dist = Math.max(v(s.leadDist, v(s.lead, 2.5) * sp), 15);
    let px, pz, nx, nz;
    const tr = world.track;
    let ok = false;
    if (tr && tr.nearest && tr.at && tr.length) {
      const nr = tr.nearest(boat.pos.x, boat.pos.z);
      let f = nr.frac + dist / tr.length;
      if (tr.closed) f -= Math.floor(f); else f = Math.min(f, 0.999);
      tr.at(f, trOut);
      nx = trOut.nx; nz = trOut.nz;
      px = trOut.x + nx * (nr.lateral || 0); pz = trOut.z + nz * (nr.lateral || 0);
      ok = Number.isFinite(px + pz + nx + nz);
    }
    if (!ok) {
      const hx = boat.fwd.x, hz = boat.fwd.z, l = Math.hypot(hx, hz) || 1;
      px = boat.pos.x + hx / l * dist; pz = boat.pos.z + hz / l * dist;
      nx = -hz / l; nz = hx / l;
    }
    const side = v(s.side, 8), up = v(s.up, 1.0);
    const wy = waves ? waves.heightAt(px, pz, wtime) : 0;
    P.set(px, Math.max(wy, 0) + 1.5, pz); // look-ahead point on the path
    const mags = [1, -1, 0.6, -0.6, 0.35, -0.35];
    for (let i = 0; i < mags.length; i++) {
      const sd = side * mags[i];
      Q.set(px + nx * sd, wy + up, pz + nz * sd);
      if (!terrain || (!blocked(Q.x, Q.y, Q.z) && segmentClear(P, Q))) { S.fix.copy(Q); return; }
    }
    S.fix.set(px + nx * side * 0.2, wy + up, pz + nz * side * 0.2);
  }

  function frame(dt, ctx) {
    const s = shots[idx];
    const world = ctx.world || {};
    terrain = world.terrain || null; waves = world.waves || null; track = world.track || null;
    wtime = v(world.time, T);
    const cam = ctx.camera;
    const boat = pickBoat(ctx, s);
    const type = DEF[s.type] ? s.type : 'chase';
    const def = DEF[type];
    const init = S.init;
    const t = shotT, u = clamp(t / Math.max(s.dur, 1e-6), 0, 1);
    const e = ease(v(s.ease, 'cubic'), u);

    // ---- subject frame (heading smoothed, anchor height smoothed)
    if (init) { S.ay = boat.pos.y; S.ayV = 0; }
    else { const r = damp1s(S.ay, S.ayV, boat.pos.y, 3, dt); S.ay = r[0]; S.ayV = r[1]; }
    const fl = Math.hypot(boat.fwd.x, boat.fwd.z);
    if (init) { S.head = fl > 0.05 ? Math.atan2(boat.fwd.z, boat.fwd.x) : 0; S.headV = 0; }
    else if (fl > 0.05) {
      let d = Math.atan2(boat.fwd.z, boat.fwd.x) - S.head;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const r = damp1s(S.head, S.headV, S.head + d, v(s.turnRate, def.headW), dt);
      S.head = r[0]; S.headV = r[1];
    }
    F.set(Math.cos(S.head), 0, Math.sin(S.head));
    R.set(-F.z, 0, F.x);
    A.set(boat.pos.x, S.ay, boat.pos.z);

    D.posMode = 'rel'; D.lookMode = 'rel'; D.pull = true;
    D.posW = v(s.posRate, def.posW); D.lookW = v(s.lookRate, def.lookW);
    D.rollFollow = 0; D.reveal = false;

    // ---- per-type desired camera / look (world space)
    switch (type) {
      case 'chase': {
        const back = v(s.back, 9) + boat.speed * v(s.speedBack, 0.03);
        relPos(D.pos, back, v(s.side, 0), v(s.up, 2.2));
        D.look.set(A.x + F.x * v(s.lookAhead, 6), A.y + v(s.lookUp, 1.0), A.z + F.z * v(s.lookAhead, 6));
        D.rollFollow = v(s.rollFollow, 0.25);
        break;
      }
      case 'tracking': {
        _from.back = v(s.back, 0); _from.side = v(s.side, 7); _from.up = v(s.up, 1.0);
        if (s.drift) {
          const f = s.drift.from || _from;
          _from.back = v(f.back, _from.back); _from.side = v(f.side, _from.side); _from.up = v(f.up, _from.up);
        }
        blendOff(_from, s.drift ? s.drift.to : null, e, _o);
        relPos(D.pos, _o.back, _o.side, _o.up);
        D.look.set(A.x + F.x * v(s.lookAhead, 1.5), A.y + v(s.lookUp, 0.7), A.z + F.z * v(s.lookAhead, 1.5));
        break;
      }
      case 'front': {
        const ahead = Math.max(3.5, v(s.ahead, 14) - v(s.approach, 0) * t);
        relPos(D.pos, -ahead, v(s.side, 0), v(s.up, 1.5));
        D.look.set(A.x, A.y + v(s.lookUp, 0.8), A.z);
        break;
      }
      case 'flyby': {
        if (init) placeFlyby(s, boat, world);
        D.posMode = 'fixed'; D.pos.copy(S.fix);
        D.lookMode = 'world';
        D.look.set(boat.pos.x, A.y + v(s.lookUp, 0.6), boat.pos.z);
        break;
      }
      case 'drone': {
        if (s.style === 'orbit' || s.orbitDeg !== undefined) {
          const th = (v(s.startDeg, 0) + v(s.orbitDeg, 120) * e) * DEG;
          const r = v(s.r, 30);
          const c = Math.cos(th), sn = Math.sin(th);
          D.pos.set(A.x + (-F.x * c + R.x * sn) * r, A.y + v(s.h, 25), A.z + (-F.z * c + R.z * sn) * r);
          D.look.set(A.x, A.y + 0.5, A.z);
        } else {
          _from.back = 30; _from.side = 0; _from.up = 38;
          if (s.from) { _from.back = v(s.from.back, 30); _from.side = v(s.from.side, 0); _from.up = v(s.from.up, 38); }
          _to.back = 20; _to.side = 0; _to.up = 26;
          if (s.to) { _to.back = v(s.to.back, 20); _to.side = v(s.to.side, 0); _to.up = v(s.to.up, 26); }
          blendOff(_from, _to, e, _o);
          relPos(D.pos, _o.back, _o.side, _o.up);
          D.look.set(A.x + F.x * v(s.lookAhead, 3), A.y + 0.5, A.z + F.z * v(s.lookAhead, 3));
        }
        break;
      }
      case 'orbit': {
        const th = lerp(v(s.startDeg, 20), v(s.endDeg, 160), e) * DEG;
        const r = v(s.radius, 8), c = Math.cos(th), sn = Math.sin(th);
        D.pos.set(A.x + (-F.x * c + R.x * sn) * r, A.y + v(s.up, 2), A.z + (-F.z * c + R.z * sn) * r);
        D.look.set(A.x, A.y + v(s.lookUp, 0.8), A.z);
        break;
      }
      case 'exhaust': {
        relPos(D.pos, v(s.back, 4.5), v(s.side, 1.6), v(s.up, 0.9));
        const lb = v(s.lookBack, 1.5);
        D.look.set(A.x - F.x * lb, A.y + v(s.lookUp, 0.5), A.z - F.z * lb);
        break;
      }
      case 'static': {
        D.posMode = 'fixed'; D.pull = false;
        if (s.pos) {
          const p0 = s.pos, p1 = s.posTo || s.pos;
          D.pos.set(lerp(p0[0], p1[0], e), lerp(p0[1], p1[1], e), lerp(p0[2], p1[2], e));
        } else if (track && track.at) {
          track.at(v(s.trackF, 0), trOut);
          const sd = v(s.side, 0);
          D.pos.set(trOut.x + trOut.nx * sd, v(s.up, 3), trOut.z + trOut.nz * sd);
        } else D.pos.set(0, 3, 0);
        if (s.lookTarget !== undefined || !s.look) {
          const lb = s.lookTarget === undefined ? boat : (ctx.boats[s.lookTarget === 'hero' ? ctx.heroIndex : s.lookTarget] || boat);
          D.lookMode = 'world';
          D.look.set(lb.pos.x, lb.pos.y + v(s.lookUp, 0.8), lb.pos.z);
        } else {
          D.lookMode = 'fixed';
          const l0 = s.look, l1 = s.lookTo || s.look;
          D.look.set(lerp(l0[0], l1[0], e), lerp(l0[1], l1[1], e), lerp(l0[2], l1[2], e));
        }
        break;
      }
      case 'reveal': {
        _from.back = v(s.back, 10); _from.side = v(s.side, 0); _from.up = v(s.up, 1.8);
        blendOff(_from, s.to || null, e, _o);
        relPos(D.pos, _o.back, _o.side, _o.up);
        D.look.set(A.x + F.x * v(s.lookAhead, 5), A.y + 1.0, A.z + F.z * v(s.lookAhead, 5));
        const hold = v(s.hold, 0.25);
        D.reveal = true;
        D.revealE = ease('cubic', clamp((t - hold) / Math.max(s.dur - hold, 1e-6), 0, 1));
        break;
      }
    }

    // ---- boom collision on the desired position (soft; spring smooths the change)
    O.set(A.x, A.y + 1.5, A.z);
    if (D.posMode === 'rel' && D.pull) pullIn(O, D.pos, 16, 0.25);

    // ---- springs
    if (D.posMode === 'rel') {
      Q.subVectors(D.pos, A);
      if (init) { S.off.copy(Q); S.offV.set(0, 0, 0); } else damp3(S.off, S.offV, Q, D.posW, dt);
      POS.copy(A).add(S.off);
    } else POS.copy(D.pos);

    if (D.lookMode === 'rel') {
      Q.subVectors(D.look, A);
      if (init) { S.lo.copy(Q); S.loV.set(0, 0, 0); } else damp3(S.lo, S.loV, Q, D.lookW, dt);
      LOOK.copy(A).add(S.lo);
    } else if (D.lookMode === 'world') {
      if (init) { S.lo.copy(D.look); S.loV.set(0, 0, 0); } else damp3(S.lo, S.loV, D.look, D.lookW, dt);
      LOOK.copy(S.lo);
    } else LOOK.copy(D.look);

    // ---- roll
    let rollT = (v(s.roll, 0) + (s.rollTo !== undefined ? (s.rollTo - v(s.roll, 0)) * e : 0)) * DEG;
    if (D.rollFollow) rollT += Math.asin(clamp(boat.right.y, -1, 1)) * D.rollFollow;
    if (init) { S.roll = rollT; S.rollV = 0; }
    else { const r = damp1s(S.roll, S.rollV, rollT, 4, dt); S.roll = r[0]; S.rollV = r[1]; }

    // ---- reveal: rotate the view direction away from the boat, easing back
    if (D.reveal) {
      DIR.subVectors(LOOK, POS);
      const len = DIR.length() || 1;
      DIR.divideScalar(len);
      const k = 1 - D.revealE;
      DIR.applyAxisAngle(UP, -v(s.fromYaw, 0) * DEG * k);
      AX.crossVectors(DIR, UP);
      if (AX.lengthSq() < 1e-6) AX.copy(R); else AX.normalize();
      DIR.applyAxisAngle(AX, v(s.fromPitch, 55) * DEG * k);
      LOOK.copy(POS).addScaledVector(DIR, len);
    }

    // ---- handheld
    const shake = clamp(v(s.shake, def.shake), 0, 1);
    let nyaw = 0, npitch = 0, nroll = 0;
    if (shake > 0) {
      const nt = shotT, sd = S.seed;
      POS.x += noise(nt, sd, 0) * 0.05 * shake;
      POS.y += noise(nt, sd, 1) * 0.05 * shake;
      POS.z += noise(nt, sd, 2) * 0.05 * shake;
      nyaw = noise(nt, sd, 3) * 0.15 * DEG * shake;
      npitch = noise(nt, sd, 4) * 0.15 * DEG * shake;
      nroll = noise(nt, sd, 5) * 0.2 * DEG * shake;
    }

    // ---- final safety: hard terrain clamp, water clearance
    if (D.posMode === 'rel' && D.pull) pullIn(O, POS, 24, 0);
    if (terrain) {
      const th = terrain.heightAt(POS.x, POS.z);
      if (th > POS.y - 0.8 && (D.posMode !== 'rel' || !D.pull)) POS.y = th + 0.8;
    }
    if (waves) {
      const wy = waves.heightAt(POS.x, POS.z, wtime);
      if (POS.y < wy + MIN_WATER) POS.y = wy + MIN_WATER;
    } else if (POS.y < MIN_WATER) POS.y = MIN_WATER;

    // ---- write the camera
    if (LOOK.distanceToSquared(POS) < 1e-4) LOOK.addScaledVector(F, 1);
    cam.position.copy(POS);
    cam.up.set(0, 1, 0);
    cam.lookAt(LOOK);
    cam.rotateY(nyaw);
    cam.rotateX(npitch);
    cam.rotateZ(S.roll + nroll);
    const f0 = v(s.fov, 50);
    const f1 = s.fovTo !== undefined ? s.fovTo : (s.zoom ? f0 / s.zoom : f0);
    cam.fov = lerp(f0, f1, ease(v(s.fovEase, 'smooth'), u));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);

    S.init = false;
  }

  const api = {
    cut: false,
    setShots(list) {
      shots = list || [];
      idx = -1; shotT = 0; T = 0; isDone = false; api.cut = false; S.init = true;
    },
    update(dt, ctx) {
      api.cut = false;
      if (isDone) return;
      // shots are timed in video seconds (ctx.videoDt) so slow motion doesn't stretch
      // them; smoothing still runs on simulation dt
      const vd = ctx.videoDt ?? dt;
      if (idx < 0) startShot(0);
      else {
        shotT += vd;
        if (shotT >= shots[idx].dur - 1e-6) startShot(idx + 1);
      }
      if (idx >= shots.length) { isDone = true; api.cut = false; return; }
      T += vd;
      frame(dt, ctx);
    },
    // re-frame from scratch (the scene was rearranged under the current shot)
    reinit() { S.init = true; },
    get shotIndex() { return idx; },
    get shotTime() { return shotT; },
    get shot() { return shots[idx] || null; },
    get done() { return isDone; },
    get time() { return T; },
  };
  return api;
}
