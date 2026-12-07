// Floating show jump ramp: painted plywood deck with rubber non-slip treads and
// hazard edge tape, galvanised steel frame, rotomoulded HDPE pontoons + barrel
// floats, mooring lines. Physics dimensions (r.length, r.width, h0, h1, x, z,
// rotation) are unchanged: the deck's top surface runs exactly from
// (-L/2, h0) to (L/2, h1) in the ramp's local frame (x along travel, z across).
import * as THREE from 'three';
import { merge, paint, boxUV, beam, cyl, lathe, rope, floatGeometry, phTexture, hazardTexture, ropeMaterial, grimeColors, plasticGrainTexture, canvasTexture, seededRng } from './propKit.js';

// Deck artwork: 2 x 1 sheets of marine ply (4.88 x 2.44 m tile), painted
// safety orange, waxed slick. Seams, screw heads, grit non-slip strips, worn
// paint, hull scuffs and water stains. Returns albedo + a grey "slickness" map
// used for both roughness and bump (seams and worn spots read rougher).
const TILE_U = 4.88, TILE_V = 2.44;
function deckTextures() {
  const W = 2048, H = 1024, ppm = W / TILE_U;
  const r = seededRng(404);
  const strips = [0.5, 2.94]; // grit non-slip strips (m along travel)
  const paintMap = canvasTexture(W, H, (g) => {
    g.fillStyle = '#f08a12'; g.fillRect(0, 0, W, H);
    // paint tone variation (rolled coats)
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(${r() < 0.5 ? '255,170,40' : '200,90,10'},${0.04 + r() * 0.07})`;
      g.fillRect(r() * W, r() * H, 80 + r() * 380, 20 + r() * 90);
    }
    // plywood grain showing faintly through the paint
    for (let i = 0; i < 700; i++) {
      g.strokeStyle = `rgba(120,50,0,${0.025 + r() * 0.05})`; g.lineWidth = 0.6 + r() * 1.2;
      const x = r() * W, y = r() * H; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y + (r() - 0.5) * 8, x + 120, y + (r() - 0.5) * 8, x + 150 + r() * 200, y + (r() - 0.5) * 12); g.stroke();
    }
    // non-slip grit strips
    for (const sx of strips) {
      g.fillStyle = '#2b2d30'; g.fillRect(sx * ppm, 0, 0.3 * ppm, H);
      for (let i = 0; i < 4200; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '90,92,96' : '10,10,12'},0.6)`; g.fillRect(sx * ppm + r() * 0.3 * ppm, r() * H, 1.5, 1.5); }
      g.fillStyle = 'rgba(245,245,245,0.9)';
      g.fillRect(sx * ppm - 3, 0, 3, H); g.fillRect((sx + 0.3) * ppm, 0, 3, H);
    }
    // sheet seam (ply joint) every 2.44 along the width, and 1.22 across: dirt in the groove
    for (const y of [0, H / 2]) { g.fillStyle = 'rgba(40,20,5,0.75)'; g.fillRect(0, y - 1.5, W, 3); g.fillStyle = 'rgba(255,200,120,0.25)'; g.fillRect(0, y + 1.5, W, 2); }
    for (const x of [0, W / 2]) { g.fillStyle = 'rgba(40,20,5,0.75)'; g.fillRect(x - 1.5, 0, 3, H); g.fillStyle = 'rgba(255,200,120,0.25)'; g.fillRect(x + 1.5, 0, 2, H); }
    // countersunk screws along the seams (silver heads, tiny rust bleed)
    for (const y of [0.06, H / 2 + 0.06 * H / 2]) for (let x = 14; x < W; x += 0.25 * ppm) {
      const yy = y < H / 2 ? 18 : H / 2 + 18;
      g.fillStyle = 'rgba(120,35,0,0.35)'; g.beginPath(); g.arc(x, yy + 2, 5.5, 0, 7); g.fill();
      g.fillStyle = '#9a9ea3'; g.beginPath(); g.arc(x, yy, 3.2, 0, 7); g.fill();
      g.fillStyle = '#34363a'; g.fillRect(x - 2, yy - 0.5, 4, 1);
    }
    // worn paint: where hulls land (pale ply / bare gelcoat), long hull scuffs
    for (let i = 0; i < 140; i++) {
      const x = r() * W, y = r() * H, len = 50 + r() * 320;
      g.strokeStyle = `rgba(${r() < 0.55 ? '255,214,150' : '35,28,22'},${0.10 + r() * 0.30})`;
      g.lineWidth = 1 + r() * 7; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (r() - 0.5) * 18); g.stroke();
    }
    for (let i = 0; i < 80; i++) { // chipped-paint specks to the wood
      g.fillStyle = `rgba(214,170,110,${0.35 + r() * 0.5})`;
      g.beginPath(); g.ellipse(r() * W, r() * H, 1 + r() * 4, 0.8 + r() * 2.4, r() * 3, 0, 7); g.fill();
    }
    // salty water stains / algae film in the low ends of the tile, soft blotches
    for (let i = 0; i < 26; i++) {
      const cx = r() * W, cy = r() * H, rad = 40 + r() * 160;
      const gg = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      gg.addColorStop(0, `rgba(${r() < 0.5 ? '255,255,255' : '60,50,20'},${0.06 + r() * 0.1})`); gg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gg; g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
  }, { srgb: true });
  paintMap.anisotropy = 16;
  const slick = canvasTexture(W, H, (g) => {
    g.fillStyle = '#585858'; g.fillRect(0, 0, W, H); // waxed paint = low roughness
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '140,140,140' : '30,30,30'},${0.18 + r() * 0.2})`; g.fillRect(r() * W, r() * H, 50 + r() * 300, 15 + r() * 70); }
    for (let i = 0; i < 240; i++) { g.strokeStyle = `rgba(190,190,190,${0.12 + r() * 0.3})`; g.lineWidth = 1 + r() * 5; g.lineCap = 'round'; const x = r() * W, y = r() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 40 + r() * 280, y + (r() - 0.5) * 16); g.stroke(); } // scuffs rough
    for (const sx of strips) { g.fillStyle = '#f2f2f2'; g.fillRect(sx * ppm, 0, 0.3 * ppm, H); }
    for (const y of [0, H / 2]) { g.fillStyle = '#e0e0e0'; g.fillRect(0, y - 2, W, 4); }
    for (const x of [0, W / 2]) { g.fillStyle = '#e0e0e0'; g.fillRect(x - 2, 0, 4, H); }
  }, { srgb: false });
  slick.anisotropy = 16;
  return { map: paintMap, slick };
}

// hot-dip galvanised steel: spangle crystals, rust bleeding from the bottom edge and streaking down
function galvTexture() {
  const r = seededRng(77);
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#b9bdc0'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) { // spangles
      g.fillStyle = `rgba(${r() < 0.5 ? '235,238,240' : '120,126,130'},${0.07 + r() * 0.12})`;
      const x = r() * w, y = r() * h, s = 4 + r() * 18;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + s, y + (r() - 0.3) * s); g.lineTo(x + (r() - 0.3) * s, y + s); g.closePath(); g.fill();
    }
    for (let i = 0; i < 26; i++) { // rust streaks running down (v = y on the vertical faces)
      const x = r() * w, y0 = r() * h * 0.5, len = 60 + r() * 380;
      const gg = g.createLinearGradient(0, y0, 0, y0 + len);
      gg.addColorStop(0, 'rgba(120,58,22,0.0)'); gg.addColorStop(0.15, `rgba(120,58,22,${0.18 + r() * 0.25})`); gg.addColorStop(1, 'rgba(95,45,18,0)');
      g.fillStyle = gg; g.fillRect(x, y0, 2 + r() * 7, len);
    }
    for (let i = 0; i < 40; i++) { // pitting + bolt rust halos
      const x = r() * w, y = r() * h, rad = 2 + r() * 7;
      const gg = g.createRadialGradient(x, y, 0, x, y, rad);
      gg.addColorStop(0, 'rgba(110,50,18,0.5)'); gg.addColorStop(1, 'rgba(110,50,18,0)');
      g.fillStyle = gg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    g.fillStyle = 'rgba(70,40,20,0.3)'; for (let i = 0; i < 6; i++) g.fillRect(0, h - 4 - i * 3 - r() * 4, w, 1.5); // edge corrosion
  });
}

let mats = null;
function materials() {
  if (mats) return mats;
  const hdpe = () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4, bumpMap: plasticGrainTexture(5, 9, 1), bumpScale: 1.4, vertexColors: true });
  const dk = deckTextures();
  const gt = galvTexture();
  mats = {
    // wet, waxed paint: smooth glossy coat over micro-ply, clearcoat acts as the water film
    deck: new THREE.MeshPhysicalMaterial({ map: dk.map, roughnessMap: dk.slick, bumpMap: dk.slick, bumpScale: 1.2, roughness: 1, metalness: 0, clearcoat: 1.0, clearcoatRoughness: 0.06, vertexColors: true }),
    hazard: new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.5 }),
    steel: new THREE.MeshStandardMaterial({ map: gt, bumpMap: gt, bumpScale: 1.0, normalMap: phTexture('metal_plate', 'nor'), normalScale: new THREE.Vector2(0.35, 0.35), metalness: 0.78, roughness: 0.52, vertexColors: true }),
    float: hdpe(),
    drum: hdpe(),
    rope: ropeMaterial('#ffd7a0'),
  };
  return mats;
}

// deck UVs: top face tiles the 4.88 x 2.44 ply artwork in metres; sides get a thin edge strip
function deckUV(geo) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (Math.abs(nor.getY(i)) > 0.5) { uv[i * 2] = x / TILE_U; uv[i * 2 + 1] = z / TILE_V; }
    else if (Math.abs(nor.getX(i)) > 0.5) { uv[i * 2] = z / TILE_U; uv[i * 2 + 1] = y / TILE_V; }
    else { uv[i * 2] = x / TILE_U; uv[i * 2 + 1] = y / TILE_V; }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

let drumGeo = null;
function barrel() {
  if (drumGeo) return drumGeo;
  // 200 L drum with rolling hoops, axis along z
  const R = 0.29, Hh = 0.43;
  const P = [[0.001, -Hh], [R * 0.9, -Hh], [R, -Hh + 0.025], [R, -0.30], [R * 1.03, -0.27], [R, -0.24], [R, -0.04], [R * 1.03, 0], [R, 0.04], [R, 0.24], [R * 1.03, 0.27], [R, 0.30], [R, Hh - 0.025], [R * 0.9, Hh], [0.001, Hh]];
  const g = lathe(P, 14);
  g.rotateX(Math.PI / 2);
  drumGeo = g;
  return g;
}

export function createRamp(r) {
  const M = materials();
  const L = r.length, W = r.width, h0 = r.h0, h1 = r.h1;
  const slope = (h1 - h0) / L, th = Math.atan(slope), Ls = L / Math.cos(th);
  const sy = (x) => h0 + (x + L / 2) * slope; // top surface height at local x
  const group = new THREE.Group();
  group.position.set(r.x, 0, r.z);
  group.rotation.y = -Math.atan2(r.dz, r.dx);

  // ---- deck frame: x along the slope, y = surface normal, top at y = 0
  const DT = 0.14;
  const frame = new THREE.Group();
  frame.position.set(0, (h0 + h1) / 2, 0);
  frame.rotation.z = th;
  group.add(frame);

  const deckG = deckUV(new THREE.BoxGeometry(Ls, DT, W, 32, 1, 1).translate(0, -DT / 2, 0));
  {
    // wet darkening: deck surface is soaked where waves wash it, dry and sun-bleached higher up
    const dp = deckG.attributes.position, dc = new Float32Array(dp.count * 3);
    for (let i = 0; i < dp.count; i++) {
      const hgt = sy(dp.getX(i) * Math.cos(th)); // approx height above water
      const wet = 1 - THREE.MathUtils.smoothstep(hgt, 0.2, 2.0);
      const k = 1 - 0.42 * wet + 0.05 * THREE.MathUtils.smoothstep(hgt, 1.5, 3.2);
      dc[i * 3] = k; dc[i * 3 + 1] = k * (1 - 0.02 * wet); dc[i * 3 + 2] = k * (1 + 0.08 * wet);
    }
    deckG.setAttribute('color', new THREE.BufferAttribute(dc, 3));
  }
  const deck = new THREE.Mesh(deckG, M.deck);
  deck.castShadow = deck.receiveShadow = true;
  frame.add(deck);

  // hazard tape along both edges + a low kerb
  const edge = [], kerb = [];
  for (const s of [-1, 1]) {
    edge.push(boxUV(new THREE.BoxGeometry(Ls - 0.1, 0.012, 0.36).translate(0, 0.006, s * (W / 2 - 0.3)), 0.7));
    kerb.push(paint(new THREE.BoxGeometry(Ls, 0.13, 0.07).translate(0, 0.065, s * (W / 2 - 0.035)), '#e2e5e8'));
  }
  const edgeMesh = new THREE.Mesh(merge(edge), M.hazard);
  edgeMesh.receiveShadow = true;
  frame.add(edgeMesh);

  // ---- steel: edge girders (C-channels), cross members, bracing
  const gl = [], steelP = [];
  const gz = W / 2 - 0.3;
  for (const s of [-1, 1]) {
    gl.push(new THREE.BoxGeometry(Ls, 0.34, 0.1).translate(0, -DT - 0.17, s * gz));
    gl.push(new THREE.BoxGeometry(Ls, 0.05, 0.22).translate(0, -DT - 0.34, s * gz));
  }
  const nC = Math.max(4, Math.round(Ls / 1.6));
  for (let i = 0; i <= nC; i++) {
    const x = -Ls / 2 + 0.2 + (i / nC) * (Ls - 0.4);
    gl.push(new THREE.BoxGeometry(0.1, 0.22, W - 0.4).translate(x, -DT - 0.11, 0));
    if (i < nC) {
      const x2 = -Ls / 2 + 0.2 + ((i + 1) / nC) * (Ls - 0.4);
      for (const s of [-1, 1]) gl.push(cyl([x, -DT - 0.05, s * gz], [x2, -DT - 0.3, s * gz], 0.03, 5));
    }
  }
  const frameSteel = merge(gl.concat(kerb).map((g) => (g.attributes.color ? g : paint(g, '#dcdfe2'))).map((g) => boxUV(g, 1.2)));
  const fs = new THREE.Mesh(frameSteel, M.steel);
  fs.castShadow = fs.receiveShadow = true;
  frame.add(fs);

  // ---- world-frame under-structure: pontoons, posts, barrels
  const under = [], pont = [], drums = [], cleats = [];
  const PZ = W / 2 + 0.5, PR = 0.6, PL = L + 2;
  for (const s of [-1, 1]) {
    const f = floatGeometry(PR, PL, 4);
    f.translate(0, -0.1, s * PZ);
    pont.push(grimeColors(f, '#2268c4', 0, 3 + s));
    // bumper strake on the pontoon flank
    under.push(paint(new THREE.BoxGeometry(PL - 1, 0.06, 0.05).translate(0, 0.1, s * (PZ + PR - 0.02)), '#15161a'));
    for (const e of [-1, 1]) cleats.push(paint(new THREE.BoxGeometry(0.28, 0.1, 0.12).translate(e * (PL / 2 - 0.35), PR - 0.14, s * PZ), '#25272b'));
  }
  const nP = Math.max(3, Math.round(L / 3));
  for (let i = 0; i <= nP; i++) {
    const x = -L / 2 + 0.5 + (i / nP) * (L - 1);
    const top = sy(x) - DT - 0.36; // girder underside
    for (const s of [-1, 1]) {
      if (top > 0.45) {
        under.push(paint(new THREE.BoxGeometry(0.1, top - 0.2, 0.1).translate(x, (top + 0.2) / 2, s * PZ), '#dcdfe2'));
        under.push(paint(cyl([x, top - 0.06, s * gz], [x, 0.25, s * PZ], 0.035, 5), '#dcdfe2'));
      } else if (top > -0.2) {
        under.push(paint(cyl([x, top, s * gz], [x, 0.0, s * PZ], 0.04, 5), '#dcdfe2'));
      }
    }
    // barrel floats under the high end of the deck
    if (top > 0.85 && i % 2 === 0) {
      const d = barrel().clone();
      d.scale(1, 1, (W - 0.6) / 0.86);
      d.translate(x, 0.0, 0);
      drums.push(grimeColors(d, '#2d78d0', 0, 9 + i));
      for (const dz of [-1, 1]) under.push(paint(new THREE.BoxGeometry(0.08, 0.03, 0.04).translate(x, 0.0, dz * 0.3), '#222'));
    }
  }
  // diagonal sway braces from deck to pontoon ends
  for (const s of [-1, 1]) {
    under.push(paint(cyl([-L / 2 + 0.4, 0.2, s * PZ], [L / 2 - 0.4, sy(L / 2 - 0.4) - DT - 0.4, s * gz], 0.03, 5), '#dcdfe2'));
  }
  const pontMesh = new THREE.Mesh(merge(pont), M.float);
  pontMesh.castShadow = pontMesh.receiveShadow = true;
  group.add(pontMesh);
  if (drums.length) {
    const dm = new THREE.Mesh(merge(drums), M.drum);
    dm.castShadow = true;
    group.add(dm);
  }
  const underGeo = merge(under.concat(cleats).map((g) => (g.attributes.color ? g : paint(g, '#dcdfe2'))).map((g) => boxUV(g, 1.2)));
  {
    // splash zone: rust + green scum climbing the posts from the waterline
    const up = underGeo.attributes.position, uc = underGeo.attributes.color, c = new THREE.Color();
    const rust = new THREE.Color('#7a4a2a'), slime = new THREE.Color('#4c5a32');
    for (let i = 0; i < up.count; i++) {
      const y = up.getY(i);
      c.setRGB(uc.getX(i), uc.getY(i), uc.getZ(i));
      const w = 1 - THREE.MathUtils.smoothstep(y, -0.1, 0.55);
      c.lerp(rust, Math.min(0.75, w * 0.8 * (0.7 + 0.3 * Math.sin(up.getX(i) * 5.3 + up.getZ(i) * 3.1))));
      c.lerp(slime, (1 - THREE.MathUtils.smoothstep(y, -0.25, 0.1)) * 0.5);
      uc.setXYZ(i, c.r, c.g, c.b);
    }
  }
  const underMesh = new THREE.Mesh(underGeo, M.steel);
  underMesh.castShadow = true;
  group.add(underMesh);

  // ---- mooring lines from the pontoon cleats out and down into the water
  const lines = [];
  for (const sx of [-1, 1]) for (const s of [-1, 1]) {
    const cx = sx * (PL / 2 - 0.35), cz = s * PZ;
    const ox = sx * 0.75, oz = s * 0.66;
    lines.push(rope([[cx, PR - 0.08, cz], [cx + ox * 2, 0.15, cz + oz * 2], [cx + ox * 7, -0.9, cz + oz * 7], [cx + ox * 14, -3.6, cz + oz * 14]], 0.05, 0.14, 5, 20));
  }
  const ropeMesh = new THREE.Mesh(merge(lines), M.rope);
  ropeMesh.castShadow = false;
  group.add(ropeMesh);

  return group;
}
