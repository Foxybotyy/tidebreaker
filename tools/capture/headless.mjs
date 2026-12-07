// Render a trailer segment in a headless Chrome (GPU, never throttled), driven over CDP.
//   node tools/capture/headless.mjs <map> <seg> [w=3840] [h=2160] [every=1] [seed=7] [plan=map]
// Needs the vite dev server on 127.0.0.1:5174 and tools/capture/server.mjs on :5200.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [map = 'canyon', seg = map, w = '3840', h = '2160', every = '1', seed = '7', plan = ''] = process.argv.slice(2);
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const PORT = 9333;
const profile = mkdtempSync(join(tmpdir(), 'tb-cap-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, id = 0;
const pending = new Map();
function send(method, params = {}) {
  const i = ++id;
  ws.send(JSON.stringify({ id: i, method, params }));
  return new Promise((res, rej) => pending.set(i, { res, rej }));
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
  return r.result.value;
}

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(300);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch {}
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    if (m.method === 'Runtime.exceptionThrown') console.log('page exception:', m.params.exceptionDetails?.exception?.description?.slice(0, 300));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:5174/?seed=${seed}&cap=${Date.now()}` });
  for (let i = 0; i < 120; i++) { await sleep(500); try { if (await evaluate('!!(window.__game && document.querySelector("#start"))')) break; } catch {} }
  console.log('gpu:', await evaluate(`(() => { const gl = __game.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; })()`));
  await evaluate(`import('/tools/capture/driver.js?v=${Date.now()}').then(() => { window.__capture({ map: '${map}', plan: '${plan}' || undefined, seg: '${seg}', w: ${+w}, h: ${+h}, every: ${+every}, seed: ${+seed}, quality: 0.94 }); return 1; })`);
  const t0 = Date.now();
  let last = '';
  for (;;) {
    await sleep(5000);
    const j = await evaluate('JSON.stringify(window.__job || {})');
    const job = JSON.parse(j || '{}');
    const line = `${job.phase} ${job.frame}/${job.total} sent ${job.sent}  ${((Date.now() - t0) / 1000).toFixed(0)}s`;
    if (line !== last) console.log(line);
    last = line;
    if (job.phase === 'done' || job.phase === 'error') { if (job.err) console.log(job.err); break; }
  }
} catch (e) {
  console.error('capture failed:', e);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  chrome.kill();
  await sleep(1000);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
