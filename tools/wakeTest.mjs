// Wake-physics check: `node tools/wakeTest.mjs [--boat id]`
// Drives a boat at full throttle across a synthetic V-wake (crests like the
// GPU sim makes, ~±0.4 m, 7 m wavelength) on open water, with and without a
// fake "own wake" trough that follows the boat. Reports heave / pitch / roll
// and the worst tilt so we can see the boat bounces but stays upright, and
// that its own wake is filtered out.
import { World } from '../src/core/world.js';
import { Boat } from '../src/core/boat.js';
import { MAPS } from '../src/maps/index.js';
import * as THREE from 'three';
import { BOAT_CLASSES } from '../src/game/boatClasses.js';

const DT = 1 / 120;
if (process.env.TC) Boat.WAKE_TC = +process.env.TC;
if (process.env.GAIN) Boat.WAKE_GAIN = +process.env.GAIN;
const bi = process.argv.indexOf('--boat');
const cls = BOAT_CLASSES[bi > 0 ? process.argv[bi + 1] : 'inferno'];
const spec = { ...cls.spec };
if (spec.inertia) spec.inertia = new THREE.Vector3(...spec.inertia);

const world = new World(MAPS.lagoon);
world.groundAt = (x, y, z, o) => { o.h = -50; o.nx = 0; o.ny = 1; o.nz = 0; o.ramp = false; return o; };
world.rocks = [];
const p = world.track.at(0.02, {});
const heading = Math.atan2(p.tz, p.tx);

function run(label, wakeFn) {
  const b = new Boat({ spec }); b.locked = false;
  b.place(p.x, 0.3, p.z, heading);
  world.time = 0;
  world.waves.wake = wakeFn ? { heightAt: (x, z) => wakeFn(x, z, b) } : null;
  const fwd0 = new THREE.Vector3(p.tx, 0, p.tz).normalize();
  let minUp = 1, maxPitch = 0, maxRoll = 0, yMin = 9, yMax = -9, vyMax = 0, v10 = 0, a6 = 0;
  const n = Math.round(14 / DT);
  for (let i = 0; i < n; i++) {
    world.time += DT;
    b.controls.throttle = 1; b.controls.steer = 0;
    b.step(DT, world);
    if (i % 2 === 0) b.update(DT * 2);
    const t = i * DT;
    if (t > 6) { // after spin-up: we're crossing the wake zone
      minUp = Math.min(minUp, b.up.y);
      maxPitch = Math.max(maxPitch, Math.abs(Math.asin(b.fwd.y)));
      maxRoll = Math.max(maxRoll, Math.abs(Math.asin(b.right.y)));
      yMin = Math.min(yMin, b.pos.y); yMax = Math.max(yMax, b.pos.y);
      vyMax = Math.max(vyMax, Math.abs(b.vel.y));
    }
    if (i === 6 * 120) a6 = (b.pos.x - p.x) * fwd0.x + (b.pos.z - p.z) * fwd0.z;
    if (i === 10 * 120) v10 = b.speed;
  }
  const a14 = (b.pos.x - p.x) * fwd0.x + (b.pos.z - p.z) * fwd0.z;
  const d = (r) => (r * 180 / Math.PI).toFixed(1);
  console.log(`${label.padEnd(26)} minUp ${minUp.toFixed(2)}  pitch ${d(maxPitch)}°  roll ${d(maxRoll)}°  heave ${(yMax - yMin).toFixed(2)} m  |vy| ${vyMax.toFixed(2)}  v@10s ${v10.toFixed(1)} m/s  span ${a6.toFixed(0)}–${a14.toFixed(0)} m`);
}

// A field of crests 7 m apart, crossing the course at 35°, starting ~100 m
// out from the start line (the boat reaches them at ~6–8 s).
const crossDir = new THREE.Vector2(Math.cos(0.6) * p.tx - Math.sin(0.6) * p.tz, Math.sin(0.6) * p.tx + Math.cos(0.6) * p.tz).normalize();
function vWake(amp) {
  return (x, z) => {
    const along = (x - p.x) * p.tx + (z - p.z) * p.tz;
    if (along < 90 || along > 260) return 0;
    const s = (x - p.x) * crossDir.x + (z - p.z) * crossDir.y;
    const env = Math.sin(Math.PI * (along - 90) / 170);
    return amp * env * Math.sin(s * 2 * Math.PI / 7);
  };
}
// own wake: a −0.35 m trough under the hull plus a +0.35 m bow bulge that
// travel with the boat (what the GPU sim draws around every hull)
function own(x, z, b) {
  const dx = x - b.pos.x, dz = z - b.pos.z;
  const f = b.fwd;
  const a = dx * f.x + dz * f.z, l = -dx * f.z + dz * f.x;
  return Math.exp(-(l * l) / 4) * (0.35 * Math.exp(-((a - 3) ** 2) / 3) - 0.35 * Math.exp(-(a * a) / 6));
}

console.log(`boat ${cls.id}`);
run('calm (no wake)', null);
run('own wake only', own);
run('zero wake field', () => 0);
const w = vWake(0.4);
run('crossing wake ±0.4 m', w);
run('crossing ±0.4 + own wake', (x, z, b) => w(x, z) + own(x, z, b));
const big = vWake(0.8);
run('crossing wake ±0.8 m', big);
