import { loadMap, Path } from './track.js';
import { Terrain } from './terrain.js';
import { WaveField } from './waves.js';

// Everything physics needs to know about a map, with no rendering.
export class World {
  constructor(mapDef) {
    const map = loadMap(mapDef);
    this.map = map;
    this.track = new Path(map.track.points, true, 2);
    this.shortcut = map.shortcut ? new Path(map.shortcut.points, false, 2) : null;
    this.terrain = new Terrain(map, this.track, this.shortcut);
    this.waves = new WaveField(map);
    this.waves.terrain = this.terrain;
    this.rocks = this.terrain.rocks;
    this.time = 0;

    // ramps placed along the track
    const p = {};
    this.ramps = map.ramps.map((r) => {
      this.track.at(r.at, p);
      const cx = p.x + p.nx * r.offset, cz = p.z + p.nz * r.offset;
      const lv = this.terrain.levelAt(cx, cz); // ramp heights are relative to the water
      return {
        x: cx, z: cz, dx: p.tx, dz: p.tz, px: p.nx, pz: p.nz,
        length: r.length, width: r.width, h0: r.h0 + lv, h1: r.h1 + lv,
        slope: (r.h1 - r.h0) / r.length,
      };
    });

    this.boostPads = (map.boostPads || []).map((bp) => {
      const path = bp.path === 'shortcut' ? this.shortcut : this.track;
      path.at(bp.at, p);
      return { x: p.x + p.nx * bp.offset, z: p.z + p.nz * bp.offset, dx: p.tx, dz: p.tz, r: 4.5 };
    });

    // AI racing paths: main loop, and a loop that uses the shortcut
    this.aiPaths = { main: this.track };
    if (this.shortcut) this.aiPaths.shortcut = this._buildShortcutLoop();
  }

  _buildShortcutLoop() {
    const t = this.track, s = this.shortcut;
    const a = t.nearest(s.x[0], s.z[0]).idx;
    const b = t.nearest(s.x[s.count - 1], s.z[s.count - 1]).idx;
    const pts = [];
    const step = 6; // resample coarse, Path re-smooths it
    for (let i = b; ; i = t.wrap(i + step)) {
      pts.push([t.x[i], t.z[i]]);
      const remaining = (a - i + t.count) % t.count;
      if (remaining < step) break;
    }
    for (let i = 0; i < s.count; i += 4) pts.push([s.x[i], s.z[i]]);
    this.shortcutRange = { from: a / t.count, to: b / t.count };
    return new Path(pts, true, 2);
  }

  // Returns true (and boosts) when a boat on the water crosses a boost pad.
  checkBoostPad(boat, dt) {
    boat.padCooldown = Math.max(0, (boat.padCooldown || 0) - dt);
    if (boat.padCooldown > 0 || boat.wet < 0.05) return false;
    for (const bp of this.boostPads) {
      if ((boat.pos.x - bp.x) ** 2 + (boat.pos.z - bp.z) ** 2 < bp.r * bp.r) {
        boat.boost(1.3, 0.75);
        boat.padCooldown = 1;
        return true;
      }
    }
    return false;
  }

  // Highest solid surface (terrain or ramp) under a point; returns height
  // and surface normal in `out`. `y` lets ramps ignore points underneath them.
  groundAt(x, y, z, out) {
    let h = this.terrain.heightAt(x, z);
    out.h = h; out.ramp = false;
    out.nx = 0; out.ny = 1; out.nz = 0;
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      const rx = x - r.x, rz = z - r.z;
      const s = rx * r.dx + rz * r.dz;
      const w = rx * r.px + rz * r.pz;
      if (Math.abs(s) > r.length / 2 || Math.abs(w) > r.width / 2) continue;
      const rh = r.h0 + (s + r.length / 2) * r.slope;
      if (rh > out.h && y > rh - 2.2) {
        out.h = rh;
        if (y > rh - 0.7) {
          out.ramp = true;
          const l = Math.hypot(r.slope, 1);
          out.nx = (-r.dx * r.slope) / l; out.ny = 1 / l; out.nz = (-r.dz * r.slope) / l;
        } else {
          // deep inside the ramp = came in through a side or the top end:
          // act as a wall pushing out sideways, never as a launcher
          out.ramp = false; out.side = true;
          const ws = w >= 0 ? 1 : -1;
          // (a small ny keeps the contact's penetration term alive; boat.js
          // treats ny < 0.7 as a wall and flattens the push to horizontal)
          out.nx = r.px * ws * 0.95; out.ny = 0.3; out.nz = r.pz * ws * 0.95;
        }
      }
    }
    if (out.side) { out.side = false; return out; }
    if (!out.ramp && out.h > -3) {
      this.terrain.normalAt(x, z, out._n || (out._n = {}));
      out.nx = out._n.x; out.ny = out._n.y; out.nz = out._n.z;
    }
    return out;
  }
}
