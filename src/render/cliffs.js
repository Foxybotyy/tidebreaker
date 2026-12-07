import * as THREE from 'three';
import { mulberry32, smoothstep, lerp } from '../core/noise.js';
import { CLIFF_POW, CLIFF_FOOT } from '../core/terrain.js';
import { createTerrainMaterial } from './terrainMaterial.js';

// Ledged sandstone walls for the canyon (Glen Canyon / Lake Powell look).
// A heightfield can't carry a 60 m cliff that is only ~12 m deep, so the
// river walls are separate "curtain" meshes following the channel, laid just
// in front of the terrain's own slope. Rock comes in horizontal beds that
// run the whole canyon: hard beds stand out as sheer faces with an overhang
// at their base (a dark shadow seam), soft beds weather back into sloping
// benches with sand collecting on top.

// Baked cavity AO (darkens vertex colour): horizon-angle search over the wall's
// own depth grid. Set AO.strength = 0 to disable.
const AO = {
  strength: 0.62, // 0..1 max darkening in the deepest crevices
  up: 9, down: 4, along: 4, // search reach in rows / columns
  foot: 7, footStrength: 0.35, // darken the base of the wall (m above yMin)
};
const ROW = 0.45; // vertical spacing of mesh rows (m)
const COL = 1.1; // spacing along the wall at the channel centreline (m)

// One stack of beds for the whole canyon, so ledges line up wall to wall.
function makeBeds() {
  const rand = mulberry32(2024);
  const beds = [];
  let y = -2;
  while (y < 130) {
    const hard = rand() < 0.55;
    const t = hard ? 2.6 + rand() * 6.5 : 1.4 + rand() * 3.5;
    beds.push({
      y0: y, y1: y + t, hard,
      out: hard ? 0.9 + rand() * 2.2 : 0.15 + rand() * 0.4, // stands proud of the slope (m)
      tone: rand(), cream: hard && rand() < 0.35,
    });
    y += t;
  }
  return beds;
}
const BEDS = makeBeds();
function bedAt(y) {
  let lo = 0, hi = BEDS.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (BEDS[m].y1 <= y) lo = m + 1; else hi = m;
  }
  return BEDS[lo];
}

// Formations by height above the water (reference brief): Kayenta/Wingate
// deep reds low down, Navajo salmon-orange through the middle, bleached buff
// near the rim. Varnish, bathtub ring, cross-bedding and sand drifts are done
// per pixel in terrainMaterial.js (world height / position).
const cKayenta = new THREE.Color('#7a4234'), cKayentaLit = new THREE.Color('#8c5240');
const cWingate = new THREE.Color('#a8472a'), cWingateLit = new THREE.Color('#c85a30');
const cNavMid = new THREE.Color('#b8683a'), cNavLit = new THREE.Color('#d98446');
const cBleach = new THREE.Color('#e6cba4');
const cCream = new THREE.Color('#e6cba4');
const cSandTop = new THREE.Color('#d8b484'), cShade = new THREE.Color('#7a3b24');
const _bc = new THREE.Color();
function rockColor(out, bed, y) {
  const t = bed.tone;
  if (y < 30) {
    // lower walls: Kayenta ledges alternate with sheer Wingate
    if (bed.hard) out.copy(cWingate).lerp(cWingateLit, t); else out.copy(cKayenta).lerp(cKayentaLit, t);
    // blend up into the Navajo above
    out.lerp(_bc.copy(cNavMid).lerp(cNavLit, t), smoothstep(20, 34, y));
  } else {
    out.copy(cNavMid).lerp(cNavLit, t);
  }
  // paler, yellower and sun-baked toward the rim
  out.lerp(cBleach, smoothstep(70, 130, y) * 0.55);
  return out;
}

export function createCliffs(world) {
  const terrain = world.terrain, map = world.map;
  if (map.style !== 'canyon') return null;
  const track = world.track;
  const hw = map.track.halfWidth;
  const noise = terrain.noise;
  const group = new THREE.Group();
  const mat = createTerrainMaterial('canyon');
  const p = {};
  const n = Math.round(track.length / COL);

  for (const side of [1, -1]) {
    // per column: wall geometry along a ray out from the centreline
    const cols = [];
    for (let k = 0; k < n; k++) {
      track.at(k / n, p);
      const nx = p.nx * side, nz = p.nz * side;
      // profile sampled where the wall is
      const mx = p.x + nx * (hw + 18), mz = p.z + nz * (hw + 18);
      const { talusEnd, cliffEnd } = terrain.cliffProfile(mx, mz);
      const tx = p.x + nx * cliffEnd, tz = p.z + nz * cliffEnd;
      // only where this stretch of channel really owns the wall: not where
      // another reach is nearer, not at the slot canyon's mouth
      let ok = Math.abs(terrain.trackDistAt(tx, tz) - cliffEnd) < 3.5 && terrain.trackDistAt(p.x + nx * talusEnd, p.z + nz * talusEnd) > talusEnd - 3;
      for (let d = talusEnd - 4; ok && d <= cliffEnd + 6; d += 3) {
        if (terrain.shortcutDistAt(p.x + nx * d, p.z + nz * d) < 36) ok = false;
      }
      const H = terrain.plateauAt(tx, tz);
      if (H < 25) ok = false;
      cols.push({ ok, x: p.x, z: p.z, nx, nz, talusEnd, cliffEnd, H, s: k * COL });
    }
    // rows: y from below the talus top to just over the rim
    const yMin = 3;
    const yMax = 130;
    const rows = Math.ceil((yMax - yMin) / ROW) + 1;
    const pos = [], col = [], idx = [];
    const vid = new Int32Array(n * rows).fill(-1);
    const dep = new Float32Array(n * rows).fill(NaN); // wall depth per grid vertex (for AO)
    const c = new THREE.Color();
    for (let k = 0; k < n; k++) {
      const C = cols[k];
      if (!C.ok) continue;
      // erosion varies along the wall (buttresses / alcoves / flutes)
      const er = noise(C.s * 0.03 + side * 50, 3.1) * 0.5 + 0.5;
      for (let r = 0; r < rows; r++) {
        let y = yMin + r * ROW;
        let lip = 0;
        if (y > C.H) { if (y - ROW > C.H) break; y = C.H; lip = 1; }
        // gentle dip so beds aren't ruler-straight across the whole map
        const yb = y + noise(C.x * 0.006, C.z * 0.006) * 2.5;
        const bed = bedAt(yb);
        const u = (yb - bed.y0) / (bed.y1 - bed.y0);
        // base slope (same curve as the heightfield behind it)
        const slope = (yy) => {
          const t = Math.pow(Math.max(0, Math.min(1, (yy - CLIFF_FOOT) / (C.H - CLIFF_FOOT))), 1 / CLIFF_POW);
          return C.talusEnd + t * (C.cliffEnd - C.talusEnd);
        };
        let d;
        const along = noise(C.s * 0.11 + bed.y0, bed.y0 * 0.3) * 0.5 + 0.5; // per-bed erosion along the wall
        if (bed.hard) {
          // vertical joints split hard beds into blocks that weather back unevenly
          const bl = 4 + bed.tone * 9; // block length for this bed
          const bs = (C.s + bed.y0 * 7.3) / bl;
          const bi = Math.floor(bs), bf = bs - bi;
          const blockK = 0.35 + 0.9 * (Math.sin(bi * 12.9898 + bed.y0 * 78.233) * 0.5 + 0.5);
          const crack = smoothstep(0.06, 0, Math.min(bf, 1 - bf) * bl / 6) * 0.7;
          // sheer face: hold the bed's foot position all the way up, standing proud
          const out = bed.out * (0.45 + 0.75 * along) * (0.6 + 0.6 * er) * blockK - crack;
          d = slope(bed.y0) - out;
          // rounded top edge and a slightly undercut base
          d += smoothstep(0.82, 1, u) * out * 0.5 - smoothstep(0.12, 0, u) * 0.25;
        } else {
          // soft bed: weathers back along the slope, concave bench at its top
          const out = bed.out * (0.5 + along);
          d = lerp(slope(bed.y0), slope(bed.y1), Math.pow(u, 0.6)) - out + 0.6;
        }
        // vertical fluting and small-scale roughness on the faces
        d += noise(C.s * 0.25, yb * 0.08 + side * 9) * 0.45 + noise(C.s * 0.9, yb * 0.5) * 0.12;
        d -= 0.7; // always in front of the terrain slope behind
        if (y < CLIFF_FOOT) d = Math.min(d, C.talusEnd - (CLIFF_FOOT - y) * 0.4); // foot dives into the talus
        if (lip) d = C.cliffEnd + 2; // fold the lip back onto the rim
        vid[k * rows + r] = pos.length / 3;
        dep[k * rows + r] = d;
        pos.push(C.x + C.nx * d, y, C.z + C.nz * d);
        // colour: beds alternate red/orange, some hard beds pale cream;
        // desert varnish streaks run down from the rim
        rockColor(c, bed, y);
        if (bed.cream) c.lerp(cCream, 0.4);
        if (!bed.hard) c.lerp(cShade, 0.12);
        // hue/value variation per bed (low-frequency), beds bleach toward
        // their tops and stain darker at their base; varnish is in the shader
        c.multiplyScalar((0.86 + 0.24 * u) * (0.9 + 0.2 * noise(C.s * 0.02 + bed.y0, bed.y0 * 0.7)));
        col.push(c.r, c.g, c.b);
      }
    }
    // stitch neighbouring columns (wrap around: the track is a loop)
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      for (let r = 0; r < rows - 1; r++) {
        const a = vid[k * rows + r], b = vid[k2 * rows + r], c2 = vid[k * rows + r + 1], d2 = vid[k2 * rows + r + 1];
        if (a < 0 || b < 0 || c2 < 0 || d2 < 0) continue;
        // winding: faces point back toward the river
        if (side > 0) idx.push(a, c2, b, b, c2, d2); else idx.push(a, b, c2, b, d2, c2);
      }
    }
    if (!idx.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // sand collects on benches: lighten up-facing surfaces
    const nor = geo.attributes.normal, colA = geo.attributes.color;
    const vc = pos.length / 3;
    const splat = new Float32Array(vc * 4), level = new Float32Array(vc);
    // cavity occlusion per vertex: how far neighbours stand proud of this point
    const ao = new Float32Array(vc);
    if (AO.strength > 0) {
      const hz = (k, r, d0, dk, dr, dist, wgt) => {
        const kk = (k + dk + n) % n, rr = r + dr;
        if (rr < 0 || rr >= rows) return 0;
        const dn = dep[kk * rows + rr];
        if (dn !== dn) return 0;
        const prot = d0 - dn; // >0: neighbour is closer to the river than we are
        return prot > 0 ? Math.atan(prot / dist) * wgt : 0;
      };
      for (let k = 0; k < n; k++) for (let r = 0; r < rows; r++) {
        const i = vid[k * rows + r];
        if (i < 0) continue;
        const d0 = dep[k * rows + r];
        let hu = 0, hd = 0, ha = 0;
        for (let j = 1; j <= AO.up; j += j < 4 ? 1 : 2) hu = Math.max(hu, hz(k, r, d0, 0, j, j * ROW, 1));
        for (let j = 1; j <= AO.down; j += 2) hd = Math.max(hd, hz(k, r, d0, 0, -j, j * ROW, 0.5));
        for (let j = 1; j <= AO.along; j += j < 2 ? 1 : 2) {
          ha = Math.max(ha, hz(k, r, d0, j, 0, j * COL, 0.55), hz(k, r, d0, -j, 0, j * COL, 0.55));
        }
        // combine horizon angles (rad, up to ~pi/2) into 0..1 occlusion
        let o = 1 - (1 - Math.min(1, hu / 1.2)) * (1 - Math.min(1, hd / 1.2)) * (1 - Math.min(1, ha / 1.2));
        o = smoothstep(0.05, 0.85, o) * AO.strength;
        const yv = yMin + r * ROW;
        o = 1 - (1 - o) * (1 - (1 - smoothstep(0, AO.foot, yv - yMin)) * AO.footStrength);
        ao[i] = o;
      }
    }
    for (let i = 0; i < vc; i++) {
      const up = smoothstep(0.55, 0.85, nor.getY(i));
      c.setRGB(colA.getX(i), colA.getY(i), colA.getZ(i)).lerp(cSandTop, up * 0.7);
      // overhang undersides sit in deep shade
      c.multiplyScalar(1 - smoothstep(-0.2, -0.7, nor.getY(i)) * 0.35);
      c.multiplyScalar(1 - ao[i]);
      colA.setXYZ(i, c.r, c.g, c.b);
      splat[i * 4] = up; splat[i * 4 + 2] = 1 - up; // sandstone grain on benches, cliff photo on faces
      level[i] = pos[i * 3 + 1] - 100; // never wet
    }
    geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
    geo.setAttribute('aLevel', new THREE.BufferAttribute(level, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group };
}
