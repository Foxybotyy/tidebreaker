// Headless physics/AI tuning harness: `node tools/sim.mjs [mapId] [--laps-only]`
import { World } from '../src/core/world.js';
import { Boat } from '../src/core/boat.js';
import { AIDriver } from '../src/core/ai.js';
import { MAPS } from '../src/maps/index.js';

import * as THREE from 'three';
import { BOAT_CLASSES } from '../src/game/boatClasses.js';

const DT = 1 / 120;
// `--boat dart|comet|bullet` runs every test with that class's spec
const boatArg = process.argv.indexOf('--boat');
const cls = BOAT_CLASSES[boatArg > 0 ? process.argv[boatArg + 1] : 'inferno'];
const mapId = process.argv.find((a, i) => i > 1 && !a.startsWith('--') && process.argv[i - 1] !== '--boat') || 'lagoon';
const lapsOnly = process.argv.includes('--laps-only');
const spec = { ...cls.spec };
if (spec.inertia) spec.inertia = new THREE.Vector3(...spec.inertia);
const RealBoat = Boat;
const NewBoat = () => new RealBoat({ spec });
console.log(`boat ${cls.id}`);
let t0 = performance.now();
const world = new World(MAPS[mapId]);
console.log(`map ${mapId}`);
console.log(`world built in ${(performance.now() - t0).toFixed(0)} ms`);
console.log(`track length ${world.track.length.toFixed(0)} m, shortcut ${world.shortcut.length.toFixed(0)} m, shortcut loop ${world.aiPaths.shortcut.length.toFixed(0)} m`);
console.log('shortcut range on main track', world.shortcutRange);

function stepWorld(boats, seconds, each) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    world.time += DT;
    for (const b of boats) b.step(DT, world);
    if (i % 2 === 0) for (const b of boats) b.update(DT * 2);
    if (each) each(i * DT);
  }
}

// open water test spot: patch out terrain/rocks for the handling tests
const realGround = world.groundAt.bind(world);
const realRocks = world.rocks;
world.groundAt = (x, y, z, o) => { o.h = -50; o.nx = 0; o.ny = 1; o.nz = 0; o.ramp = false; return o; };
world.rocks = [];
const p = world.track.at(0.02, {});
const deg = (r) => ((r * 180) / Math.PI).toFixed(1);

// layout sanity: water depth along the racing line and features
{
  let minDepth = 0, worst = -1;
  for (let i = 0; i < world.track.count; i++) {
    const h = world.terrain.heightAt(world.track.x[i], world.track.z[i]);
    if (h > minDepth || worst < 0) { if (worst < 0 || h > minDepth) { minDepth = h; worst = i; } }
  }
  console.log(`shallowest point on line: h=${minDepth.toFixed(2)} @frac ${(worst / world.track.count).toFixed(3)}`);
  const q = {};
  for (const f of world.map.checkpoints || []) { world.track.at(f, q); console.log(`  checkpoint ${f} at ${q.x.toFixed(0)},${q.z.toFixed(0)}`); }
  world.track.at(0, q); console.log(`  start at ${q.x.toFixed(0)},${q.z.toFixed(0)} dir ${q.tx.toFixed(2)},${q.tz.toFixed(2)}`);
}

if (!lapsOnly) {
{
  const b = NewBoat(); b.locked = false;
  b.place(p.x, 1, p.z, Math.atan2(p.tz, p.tx));
  stepWorld([b], 4);
  const wh = world.waves.heightAt(b.pos.x, b.pos.z, world.time);
  console.log(`rest: y-water=${(b.pos.y - wh).toFixed(2)} pitch=${deg(Math.asin(b.fwd.y))} roll=${deg(Math.asin(b.right.y))} wet=${b.wet.toFixed(2)}`);

  b.controls.throttle = 1;
  let t20 = null;
  stepWorld([b], 20, (t) => { if (t20 === null && b.forwardSpeed > 20) t20 = t; });
  console.log(`accel: 0-20 m/s in ${t20?.toFixed(2)} s, speed after 20s ${b.forwardSpeed.toFixed(1)} m/s (${(b.forwardSpeed * 1.944).toFixed(0)} kn) wetF=${b.wetFront.toFixed(2)} wetR=${b.wetRear.toFixed(2)} pitch=${deg(Math.asin(b.fwd.y))}`);
  b.controls.trim = 1; stepWorld([b], 3); b.controls.trim = 0;
  stepWorld([b], 6);
  console.log(`trim up: speed ${b.forwardSpeed.toFixed(1)} pitch=${deg(Math.asin(b.fwd.y))}`);
  b.controls.trim = -1; stepWorld([b], 3); b.controls.trim = 0;
  stepWorld([b], 6);
  console.log(`trim down: speed ${b.forwardSpeed.toFixed(1)} pitch=${deg(Math.asin(b.fwd.y))}`);
  b.trim = 0;
}

for (const [label, thr, trim] of [['full throttle trim 0', 1, 0], ['full throttle trim +1', 1, 1], ['full throttle trim -1', 1, -1], ['half throttle', 0.5, 0]]) {
  // move far out to open sea-free lagoon? use a big flat spot: just ignore terrain by teleporting
  const b = NewBoat(); b.locked = false;
  b.place(p.x, 0.3, p.z, Math.atan2(p.tz, p.tx));
  b.trim = trim;
  b.controls.throttle = 1;
  stepWorld([b], 6);
  b.controls.throttle = thr;
  b.controls.steer = 1;
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, slipMax = 0, sp = 0, n = 0;
  stepWorld([b], 8, (t) => {
    if (t > 3) {
      minx = Math.min(minx, b.pos.x); maxx = Math.max(maxx, b.pos.x);
      minz = Math.min(minz, b.pos.z); maxz = Math.max(maxz, b.pos.z);
      slipMax = Math.max(slipMax, Math.abs(b.slip)); sp += b.speed; n++;
    }
  });
  const R = ((maxx - minx) + (maxz - minz)) / 4;
  console.log(`turn [${label}]: avg speed ${(sp / n).toFixed(1)} radius~${R.toFixed(0)} m slipMax=${deg(slipMax)} roll=${deg(Math.asin(b.right.y))} grounded=${b.grounded}`);
}
}

// AI laps
world.groundAt = realGround;
world.rocks = realRocks;
for (const [label, opts] of [['AI main', { skill: 1 }], ['AI shortcut', { skill: 1, useShortcut: true }]]) {
  const b = NewBoat();
  const s = world.track.at(0.985, {});
  b.place(s.x, 0.4, s.z, Math.atan2(s.tz, s.tx));
  const ai = new AIDriver(b, world, opts); ai.latAccel = cls.aiLatAccel;
  b.locked = false;
  let lastFrac = 0.985, laps = -1, lapStart = 0, maxOff = 0, scrapes = 0, resets = 0, idx = -1, time = 0, airMax = 0, air = 0;
  const lapTimes = [];
  const scrapeAt = {};
  let slow = 0, slowLogged = false, progFrac = -1, progT = 0, beached = 0;
  const trail = [];
  const nrFrac = (bb) => world.track.nearest(bb.pos.x, bb.pos.z, idx, 20, 200).frac;
  const n = Math.round(300 / DT);
  for (let i = 0; i < n && lapTimes.length < 2; i++) {
    world.time += DT; time += DT;
    if (i % 2 === 0) ai.update(DT * 2, [b]);
    b.step(DT, world);
    if (i % 2 === 0) { b.update(DT * 2); world.checkBoostPad(b, DT * 2); }
    if (Math.abs(ai.idx - progFrac) > ai.path.count * 0.01) { progFrac = ai.idx; progT = time; }
    if (i % 30 === 0) { trail.push(`${b.pos.x.toFixed(0)},${b.pos.z.toFixed(0)},y${b.pos.y.toFixed(1)},v${b.speed.toFixed(0)},s${b.controls.steer.toFixed(1)}`); if (trail.length > 24) trail.shift(); }
    if (time - progT > 8) { console.log('  trail: ' + trail.join(' | ')); console.log(`  STUCK at ${b.pos.x.toFixed(1)},${b.pos.z.toFixed(1)} y=${b.pos.y.toFixed(1)} spd=${b.speed.toFixed(1)} fwd=${b.fwd.x.toFixed(2)},${b.fwd.z.toFixed(2)} thr=${b.controls.throttle.toFixed(2)} steer=${b.controls.steer.toFixed(2)} rev=${ai.reverseTime.toFixed(1)} aiIdx=${ai.idx} grounded=${b.grounded} wet=${b.wet.toFixed(2)}`); break; }
    if (b.speed < 4) { slow += DT; if (slow > 2 && !slowLogged) { slowLogged = true; console.log(`  slow at ${b.pos.x.toFixed(0)},${b.pos.z.toFixed(0)} t=${time.toFixed(1)} rev=${ai.reverseTime.toFixed(1)}`); } } else { slow = 0; slowLogged = false; }
    if (b.wet <= 0 && !b.grounded) { air += DT; airMax = Math.max(airMax, air); } else air = 0;
    if (b.scraping > 1) { scrapes += DT; const k = Math.round(world.track.nearest(b.pos.x, b.pos.z, idx, 20, 200).frac * 50) / 50; scrapeAt[k] = (scrapeAt[k] || 0) + DT; }
    const nr = world.track.nearest(b.pos.x, b.pos.z, idx, 20, 200);
    idx = nr.idx;
    if (!ai.useShortcut && nr.dist > maxOff) {
      maxOff = nr.dist; b.maxOffAt = nr.frac.toFixed(3);
      if (maxOff > world.map.track.halfWidth + 30 && !b.offLogged) { b.offLogged = true; console.log('  far off; trail: ' + trail.slice(-10).join(' | ')); }
    }
    if (lastFrac > 0.9 && nr.frac < 0.1) {
      laps++;
      if (laps > 0) lapTimes.push(time - lapStart);
      lapStart = time;
    }
    lastFrac = nr.frac;
    beached = b.grounded && !b.onRamp && b.wet <= 0 && b.speed < 6 ? beached + DT : 0;
    const isBeached = beached > 1.5;
    if (isBeached) { beached = 0; console.log(`  beached at frac ${nr.frac.toFixed(3)} pos ${b.pos.x.toFixed(0)},${b.pos.z.toFixed(0)}`); }
    if (b.up.y < 0.2 || isBeached) { resets++; console.log('  pre-flip trail: ' + trail.slice(-6).join(' | ') + ` fwdY=${b.fwd.y.toFixed(2)} rightY=${b.right.y.toFixed(2)}`); console.log(`  flip at frac ${nr.frac.toFixed(3)} pos ${b.pos.x.toFixed(0)},${b.pos.z.toFixed(0)} speed ${b.speed.toFixed(1)}`); const ri = world.track.wrap(idx - 15); b.place(world.track.x[ri], 0.5, world.track.z[ri], Math.atan2(world.track.tz[ri], world.track.tx[ri])); ai.reset(); }
  }
  console.log(`${label}: laps ${lapTimes.map((x) => x.toFixed(1)).join(', ')} s | maxOff ${maxOff.toFixed(1)} m @${b.maxOffAt} | scrape ${scrapes.toFixed(1)} s | flips ${resets} | maxAir ${airMax.toFixed(2)} s | frac ${lastFrac.toFixed(2)}`);
  console.log('  scrape by frac:', Object.entries(scrapeAt).filter(([, v]) => v > 0.3).map(([k, v]) => `${(+k).toFixed(2)}:${v.toFixed(1)}`).join(' '));
}
