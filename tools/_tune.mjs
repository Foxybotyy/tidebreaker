import { World } from '../src/core/world.js';
import { Boat, SPEC } from '../src/core/boat.js';
import { MAPS } from '../src/maps/index.js';
const DT = 1/120;
const world = new World(MAPS.lagoon);
world.groundAt = (x, y, z, o) => { o.h = -50; o.nx = 0; o.ny = 1; o.nz = 0; o.ramp = false; return o; };
world.rocks = [];
const p = world.track.at(0.02, {});
function run(over, trim, label) {
  Object.assign(SPEC, over);
  const b = new Boat(); b.locked = false; b.place(p.x, 0.3, p.z, Math.atan2(p.tz, p.tx));
  b.controls.throttle = 1; b.trim = trim;
  let air = 0, n = 0, wf = 0, wr = 0, vy = 0, t20 = null, pitchVar = 0;
  for (let i = 0; i < 25 / DT; i++) {
    world.time += DT; b.step(DT, world); if (i % 2 === 0) b.update(DT * 2); b.trim = trim;
    if (t20 === null && b.forwardSpeed > 20) t20 = i * DT;
    if (i * DT > 15) { n++; if (b.wet <= 0) air++; wf += b.wetFront; wr += b.wetRear; vy += Math.abs(b.vel.y); pitchVar += Math.abs(b.angVel.x); }
  }
  console.log(`${label} trim ${trim}: 0-20 ${t20?.toFixed(2)}s top ${b.forwardSpeed.toFixed(1)} m/s (${(b.forwardSpeed*1.944).toFixed(0)} kn) air ${(100*air/n).toFixed(0)}% wetF ${(wf/n).toFixed(2)} wetR ${(wr/n).toFixed(2)} |vy| ${(vy/n).toFixed(2)} |pitchRate| ${(pitchVar/n).toFixed(2)}`);
}
const base = { ...SPEC };
const variants = JSON.parse(process.env.V || '[{}]');
for (const v of variants) for (const tr of [0, 1]) run({ ...base, ...v }, tr, JSON.stringify(v));

