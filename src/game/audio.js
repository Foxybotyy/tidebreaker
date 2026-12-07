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
    this.master.connect(ctx.destination);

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
    this.engFilter.connect(am).connect(this.engGain).connect(this.master);
    [this.osc1, this.osc2, this.osc3, this.lfo].forEach((o) => o.start());

    // water rush: filtered noise
    const noise = this.noiseBuffer(2);
    this.water = ctx.createBufferSource(); this.water.buffer = noise; this.water.loop = true;
    this.waterFilter = ctx.createBiquadFilter(); this.waterFilter.type = 'bandpass'; this.waterFilter.frequency.value = 900; this.waterFilter.Q.value = 0.6;
    this.waterGain = ctx.createGain(); this.waterGain.gain.value = 0;
    this.water.connect(this.waterFilter).connect(this.waterGain).connect(this.master);
    this.water.start();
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
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(dur);
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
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
