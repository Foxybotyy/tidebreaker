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
// ---- action trailer (v2): staged takes, short shots, slow motion, close hits
// stage: {do:'stage', f | ramp+before, lane, speed, boost, rivals:[{along, lane, speed}]}
// strike: torpedo locked on the rival best placed in frame; blast: in-frame rival blown up
// slowmo: {scale, in, hold, out} (video seconds); punch: {fov, shake}
const PACK = (a) => a.map(([along, lane, speed]) => ({ along, lane, speed }));
window.__plans.canyonX = [
  // A: cold open, ramp jump in slow motion
  { type: 'chase', dur: 1.5, back: 6.5, up: 1.0, lookAhead: 8, fov: 56, fovTo: 62, rollFollow: 0.4,
    ev: [{ at: 0, do: 'stage', ramp: 0, before: 92, speed: 42, settle: 0.3, rivals: PACK([[22, -6, 36], [34, 6, 36], [-14, 5, 40], [-24, -5, 40]]) },
         { at: 0.25, do: 'boost', time: 3.5, power: 1 }, { at: 0.25, do: 'punch', fov: 7, shake: 0.5 }] },
  { type: 'tracking', dur: 2.7, side: 10, up: 1.4, fov: 54, drift: { from: { back: 2, side: 10, up: 1.2 }, to: { back: -3, side: 9, up: 3.0 } } },
  { type: 'front', dur: 1.6, ahead: 11, up: 0.9, approach: 3, fov: 50, ev: [{ at: 0.05, do: 'punch', fov: 4, shake: 0.9 }] },
  // B: torpedo into the rival right ahead
  { type: 'chase', dur: 1.4, back: 6.5, side: 1.2, up: 1.1, lookAhead: 12, fov: 54,
    ev: [{ at: 0, do: 'stage', f: 0.205, lane: 0, speed: 40, settle: 0.3, rivals: PACK([[30, 2, 32], [16, -7, 35], [-12, 6, 38]]) },
         { at: 0.75, do: 'strike', min: 8, max: 80, dist: 30 }] },
  { type: 'chase', dur: 2.6, back: 8, up: 1.7, lookAhead: 14, fov: 50, rollFollow: 0.3 },
  { type: 'tracking', dur: 1.7, side: 8, up: 1.0, fov: 48, drift: { from: { back: -1, side: 8, up: 1.0 }, to: { back: 3, side: 7, up: 1.4 } } },
  // C: through the pack on nitro, mine dropped on the boat behind
  { type: 'chase', dur: 2.1, back: 5.5, up: 0.85, lookAhead: 10, fov: 62, rollFollow: 0.5,
    ev: [{ at: 0, do: 'stage', f: 0.3, lane: 0, speed: 44, boost: 4, power: 1, settle: 0.3,
           rivals: PACK([[16, -4, 29], [27, 4, 29], [40, -2, 30], [52, 5, 30], [63, -5, 31]]) },
         { at: 0.1, do: 'punch', fov: 6, shake: 0.4 }] },
  { type: 'tracking', dur: 1.5, side: 6.5, up: 0.8, fov: 52 },
  { type: 'orbit', dur: 1.9, radius: 7, up: 1.6, startDeg: 200, endDeg: 320, fov: 52,
    ev: [{ at: 0.2, do: 'slowmo', scale: 0.3, in: 0.15, hold: 1.1, out: 0.3 }] },
  { type: 'front', dur: 2.5, ahead: 13, up: 2.0, approach: 1, fov: 54,
    ev: [{ at: 0, do: 'stage', f: 0.36, lane: 0, speed: 38, settle: 0.2, rivals: PACK([[-20, 0, 44], [-30, 3, 42]]) }, { at: 0.5, do: 'mine', arm: 0.05, trap: true }] },
  // D: canyon hairpin, drift and spray, then a blast in frame
  { type: 'drone', dur: 2.2, from: { back: 26, up: 30 }, to: { back: 14, up: 12 }, fov: 52,
    ev: [{ at: 0, do: 'stage', f: 0.405, lane: 0, speed: 44, settle: 0.3, rivals: PACK([[-14, 5, 44], [-26, -4, 44], [30, 3, 36]]) }] },
  { type: 'tracking', dur: 1.8, side: 7.5, up: 0.9, fov: 48 },
  { type: 'chase', dur: 2.4, back: 7.5, up: 1.4, lookAhead: 12, fov: 52,
    ev: [{ at: 0.3, do: 'strike', min: 8, max: 90, dist: 35 }, { at: 0.55, do: 'boost', time: 2.5 }] },
  // E: canyon finale
  { type: 'exhaust', dur: 1.5, back: 6.2, side: -1.8, up: 1.2, fov: 50,
    ev: [{ at: 0, do: 'stage', f: 0.86, lane: 0, speed: 42, settle: 0.3, rivals: PACK([[24, -5, 34], [36, 5, 34], [-12, 4, 42]]) },
         { at: 0.2, do: 'boost', time: 3.5, power: 1 }, { at: 0.2, do: 'punch', fov: 8, shake: 0.6 }] },
  { type: 'flyby', dur: 2.4, lead: 1.1, side: -7, up: 0.8, fov: 42,
    ev: [{ at: 0.8, do: 'blast', min: 28, max: 80, dist: 40, scale: 1.3 }] },
];

window.__plans.lagoonX = [
  // F: twin ramps, side by side
  { type: 'chase', dur: 1.6, back: 9, up: 1.4, lookAhead: 10, fov: 54, side: 4,
    ev: [{ at: 0, do: 'stage', ramp: 0, before: 88, speed: 42, settle: 0.3, rivals: PACK([[0, 9, 42], [-18, 0, 40], [-30, 6, 40]]) },
         { at: 0.3, do: 'boost', time: 3, power: 1 }] },
  { type: 'tracking', dur: 2.6, side: -10, up: 1.4, fov: 54, drift: { from: { back: 2, side: -10, up: 1.2 }, to: { back: -3, side: -9, up: 3.0 } } },
  // G: big ramp, launched over the lagoon
  { type: 'chase', dur: 1.4, back: 6, up: 0.9, lookAhead: 8, fov: 60, rollFollow: 0.4,
    ev: [{ at: 0, do: 'stage', ramp: 2, before: 75, speed: 44, boost: 3, power: 1, settle: 0.3, rivals: PACK([[-16, 5, 44], [-28, -5, 44]]) },
         { at: 0.1, do: 'punch', fov: 7, shake: 0.5 }] },
  { type: 'orbit', dur: 2.8, radius: 9, up: 1.2, startDeg: 110, endDeg: 30, fov: 50 },
  // H: drift through the bend, torpedo the leader
  { type: 'drone', dur: 2.0, from: { back: 22, up: 24 }, to: { back: 12, up: 8 }, fov: 52,
    ev: [{ at: 0, do: 'stage', f: 0.6, lane: 0, speed: 44, settle: 0.3, rivals: PACK([[34, -2, 33], [16, 7, 37], [-14, -5, 44]]) }] },
  { type: 'tracking', dur: 1.6, side: -8, up: 0.8, fov: 48 },
  { type: 'chase', dur: 2.4, back: 8, up: 1.6, lookAhead: 14, fov: 52, ev: [{ at: 0.2, do: 'strike', min: 8, max: 90, dist: 30 }] },
  // I: last pass and pull out over the resort
  { type: 'front', dur: 1.8, ahead: 12, up: 0.9, approach: 3, fov: 50,
    ev: [{ at: 0, do: 'stage', f: 0.75, lane: 0, speed: 44, boost: 3, power: 1, settle: 0.3, rivals: PACK([[30, -5, 30], [45, 5, 30]]) }] },
  { type: 'flyby', dur: 2.0, lead: 1.0, side: 6, up: 0.6, fov: 44, ev: [{ at: 0.7, do: 'blast', min: 15, max: 220, dist: 60, frame: 0.95, scale: 1.4 }] },
  { type: 'drone', dur: 4.5, from: { back: 12, up: 5 }, to: { back: 46, up: 38 }, fov: 52, ease: 'smooth' },
];
window.__plans.canyonX.autoSlow = window.__plans.lagoonX.autoSlow = {
  jump: { scale: 0.25, in: 0.15, hold: 1.1, out: 0.45, gap: 2 },
  hit: { scale: 0.25, in: 0.08, hold: 1.0, out: 0.4, gap: 2 },
};
window.__flatten = (shots) => { const ev = []; let t = 0; for (const s of shots) { for (const e of s.ev || []) ev.push({ ...e, t: t + e.at }); t += s.dur; } return { ev, total: t }; };

// capture driver: run in the background, poll window.__job
window.__capture = async ({ map, plan, seed = 7, w = 3840, h = 2160, every = 1, seg, pre = 6.5, quality = 0.94, port = 5200, maxFrames = 1e9 }) => {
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
    const shots = window.__plans[plan || map];
    const { ev, total } = window.__flatten(shots);
    job.total = Math.round(total * 60);
    const C = __game.cine;
    C.begin({ director: dir, shots, events: ev, w, h, autoSlow: shots.autoSlow || null });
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
