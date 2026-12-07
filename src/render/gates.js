import * as THREE from 'three';
import { merge, paint, lathe, lathePaint, rope, ropeMaterial, pvcBumpTexture } from './props/propKit.js';

// Speed Run gates: white arches standing in the river along the main track.
// Each gate sits at a track fraction with a lateral offset that weaves left and
// right, so a clean run is a slalom. The game judges a gate when the player's
// track fraction passes it: inside the arch = pass, anywhere else = miss.

const INNER = 11; // clear width between the pillars (m)
const LEG = 4.2; // pillar height above the water before the arch springs
const TUBE = 0.5; // inflated tube radius (m)
const PANEL = 2.6; // welded panel length (m): the tube pinches at every seam

// one continuous path: left pillar up, semicircle over, right pillar down
class ArchCurve extends THREE.Curve {
  constructor(w, leg, sink) {
    super();
    this.r = w / 2; this.leg = leg; this.sink = sink;
    this.lLeg = leg + sink;
    this.lArc = Math.PI * this.r;
    this.total = this.lLeg * 2 + this.lArc;
  }
  getPoint(t, out = new THREE.Vector3()) {
    const s = t * this.total, r = this.r;
    if (s < this.lLeg) return out.set(-r, -this.sink + s, 0);
    if (s < this.lLeg + this.lArc) {
      const a = Math.PI - ((s - this.lLeg) / this.lArc) * Math.PI;
      return out.set(Math.cos(a) * r, this.leg + Math.sin(a) * r, 0);
    }
    return out.set(r, this.leg - (s - this.lLeg - this.lArc), 0);
  }
}

let shared = null;
function sharedGeo() {
  if (shared) return shared;
  const curve = new ArchCurve(INNER + TUBE * 2, LEG, 2.5);
  const SEGS = 260, RAD = 12;
  const arch = new THREE.TubeGeometry(curve, SEGS, TUBE, RAD, false);
  // inflated look: pinch the tube at every panel seam, bulge slightly between
  const pos = arch.attributes.position, uv = arch.attributes.uv, c = new THREE.Vector3();
  for (let i = 0; i <= SEGS; i++) {
    curve.getPoint(i / SEGS, c);
    const ph = ((i / SEGS) * curve.total) / PANEL;
    const f = ph - Math.floor(ph), d = Math.min(f, 1 - f);
    const k = 1 - 0.13 * Math.exp(-((d / 0.06) ** 2)) + 0.035 * Math.sin(Math.PI * f);
    for (let j = 0; j <= RAD; j++) {
      const n = i * (RAD + 1) + j;
      pos.setXYZ(n, c.x + (pos.getX(n) - c.x) * k, c.y + (pos.getY(n) - c.y) * k, c.z + (pos.getZ(n) - c.z) * k);
      uv.setXY(n, uv.getX(n) * curve.total / PANEL, uv.getY(n));
    }
  }
  arch.computeVertexNormals();
  // inner LED strip that carries the state colour
  const led = new THREE.TubeGeometry(new ArchCurve(INNER + 0.14, LEG, 0), 120, 0.06, 6, false);
  // rotomoulded float collars + webbing straps on both legs
  const prof = [[0.5, -0.5], [0.84, -0.5], [1.0, -0.36], [1.02, 0.3], [0.88, 0.46], [0.5, 0.46]];
  const parts = [];
  for (const sx of [-1, 1]) {
    const cg = lathe(prof, 22);
    lathePaint(cg, () => {});
    const col = new Float32Array(cg.attributes.position.count * 3);
    const o = new THREE.Color('#ff6a14'), w = new THREE.Color('#f4f1ea');
    const n = prof.length;
    for (let i = 0; i <= 22; i++) for (let j = 0; j < n; j++) { const cc = Math.floor(i / 2) % 2 ? w : o; const kk = (i * n + j) * 3; col[kk] = cc.r; col[kk + 1] = cc.g; col[kk + 2] = cc.b; }
    cg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    cg.translate(sx * (INNER / 2 + TUBE), 0.05, 0);
    parts.push(cg);
    for (const y of [0.9, 1.5]) {
      const strap = new THREE.TorusGeometry(TUBE * 1.03, 0.045, 6, 18);
      strap.rotateX(Math.PI / 2); strap.scale(1, 1, 1); strap.translate(sx * (INNER / 2 + TUBE), y, 0);
      parts.push(paint(strap, '#17181a'));
    }
  }
  const floats = merge(parts);
  // anchor / mooring lines: from each collar out along the track and down
  const lines = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x0 = sx * (INNER / 2 + TUBE), x1 = sx * (INNER / 2 + TUBE + 1.4);
    lines.push(rope([[x0, 0.3, sz * 0.9], [x1, 0.25, sz * 3.0], [x1 + sx * 0.6, -0.8, sz * 6.5], [x1 + sx * 1.2, -3.2, sz * 10.5]], 0.045, 0.13, 5, 18));
  }
  shared = { arch, led, floats, ropes: merge(lines) };
  return shared;
}

let sharedMats = null;
function sharedMaterials() {
  if (sharedMats) return sharedMats;
  const bump = pvcBumpTexture({ seamsU: [0], seamsV: [0], grain: 1 });
  const floatMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.5 });
  sharedMats = { bump, floatMat, rope: ropeMaterial('#fff0d0') };
  return sharedMats;
}

const COL = {
  idle: new THREE.Color('#f4f1ea'),
  next: new THREE.Color('#5ff2ff'),
  soon: new THREE.Color('#bff8ff'),
  pass: new THREE.Color('#62ff8a'),
  miss: new THREE.Color('#ff4a3a'),
};

export function createGates(world) {
  const tr = world.track;
  const hw = world.map.track.halfWidth;
  const geo = sharedGeo();
  const sm = sharedMaterials();
  const group = new THREE.Group();
  group.name = 'gates';
  group.visible = false;

  // spacing: ~70 m, so a lap has a couple of dozen gates
  const N = Math.max(16, Math.min(36, Math.round(tr.length / 72)));
  const startS = 70, endS = tr.length - 45;
  const p = {};
  const gates = [];
  const sway = Math.max(0, hw - INNER / 2 - 3) * 0.75;
  for (let i = 0; i < N; i++) {
    const s = startS + ((endS - startS) * i) / (N - 1);
    let f = s / tr.length;
    tr.at(f, p);
    // keep clear of jump ramps: slide the gate past the landing
    for (const rp of world.ramps) {
      if (Math.hypot(rp.x - p.x, rp.z - p.z) < rp.length + 22) { f += (rp.length + 40) / tr.length; tr.at(f, p); }
    }
    const off = Math.sin(i * 1.9 + 0.6) * sway;
    const x = p.x + p.nx * off, z = p.z + p.nz * off;
    const lv = world.terrain.levelAt(x, z);
    const y = lv > -50 ? lv : 0;

    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f1ea, roughness: 0.5, metalness: 0, emissive: COL.idle.clone(), emissiveIntensity: 0.08,
      bumpMap: sm.bump, bumpScale: 1.6, sheen: 0.7, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffffff'),
    });
    const ledMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: COL.idle.clone(), emissiveIntensity: 0.4, roughness: 0.4 });
    const g = new THREE.Group();
    const arch = new THREE.Mesh(geo.arch, mat);
    arch.castShadow = true; arch.receiveShadow = true;
    const led = new THREE.Mesh(geo.led, ledMat);
    const fl = new THREE.Mesh(geo.floats, sm.floatMat);
    fl.castShadow = true; fl.receiveShadow = true;
    const rp = new THREE.Mesh(geo.ropes, sm.rope);
    g.add(arch, led, fl, rp);
    g.position.set(x, y, z);
    g.rotation.y = Math.atan2(-p.nz, p.nx); // local x along the track normal
    group.add(g);
    gates.push({ frac: f, x, z, nx: p.nx, nz: p.nz, tx: p.tx, tz: p.tz, half: INNER / 2, mesh: g, mat, ledMat, state: 'idle', flash: 0 });
  }
  gates.sort((a, b) => a.frac - b.frac);

  let next = 0;
  const api = {
    group,
    gates,
    get count() { return gates.length; },
    get next() { return next; },
    reset() {
      next = 0;
      for (const g of gates) { g.state = 'idle'; g.flash = 0; g.mesh.visible = true; }
    },
    // judge every gate the player has reached since last frame
    judge(frac, x, z, onResult) {
      while (next < gates.length && frac >= gates[next].frac && frac < gates[next].frac + 0.25) {
        const g = gates[next];
        const lat = (x - g.x) * g.nx + (z - g.z) * g.nz;
        const ok = Math.abs(lat) <= g.half - 0.4;
        g.state = ok ? 'pass' : 'miss';
        g.flash = 1;
        next++;
        onResult(ok, next, g);
      }
    },
    update(dt, t) {
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i];
        g.flash = Math.max(0, g.flash - dt * 1.2);
        let c = COL.idle, k = 0.08;
        if (g.state === 'pass') { c = COL.pass; k = 0.15 + g.flash * 2.5; }
        else if (g.state === 'miss') { c = COL.miss; k = 0.25 + g.flash * 2.5; }
        else if (i === next) { c = COL.next; k = 1.1 + Math.sin(t * 7) * 0.45; }
        else if (i === next + 1) { c = COL.soon; k = 0.35; }
        g.mat.emissive.copy(c);
        g.mat.emissiveIntensity = k;
        g.mat.color.copy(g.state === 'idle' ? COL.idle : c);
        g.ledMat.emissive.copy(c);
        g.ledMat.emissiveIntensity = 0.5 + k * 3;
      }
    },
  };
  return api;
}
