// 雨：車のまわりの箱の中を落ちる線を、1 回の描画（LineSegments）でまとめて描く。
// 雨粒は CPU では動かさない。それぞれの「箱の中の位置」を持ち、シェーダーが時間で落として、箱の端で反対側へ回す。
// 線の長さと傾きは「雨の落ちる速さ − カメラの速さ」。速く走るほど、雨が前から流れてくる。
// 見た目だけで、車の動き・当たり判定には関係しない。
import * as THREE from 'three';
import { mulberry32 } from '../util.js';

const COUNT = { high: 4500, standard: 2800, low: 1200, min: 800 }; // 強さ 100% のときの本数
const MAX_SCALE = 2; // 強さは 0〜200%
const BOX = new THREE.Vector3(56, 22, 56);

export class Rain {
  constructor(scene) {
    const n = COUNT.high * MAX_SCALE;
    const seed = new Float32Array(n * 2 * 3), end = new Float32Array(n * 2);
    const r = mulberry32(77); // Math.random は使わない（車の出方などに影響させない）
    for (let i = 0; i < n; i++) {
      const x = r(), y = r(), z = r();
      seed.set([x, y, z, x, y, z], i * 6);
      end[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(seed, 3));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.uniforms = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uCamVel: { value: new THREE.Vector3() },
      uBox: { value: BOX },
      uRoof: { value: [new THREE.Vector4(), new THREE.Vector4()] }, // 屋根のある四角（トンネルの中・高架の下）。この中の雨粒は描かない
      uRoofY: { value: new THREE.Vector2(-1e3, -1e3) },
    };
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: this.uniforms,
      vertexShader: `
        attribute float aEnd; uniform float uTime; uniform vec3 uCenter, uCamVel, uBox; uniform vec4 uRoof[2]; uniform vec2 uRoofY;
        varying float vA;
        void main() {
          float speed = 17.0 + 7.0 * fract(position.x * 91.7 + position.z * 47.3);
          vec3 fall = vec3(1.6, -speed, 0.7);
          vec3 p = position * uBox + fall * uTime;
          p.xz = mod(p.xz - uCenter.xz + uBox.xz * 0.5, uBox.xz) - uBox.xz * 0.5 + uCenter.xz;
          p.y = mod(p.y - uCenter.y, uBox.y) + uCenter.y;
          float dry = 0.0;
          for (int i = 0; i < 2; i++) {
            float top = i == 0 ? uRoofY.x : uRoofY.y;
            dry = max(dry, step(uRoof[i].x, p.x) * step(p.x, uRoof[i].z) * step(uRoof[i].y, p.z) * step(p.z, uRoof[i].w) * step(p.y, top));
          }
          p -= (fall - uCamVel) * 0.028 * aEnd;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          vA = (1.0 - 0.85 * aEnd) * smoothstep(1.5, 6.0, d) * (1.0 - smoothstep(18.0, 36.0, d)) * (1.0 - dry);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vA;
        void main() { gl_FragColor = vec4(vec3(0.55, 0.64, 0.85) * vA * 0.42, 1.0); }`,
    });
    this.mesh = new THREE.LineSegments(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    scene.add(this.mesh);
    this.quality = 'standard';
    this.time = 0;
    this.prevCam = new THREE.Vector3();
    this.v = new THREE.Vector3();
  }

  setQuality(level) { this.quality = level; }
  setRoofs(roofs) { roofs.slice(0, 2).forEach((r, i) => { this.uniforms.uRoof.value[i].set(r.x0, r.z0, r.x1, r.z1); this.uniforms.uRoofY.value.setComponent(i, r.y); }); }

  // dt：雨の進む時間（スロー中は遅く、ポーズ中は 0）。realDt：カメラの速さを求める実時間
  update(dt, realDt, car, camera, on, amount) {
    this.time = (this.time + dt) % 3600;
    const u = this.uniforms;
    u.uTime.value = this.time;
    if (Number.isFinite(car.x + car.z)) u.uCenter.value.set(car.x, (car.y || 0) - Math.min(5, Math.max(0, car.y || 0) * 2), car.z); // 高い所では、下の斜面にも降るよう箱を少し下げる
    this.v.subVectors(camera.position, this.prevCam);
    this.prevCam.copy(camera.position);
    // 場所が飛んだ（リスタートなど）ときは、速さ 0 とみなす
    if (realDt > 0 && this.v.lengthSq() < 100) this.v.divideScalar(realDt).clampLength(0, 90);
    else this.v.set(0, 0, 0);
    if (!Number.isFinite(this.v.x + this.v.y + this.v.z)) this.v.set(0, 0, 0);
    u.uCamVel.value.lerp(this.v, Math.min(1, realDt * 10));
    const count = on ? Math.round(COUNT[this.quality] * Math.max(0, Math.min(MAX_SCALE, amount))) : 0;
    this.mesh.geometry.setDrawRange(0, count * 2);
    this.mesh.visible = count > 0 && !this.mesh.userData.off;
  }
}
