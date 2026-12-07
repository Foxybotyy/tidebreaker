import * as THREE from 'three';

// A path sampled at (roughly) even spacing. Used for the main racing line
// (closed) and for the shortcut (open).
export class Path {
  constructor(points, closed, spacing = 2) {
    this.closed = closed;
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(p[0], 0, p[1])),
      closed,
      'centripetal'
    );
    this.curve = curve;
    this.length = curve.getLength();
    const n = Math.max(8, Math.round(this.length / spacing));
    this.n = n;
    this.spacing = this.length / n;
    const pts = curve.getSpacedPoints(closed ? n : n); // n+1 points
    const count = closed ? n : n + 1;
    this.count = count;
    this.x = new Float32Array(count);
    this.z = new Float32Array(count);
    this.tx = new Float32Array(count);
    this.tz = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.x[i] = pts[i].x;
      this.z[i] = pts[i].z;
    }
    for (let i = 0; i < count; i++) {
      let a = i - 1, b = i + 1;
      if (closed) { a = (a + count) % count; b = b % count; }
      else { a = Math.max(0, a); b = Math.min(count - 1, b); }
      let dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
    }
  }

  wrap(i) {
    if (this.closed) return ((i % this.count) + this.count) % this.count;
    return Math.max(0, Math.min(this.count - 1, i));
  }

  // Sample at fraction f in [0,1) with linear interpolation.
  at(f, out = {}) {
    let u = f * (this.closed ? this.count : this.count - 1);
    if (this.closed) u = ((u % this.count) + this.count) % this.count;
    const i0 = Math.floor(u), i1 = this.wrap(i0 + 1);
    const t = u - i0;
    const i0w = this.wrap(i0);
    out.x = this.x[i0w] + (this.x[i1] - this.x[i0w]) * t;
    out.z = this.z[i0w] + (this.z[i1] - this.z[i0w]) * t;
    let tx = this.tx[i0w] + (this.tx[i1] - this.tx[i0w]) * t;
    let tz = this.tz[i0w] + (this.tz[i1] - this.tz[i0w]) * t;
    const l = Math.hypot(tx, tz) || 1;
    out.tx = tx / l; out.tz = tz / l;
    // right-hand normal when facing along tangent (x right, z down on map)
    out.nx = -out.tz; out.nz = out.tx;
    return out;
  }

  // Nearest sample index, searching a window around `hint` (or globally).
  nearest(x, z, hint = -1, back = 20, fwd = 120) {
    let best = -1, bestD = Infinity;
    if (hint < 0) {
      for (let i = 0; i < this.count; i++) {
        const dx = this.x[i] - x, dz = this.z[i] - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
    } else {
      for (let k = -back; k <= fwd; k++) {
        const i = this.wrap(hint + k);
        const dx = this.x[i] - x, dz = this.z[i] - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    const dx = x - this.x[best], dz = z - this.z[best];
    // signed lateral offset (positive = right of travel direction)
    const lateral = dx * -this.tz[best] + dz * this.tx[best];
    return { idx: best, dist: Math.sqrt(bestD), lateral, frac: best / (this.closed ? this.count : this.count - 1) };
  }

  // Heading change (radians) between idx and idx+ahead samples.
  turnAhead(idx, aheadSamples) {
    const j = this.wrap(idx + aheadSamples);
    const a = Math.atan2(this.tz[idx], this.tx[idx]);
    const b = Math.atan2(this.tz[j], this.tx[j]);
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }
}

// Turn a closed list of corners [x, z, radius] into dense points with
// rounded corners (quadratic Bezier per corner, straight segments between).
// Handy for city-style tracks with sharp 90-degree turns.
export function roundedCorners(corners) {
  const out = [];
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const p = corners[(i - 1 + n) % n], c = corners[i], q = corners[(i + 1) % n];
    const l1 = Math.hypot(c[0] - p[0], c[1] - p[1]), l2 = Math.hypot(q[0] - c[0], q[1] - c[1]);
    const d1 = [(c[0] - p[0]) / l1, (c[1] - p[1]) / l1], d2 = [(q[0] - c[0]) / l2, (q[1] - c[1]) / l2];
    const cosT = Math.max(-1, Math.min(1, -(d1[0] * d2[0] + d1[1] * d2[1])));
    const theta = Math.acos(cosT); // interior angle
    let t = c[2] / Math.tan(theta / 2);
    t = Math.min(t, l1 * 0.45, l2 * 0.45);
    const A = [c[0] - d1[0] * t, c[1] - d1[1] * t], B = [c[0] + d2[0] * t, c[1] + d2[1] * t];
    for (let k = 0; k <= 6; k++) {
      const s = k / 6, a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, e = s * s;
      out.push([a * A[0] + b * c[0] + e * B[0], a * A[1] + b * c[1] + e * B[1]]);
    }
    // midpoint of the following straight keeps Catmull-Rom from bulging
    const A2 = (() => {
      const r = corners[(i + 2) % n];
      const lq = Math.hypot(r[0] - q[0], r[1] - q[1]);
      const dq = [(r[0] - q[0]) / lq, (r[1] - q[1]) / lq];
      const cq = Math.max(-1, Math.min(1, -(d2[0] * dq[0] + d2[1] * dq[1])));
      const tq = Math.min(q[2] / Math.tan(Math.acos(cq) / 2), l2 * 0.45, lq * 0.45);
      return [q[0] - d2[0] * tq, q[1] - d2[1] * tq];
    })();
    const segLen = Math.hypot(A2[0] - B[0], A2[1] - B[1]);
    const pieces = Math.max(1, Math.floor(segLen / 30));
    for (let k = 1; k < pieces; k++) {
      const s = k / pieces;
      out.push([B[0] + (A2[0] - B[0]) * s, B[1] + (A2[1] - B[1]) * s]);
    }
  }
  return out;
}

// Scale map design units to world units.
export function loadMap(def) {
  const s = def.scale;
  const sp = (p) => [p[0] * s, p[1] * s];
  const scaleCorners = (pts) => pts.map((p) => [p[0] * s, p[1] * s, (p[2] || 0) * s]);
  let trackPts = def.track.corners ? roundedCorners(scaleCorners(def.track.corners)) : def.track.points.map(sp);
  if (def.track.startFrac) {
    // rotate so the start line sits mid-straight instead of on a corner
    const k = Math.round(def.track.startFrac * trackPts.length);
    trackPts = trackPts.slice(k).concat(trackPts.slice(0, k));
  }
  return {
    ...def,
    basins: (def.basins || []).map((b) => ({ ...b, x: b.x * s, z: b.z * s, r: b.r * s })),
    landHalf: def.landHalf ? def.landHalf * s : 0,
    islands: def.islands.map((i) => ({
      ...i,
      x: i.x * s, z: i.z * s, rx: i.rx * s, rz: i.rz * s,
      peak: i.peak ? { ...i.peak, x: i.peak.x * s, z: i.peak.z * s, r: i.peak.r * s } : null,
    })),
    track: { ...def.track, points: trackPts },
    shortcut: def.shortcut ? { ...def.shortcut, points: def.shortcut.points.map(sp) } : null,
    swell: { ...def.swell, a: def.swell.a * s, b: def.swell.b * s },
    seabed: { ...def.seabed, deepStart: def.seabed.deepStart * s, deepEnd: def.seabed.deepEnd * s },
  };
}
