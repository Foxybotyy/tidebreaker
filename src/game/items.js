import * as THREE from 'three';
import { clamp } from '../core/noise.js';
import { itemCaseAssets, torpedoAssets, mineAssetsGet } from '../render/props/itemProps.js';

export const ITEMS = {
  nitro: { icon: '🚀', name: 'NITRO' },
  torpedo: { icon: '🎯', name: 'TORPEDO' },
  mine: { icon: '💣', name: 'MINE' },
  shield: { icon: '🛡️', name: 'SHIELD' },
};

// Item odds by race position (1st .. last): leaders get defensive items,
// the back of the pack gets speed and weapons.
function rollItem(position, total) {
  const t = total > 1 ? (position - 1) / (total - 1) : 0;
  const w = {
    nitro: 0.15 + t * 0.55,
    torpedo: 0.2 + t * 0.35,
    mine: 0.4 - t * 0.3,
    shield: 0.35 - t * 0.2,
  };
  let sum = 0;
  for (const k in w) sum += w[k];
  let r = Math.random() * sum;
  for (const k in w) { r -= w[k]; if (r <= 0) return k; }
  return 'nitro';
}

export class ItemSystem {
  constructor(world, scene, fx, events) {
    this.world = world;
    this.scene = scene;
    this.fx = fx;
    this.events = events;
    this.boxes = [];
    this.torpedoes = [];
    this.mines = [];

    // rugged waterproof case on a foam float ring (shared geometry/materials)
    const ca = itemCaseAssets();
    const p = {};
    for (const f of world.map.itemRows) {
      world.track.at(f, p);
      for (const off of [-14, -7, 0, 7, 14]) {
        const mesh = new THREE.Mesh(ca.geo, ca.mats);
        mesh.castShadow = true;
        const box = { x: p.x + p.nx * off, z: p.z + p.nz * off, mesh, active: true, respawn: 0, spin: Math.random() * 6 };
        scene.add(mesh);
        this.boxes.push(box);
      }
    }

    const ta = torpedoAssets();
    this.torpedoGeo = ta.geo;
    this.torpedoMat = ta.mat;
    this.mineAssets = mineAssetsGet();
  }

  update(dt, racers, ranked, time) {
    const waves = this.world.waves;
    // boxes
    for (const b of this.boxes) {
      if (!b.active) {
        b.respawn -= dt;
        if (b.respawn <= 0) { b.active = true; b.mesh.visible = true; b.mesh.scale.setScalar(0.01); }
        continue;
      }
      b.spin += dt;
      const h = waves.heightAt(b.x, b.z, time);
      b.mesh.position.set(b.x, h + 1.6 + Math.sin(b.spin * 2) * 0.25, b.z);
      b.mesh.rotation.set(Math.sin(b.spin * 1.3) * 0.12, b.spin * 0.8, Math.cos(b.spin * 1.1) * 0.1);
      const s = b.mesh.scale.x;
      if (s < 1) b.mesh.scale.setScalar(Math.min(1, s + dt * 3));
      for (const r of racers) {
        const bp = r.boat.pos;
        const dx = bp.x - b.x, dz = bp.z - b.z;
        if (dx * dx + dz * dz < 3.6 * 3.6 && Math.abs(bp.y - h) < 3.5) {
          b.active = false; b.mesh.visible = false; b.respawn = 3;
          if (!r.item) {
            r.item = rollItem(r.position, racers.length);
            this.events('pickup', r, { item: r.item });
          }
          break;
        }
      }
    }

    // torpedoes
    for (let i = this.torpedoes.length - 1; i >= 0; i--) {
      const t = this.torpedoes[i];
      t.life -= dt;
      if (t.target && !t.target.finished) {
        const tp = t.target.boat.pos;
        const want = Math.atan2(tp.z - t.z, tp.x - t.x);
        let d = want - t.heading;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        t.heading += clamp(d, -1.8 * dt, 1.8 * dt);
      }
      t.x += Math.cos(t.heading) * t.speed * dt;
      t.z += Math.sin(t.heading) * t.speed * dt;
      const h = waves.heightAt(t.x, t.z, time);
      t.mesh.position.set(t.x, h + 0.15, t.z);
      t.mesh.rotation.set(0, -t.heading - Math.PI / 2, 0);
      this.fx.emit(t.x, h + 0.1, t.z, (Math.random() - 0.5), 1 + Math.random(), (Math.random() - 0.5),
        { color: new THREE.Color(1, 1, 1), life: 0.6, size: 0.6, grow: 1.5, alpha: 0.6 });
      let done = t.life <= 0 || this.world.terrain.heightAt(t.x, t.z) > h - 0.3;
      if (!done) {
        for (const r of racers) {
          if (r === t.owner && t.life > t.maxLife - 0.5) continue;
          const bp = r.boat.pos;
          if ((bp.x - t.x) ** 2 + (bp.z - t.z) ** 2 < 3.6 * 3.6 && Math.abs(bp.y - h) < 3) {
            this.hit(r, t.owner, 'torpedo');
            done = true;
            break;
          }
        }
      }
      if (done) {
        this.events('explode', null, { x: t.x, y: h, z: t.z });
        this.scene.remove(t.mesh);
        this.torpedoes.splice(i, 1);
      }
    }

    // mines
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      m.life -= dt; m.arm -= dt;
      const h = waves.heightAt(m.x, m.z, time);
      m.mesh.position.set(m.x, h + 0.2, m.z);
      m.mesh.rotation.y += dt;
      m.light.visible = Math.sin(time * 10) > 0;
      let done = m.life <= 0;
      if (!done && m.arm <= 0) {
        for (const r of racers) {
          const bp = r.boat.pos;
          if ((bp.x - m.x) ** 2 + (bp.z - m.z) ** 2 < 3.2 * 3.2 && Math.abs(bp.y - h) < 2.5) {
            this.hit(r, m.owner, 'mine');
            done = true;
            break;
          }
        }
        // torpedoes detonate mines too
        for (const t of this.torpedoes) {
          if ((t.x - m.x) ** 2 + (t.z - m.z) ** 2 < 9) { done = true; t.life = 0; }
        }
      }
      if (done) {
        this.events('explode', null, { x: m.x, y: h, z: m.z });
        this.scene.remove(m.mesh);
        this.mines.splice(i, 1);
      }
    }
  }

  use(r, ranked) {
    const item = r.item;
    if (!item) return;
    r.item = null;
    const b = r.boat;
    if (item === 'nitro') {
      b.boost(2.2, 0.85);
    } else if (item === 'shield') {
      b.shieldTime = 9;
    } else if (item === 'mine') {
      const x = b.pos.x - b.fwd.x * 5, z = b.pos.z - b.fwd.z * 5;
      const ma = this.mineAssets;
      const mesh = new THREE.Mesh(ma.geo, ma.mats);
      const light = new THREE.Mesh(ma.lightGeo, ma.lightMat);
      light.position.y = 1.3;
      mesh.add(light);
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.mines.push({ x, z, mesh, light, owner: r, arm: 0.8, life: 45 });
    } else if (item === 'torpedo') {
      // lock onto the racer directly ahead in the standings, if in front of us
      let target = null;
      const ahead = ranked[r.position - 2];
      if (ahead) {
        const dx = ahead.boat.pos.x - b.pos.x, dz = ahead.boat.pos.z - b.pos.z;
        const fwd = dx * b.fwd.x + dz * b.fwd.z;
        if (fwd > 0 && Math.hypot(dx, dz) < 250) target = ahead;
      }
      if (!target) {
        // otherwise anyone in a forward cone
        let best = 1e9;
        for (const o of ranked) {
          if (o === r) continue;
          const dx = o.boat.pos.x - b.pos.x, dz = o.boat.pos.z - b.pos.z;
          const d = Math.hypot(dx, dz);
          const cos = (dx * b.fwd.x + dz * b.fwd.z) / (d || 1);
          if (cos > 0.85 && d < 160 && d < best) { best = d; target = o; }
        }
      }
      const mesh = new THREE.Mesh(this.torpedoGeo, this.torpedoMat);
      mesh.castShadow = true;
      this.scene.add(mesh);
      const heading = Math.atan2(b.fwd.z, b.fwd.x);
      this.torpedoes.push({
        x: b.pos.x + b.fwd.x * 5, z: b.pos.z + b.fwd.z * 5, heading,
        speed: Math.max(55, b.speed + 25), target, owner: r, mesh, life: 5, maxLife: 5,
      });
      if (target) this.events('lockon', target, { by: r });
    }
    this.events('useItem', r, { item });
  }

  hit(r, by, kind) {
    const b = r.boat;
    if (b.shieldTime > 0) {
      b.shieldTime = 0;
      this.events('blocked', r, { by, kind });
      return;
    }
    b.launch(1);
    r.burn = 5.5; r.scorch = 1; r.burnMax = 5.5;
    r.driftCharge = 0;
    this.events('hit', r, { by, kind });
  }

  // AI item usage
  aiUse(r, ranked) {
    if (!r.item || r.itemHeld < 0.6) return;
    const b = r.boat;
    const it = r.item;
    if (it === 'nitro') {
      const path = r.ai.path;
      const turn = Math.abs(path.turnAhead(r.ai.idx, Math.round(90 / path.spacing)));
      if (turn < 0.35 && b.speed > 14) this.use(r, ranked);
    } else if (it === 'torpedo') {
      const ahead = ranked[r.position - 2];
      if (ahead) {
        const dx = ahead.boat.pos.x - b.pos.x, dz = ahead.boat.pos.z - b.pos.z;
        const d = Math.hypot(dx, dz);
        const cos = (dx * b.fwd.x + dz * b.fwd.z) / (d || 1);
        if (d < 120 && cos > 0.9) this.use(r, ranked);
      } else if (r.itemHeld > 6) this.use(r, ranked);
    } else if (it === 'mine') {
      const behind = ranked[r.position];
      const close = behind && behind.boat.pos.distanceTo(b.pos) < 45;
      if (close || r.itemHeld > 9) this.use(r, ranked);
    } else if (it === 'shield') {
      const incoming = this.torpedoes.some((t) => t.target === r && Math.hypot(t.x - b.pos.x, t.z - b.pos.z) < 70);
      if (incoming || r.itemHeld > 12) this.use(r, ranked);
    }
  }

  reset() {
    for (const t of this.torpedoes) this.scene.remove(t.mesh);
    for (const m of this.mines) this.scene.remove(m.mesh);
    this.torpedoes = []; this.mines = [];
    for (const b of this.boxes) { b.active = true; b.mesh.visible = true; b.mesh.scale.setScalar(1); }
  }
}
