// Synthetic-telemetry test for audio.mjs. Usage: node tools/capture/audio-test.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { renderAudio, writeWav, SR } from './audio.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'out', 'audio-test');
fs.mkdirSync(outDir, { recursive: true });

function synth(map) {
  const fps = 60, T = 40, frames = [];
  const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  for (let i = 0; i < T * fps; i++) {
    const t = i / fps;
    let spd = 45 * sm(0, 12, t) + (t > 10 && t < 14 ? 8 * Math.sin(Math.PI * (t - 10) / 4) : 0);
    const yaw = 0.7 * Math.sin(t * 0.9) * sm(2, 6, t);
    const air = t >= 16.8 && t < 18 ? 1 : 0;
    const boost = t >= 10 && t < 14 ? 1 : 0;
    const thr = air ? 1 : 0.6 + 0.4 * sm(0, 4, t);
    let camDist = 9.5, camRelV = -2;
    if (t > 24 && t < 26.5) { const u = (t - 25.25) / 1.25; camRelV = -40 * Math.tanh(u * 2.5) * 1.0; camDist = 4 + 30 * u * u; }
    const others = [];
    const ds = [18, 40, 70, 110, 190];
    for (let k = 0; k < 5; k++) others.push({ d: ds[k] + 10 * Math.sin(t * 0.3 + k), spd: 30 + 5 * k, pan: Math.sin(t * 0.2 + k * 1.7), relV: 3 * Math.sin(t * 0.5 + k) });
    frames.push({ t, spd, thr, boost, yaw, air, wet: air ? 0.1 : 1, camDist, camRelV, pan: 0.15 * Math.sin(t * 0.7), others });
  }
  return { fps, map, frames, events: [
    { t: 8, type: 'explode', d: 150, pan: 0.3 }, { t: 10, type: 'boost' }, { t: 18, type: 'land', v: 6 },
    { t: 30, type: 'explode', d: 25, pan: -0.4 }, { t: 21, type: 'bump', v: 4 } ] };
}

for (const map of ['canyon', 'lagoon']) {
  const tel = synth(map);
  const t0 = performance.now();
  const r = renderAudio(tel, { debug: !!process.env.AUDIO_DEBUG });
  const secs = (performance.now() - t0) / 1000;
  const file = path.join(outDir, `${map}.wav`);
  writeWav(file, r.L, r.R, 24);
  let pk = 0, ss = 0, nan = 0, dc = 0;
  for (let i = 0; i < r.L.length; i++) {
    const a = r.L[i], b = r.R[i];
    if (!isFinite(a) || !isFinite(b)) nan++;
    pk = Math.max(pk, Math.abs(a), Math.abs(b)); ss += a * a + b * b; dc += a + b;
  }
  const db = (x) => (20 * Math.log10(x + 1e-12)).toFixed(2);
  const rms = Math.sqrt(ss / (2 * r.L.length));
  // windowed RMS to check for silence
  let minWin = 1e9; const w = SR / 2;
  for (let s = 0; s + w < r.L.length; s += w) { let q = 0; for (let i = s; i < s + w; i++) q += r.L[i] * r.L[i]; minWin = Math.min(minWin, Math.sqrt(q / w)); }
  console.log(`${map}: ${file}\n  peak ${db(pk)} dBFS, RMS ${db(rms)} dBFS, internal LUFS ${r.lufs.toFixed(2)}, quietest 0.5s RMS ${db(minWin)} dBFS, DC ${(dc / (2 * r.L.length)).toExponential(1)}, NaN ${nan}\n  render ${secs.toFixed(2)} s for ${(r.L.length / SR).toFixed(0)} s audio (${(r.L.length / SR / secs).toFixed(1)}x realtime)`);
  const ff = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /Integrated loudness:\s*I:\s+(-?[\d.]+) LUFS/.exec(ff.stderr || ''); const tp = /Peak:\s+(-?[\d.]+) dBFS/.exec(ff.stderr || '');
  console.log(`  ffmpeg ebur128: integrated ${m ? m[1] : '?'} LUFS, true peak ${tp ? tp[1] : '?'} dBFS`);
}
