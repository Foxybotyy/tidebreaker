// Node self-check for src/render/cinema.js:  node tools/cinema-test.mjs
import * as THREE from 'three';
import { createDirector, shotDuration } from '../src/render/cinema.js';

const WALL = 20, WALL_TOP = 40, R = 12, SPEED = 22;
const terrain = { heightAt: (x, z) => (Math.abs(x) > WALL ? WALL_TOP : -5) };
const waves = { heightAt: () => 0 };
const track = {
  length: 2 * Math.PI * R, closed: true,
  at(f, out = {}) {
    const a = f * Math.PI * 2;
    out.x = R * Math.cos(a); out.z = R * Math.sin(a);
    out.tx = -Math.sin(a); out.tz = Math.cos(a);
    out.nx = -out.tz; out.nz = out.tx; return out;
  },
  nearest(x, z) {
    let a = Math.atan2(z, x); if (a < 0) a += Math.PI * 2;
    return { idx: 0, dist: Math.abs(Math.hypot(x, z) - R), lateral: 0, frac: a / (Math.PI * 2) };
  },
};
function makeBoat(phase) {
  const b = {
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(),
    fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0),
    speed: SPEED, angVel: new THREE.Vector3(), airTime: 0, wet: 1, boostTime: 0, phase,
  };
  return b;
}
const _m = new THREE.Matrix4(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
function moveBoat(b, t) {
  const a = b.phase + (SPEED / R) * t;
  b.pos.set(R * Math.cos(a), 0.3 * Math.sin(t * 5), R * Math.sin(a)); // bobbing
  b.fwd.set(-Math.sin(a), 0, Math.cos(a));
  _u.set(Math.sin(t * 3) * 0.1, 1, 0).normalize();
  _r.crossVectors(b.fwd, _u).normalize();
  b.right.copy(_r); b.up.copy(_u);
  b.vel.copy(b.fwd).multiplyScalar(SPEED);
  _m.makeBasis(_r, _u, _r.clone().cross(_u).multiplyScalar(1)); // -fwd is Z
  _m.makeBasis(_r, _u, b.fwd.clone().negate());
  b.quat.setFromRotationMatrix(_m);
}

const shots = [
  { type: 'chase', dur: 4 },
  { type: 'chase', dur: 3, back: 14, up: 3, rollFollow: 0.5, zoom: 1.2 },
  { type: 'tracking', dur: 4, side: 7 },
  { type: 'tracking', dur: 4, side: -6, drift: { from: { back: 0, side: -6, up: 1 }, to: { back: 4, side: -12, up: 2.5 } } },
  { type: 'front', dur: 3, approach: 3 },
  { type: 'flyby', dur: 3, side: 8, zoom: 1.5 },
  { type: 'flyby', dur: 3, side: -9, lead: 2 },
  { type: 'drone', dur: 5 },
  { type: 'drone', dur: 5, style: 'orbit', orbitDeg: 180, r: 30, h: 30 },
  { type: 'orbit', dur: 4 },
  { type: 'exhaust', dur: 3 },
  { type: 'static', dur: 3, pos: [0, 4, 0], look: [10, 1, 10], lookTo: [0, 2, -10] },
  { type: 'static', dur: 3, pos: [2, 6, 2], lookTarget: 'hero', fov: 35, fovTo: 28 },
  { type: 'static', dur: 3, trackF: 0.3, side: -3, up: 5, lookTarget: 'hero' },
  { type: 'reveal', dur: 4, fromPitch: 60, to: { back: 7 } },
  { type: 'chase', dur: 3, target: 1, roll: 5, rollTo: -5 },
];

const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 2000);
const boats = [makeBoat(0), makeBoat(0.9)];
const ctx = { camera, world: { terrain, waves, track, time: 0 }, boats, heroIndex: 0 };
const dir = createDirector();
dir.setShots(shots);

let errors = 0, frames = 0, cuts = 0, t = 0;
const fail = (m) => { if (errors++ < 25) console.log('FAIL', m); };
const prev = new THREE.Vector3(), cur = new THREE.Vector3();
let havePrev = false;
const dt = 1 / 60;
while (true) {
  t += dt; ctx.world.time = t;
  for (const b of boats) moveBoat(b, t);
  dir.update(dt, ctx);
  if (dir.done) break;
  frames++;
  const p = camera.position, q = camera.quaternion, i = dir.shotIndex, ty = dir.shot.type;
  const tag = `shot ${i} ${ty} t=${dir.shotTime.toFixed(2)}`;
  if (![p.x, p.y, p.z, q.x, q.y, q.z, q.w, camera.fov].every(Number.isFinite)) fail(`NaN ${tag}`);
  if (p.y < 0.6) fail(`below water y=${p.y} ${tag}`);
  if (Math.abs(p.x) > WALL && p.y < WALL_TOP) fail(`inside wall x=${p.x.toFixed(2)} y=${p.y.toFixed(2)} ${tag}`);
  if (camera.fov < 10 || camera.fov > 90) fail(`fov ${camera.fov} ${tag}`);
  cur.copy(p);
  if (dir.cut) { cuts++; } else if (havePrev) {
    const d = cur.distanceTo(prev);
    if (d >= 3) fail(`pop ${d.toFixed(2)} m ${tag}`);
  }
  prev.copy(cur); havePrev = true;
}
const expect = Math.round(shotDuration(shots) * 60);
if (frames !== expect) fail(`frame count ${frames} != ${expect}`);
if (cuts !== shots.length) fail(`cuts ${cuts} != ${shots.length}`);
// extra: boat-in-frustum stats
console.log(`frames=${frames} cuts=${cuts} errors=${errors}`);
console.log(errors ? 'FAILED' : 'PASSED');
process.exit(errors ? 1 : 0);
