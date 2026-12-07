// Usage: node tools/capture/encode.mjs <plan.json>   (plan paths relative to tools/capture/)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const planPath = process.argv[2];
if (!planPath) { console.error('usage: node encode.mjs <plan.json>'); process.exit(1); }
const plan = JSON.parse(fs.readFileSync(path.resolve(planPath), 'utf8'));
const rel = (p) => path.resolve(HERE, p);
const fps = plan.fps || 60;
const cf = plan.crossfade ?? 1.0, fadeIn = plan.fadeIn ?? 0.8, fadeOut = plan.fadeOut ?? 1.5;
const W = 3840, H = 2160;
const output = rel(plan.output || 'out/Tidebreaker_Cinematic_4K.mp4');
fs.mkdirSync(path.dirname(output), { recursive: true });

function run(cmd, args, { quiet = false } = {}) {
  console.log('\n> ' + cmd + ' ' + args.map((a) => (/[\s;\[\]]/.test(a) ? JSON.stringify(a) : a)).join(' ') + '\n');
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; if (!quiet) process.stderr.write(d); });
    p.on('close', (code) => resolve({ code, out, err }));
    p.on('error', (e) => resolve({ code: -1, out, err: String(e) }));
  });
}

// Gather segments
const segs = plan.segments.map((s) => {
  const dir = rel(`out/${s.name}/frames`);
  if (!fs.existsSync(dir)) throw new Error(`missing frames dir ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => /^\d{6}\.(jpg|png)$/.test(f)).sort();
  if (!files.length) throw new Error(`no frames in ${dir}`);
  const ext = files[0].split('.').pop();
  if (files.some((f) => !f.endsWith('.' + ext))) throw new Error(`mixed jpg/png in ${dir}`);
  const first = parseInt(files[0], 10), last = parseInt(files[files.length - 1], 10);
  if (first !== 0 || last !== files.length - 1) console.warn(`WARNING ${s.name}: frame numbering gap (first ${first}, last ${last}, count ${files.length})`);
  const audio = s.audio ? rel(s.audio) : null;
  return { ...s, dir, ext, n: files.length, dur: files.length / fps, audio: audio && fs.existsSync(audio) ? audio : null };
});
segs.forEach((s) => console.log(`segment ${s.name}: ${s.n} frames, ${s.dur.toFixed(3)} s, audio ${s.audio ? 'yes' : 'SILENCE'}`));

const total = segs.reduce((a, s) => a + s.dur, 0) - cf * (segs.length - 1);
console.log(`expected total duration: ${total.toFixed(3)} s`);

// Inputs
const inputs = [];
segs.forEach((s) => {
  inputs.push('-framerate', String(fps), '-start_number', '0', '-i', path.join(s.dir, `%06d.${s.ext}`));
  if (s.audio) inputs.push('-i', s.audio);
  else inputs.push('-f', 'lavfi', '-t', s.dur.toFixed(6), '-i', 'anullsrc=r=48000:cl=stereo');
});

// Filter graph
const f = [];
segs.forEach((s, k) => {
  const vi = k * 2, ai = k * 2 + 1;
  f.push(`[${vi}:v]scale=${W}:${H}:flags=lanczos:in_range=pc:out_range=tv,setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS[v${k}]`);
  f.push(`[${ai}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${s.dur.toFixed(6)},asetpts=PTS-STARTPTS[a${k}]`);
});
let vl = 'v0', al = 'a0', len = segs[0].dur;
for (let k = 1; k < segs.length; k++) {
  const off = (len - cf).toFixed(6);
  f.push(`[${vl}][v${k}]xfade=transition=fade:duration=${cf}:offset=${off}[vx${k}]`);
  f.push(`[${al}][a${k}]acrossfade=d=${cf}:c1=tri:c2=tri[ax${k}]`);
  vl = `vx${k}`; al = `ax${k}`; len = len + segs[k].dur - cf;
}
f.push(`[${vl}]fade=t=in:st=0:d=${fadeIn},fade=t=out:st=${(total - fadeOut).toFixed(6)}:d=${fadeOut}[vout]`);
f.push(`[${al}]afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${(total - fadeOut).toFixed(6)}:d=${fadeOut}[aout]`);
const filter = f.join(';');

const common = ['-hide_banner', '-y', '-stats', '-loglevel', 'info'];
const mapArgs = ['-map', '[vout]', '-map', '[aout]', '-t', total.toFixed(6), '-r', String(fps)];
const audioArgs = ['-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2'];
const nv = ['-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '17', '-b:v', '90M', '-maxrate', '140M', '-bufsize', '200M', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
const sw = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
const tail = ['-movflags', '+faststart', output];

let used = 'h264_nvenc';
let r = await run('ffmpeg', [...common, ...inputs, '-filter_complex', filter, ...mapArgs, ...nv, ...audioArgs, ...tail]);
if (r.code !== 0) {
  console.warn('\nh264_nvenc failed, falling back to libx264');
  used = 'libx264';
  r = await run('ffmpeg', [...common, ...inputs, '-filter_complex', filter, ...mapArgs, ...sw, ...audioArgs, ...tail]);
  if (r.code !== 0) { console.error('encode failed'); process.exit(1); }
}

// 1080p preview
const preview = output.replace(/\.mp4$/i, '') + '_1080p.mp4';
const pv = (enc) => [...common, '-i', output, '-vf', 'scale=1920:1080:flags=lanczos', ...enc, '-c:a', 'copy', '-movflags', '+faststart', preview];
let pr = await run('ffmpeg', pv(used === 'h264_nvenc'
  ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '20M', '-maxrate', '30M', '-bufsize', '40M', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv']
  : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv']));
if (pr.code !== 0) pr = await run('ffmpeg', pv(['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv']));

// ffprobe
const pb = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,bit_rate:format=duration,bit_rate', '-of', 'json', output], { quiet: true });
const j = JSON.parse(pb.out);
const v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio');
console.log(`\nencoder: ${used}`);
console.log(`output: ${output}`);
console.log(`duration ${Number(j.format.duration).toFixed(3)} s (expected ${total.toFixed(3)}), ${v.width}x${v.height} @ ${v.avg_frame_rate}, bitrate ${(j.format.bit_rate / 1e6).toFixed(1)} Mb/s, video ${v.codec_name}, audio ${a ? a.codec_name : 'none'}`);
if (pr.code === 0) console.log(`preview: ${preview}`);
