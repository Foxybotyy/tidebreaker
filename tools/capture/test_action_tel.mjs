// Writes a synthetic 45 s action telemetry (every event type, slow-mo ramps, cuts, close pass-bys)
// to tools/capture/out/test_action.json, then renders it with audio.mjs and prints sanity stats.
// Usage: node tools/capture/test_action_tel.mjs [map=lagoon|canyon]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAudio, writeWav, SR } from './audio.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const map = process.argv[2] || 'lagoon';
const fps = 60, dur = 45, nF = fps * dur;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ramp = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const cutsAt = [0, 3.2, 6.1, 9.5, 12.0, 15.5, 18.2, 21.0, 24.4, 27.5, 30.1, 33.3, 36.0, 39.2, 42.0];
const frames = [];
for (let i = 0; i < nF; i++) {
  const t = i / fps;
  const spd = 30 + 14 * Math.sin(t * 0.7) + (t > 14 && t < 17 ? 8 : 0);
  const air = (t > 14.2 && t < 15.4) || (t > 31 && t < 32.2) ? 1 : 0;
  // slow-mo 1 -> 0.25 -> 1 around 9.5-12 and 21-24.4 and 33.3-36
  let ts = 1;
  for (const [a, b, c, d] of [[9.8, 10.2, 11.4, 11.9], [21.2, 21.5, 23.2, 23.7], [33.5, 33.8, 35.0, 35.4]]) ts = Math.min(ts, 1 - 0.75 * (ramp(t, a, b) - ramp(t, c, d)));
  const near = Math.min(...[2.5, 6.5, 12.7, 16.0, 19.6, 25.0, 28.4, 31.5, 37.0, 40.5].map((x) => Math.abs(t - x)));
  const camDist = 8 + 40 * Math.min(1, near / 0.8) * ((Math.floor(t / 3) % 2) ? 1 : 0.4);
  const others = [];
  for (let k = 0; k < 5; k++) others.push({ d: 10 + 12 * k + 6 * Math.sin(t + k), spd: 28 + 3 * k, pan: Math.sin(t * 0.5 + k), relV: 3 * Math.sin(t + k * 2) });
  frames.push({ t, spd, thr: 1, boost: (t > 8 && t < 10) || (t > 26 && t < 28) ? 1 : 0, yaw: 0.5 * Math.sin(t * 1.3) * (t > 18 && t < 21 ? 2 : 1), air, wet: air ? 0 : 0.8,
    camDist, camRelV: 3 * Math.sin(t * 2), pan: 0.3 * Math.sin(t), others, ts, ...(cutsAt.some((c) => Math.abs(c - t) < 0.5 / fps) ? { cut: 1 } : {}) });
}
const events = [
  { type: 'fire', t: 2.0, d: 9, pan: 0.2, kind: 'torpedo' },
  { type: 'explode', t: 2.7, d: 22, pan: -0.5, scale: 1.4 },
  { type: 'launch', t: 2.7, d: 22, pan: -0.5 },
  { type: 'whoosh', t: 4.5, d: 3, pan: 0.3, v: 45 },
  { type: 'fire', t: 6.0, d: 12, pan: 0, kind: 'mine' },
  { type: 'impact', t: 6.4, strength: 0.8 },
  { type: 'explode', t: 6.6, d: 30, pan: 0.4, scale: 1.2 },
  { type: 'launch', t: 6.6, d: 30, pan: 0.4 },
  { type: 'splash', t: 8.0, d: 35, pan: 0.5, v: 12 },
  { type: 'boost', t: 8.0 },
  { type: 'fire', t: 9.9, d: 8, pan: -0.1, kind: 'torpedo' },
  { type: 'explode', t: 10.6, d: 15, pan: 0.0, scale: 2.0 },     // slow-mo blast
  { type: 'launch', t: 10.6, d: 15, pan: 0.0 },
  { type: 'impact', t: 10.65, strength: 1.2 },
  { type: 'splash', t: 11.6, d: 18, pan: -0.2, v: 16 },
  { type: 'whoosh', t: 12.7, d: 2.5, pan: -0.4, v: 55 },
  { type: 'land', t: 15.4, v: 9 },
  { type: 'explode', t: 17.0, d: 70, pan: 0.6, scale: 1 },
  { type: 'bump', t: 18.8, v: 4 },
  { type: 'whoosh', t: 19.6, d: 4, pan: 0.1, v: 40 },
  { type: 'fire', t: 21.0, d: 10, pan: 0.1, kind: 'torpedo' },
  { type: 'explode', t: 22.2, d: 12, pan: 0.2, scale: 2.2 },     // slow-mo close
  { type: 'launch', t: 22.2, d: 12, pan: 0.2 },
  { type: 'impact', t: 22.25, strength: 1.5 },
  { type: 'splash', t: 23.2, d: 14, pan: 0.3, v: 20 },
  { type: 'explode', t: 25.1, d: 120, pan: -0.8, scale: 1 },
  { type: 'boost', t: 26.0 },
  { type: 'whoosh', t: 28.4, d: 3, pan: -0.2, v: 50 },
  { type: 'land', t: 32.2, v: 7 },
  { type: 'explode', t: 34.2, d: 18, pan: -0.3, scale: 1.8 },    // slow-mo
  { type: 'launch', t: 34.2, d: 18, pan: -0.3 },
  { type: 'splash', t: 35.2, d: 20, pan: 0.2, v: 14 },
  { type: 'fire', t: 37.0, d: 9, pan: 0, kind: 'mine' },
  { type: 'explode', t: 38.5, d: 35, pan: 0.5, scale: 1.3 },
  { type: 'launch', t: 38.5, d: 35, pan: 0.5 },
  { type: 'impact', t: 40.5, strength: 0.5 },
  { type: 'explode', t: 41.0, d: 190, pan: 0.9, scale: 1.5 },
];
const tel = { fps, map, frames, events };
const out = path.join(here, 'out', 'test_action.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(tel));
const t0 = Date.now();
const r = renderAudio(tel, { debug: !!process.env.AUDIO_DEBUG });
const ms = Date.now() - t0;
writeWav(path.join(here, 'out', 'test_action.wav'), r.L, r.R, 24);
let bad = 0, pk = 0, clip = 0;
for (const ch of [r.L, r.R]) for (let i = 0; i < ch.length; i++) { const v = ch[i]; if (!isFinite(v)) bad++; const a = Math.abs(v); if (a > pk) pk = a; if (a >= 0.999) clip++; }
console.log(`render ${ms} ms, ${(r.L.length / SR).toFixed(1)} s, ${r.lufs.toFixed(2)} LUFS(approx), sample peak ${(20 * Math.log10(pk)).toFixed(2)} dBFS, limiter max GR ${r.limMaxReductionDb.toFixed(1)} dB, NaN/inf ${bad}, clipped ${clip}`);
// peak per event window
for (const e of events) {
  const a = Math.round((e.t + (e.d ? e.d / 343 : 0)) * SR), b = Math.min(a + Math.round(0.5 * SR), r.L.length);
  let m = 0; for (let i = Math.max(0, a - 480); i < b; i++) m = Math.max(m, Math.abs(r.L[i]), Math.abs(r.R[i]));
  console.log(`  t=${e.t.toFixed(1)} ${e.type.padEnd(7)} d=${e.d ?? '-'}  peak ${(20 * Math.log10(m + 1e-9)).toFixed(1)} dBFS`);
}
