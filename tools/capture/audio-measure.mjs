// Usage: node tools/capture/audio-measure.mjs <telemetry.json> <out.wav>
// Renders <out.wav> (and a bed-only reference at the same gain), then prints ebur128 momentary loudness
// around each explode event (max within +-1 s of arrival) vs the 2 s before and vs the bed-only render.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { renderAudio, writeWav } from './audio.mjs';
const [tp, wav] = process.argv.slice(2);
const tel = JSON.parse(fs.readFileSync(tp, 'utf8'));
const r = renderAudio(tel); writeWav(wav, r.L, r.R, 24);
const bedWav = wav.replace(/\.wav$/, '_bedonly.wav');
const rb = renderAudio(tel, { noExplode: true, fixedGain: r.gain }); writeWav(bedWav, rb.L, rb.R, 24);
function meas(file) {
  const ff = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-v', 'verbose', '-i', file, '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const M = [];
  for (const m of ff.stderr.matchAll(/t:\s*([\d.]+)\s+TARGET:\S+ LUFS\s+M:\s*(-?[\d.]+|-inf)/g)) M.push([+m[1], m[2] === '-inf' ? -70 : +m[2]]);
  const tail = ff.stderr.slice(ff.stderr.lastIndexOf('Summary:'));
  const g = (re) => (re.exec(tail) || [])[1];
  return { M, I: g(/I:\s+(-?[\d.]+) LUFS/), LRA: g(/LRA:\s+([\d.]+) LU/), TP: g(/Peak:\s+(-?[\d.]+) dBFS/) };
}
const A = meas(wav), B = meas(bedWav);
const win = (M, a, b) => Math.max(...M.filter(([t]) => t >= a && t <= b).map((x) => x[1]), -70);
for (const e of tel.events.filter((e) => e.type === 'explode')) {
  const ta = e.t + e.d / 343, pk = win(A.M, ta - 1, ta + 1);
  console.log(`t=${e.t.toFixed(1)} d=${String(Math.round(e.d)).padStart(3)} scale=${e.scale ?? 1}: peak M ${pk.toFixed(1)} | vs prior 2s +${(pk - win(A.M, ta - 3, ta - 1)).toFixed(1)} LU | vs bed-only +${(pk - win(B.M, ta - 1, ta + 1)).toFixed(1)} LU`);
}
console.log(`integrated ${A.I} LUFS, LRA ${A.LRA} LU, true peak ${A.TP} dBFS (bed-only LRA ${B.LRA})`);
