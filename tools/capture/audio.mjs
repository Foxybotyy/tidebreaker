// Tidebreaker offline sound-design renderer.
// Usage: node tools/capture/audio.mjs <telemetry.json> <out.wav>
// Pure Node, no dependencies. Deterministic (seeded PRNG).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SR = 48000;
const C = 343, TAU = Math.PI * 2, INV = 1 / SR;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const onePole = (fc) => 1 - Math.exp(-TAU * fc / SR);
const nrmLP = (fc) => 1 / (0.577 * Math.sqrt(Math.PI * Math.max(fc, 20) / SR)); // unit-RMS norm for LP'd white noise

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Chamberlin state-variable filter (fc capped for stability)
class SVF {
  constructor(fc = 1000, Q = 0.7) { this.l = 0; this.b = 0; this.h = 0; this.set(fc, Q); }
  set(fc, Q = 0.7) { fc = clamp(fc, 10, 6500); this.f = 2 * Math.sin(Math.PI * fc / SR); this.q = 1 / Q; }
  run(x) {
    this.l += this.f * this.b;
    this.h = x - this.l - this.q * this.b;
    this.b += this.f * this.h;
    return this.l;
  }
}

function panGains(p) { const a = (clamp(p, -1, 1) + 1) * Math.PI / 4; return [Math.cos(a), Math.sin(a)]; }

// ---------------------------------------------------------------- reverb / echo
const FREEVERB_COMB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const FREEVERB_AP = [556, 441, 341, 225];
class Reverb {
  constructor(room, damp, spread = 23) {
    const sc = SR / 44100;
    this.fb = room * 0.28 + 0.7; this.damp = damp;
    const mk = (extra) => FREEVERB_COMB.map((n) => ({ buf: new Float32Array(Math.round((n + extra) * sc)), i: 0, s: 0 }));
    const mka = (extra) => FREEVERB_AP.map((n) => ({ buf: new Float32Array(Math.round((n + extra) * sc)), i: 0 }));
    this.cL = mk(0); this.cR = mk(spread); this.aL = mka(0); this.aR = mka(spread);
  }
  proc(x, combs, aps) {
    let o = 0;
    for (let k = 0; k < combs.length; k++) {
      const c = combs[k]; const y = c.buf[c.i];
      c.s = y * (1 - this.damp) + c.s * this.damp;
      c.buf[c.i] = x + c.s * this.fb;
      if (++c.i >= c.buf.length) c.i = 0;
      o += y;
    }
    for (let k = 0; k < aps.length; k++) {
      const a = aps[k]; const bo = a.buf[a.i];
      const y = -o + bo; a.buf[a.i] = o + bo * 0.5;
      if (++a.i >= a.buf.length) a.i = 0;
      o = y;
    }
    return o;
  }
}

// ---------------------------------------------------------------- loudness (BS.1770 approx)
function biquad(x, b, a) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const kf = (x) => biquad(biquad(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]),
  [1, -2, 1], [1, -1.99004745483398, 0.99007225036621]);
export function lufs(L, R) {
  const zl = kf(L), zr = kf(R), n = L.length;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + zl[i] * zl[i] + zr[i] * zr[i];
  const blk = Math.round(0.4 * SR), step = Math.round(0.1 * SR);
  const pw = [];
  for (let s = 0; s + blk <= n; s += step) pw.push((cum[s + blk] - cum[s]) / blk);
  if (!pw.length) return -70;
  const toL = (p) => -0.691 + 10 * Math.log10(p);
  const g1 = pw.filter((p) => toL(p) > -70);
  if (!g1.length) return -70;
  const m1 = g1.reduce((a, b) => a + b, 0) / g1.length;
  const g2 = g1.filter((p) => toL(p) > toL(m1) - 10);
  if (!g2.length) return toL(m1);
  return toL(g2.reduce((a, b) => a + b, 0) / g2.length);
}

// ---------------------------------------------------------------- master chain
function master(inL, inR, xinL, xinR, gain, ceil = 0.79) {
  const n = inL.length;
  const L = new Float32Array(n), R = new Float32Array(n);
  const att = Math.exp(-1 / (0.02 * SR)), rel = Math.exp(-1 / (0.25 * SR));
  const thr = 0.09, expo = 1 / 2 - 1; // ratio 2, bed bus only (explosion bus bypasses it)
  let env = 0;
  const sc = (x) => { const a = Math.abs(x); return a < 0.7 ? x : Math.sign(x) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3)); };
  for (let i = 0; i < n; i++) {
    const l = inL[i] * gain, r = inR[i] * gain;
    const p = Math.max(Math.abs(l), Math.abs(r));
    env = p > env ? att * env + (1 - att) * p : rel * env + (1 - rel) * p;
    const g = env > thr ? Math.pow(env / thr, expo) : 1;
    L[i] = sc((l * g + xinL[i] * gain) * 1.35); R[i] = sc((r * g + xinR[i] * gain) * 1.35);
  }
  // lookahead brick-wall limiter: s[i] = mean(min(r[i..i+W-1]) over W) guarantees s[j] <= r[j]
  const W = 240;
  const req = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = Math.max(Math.abs(L[i]), Math.abs(R[i])); req[i] = p > ceil ? ceil / p : 1; }
  const m = new Float32Array(n);
  const dq = new Int32Array(n + 1); let qh = 0, qt = 0;
  for (let i = n - 1; i >= -W; i--) {
    if (i >= 0) { while (qt > qh && req[dq[qt - 1]] >= req[i]) qt--; dq[qt++] = i; }
    // window [i, i+W-1]
    const lo = Math.max(i, 0);
    while (qt > qh && dq[qh] > i + W - 1) qh++;
    if (i >= 0) m[i] = qt > qh ? req[dq[qh]] : 1;
    void lo;
  }
  let sum = 0, gmin = 1;
  const win = new Float32Array(W).fill(1); let wi = 0;
  sum = W;
  for (let i = 0; i < n; i++) {
    sum += m[i] - win[wi]; win[wi] = m[i]; if (++wi >= W) wi = 0;
    const s = sum / W;
    if (s < gmin) gmin = s; L[i] = clamp(L[i] * s, -ceil, ceil); R[i] = clamp(R[i] * s, -ceil, ceil);
  }
  master.lastMinGain = gmin;
  return [L, R];
}

// ---------------------------------------------------------------- WAV
export function writeWav(file, L, R, bits = 24) {
  const n = L.length, bps = bits / 8, dataLen = n * 2 * bps;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2 * bps, 28); buf.writeUInt16LE(2 * bps, 32); buf.writeUInt16LE(bits, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40);
  let o = 44;
  const mx = bits === 24 ? 8388607 : 32767;
  for (let i = 0; i < n; i++) {
    for (const ch of [L, R]) {
      const v = Math.round(clamp(ch[i], -1, 1) * mx);
      if (bits === 24) { buf.writeIntLE(v, o, 3); o += 3; } else { buf.writeInt16LE(v, o); o += 2; }
    }
  }
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, buf);
}

// ---------------------------------------------------------------- main renderer
export function renderAudio(tel, opts = {}) {
  const debug = !!opts.debug;
  const fps = tel.fps || 60;
  const frames = tel.frames && tel.frames.length ? tel.frames : [{ t: 0 }, { t: 1 / fps }];
  const nF = frames.length;
  const canyon = tel.map === 'canyon';
  const dur = nF / fps;
  const N = Math.max(1, Math.round(dur * SR));
  const g = (k, d) => Float64Array.from(frames, (f) => (typeof f[k] === 'number' && isFinite(f[k]) ? f[k] : d));
  const F = { spd: g('spd', 0), thr: g('thr', 0), boost: g('boost', 0), yaw: g('yaw', 0), air: g('air', 0), wet: g('wet', 1),
    camDist: g('camDist', 10), camRelV: g('camRelV', 0), pan: g('pan', 0), ts: g('ts', 1).map((v) => clamp(v, 0.1, 1)), cut: g('cut', 0) };
  const K = clamp(Math.max(0, ...frames.map((f) => (f.others ? f.others.length : 0))), 0, 8);
  const O = [];
  for (let k = 0; k < K; k++) {
    const o = { d: new Float64Array(nF), spd: new Float64Array(nF), pan: new Float64Array(nF), v: new Float64Array(nF), on: new Float64Array(nF) };
    let ld = 100, ls = 20, lp = 0, lv = 0;
    for (let i = 0; i < nF; i++) {
      const s = frames[i].others && frames[i].others[k];
      if (s) { ld = s.d ?? ld; ls = s.spd ?? ls; lp = s.pan ?? lp; lv = s.relV ?? lv; o.on[i] = 1; }
      o.d[i] = ld; o.spd[i] = ls; o.pan[i] = lp; o.v[i] = lv;
    }
    O.push(o);
  }
  const at = (arr, t) => { const fp = clamp(t * fps, 0, nF - 1); const k = Math.min(Math.floor(fp), nF - 2 < 0 ? 0 : nF - 2); if (nF > 1 && F.cut[k + 1] > 0.5 && fp < k + 1) return arr[k]; const a = nF > 1 ? fp - k : 0; return arr[k] + ((arr[Math.min(k + 1, nF - 1)] - arr[k]) * a); };

  const dryL = new Float32Array(N), dryR = new Float32Array(N), sndL = new Float32Array(N), sndR = new Float32Array(N);
  const mixIn = (buf, start, gl, gr, send) => {
    for (let i = 0; i < buf.length; i++) {
      const j = start + i; if (j < 0) continue; if (j >= N) break;
      const v = buf[i]; dryL[j] += v * gl; dryR[j] += v * gr; sndL[j] += v * gl * send; sndR[j] += v * gr * send;
    }
  };
  const distG = (d, e) => Math.pow(3 / Math.max(d, 3), e);

  // ---- continuous layers (control rate = 16 samples)
  const rn = mulberry32(12345);
  const BL = 16;
  let rpmS = 0.2, thrS = 0, boostS = 0, airS = 0, wetS = 1;
  let phA = 0, phB = 0, phW = 0, engLP = 0, flut = 0, rushNormL = 1, lastFi = -1, engLP2 = 0;
  const WA = [1, 0.75, 0.62, 0.5, 0.38, 0.3, 0.22, 0.17], WB = [0.8, 0.6, 0.4, 0.3];
  const raspSv = new SVF(3200, 1.6), gritSv = new SVF(1200, 1.2), roarSv = new SVF(1500, 0.7), rumSv = new SVF(120, 0.7);
  const rushL = new SVF(800, 0.7), rushR = new SVF(800, 0.7), hissLpL = { y: 0 }, hissLpR = { y: 0 };
  let w1L = 0, w2L = 0, w1R = 0, w2R = 0;
  const ambL = new SVF(400, 0.7), ambR = new SVF(400, 0.7), brzL = { y: 0 }, brzR = { y: 0 };
  const whis = new SVF(900, 6);
  const surfL = new SVF(700, 0.7), surfR = new SVF(700, 0.7);
  const oPh = new Float64Array(K), oLP = new Float64Array(K);
  const oOff = Array.from({ length: K }, (_, k) => 0.86 + 0.05 * ((k * 3) % 5) + 0.01 * k);
  const oF = new Float64Array(K), oG = new Float64Array(K), oA = new Float64Array(K), oPL = new Float64Array(K), oPR = new Float64Array(K);
  const kRpm = 1 - Math.exp(-BL / (0.1 * SR)), kThr = 1 - Math.exp(-BL / (0.15 * SR)), kAir = 1 - Math.exp(-BL / (0.12 * SR));
  const kBa = 1 - Math.exp(-BL / (0.04 * SR)), kBr = 1 - Math.exp(-BL / (0.4 * SR)), kWet = 1 - Math.exp(-BL / (0.2 * SR));
  const aFl = onePole(30);
  const dbg = { eng: 0, boost: 0, water: 0, wind: 0, oth: 0, amb: 0 };

  for (let b0 = 0; b0 < N; b0 += BL) {
    const t = b0 * INV;
    const spd = at(F.spd, t), thr = at(F.thr, t), bst = at(F.boost, t), yaw = at(F.yaw, t), air = at(F.air, t), wet = at(F.wet, t);
    const dist = at(F.camDist, t), rv = clamp(at(F.camRelV, t), -90, 90), pan = at(F.pan, t);
    const sn = clamp(spd / 50, 0, 1.1);
    const tsv = at(F.ts, t), pk = Math.pow(tsv, 0.6), dk = 0.3 + 0.7 * tsv;
    const closeK = clamp((14 - at(F.camDist, t)) / 10, 0, 1);
    const rpmT = clamp(0.2 + 0.45 * sn + 0.15 * thr + 0.12 * bst + 0.3 * air * thr, 0, 1.15);
    { const fi = Math.floor(t * fps); if (fi !== lastFi) { lastFi = fi; if (F.cut[Math.min(fi, nF - 1)] > 0.5) { rpmS = rpmT; thrS = thr; airS = air; wetS = wet; boostS = bst; } } }
    rpmS += (rpmT - rpmS) * kRpm; thrS += (thr - thrS) * kThr; airS += (air - airS) * kAir; wetS += (wet - wetS) * kWet;
    boostS += (bst - boostS) * (bst > boostS ? kBa : kBr);
    const dop = C / (C - rv);
    const f0 = (48 + 200 * rpmS) * dop * pk;
    const dg = distG(dist, 0.85), dgw = distG(dist, 0.6);
    const engGain = 0.62 * dg * (0.35 + 0.65 * thrS) * (0.65 + 0.35 * rpmS) * (1 + 1.1 * closeK);
    const engA = onePole(clamp(Math.min(3500 + 8000 * rpmS, 18000 / (1 + dist / 26)) * dk, 500, 15000));
    const drive = 1.7 + 1.2 * thrS + 1.3 * closeK;
    const [pgl, pgr] = panGains(pan);
    gritSv.set((500 + 2200 * rpmS) * pk, 1.2); raspSv.set((2600 + 1600 * rpmS) * pk, 1.6);
    const gritN = nrmLP(500 + 2200 * rpmS) * 0.8; const raspG = (0.1 + 0.2 * thrS) * (1 + 0.8 * closeK) * nrmLP(3000) * 0.35;
    // boost
    const bFc = 700 + 2600 * boostS;
    roarSv.set(bFc, 0.7); const roarN = nrmLP(bFc);
    const boostG = boostS * dg * 0.38;
    const rumG = boostS * dg * 0.4 * nrmLP(120) * 0.5;
    // water
    const rFc = (250 + 1900 * sn) * pk; rushL.set(rFc, 0.7); rushR.set(rFc, 0.7);
    const rushG = wetS * Math.pow(sn, 1.1) * (1 - 0.85 * airS) * dgw * 0.2 * nrmLP(rFc) * 0.6;
    const spray = clamp(Math.abs(yaw) * spd / 35, 0, 1);
    const hissG = (Math.pow(spray, 1.2) * 0.5 + 0.12 * sn) * wetS * (1 - airS) * dgw * 0.55;
    const hissA = onePole(3500);
    // wind
    const wFc = (350 + 1500 * sn) * pk, aw = onePole(wFc);
    const gust = 0.7 + 0.3 * Math.sin(TAU * t / 5.3) * Math.sin(TAU * t / 2.1 + 1);
    const windG = (0.04 + 0.6 * Math.pow(sn, 1.5)) * gust * 0.12 / (0.3 * Math.sqrt(aw));
    // ambience
    let ambG = 0, ambFc = 400, surfG = 0, surfG2 = 0;
    if (canyon) { ambFc = 300 + 250 * (0.5 + 0.5 * Math.sin(TAU * t / 7.3)); ambG = (0.5 + 0.5 * Math.sin(TAU * t / 11 + 2)) * 0.04 + 0.015; ambL.set(ambFc, 0.7); ambR.set(ambFc * 1.1, 0.7); whis.set(850 + 150 * Math.sin(TAU * t / 6), 6); }
    else {
      ambL.set(700, 0.7); ambR.set(700, 0.7); surfL.set(600 + 400 * Math.pow(0.5 + 0.5 * Math.sin(TAU * t / 9.3), 2), 0.7); surfR.set(600 + 400 * Math.pow(0.5 + 0.5 * Math.sin(TAU * t / 10.7 + 1.3), 2), 0.7);
      surfG = Math.pow(0.5 + 0.5 * Math.sin(TAU * t / 9.3), 2) * 0.07 + 0.012; surfG2 = Math.pow(0.5 + 0.5 * Math.sin(TAU * t / 10.7 + 1.3), 2) * 0.07 + 0.012;
      ambG = (0.5 + 0.5 * Math.sin(TAU * t / 13 + 1)) * 0.012 + 0.006;
    }
    const aBz = onePole(500);
    // others
    for (let k = 0; k < K; k++) {
      const o = O[k]; const d = at(o.d, t), os = at(o.spd, t), on = at(o.on, t), v = clamp(at(o.v, t), -90, 90);
      oF[k] = (42 + 185 * clamp(os / 55, 0, 1.05)) * oOff[k] * (C / (C - v)) * pk;
      oG[k] = on * 0.2 * Math.pow(8 / Math.max(d, 8), 0.95);
      oA[k] = onePole(clamp(9000 / (1 + d / 35), 500, 8000) * dk);
      const pp = panGains(at(o.pan, t)); oPL[k] = pp[0]; oPR[k] = pp[1];
    }
    const n = Math.min(BL, N - b0);
    for (let j = 0; j < n; j++) {
      const i = b0 + j;
      // --- hero engine
      phA += f0 * INV; phB += f0 * 1.0065 * INV; phW += f0 * 7.3 * INV; if (phA > 1e6) { phA -= 1e6; phB -= 1e6; phW -= 1e6; }
      const thA = TAU * phA, sA = Math.sin(thA), cA = Math.cos(thA);
      let sh = sA, ch = cA, hs = WA[0] * sh;
      for (let h = 1; h < 8; h++) { const ns = sh * cA + ch * sA; ch = ch * cA - sh * sA; sh = ns; hs += WA[h] * sh; }
      const thB = TAU * phB, sB = Math.sin(thB), cB = Math.cos(thB);
      let shb = sB, chb = cB, hb = WB[0] * shb;
      for (let h = 1; h < 4; h++) { const ns = shb * cB + chb * sB; chb = chb * cB - shb * sB; shb = ns; hb += WB[h] * shb; }
      gritSv.run(rn() * 2 - 1);
      const am = 0.5 + 0.5 * sA;
      const grit = gritSv.b * gritN * am * am;
      const burble = 1 + 0.15 * Math.sin(thA * 0.5);
      raspSv.run(rn() * 2 - 1);
      const am3 = am * am * am;
      let e = (0.3 * hs + 0.16 * hb) * burble + grit * 0.7 + raspSv.b * raspG * am3 + 0.22 * Math.sin(thA * 0.5) + (0.02 + 0.04 * rpmS) * Math.sin(TAU * phW);
      e = Math.tanh(e * drive + 0.35 * e * e * drive);
      engLP += engA * (e - engLP); engLP2 += engA * (engLP - engLP2);
      const eng = (engLP * 0.65 + engLP2 * 0.35) * engGain;
      // --- boost
      let bo = 0;
      if (boostS > 0.002) {
        const bn = rn() * 2 - 1;
        roarSv.run(bn); flut += aFl * ((rn() * 2 - 1) - flut);
        const flutter = clamp(0.8 + 14 * flut, 0.3, 1.4);
        rumSv.run(rn() * 2 - 1);
        bo = (roarSv.l * 0.9 + roarSv.b * 0.5) * roarN * boostG * flutter + rumSv.l * rumG * 3;
      }
      let hl = eng + bo, hr = eng + bo;
      // --- water (stereo, slightly weighted to hero pan)
      let wL = 0, wR = 0;
      const nl = rn() * 2 - 1, nr = rn() * 2 - 1;
      rushL.run(nl); rushR.run(nr);
      hissLpL.y += hissA * (nl - hissLpL.y); hissLpR.y += hissA * (nr - hissLpR.y);
      const hsL = (nl - hissLpL.y) * hissG, hsR = (nr - hissLpR.y) * hissG;
      wL = (rushL.b * 0.7 + rushL.l * 0.5) * rushG + hsL; wR = (rushR.b * 0.7 + rushR.l * 0.5) * rushG + hsR;
      // --- wind
      w1L += aw * ((rn() * 2 - 1) - w1L); w2L += aw * (w1L - w2L);
      w1R += aw * ((rn() * 2 - 1) - w1R); w2R += aw * (w1R - w2R);
      const wdL = w2L * windG, wdR = w2R * windG;
      // --- ambience
      let amL = 0, amR = 0;
      if (canyon) {
        ambL.run(rn() * 2 - 1); ambR.run(rn() * 2 - 1); whis.run(rn() * 2 - 1);
        const ws = whis.b * 0.006 * Math.max(0, gust - 0.6) * 4;
        amL = ambL.l * nrmLP(ambFc) * ambG + ws; amR = ambR.l * nrmLP(ambFc) * ambG - ws * 0.7;
      } else {
        surfL.run(rn() * 2 - 1); surfR.run(rn() * 2 - 1);
        ambL.run(rn() * 2 - 1); ambR.run(rn() * 2 - 1);
        brzL.y += aBz * ((rn() * 2 - 1) - brzL.y); brzR.y += aBz * ((rn() * 2 - 1) - brzR.y);
        amL = surfL.l * nrmLP(700) * surfG + brzL.y * ambG * 6; amR = surfR.l * nrmLP(700) * surfG2 + brzR.y * ambG * 6;
      }
      // --- other boats
      let oL = 0, oR = 0;
      if (K) {
        const gn = (rn() * 2 - 1) * 0.35;
        for (let k = 0; k < K; k++) {
          if (oG[k] < 1e-4) continue;
          oPh[k] += oF[k] * INV; const th = TAU * oPh[k], s = Math.sin(th), c = Math.cos(th);
          let s2 = 2 * s * c, c2 = 1 - 2 * s * s, s3 = s2 * c + c2 * s, s4 = 2 * s2 * c2;
          const x = Math.tanh((s + 0.7 * s2 + 0.5 * s3 + 0.35 * s4) * 0.55 + gn * (0.5 + 0.5 * s) * 0.8);
          oLP[k] += oA[k] * (x - oLP[k]);
          const v = oLP[k] * oG[k]; oL += v * oPL[k]; oR += v * oPR[k];
        }
      }
      const eL = hl * pgl, eR = hr * pgr;
      const wlr = 0.7, wrl = 0.3;
      const wtl = (wL * wlr + wR * wrl) * (0.6 + 0.8 * pgl), wtr = (wR * wlr + wL * wrl) * (0.6 + 0.8 * pgr);
      dryL[i] = eL + wtl + wdL + amL + oL; dryR[i] = eR + wtr + wdR + amR + oR;
      sndL[i] = eL * 0.22 + wtl * 0.25 + wdL * 0.15 + amL * 0.2 + oL * 0.5;
      sndR[i] = eR * 0.22 + wtr * 0.25 + wdR * 0.15 + amR * 0.2 + oR * 0.5;
      if (debug) { dbg.eng += eng * eng; dbg.boost += bo * bo; dbg.water += wL * wL; dbg.wind += wdL * wdL; dbg.oth += oL * oL; dbg.amb += amL * amL; }
    }
  }
  if (debug) { const o = {}; for (const k in dbg) o[k] = (10 * Math.log10(dbg[k] / N + 1e-12)).toFixed(1) + ' dB'; console.log('layer RMS (pre-master)', JSON.stringify(o)); }

  // ---- scheduled one-shots
  const rs = mulberry32(777);
  const events = (tel.events || []).filter((e) => typeof e.t === 'number').sort((a, b) => a.t - b.t);

  // hull slaps on chop
  {
    const dt = 1 / fps;
    for (let i = 0; i < nF; i++) {
      const sn = clamp(F.spd[i] / 50, 0, 1.1), wet = F.wet[i];
      const rate = wet * (1.5 + 16 * Math.pow(sn, 1.3)) * (1 - F.air[i]) * Math.pow(F.ts[i], 0.8);
      if (F.spd[i] < 2 || rs() > rate * dt) continue;
      const t = i * dt + rs() * dt, s = 0.25 + 0.75 * rs() * rs();
      const lvl = s * (0.35 + 0.65 * sn) * distG(F.camDist[i], 0.6) * 0.55;
      const len = Math.round(0.14 * SR), buf = new Float32Array(len);
      const sv = new SVF(250 + 1100 * s * rs() + 200, 0.8), nm = nrmLP(500);
      let ph = 0; const tau = 0.025 + 0.04 * rs();
      for (let q = 0; q < len; q++) {
        const tt = q * INV, ev = (1 - Math.exp(-tt / 0.001)) * Math.exp(-tt / tau);
        sv.run(rs() * 2 - 1); ph += (110 - 50 * Math.min(tt / 0.1, 1)) * INV;
        buf[q] = (sv.l * nm * 0.35 + Math.sin(TAU * ph) * 0.4) * ev;
      }
      const [gl, gr] = panGains(F.pan[i] * 0.8 + (rs() - 0.5) * 0.4);
      mixIn(buf, Math.round(t * SR), lvl * gl, lvl * gr, 0.3);
    }
  }
  // lagoon lapping
  if (!canyon) {
    for (let t = rs() * 0.4; t < dur; t += 0.25 + rs() * 0.6) {
      const len = Math.round((0.12 + rs() * 0.18) * SR), buf = new Float32Array(len);
      const sv = new SVF(500 + rs() * 900, 1.5), a = 0.03 + 0.05 * rs();
      for (let q = 0; q < len; q++) { const x = q / len; buf[q] = sv.run(rs() * 2 - 1) * 0 + sv.b * Math.sin(Math.PI * x) * Math.sin(Math.PI * x) * a * 3; }
      const [gl, gr] = panGains(rs() * 2 - 1);
      mixIn(buf, Math.round(t * SR), gl, gr, 0.3);
    }
  }

  // ---- fx bus (bypasses the bed compressor; scaled relative to bed level later) + sidechain duck list
  const fxdL = new Float32Array(N), fxdR = new Float32Array(N), fxsL = new Float32Array(N), fxsR = new Float32Array(N);
  const mixFx = (buf, start, gl, gr, send) => {
    for (let i = 0; i < buf.length; i++) {
      const j = start + i; if (j < 0) continue; if (j >= N) break;
      const v = buf[i]; fxdL[j] += v * gl; fxdR[j] += v * gr; fxsL[j] += v * gl * send; fxsR[j] += v * gr * send;
    }
  };
  const mixFxSt = (bl, br, start, send) => {
    for (let i = 0; i < bl.length; i++) {
      const j = start + i; if (j < 0) continue; if (j >= N) break;
      fxdL[j] += bl[i]; fxdR[j] += br[i]; fxsL[j] += bl[i] * send; fxsR[j] += br[i] * send;
    }
  };
  const duckList = [];
  const addDuck = (t, db, hold, rel) => duckList.push({ t, db, hold, rel });
  const psOf = (tt) => { const v = at(F.ts, tt); return v >= 0.98 ? 1 : clamp(Math.pow(v, 0.75), 0.22, 1); };
  const gdist = (d, e, lo, hi) => clamp(distG(d, e) * 1.25, lo, hi);

  // synthesised events from the telemetry: slow-mo entry / exit, hard-cut ticks
  {
    let inSlow = false, mn = 1, prev = 1;
    for (let i = 0; i < nF; i++) {
      const v = F.ts[i];
      if (!inSlow) { if (v < 0.9 && prev >= 0.9) { inSlow = true; mn = v; events.push({ type: 'slowIn', t: i / fps, ts: v }); } }
      else { mn = Math.min(mn, v); if (v > mn + 0.06 && v > prev) { inSlow = false; events.push({ type: 'slowOut', t: i / fps, mn }); } }
      prev = v;
      if (i > 0 && F.cut[i] > 0.5) events.push({ type: 'cutTick', t: i / fps });
    }
    events.sort((a, b) => a.t - b.t);
  }

  const pend = [];
  for (let ei = 0; ei < events.length; ei++) {
    const ev = events[ei], r = mulberry32(5000 + ei * 131), t0 = ev.t;
    const rnd = () => r() * 2 - 1;
    const PS = psOf(t0), IPS = 1 / PS;               // PS<1 in slow motion: source time runs slower -> deeper & longer
    const pf = Math.sqrt(PS);                         // gentler pitch factor for low-frequency content
    if (ev.type === 'explode') {
      const d = Math.max(ev.d ?? 100, 5), delay = d / C;
      const amp = 1, SC = clamp(ev.scale ?? 1, 0.5, 2.5), sq = Math.sqrt(SC);
      const far = clamp(d / 200, 0, 1), dist = clamp(1 - d / 180, 0, 1);
      const durS = (5.5 + d / 60) * sq, durE = Math.min(14, durS * IPS), n = Math.floor(durE * SR), buf = new Float32Array(n);
      const body = new SVF(2000, 0.7), body2 = new SVF(2000, 0.7), rum = new SVF(110 * pf, 0.8), splash = new SVF(1400 * pf, 1.0), slow = { y: 0 };
      const roar = new SVF(800, 0.9), aRo = onePole(14 * PS);
      const aSlow = onePole(5 * PS), crackLP = { y: 0 }, aCr = onePole(2500 * pf), debLP = { y: 0 }, aDeb = onePole(1800 * pf);
      const DR = new Float32Array(n);
      const nd = 150, dStart = 1.0 + 0.2 * r();
      for (let k = 0; k < nd; k++) {
        const td = (dStart + Math.pow(r(), 1.3) * 2.2) * IPS, a = (0.2 + 0.8 * r()) * (1 - (td / IPS - dStart) / 2.8), tau = (0.006 + 0.015 * r()) * SR * IPS, s0 = Math.floor(td * SR);
        for (let q = 0; q < tau * 5 && s0 + q < n; q++) DR[s0 + q] += a * Math.exp(-q / tau);
      }
      let subPh = 0, subPh2 = 0;
      const nBody = nrmLP(1500), nRum = nrmLP(110), nRoar = nrmLP(900);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS, w = rnd();
        const sf = Math.max((26 + 46 * Math.exp(-t / 0.15)) / Math.pow(SC, 0.3) * pf, 21);
        subPh += sf * INV; subPh2 += 31 * pf * INV;
        const sub = ((Math.sin(TAU * subPh) + 0.45 * Math.sin(TAU * subPh * 2) * Math.exp(-t / 0.3)) * Math.exp(-t / (0.9 * sq))
          + 0.5 * Math.sin(TAU * subPh2) * Math.exp(-t / (2.2 * sq))) * (1 - Math.exp(-t / 0.006)) * 1.5;
        if ((i & 31) === 0) { const fc = (180 + 3500 * Math.exp(-t / 0.3) * (1 - 0.6 * far)) * (0.4 + 0.6 * PS); body.set(fc, 0.7); body2.set(fc * 1.6, 0.7); roar.set((500 + 900 * Math.exp(-t / 0.8)) * (0.45 + 0.55 * PS), 0.9); }
        const bEnv = Math.exp(-t / (0.8 + 0.5 * far)) * (1 - Math.exp(-t / 0.008));
        const bd = (body.run(w) * 0.6 + body2.run(rnd()) * 0.4) * nBody * 0.55 * bEnv;
        crackLP.y += aCr * (w - crackLP.y);
        const crack = (w - crackLP.y) * Math.exp(-t / 0.02) * dist * 1.9 + w * Math.exp(-t / 0.004) * dist * 1.2;
        slow.y += aSlow * (rnd() - slow.y);
        const flut = clamp(0.8 + 5 * slow.y, 0.35, 1.4);
        const rm = rum.run(rnd()) * nRum * 0.6 * Math.exp(-t / ((2.0 + d / 90) * sq)) * clamp(0.75 + 6 * slow.y, 0.3, 1.3) * (1 - Math.exp(-t / 0.05));
        const mid = roar.run(rnd()) * nRoar * 0.5 * (1 - Math.exp(-t / 0.03)) * Math.exp(-t / (1.1 * sq)) * flut;
        debLP.y += aDeb * (rnd() - debLP.y);
        const deb = (rnd() - debLP.y) * DR[i] * 0.55;
        const sg = Math.exp(-(((t - 2.3) / 0.8) ** 2));
        const spl = splash.run(rnd()) * nrmLP(1400) * 0.4 * sg * (t > 1.0 ? 1 : t * t);
        buf[i] = (sub + bd + crack + rm + mid + deb + spl) * amp;
      }
      // distance air absorption: two cascaded one-poles
      const fcd = clamp(14000 / (1 + d / 12), 220, 9000) * (0.5 + 0.5 * PS), ad = onePole(fcd); let y1 = 0, y2 = 0;
      for (let i = 0; i < n; i++) { y1 += ad * (buf[i] - y1); y2 += ad * (y1 - y2); buf[i] = y2 * (1 + 0.35 * far); }
      const [gl, gr] = panGains(ev.pan ?? 0);
      const arr = t0 + delay;
      pend.push({ buf, start: Math.round(arr * SR), gl, gr, d, SC });
      addDuck(arr, d < 40 ? 8 : 8 - 5 * clamp((d - 40) / 160, 0, 1), 0.15 * IPS, 0.2 * IPS);
    } else if (ev.type === 'fire') {
      const d = ev.d ?? 10, g = gdist(d, 0.55, 0.3, 1.5), pn = ev.pan ?? 0;
      const mine = ev.kind === 'mine';
      const n = Math.floor((mine ? 1.6 : 1.3) * IPS * SR), buf = new Float32Array(n);
      const sv = new SVF(3000, 1.2), sv2 = new SVF(400, 0.7), clk = new SVF(2500, 0.9); let ph = 0;
      const nb = nrmLP(1500), nl = nrmLP(300), parts = [96, 151, 237, 358, 521, 883], pt = [0.38, 0.3, 0.22, 0.16, 0.11, 0.07], pph = new Float64Array(6);
      const lp = { y: 0 }, aL = onePole(4000 * pf);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS, w = rnd();
        if ((i & 15) === 0) { sv.set(mine ? 2400 * Math.exp(-t / 0.3) + 250 : 5200 * Math.exp(-t / 0.3) + 900, 1.2); }
        let o;
        if (!mine) {
          ph += (150 * Math.exp(-t / 0.05) + 42) * pf * INV;
          const thump = Math.sin(TAU * ph) * Math.exp(-t / 0.13) * (1 - Math.exp(-t / 0.002)) * 1.4;
          const click = clk.run(w) * nb * 1.4 * Math.exp(-t / 0.012);
          const trailEnv = (1 - Math.exp(-t / 0.02)) * Math.exp(-t / 0.3) * (t < 0.75 ? 1 : Math.max(0, 1 - (t - 0.75) / 0.25));
          const trail = (sv.run(rnd()) * 0.7 + sv.b * 0.5) * nb * 0.75 * trailEnv;
          lp.y += aL * (rnd() - lp.y);
          const hiss = (rnd() - lp.y) * 0.22 * trailEnv * Math.exp(-t / 0.35);
          sv2.set(300 * pf, 0.7);
          const rocket = sv2.run(rnd()) * nl * 0.5 * trailEnv;
          o = thump + click + trail + hiss + rocket;
        } else {
          ph += (95 * Math.exp(-t / 0.06) + 40) * pf * INV;
          const thump = Math.sin(TAU * ph) * Math.exp(-t / 0.16) * 1.3;
          let met = 0; for (let k = 0; k < 6; k++) { pph[k] += parts[k] * pf * INV * (1 + 0.04 * Math.exp(-t / 0.04)); met += Math.sin(TAU * pph[k]) * Math.exp(-t / (pt[k] * IPS ** 0.5)) * (0.9 - 0.1 * k); }
          const click = clk.run(w) * nb * 1.2 * Math.exp(-t / 0.008);
          const ts2 = t - 0.06;
          let spl = 0; if (ts2 > 0) { sv2.set((2600 * Math.exp(-ts2 / 0.25) + 300) * pf, 0.8); spl = sv2.run(rnd()) * nl * 4 * (1 - Math.exp(-ts2 / 0.01)) * Math.exp(-ts2 / 0.3); }
          o = thump + met * 0.55 + click + spl * 0.8;
        }
        buf[i] = o;
      }
      const [gl, gr] = panGains(pn);
      mixFx(buf, Math.round(t0 * SR), g * gl, g * gr, 0.3);
      addDuck(t0, mine ? 3.5 : 2.5, 0.08 * IPS, 0.2 * IPS);
    } else if (ev.type === 'launch') {
      const d = ev.d ?? 20, g = gdist(d, 0.55, 0.3, 1.6), pn = ev.pan ?? 0;
      const n = Math.floor(1.8 * IPS * SR), bl = new Float32Array(n), br = new Float32Array(n);
      const clk = new SVF(2500, 0.9), lo = new SVF(900, 0.8); let ph = 0; const nb = nrmLP(1500), nlo = nrmLP(900);
      const parts = [310, 527, 823, 1370, 2210, 3300].map((f) => f * (0.93 + 0.14 * r())), pph = new Float64Array(6);
      const [cl, cr] = panGains(pn);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS, w = rnd();
        ph += (130 * Math.exp(-t / 0.05) + 48) * pf * INV;
        const body = Math.sin(TAU * ph) * Math.exp(-t / 0.1) * 1.0;
        const click = clk.run(w) * nb * 1.6 * Math.exp(-t / 0.014);
        if ((i & 31) === 0) lo.set((1800 * Math.exp(-t / 0.15) + 250) * pf, 0.8);
        const crunch = lo.run(rnd()) * nlo * 1.0 * Math.exp(-t / 0.18) * (1 - Math.exp(-t / 0.002));
        let met = 0; for (let k = 0; k < 6; k++) { pph[k] += parts[k] * pf * INV * (1 - 0.05 * (1 - Math.exp(-t / 0.05))); met += Math.sin(TAU * pph[k]) * Math.exp(-t / (0.32 / (1 + 0.5 * k) * IPS ** 0.5)) * (0.8 - 0.1 * k); }
        const o = body + click + crunch + met * 0.5 * (1 - Math.exp(-t / 0.002));
        bl[i] = o * cl; br[i] = o * cr;
      }
      // debris rattle: resonant pings with random pan
      const ng = 70;
      for (let k = 0; k < ng; k++) {
        const tg = (0.07 + Math.pow(r(), 1.5) * 1.1) * IPS, a = (0.25 + 0.75 * r()) * (1 - (tg / IPS) / 1.4) * 0.55, f = (700 + 5500 * r() * r()) * pf, tau = (0.003 + 0.012 * r()) * IPS;
        const [pl, pr] = panGains(clamp(pn + 0.8 * rnd(), -1, 1)); const s0 = Math.floor(tg * SR);
        for (let q = 0; q < tau * 6 * SR && s0 + q < n; q++) { const tt = q * INV; const v = Math.sin(TAU * f * tt) * Math.exp(-tt / tau) * a; bl[s0 + q] += v * pl; br[s0 + q] += v * pr; }
      }
      for (let i = 0; i < n; i++) { bl[i] *= g; br[i] *= g; }
      mixFxSt(bl, br, Math.round(t0 * SR), 0.3);
      addDuck(t0, 4, 0.1 * IPS, 0.22 * IPS);
    } else if (ev.type === 'splash') {
      const d = ev.d ?? 30, g = gdist(d, 0.5, 0.3, 1.6), pn = ev.pan ?? 0, s = clamp((ev.v ?? 8) / 10, 0.35, 2.0), ss = Math.sqrt(s);
      const n = Math.floor(2.8 * IPS * SR), bl = new Float32Array(n), br = new Float32Array(n);
      const sv = new SVF(2000, 0.7), sv2 = new SVF(2000, 0.7), hp = { y: 0 }, aH = onePole(2500 * pf); let ph = 0;
      const nb = nrmLP(900), [cl, cr] = panGains(pn);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS;
        if ((i & 31) === 0) { const fc = (250 + 3200 * ss * Math.exp(-t / 0.35)) * (0.5 + 0.5 * PS); sv.set(fc, 0.7); sv2.set(fc * 1.3, 0.7); }
        ph += (85 * Math.exp(-t / 0.12) + 36) * pf * INV;
        const thump = Math.sin(TAU * ph) * Math.exp(-t / (0.3 * ss)) * (1 - Math.exp(-t / 0.004)) * 1.5;
        const body = (sv.run(rnd()) * 0.5 + sv2.run(rnd()) * 0.5) * nb * 1.5 * (1 - Math.exp(-t / 0.008)) * Math.exp(-t / (0.5 * ss));
        const w = rnd(); hp.y += aH * (w - hp.y);
        const foam = (w - hp.y) * 0.5 * (1 - Math.exp(-t / 0.03)) * Math.exp(-t / (0.9 * ss));
        bl[i] = (thump + body * cl * 1.4 + foam * (0.5 + 0.5 * cl)); br[i] = (thump + body * cr * 1.4 + foam * (0.5 + 0.5 * cr));
      }
      const ng = Math.round(60 * ss);
      for (let k = 0; k < ng; k++) {
        const tg = (0.25 + Math.pow(r(), 1.4) * 1.8) * IPS, a = (0.2 + 0.8 * r()) * (1 - (tg / IPS) / 2.2) * 0.35 * ss, f0g = (1400 + 3000 * r()) * pf, tau = (0.01 + 0.02 * r()) * IPS;
        const [pl, pr] = panGains(clamp(pn + 0.9 * rnd(), -1, 1)); const s0 = Math.floor(tg * SR);
        for (let q = 0; q < tau * 6 * SR && s0 + q < n; q++) { const tt = q * INV; const v = Math.sin(TAU * f0g * (tt + 4 * tt * tt * (1 - Math.min(tt / 0.02, 1)))) * Math.exp(-tt / tau) * a; bl[s0 + q] += v * pl; br[s0 + q] += v * pr; }
      }
      for (let i = 0; i < n; i++) { bl[i] *= g; br[i] *= g; }
      mixFxSt(bl, br, Math.round(t0 * SR), 0.35);
      addDuck(t0, 2.5 + 2 * ss, 0.1 * IPS, 0.25 * IPS);
    } else if (ev.type === 'whoosh') {
      const d = ev.d ?? 6, v = clamp(ev.v ?? 40, 10, 90), g = gdist(d, 0.5, 0.4, 1.8) * clamp(v / 40, 0.6, 1.5), pn = ev.pan ?? 0;
      const T = 1.3, n = Math.floor(T * IPS * SR), bl = new Float32Array(n), br = new Float32Array(n);
      const tp = 0.55, dir = pn >= 0 ? -1 : 1, sv = new SVF(1500, 1.5), sv2 = new SVF(300, 0.7);
      const nb = nrmLP(1500), nl = nrmLP(300); let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS, x = (t - tp);
        const vr = v * Math.tanh(-x / 0.06);              // radial velocity: + approaching, - receding
        const dopp = C / (C - vr);
        const A = 1 / Math.pow(1 + (x / 0.2) ** 2, 1.2) * (1 - Math.exp(-t / 0.05)) * (t > T - 0.2 ? Math.max(0, (T - t) / 0.2) : 1);
        ph += 175 * dopp * pf * INV; const th = TAU * ph;
        let tone = 0; for (let h = 1; h <= 6; h++) tone += Math.sin(th * h) * (1 / h) * 0.9;
        tone = Math.tanh(tone * 1.6) * 0.75;
        if ((i & 15) === 0) { sv.set((900 + 3200 * Math.exp(-(x * x) / 0.05)) * pf, 1.5); }
        const rush = (sv.run(rnd()) * 0.5 + sv.b * 0.5) * nb * 1.0;
        sv2.set(280 * pf, 0.7);
        const sub = sv2.run(rnd()) * nl * 0.8 * Math.exp(-(x * x) / 0.08);
        const o = (tone * (0.6 + 0.4 * Math.exp(-(x * x) / 0.04)) + rush + sub) * A;
        const [gl, gr] = panGains(clamp(pn + 0.7 * Math.tanh(x / 0.18) * dir * -1 * (Math.abs(pn) < 0.7 ? 1 : 0.5), -1, 1));
        bl[i] = o * gl * g; br[i] = o * gr * g;
      }
      mixFxSt(bl, br, Math.round((t0 - tp * IPS) * SR), 0.25);
      addDuck(t0 - 0.1, 3, 0.25 * IPS, 0.25 * IPS);
    } else if (ev.type === 'impact') {
      const s = clamp(ev.strength ?? 0.7, 0.15, 2);
      const n = Math.floor(1.0 * IPS * SR), buf = new Float32Array(n); let ph = 0; const lo = new SVF(200, 0.7), nlo = nrmLP(200);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS;
        ph += Math.max(24, (60 * Math.exp(-t / 0.12) + 30) * pf) * INV;
        buf[i] = (Math.sin(TAU * ph) * Math.exp(-t / 0.28) * 1.6 + lo.run(rnd()) * nlo * 0.8 * Math.exp(-t / 0.03)) * (1 - Math.exp(-t / 0.003));
      }
      const a = 0.9 * Math.pow(s, 0.8);
      mixFx(buf, Math.round(t0 * SR), a * 0.7071, a * 0.7071, 0.12);
      addDuck(t0, 2 + 3 * clamp(s, 0, 1.5), 0.1 * IPS, 0.25 * IPS);
    } else if (ev.type === 'slowIn') {
      const n = Math.floor(1.6 * SR), bl = new Float32Array(n), br = new Float32Array(n);
      const sv = new SVF(4000, 0.8), sw = new SVF(300, 0.8); let ph = 0, ph2 = 0; const nb = nrmLP(1500);
      for (let i = 0; i < n; i++) {
        const t = i * INV;
        if ((i & 15) === 0) { sv.set(200 + 5500 * Math.exp(-t / 0.22), 0.8); }
        ph += (36 + 130 * Math.exp(-t / 0.16)) * INV; ph2 += 33 * INV;
        const whoomp = Math.sin(TAU * ph) * Math.exp(-t / 0.4) * (1 - Math.exp(-t / 0.01)) * 1.3;
        const swell = Math.sin(TAU * ph2) * Math.pow(Math.sin(Math.PI * clamp(t / 1.5, 0, 1)), 2) * 0.8;
        const sweep = sv.run(rnd()) * nb * 0.9 * Math.exp(-t / 0.35) * (1 - Math.exp(-t / 0.01));
        const sweepR = sv.l * 0; void sweepR;
        const o = whoomp + swell; bl[i] = o + sweep * 0.9; br[i] = o + sweep * (0.9 + 0.1 * rnd());
      }
      mixFxSt(bl, br, Math.round(t0 * SR), 0.2);
      addDuck(t0, 3, 0.2, 0.4);
    } else if (ev.type === 'slowOut') {
      const T = 0.45, n = Math.floor((T + 0.35) * SR), bl = new Float32Array(n), br = new Float32Array(n);
      const svl = new SVF(500, 1.2), svr = new SVF(500, 1.2); let ph = 0; const nb = nrmLP(2500);
      for (let i = 0; i < n; i++) {
        const t = i * INV, u = clamp(t / T, 0, 1);
        if ((i & 15) === 0) { const fc = 300 * Math.pow(26, u); svl.set(fc, 1.2); svr.set(fc * 1.07, 1.2); }
        const env = Math.pow(u, 1.8) * (t < T ? 1 : Math.exp(-(t - T) / 0.07)) * (1 - Math.exp(-t / 0.01));
        ph += (70 + 520 * u * u) * INV;
        const tone = Math.sin(TAU * ph) * env * 0.5;
        bl[i] = (svl.run(rnd()) * 0.5 + svl.b * 0.5) * nb * 1.0 * env + tone; br[i] = (svr.run(rnd()) * 0.5 + svr.b * 0.5) * nb * 1.0 * env + tone;
      }
      // t0 is the start of the ramp back to real time; whoosh lands as speed is restored
      mixFxSt(bl, br, Math.round(t0 * SR), 0.2);
    } else if (ev.type === 'cutTick') {
      const n = Math.floor(0.12 * SR), buf = new Float32Array(n); let ph = 0; const clk = new SVF(1800, 0.8);
      for (let i = 0; i < n; i++) { const t = i * INV; ph += (80 - 30 * Math.min(t / 0.06, 1)) * INV; buf[i] = (Math.sin(TAU * ph) * Math.exp(-t / 0.04) * 0.5 + clk.run(rnd()) * 0.2 * Math.exp(-t / 0.006)) * (1 - Math.exp(-t / 0.001)); }
      mixFx(buf, Math.round(t0 * SR), 0.5, 0.5, 0.1);
    } else if (ev.type === 'boost') {
      const dist = at(F.camDist, t0), dg = distG(dist, 0.85), n = Math.floor(2.4 * IPS * SR), buf = new Float32Array(n);
      const sv = new SVF(3000, 0.7), sp = { y: 0 }, aS = onePole(2500 * pf); let ph = 0; const nb = nrmLP(800);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS; if ((i & 31) === 0) sv.set((150 + 2900 * Math.exp(-t / 0.5)) * (0.4 + 0.6 * PS), 0.7);
        const w = rnd(); sp.y += aS * (w - sp.y); ph += (95 * Math.exp(-t / 0.35) + 32) * pf * INV;
        buf[i] = sv.run(w) * nb * 0.4 * (1 - Math.exp(-t / 0.02)) * Math.exp(-t / 0.7) + Math.sin(TAU * ph) * 0.8 * Math.exp(-t / 0.5) * (1 - Math.exp(-t / 0.01))
          + (w - sp.y) * Math.exp(-t / 0.12) * 0.5 * (0.5 + 0.5 * rnd());
      }
      const [gl, gr] = panGains(at(F.pan, t0));
      mixIn(buf, Math.round(t0 * SR), dg * 1.1 * gl, dg * 1.1 * gr, 0.35);
    } else if (ev.type === 'land') {
      const v = ev.v ?? 5, s = clamp(v / 8, 0.2, 1.5), dist = at(F.camDist, t0), dg = gdist(dist, 0.7, 0.25, 1.4);
      const n = Math.floor(2.2 * IPS * SR), buf = new Float32Array(n);
      const sv = new SVF(4000, 0.7), sp = { y: 0 }, aS = onePole(3000 * pf); let ph = 0; const nb = nrmLP(1200);
      for (let i = 0; i < n; i++) {
        const t = i * INV * PS; if ((i & 31) === 0) sv.set((300 + 3500 * s * Math.exp(-t / 0.2)) * (0.4 + 0.6 * PS), 0.7);
        const w = rnd(); sp.y += aS * (w - sp.y); ph += (95 * Math.exp(-t / 0.12) + 38) * pf * INV;
        const sprayEnv = Math.pow(Math.sin(Math.PI * clamp(t / 1.2, 0, 1)), 0.6) * (t < 1.2 ? 1 : 0) * Math.exp(-t / 0.7);
        buf[i] = sv.run(w) * nb * 0.6 * Math.exp(-t / 0.22) * (1 - Math.exp(-t / 0.003)) + Math.sin(TAU * ph) * 1.1 * Math.exp(-t / 0.25) + (w - sp.y) * sprayEnv * 0.35 * Math.min(s, 1);
      }
      const [gl, gr] = panGains(at(F.pan, t0));
      mixFx(buf, Math.round(t0 * SR), dg * s * 0.85 * gl, dg * s * 0.85 * gr, 0.3);
      addDuck(t0, 2.5 * Math.min(s, 1.2), 0.1 * IPS, 0.25 * IPS);
    } else if (ev.type === 'bump') {
      const v = ev.v ?? 3, s = clamp(v / 5, 0.2, 1.5), dist = at(F.camDist, t0), dg = distG(dist, 0.8);
      const n = Math.floor(0.5 * SR), buf = new Float32Array(n); const sv = new SVF(1800, 0.8); let p1 = 0, p2 = 0, p3 = 0;
      for (let i = 0; i < n; i++) {
        const t = i * INV; p1 += 140 * INV; p2 += 520 * INV; p3 += 1650 * INV;
        buf[i] = (sv.run(rnd()) * 1.3 * Math.exp(-t / 0.015) + Math.sin(TAU * p1) * Math.exp(-t / 0.12) * 0.8 + Math.sin(TAU * p2) * Math.exp(-t / 0.05) * 0.3 + Math.sin(TAU * p3) * Math.exp(-t / 0.02) * 0.12) * (1 - Math.exp(-t / 0.0007));
      }
      const [gl, gr] = panGains(at(F.pan, t0));
      mixIn(buf, Math.round(t0 * SR), dg * s * 1.0 * gl, dg * s * 1.0 * gr, 0.3);
    }
  }

  // ---- echo (canyon slap-back) + reverb on a send bus
  const spaceFx = (sL, sR, dL, dR, rWet, eWet) => {
    const NN = sL.length;
    const rvL = new Float32Array(NN), rvR = new Float32Array(NN);
    const rev = canyon ? new Reverb(0.9, 0.35) : new Reverb(0.7, 0.5);
    const dl = Math.round((canyon ? 0.29 : 0.1) * SR), dr = Math.round((canyon ? 0.43 : 0.13) * SR);
    const eL = new Float32Array(dl), eR = new Float32Array(dr); let il = 0, ir = 0, lpL = 0, lpR = 0;
    const aE = onePole(2200), fbk = canyon ? 0.5 : 0.0;
    const pre = Math.round(0.02 * SR), preB = new Float32Array(pre); let ip = 0;
    for (let i = 0; i < NN; i++) {
      const sl = sL[i], sr = sR[i];
      let echoL = 0, echoR = 0;
      if (eWet > 0) {
        echoL = eL[il]; echoR = eR[ir];
        lpL += aE * (echoL - lpL); lpR += aE * (echoR - lpR);
        eL[il] = sl + lpR * fbk; eR[ir] = sr + lpL * fbk;
        if (++il >= dl) il = 0; if (++ir >= dr) ir = 0;
        dL[i] += lpL * eWet; dR[i] += lpR * eWet;
      }
      const inp = (sl + sr + (echoL + echoR) * 0.5) * 0.5 * 0.11;
      const pd = preB[ip]; preB[ip] = inp; if (++ip >= pre) ip = 0;
      rvL[i] = rev.proc(pd, rev.cL, rev.aL) * rWet; rvR[i] = rev.proc(pd, rev.cR, rev.aR) * rWet;
    }
    return [rvL, rvR];
  };
  const dcb = (aL, aR, bL, bR) => {
    const oL = new Float32Array(N), oR = new Float32Array(N);
    let x1l = 0, y1l = 0, x1r = 0, y1r = 0; const hp = 0.9987;
    for (let i = 0; i < N; i++) {
      const xl = aL[i] + bL[i], xr = aR[i] + bR[i];
      y1l = xl - x1l + hp * y1l; x1l = xl; y1r = xr - x1r + hp * y1r; x1r = xr;
      oL[i] = y1l; oR[i] = y1r;
    }
    return [oL, oR];
  };
  const [rvL, rvR] = spaceFx(sndL, sndR, dryL, dryR, canyon ? 0.55 : 0.28, canyon ? 0.3 : 0);
  const [mL, mR] = dcb(dryL, dryR, rvL, rvR);

  // ---- sidechain duck of the whole bed under big hits
  {
    const duck = new Float32Array(N).fill(1);
    for (const e of duckList) {
      const dep = Math.pow(10, -e.db / 20), att = 0.012, s0 = Math.round((e.t - 0.01) * SR);
      for (let i = Math.max(s0, 0); i < N; i++) {
        const tt = (i - s0) * INV; let gcur;
        if (tt < att) gcur = 1 - (1 - dep) * (tt / att);
        else if (tt < att + e.hold) gcur = dep;
        else { gcur = dep + (1 - dep) * (1 - Math.exp(-(tt - att - e.hold) / e.rel)); if (gcur > 0.998) break; }
        if (gcur < duck[i]) duck[i] = gcur;
      }
    }
    // smooth (avoids zipper on overlapping curves)
    let y = 1; const aD = onePole(400);
    for (let i = 0; i < N; i++) { y += aD * (duck[i] - y); const gd = Math.min(y, duck[i] * 1.0001 + 0.0); const gg = Math.min(gd, 1); mL[i] *= gg; mR[i] *= gg; }
  }
  // fx bus: hits/launches/splashes etc. through the same space, level relative to the bed
  let bedRms = 0; { let sm = 0; for (let i = 0; i < N; i++) sm += mL[i] * mL[i] + mR[i] * mR[i]; bedRms = Math.sqrt(sm / (2 * N)) + 1e-6; }
  const [fvL, fvR] = spaceFx(fxsL, fxsR, fxdL, fxdR, canyon ? 0.5 : 0.3, canyon ? 0.25 : 0);
  const fxK = bedRms * (opts.fxLevel ?? 5);
  for (let i = 0; i < N; i++) { fxdL[i] = (fxdL[i] + fvL[i]) * fxK; fxdR[i] = (fxdR[i] + fvR[i]) * fxK; }

  // ---- explosions: separate (uncompressed) bus, loudness-calibrated against the local bed
  const xL = new Float32Array(N), xR = new Float32Array(N);
  if (opts.noExplode) pend.length = 0;
  if (pend.length) {
    const zl = kf(mL), zr = kf(mR);
    const cum = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) cum[i + 1] = cum[i] + zl[i] * zl[i] + zr[i] * zr[i];
    for (const p of pend) {
      // render the blast through the space (echo + reverb) on its own, then calibrate its momentary loudness
      const len = p.buf.length + 3 * SR;
      const dL = new Float32Array(len), dR = new Float32Array(len), sL = new Float32Array(len), sR = new Float32Array(len);
      for (let i = 0; i < p.buf.length; i++) { const v = p.buf[i]; dL[i] = v * p.gl; dR[i] = v * p.gr; sL[i] = v * p.gl * 0.5; sR[i] = v * p.gr * 0.5; }
      const [rl, rr] = spaceFx(sL, sR, dL, dR, canyon ? 0.9 : 0.4, canyon ? 0.5 : 0);
      for (let i = 0; i < len; i++) { dL[i] += rl[i]; dR[i] += rr[i]; }
      const z1 = kf(dL), z2 = kf(dR), blk = Math.round(0.4 * SR), stp = Math.round(0.05 * SR);
      const zc = new Float64Array(len + 1);
      for (let i = 0; i < len; i++) zc[i + 1] = zc[i] + z1[i] * z1[i] + z2[i] * z2[i];
      let Pe = 1e-12;
      for (let q = 0; q + blk <= len; q += stp) Pe = Math.max(Pe, (zc[q + blk] - zc[q]) / blk);
      let a = p.start - 2 * SR, b = p.start;
      if (a < 0) { a = Math.max(p.start, 0); b = Math.min(a + 2 * SR, N); }
      a = clamp(a, 0, N - 1); b = clamp(b, a + 1, N);
      const Pb = Math.max((cum[b] - cum[a]) / (b - a), 2e-5);
      const d = p.d;
      let R = d < 40 ? 15 : d < 60 ? 15 - 2 * (d - 40) / 20 : d < 150 ? 13 - 3 * (d - 60) / 90 : 10 - 1.5 * clamp((d - 150) / 70, 0, 1);
      R += (opts.rBias ?? 0) + 2 * clamp((p.SC - 1) / 0.7, 0, 1);
      const need = Pb * (Math.pow(10, R / 10) - 1);
      // power already present on the explosion bus at arrival (overlapping tails of earlier blasts)
      const q0 = clamp(p.start, 0, N - 1), q1 = clamp(p.start + Math.round(0.4 * SR), q0 + 1, N);
      const pl = kf(xL.subarray(Math.max(0, q0 - SR), q1)), pr = kf(xR.subarray(Math.max(0, q0 - SR), q1));
      let Px = 0; const off0 = q0 - Math.max(0, q0 - SR);
      for (let i = off0; i < pl.length; i++) Px += pl[i] * pl[i] + pr[i] * pr[i];
      Px /= Math.max(pl.length - off0, 1);
      const sc = Math.sqrt(Math.max(need - Px, 0.3 * need) / Pe);
      for (let i = 0; i < len; i++) {
        const j = p.start + i; if (j < 0) continue; if (j >= N) break;
        xL[j] += dL[i] * sc; xR[j] += dR[i] * sc;
      }
    }
  }
  const [mxL, mxR] = dcb(xL, xR, opts.noExplode ? new Float32Array(N) : fxdL, opts.noExplode ? new Float32Array(N) : fxdR);
  // loudness-normalising master loop
  const target = opts.target ?? -14;
  let gain = 1, outL, outR, lu = -99;
  { // initial guess from RMS
    let s = 0; for (let i = 0; i < N; i++) s += mL[i] * mL[i] + mR[i] * mR[i];
    gain = 0.1 / Math.max(Math.sqrt(s / (2 * N)), 1e-5);
  }
  if (opts.fixedGain) gain = opts.fixedGain;
  for (let it = 0; it < (opts.fixedGain ? 1 : 10); it++) {
    [outL, outR] = master(mL, mR, mxL, mxR, gain);
    lu = lufs(outL, outR);
    const err = target - lu;
    if (Math.abs(err) < 0.25) break;
    gain *= Math.pow(10, err / 20 * 0.9);
  }
  // fades (20 ms)
  const fn = Math.min(Math.round(0.02 * SR), N >> 1);
  for (let i = 0; i < fn; i++) { const f = i / fn; outL[i] *= f; outR[i] *= f; outL[N - 1 - i] *= f; outR[N - 1 - i] *= f; }
  return { L: outL, R: outR, lufs: lu, gain, limMaxReductionDb: -20 * Math.log10(master.lastMinGain || 1) };
}

// ---------------------------------------------------------------- CLI
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [inp, out] = process.argv.slice(2);
  if (!inp || !out) { console.error('usage: node tools/capture/audio.mjs <telemetry.json> <out.wav>'); process.exit(1); }
  const t0 = Date.now();
  const tel = JSON.parse(fs.readFileSync(inp, 'utf8'));
  const r = renderAudio(tel, { debug: !!process.env.AUDIO_DEBUG });
  writeWav(out, r.L, r.R, 24);
  console.log(`wrote ${out} (${(r.L.length / SR).toFixed(1)} s, ${r.lufs.toFixed(1)} LUFS) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
