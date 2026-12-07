import { makeNoise2D, fbm, smoothstep, clamp, lerp, mulberry32 } from './noise.js';

// Piecewise-linear water level along a path: profile = [[frac, level], ...]
export function profileAt(profile, f) {
  if (f <= profile[0][0]) return profile[0][1];
  for (let i = 1; i < profile.length; i++) {
    const [f1, l1] = profile[i];
    if (f <= f1) {
      const [f0, l0] = profile[i - 1];
      return l0 + (l1 - l0) * ((f - f0) / Math.max(1e-6, f1 - f0));
    }
  }
  return profile[profile.length - 1][1];
}

// river wall profile exponent: talus foot -> cliff top (see cliffProfile)
export const CLIFF_POW = 0.75;
export const CLIFF_FOOT = 6; // height where the talus meets the rock

// Heightfield for islands / seabed. Pure data (no WebGL) so physics and
// the node test harness can use it. Track corridors are carved out so the
// racing line is always navigable no matter how the islands are drawn.
export class Terrain {
  constructor(map, track, shortcut) {
    this.map = map;
    const ext = map.extent;
    this.ext = ext;
    this.res = 1024;
    this.size = ext * 2;
    this.cell = this.size / (this.res - 1);
    const res = this.res;

    const noise = makeNoise2D(1337);
    const noise2 = makeNoise2D(4242);
    this.noise = noise;

    const bank = map.track.bank ?? 18;
    const scBank = map.shortcut?.bank ?? 7;
    const multi = !!map.water; // multi-level water (rivers with drops)
    const trackIdx = multi ? new Int32Array(res * res).fill(-1) : null;
    const scIdx = multi && shortcut ? new Int32Array(res * res).fill(-1) : null;
    const trackDist = this._stamp(track, map.track.halfWidth + Math.max(bank, map.style === 'canyon' ? 50 : 26), trackIdx);
    const scDist = shortcut ? this._stamp(shortcut, map.shortcut.halfWidth + Math.max(scBank, map.style === 'canyon' ? 26 : 10), scIdx) : null;
    this.trackDist = trackDist;
    this.scDist = scDist;
    const canyon = map.style === 'canyon';
    const reefOn = !map.style && !multi && !!map.reefBeds;
    const isl0 = map.islands?.[0];
    this._i0 = isl0 ? { ...isl0, c: Math.cos(isl0.rot || 0), s: Math.sin(isl0.rot || 0) } : null;

    // water level per cell: from the nearest path's level profile
    this.level = null;
    if (multi) {
      const L = new Float32Array(res * res).fill(-100);
      const tc = track.count, scn = shortcut ? shortcut.count - 1 : 1;
      for (let k = 0; k < res * res; k++) {
        const ti = trackIdx[k], si = scIdx ? scIdx[k] : -1;
        if (si >= 0 && (ti < 0 || scDist[k] < trackDist[k])) L[k] = profileAt(map.water.shortcut, si / scn);
        else if (ti >= 0) L[k] = profileAt(map.water.track, ti / tc);
      }
      this.level = L;
    }

    const h = new Float32Array(res * res);
    const sb = map.seabed;
    const islands = map.islands.map((isl) => ({
      ...isl, c: Math.cos(isl.rot || 0), s: Math.sin(isl.rot || 0),
    }));

    for (let j = 0; j < res; j++) {
      const z = -ext + j * this.cell;
      for (let i = 0; i < res; i++) {
        const x = -ext + i * this.cell;
        const r = Math.hypot(x, z);
        let height = lerp(sb.lagoon, sb.deep, smoothstep(sb.deepStart, sb.deepEnd, r));
        height += fbm(noise2, x * 0.01, z * 0.01, 3) * 1.5;

        const warp = fbm(noise, x * 0.008, z * 0.008, 3) * 0.2;
        for (const isl of islands) {
          const dx = x - isl.x, dz = z - isl.z;
          const lx = dx * isl.c + dz * isl.s;
          const lz = -dx * isl.s + dz * isl.c;
          let dn = Math.hypot(lx / isl.rx, lz / isl.rz);
          dn *= 1 + warp;
          if (dn > 1.35) continue;
          let c;
          if (isl.steep) {
            c = (isl.h + 9) * Math.pow(smoothstep(1.15, 0.55, dn), 0.7) - 9;
          } else {
            c = (isl.h + 9) * Math.pow(smoothstep(1.3, 0.15, dn), 1.25) - 9;
          }
          if (isl.peak) {
            const pd = Math.hypot(x - isl.peak.x, z - isl.peak.z) / isl.peak.r;
            if (pd < 1) {
              const cone = Math.pow(1 - pd, 1.8) * isl.peak.h;
              // crater on top
              const crater = smoothstep(0.12, 0.0, pd) * 9;
              c += cone - crater;
            }
          }
          if (c > height) height = c;
        }

        if (canyon) {
          height = this._canyonHeight(x, z, trackDist[j * res + i], scDist ? scDist[j * res + i] : 1e9);
          h[j * res + i] = height;
          continue;
        } else {
          // flatten near sea level into beaches
          if (height > 0) height = (height * height) / (height + 3);
          // rugged detail on land
          height += fbm(noise, x * 0.035, z * 0.035, 3) * 3.2 * smoothstep(1, 10, height);
        }

        // carve the main racing corridor
        const hw = map.track.halfWidth;
        const td = trackDist[j * res + i];
        // coral reef beds, shoals and sandbars beside the channel (lagoon only)
        if (reefOn) {
          const rw = this._reefW(x, z, td, scDist ? scDist[j * res + i] : 1e9);
          if (rw > 0.02) {
            const tgt = -4.5 + rw * 3.4 + smoothstep(0.02, 0.25, rw) * 0.6 + fbm(noise2, x * 0.04 + 3, z * 0.04, 2) * 1.3 + fbm(noise2, x * 0.13, z * 0.13 + 9, 2) * 0.55 + smoothstep(0.88, 1, rw) * 2.0;
            if (tgt > height) height = lerp(height, tgt, smoothstep(0.02, 0.2, rw));
          }
        }
        if (td < hw + bank) {
          const carve = map.track.carveDepth + (multi ? profileAt(map.water.track, trackIdx[j * res + i] / track.count) : 0);
          // canyon: tall walls rise fast, so start them at the channel edge
          const t = smoothstep(canyon ? hw + 1 : hw - 1.5, hw + bank, td);
          if (height > carve) height = carve + (height - carve) * t;
        }
        // carve the shortcut (steep walls)
        if (scDist) {
          const shw = map.shortcut.halfWidth;
          const sd = scDist[j * res + i];
          if (sd < shw + scBank) {
            const carve = map.shortcut.depth + (multi ? profileAt(map.water.shortcut, scIdx[j * res + i] / (shortcut.count - 1)) : 0);
            const t = smoothstep(shw - 1, shw + scBank, sd);
            if (height > carve) height = carve + (height - carve) * t;
          }
        }
        h[j * res + i] = height;
      }
    }
    this.h = h;

    // reefs (just under the surface) and rocks in the shortcut
    this.rocks = [];
    this.arch = null;
    if (shortcut) {
      const sc = map.shortcut;
      const p = {};
      for (const reef of sc.reefs || []) {
        shortcut.at(reef.at, p);
        const cx = p.x + p.nx * reef.side * 4.5, cz = p.z + p.nz * reef.side * 4.5;
        this._bump(cx, cz, reef.r, -0.3);
      }
      for (const rk of sc.rocks || []) {
        shortcut.at(rk.at, p);
        const cx = p.x + p.nx * rk.side * sc.halfWidth, cz = p.z + p.nz * rk.side * sc.halfWidth;
        this.rocks.push({ x: cx, y: 0.2, z: cz, r: rk.r, kind: 'channel' });
      }
      if (sc.archAt !== undefined) {
        shortcut.at(sc.archAt, p);
        this.arch = { x: p.x, z: p.z, tx: p.tx, tz: p.tz, span: sc.halfWidth + 6 };
      }
    }

    // scattered shoreline rocks (collidable), kept off the racing corridor
    const rand = mulberry32(99);
    let tries = 0;
    while (this.rocks.length < 90 && tries < 20000) {
      tries++;
      const x = (rand() * 2 - 1) * ext * 0.95, z = (rand() * 2 - 1) * ext * 0.95;
      const hh = this.heightAt(x, z) - this.levelAt(x, z);
      if (hh < -2.6 || hh > 0.6) continue;
      if (this.trackDistAt(x, z) < map.track.halfWidth + 6) continue;
      if (scDist && this._sample(scDist, x, z) < map.shortcut.halfWidth + 9) continue;
      const r = 1.2 + rand() * 2.6;
      this.rocks.push({ x, y: this.heightAt(x, z) + r * 0.3, z, r, kind: 'shore' });
    }
  }

  // Canyon country, after Glen Canyon / Horseshoe Bend: a flat-topped plateau
  // with a few taller mesas, a butte inside the horseshoe, and the river cut
  // straight down into it. Across the river the wall goes: deep channel ->
  // shallow teal shelf -> narrow green shore -> talus slope -> sheer ledged
  // cliff -> rim. The cliff line wanders in and out (alcoves, buttresses).
  // Where the river wall sits at (x, z): talus foot and cliff top distances
  // from the channel centreline. Shared with the render-side cliff faces.
  cliffProfile(x, z) {
    const noise = this.noise, hw = this.map.track.halfWidth;
    const nA = fbm(noise, x * 0.018, z * 0.018, 3); // cliff line wander
    const nB = fbm(noise, x * 0.06 + 9, z * 0.06, 2); // small buttresses
    const talusEnd = hw + 10 + nA * 4;
    return { talusEnd, cliffEnd: talusEnd + 12 + nB * 3 };
  }
  // the plateau surface before the river is cut into it
  plateauAt(x, z) {
    return this._canyonHeight(x, z, this.trackDistAt(x, z), 1e9, true);
  }

  _canyonHeight(x, z, td, sd, noWall = false) {
    const map = this.map, noise = this.noise;
    const rim = map.plateau;
    // plateau: almost flat slickrock with low swells
    let h = rim + fbm(noise, x * 0.004, z * 0.004, 4) * 4 + Math.max(0, fbm(noise, x * 0.02 + 40, z * 0.02, 2)) * 2.5;
    // butte inside the loop, slightly lower than the rim, with a stepped edge
    const bt = map.butte;
    if (bt) {
      const d = Math.hypot(x - bt.x, z - bt.z) / bt.r;
      h -= bt.drop * smoothstep(1.15, 0.85, d);
    }
    // distant mesas standing above the plateau (skyline), kept off the river
    const hw = map.track.halfWidth;
    for (const m of map.mesas || []) {
      const d = Math.hypot(x - m.x, z - m.z) / m.r;
      if (d < 1.1 && td > hw + map.track.bank + 25) {
        const n = fbm(noise, x * 0.05, z * 0.05, 2) * 0.12;
        h = Math.max(h, rim + m.h * smoothstep(1.0 + n, 0.88 + n, d));
      }
    }
    // horizontal strata ledges on everything above the river
    const strata = (v) => {
      const step = 5.5;
      const fl = Math.floor(v / step) * step;
      return fl + smoothstep(0.3, 1, (v - fl) / step) * step;
    };

    // --- main river wall ---
    if (noWall) return h;
    const { talusEnd, cliffEnd } = this.cliffProfile(x, z);
    if (td < cliffEnd + 1) {
      const shelfEnd = hw + 3.5;
      const shoreEnd = hw + 5.5;
      let w;
      // (the shelf stays deeper than a hull's draft until the last metre, so
      // running wide costs a wall, not a grinding beach)
      if (td < hw) w = map.track.carveDepth + smoothstep(hw - 5, hw, td) * 0.8;
      else if (td < shelfEnd) w = lerp(-3.7, -0.6, Math.pow((td - hw) / (shelfEnd - hw), 2));
      else if (td < shoreEnd) w = lerp(-0.6, 2.2, smoothstep(shelfEnd, shoreEnd, td));
      else if (td < talusEnd) w = lerp(2.2, CLIFF_FOOT, Math.pow((td - shoreEnd) / (talusEnd - shoreEnd), 1.4));
      // (the ledged rock faces are separate render meshes laid over this slope)
      else if (td < cliffEnd) w = lerp(CLIFF_FOOT, h, Math.pow((td - talusEnd) / (cliffEnd - talusEnd), CLIFF_POW));
      else w = h;
      h = Math.min(h, w);
    }

    // --- slot canyon: sheer, swirling walls straight down to the water ---
    if (sd < 32) {
      // the mouths flare into funnels where the slot meets the river
      const shw = map.shortcut.halfWidth + Math.max(0, hw + 30 - td) * 0.35;
      // wavy wall line (the flowing Antelope look) that never pinches the channel
      const sw = Math.abs(fbm(noise, x * 0.08 + 3, z * 0.08 - 7, 2)) * 2.2;
      const wallAt = shw + 0.8 + sw;
      let w;
      if (sd < shw) w = map.shortcut.depth;
      else if (sd < wallAt) w = lerp(map.shortcut.depth, 1.5, smoothstep(shw, wallAt, sd));
      else w = lerp(1.5, h, smoothstep(wallAt, wallAt + 2.2 + map.shortcut.bank, sd));
      h = Math.min(h, w);
    }
    return h;
  }

  // 0..1 weight of the coral-reef bed field at (x, z): beside the channel
  // (never inside it), away from the shortcut and the resort island.
  _reefW(x, z, td, sd) {
    const hw = this.map.track.halfWidth, i0 = this._i0;
    const dx = i0 ? x - i0.x : 0, dz = i0 ? z - i0.z : 0;
    const dn0 = i0 ? Math.hypot((dx * i0.c + dz * i0.s) / i0.rx, (-dx * i0.s + dz * i0.c) / i0.rz) : 9;
    const edge = smoothstep(hw + 11, hw + 36, td) * smoothstep(hw + 190, hw + 120, td) * smoothstep(60, 95, sd) * smoothstep(1.3, 1.55, dn0);
    if (edge <= 0) return 0;
    const n = fbm(this.noise, x * 0.011 + 20, z * 0.011 - 8, 3);
    return smoothstep(-0.14, 0.55, n) * edge;
  }
  reefAt(x, z) {
    if (!this.map.reefBeds) return 0;
    return this._reefW(x, z, this.trackDistAt(x, z), this.shortcutDistAt(x, z));
  }

  _bump(cx, cz, r, top) {
    const res = this.res, ext = this.ext, cell = this.cell;
    const i0 = Math.floor((cx - r - -ext) / cell), i1 = Math.ceil((cx + r + ext) / cell);
    const j0 = Math.floor((cz - r + ext) / cell), j1 = Math.ceil((cz + r + ext) / cell);
    for (let j = Math.max(0, j0); j <= Math.min(res - 1, j1); j++) {
      for (let i = Math.max(0, i0); i <= Math.min(res - 1, i1); i++) {
        const x = -ext + i * cell, z = -ext + j * cell;
        const d = Math.hypot(x - cx, z - cz) / r;
        if (d >= 1) continue;
        const v = top - d * d * 3;
        const k = j * res + i;
        if (v > this.h[k]) this.h[k] = v;
      }
    }
  }

  // Min distance from every grid cell to a sampled path, within radius.
  _stamp(path, radius, idxOut = null) {
    const res = this.res, ext = this.ext, cell = this.cell;
    const d = new Float32Array(res * res).fill(1e9);
    const rc = Math.ceil(radius / cell);
    for (let k = 0; k < path.count; k++) {
      const px = path.x[k], pz = path.z[k];
      const ci = Math.round((px + ext) / cell), cj = Math.round((pz + ext) / cell);
      for (let j = Math.max(0, cj - rc); j <= Math.min(res - 1, cj + rc); j++) {
        const z = -ext + j * cell;
        const dz = z - pz;
        for (let i = Math.max(0, ci - rc); i <= Math.min(res - 1, ci + rc); i++) {
          const x = -ext + i * cell;
          const dx = x - px;
          const dd = Math.sqrt(dx * dx + dz * dz);
          const idx = j * res + i;
          if (dd < d[idx]) { d[idx] = dd; if (idxOut) idxOut[idx] = k; }
        }
      }
    }
    return d;
  }

  _sample(arr, x, z) {
    const res = this.res;
    let fx = (x + this.ext) / this.cell, fz = (z + this.ext) / this.cell;
    if (fx < 0 || fz < 0 || fx > res - 1 || fz > res - 1) return null;
    const i = Math.min(res - 2, Math.floor(fx)), j = Math.min(res - 2, Math.floor(fz));
    const tx = fx - i, tz = fz - j;
    const k = j * res + i;
    const a = arr[k], b = arr[k + 1], c = arr[k + res], d = arr[k + res + 1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }

  heightAt(x, z) {
    const v = this._sample(this.h, x, z);
    return v === null ? (this.map.outsideHeight ?? this.map.seabed.deep) : v;
  }

  // Resting water surface height (0 everywhere unless the map has levels).
  levelAt(x, z) {
    if (!this.level) return 0;
    const v = this._sample(this.level, x, z);
    return v === null ? -100 : v;
  }
  // used by the wave field shore damping (same grid the GPU samples)
  lowAt(x, z) { return this.heightAt(x, z); }

  shortcutDistAt(x, z) {
    if (!this.scDist) return 1e9;
    const v = this._sample(this.scDist, x, z);
    return v === null ? 1e9 : Math.min(v, 1e9);
  }

  trackDistAt(x, z) {
    const v = this._sample(this.trackDist, x, z);
    return v === null ? 1e9 : Math.min(v, 1e9);
  }

  normalAt(x, z, out) {
    const e = this.cell;
    const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const hz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    let nx = -hx / (2 * e), ny = 1, nz = -hz / (2 * e);
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l; out.y = ny / l; out.z = nz / l;
    return out;
  }
}
