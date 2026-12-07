// Trailer capture driver (load in the game page: await import('/tools/capture/driver.js'))
// shot plans: each shot may carry ev:[{at, do, ...}] (seconds into the shot)
window.__plans = {
  canyon: [
    { type: 'reveal', dur: 4.2, back: 12, up: 2.2, fromPitch: 50, to: { back: 9, up: 2.0 } },
    { type: 'chase', dur: 4.0, back: 8, up: 1.8, fov: 48, rollFollow: 0.35, ev: [{ at: 0.5, do: 'boom', ahead: 210, side: 6, scale: 1.6 }] },
    { type: 'exhaust', dur: 3.2, fov: 46, ev: [{ at: 0.2, do: 'boost', time: 3.2 }] },
    { type: 'front', dur: 3.6, ahead: 16, up: 1.8, approach: 2.5, fov: 44, ev: [{ at: 0.9, do: 'boom', ahead: -70, side: 9, scale: 1.5 }] },
    { type: 'flyby', dur: 3.2, side: 7, lead: 2.2, up: 0.9, fov: 42, zoom: 1.15 },
    { type: 'tracking', dur: 4.2, side: -6.5, up: 1.1, drift: { from: { back: -2, side: -6.5, up: 1.0 }, to: { back: 2, side: -5.5, up: 1.6 } }, fov: 46, ev: [{ at: 1.0, do: 'hitRival', dist: 45, min: 25, max: 110 }] },
    { type: 'drone', dur: 4.8, from: { back: 34, up: 40 }, to: { back: 18, up: 18 }, fov: 50 },
    { type: 'chase', dur: 4.2, back: 9, up: 1.6, fov: 44, ev: [{ at: 0.3, do: 'boom', ahead: 200, side: -6, scale: 1.7 }, { at: 2.2, do: 'hitRival', dist: 130, min: 95, max: 220 }] },
    { type: 'orbit', dur: 3.8, radius: 8, up: 3.2, startDeg: 150, endDeg: 40, fov: 46 },
    { type: 'chase', dur: 3.0, back: 6, up: 1.1, side: -1.2, fov: 44, rollFollow: 0.4, ev: [{ at: 0.1, do: 'boost', time: 3.0 }] },
    { type: 'tracking', dur: 3.4, side: 6, up: 0.8, fov: 40, ev: [{ at: 0.8, do: 'hitRival', dist: 50, max: 120 }] },
    { type: 'flyby', dur: 3.2, side: -8, lead: 1.7, up: 1.4, fov: 46, ev: [{ at: 0.4, do: 'boom', ahead: -45, side: -14, scale: 1.4 }] },
  ],
  lagoon: [
    { type: 'drone', dur: 5.5, style: 'orbit', r: 45, h: 30, startDeg: -40, orbitDeg: 80, fov: 52 },
    { type: 'tracking', dur: 4.2, side: 7, up: 1.0, fov: 44, ev: [{ at: 1.0, do: 'boom', ahead: 110, side: -25, scale: 1.4 }] },
    { type: 'front', dur: 3.6, ahead: 15, up: 1.2, approach: 2.2, fov: 44 },
    { type: 'exhaust', dur: 3.2, fov: 45, ev: [{ at: 0.2, do: 'boost', time: 3.2 }] },
    { type: 'flyby', dur: 3.4, side: 9, lead: 2.4, up: 1.0, fov: 40, zoom: 1.12 },
    { type: 'chase', dur: 4.4, back: 9, up: 1.8, fov: 46, ev: [{ at: 0.8, do: 'hitRival', dist: 55, max: 180 }] },
    { type: 'orbit', dur: 4.0, radius: 9, up: 1.6, startDeg: 200, endDeg: 330, fov: 46, ev: [{ at: 0.5, do: 'boost', time: 3.0 }] },
    { type: 'tracking', dur: 3.2, side: -7, up: 0.9, fov: 42, ev: [{ at: 0.6, do: 'boom', ahead: 70, side: 22, scale: 1.2 }] },
    { type: 'drone', dur: 6.0, from: { back: 14, up: 6 }, to: { back: 40, up: 34 }, fov: 50 },
  ],
};
window.__flatten = (shots) => { const ev = []; let t = 0; for (const s of shots) { for (const e of s.ev || []) ev.push({ ...e, t: t + e.at }); t += s.dur; } return { ev, total: t }; };

// capture driver: run in the background, poll window.__job
window.__capture = async ({ map, seed = 7, w = 3840, h = 2160, every = 1, seg, pre = 6.5, quality = 0.94, port = 5200, maxFrames = 1e9 }) => {
  const job = window.__job = { phase: 'setup', frame: 0, sent: 0, err: null, t0: performance.now() };
  try {
    const q = (s) => document.querySelector(s);
    for (let i = 0; i < 200 && !q('#start'); i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 1000));
    q('#mode [data-v=single]')?.click();
    q('.boatcard[data-v=razor]')?.click();
    q('.mapcard[data-v=' + map + ']')?.click();
    for (let i = 0; i < 300 && __game.level?.id !== map; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 1500));
    __game.cine.seed(seed);
    q('#start')?.click();
    for (let i = 0; i < 300 && __game.state !== 'countdown' && __game.state !== 'racing'; i++) await new Promise((r) => setTimeout(r, 100));
    __game.autopilot(1, false);
    const { createDirector } = await import('/src/render/cinema.js');
    const dir = createDirector();
    const shots = window.__plans[map];
    const { ev, total } = window.__flatten(shots);
    job.total = Math.round(total * 60);
    const C = __game.cine;
    C.begin({ director: dir, shots, events: ev, w, h });
    job.phase = 'preroll';
    C.preroll(pre);
    C.startRecording();
    job.phase = 'record';
    const pending = new Set();
    let idx = 0;
    while (job.frame < maxFrames) {
      const r = C.step();
      if (r.done) break;
      if (r.frame % every === 0) {
        const i = idx++;
        const blob = await new Promise((res) => C.canvas.toBlob(res, 'image/jpeg', quality));
        const p = fetch(`http://127.0.0.1:${port}/frame?seg=${seg}&i=${i}`, { method: 'POST', body: blob }).then(() => { job.sent++; pending.delete(p); });
        pending.add(p);
        while (pending.size >= 4) await Promise.race(pending);
      }
      job.frame++;
    }
    await Promise.all(pending);
    await fetch(`http://127.0.0.1:${port}/telemetry?seg=${seg}`, { method: 'POST', body: JSON.stringify(C.telemetry) });
    job.phase = 'done';
  } catch (e) { job.err = String(e && e.stack || e); job.phase = 'error'; }
  job.secs = (performance.now() - job.t0) / 1000;
};
'ok';
