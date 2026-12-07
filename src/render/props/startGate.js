// Start / finish structure: two floating pontoon platforms carrying aluminium
// box-truss towers, a truss gantry spanning the course, a printed chequered
// fabric banner hung from it, guy wires, and anchor lines into the water.
// Local frame: x along the track, z across, y up (0 = water level).
import * as THREE from 'three';
import { merge, paint, boxUV, cyl, rope, floatGeometry, steel, ropeMaterial, phTexture, brushedAluminium, grimeColors, plasticGrainTexture, canvasTexture, seededRng } from './propKit.js';

const ALU = '#f1f3f5';
const COUPLER = '#b9bec3';

function truss(parts, a, b, s, bays, u, v, chordR = 0.055, thin = 0.028) {
  const P = (i) => [a[0] + ((b[0] - a[0]) * i) / bays, a[1] + ((b[1] - a[1]) * i) / bays, a[2] + ((b[2] - a[2]) * i) / bays];
  const sg = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const off = (p, k) => [
    p[0] + (u[0] * sg[k][0] + v[0] * sg[k][1]) * s / 2,
    p[1] + (u[1] * sg[k][0] + v[1] * sg[k][1]) * s / 2,
    p[2] + (u[2] * sg[k][0] + v[2] * sg[k][1]) * s / 2,
  ];
  for (let k = 0; k < 4; k++) parts.push(paint(cyl(off(a, k), off(b, k), chordR, 8), ALU));
  // bolted spigot couplers: short collar + bolt heads at the joint of every module (3 bays) and the ends
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
  for (let i = 0; i <= bays; i += 3) {
    const p = P(i);
    for (let k = 0; k < 4; k++) {
      const q = off(p, k);
      parts.push(paint(cyl([q[0] - dir[0] * 0.055, q[1] - dir[1] * 0.055, q[2] - dir[2] * 0.055], [q[0] + dir[0] * 0.055, q[1] + dir[1] * 0.055, q[2] + dir[2] * 0.055], chordR * 1.28, 8), COUPLER));
      const o = [(u[0] * sg[k][0] + v[0] * sg[k][1]), (u[1] * sg[k][0] + v[1] * sg[k][1]), (u[2] * sg[k][0] + v[2] * sg[k][1])];
      const ol = Math.hypot(...o) || 1;
      parts.push(paint(cyl(q, [q[0] + o[0] / ol * (chordR * 1.28 + 0.012), q[1] + o[1] / ol * (chordR * 1.28 + 0.012), q[2] + o[2] / ol * (chordR * 1.28 + 0.012)], 0.016, 6), '#6f7479'));
    }
  }
  for (let i = 0; i <= bays; i++) {
    const p = P(i);
    for (let k = 0; k < 4; k++) parts.push(paint(cyl(off(p, k), off(p, (k + 1) % 4), thin, 4), ALU));
    if (i < bays) {
      const q = P(i + 1);
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4;
        if ((i + k) % 2 === 0) parts.push(paint(cyl(off(p, k), off(q, k2), thin, 4), ALU));
        else parts.push(paint(cyl(off(p, k2), off(q, k), thin, 4), ALU));
      }
    }
  }
}

// Printed polyester banner artwork: red sponsor-print strips top and bottom
// (blank apart from the repeated event name), chequers between, stitched hems,
// sun-faded patches, grime on the lower hem and storage creases.
function bannerArtwork(cols, rows, bw, bh) {
  const px = Math.min(48, Math.floor(8192 / cols));
  const stripH = 0.46;                                   // metres, sponsor strip
  const sq = (bh - 2 * stripH) / rows;                   // chequer square size (m)
  const ppm = px / sq;                                   // pixels per metre
  const W = Math.round(bw * ppm), H = Math.round(bh * ppm);
  const r = seededRng(21);
  const t = canvasTexture(W, H, (g) => {
    g.fillStyle = '#ecebe4'; g.fillRect(0, 0, W, H);
    const sH = stripH * ppm;
    // chequers (slight ink spread via blur)
    g.filter = 'blur(0.7px)';
    for (let y = 0; y < rows; y++) for (let x = 0; x < Math.ceil(bw / sq); x++) {
      g.fillStyle = (x + y) % 2 ? '#15161a' : '#efeee8';
      g.fillRect(x * sq * ppm, sH + y * sq * ppm, sq * ppm + 0.5, sq * ppm + 0.5);
    }
    // sponsor strips
    for (const y0 of [0, H - sH]) {
      g.fillStyle = '#b7211c'; g.fillRect(0, y0, W, sH);
      g.fillStyle = 'rgba(255,255,255,0.92)';
      g.font = `bold ${Math.round(sH * 0.46)}px Arial, Helvetica, sans-serif`;
      g.textBaseline = 'middle';
      const label = 'TIDEBREAKER   \u25C6   OFFSHORE SPEEDBOAT SERIES   \u25C6   ';
      const lw = g.measureText(label).width || 1;
      for (let x = 20; x < W; x += lw) g.fillText(label, x, y0 + sH * 0.52);
    }
    g.filter = 'none';
    // sun-faded patches and ink wear on the printed areas
    for (let i = 0; i < 60; i++) {
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      const cx = r() * W, cy = r() * H, rad = (0.6 + r() * 2.4) * ppm;
      const gg = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      gg.addColorStop(0, `rgba(235,232,222,${0.10 + r() * 0.14})`); gg.addColorStop(1, 'rgba(235,232,222,0)');
      g.fillStyle = gg; g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    // vertical storage creases (light/dark pair)
    for (let x = 0; x < W; x += (1.15 + r() * 0.5) * ppm) {
      g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(x, 0, 1.4, H);
      g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(x + 1.4, 0, 1.2, H);
    }
    // lower hem dirt gradient + road/water grime, and darker edge wear
    const dg = g.createLinearGradient(0, H - 0.9 * ppm, 0, H);
    dg.addColorStop(0, 'rgba(70,58,40,0)'); dg.addColorStop(1, 'rgba(70,58,40,0.34)');
    g.fillStyle = dg; g.fillRect(0, H - 0.9 * ppm, W, 0.9 * ppm);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = `rgba(${r() < 0.7 ? '40,34,24' : '255,255,255'},${0.03 + r() * 0.07})`;
      g.fillRect(r() * W, H - r() * r() * 1.1 * ppm, 1 + r() * 14, 0.8 + r() * 1.6);
    }
    const eg = g.createLinearGradient(0, 0, 40, 0);
    eg.addColorStop(0, 'rgba(60,50,35,0.35)'); eg.addColorStop(1, 'rgba(60,50,35,0)');
    g.fillStyle = eg; g.fillRect(0, 0, 40, H);
    g.save(); g.translate(W, 0); g.scale(-1, 1); g.fillRect(0, 0, 40, H); g.restore();
    // hems: folded edge band with double stitch lines
    const hem = 0.07 * ppm;
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.fillRect(0, 0, W, hem); g.fillRect(0, H - hem, W, hem); g.fillRect(0, 0, hem, H); g.fillRect(W - hem, 0, hem, H);
    g.strokeStyle = 'rgba(235,235,225,0.75)'; g.lineWidth = Math.max(1, ppm * 0.012); g.setLineDash([ppm * 0.03, ppm * 0.015]);
    for (const o of [hem * 0.35, hem * 0.8]) {
      g.strokeRect(o, o, W - 2 * o, H - 2 * o);
    }
    g.setLineDash([]);
    // reinforcement tape along the top (where it is tied)
    g.fillStyle = 'rgba(30,30,32,0.55)'; g.fillRect(0, hem, W, 0.1 * ppm);
  }, { srgb: true });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 16;
  return { map: t, sq };
}

export function createStartFinish(hw) {
  const group = new THREE.Group();
  const alu = [], decks = [], floats = [], ropes = [], misc = [];
  const TH = 13.2, GH = 13.4;

  for (const side of [-1, 1]) {
    const z0 = side * hw;
    // --- pontoon platform
    for (const dz of [-1.7, 1.7]) {
      const f = floatGeometry(0.82, 8.2, 3);
      f.translate(0, -0.05, z0 + dz);
      floats.push(grimeColors(f, '#f2f3ef', 0, side + dz));
      for (const e of [-1, 1]) alu.push(paint(new THREE.BoxGeometry(0.35, 0.12, 0.3).translate(e * 3.7, 0.78, z0 + dz), '#222428'));
    }
    decks.push(paint(boxUV(new THREE.BoxGeometry(7.6, 0.16, 4.9).translate(0, 0.98, z0), 1.5), '#cfd3d6'));
    for (const x of [-2.6, 0, 2.6]) alu.push(paint(new THREE.BoxGeometry(0.2, 0.3, 4.9).translate(x, 0.8, z0), ALU)); // bearers
    // railings
    const RH = 1.05, rx = 3.7, rz = 2.4;
    const posts = [[-rx, -rz], [-rx, 0], [-rx, rz], [0, rz], [rx, rz], [rx, 0], [rx, -rz], [0, -rz]];
    for (const p of posts) alu.push(paint(cyl([p[0], 1.06, z0 + p[1]], [p[0], 1.06 + RH, z0 + p[1]], 0.035, 5), ALU));
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i], q = posts[(i + 1) % posts.length];
      if (Math.abs(p[1]) === 0 && Math.abs(q[1]) === 0) continue;
      for (const h of [0.55, RH]) alu.push(paint(cyl([p[0], 1.06 + h, z0 + p[1]], [q[0], 1.06 + h, z0 + q[1]], 0.026, 5), ALU));
    }
    // timing / generator box under a blue tarp + a lifebuoy
    const box = new THREE.BoxGeometry(1.3, 0.9, 1.1).translate(side * 0.0 - 2.2, 1.6, z0 + side * 1.3);
    misc.push(paint(box, '#1d4f9c'));
    const ring = new THREE.TorusGeometry(0.3, 0.09, 8, 16);
    ring.rotateY(Math.PI / 2); ring.translate(3.62, 1.9, z0 - side * 0.8);
    misc.push(paint(ring, '#ff5a1f'));

    // --- tower
    truss(alu, [0, 1.06, z0], [0, TH, z0], 1.3, 9, [1, 0, 0], [0, 0, 1]);
    alu.push(paint(new THREE.BoxGeometry(1.9, 0.14, 1.9).translate(0, 1.1, z0), ALU)); // base plate
    alu.push(paint(new THREE.BoxGeometry(1.6, 0.16, 1.6).translate(0, TH + 0.1, z0), ALU)); // cap
    // guy wires
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      alu.push(paint(cyl([sx * 0.55, 10.6, z0 + sz * 0.55], [sx * 3.5, 1.15, z0 + sz * 2.3], 0.012, 4), '#8d9399'));
    }
    // anchor lines from the platform corners out into the water
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const cx = sx * 3.7, cz = z0 + sz * 2.4;
      ropes.push(rope([[cx, 0.95, cz], [cx + sx * 2.5, 0.5, cz + sz * 1.6 + side * 1.0], [cx + sx * 7, -0.8, cz + sz * 4 + side * 3.5], [cx + sx * 13, -3.8, cz + sz * 7 + side * 7]], 0.06, 0.16, 5, 20));
    }
    // flag pole + pennant
    alu.push(paint(cyl([0, TH + 0.15, z0], [0, TH + 3.2, z0], 0.03, 5), '#d8dade'));
    const flag = new THREE.PlaneGeometry(1.5, 0.9, 6, 2);
    const fp = flag.attributes.position;
    for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(x * 3.4) * 0.12 * (x + 0.75)); }
    // swing the pennant about its own pole, then move it up to the tower top
    flag.translate(0.75, 0, 0);
    flag.rotateY(side * 0.5);
    flag.translate(0, TH + 2.6, z0);
    flag.computeVertexNormals();
    misc.push(paint(flag, side < 0 ? '#d81e1e' : '#1f6fd0'));
  }

  // --- gantry spanning the course
  truss(alu, [0, GH, -hw], [0, GH, hw], 1.2, Math.round((2 * hw) / 1.8), [1, 0, 0], [0, 1, 0]);
  // timing lights (red / green discs) and a camera bar
  const lampG = [[], []];
  for (let i = 0; i < 5; i++) {
    const z = (i - 2) * 3.2;
    for (let k = 0; k < 2; k++) for (const sx of [-1, 1]) {
      lampG[k].push(new THREE.CylinderGeometry(0.18, 0.18, 0.1, 10).rotateZ(Math.PI / 2).translate(sx * 0.66, GH - 0.15 + k * 0.4, z));
    }
    misc.push(paint(new THREE.BoxGeometry(1.35, 0.9, 0.4).translate(0, GH + 0.05, z), '#202226'));
  }
  const lamps = new THREE.Group();
  lamps.add(new THREE.Mesh(merge(lampG[0]), new THREE.MeshBasicMaterial({ color: '#ff2a1a' })));
  lamps.add(new THREE.Mesh(merge(lampG[1]), new THREE.MeshBasicMaterial({ color: '#34ff6a' })));

  // --- chequered banner: printed polyester, hung from the gantry, wind-animated
  const bw = 2 * hw - 3, bh = 3.4, top = GH - 0.62;
  const rows = 4, art0 = (bh - 0.92) / rows;
  const cols = Math.ceil(bw / art0);
  const { map: print } = bannerArtwork(cols, rows, bw, bh);
  const weave = (id, name) => { const t = phTexture(id, name, false).clone(); t.repeat.set(bw / 0.3, bh / 0.3); t.needsUpdate = true; return t; };
  const bannerMat = new THREE.MeshPhysicalMaterial({
    map: print, normalMap: weave('fabric_pattern_07', 'nor'), roughnessMap: weave('fabric_pattern_07', 'arm'),
    normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.9, metalness: 0,
    sheen: 0.7, sheenRoughness: 0.55, sheenColor: new THREE.Color('#ffffff'),
    emissive: new THREE.Color('#ffffff'), emissiveMap: print, emissiveIntensity: 0.13, // light bleeding through the thin cloth
    side: THREE.DoubleSide,
  });
  const uni = { uTime: { value: 0 }, uTopY: { value: top }, uH: { value: bh } };
  const waveGLSL = `
    float bwave(float h, float z, float t) {
      float gust = 0.75 + 0.25 * sin(t * 0.37 + z * 0.05);
      float w = sin(z * 0.45 - t * 1.25) * 0.15 + sin(z * 1.15 - t * 2.1 + h * 2.2) * 0.07 + sin(z * 3.1 - t * 3.6 - h * 3.0) * 0.022;
      return w * gust * h * (0.35 + 0.65 * h);
    }
    float bdwave(float h, float z, float t) {
      float gust = 0.75 + 0.25 * sin(t * 0.37 + z * 0.05);
      float d = cos(z * 0.45 - t * 1.25) * 0.45 * 0.15 + cos(z * 1.15 - t * 2.1 + h * 2.2) * 1.15 * 0.07 + cos(z * 3.1 - t * 3.6 - h * 3.0) * 3.1 * 0.022;
      return d * gust * h * (0.35 + 0.65 * h);
    }`;
  bannerMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uni.uTime; sh.uniforms.uTopY = uni.uTopY; sh.uniforms.uH = uni.uH;
    sh.vertexShader = 'uniform float uTime; uniform float uTopY; uniform float uH;\n' + waveGLSL + '\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float bh_ = clamp((uTopY - position.y) / uH, 0.0, 1.0);
        objectNormal.z -= bdwave(bh_, position.z, uTime) * abs(objectNormal.x);
        objectNormal = normalize(objectNormal);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.x += bwave(bh_, position.z, uTime);`);
  };
  const bg = new THREE.PlaneGeometry(bw, bh, Math.round(bw / 0.3), 14);
  const bp = bg.attributes.position;
  const tieSp = bw / 22;
  for (let i = 0; i < bp.count; i++) {
    const x = bp.getX(i), y = bp.getY(i);
    const hang = Math.pow((bh / 2 - y) / bh, 1.0); // 0 at the top edge, 1 at the hem
    // drape: broad swells + pleats gathered between the ties, more slack toward the hem
    const sw = 0.2 * Math.sin(x * 0.55 + 0.7) + 0.1 * Math.sin(x * 1.37 + 2.0) + 0.06 * Math.sin(x * 3.1 + 0.4);
    const pleat = Math.sin((x / tieSp) * Math.PI * 2) * 0.07 + Math.sin(x * 4.6 + y * 0.9) * 0.025;
    bp.setZ(i, hang * (sw + pleat * (0.4 + hang)));
    // scalloped sag between tie points, fabric shortens where it bunches
    const sag = 0.06 * Math.pow(Math.sin((x / tieSp) * Math.PI), 2) * (1 - 0.8 * hang);
    bp.setY(i, y - sag - hang * (0.03 * Math.sin(x * 1.3) + 0.05 * Math.abs(sw)));
  }
  bg.rotateY(Math.PI / 2); // plane normal along x, spans z
  bg.translate(0, top - bh / 2, 0);
  bg.computeVertexNormals();
  const banner = new THREE.Mesh(bg, bannerMat);
  banner.castShadow = true; banner.receiveShadow = true;
  banner.frustumCulled = false;
  banner.onBeforeRender = () => { uni.uTime.value = performance.now() / 1000; };
  group.add(banner);
  // brass grommets along the hem and black bungee/zip ties up to the truss
  const nT = 22, TOPY = top;
  const grom = [], ties = [];
  for (let i = 0; i <= nT * 3; i++) {
    const z = -bw / 2 + (i / (nT * 3)) * bw;
    const g = new THREE.TorusGeometry(0.024, 0.0075, 5, 9);
    g.rotateY(Math.PI / 2); g.translate(0.004, TOPY - 0.07, z);
    grom.push(paint(g, '#b8903a'));
  }
  for (let i = 0; i <= nT; i++) {
    const z = -bw / 2 + (i / nT) * bw;
    const loop = new THREE.TorusGeometry(0.07, 0.011, 5, 10);
    loop.translate(0, GH - 0.6, z); // wraps the truss bottom chord (axis along z)
    ties.push(paint(loop, '#0f1012'));
    ties.push(paint(cyl([0.006, GH - 0.6 - 0.07, z], [0.004, TOPY - 0.07 + 0.024, z], 0.0085, 4), '#0f1012'));
  }
  const gromMesh = new THREE.Mesh(merge(grom), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.9, roughness: 0.35 }));
  gromMesh.castShadow = false;
  const tieMesh = new THREE.Mesh(merge(ties), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }));
  group.add(gromMesh, tieMesh);
  group.add(lamps);

  const aluMesh = new THREE.Mesh(merge(alu), brushedAluminium());
  aluMesh.castShadow = true; aluMesh.receiveShadow = true;
  const deckMesh = new THREE.Mesh(merge(decks), steel());
  deckMesh.castShadow = deckMesh.receiveShadow = true;
  const fm = new THREE.MeshPhysicalMaterial({ roughness: 0.46, clearcoat: 0.35, clearcoatRoughness: 0.3, bumpMap: plasticGrainTexture(6, 10, 1), bumpScale: 1.2, vertexColors: true });
  const floatMesh = new THREE.Mesh(merge(floats), fm);
  floatMesh.castShadow = floatMesh.receiveShadow = true;
  const miscMesh = new THREE.Mesh(merge(misc), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }));
  miscMesh.castShadow = true;
  const ropeMesh = new THREE.Mesh(merge(ropes), ropeMaterial('#e8dcc0'));
  group.add(aluMesh, deckMesh, floatMesh, miscMesh, ropeMesh);
  return group;
}
