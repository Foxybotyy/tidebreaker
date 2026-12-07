// Keyboard + gamepad input mapped to boat controls.
export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set(); // edge-triggered this frame
    this.steer = 0;
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.padPrev = {};
  }

  down(...codes) { return codes.some((c) => this.keys.has(c)); }
  hit(...codes) { return codes.some((c) => this.pressed.has(c)); }

  // returns {throttle, steer, trim, airPitch, item, respawn, camera, pause}
  read(dt) {
    let throttle = (this.down('KeyW', 'ArrowUp') ? 1 : 0) - (this.down('KeyS', 'ArrowDown') ? 1 : 0);
    const steerTarget = (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0);
    // keyboard steering eases in for finer control, snaps back fast
    const rate = steerTarget === 0 || Math.sign(steerTarget) !== Math.sign(this.steer) ? 9 : 4.5;
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, steerTarget - this.steer));
    let steer = this.steer;
    let trim = (this.down('KeyE') ? 1 : 0) - (this.down('KeyQ') ? 1 : 0);
    let item = this.hit('Space', 'ShiftLeft', 'ShiftRight');
    let respawn = this.hit('KeyR');
    let camera = this.hit('KeyC');
    let pause = this.hit('Escape', 'KeyP');
    let mute = this.hit('KeyM');

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax = gp.axes[0] || 0;
      if (Math.abs(ax) > 0.12) steer = ax;
      const rt = gp.buttons[7]?.value || 0, lt = gp.buttons[6]?.value || 0;
      if (rt > 0.05 || lt > 0.05) throttle = rt - lt;
      if (gp.buttons[5]?.pressed) trim = 1;
      if (gp.buttons[4]?.pressed) trim = -1;
      const edge = (i) => { const p = !!gp.buttons[i]?.pressed; const was = this.padPrev[gp.index + ':' + i]; this.padPrev[gp.index + ':' + i] = p; return p && !was; };
      if (edge(0) || edge(2)) item = true;
      if (edge(3)) respawn = true;
      if (edge(8)) camera = true;
      if (edge(9)) pause = true;
      break;
    }
    this.pressed.clear();
    return { throttle, steer, trim, airPitch: trim, item, respawn, camera, pause, mute };
  }
}
