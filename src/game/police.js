// 警察車両の AI：追跡・先回り・体当たり・道路に沿った経路選択
// 経路：目標が見通せれば直行。見通せなければ、道路のつながり（map.js）でプレイヤーまでの道のりを求め、
//       「見通せる交差点」のうち「そこまでの距離 + そこからプレイヤーまでの道のり」が最小のものを経由点にする。
import * as THREE from 'three';
import { POLICE_BASE } from '../config.js';
import { getMap } from '../world/map.js';
import { CarBody } from '../vehicles/carBody.js';
import { createCarModel, syncCarModel } from '../vehicles/carModel.js';
import { lineClear, solidAt, snapToLane, resolveBuildings } from './collision.js';
import { clamp, wrapAngle, rand } from '../util.js';

class Unit {
  constructor(scene) {
    this.body = new CarBody({ ...POLICE_BASE });
    this.model = createCarModel({ type: 'sedan', role: 'police' });
    scene.add(this.model.group);
    this.active = false;
    this.model.group.visible = false;
    this.contact = {};
  }
}

export class PoliceManager {
  constructor(scene) {
    this.scene = scene;
    this.pool = [];
    for (let i = 0; i < 12; i++) this.pool.push(new Unit(scene));
    this.units = [];
    this.spawnTimer = 0;
    // 近くの警察車両に割り当てる実ライト（数を固定してシェーダー再コンパイルを防ぐ）
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xff0000, 0, 34, 1.6);
      scene.add(l);
      this.lights.push(l);
    }
    this.time = 0;
  }

  reset() {
    for (const u of this.units) { u.active = false; u.model.group.visible = false; }
    this.units = [];
    this.spawnTimer = 1.5;
    for (const l of this.lights) l.intensity = 0;
  }

  spawn(player, diff, near = false, forceAhead = false) {
    const u = this.pool.find((p) => !p.active);
    if (!u) return null;
    for (let tries = 0; tries < 30; tries++) {
      const ahead = !near && (forceAhead || Math.random() < diff.aheadChance);
      // 先回り：プレイヤーの進行方向の先（正面または横道）に出現
      const base = ahead ? Math.atan2(player.vx, player.vz) || player.heading : player.heading + Math.PI;
      const ang = base + (ahead ? rand(-0.9, 0.9) : rand(-1.3, 1.3));
      const dist = near ? rand(55, 80) : ahead ? rand(120, 170) + player.speed * 1.2 : rand(135, 185);
      const px = player.x + Math.sin(ang) * dist, pz = player.z + Math.cos(ang) * dist;
      const s = snapToLane(px, pz, player.x, player.z);
      if (solidAt(s.x, s.z, 2.5)) continue;
      if (this.units.some((o) => Math.hypot(o.body.x - s.x, o.body.z - s.z) < 14)) continue;
      u.body.reset(s.x, s.z, s.heading);
      const sp = diff.policeSpeed * 0.6;
      u.body.vx = Math.sin(s.heading) * sp; u.body.vz = Math.cos(s.heading) * sp;
      u.body.p.maxSpeed = diff.policeSpeed;
      u.active = true;
      u.model.group.visible = true;
      u.wp = { x: player.x, z: player.z }; u.direct = true;
      u.replan = 0; u.stuck = 0; u.reverse = 0; u.ram = 0; u.ramCd = rand(1, 3);
      u.farT = 0; u.behindT = 0; u.nearMissCd = 0; u.minDist = 999;
      u.lightPhase = Math.random();
      this.units.push(u);
      syncCarModel(u.model, u.body, 0.016);
      return u;
    }
    return null;
  }

  despawn(u) {
    u.active = false;
    u.model.group.visible = false;
    this.units.splice(this.units.indexOf(u), 1);
  }

  plan(u, tx, tz) {
    const b = u.body;
    if (lineClear(b.x, b.z, tx, tz, 1.4)) return { x: tx, z: tz, direct: true };
    const map = getMap();
    const field = this.field;
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    const cands = [];
    for (const n of map.nodesNear(b.x, b.z, 2)) {
      const dx = n.x - b.x, dz = n.z - b.z;
      const dn = Math.hypot(dx, dz);
      if (dn < 7 || dn > 175) continue;
      const facing = (dx * fx + dz * fz) / dn; // 1: 前方
      cands.push({ n, cost: dn + (field ? field[n.id] : Math.hypot(tx - n.x, tz - n.z)) + (1 - facing) * 18 });
    }
    cands.sort((p, q) => p.cost - q.cost);
    for (const c of cands) if (lineClear(b.x, b.z, c.n.x, c.n.z, 1.4)) return { x: c.n.x, z: c.n.z, direct: false };
    return { x: tx, z: tz, direct: true };
  }

  update(dt, player, diff, onContact) {
    this.time += dt;
    const P = player.body;
    // 台数の管理
    this.spawnTimer -= dt;
    if (this.units.length < diff.policeCount && this.spawnTimer <= 0) {
      this.spawn(P, diff);
      this.spawnTimer = diff.spawnInterval;
    }
    const lead = diff.lead;
    // プレイヤーまでの道のり（すべての交差点）を 0.3 秒ごとに計算し直す
    this.fieldT = (this.fieldT || 0) - dt;
    if (this.fieldT <= 0 || !this.field) { this.fieldT = 0.3; this.field = getMap().distanceField(P.x, P.z); }
    for (let k = this.units.length - 1; k >= 0; k--) {
      const u = this.units[k];
      const b = u.body;
      const dx = P.x - b.x, dz = P.z - b.z;
      const d = Math.hypot(dx, dz);
      u.dist = d;
      b.p.maxSpeed = diff.policeSpeed;
      // 遠すぎたら再配置
      if (d > 300) { this.despawn(u); continue; }
      // 大きく引き離されたら、前方へ回り込ませる（画面外で再配置）
      const behind = (b.x - P.x) * Math.sin(P.heading) + (b.z - P.z) * Math.cos(P.heading) < 0;
      if (d > 130 && behind) u.behindT += dt; else u.behindT = Math.max(0, u.behindT - dt);
      if (u.behindT > diff.leapTime) { this.despawn(u); this.spawn(P, diff, false, true); continue; }
      // 目標：プレイヤーの未来位置（先回り）
      const l = d < 26 ? 0.12 : lead * clamp(d / 60, 0.25, 1);
      const tx = P.x + P.vx * l, tz = P.z + P.vz * l;
      u.replan -= dt;
      if (u.replan <= 0) {
        u.replan = 0.2 + Math.random() * 0.12;
        const w = this.plan(u, tx, tz);
        u.wp = w; u.direct = w.direct;
      }
      const wx = u.direct ? tx : u.wp.x, wz = u.direct ? tz : u.wp.z;
      const desired = Math.atan2(wx - b.x, wz - b.z);
      const diffA = wrapAngle(desired - b.heading);
      let steer = clamp(-diffA * 2.4, -1, 1);
      let throttle = 1;
      const vF = b.vF;
      const dw = Math.hypot(wx - b.x, wz - b.z);
      if (Math.abs(diffA) > 0.8 && vF > 20) throttle = -0.7;
      else if (!u.direct && dw < 32 && vF > 24) throttle = -0.4;
      // 体当たり
      u.ramCd -= dt;
      let boost = 1;
      if (d > 110) boost = 1.25; // 画面外では追いつく
      if (u.ram > 0) { u.ram -= dt; boost = 1.32; throttle = 1; }
      else if (d < 32 && Math.abs(diffA) < 0.45 && u.ramCd <= 0 && Math.random() < diff.aggression * dt * 4) {
        u.ram = 1.3; u.ramCd = 4.5 - diff.aggression * 2;
      }
      // 後ろ向きで低速 → バックで向きを変える
      if (Math.abs(diffA) > 2.2 && Math.abs(vF) < 7 && u.reverse <= 0) u.reverse = 0.9;
      // スタック検知
      if (Math.abs(vF) < 2 && u.reverse <= 0) { u.stuck += dt; if (u.stuck > 1.0) { u.reverse = 0.9; u.stuck = 0; this.stuckEvents = (this.stuckEvents || 0) + 1; } }
      else u.stuck = Math.max(0, u.stuck - dt);
      if (u.reverse > 0) {
        u.reverse -= dt;
        throttle = -1;
        steer = clamp(diffA * 3, -1, 1);
        boost = 1;
      }
      b.step(dt, { throttle, steer, handbrake: false, nitro: false, boost });
      resolveBuildings(b, u.contact);
      if (u.contact.impact > 6 && onContact) onContact(u.contact, 'police-wall', u);
      u.nearMissCd -= dt;
    }
  }

  sync(dt, camPos) {
    // 見た目とパトランプ
    const sorted = [];
    for (const u of this.units) {
      syncCarModel(u.model, u.body, dt);
      const t = this.time * 2.2 + u.lightPhase;
      const ph = t % 1;
      const strobe = Math.sin(this.time * 38) > -0.2 ? 1 : 0.15;
      const redOn = ph < 0.5 ? strobe : 0.06;
      const blueOn = ph >= 0.5 ? strobe : 0.06;
      u.model.lightbar.red.color.setRGB(4 * redOn, 0.02 * redOn, 0.03 * redOn);
      u.model.lightbar.blue.color.setRGB(0.02 * blueOn, 0.15 * blueOn, 3.2 * blueOn);
      u.redOn = redOn; u.blueOn = blueOn;
      sorted.push(u);
    }
    sorted.sort((a, b) => Math.hypot(a.body.x - camPos.x, a.body.z - camPos.z) - Math.hypot(b.body.x - camPos.x, b.body.z - camPos.z));
    this.lights.forEach((l, i) => {
      const u = sorted[i];
      if (!u) { l.intensity = 0; return; }
      l.position.set(u.body.x, 2.6, u.body.z);
      const red = u.redOn > u.blueOn;
      l.color.setRGB(red ? 1 : 0.1, red ? 0.05 : 0.25, red ? 0.05 : 1);
      l.intensity = 60 * Math.max(u.redOn, u.blueOn);
    });
  }

  nearest(px, pz) {
    let best = null, bd = Infinity;
    for (const u of this.units) {
      const d = Math.hypot(u.body.x - px, u.body.z - pz);
      if (d < bd) { bd = d; best = u; }
    }
    return { unit: best, dist: bd };
  }
}
