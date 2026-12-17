// 高速時・ニトロ時の風切りライン（カメラの周囲を後ろへ流れる光の線）
import * as THREE from 'three';

export class SpeedLines {
  constructor(camera, count = 70) {
    this.count = count;
    this.data = [];
    const pos = new Float32Array(count * 6);
    const col = new Float32Array(count * 6);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('color', this.aCol);
    this.mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false });
    this.lines = new THREE.LineSegments(g, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 20;
    camera.add(this.lines);
    for (let i = 0; i < count; i++) this.data.push(this.respawn({}, true));
  }

  respawn(d, init) {
    const a = Math.random() * Math.PI * 2;
    const r = 1.6 + Math.random() * 2.6;
    d.x = Math.cos(a) * r; d.y = Math.sin(a) * r * 0.6;
    d.z = init ? -2 - Math.random() * 30 : -26 - Math.random() * 8;
    d.len = 1.5 + Math.random() * 3;
    d.hue = Math.random();
    return d;
  }

  update(dt, speed, nitro) {
    const k = Math.max(0, Math.min(1, (speed - 45) / 30)) * 0.5 + (nitro ? 0.8 : 0);
    this.mat.opacity = Math.min(1, k);
    this.lines.visible = k > 0.02;
    if (!this.lines.visible) return;
    const P = this.aPos.array, C = this.aCol.array;
    const v = speed * (nitro ? 1.6 : 1.1);
    for (let i = 0; i < this.count; i++) {
      const d = this.data[i];
      d.z += v * dt;
      if (d.z > -1.5) this.respawn(d, false);
      const o = i * 6;
      const l = d.len * (nitro ? 2.2 : 1);
      P[o] = d.x; P[o + 1] = d.y; P[o + 2] = d.z;
      P[o + 3] = d.x; P[o + 4] = d.y; P[o + 5] = d.z - l;
      const br = 0.35 * k;
      const c = nitro ? [0.4 * br, 0.9 * br, 1.6 * br] : d.hue < 0.5 ? [1.2 * br, 0.4 * br, 1 * br] : [0.6 * br, 0.8 * br, 1.2 * br];
      C[o] = c[0]; C[o + 1] = c[1]; C[o + 2] = c[2];
      C[o + 3] = 0; C[o + 4] = 0; C[o + 5] = 0;
    }
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true;
  }
}
