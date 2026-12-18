// 街の小物（街路樹・ゴミ箱・消火栓・ガードレール・駐車している車・光の円錐・信号機・屋上の室外機や給水タンク・アンテナ）。
// 同じ形のものは InstancedMesh 1 つにまとめて描くので、何百個置いても描画回数（ドローコール）は種類の数だけ。
// 置く場所は街区のバリエーションごとに「ローカル座標の一覧」として持ち、街区を置き直すたびに行列だけ書き換える。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAYER_GLOW } from '../config.js';
import { hash2 } from '../util.js';
import { radialTexture } from '../vehicles/carModel.js';

// 頂点カラー付きにして、くっつけられる形にそろえる
function part(geo, col, tx = 0, ty = 0, tz = 0, ry = 0) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (ry) g.rotateY(ry);
  g.translate(tx, ty, tz);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = col[0]; c[i * 3 + 1] = col[1]; c[i * 3 + 2] = col[2]; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}
const merge = (parts) => { const g = mergeGeometries(parts); g.computeBoundingSphere(); return g; };

// 葉のかたまり：でこぼこにした球を 3 つ
function foliage() {
  const parts = [];
  const blobs = [[0, 4.3, 0, 1.75], [0.75, 3.7, 0.25, 1.3], [-0.65, 3.75, -0.4, 1.25]];
  blobs.forEach(([x, y, z, r], bi) => {
    const g = new THREE.IcosahedronGeometry(r, bi === 0 ? 1 : 0).toNonIndexed();
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const k = 1 + 0.18 * Math.sin(vx * 3.1 + bi) * Math.cos(vz * 2.7) + 0.1 * Math.sin(vy * 5.3);
      p.setXYZ(i, vx * k, vy * k * 0.85, vz * k);
    }
    g.computeVertexNormals();
    parts.push(part(g, [0.2 + bi * 0.03, 0.38 + bi * 0.04, 0.17], x, y, z));
  });
  parts.push(part(new THREE.CylinderGeometry(0.13, 0.2, 3.4, 7), [0.22, 0.15, 0.1], 0, 1.7, 0));
  // 根元の植え込みの縁
  parts.push(part(new THREE.BoxGeometry(1.4, 0.18, 1.4), [0.25, 0.25, 0.27], 0, 0.09, 0));
  return merge(parts);
}

function parkedCar() {
  const W = [0.95, 0.95, 0.95], T = [0.04, 0.04, 0.05], G = [0.05, 0.07, 0.1];
  // 屋根（キャビン）は上ほど細くして、箱っぽさを減らす
  const cab = new THREE.BoxGeometry(1.6, 0.52, 2.3);
  const cp = cab.attributes.position;
  for (let i = 0; i < cp.count; i++) if (cp.getY(i) > 0) { cp.setX(i, cp.getX(i) * 0.86); cp.setZ(i, cp.getZ(i) * 0.72 - 0.08); }
  cab.computeVertexNormals();
  const body = new THREE.BoxGeometry(1.82, 0.6, 4.3);
  const bp = body.attributes.position;
  for (let i = 0; i < bp.count; i++) if (bp.getY(i) > 0 && Math.abs(bp.getZ(i)) > 2) bp.setY(i, bp.getY(i) - 0.12); // ボンネットとトランクの先を下げる
  body.computeVertexNormals();
  const parts = [
    part(body, W, 0, 0.62, 0),
    part(cab, G, 0, 1.17, -0.25),
    part(new THREE.BoxGeometry(1.7, 0.1, 0.06), [1.6, 0.12, 0.08], 0, 0.75, -2.16), // テールランプ（消灯気味）
    part(new THREE.BoxGeometry(0.34, 0.1, 0.06), [1.3, 1.25, 1.1], 0.62, 0.72, 2.16), // ヘッドライト（消灯）
    part(new THREE.BoxGeometry(0.34, 0.1, 0.06), [1.3, 1.25, 1.1], -0.62, 0.72, 2.16),
    part(new THREE.BoxGeometry(1.86, 0.16, 4.34), [0.12, 0.12, 0.13], 0, 0.36, 0), // 下まわり（黒い樹脂）
  ];
  for (const sx of [-0.82, 0.82]) for (const sz of [-1.35, 1.35]) parts.push(part(new THREE.CylinderGeometry(0.34, 0.34, 0.26, 10).rotateZ(Math.PI / 2), T, sx, 0.34, sz));
  return merge(parts);
}

function bin() {
  return merge([
    part(new THREE.CylinderGeometry(0.32, 0.28, 0.95, 10), [0.12, 0.2, 0.16], 0, 0.5, 0),
    part(new THREE.CylinderGeometry(0.35, 0.35, 0.08, 10), [0.2, 0.22, 0.22], 0, 1.0, 0),
  ]);
}

function hydrant() {
  const R = [0.75, 0.08, 0.06];
  return merge([
    part(new THREE.CylinderGeometry(0.16, 0.19, 0.7, 10), R, 0, 0.4, 0),
    part(new THREE.SphereGeometry(0.17, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), R, 0, 0.75, 0),
    part(new THREE.CylinderGeometry(0.07, 0.07, 0.46, 8).rotateZ(Math.PI / 2), [0.8, 0.7, 0.2], 0, 0.52, 0),
    part(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 10), R, 0, 0.06, 0),
  ]);
}

function guardrail() { // 長さ 4m
  const M = [0.62, 0.64, 0.68];
  const parts = [part(new THREE.BoxGeometry(0.06, 0.32, 4.0), M, 0, 0.62, 0), part(new THREE.BoxGeometry(0.1, 0.04, 4.0), [0.4, 0.42, 0.45], 0.03, 0.62, 0)];
  for (const z of [-1.9, 0, 1.9]) parts.push(part(new THREE.BoxGeometry(0.1, 0.75, 0.1), [0.35, 0.36, 0.4], -0.08, 0.375, z));
  return merge(parts);
}

function acUnit() {
  return merge([
    part(new THREE.BoxGeometry(1.4, 0.9, 0.9), [0.55, 0.56, 0.58], 0, 0.45, 0),
    part(new THREE.CylinderGeometry(0.32, 0.32, 0.04, 8), [0.08, 0.08, 0.09], 0, 0.92, 0),
    part(new THREE.BoxGeometry(1.5, 0.08, 1.0), [0.3, 0.3, 0.32], 0, 0.04, 0),
  ]);
}

function waterTank() {
  const parts = [
    part(new THREE.CylinderGeometry(1.3, 1.3, 2.2, 14), [0.32, 0.26, 0.2], 0, 2.4, 0),
    part(new THREE.ConeGeometry(1.4, 0.7, 14), [0.25, 0.22, 0.2], 0, 3.85, 0),
  ];
  for (const [x, z] of [[0.9, 0.9], [-0.9, 0.9], [0.9, -0.9], [-0.9, -0.9]]) parts.push(part(new THREE.BoxGeometry(0.12, 1.3, 0.12), [0.2, 0.2, 0.22], x, 0.65, z));
  return merge(parts);
}

function antenna() { // 高さ 1（縦に伸ばして使う）
  return merge([
    part(new THREE.CylinderGeometry(0.06, 0.1, 1, 6), [0.35, 0.36, 0.4], 0, 0.5, 0),
    part(new THREE.BoxGeometry(1.2, 0.012, 0.04), [0.35, 0.36, 0.4], 0, 0.7, 0),
    part(new THREE.BoxGeometry(0.8, 0.012, 0.04), [0.35, 0.36, 0.4], 0, 0.82, 0),
  ]);
}

// 信号機：歩道の角に立つ柱と、道路の上へ伸びる腕、3 灯の箱（灯りは別の InstancedMesh で色を変える）
function signalPole() {
  const M = [0.16, 0.17, 0.19];
  return merge([
    part(new THREE.CylinderGeometry(0.1, 0.12, 6.2, 8), M, 0, 3.1, 0),
    part(new THREE.BoxGeometry(0.1, 0.1, 4.6), M, 0, 5.9, 2.3),
    part(new THREE.BoxGeometry(0.42, 1.25, 0.36), [0.06, 0.06, 0.07], 0, 5.4, 4.3),
    part(new THREE.BoxGeometry(0.5, 0.06, 0.4), [0.06, 0.06, 0.07], 0, 6.05, 4.3),
  ]);
}

const TYPES = ['tree', 'car', 'bin', 'hydrant', 'rail', 'ac', 'tank', 'antenna', 'cone', 'signal', 'avlight'];
const SIGNAL_COLORS = [new THREE.Color(3.2, 0.12, 0.08), new THREE.Color(3.2, 1.7, 0.1), new THREE.Color(0.1, 3.2, 1.0)];
const SIGNAL_OFF = [new THREE.Color(0.12, 0.02, 0.02), new THREE.Color(0.12, 0.08, 0.02), new THREE.Color(0.02, 0.1, 0.05)];
const CAR_COLORS = [0xe8eaef, 0x2a2c33, 0xc42a30, 0x3b62a8, 0xb8bcc4, 0x5f7a5c, 0xe0c890, 0x8e4bb0].map((c) => new THREE.Color(c));

export class Props {
  constructor(scene, blinkMat, maxSlots = 49) {
    this.scene = scene;
    const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
    // 街灯の光の円錐：上ほど明るく、縁（正面から見て横の部分）ほど薄くして、霧の中の光の柱に見せる
    const cone = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true,
      uniforms: { ...THREE.UniformsLib.fog, uColor: { value: new THREE.Color(0.2, 0.15, 0.09) } },
      vertexShader: `#include <common>
        #include <fog_pars_vertex>
        varying float vY; varying float vEdge;
        void main() {
          vec4 p = vec4(position, 1.0); vec3 n = normal;
          #ifdef USE_INSTANCING
            p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
          #endif
          vec4 mvPosition = modelViewMatrix * p;
          vec3 N = normalize(normalMatrix * n);
          vEdge = abs(dot(N, normalize(-mvPosition.xyz)));
          vY = uv.y;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `#include <common>
        #include <fog_pars_fragment>
        uniform vec3 uColor; uniform sampler2D tGrad; varying float vY; varying float vEdge;
        void main() {
          // vY は下が 0、上（灯り）が 1
          float a = (0.2 + 0.8 * vY * vY) * pow(vEdge, 1.6) * smoothstep(0.0, 0.25, vY);
          gl_FragColor = vec4(uColor * a, 1.0);
          #ifdef USE_FOG
            #ifdef FOG_EXP2
              float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
            #else
              float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
            #endif
            gl_FragColor.rgb *= 1.0 - fogFactor; // 加算なので霧の色ではなく黒へ溶かす
          #endif
        }`,
    });
    const coneGeo = new THREE.CylinderGeometry(0.22, 3.1, 7.0, 20, 1, true);
    coneGeo.translate(0, 3.5, 0);
    const lampGeo = new THREE.CircleGeometry(0.11, 10);
    lampGeo.rotateY(0);
    this.defs = {
      tree: { geo: foliage(), mat: std({ roughness: 0.9 }), per: 16, cast: true },
      car: { geo: parkedCar(), mat: std({ roughness: 0.32, metalness: 0.3, envMapIntensity: 1.4 }), per: 24, cast: true, color: true },
      bin: { geo: bin(), mat: std({ roughness: 0.7, metalness: 0.2 }), per: 8 },
      hydrant: { geo: hydrant(), mat: std({ roughness: 0.5, metalness: 0.2 }), per: 4 },
      rail: { geo: guardrail(), mat: std({ roughness: 0.35, metalness: 0.75 }), per: 24 },
      ac: { geo: acUnit(), mat: std({ roughness: 0.6, metalness: 0.4 }), per: 36, cast: true },
      tank: { geo: waterTank(), mat: std({ roughness: 0.8 }), per: 8, cast: true },
      antenna: { geo: antenna(), mat: std({ roughness: 0.5, metalness: 0.6 }), per: 8 },
      cone: { geo: coneGeo, mat: cone, per: 10, order: 3 },
      signal: { geo: signalPole(), mat: std({ roughness: 0.5, metalness: 0.5 }), per: 4 },
      lamp: { geo: lampGeo, mat: new THREE.MeshBasicMaterial({ color: 0xffffff }), per: 24, glow: true, color: true },
      avlight: { geo: new THREE.OctahedronGeometry(0.32, 0), mat: blinkMat, per: 24, glow: true },
      shadow: { geo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat: new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), per: 52, order: 1 },
    };
    this.mesh = {};
    for (const [k, d] of Object.entries(this.defs)) {
      const m = new THREE.InstancedMesh(d.geo, d.mat, d.per * maxSlots);
      m.count = 0;
      m.castShadow = !!d.cast;
      m.receiveShadow = !!d.cast;
      if (d.glow) m.layers.enable(LAYER_GLOW);
      if (d.order) m.renderOrder = d.order;
      if (d.color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(d.per * maxSlots * 3).fill(1), 3);
      m.frustumCulled = true;
      scene.add(m);
      this.mesh[k] = m;
    }
    this.signals = []; // [{ index (lamp の先頭), axis, phase }]
    this.sigT = 0;
    this.visible = { tree: true, car: true, bin: true, hydrant: true, cone: true, shadow: true };
  }

  // 品質「低」では細かい小物を省く
  setDetail(level) {
    const low = level === 'low' || level === 'min';
    for (const k of ['bin', 'hydrant', 'antenna', 'shadow', 'cone']) this.mesh[k].visible = !low;
  }

  // slots: [{ x, z, rot, props }]（props はバリエーションごとの一覧）
  rebuild(slots) {
    const m4 = new THREE.Matrix4(), slotM = new THREE.Matrix4(), loc = new THREE.Matrix4();
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const counts = {};
    for (const k of Object.keys(this.mesh)) counts[k] = 0;
    this.signals.length = 0;
    const put = (type, M, color) => {
      const mesh = this.mesh[type];
      const i = counts[type]++;
      if (i >= mesh.instanceMatrix.count) { counts[type]--; return -1; }
      mesh.setMatrixAt(i, M);
      if (color && mesh.instanceColor) mesh.setColorAt(i, color);
      return i;
    };
    for (const s of slots) {
      slotM.compose(pos.set(s.x, 0, s.z), q.setFromAxisAngle(up, s.rot), scl.set(1, 1, 1));
      for (const p of s.props) {
        loc.compose(pos.set(p.x, p.y || 0, p.z), q.setFromAxisAngle(up, p.r || 0), scl.set(p.s || 1, p.sy || p.s || 1, p.s || 1));
        m4.multiplyMatrices(slotM, loc);
        if (p.t === 'signal') {
          put('signal', m4);
          // 腕が世界の x 方向に伸びていれば、その下の道路は z 方向（＝ z 方向に走る車のための信号）
          const axis = Math.abs(m4.elements[8]) > Math.abs(m4.elements[10]) ? 1 : 0;
          const gx = Math.round(m4.elements[12] / 64), gz = Math.round(m4.elements[14] / 64);
          const phase = ((hash2(gx, gz) % 1000) / 1000) * 10;
          const first = counts.lamp;
          // 灯り（上から赤・黄・青）を箱の両側の面に置く（どちらから来る車にも見える）
          for (const side of [-1, 1]) for (let li = 0; li < 3; li++) {
            loc.compose(pos.set(p.x, 0, p.z), q.setFromAxisAngle(up, p.r || 0), scl.set(1, 1, 1));
            const lm = new THREE.Matrix4().makeTranslation(side * 0.22, 5.8 - li * 0.4, 4.3).multiply(new THREE.Matrix4().makeRotationY(side * Math.PI / 2));
            m4.multiplyMatrices(slotM, loc).multiply(lm);
            put('lamp', m4, SIGNAL_OFF[li]);
          }
          this.signals.push({ index: first, axis, phase });
          continue;
        }
        if (p.t === 'car') {
          const ci = put('car', m4, CAR_COLORS[(p.c || 0) % CAR_COLORS.length]);
          if (ci >= 0) { loc.compose(pos.set(p.x, 0.02, p.z), q.setFromAxisAngle(up, p.r || 0), scl.set(2.6, 1, 5.0)); m4.multiplyMatrices(slotM, loc); put('shadow', m4); }
          continue;
        }
        if (p.t === 'tree' || p.t === 'bin' || p.t === 'hydrant') {
          put(p.t, m4);
          const k = p.t === 'tree' ? 3.6 : 1.0;
          loc.compose(pos.set(p.x, 0.27, p.z), q.identity(), scl.set(k, 1, k)); m4.multiplyMatrices(slotM, loc); put('shadow', m4);
          continue;
        }
        put(p.t, m4);
      }
    }
    for (const [k, mesh] of Object.entries(this.mesh)) {
      mesh.count = counts[k];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.boundingSphere = null;
      if (mesh.count) mesh.computeBoundingSphere();
    }
    this.sigT = 99;
  }

  update(dt, time) {
    // 信号の色を切り替える（10 秒周期。向きの違う信号は逆の色）
    this.sigT += dt;
    if (this.sigT < 0.25) return;
    this.sigT = 0;
    const lamp = this.mesh.lamp;
    for (const s of this.signals) {
      const t = (time + s.phase + (s.axis ? 5 : 0)) % 10;
      const state = t < 4 ? 2 : t < 5 ? 1 : 0; // 0 赤 1 黄 2 青
      for (let k = 0; k < 6; k++) { const li = k % 3; lamp.setColorAt(s.index + k, li === state ? SIGNAL_COLORS[li] : SIGNAL_OFF[li]); }
    }
    if (lamp.instanceColor) lamp.instanceColor.needsUpdate = true;
  }
}

export { TYPES };
