// 街の小物（街路樹・ゴミ箱・消火栓・ガードレール・駐車している車・光の円錐・信号機・屋上の室外機や給水タンク・アンテナ）。
// 同じ形のものは InstancedMesh 1 つにまとめて描くので、何百個置いても描画回数（ドローコール）は種類の数だけ。
// 町じゅうの小物の一覧（city.js が作る）から、プレイヤーの近くにあるものだけを選んで行列を書き換える。
// 2026-12-18：東京×ニューヨークの町に合わせて、自動販売機・電柱・提灯・赤白のアンテナ塔・コンテナ・係船柱を追加。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAYER_GLOW } from '../config.js';
import { radialTexture } from '../vehicles/carModel.js';
import { getMap } from './map.js';
import { makeVendingTexture, makeLatticeTexture, makeContainerTexture } from './cityTextures.js';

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


// 自動販売機の箱（正面の光る面は別の InstancedMesh）
function vending() {
  return merge([
    part(new THREE.BoxGeometry(0.95, 1.85, 0.75), [0.82, 0.84, 0.88], 0, 0.925, 0),
    part(new THREE.BoxGeometry(1.0, 0.08, 0.8), [0.3, 0.3, 0.33], 0, 1.89, 0),
  ]);
}
function vendFront() { const g = new THREE.PlaneGeometry(0.8, 1.6); g.translate(0, 1.0, 0.381); return g; }
// 電柱（コンクリートの柱・腕木・変圧器）
function utilityPole() {
  const C = [0.46, 0.46, 0.44], D = [0.2, 0.2, 0.22];
  return merge([
    part(new THREE.CylinderGeometry(0.13, 0.17, 9.5, 8), C, 0, 4.75, 0),
    part(new THREE.BoxGeometry(1.9, 0.1, 0.1), D, 0, 8.9, 0),
    part(new THREE.BoxGeometry(1.5, 0.1, 0.1), D, 0, 8.2, 0),
    part(new THREE.CylinderGeometry(0.28, 0.28, 0.75, 10), [0.36, 0.38, 0.4], 0.32, 6.6, 0),
    part(new THREE.BoxGeometry(0.16, 0.5, 0.06), [0.85, 0.85, 0.8], 0, 2.6, 0.16), // 番号札
  ]);
}
// 提灯（赤く光る）
function lantern() {
  const g = new THREE.SphereGeometry(0.28, 10, 7);
  g.scale(1, 1.3, 1);
  return merge([part(g, [1, 1, 1], 0, 0, 0)]);
}
// 赤白の格子のアンテナ塔（高さ 1 を縦に伸ばして使う。帯の色は頂点カラー）
function latticeMast() {
  const parts = [];
  const bands = 7;
  for (let b = 0; b < bands; b++) {
    const y0 = b / bands, y1 = (b + 1) / bands;
    const w0 = 1.6 * (1 - y0 * 0.75), w1 = 1.6 * (1 - y1 * 0.75);
    const col = b % 2 ? [0.95, 0.95, 0.95] : [0.9, 0.12, 0.08];
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const g = new THREE.BufferGeometry();
      const P = [[-w0 / 2, y0], [w0 / 2, y0], [w1 / 2, y1], [-w1 / 2, y1]].map(([x, y]) => [x, y, (w0 + (w1 - w0) * ((y - y0) / (y1 - y0))) / 2]);
      const pos = [], uv = [];
      for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...P[i]); uv.push(i === 0 || i === 3 ? 0 : 1, i < 2 ? 0 : 1); }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals();
      g.rotateY(a);
      parts.push(part(g, col));
    }
  }
  return merge(parts);
}
function container() {
  const g = new THREE.BoxGeometry(12.2, 2.59, 2.44);
  g.translate(0, 1.295, 0);
  return merge([part(g, [1, 1, 1])]);
}
function bollard() {
  return merge([part(new THREE.CylinderGeometry(0.18, 0.24, 0.6, 8), [0.12, 0.12, 0.13], 0, 0.3, 0), part(new THREE.SphereGeometry(0.2, 8, 4, 0, 6.29, 0, 1.6), [0.12, 0.12, 0.13], 0, 0.6, 0)]);
}

// ── 3 段階目：公園・広場・市場・神社・空き地の小物 ──
const blob = (r, x, y, z, k, col, det = 1, seed = 0) => {
  const g = new THREE.IcosahedronGeometry(r, det);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
    const f = 1 + 0.17 * Math.sin(vx * 3.1 + seed) * Math.cos(vz * 2.7 + seed) + 0.09 * Math.sin(vy * 5.3 + seed);
    p.setXYZ(i, vx * f, vy * f * k, vz * f);
  }
  g.computeVertexNormals();
  return part(g, col, x, y, z);
};
// 公園の木の葉（色は InstancedMesh の色で染める）：大きな冠
function parkFoliage() {
  const W = [0.62, 0.62, 0.62], L = [0.85, 0.85, 0.85];
  return merge([
    blob(2.5, 0, 5.4, 0, 0.82, W, 1, 0), blob(1.85, 1.5, 4.6, 0.5, 0.85, L, 0, 1), blob(1.75, -1.45, 4.7, -0.6, 0.85, W, 0, 2),
    blob(1.6, 0.2, 6.6, -0.9, 0.85, L, 0, 3), blob(1.5, -0.4, 4.3, 1.5, 0.85, [0.5, 0.5, 0.5], 0, 4),
  ]);
}
// 幹と、足もとの石の縁（染めない）
function parkTrunk() {
  return merge([
    part(new THREE.CylinderGeometry(0.17, 0.3, 4.6, 7), [0.2, 0.14, 0.1], 0, 2.3, 0),
    part(new THREE.CylinderGeometry(0.1, 0.16, 2.0, 5).rotateZ(-0.7), [0.2, 0.14, 0.1], 0.5, 4.4, 0),
    part(new THREE.CylinderGeometry(0.95, 1.0, 0.22, 10), [0.34, 0.33, 0.34], 0, 0.11, 0),
  ]);
}
function benchGeo() { // 横 2.1m・奥行 0.7m。座面は +z 側を向く（背もたれは -z）
  const W = [0.38, 0.24, 0.14], M = [0.12, 0.12, 0.14];
  const parts = [part(new THREE.BoxGeometry(2.0, 0.07, 0.5), W, 0, 0.48, 0.05), part(new THREE.BoxGeometry(2.0, 0.42, 0.06), W, 0, 0.82, -0.2)];
  for (const sx of [-0.88, 0.88]) { parts.push(part(new THREE.BoxGeometry(0.09, 0.5, 0.62), M, sx, 0.25, 0)); parts.push(part(new THREE.BoxGeometry(0.09, 0.5, 0.07), M, sx, 0.7, -0.22)); }
  return merge(parts);
}
// カフェのテラス：丸いテーブル・椅子 2 脚・パラソル（全体を色で染める）
function cafeGeo() {
  const parts = [
    part(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 12), [0.75, 0.75, 0.75], 0, 0.76, 0),
    part(new THREE.CylinderGeometry(0.06, 0.1, 0.76, 6), [0.3, 0.3, 0.3], 0, 0.38, 0),
    part(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), [0.5, 0.5, 0.5], 0, 1.25, 0),
    part(new THREE.ConeGeometry(1.45, 0.55, 10), [1, 1, 1], 0, 2.6, 0),
    part(new THREE.ConeGeometry(1.0, 0.2, 10), [0.8, 0.8, 0.8], 0, 2.78, 0),
  ];
  for (const a of [0.8, 3.9]) {
    const x = Math.sin(a) * 0.85, z = Math.cos(a) * 0.85;
    parts.push(part(new THREE.BoxGeometry(0.42, 0.05, 0.42), [0.55, 0.55, 0.55], x, 0.46, z, a));
    parts.push(part(new THREE.BoxGeometry(0.42, 0.45, 0.05), [0.55, 0.55, 0.55], x * 1.22, 0.7, z * 1.22, a));
  }
  return merge(parts);
}
// 屋台：台・柱 4 本・縞の屋根（縞は頂点カラーの明暗。全体を色で染める）
function stallGeo() {
  const parts = [
    part(new THREE.BoxGeometry(3.3, 0.9, 1.1), [0.45, 0.4, 0.34], 0, 0.55, 0.45),
    part(new THREE.BoxGeometry(3.4, 0.07, 1.3), [0.7, 0.66, 0.6], 0, 1.03, 0.45),
    part(new THREE.BoxGeometry(3.3, 1.3, 0.08), [0.3, 0.28, 0.26], 0, 1.0, -0.95), // 奥の壁
  ];
  for (const sx of [-1.6, 1.6]) for (const sz of [-0.95, 1.0]) parts.push(part(new THREE.BoxGeometry(0.09, 2.6, 0.09), [0.35, 0.33, 0.3], sx, 1.3, sz));
  const n = 8;
  for (let k = 0; k < n; k++) {
    const x0 = -1.85 + k * (3.7 / n), c = k % 2 ? 0.5 : 1.0;
    const g = new THREE.BufferGeometry();
    const P = [[x0, 2.78, -1.15], [x0 + 3.7 / n, 2.78, -1.15], [x0 + 3.7 / n, 2.35, 1.5], [x0, 2.35, 1.5]];
    const pos = []; for (const i of [0, 2, 1, 0, 3, 2]) pos.push(...P[i]);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    parts.push(part(g, [c, c, c]));
    const g2 = new THREE.BufferGeometry(); // 前のたれ
    const Q = [[x0, 2.35, 1.5], [x0 + 3.7 / n, 2.35, 1.5], [x0 + 3.7 / n, 2.1, 1.5], [x0, 2.1, 1.5]];
    const pos2 = []; for (const i of [0, 2, 1, 0, 3, 2]) pos2.push(...Q[i]);
    g2.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3)); g2.computeVertexNormals();
    parts.push(part(g2, [c, c, c]));
  }
  return merge(parts);
}
// 石灯籠
function stoneLantern() {
  const S = [0.46, 0.46, 0.45], S2 = [0.38, 0.38, 0.38];
  return merge([
    part(new THREE.BoxGeometry(0.62, 0.22, 0.62), S2, 0, 0.11, 0),
    part(new THREE.CylinderGeometry(0.13, 0.15, 0.95, 7), S, 0, 0.7, 0),
    part(new THREE.CylinderGeometry(0.4, 0.3, 0.14, 8), S, 0, 1.25, 0),
    part(new THREE.BoxGeometry(0.46, 0.48, 0.46), [0.3, 0.3, 0.3], 0, 1.55, 0),
    part(new THREE.ConeGeometry(0.62, 0.42, 6), S, 0, 2.0, 0),
    part(new THREE.SphereGeometry(0.1, 6, 4), S, 0, 2.28, 0),
  ]);
}
// 祠（ほこら）：石の台・木の箱・小さな屋根
function hokoraGeo() {
  return merge([
    part(new THREE.BoxGeometry(1.5, 0.35, 1.5), [0.4, 0.4, 0.4], 0, 0.175, 0),
    part(new THREE.BoxGeometry(1.0, 0.85, 0.9), [0.26, 0.17, 0.12], 0, 0.78, 0),
    part(new THREE.BoxGeometry(0.36, 0.5, 0.04), [0.04, 0.03, 0.03], 0, 0.75, 0.46),
    part(new THREE.ConeGeometry(1.0, 0.55, 4), [0.15, 0.16, 0.2], 0, 1.5, 0, Math.PI / 4),
    part(new THREE.BoxGeometry(0.1, 0.5, 0.1), [0.7, 0.08, 0.06], 0.4, 0.6, 0.62),
  ]);
}
// 資材・ドラム缶・タイヤの山
function junkGeo() {
  const parts = [];
  parts.push(part(new THREE.BoxGeometry(1.5, 0.8, 1.1), [0.38, 0.28, 0.16], -0.4, 0.4, 0.1, 0.2));
  parts.push(part(new THREE.BoxGeometry(1.1, 0.7, 1.0), [0.32, 0.25, 0.15], 0.0, 1.15, 0.0, -0.3));
  parts.push(part(new THREE.CylinderGeometry(0.4, 0.4, 1.0, 10), [0.16, 0.3, 0.5], 0.9, 0.5, -0.4));
  parts.push(part(new THREE.CylinderGeometry(0.4, 0.4, 1.0, 10), [0.5, 0.12, 0.1], 0.9, 0.5, 0.5));
  for (let k = 0; k < 3; k++) parts.push(part(new THREE.TorusGeometry(0.34, 0.14, 6, 10).rotateX(Math.PI / 2), [0.06, 0.06, 0.07], -1.0 + 0.1 * k, 0.14 + k * 0.28, -0.7 + 0.05 * k));
  return merge(parts);
}
function bushGeo() { return merge([blob(0.8, 0, 0.5, 0, 0.75, [0.16, 0.3, 0.14], 1, 1), blob(0.55, 0.6, 0.35, 0.2, 0.8, [0.2, 0.34, 0.16], 0, 2)]); }

const SIGNAL_COLORS = [new THREE.Color(3.2, 0.12, 0.08), new THREE.Color(3.2, 1.7, 0.1), new THREE.Color(0.1, 3.2, 1.0)];
const SIGNAL_OFF = [new THREE.Color(0.12, 0.02, 0.02), new THREE.Color(0.12, 0.08, 0.02), new THREE.Color(0.02, 0.1, 0.05)];
const CAR_COLORS = [0xe8eaef, 0x2a2c33, 0xc42a30, 0x3b62a8, 0xb8bcc4, 0x5f7a5c, 0xe0c890, 0x8e4bb0].map((c) => new THREE.Color(c));
export const CONTAINER_COLORS = [0xb8342a, 0x2a5fa8, 0x2f8a4a, 0xd88a1e, 0x8a8f96, 0x6a2f86, 0x1f7f86, 0xc9b23a].map((c) => new THREE.Color(c));
const VEND_COLORS = [new THREE.Color(2.2, 2.3, 2.6), new THREE.Color(2.6, 1.2, 1.2), new THREE.Color(1.2, 1.8, 2.8), new THREE.Color(2.4, 2.4, 1.5)];
const LANTERN = new THREE.Color(2.1, 0.42, 0.16);
const TREE_TINT = [new THREE.Color(0.42, 0.78, 0.3), new THREE.Color(1.1, 0.85, 0.12), new THREE.Color(1.15, 0.62, 0.78), new THREE.Color(0.17, 0.36, 0.2)];
const AWN_TINT = [new THREE.Color(1.9, 0.55, 0.5), new THREE.Color(1.9, 1.7, 1.2), new THREE.Color(0.7, 1.6, 1.0), new THREE.Color(0.7, 1.15, 2.0), new THREE.Color(2.0, 1.2, 0.4), new THREE.Color(1.6, 1.6, 1.8)];
const STONE_GLOW = new THREE.Color(3.0, 1.6, 0.6);

// 小物の種類と「低」画質で隠すもの
const LOW_HIDE = ['bin', 'hydrant', 'antenna', 'shadow', 'cone', 'vending', 'vendlight', 'pole', 'lantern', 'bollard', 'bush'];

export class Props {
  constructor(scene, blinkMat) {
    this.scene = scene;
    const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
    // 街灯の光の円錐：上ほど明るく、縁（正面から見て横の部分）ほど薄くして、霧の中の光の柱に見せる
    const cone = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true,
      uniforms: { ...THREE.UniformsLib.fog, uColor: { value: new THREE.Color(0.2, 0.15, 0.09) } },
      vertexShader: `#include <common>
        #include <fog_pars_vertex>
        varying float vY; varying float vEdge; varying vec3 vTint;
        void main() {
          vTint = vec3(1.0);
          #ifdef USE_INSTANCING_COLOR
            vTint = instanceColor;
          #endif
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
        uniform vec3 uColor; varying float vY; varying float vEdge; varying vec3 vTint;
        void main() {
          float a = (0.2 + 0.8 * vY * vY) * pow(vEdge, 1.6) * smoothstep(0.0, 0.25, vY);
          gl_FragColor = vec4(uColor * vTint * a, 1.0);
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
    const lattice = makeLatticeTexture();
    lattice.repeat.set(1, 6);
    this.defs = {
      tree: { geo: foliage(), mat: std({ roughness: 0.9 }), cast: true },
      car: { geo: parkedCar(), mat: std({ roughness: 0.32, metalness: 0.3, envMapIntensity: 1.4 }), cast: true, color: true },
      bin: { geo: bin(), mat: std({ roughness: 0.7, metalness: 0.2 }) },
      hydrant: { geo: hydrant(), mat: std({ roughness: 0.5, metalness: 0.2 }) },
      rail: { geo: guardrail(), mat: std({ roughness: 0.35, metalness: 0.75 }) },
      ac: { geo: acUnit(), mat: std({ roughness: 0.6, metalness: 0.4 }), cast: true },
      tank: { geo: waterTank(), mat: std({ roughness: 0.8 }), cast: true },
      antenna: { geo: antenna(), mat: std({ roughness: 0.5, metalness: 0.6 }) },
      cone: { geo: coneGeo, mat: cone, order: 3, color: true },
      signal: { geo: signalPole(), mat: std({ roughness: 0.5, metalness: 0.5 }) },
      lamp: { geo: lampGeo, mat: new THREE.MeshBasicMaterial({ color: 0xffffff }), glow: true, color: true },
      avlight: { geo: new THREE.OctahedronGeometry(0.32, 0), mat: blinkMat, glow: true },
      shadow: { geo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat: new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), order: 1 },
      vending: { geo: vending(), mat: std({ roughness: 0.4, metalness: 0.3 }) },
      vendlight: { geo: vendFront(), mat: new THREE.MeshBasicMaterial({ map: makeVendingTexture() }), glow: true, color: true },
      pole: { geo: utilityPole(), mat: std({ roughness: 0.8 }) },
      lantern: { geo: lantern(), mat: new THREE.MeshBasicMaterial({ color: 0xffffff }), glow: true, color: true },
      mast: { geo: latticeMast(), mat: std({ map: lattice, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.3, emissive: 0x200404 }), cast: true },
      container: { geo: container(), mat: new THREE.MeshStandardMaterial({ map: makeContainerTexture(), roughness: 0.55, metalness: 0.35 }), cast: true, color: true },
      bollard: { geo: bollard(), mat: std({ roughness: 0.6, metalness: 0.3 }) },
      ptree: { geo: parkFoliage(), mat: std({ roughness: 0.9 }), cast: true, color: true },
      ptrunk: { geo: parkTrunk(), mat: std({ roughness: 0.95 }) },
      bench: { geo: benchGeo(), mat: std({ roughness: 0.7, metalness: 0.15 }) },
      cafe: { geo: cafeGeo(), mat: std({ roughness: 0.65, side: THREE.DoubleSide }), color: true },
      stall: { geo: stallGeo(), mat: std({ roughness: 0.75, side: THREE.DoubleSide }), cast: true, color: true },
      slantern: { geo: stoneLantern(), mat: std({ roughness: 0.9 }) },
      hokora: { geo: hokoraGeo(), mat: std({ roughness: 0.85 }) },
      junk: { geo: junkGeo(), mat: std({ roughness: 0.8, metalness: 0.2 }) },
      bush: { geo: bushGeo(), mat: std({ roughness: 0.95 }) },
    };
    this.mesh = {};
    this.signals = []; // [{ index (lamp の先頭), axis, phase }]
    this.sigT = 0;
    this.low = false;
    this.high = false;
    this.items = [];
  }

  // 町じゅうの小物を登録する（種類ごとの最大数で InstancedMesh を作る）。
  // item: { t: 種類, x, y, z, r（向き）, s, sy, sz（大きさ）, c（色の番号）, phase/axis（信号） }
  setItems(items, caps) {
    this.items = items;
    for (const [k, d] of Object.entries(this.defs)) {
      const cap = Math.max(1, caps[k] || 0);
      const m = new THREE.InstancedMesh(d.geo, d.mat, cap);
      m.count = 0;
      m.castShadow = !!d.cast;
      m.receiveShadow = !!d.cast;
      if (d.glow) m.layers.enable(LAYER_GLOW);
      if (d.order) m.renderOrder = d.order;
      if (d.color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      this.scene.add(m);
      this.mesh[k] = m;
    }
    this.setDetail(this.low ? 'low' : 'standard');
  }

  // 品質「低」では細かい小物を省く
  setDetail(level) {
    this.low = level === 'low' || level === 'min';
    this.high = level === 'high';
    for (const k of LOW_HIDE) if (this.mesh[k]) this.mesh[k].visible = !this.low;
  }

  // list: 置く小物（プレイヤーの近く）
  rebuild(list) {
    const m4 = new THREE.Matrix4(), loc = new THREE.Matrix4(), lm = new THREE.Matrix4(), ry = new THREE.Matrix4();
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const col = new THREE.Color();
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
    const map = getMap(), nr = new THREE.Vector3(), qt = new THREE.Quaternion();
    // 坂の上の影は、路面の傾きに合わせて倒す（小さい影は差が見えないのでそのまま）
    const shadow = (x, y, z, sx, sz, r = 0) => {
      q.setFromAxisAngle(up, r);
      if (sx > 2 && map.zoneAt(x, z)) { const [gx, gz] = map.terrain.gradAt(x, z, y); if (gx || gz) q.premultiply(qt.setFromUnitVectors(up, nr.set(-gx, 1, -gz).normalize())); }
      loc.compose(pos.set(x, y, z), q, scl.set(sx, 1, sz)); put('shadow', loc);
    };
    for (const p of list) {
      if (p.decor && this.low) continue; // かざりは「低」で省く
      if (p.hi && !this.high) continue; // 「高」だけのかざり
      m4.compose(pos.set(p.x, p.y || 0, p.z), q.setFromAxisAngle(up, p.r || 0), scl.set(p.s || 1, p.sy || p.s || 1, p.sz || p.s || 1));
      switch (p.t) {
        case 'signal': {
          put('signal', m4);
          const first = counts.lamp;
          // 灯り（上から赤・黄・青）を箱の両側の面に置く（どちらから来る車にも見える）
          for (const side of [-1, 1]) for (let li = 0; li < 3; li++) {
            lm.makeTranslation(side * 0.22, 5.8 - li * 0.4, 4.3).multiply(ry.makeRotationY(side * Math.PI / 2));
            loc.multiplyMatrices(m4, lm);
            put('lamp', loc, SIGNAL_OFF[li]);
          }
          this.signals.push({ index: first, axis: p.axis || 0, phase: p.phase || 0 });
          break;
        }
        case 'car': {
          if (put('car', m4, CAR_COLORS[(p.c || 0) % CAR_COLORS.length]) >= 0) shadow(p.x, (p.y || 0) + 0.02, p.z, 2.6, 5.0, p.r || 0);
          break;
        }
        case 'tree': case 'bin': case 'hydrant': case 'vending': {
          put(p.t, m4);
          const k = p.t === 'tree' ? 3.6 * (p.s || 1) : 1.0;
          shadow(p.x, (p.y || 0) + 0.02, p.z, k, k);
          if (p.t === 'vending') put('vendlight', m4, VEND_COLORS[(p.c || 0) % VEND_COLORS.length]);
          break;
        }
        case 'cone': put('cone', m4, p.col ? col.setRGB(p.col[0], p.col[1], p.col[2]) : col.setRGB(1, 1, 1)); break;
        case 'lantern': put('lantern', m4, p.col ? col.setRGB(p.col[0], p.col[1], p.col[2]) : LANTERN); break;
        case 'ptree': {
          put('ptree', m4, TREE_TINT[(p.c || 0) % TREE_TINT.length]); put('ptrunk', m4);
          const k = 5.2 * (p.s || 1); shadow(p.x, (p.y || 0) + 0.02, p.z, k, k);
          break;
        }
        case 'cafe': case 'stall': put(p.t, m4, AWN_TINT[(p.c || 0) % AWN_TINT.length]); if (p.t === 'stall') shadow(p.x, (p.y || 0) + 0.02, p.z, 4.2, 3.6, p.r || 0); break;
        case 'slantern': {
          put('slantern', m4);
          for (const side of [0, Math.PI]) { lm.makeTranslation(0, 1.55, side ? -0.235 : 0.235).multiply(ry.makeRotationY(side)); loc.multiplyMatrices(m4, lm); put('lamp', loc, STONE_GLOW); }
          break;
        }
        case 'container': put('container', m4, CONTAINER_COLORS[(p.c || 0) % CONTAINER_COLORS.length]); break;
        default: put(p.t, m4);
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
    if (!lamp) return;
    for (const s of this.signals) {
      const t = (time + s.phase + (s.axis ? 5 : 0)) % 10;
      const state = t < 4 ? 2 : t < 5 ? 1 : 0; // 0 赤 1 黄 2 青
      for (let k = 0; k < 6; k++) { const li = k % 3; lamp.setColorAt(s.index + k, li === state ? SIGNAL_COLORS[li] : SIGNAL_OFF[li]); }
    }
    if (lamp.instanceColor) lamp.instanceColor.needsUpdate = true;
  }
}
