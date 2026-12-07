// node tools/capture/selftest.mjs  -- end-to-end test without the game
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 5201, BASE = `http://127.0.0.1:${PORT}`;
const segNames = ['selftest_a', 'selftest_b'];
const SEG_SEC = 3, FPS = 60, CF = 1.0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-selftest-'));
const ff = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' }); if (r.status) throw new Error('ffmpeg failed'); };
const cleanup = () => {
  for (const n of segNames) fs.rmSync(path.join(HERE, 'out', n), { recursive: true, force: true });
  for (const f of ['selftest.mp4', 'selftest_1080p.mp4']) fs.rmSync(path.join(HERE, 'out', f), { force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
};
const srv = spawn(process.execPath, [path.join(HERE, 'server.mjs')], { env: { ...process.env, CAPTURE_PORT: String(PORT) }, stdio: 'inherit' });
let ok = false;
try {
  await new Promise((r) => setTimeout(r, 800));
  // CORS preflight
  const pre = await fetch(`${BASE}/frame?seg=x&i=0`, { method: 'OPTIONS' });
  if (pre.status !== 204 || pre.headers.get('access-control-allow-origin') !== '*') throw new Error('CORS preflight failed');

  let bytes = 0, t0 = Date.now(), frames = 0;
  for (let s = 0; s < segNames.length; s++) {
    const d = path.join(tmp, segNames[s]); fs.mkdirSync(d);
    ff(['-f', 'lavfi', '-i', `testsrc2=size=3840x2160:rate=${FPS}:duration=${SEG_SEC}`, ...(s ? ['-vf', 'hue=h=120'] : []), '-q:v', '3', path.join(d, '%06d.jpg')]);
    const files = fs.readdirSync(d).sort();
    const tw = Date.now();
    for (let i = 0; i < files.length; i++) {
      const buf = fs.readFileSync(path.join(d, files[i]));
      bytes += buf.length; frames++;
      const r = await fetch(`${BASE}/frame?seg=${segNames[s]}&i=${i}`, { method: 'POST', body: buf });
      if (!r.ok) throw new Error('frame post failed ' + r.status);
    }
    console.log(`posted ${files.length} frames for ${segNames[s]} in ${((Date.now() - tw) / 1000).toFixed(2)} s`);
    await fetch(`${BASE}/telemetry?seg=${segNames[s]}`, { method: 'POST', body: JSON.stringify({ hello: s }) });
    ff(['-f', 'lavfi', '-i', `sine=frequency=${s ? 660 : 440}:sample_rate=48000:duration=${SEG_SEC}`, '-ac', '2', path.join(HERE, 'out', segNames[s], 'audio.wav')]);
  }
  const st = await (await fetch(`${BASE}/status`)).json();
  console.log('status', JSON.stringify(st));
  console.log(`avg frame ${(bytes / frames / 1e6).toFixed(2)} MB, throughput ${(frames / ((Date.now() - t0) / 1000)).toFixed(1)} fps incl. gen`);
  for (const n of segNames) if (st.segments[n] !== SEG_SEC * FPS) throw new Error('frame count mismatch ' + n);
  if (!fs.existsSync(path.join(HERE, 'out', segNames[0], 'telemetry.json'))) throw new Error('no telemetry');

  const planPath = path.join(tmp, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ fps: FPS, output: 'out/selftest.mp4', crossfade: CF, fadeIn: 0.5, fadeOut: 0.5,
    segments: segNames.map((n) => ({ name: n, audio: `out/${n}/audio.wav` })) }));
  const enc = spawnSync(process.execPath, [path.join(HERE, 'encode.mjs'), planPath], { stdio: 'inherit' });
  if (enc.status) throw new Error('encode failed');

  const pr = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,nb_frames:format=duration', '-of', 'json', path.join(HERE, 'out/selftest.mp4')]).stdout);
  const v = pr.streams.find((x) => x.codec_type === 'video'), a = pr.streams.find((x) => x.codec_type === 'audio');
  const dur = Number(pr.format.duration), expect = SEG_SEC * 2 - CF;
  console.log('ffprobe', JSON.stringify({ w: v.width, h: v.height, fps: v.avg_frame_rate, frames: v.nb_frames, audio: !!a, dur, expect }));
  if (v.width !== 3840 || v.height !== 2160 || v.avg_frame_rate !== '60/1' || !a || Math.abs(dur - expect) > 0.1) throw new Error('verification failed');
  ok = true;
  console.log('SELFTEST PASS');
} catch (e) { console.error('SELFTEST FAIL', e); }
finally { srv.kill(); cleanup(); }
process.exit(ok ? 0 : 1);
