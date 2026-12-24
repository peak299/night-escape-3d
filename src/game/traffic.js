// 一般車：道路のつながりに沿って車線を走り、交差点で曲がる（ロータリーは反時計回り）。ぶつけられると制御を失う。
// 3 台に 1 台くらいは黄色いタクシー（屋根に灯り。文字やロゴは無し）。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';
import { CarBody } from '../vehicles/carBody.js';
import { LaneFollower } from './laneFollow.js';
import { createCarModel, syncCarModel } from '../vehicles/carModel.js';
import { snapToLane, solidAt, resolveBuildings } from './collision.js';
import { getMap } from '../world/map.js';
import { groundCar, placeCar } from './ground.js';
import { clamp, wrapAngle, rand, pick } from '../util.js';

const COLORS = [0x2b4c9a, 0xd8d8dc, 0x111114, 0x8a1d1d, 0x3f6f4f, 0xc9a13a, 0x5a5f6a, 0x7a3aa0, 0x2a8f96, 0xe06a1c];
const TYPES = ['sedan', 'sedan', 'hatch', 'hatch', 'van'];

let taxiLampMat = null;
class TrafficCar {
  constructor(scene, taxi) {
    this.type = taxi ? 'sedan' : pick(TYPES);
    this.taxi = taxi;
    this.body = new CarBody({ maxSpeed: 22, accel: 8, grip: 8, mass: this.type === 'van' ? 1.6 : 1.0 });
    this.model = createCarModel({ type: this.type, role: 'civilian', color: taxi ? 0xf2b10c : pick(COLORS) });
    if (taxi) {
      if (!taxiLampMat) taxiLampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.1, 0.9) });
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.24, 0.32), taxiLampMat);
      lamp.position.set(0, this.model.dims.roofH + 0.12, -0.1);
      lamp.layers.enable(LAYER_GLOW);
      this.model.chassis.add(lamp);
    }
    scene.add(this.model.group);
    this.contact = {};
    this.nav = new LaneFollower();
  }
}

export class TrafficManager {
  constructor(scene, count = 16) {
    this.cars = [];
    for (let i = 0; i < count; i++) this.cars.push(new TrafficCar(scene, i % 3 === 0));
  }

  reset(player) {
    for (const c of this.cars) this.place(c, player, true);
  }

  place(c, player, initial) {
    for (let tries = 0; tries < 30; tries++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = initial ? rand(40, 220) : rand(150, 210);
      const px = player.x + Math.sin(ang) * dist, pz = player.z + Math.cos(ang) * dist;
      const s = snapToLane(px, pz, px + rand(-1, 1), pz + rand(-1, 1), Math.random, 'any');
      if (solidAt(s.x, s.z, 2.5, s.y)) continue;
      if (Math.hypot(s.x - player.x, s.z - player.z) < 30) continue;
      if (this.cars.some((o) => o !== c && o.active && Math.hypot(o.body.x - s.x, o.body.z - s.z) < 12)) continue;
      placeCar(c.body, s.x, s.z, s.heading, s.y);
      c.nav.reset(s);
      c.cruise = rand(11, 19);
      c.body.vx = Math.sin(s.heading) * c.cruise; c.body.vz = Math.cos(s.heading) * c.cruise;
      c.wrecked = 0;
      c.active = true;
      c.nearMissCd = 0;
      c.minDist = 999;
      syncCarModel(c.model, c.body, 0.016);
      return;
    }
    c.active = false;
  }

  update(dt, player, others, onContact) {
    const P = player.body;
    for (const c of this.cars) {
      if (!c.active) { this.place(c, P, false); continue; }
      const b = c.body;
      const d = Math.hypot(b.x - P.x, b.z - P.z);
      c.dist = d;
      if (d > 235 || b.splash) { this.place(c, P, false); continue; }
      let throttle = 0, steer = 0;
      if (c.wrecked > 0) {
        c.wrecked -= dt;
      } else {
        // 高架から押し出されて下の道に落ちた車：上の道をたどり続けて坂道の壁を押さないよう、今いる高さの道に乗り換える
        if (!b.flat && !b.air) {
          const m = getMap(), e = c.nav.e, A = m.nodes[e.a];
          const t = clamp((b.x - A.x) * e.dx + (b.z - A.z) * e.dz, 0, e.len);
          if (Math.abs(m.edgeY(e, t) - b.y) > 3) c.nav.reset(snapToLane(b.x, b.z, b.x + Math.sin(b.heading) * 20, b.z + Math.cos(b.heading) * 20, Math.random, b.y));
        }
        // 車線の 12m 先を目標にする。曲がる交差点の手前では減速
        const tg = c.nav.target(b.x, b.z, 12);
        const desired = Math.atan2(tg.x - b.x, tg.z - b.z);
        const da = wrapAngle(desired - b.heading);
        steer = clamp(-da * 2, -1, 1);
        let target = c.cruise;
        if (Math.abs(tg.turn) > 0.4 && tg.remaining < 26) target = Math.min(target, 7 + tg.remaining * 0.2);
        // 前方の車に合わせて減速
        for (const o of others) {
          if (o === b || Math.abs((o.y || 0) - b.y) > 2.5) continue; // 高さの違う車（高架の上と下）には反応しない
          const ox = o.x - b.x, oz = o.z - b.z;
          const fwd = ox * Math.sin(b.heading) + oz * Math.cos(b.heading);
          const side = Math.abs(ox * Math.cos(b.heading) - oz * Math.sin(b.heading));
          if (fwd > 0 && fwd < 16 && side < 2.6) target = Math.min(target, Math.max(0, (fwd - 6) * 1.2));
        }
        throttle = b.vF < target - 1 ? 0.7 : b.vF > target + 1 ? -0.5 : 0.05;
      }
      b.step(dt, { throttle, steer, handbrake: false, nitro: false });
      resolveBuildings(b, c.contact, true);
      groundCar(b, dt, true);
      if (c.contact.impact > 5 && onContact) onContact(c.contact, 'traffic-wall', c);
      c.nearMissCd -= dt;
    }
  }

  sync(dt) {
    for (const c of this.cars) {
      c.model.group.visible = !!c.active;
      if (c.active) syncCarModel(c.model, c.body, dt);
    }
  }
}
