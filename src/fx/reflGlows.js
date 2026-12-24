// 路面の映り込みにだけ出る、ぼんやりした光の板（街灯・車のライト・パトランプ）。
// 映り込み用のレイヤー（LAYER_GLOW）だけに置くので、ふつうのカメラには写らず、鏡像カメラにだけ写る。
// 全部まとめて 1 回の描画（InstancedBufferGeometry）。画質「低」では鏡像カメラを回さないので、更新もしない。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';

const MAX_LAMPS = 220;
const MAX_CAR = 200;
const LAMP_R = 150; // この距離より近い街灯だけ
const FLOATS = 8; // x, y, z, 幅, 高さ, r, g, b

export class ReflectionGlows {
  constructor(scene) {
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    this.data = new Float32Array((MAX_LAMPS + MAX_CAR) * FLOATS);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, FLOATS);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(this.buf, 3, 0));
    geo.setAttribute('aSize', new THREE.InterleavedBufferAttribute(this.buf, 2, 3));
    geo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(this.buf, 3, 5));
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uFogDensity: { value: scene.fog ? scene.fog.density : 0 } },
      vertexShader: `
        attribute vec3 aPos, aColor; attribute vec2 aSize; uniform float uFogDensity;
        varying vec2 vUv; varying vec3 vColor;
        void main() {
          vec4 mv = viewMatrix * vec4(aPos, 1.0);
          mv.xy += position.xy * aSize;
          float f = uFogDensity * length(mv.xyz);
          // カメラのすぐ近くの板は薄くする（画面をおおって白く飛ばさないように）
          vColor = aColor * exp(-f * f) * smoothstep(4.0, 18.0, length(mv.xyz));
          vUv = uv;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec2 vUv; varying vec3 vColor;
        void main() {
          vec2 d = vUv * 2.0 - 1.0;
          float a = max(1.0 - dot(d, d), 0.0);
          gl_FragColor = vec4(vColor * a * a, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER_GLOW);
    scene.add(this.mesh);
    this.lampCount = 0;
    this.n = 0;
    this.last = { x: 1e9, z: 1e9 };
    this.lamps = null;
  }

  put(x, y, z, w, h, r, g, b) {
    if (this.n >= MAX_LAMPS + MAX_CAR || !Number.isFinite(x + z)) return;
    const d = this.data, o = this.n++ * FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = w; d[o + 4] = h; d[o + 5] = r; d[o + 6] = g; d[o + 7] = b;
  }

  // 街灯の場所は、町の小物の一覧の「光の円錐」（街灯・投光器・広場の灯り）から作る
  buildLamps(props, px, pz) {
    if (!this.lamps) this.lamps = props.filter((p) => p.t === 'cone');
    const near = [];
    for (const p of this.lamps) {
      const d2 = (p.x - px) ** 2 + (p.z - pz) ** 2;
      if (d2 < LAMP_R * LAMP_R) near.push([d2, p]);
    }
    near.sort((a, b) => a[0] - b[0]);
    this.n = 0;
    for (const [, p] of near.slice(0, MAX_LAMPS)) {
      const h = 7 * (p.sy ?? p.s ?? 1);
      const c = p.col || [1, 0.8, 0.5];
      this.put(p.x, h + (p.y > 0.5 ? p.y : 0), p.z, 1.1, 3.6, c[0] * 2.4, c[1] * 2.4, c[2] * 2.4);
    }
    this.lampCount = this.n;
  }

  // 1 台ぶん：前の白いライトと後ろの赤いライト
  car(b, head, tail) {
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading), y = b.y || 0, t = Math.tan(b.pitch || 0) * 2.2;
    for (const s of [-0.65, 0.65]) {
      this.put(b.x + fx * 2.15 + fz * s, 0.7 + y + t, b.z + fz * 2.15 - fx * s, 0.55, 1.5, 2.2 * head, 2.0 * head, 1.6 * head);
      this.put(b.x - fx * 2.2 + fz * s, 0.8 + y - t, b.z - fz * 2.2 - fx * s, 0.5, 1.3, 2.0 * tail, 0.05 * tail, 0.08 * tail);
    }
  }

  update(game, props) {
    const P = game.player.body;
    if (Math.hypot(P.x - this.last.x, P.z - this.last.z) > 10) {
      this.last.x = P.x; this.last.z = P.z;
      this.buildLamps(props, P.x, P.z);
    }
    this.n = this.lampCount;
    this.car(P, 1.2, 1);
    for (const c of game.traffic.cars) if (c.active) this.car(c.body, 0.8, 0.7);
    for (const u of game.police.units) {
      const b = u.body;
      this.car(b, 0.8, 0.7);
      const red = u.redOn || 0, blue = u.blueOn || 0;
      this.put(b.x, 1.7 + (b.y || 0), b.z, 2.4, 3.4, 3.4 * red + 0.02 * blue, 0.04 * red + 0.35 * blue, 0.05 * red + 3.4 * blue);
    }
    this.mesh.geometry.instanceCount = this.n;
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(0, this.n * FLOATS);
    this.buf.needsUpdate = true;
  }
}
