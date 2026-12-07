// Usage: node tools/capture/encode.mjs <plan.json>   (plan paths relative to tools/capture/)
//
// Plan schema (all optional unless marked):
//  fps          60
//  output       "out/Tidebreaker_Cinematic_4K.mp4"  (previewOnly: exact path of the 1080p file; default out/preview_1080p.mp4)
//  segments[]   (required) { name, audio?, in?, out?, join?, fade? }
//      name   -> reads out/<name>/frames/%06d.jpg|png
//      audio  -> wav path (relative to tools/capture) for this segment (ignored if plan.master); none = silence
//      in/out -> trim in seconds within the segment (default 0 .. whole); frame-exact (rounded to fps)
//      join   -> how THIS segment is joined to the PREVIOUS one: 'cut' | 'fade' | 'dip'  (ignored on segment 0)
//                default = plan.join, which defaults to 'fade' (back-compat)
//      fade   -> duration (s) for 'fade' (default plan.crossfade ?? 1.0) or 'dip' (default plan.dip ?? 0.3)
//  join         default join type ('fade')
//  crossfade    default fade duration (1.0)
//  dip          default dip duration (0.3)
//  fadeIn / fadeOut   global fade from/to black (0.8 / 1.5; 0 disables)
//  master       wav for the whole soundtrack (replaces per-segment audio; padded/trimmed to timeline)
//  previewOnly  true -> render only a 1080p preview (fast)
//  scale        [w,h] or "WxH" target size (default 3840x2160; previewOnly always 1920x1080 unless scale given)
//  keepSize     true -> no resizing, output at the first frame's native size
//  declickMs    audio declick at hard cuts (default 4)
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
const defJoin = plan.join || 'fade';
const defCf = plan.crossfade ?? 1.0, defDip = plan.dip ?? 0.3;
const fadeIn = plan.fadeIn ?? 0.8, fadeOut = plan.fadeOut ?? 1.5;
const declick = (plan.declickMs ?? 4) / 1000;
const previewOnly = !!plan.previewOnly;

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

// ---- gather segments (frame-based) ----
const segs = plan.segments.map((s, k) => {
  const dir = rel(`out/${s.name}/frames`);
  if (!fs.existsSync(dir)) throw new Error(`missing frames dir ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => /^\d{6}\.(jpg|png)$/.test(f)).sort();
  if (!files.length) throw new Error(`no frames in ${dir}`);
  const ext = files[0].split('.').pop();
  if (files.some((f) => !f.endsWith('.' + ext))) throw new Error(`mixed jpg/png in ${dir}`);
  const first = parseInt(files[0], 10), last = parseInt(files[files.length - 1], 10);
  if (last - first !== files.length - 1) console.warn(`WARNING ${s.name}: frame numbering gap (first ${first}, last ${last}, count ${files.length})`);
  let inF = Math.round((s.in ?? 0) * fps);
  let outF = s.out != null ? Math.round(s.out * fps) : files.length;
  if (outF > files.length) { console.warn(`WARNING seg ${k} ${s.name}: out beyond end, clamped to ${files.length / fps}s`); outF = files.length; }
  if (inF < 0 || inF >= outF) throw new Error(`seg ${k} ${s.name}: bad in/out (${inF}..${outF} frames)`);
  const audio = s.audio ? rel(s.audio) : null;
  const join = k === 0 ? null : (s.join ?? defJoin);
  if (join && !['cut', 'fade', 'dip'].includes(join)) throw new Error(`seg ${k}: bad join '${join}'`);
  const fade = join === 'fade' ? (s.fade ?? defCf) : join === 'dip' ? (s.fade ?? defDip) : 0;
  return {
    ...s, dir, ext, first, inF, outF, n: outF - inF, dur: (outF - inF) / fps, join,
    fadeF: Math.round(fade * fps),
    audio: audio && fs.existsSync(audio) ? audio : null,
    firstFile: path.join(dir, files[0]),
  };
});
const master = plan.master ? rel(plan.master) : null;
if (master && !fs.existsSync(master)) throw new Error(`master audio missing: ${master}`);

// ---- target size ----
let W = 3840, H = 2160;
if (plan.scale) {
  const sc = Array.isArray(plan.scale) ? plan.scale : String(plan.scale).split(/[x:]/).map(Number);
  [W, H] = sc;
} else if (previewOnly) { W = 1920; H = 1080; }
if (plan.keepSize) {
  const pr = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', segs[0].firstFile], { quiet: true });
  [W, H] = pr.out.trim().split(',').map(Number);
}
W -= W % 2; H -= H % 2;

// ---- timeline in frames ----
const runs = []; // arrays of segment indices joined by hard cut / dip
segs.forEach((s, k) => { if (k === 0 || s.join === 'fade') runs.push([k]); else runs[runs.length - 1].push(k); });
const runLen = runs.map((r) => r.reduce((a, k) => a + segs[k].n, 0));
for (let j = 1; j < runs.length; j++) {
  const cf = segs[runs[j][0]].fadeF;
  if (cf < 1 || cf > Math.min(runLen[j], runLen.slice(0, j).reduce((a, b) => a + b, 0)) ) throw new Error(`bad fade length at run ${j}`);
}
const totalF = runLen.reduce((a, b) => a + b, 0) - runs.slice(1).reduce((a, r) => a + segs[r[0]].fadeF, 0);
const total = totalF / fps;
segs.forEach((s, k) => console.log(`seg ${k} ${s.name} [${(s.inF / fps).toFixed(3)}..${(s.outF / fps).toFixed(3)}] ${s.n}f ${s.dur.toFixed(3)}s join=${s.join ?? '-'}${s.fadeF ? ' ' + (s.fadeF / fps).toFixed(3) + 's' : ''} audio=${master ? 'master' : s.audio ? 'yes' : 'SILENCE'}`));
console.log(`output ${W}x${H}@${fps}; expected total ${totalF} frames = ${total.toFixed(4)} s`);

// ---- inputs ----
const inputs = [];
let idx = 0;
segs.forEach((s) => {
  s.vi = idx++;
  inputs.push('-framerate', String(fps), '-start_number', String(s.first + s.inF), '-t', s.dur.toFixed(6), '-i', path.join(s.dir, `%06d.${s.ext}`));
  if (!master) {
    s.ai = idx++;
    if (s.audio) inputs.push('-ss', (s.inF / fps).toFixed(6), '-t', s.dur.toFixed(6), '-i', s.audio);
    else inputs.push('-f', 'lavfi', '-t', s.dur.toFixed(6), '-i', 'anullsrc=r=48000:cl=stereo');
  }
});
let masterIdx = -1;
if (master) { masterIdx = idx++; inputs.push('-i', master); }

// ---- filter graph ----
const f = [];
const T = (x) => x.toFixed(6);
segs.forEach((s, k) => {
  const nextJoin = k + 1 < segs.length ? segs[k + 1].join : null;
  let v = `[${s.vi}:v]scale=${W}:${H}:flags=lanczos:in_range=pc:out_range=tv,setsar=1,fps=${fps},format=yuv420p,trim=end_frame=${s.n},setpts=PTS-STARTPTS`;
  const hIn = s.join === 'dip' ? s.fadeF / 2 : 0;
  const hOut = nextJoin === 'dip' ? segs[k + 1].fadeF / 2 : 0;
  if (hIn) v += `,fade=t=in:st=0:d=${T(hIn / fps)}`;
  if (hOut) v += `,fade=t=out:st=${T(s.dur - hOut / fps)}:d=${T(hOut / fps)}`;
  f.push(`${v}[v${k}]`);
  if (!master) {
    let a = `[${s.ai}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${T(s.dur)},asetpts=PTS-STARTPTS`;
    if (hIn) a += `,afade=t=in:st=0:d=${T(hIn / fps)}`;
    if (hOut) a += `,afade=t=out:st=${T(s.dur - hOut / fps)}:d=${T(hOut / fps)}`;
    if (s.join === 'cut') a += `,afade=t=in:st=0:d=${declick}`;
    if (nextJoin === 'cut') a += `,afade=t=out:st=${T(s.dur - declick)}:d=${declick}`;
    f.push(`${a}[a${k}]`);
  }
});
// concat each run
const rv = [], ra = [];
runs.forEach((r, j) => {
  if (r.length === 1) { rv.push(`v${r[0]}`); ra.push(`a${r[0]}`); return; }
  const ins = r.map((k) => (master ? `[v${k}]` : `[v${k}][a${k}]`)).join('');
  f.push(`${ins}concat=n=${r.length}:v=1:a=${master ? 0 : 1}${master ? `[rv${j}]` : `[rv${j}][ra${j}]`}`);
  rv.push(`rv${j}`); ra.push(`ra${j}`);
});
// xfade between runs
let vl = rv[0], al = ra[0], len = runLen[0];
for (let j = 1; j < runs.length; j++) {
  const cf = segs[runs[j][0]].fadeF;
  f.push(`[${vl}][${rv[j]}]xfade=transition=fade:duration=${T(cf / fps)}:offset=${T((len - cf) / fps)}[vx${j}]`);
  if (!master) f.push(`[${al}][${ra[j]}]acrossfade=d=${T(cf / fps)}:c1=tri:c2=tri[ax${j}]`);
  vl = `vx${j}`; al = `ax${j}`; len += runLen[j] - cf;
}
let vend = `[${vl}]`;
if (fadeIn > 0) vend += `fade=t=in:st=0:d=${fadeIn}`;
if (fadeOut > 0) vend += `${fadeIn > 0 ? ',' : ''}fade=t=out:st=${T(total - fadeOut)}:d=${fadeOut}`;
f.push(fadeIn > 0 || fadeOut > 0 ? `${vend}[vout]` : `[${vl}]null[vout]`);
let aend = master ? `[${masterIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${T(total)},asetpts=PTS-STARTPTS` : `[${al}]anull`;
if (fadeIn > 0) aend += `,afade=t=in:st=0:d=${fadeIn}`;
if (fadeOut > 0) aend += `,afade=t=out:st=${T(total - fadeOut)}:d=${fadeOut}`;
// plan.gainDb: final trim so the AAC encode keeps true peak under 0 dBFS
if (plan.gainDb) aend += `,volume=${plan.gainDb}dB`;
f.push(`${aend}[aout]`);
const filter = f.join(';');

const common = ['-hide_banner', '-y', '-stats', '-loglevel', 'info'];
const mapArgs = ['-map', '[vout]', '-map', '[aout]', '-frames:v', String(totalF), '-t', T(total), '-fps_mode', 'cfr', '-r', String(fps)];
const audioArgs = ['-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2'];
const nv = ['-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '17', '-b:v', '90M', '-maxrate', '140M', '-bufsize', '200M', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
const sw = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
const nvPrev = ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '20M', '-maxrate', '30M', '-bufsize', '40M', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
const swPrev = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];

let output;
if (previewOnly) output = rel(plan.output || 'out/preview_1080p.mp4');
else output = rel(plan.output || 'out/Tidebreaker_Cinematic_4K.mp4');
fs.mkdirSync(path.dirname(output), { recursive: true });
const tail = ['-movflags', '+faststart', output];

let used = 'h264_nvenc';
const [encA, encB] = previewOnly ? [nvPrev, swPrev] : [nv, sw];
let r = await run('ffmpeg', [...common, ...inputs, '-filter_complex', filter, ...mapArgs, ...encA, ...(previewOnly ? ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2'] : audioArgs), ...tail]);
if (r.code !== 0) {
  console.warn('\nh264_nvenc failed, falling back to libx264');
  used = 'libx264';
  r = await run('ffmpeg', [...common, ...inputs, '-filter_complex', filter, ...mapArgs, ...encB, ...audioArgs, ...tail]);
  if (r.code !== 0) { console.error('encode failed'); process.exit(1); }
}

// 1080p preview (full renders only)
let pr = { code: 1 }, preview = null;
if (!previewOnly) {
  preview = output.replace(/\.mp4$/i, '') + '_1080p.mp4';
  const pv = (enc) => [...common, '-i', output, '-vf', 'scale=1920:1080:flags=lanczos', ...enc, '-c:a', 'copy', '-movflags', '+faststart', preview];
  pr = await run('ffmpeg', pv(used === 'h264_nvenc' ? nvPrev : swPrev));
  if (pr.code !== 0) pr = await run('ffmpeg', pv(swPrev));
}

// ---- ffprobe stats + sync check ----
const pb = await run('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate,duration,nb_read_packets,bit_rate:format=duration,bit_rate', '-of', 'json', output], { quiet: true });
const j = JSON.parse(pb.out);
const v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio');
console.log(`\nencoder: ${used}`);
console.log(`output: ${output}`);
console.log(`container ${Number(j.format.duration).toFixed(3)} s | video ${v.duration}s ${v.nb_read_packets} frames (expected ${totalF}) | audio ${a ? a.duration + 's' : 'none'} | expected ${total.toFixed(3)} s`);
console.log(`${v.width}x${v.height} @ ${v.avg_frame_rate}, ${(j.format.bit_rate / 1e6).toFixed(1)} Mb/s, ${v.codec_name}/${a ? a.codec_name : 'none'}`);
if (pr.code === 0) console.log(`preview: ${preview}`);
