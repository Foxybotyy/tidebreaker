// Usage: node tools/capture/sheet.mjs <seg> [everyN=15] [cols=6]  -> out/<seg>/sheet.jpg
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [seg, nArg, cArg] = process.argv.slice(2);
if (!seg) { console.error('usage: node sheet.mjs <seg> [everyN=15] [cols=6]'); process.exit(1); }
const N = parseInt(nArg || '15', 10), cols = parseInt(cArg || '6', 10);
const dir = path.join(HERE, 'out', seg, 'frames');
const files = fs.readdirSync(dir).filter((f) => /^\d{6}\.(jpg|png)$/.test(f)).sort();
if (!files.length) { console.error('no frames'); process.exit(1); }
const ext = files[0].split('.').pop(), first = parseInt(files[0], 10);
const picks = Math.ceil(files.length / N), rows = Math.ceil(picks / cols);
const outFile = path.join(HERE, 'out', seg, 'sheet.jpg');
const tw = 480;

const base = `select='not(mod(n\\,${N}))',scale=${tw}:-1`;
const label = `drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='%{eif\\:n*${N}+${first}\\:d}':x=6:y=6:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=4`;
const tile = `tile=${cols}x${rows}:padding=4:color=black`;
const attempt = (vf) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-start_number', String(first), '-i', path.join(dir, `%06d.${ext}`), '-vf', vf, '-frames:v', '1', '-q:v', '3', outFile], { encoding: 'utf8' });

let r = attempt(`${base},${label},${tile}`);
if (r.status !== 0) {
  console.warn('labels failed (' + r.stderr.split('\n')[0] + '), writing without labels');
  r = attempt(`${base},${tile}`);
}
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
console.log(`${outFile}: ${picks} thumbs (every ${N}), ${cols}x${rows}`);
