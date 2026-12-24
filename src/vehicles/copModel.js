// パトカーの 3D モデル（GLB）を読み込み、ゲームの車として使える形に組み直す。
// モデル: "Fairheaven LT '80 Cop Cruiser" by Daniel Zhabotinsky (CC BY 4.0)
//   ロゴ・州名・警察表記を消し、テクスチャを縮小した版を使用（scripts/tools/optimize-cop-model.mjs）。
// 読み込みに失敗したときは null を返し、呼び出し側は自作のパトカーを使う。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAYER_GLOW } from '../config.js';

// ── 見た目の調整用の数値 ──
const COP = {
  length: 4.75, // 車の長さ（m）。当たり判定は変えず、見た目の大きさだけが変わる
  headGlow: 1.1, // ヘッドライトの光る強さ（大きいと路面の映り込みが白くにじむ）
  tailGlow: 1.1, // テールランプのふだんの光る強さ
  brakeGlow: 4.0, // ブレーキ時に足される光る強さ
};

/** GLB を読み込んでテンプレート（形と材質のセット）を作る。失敗したら null */
export async function loadCopTemplate(url, timeoutMs = 12000) {
  try {
    const gltf = await Promise.race([
      new GLTFLoader().loadAsync(url),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    return buildTemplate(gltf.scene);
  } catch (e) {
    console.warn('[cop model] 読み込みに失敗したので自作のパトカーを使います:', e && e.message);
    return null;
  }
}

function toStandard(m, cache) {
  if (cache.has(m)) return cache.get(m);
  const s = new THREE.MeshStandardMaterial({
    name: m.name, color: m.color, map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap, metalnessMap: m.metalnessMap,
    roughness: m.roughness, metalness: m.metalness, transparent: m.transparent, opacity: m.opacity, side: m.side,
    depthWrite: !m.transparent,
  });
  if (m.normalMap) s.normalScale.copy(m.normalScale);
  if (/Bodymat/.test(m.name)) { s.envMapIntensity = 1.3; s.roughness = Math.min(s.roughness, 0.3); }
  if (/Transperent/.test(m.name)) { s.color.setScalar(0.55); s.envMapIntensity = 1.5; s.opacity = 0.85; }
  cache.set(m, s);
  return s;
}

function cleanGeo(g) {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position);
  out.setAttribute('normal', g.attributes.normal);
  if (g.attributes.uv) out.setAttribute('uv', g.attributes.uv);
  else out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (g.index) out.setIndex(g.index);
  return g.index ? out : out;
}

function buildTemplate(root) {
  root.updateMatrixWorld(true);
  // モデルは +X が前・Y が上。ゲームは +Z が前なので Y 軸まわりに -90° 回し、大きさと位置を合わせる
  const rot = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const b = new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position).applyMatrix4(o.matrixWorld).applyMatrix4(rot);
    box.union(b);
  });
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = COP.length / size.z;
  const fit = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z)).multiply(rot);

  const cache = new Map();
  const groups = new Map(); // 材質ごとにまとめて描画回数を減らす
  const wheels = [];
  let head = null, tail = null;
  const lightbarBox = new THREE.Box3();
  const headBox = new THREE.Box3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const name = o.name;
    const g = cleanGeo(o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(fit, o.matrixWorld)));
    g.computeBoundingBox();
    const mat = toStandard(o.material, cache);
    const wm = name.match(/WheelStamp_(FL|FR|RL|RR)/);
    if (wm) {
      const c = g.boundingBox.getCenter(new THREE.Vector3());
      g.translate(-c.x, -c.y, -c.z);
      wheels.push({ geo: g, mat, pos: c, front: wm[1][0] === 'F' });
      return;
    }
    if (/Lightbar_Glass/.test(name)) { lightbarBox.union(g.boundingBox); return; } // 自前の赤青ライトに置き換える
    if (/Headlights001/.test(name)) { head = { geo: g, mat }; headBox.copy(g.boundingBox); return; }
    if (/Brakelights001/.test(name)) { tail = { geo: g, mat }; return; }
    if (!groups.has(mat)) groups.set(mat, []);
    groups.get(mat).push(g);
  });
  const parts = [];
  for (const [mat, list] of groups) {
    const geo = list.length > 1 ? mergeGeometries(list, false) : list[0];
    if (geo) parts.push({ geo, mat, shadow: !mat.transparent });
  }
  // 光る材質
  const headMat = head && head.mat.clone();
  if (headMat) { headMat.emissive.setRGB(1, 0.97, 0.9); headMat.emissiveMap = headMat.map; headMat.emissiveIntensity = COP.headGlow; }
  const finalBox = new THREE.Box3();
  for (const p of parts) { p.geo.computeBoundingBox(); finalBox.union(p.geo.boundingBox); }
  const wheelR = wheels.length ? wheels[0].geo.boundingBox.max.y : 0.3;
  return { parts, wheels, head: head && { geo: head.geo, mat: headMat }, tail, lightbarBox, headBox, box: finalBox, wheelR };
}

let decalTex = null;
function pursuitDecal() {
  if (decalTex) return decalTex;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.font = 'italic 900 64px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#10131a';
  g.fillText('PURSUIT', 256, 52);
  decalTex = new THREE.CanvasTexture(c);
  decalTex.colorSpace = THREE.SRGBColorSpace;
  return decalTex;
}

/** テンプレートから 1 台分のパトカーを作る（形と多くの材質は全台で共有） */
export function createCopFromTemplate(T, blobMat) {
  const group = new THREE.Group();
  const chassis = new THREE.Group();
  group.add(chassis);
  for (const p of T.parts) {
    const m = new THREE.Mesh(p.geo, p.mat);
    m.castShadow = p.shadow;
    chassis.add(m);
  }
  const heads = [];
  if (T.head) {
    const h = new THREE.Mesh(T.head.geo, T.head.mat);
    h.layers.enable(LAYER_GLOW);
    chassis.add(h);
    heads.push(h);
  }
  // テールランプ（ブレーキで明るく）。台ごとに明るさが違うので材質は 1 台ずつ
  let tailMat = null;
  if (T.tail) {
    tailMat = T.tail.mat.clone();
    tailMat.emissive.setRGB(1, 0.12, 0.1);
    tailMat.emissiveMap = tailMat.map;
    tailMat.emissiveIntensity = COP.tailGlow;
    const t = new THREE.Mesh(T.tail.geo, tailMat);
    t.layers.enable(LAYER_GLOW);
    chassis.add(t);
  }
  // 赤青のパトランプ（モデルのライトバーのガラスに重ねる）
  const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.05, 0.05) });
  const blue = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.02, 0.12, 2.6) });
  const lb = T.lightbarBox;
  if (!lb.isEmpty()) {
    const sz = lb.getSize(new THREE.Vector3()), c = lb.getCenter(new THREE.Vector3());
    const geo = new THREE.BoxGeometry(sz.x * 0.47, sz.y * 1.02, sz.z * 1.04);
    const lr = new THREE.Mesh(geo, red); lr.position.set(c.x - sz.x * 0.25, c.y, c.z);
    const lbm = new THREE.Mesh(geo, blue); lbm.position.set(c.x + sz.x * 0.25, c.y, c.z);
    lr.layers.enable(LAYER_GLOW); lbm.layers.enable(LAYER_GLOW);
    chassis.add(lr, lbm);
  }
  // グリル内のストロボ
  if (!T.headBox.isEmpty()) {
    const hb = T.headBox;
    const y = hb.min.y - 0.04, z = hb.max.z + 0.02;
    const sg = new THREE.BoxGeometry(0.16, 0.05, 0.04);
    const sr = new THREE.Mesh(sg, red); sr.position.set(-0.22, y, z);
    const sb = new THREE.Mesh(sg, blue); sb.position.set(0.22, y, z);
    sr.layers.enable(LAYER_GLOW); sb.layers.enable(LAYER_GLOW);
    chassis.add(sr, sb);
  }
  // ドアの架空の表記「PURSUIT」
  const B = T.box;
  const dm = new THREE.MeshBasicMaterial({ map: pursuitDecal(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const sx of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.28), dm);
    d.position.set(sx * (B.max.x + 0.004), 0.78, -0.25);
    d.rotation.y = sx * Math.PI / 2;
    chassis.add(d);
  }
  // 接地影
  const len = B.max.z - B.min.z, wid = B.max.x - B.min.x;
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(wid + 1.3, len + 1.5), blobMat);
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.035;
  blob.renderOrder = 1;
  group.add(blob);
  // ホイール（前輪はハンドルで切れ、全輪が回る）
  const wheels = [];
  for (const w of T.wheels) {
    const pivot = new THREE.Group();
    pivot.position.copy(w.pos);
    const spin = new THREE.Group();
    pivot.add(spin);
    const m = new THREE.Mesh(w.geo, w.mat);
    m.castShadow = true;
    spin.add(m);
    group.add(pivot);
    wheels.push({ pivot, spin, front: w.front });
  }
  const rear = T.wheels.filter((w) => !w.front);
  return {
    group, chassis, wheels, tailMat, heads, lightbar: { red, blue, phase: Math.random() }, blob, underglow: null,
    exhausts: [new THREE.Vector3(0.45, 0.3, B.min.z - 0.15)], paint: null,
    dims: { len, width: wid, roofH: B.max.y },
    rearWheels: rear.map((w) => new THREE.Vector3(w.pos.x, 0, w.pos.z)),
    spinScale: 0.36 / T.wheelR, // 物理側はタイヤ半径 0.36m で回転量を出しているので補正
    setBrake(b) { if (tailMat) tailMat.emissiveIntensity = COP.tailGlow + b * COP.brakeGlow; },
  };
}
