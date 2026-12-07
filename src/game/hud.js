import { ITEMS } from './items.js';

const $ = (id) => document.getElementById(id);
const suffix = (n) => (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
export const fmtTime = (t) => {
  if (!isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};

export class HUD {
  constructor(world) {
    this.world = world;
    this.el = $('hud');
    this.msgTimer = 0;
    this.mm = $('minimap').getContext('2d');
    this.buildMinimap();
  }

  show(v) { this.el.classList.toggle('hidden', !v); }

  buildMinimap() {
    const w = this.world, tr = w.track;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (let i = 0; i < tr.count; i++) {
      minx = Math.min(minx, tr.x[i]); maxx = Math.max(maxx, tr.x[i]);
      minz = Math.min(minz, tr.z[i]); maxz = Math.max(maxz, tr.z[i]);
    }
    const pad = 50;
    minx -= pad; maxx += pad; minz -= pad; maxz += pad;
    const S = 240;
    const scale = (S - 16) / Math.max(maxx - minx, maxz - minz);
    const ox = (S - (maxx - minx) * scale) / 2, oz = (S - (maxz - minz) * scale) / 2;
    this.toMap = (x, z) => [ox + (x - minx) * scale, oz + (z - minz) * scale];

    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    // land
    const img = g.createImageData(S, S);
    for (let py = 0; py < S; py++) {
      for (let px = 0; px < S; px++) {
        const x = minx + (px - ox) / scale, z = minz + (py - oz) / scale;
        const lv = w.terrain.levelAt(x, z);
        const h = w.terrain.heightAt(x, z) - (lv > -50 ? lv : 0);
        const k = (py * S + px) * 4;
        if (h > 0.3) { const t = Math.min(1, h / 20); img.data[k] = 40 + t * 130; img.data[k + 1] = 110 + t * 50; img.data[k + 2] = 100 - t * 30; img.data[k + 3] = 150; }
        else if (h > -2) { img.data[k] = 25; img.data[k + 1] = 150; img.data[k + 2] = 190; img.data[k + 3] = 70; }
      }
    }
    g.putImageData(img, 0, 0);
    // track
    const line = (path, closed, width, color, dash) => {
      g.beginPath();
      for (let i = 0; i < path.count; i += 3) {
        const [a, b] = this.toMap(path.x[i], path.z[i]);
        i === 0 ? g.moveTo(a, b) : g.lineTo(a, b);
      }
      if (closed) g.closePath();
      g.lineWidth = width; g.strokeStyle = color; g.lineJoin = 'round';
      g.setLineDash(dash || []);
      g.stroke();
      g.setLineDash([]);
    };
    line(tr, true, 10, 'rgba(25,230,255,0.18)');
    line(tr, true, 5, 'rgba(25,230,255,0.35)');
    line(tr, true, 2.2, 'rgba(220,252,255,0.95)');
    if (w.shortcut) line(w.shortcut, false, 3, 'rgba(255,221,0,0.9)', [4, 4]);
    // start line
    const p = tr.at(0, {});
    const [sx, sy] = this.toMap(p.x, p.z);
    g.fillStyle = '#ff6a3d';
    g.fillRect(sx - 2, sy - 7, 4, 14);
    this.mmBg = c;
  }

  drawMinimap(racers, player, items, gates = null) {
    const g = this.mm;
    g.clearRect(0, 0, 240, 240);
    // chamfered glass frame
    const C = 18, S = 240;
    g.beginPath(); g.moveTo(C, .5); g.lineTo(S - .5, .5); g.lineTo(S - .5, S - C); g.lineTo(S - C, S - .5); g.lineTo(.5, S - .5); g.lineTo(.5, C); g.closePath();
    g.save(); g.fillStyle = 'rgba(3,15,28,0.62)'; g.fill(); g.clip();
    g.drawImage(this.mmBg, 0, 0);
    g.strokeStyle = 'rgba(25,230,255,0.07)'; g.lineWidth = 1;
    g.beginPath(); for (let i = 40; i < S; i += 40) { g.moveTo(i, 0); g.lineTo(i, S); g.moveTo(0, i); g.lineTo(S, i); } g.stroke();
    g.restore();
    g.beginPath(); g.moveTo(C, .5); g.lineTo(S - .5, .5); g.lineTo(S - .5, S - C); g.lineTo(S - C, S - .5); g.lineTo(.5, S - .5); g.lineTo(.5, C); g.closePath();
    g.strokeStyle = 'rgba(25,230,255,0.55)'; g.lineWidth = 1.2; g.stroke();
    g.fillStyle = '#ff6a3d'; g.fillRect(0, C, 3, 26);
    g.fillStyle = 'rgba(25,230,255,0.9)'; g.font = '700 9px "JetBrains Mono", monospace'; g.fillText('RADAR', 24, 14);
    if (gates) {
      gates.gates.forEach((gt, i) => {
        const [x, y] = this.toMap(gt.x, gt.z);
        const nextOne = i === gates.next;
        g.beginPath(); g.arc(x, y, nextOne ? 4 : 2.5, 0, Math.PI * 2);
        g.fillStyle = gt.state === 'pass' ? '#62ff8a' : gt.state === 'miss' ? '#ff4a3a' : nextOne ? '#5ff2ff' : 'rgba(255,255,255,0.75)';
        g.fill();
      });
    }
    if (!gates) for (const b of items.boxes) {
      if (!b.active) continue;
      const [x, y] = this.toMap(b.x, b.z);
      g.fillStyle = 'rgba(255,200,255,0.6)';
      g.fillRect(x - 1, y - 1, 2, 2);
    }
    for (const r of racers) {
      if (r === player) continue;
      const [x, y] = this.toMap(r.boat.pos.x, r.boat.pos.z);
      g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2);
      g.fillStyle = r.color; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = '#000'; g.stroke();
    }
    const b = player.boat;
    const [x, y] = this.toMap(b.pos.x, b.pos.z);
    const a = Math.atan2(b.fwd.z, b.fwd.x);
    g.save(); g.translate(x, y); g.rotate(a);
    g.beginPath(); g.moveTo(8, 0); g.lineTo(-5, -5); g.lineTo(-3, 0); g.lineTo(-5, 5); g.closePath();
    g.shadowColor = '#19e6ff'; g.shadowBlur = 8; g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#19e6ff'; g.stroke();
    g.restore();
  }

  update(dt, player, ranked, race, raceTime) {
    const b = player.boat;
    $('posnum').textContent = player.position;
    $('possuf').textContent = suffix(player.position);
    $('postotal').textContent = '/' + ranked.length;
    $('lapnum').textContent = Math.min(race.laps, Math.max(1, player.lap + 1));
    $('laptotal').textContent = race.laps;
    $('timer').textContent = fmtTime(raceTime);
    const best = player.lapTimes.length ? Math.min(...player.lapTimes) : Infinity;
    $('laptimes').innerHTML = player.lapTimes.map((t, i) => `<div class="${t === best ? 'best' : ''}">L${i + 1} ${fmtTime(t)}</div>`).join('')
      + (player.lap >= 0 && !player.finished ? `<div>L${player.lap + 1} ${fmtTime(race.time - player.lapStart)}</div>` : '');

    const itemEl = $('item');
    if (player.item) {
      itemEl.classList.add('has');
      $('itemicon').textContent = ITEMS[player.item].icon;
      $('itemname').textContent = ITEMS[player.item].name;
    } else {
      itemEl.classList.remove('has');
      $('itemicon').textContent = '';
      $('itemname').textContent = 'ITEM';
    }

    $('spd').textContent = Math.round(b.speed * 1.944);
    $('thr').style.width = `${Math.max(0, b.controls.throttle) * 100}%`;
    const drift = $('drift');
    if (b.boostTime > 0) {
      drift.style.width = '100%';
      drift.style.background = '#ffffff';
    } else {
      const lv = player.driftLevel;
      drift.style.width = `${Math.min(100, (player.driftCharge / 2.7) * 100)}%`;
      drift.style.background = ['#7fe6ff', '#4fc3ff', '#ff9a1f', '#d05bff'][lv];
    }
    $('trimmark').style.top = `${32 - b.trim * 30}px`;

    $('standings').innerHTML = ranked.map((r) =>
      `<div class="${r === player ? 'me' : ''}"><span class="dot" style="background:${r.color}"></span>${r.position}. ${r.name}${r.finished ? ' 🏁' : ''}</div>`).join('');

    let warn = '';
    if (player.wrongWay > 1) warn = 'WRONG WAY!';
    else if (player.offTrack > 0.8) warn = 'RETURN TO THE COURSE';
    else if (player.flipped > 0.6) warn = 'CAPSIZED — press R';
    $('warn').textContent = warn;

    if (this.msgTimer > 0) {
      this.msgTimer -= dt;
      if (this.msgTimer <= 0) $('msg').classList.remove('show');
    }
  }

  message(text, dur = 1.2, cls = '') {
    const m = $('msg');
    m.textContent = text;
    m.className = 'show ' + cls;
    this.msgTimer = dur;
  }

  toast(text, color = '#fff') {
    const t = document.createElement('div');
    t.className = 'toast';
    t.style.color = color;
    t.textContent = text;
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), 1700);
  }
}
