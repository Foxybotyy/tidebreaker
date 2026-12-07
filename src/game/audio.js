// Fully synthesized audio (no asset files yet): engine, water rush, SFX.
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    // glue compressor: engine, water and explosions sit together without clipping
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18; this.comp.knee.value = 12; this.comp.ratio.value = 4;
    this.comp.attack.value = 0.006; this.comp.release.value = 0.25;
    this.master.connect(this.comp).connect(ctx.destination);
    this.slapAt = 0;

    // engine: detuned saws through a lowpass, with a little "chop" LFO
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 600; this.engFilter.Q.value = 4;
    this.osc1 = ctx.createOscillator(); this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator(); this.osc2.type = 'square';
    this.osc3 = ctx.createOscillator(); this.osc3.type = 'sawtooth';
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const g3 = ctx.createGain(); g3.gain.value = 0.5;
    this.osc1.connect(this.engFilter); this.osc2.connect(g2).connect(this.engFilter); this.osc3.connect(g3).connect(this.engFilter);
    this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 22;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.25;
    const am = ctx.createGain(); am.gain.value = 0.75;
    this.lfo.connect(lfoGain).connect(am.gain);
    // soft clip for outboard grit
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 511.5) - 1; curve[i] = Math.tanh(x * 2.6); }
    shaper.curve = curve; shaper.oversample = '2x';
    this.engFilter.connect(am).connect(shaper).connect(this.engGain).connect(this.master);
    // sub rumble felt more than heard
    this.sub = ctx.createOscillator(); this.sub.type = 'sine';
    this.subGain = ctx.createGain(); this.subGain.gain.value = 0;
    this.sub.connect(this.subGain).connect(this.master);
    [this.osc1, this.osc2, this.osc3, this.lfo, this.sub].forEach((o) => o.start());

    // water rush: filtered noise
    const noise = this.noiseBuffer(2);
    this.water = ctx.createBufferSource(); this.water.buffer = noise; this.water.loop = true;
    this.waterFilter = ctx.createBiquadFilter(); this.waterFilter.type = 'bandpass'; this.waterFilter.frequency.value = 900; this.waterFilter.Q.value = 0.6;
    this.waterGain = ctx.createGain(); this.waterGain.gain.value = 0;
    this.water.connect(this.waterFilter).connect(this.waterGain).connect(this.master);
    this.water.start();

    // spray hiss when the hull carves, and wind that builds with speed
    const loop = (filterType, freq, q) => {
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      src.playbackRate.value = 0.7 + Math.random() * 0.6;
      const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start();
      return { f, g };
    };
    this.hiss = loop('highpass', 3200, 0.5);
    this.wind = loop('lowpass', 400, 0.7);
  }

  noiseBuffer(sec) {
    const ctx = this.ctx;
    const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }

  update(boat, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const thr = Math.max(0, boat.controls.throttle);
    const speed = boat.speed;
    const revFree = boat.propInWater ? 0 : 1; // prop out of water = engine screams
    const rpm = 0.2 + 0.55 * Math.min(1, speed / 34) + 0.25 * thr + revFree * thr * 0.35 + (boat.boostTime > 0 ? 0.15 : 0);
    const f = 38 + rpm * 120;
    this.osc1.frequency.setTargetAtTime(f, t, 0.06);
    this.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.06);
    this.osc3.frequency.setTargetAtTime(f * 1.007, t, 0.06);
    this.lfo.frequency.setTargetAtTime(10 + rpm * 30, t, 0.1);
    this.engFilter.frequency.setTargetAtTime(300 + rpm * 1700, t, 0.08);
    this.engGain.gain.setTargetAtTime(active ? 0.05 + 0.1 * thr + 0.03 * rpm : 0.03, t, 0.1);
    const w = boat.wet > 0.05 ? Math.min(1, speed / 30) : 0;
    this.waterGain.gain.setTargetAtTime(w * 0.22, t, 0.1);
    this.waterFilter.frequency.setTargetAtTime(500 + speed * 40, t, 0.1);
    this.sub.frequency.setTargetAtTime(f * 0.25, t, 0.08);
    this.subGain.gain.setTargetAtTime(active ? 0.04 + 0.06 * thr : 0.0, t, 0.15);
    const yaw = Math.abs(boat.angVel?.y || 0);
    const carve = boat.wet > 0.3 ? Math.min(1, yaw * speed / 14) : 0;
    this.hiss.g.gain.setTargetAtTime(carve * 0.16, t, 0.08);
    this.hiss.f.frequency.setTargetAtTime(2400 + carve * 2500, t, 0.1);
    const ws = Math.min(1, speed / 45);
    this.wind.g.gain.setTargetAtTime(ws * ws * 0.12 + (boat.airTime > 0 ? 0.05 : 0), t, 0.2);
    this.wind.f.frequency.setTargetAtTime(250 + ws * 900, t, 0.2);
    // hull slapping across the chop: random thumps, faster and harder at speed
    if (active && boat.wet > 0.4 && speed > 8 && t > this.slapAt) {
      this.noiseBurst(0.09 + Math.random() * 0.08, 180 + Math.random() * 260, (0.05 + 0.12 * Math.min(1, speed / 40)) * (0.6 + Math.random() * 0.6));
      this.slapAt = t + (0.5 - 0.35 * Math.min(1, speed / 40)) * (0.5 + Math.random());
    }
  }

  beep(freq = 660, dur = 0.15, type = 'square', vol = 0.15) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  noiseBurst(dur, freq, vol, type = 'lowpass') {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!this.burstBuf) this.burstBuf = this.noiseBuffer(1.5);
    const src = ctx.createBufferSource(); src.buffer = this.burstBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * Math.max(0, 1.5 - dur), dur + 0.05);
  }

  sfx(name, vol = 1) {
    if (!this.ctx) return;
    switch (name) {
      case 'count': this.beep(520, 0.25, 'square', 0.12); break;
      case 'go': this.beep(1040, 0.5, 'square', 0.14); break;
      case 'pickup': [660, 880, 1320].forEach((f, i) => setTimeout(() => this.beep(f, 0.09, 'triangle', 0.12), i * 55)); break;
      case 'boost': this.noiseBurst(0.6, 1800, 0.25 * vol, 'bandpass'); this.beep(220, 0.4, 'sawtooth', 0.06); break;
      case 'explode': this.noiseBurst(1.2, 500, 0.6 * vol); this.beep(60, 0.6, 'sine', 0.3 * vol); break;
      case 'splash': this.noiseBurst(0.7, 1200, 0.3 * vol); break;
      case 'bump': this.noiseBurst(0.2, 300, 0.4 * vol); break;
      case 'fire': this.noiseBurst(0.35, 2500, 0.2, 'highpass'); this.beep(300, 0.3, 'sawtooth', 0.06); break;
      case 'shield': this.beep(880, 0.3, 'sine', 0.12); this.beep(1320, 0.4, 'sine', 0.08); break;
      case 'lap': [523, 659, 784].forEach((f, i) => setTimeout(() => this.beep(f, 0.14, 'triangle', 0.14), i * 90)); break;
      case 'finish': [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.beep(f, 0.2, 'triangle', 0.15), i * 120)); break;
      case 'warn': this.beep(300, 0.12, 'square', 0.1); break;
    }
  }
}
