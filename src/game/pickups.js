// 道路上のアイテム：修理（緑）とニトロ（青）
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';
import { snapToLane, solidAt } from './collision.js';
import { radialTexture } from '../vehicles/carModel.js';
import { rand } from '../util.js';
import { getMap } from '../world/map.js';

const UP = new THREE.Vector3(0, 1, 0), _n = new THREE.Vector3();

const KINDS = {
  repair: { color: new THREE.Color(0.3, 3, 0.9), label: 'REPAIR +30' },
  nitro: { color: new THREE.Color(0.3, 1.2, 3.2), label: 'NITRO +50' },
};

export class Pickups {
  constructor(scene, count = 5) {
    this.items = [];
    const cross = new THREE.Group();
    const geoA = new THREE.BoxGeometry(1.4, 0.42, 0.42), geoB = new THREE.BoxGeometry(0.42, 1.4, 0.42);
    const can = new THREE.CylinderGeometry(0.38, 0.38, 1.3, 16);
    for (let i = 0; i < count; i++) {
      const kind = i % 3 === 2 ? 'nitro' : 'repair';
      const K = KINDS[kind];
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: K.color });
      const icon = new THREE.Group();
      if (kind === 'repair') { icon.add(new THREE.Mesh(geoA, mat), new THREE.Mesh(geoB, mat)); }
      else { const c = new THREE.Mesh(can, mat); c.rotation.z = 0.4; icon.add(c); }
      icon.position.y = 1.3;
      icon.traverse((o) => o.layers.enable(LAYER_GLOW));
      g.add(icon);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.06, 6, 32), mat);
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.15; ring.layers.enable(LAYER_GLOW);
      g.add(ring);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({ map: radialTexture(), color: K.color.clone().multiplyScalar(0.25), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      pool.rotation.x = -Math.PI / 2; pool.position.y = 0.04;
      g.add(pool);
      scene.add(g);
      this.items.push({ kind, group: g, icon, x: 0, z: 0, active: false, t: Math.random() * 10 });
    }
    void cross;
  }

  reset(player) { for (const it of this.items) this.place(it, player, true); }

  place(it, P, initial) {
    for (let tries = 0; tries < 20; tries++) {
      const ang = Math.atan2(P.vx, P.vz) || P.heading;
      const a = (initial ? rand(-Math.PI, Math.PI) : ang + rand(-1.2, 1.2));
      const d = initial ? rand(90, 220) : rand(150, 220);
      const s = snapToLane(P.x + Math.sin(a) * d, P.z + Math.cos(a) * d, P.x, P.z, Math.random, 'any');
      if (solidAt(s.x, s.z, 3, s.y)) continue;
      it.x = s.x; it.y = s.y; it.z = s.z; it.active = true;
      it.group.position.set(it.x, it.y, it.z);
      // 坂では、光の円と輪を路面の傾きに合わせる（半分が路面にもぐらないように）
      const map = getMap(), [gx, gz] = map.zoneAt(it.x, it.z) ? map.terrain.gradAt(it.x, it.z, it.y) : [0, 0];
      it.group.quaternion.setFromUnitVectors(UP, _n.set(-gx, 1, -gz).normalize());
      it.group.visible = true;
      return;
    }
    it.active = false; it.group.visible = false;
  }

  update(dt, P, onCollect) {
    for (const it of this.items) {
      it.t += dt;
      if (!it.active) { it.cooldown = (it.cooldown || 0) - dt; if (it.cooldown <= 0) this.place(it, P, false); continue; }
      it.icon.rotation.y = it.t * 2.2;
      it.icon.position.y = 1.3 + Math.sin(it.t * 3) * 0.2;
      const d = Math.hypot(it.x - P.x, it.z - P.z);
      if (d < 3.4 && Math.abs(it.y - (P.y || 0)) < 2.6) { it.active = false; it.group.visible = false; it.cooldown = rand(6, 12); onCollect(it.kind, KINDS[it.kind].label); }
      else if (d > 240) this.place(it, P, false);
    }
  }
}
