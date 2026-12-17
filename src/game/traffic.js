// 一般車：車線に沿って走る。ぶつけられると制御を失う。
import { CarBody } from '../vehicles/carBody.js';
import { createCarModel, syncCarModel } from '../vehicles/carModel.js';
import { snapToLane, solidAt, resolveBuildings } from './collision.js';
import { clamp, wrapAngle, rand, pick } from '../util.js';

const COLORS = [0x2b4c9a, 0xd8d8dc, 0x111114, 0x8a1d1d, 0x3f6f4f, 0xc9a13a, 0x5a5f6a, 0x7a3aa0, 0x2a8f96, 0xe06a1c];
const TYPES = ['sedan', 'sedan', 'hatch', 'hatch', 'van'];

class TrafficCar {
  constructor(scene) {
    this.type = pick(TYPES);
    this.body = new CarBody({ maxSpeed: 22, accel: 8, grip: 8, mass: this.type === 'van' ? 1.6 : 1.0 });
    this.model = createCarModel({ type: this.type, role: 'civilian', color: pick(COLORS) });
    scene.add(this.model.group);
    this.contact = {};
  }
}

export class TrafficManager {
  constructor(scene, count = 16) {
    this.cars = [];
    for (let i = 0; i < count; i++) this.cars.push(new TrafficCar(scene));
  }

  reset(player) {
    for (const c of this.cars) this.place(c, player, true);
  }

  place(c, player, initial) {
    for (let tries = 0; tries < 30; tries++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = initial ? rand(40, 220) : rand(150, 210);
      const px = player.x + Math.sin(ang) * dist, pz = player.z + Math.cos(ang) * dist;
      const s = snapToLane(px, pz, px + rand(-1, 1), pz + rand(-1, 1));
      if (solidAt(s.x, s.z, 2.5)) continue;
      if (Math.hypot(s.x - player.x, s.z - player.z) < 30) continue;
      if (this.cars.some((o) => o !== c && o.active && Math.hypot(o.body.x - s.x, o.body.z - s.z) < 12)) continue;
      c.body.reset(s.x, s.z, s.heading);
      c.lane = s;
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
      if (d > 235) { this.place(c, P, false); continue; }
      let throttle = 0, steer = 0;
      if (c.wrecked > 0) {
        c.wrecked -= dt;
      } else {
        const L = c.lane;
        // 車線中心の少し先を目標にする
        const fx = L.axis === 'x' ? L.dir : 0, fz = L.axis === 'z' ? L.dir : 0;
        const ax = L.axis === 'z' ? L.x : b.x + fx * 12;
        const az = L.axis === 'x' ? L.z : b.z + fz * 12;
        const desired = Math.atan2(ax - b.x, az - b.z);
        const da = wrapAngle(desired - b.heading);
        steer = clamp(-da * 2, -1, 1);
        let target = c.cruise;
        // 前方の車に合わせて減速
        for (const o of others) {
          if (o === b) continue;
          const ox = o.x - b.x, oz = o.z - b.z;
          const fwd = ox * Math.sin(b.heading) + oz * Math.cos(b.heading);
          const side = Math.abs(ox * Math.cos(b.heading) - oz * Math.sin(b.heading));
          if (fwd > 0 && fwd < 16 && side < 2.6) target = Math.min(target, Math.max(0, (fwd - 6) * 1.2));
        }
        throttle = b.vF < target - 1 ? 0.7 : b.vF > target + 1 ? -0.5 : 0.05;
      }
      b.step(dt, { throttle, steer, handbrake: false, nitro: false });
      resolveBuildings(b, c.contact);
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
