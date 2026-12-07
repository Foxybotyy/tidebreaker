import { clamp, smoothstep } from './noise.js';

const G = 9.81;

// Gerstner wave field. The SAME maths runs in the water vertex shader
// (see render/water.js) so boats float exactly on what you see.
export class WaveField {
  constructor(map) {
    const n = map.waves.length;
    this.swell = map.swell;
    this.terrain = null; // set once terrain exists (for shore damping)
    this.time = 0;
    this.waves = map.waves.map((w) => {
      const a = (w.dir * Math.PI) / 180;
      const k = (2 * Math.PI) / w.length;
      return {
        dx: Math.cos(a), dz: Math.sin(a),
        k, omega: Math.sqrt(G * k), amp: w.amp,
        // normalised against the biggest swell so crests never loop over
        Q: map.steepness / (k * w.amp * n * (map.swell.base + map.swell.extra) * 0.75),
      };
    });
    this._d = { x: 0, y: 0, z: 0 };
    // boat wakes: an object with heightAt(x, z) (the GPU water simulation's
    // read-back), or null when there is none (headless sims)
    this.wake = null;
  }

  wakeAt(x, z) { return this.wake ? this.wake.heightAt(x, z) : 0; }

  ampScale(x, z) {
    const s = this.swell;
    let a = s.base + s.extra * smoothstep(s.a, s.b, x * s.dir[0] + z * s.dir[1]);
    if (this.terrain) {
      const depth = this.terrain.levelAt(x, z) - this.terrain.lowAt(x, z);
      a *= clamp((depth - 0.5) / 5, 0.2, 1);
    }
    return a;
  }

  displace(x, z, t, out = this._d) {
    const s = this.ampScale(x, z);
    let dx = 0, dy = 0, dz = 0;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      const A = w.amp * s;
      const f = w.k * (w.dx * x + w.dz * z) - w.omega * t;
      const c = Math.cos(f);
      dx += w.Q * A * w.dx * c;
      dz += w.Q * A * w.dz * c;
      dy += A * Math.sin(f);
    }
    out.x = dx; out.y = dy; out.z = dz;
    return out;
  }

  // Height of the water surface above world point (x,z): invert the
  // horizontal Gerstner displacement with a few fixed-point iterations.
  heightAt(x, z, t = this.time) {
    let px = x, pz = z;
    const d = this._d;
    for (let i = 0; i < 3; i++) {
      this.displace(px, pz, t, d);
      px = x - d.x; pz = z - d.z;
    }
    const base = this.terrain ? this.terrain.levelAt(px, pz) : 0;
    return base + this.displace(px, pz, t, d).y;
  }
}
