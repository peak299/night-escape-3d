// 車のモデルをコードで生成する（外部モデル不使用）。
// ボディ・キャビンは側面プロファイルを押し出して作り、幅を絞って丸みを出す。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';
import { createCopFromTemplate } from './copModel.js';
import { createPlayerCar } from './playerCar.js';

// 読み込めた GLB のパトカー（null なら自作のパトカーを使う）
let copTemplate = null;
export function setCopTemplate(t) { copTemplate = t; }

const TYPES = {
  coupe: { len: 4.5, width: 1.98, wheelR: 0.37, wf: 1.42, wr: -1.4, hoodH: 0.82, noseH: 0.6, beltH: 0.94, deckH: 0.97, rearTop: 0.78, cowlZ: 0.75, cabRear: -1.25, roofRear: -0.55, roofFront: 0.15, roofH: 1.3, cabW: 1.56 },
  sedan: { len: 4.7, width: 1.96, wheelR: 0.37, wf: 1.5, wr: -1.45, hoodH: 0.9, noseH: 0.66, beltH: 1.0, deckH: 1.02, rearTop: 0.82, cowlZ: 0.85, cabRear: -1.35, roofRear: -0.7, roofFront: 0.3, roofH: 1.48, cabW: 1.6 },
  hatch: { len: 4.2, width: 1.9, wheelR: 0.35, wf: 1.32, wr: -1.3, hoodH: 0.92, noseH: 0.68, beltH: 1.02, deckH: 1.05, rearTop: 0.9, cowlZ: 0.7, cabRear: -1.98, roofRear: -1.7, roofFront: 0.1, roofH: 1.52, cabW: 1.58 },
  van: { len: 4.9, width: 2.0, wheelR: 0.39, wf: 1.62, wr: -1.5, hoodH: 1.05, noseH: 0.78, beltH: 1.15, deckH: 1.22, rearTop: 1.1, cowlZ: 1.15, cabRear: -2.38, roofRear: -2.3, roofFront: 0.55, roofH: 2.0, cabW: 1.8 },
};

const geoCache = new Map();

function taper(geo, o, topFrom, topAmt) {
  const pos = geo.attributes.position;
  const L = o.len / 2;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i), z = pos.getZ(i);
    const t = Math.abs(z) / L;
    const k = 1 - 0.1 * Math.pow(t, 4) - (y > topFrom ? (y - topFrom) * topAmt : 0);
    x *= k;
    pos.setX(i, x);
    uv[i * 2] = x / o.width + 0.5;
    uv[i * 2 + 1] = y / 2.2;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  pos.needsUpdate = true;
}

function buildGeometries(type) {
  if (geoCache.has(type)) return geoCache.get(type);
  const o = TYPES[type];
  const L = o.len / 2;
  const yb = 0.3;
  const wcy = o.wheelR;
  const ar = o.wheelR + 0.07;
  const s = new THREE.Shape();
  s.moveTo(-L + 0.05, yb);
  s.lineTo(-L - 0.02, o.rearTop - 0.18);
  s.lineTo(-L, o.rearTop);
  s.lineTo(-L + 0.18, o.deckH);
  s.lineTo(o.cabRear, o.deckH + 0.02);
  s.lineTo(o.cowlZ, o.beltH);
  s.lineTo(L - 0.32, o.hoodH);
  s.lineTo(L - 0.04, o.noseH);
  s.lineTo(L, o.noseH - 0.16);
  s.lineTo(L - 0.06, yb);
  s.lineTo(o.wf + ar, yb);
  s.lineTo(o.wf + ar, wcy);
  s.absarc(o.wf, wcy, ar, 0, Math.PI, false);
  s.lineTo(o.wf - ar, yb);
  s.lineTo(o.wr + ar, yb);
  s.lineTo(o.wr + ar, wcy);
  s.absarc(o.wr, wcy, ar, 0, Math.PI, false);
  s.lineTo(o.wr - ar, yb);
  s.lineTo(-L + 0.05, yb);
  const bevel = 0.08;
  const depth = o.width - bevel * 2;
  const body = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.05, bevelSegments: 3, curveSegments: 10 });
  body.translate(0, 0, -depth / 2);
  body.rotateY(-Math.PI / 2);
  taper(body, o, 0.7, 0.16);

  // キャビン（ガラス）
  const c = new THREE.Shape();
  c.moveTo(o.cabRear + 0.05, o.deckH - 0.02);
  c.lineTo(o.roofRear, o.roofH);
  c.lineTo(o.roofFront, o.roofH);
  c.lineTo(o.cowlZ + 0.04, o.beltH - 0.03);
  c.lineTo(o.cabRear + 0.05, o.deckH - 0.02);
  const cd = o.cabW - 0.1;
  const cabin = new THREE.ExtrudeGeometry(c, { depth: cd, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.03, bevelSegments: 2 });
  cabin.translate(0, 0, -cd / 2);
  cabin.rotateY(-Math.PI / 2);
  const topK = 1 - (o.roofH - o.beltH) * 0.32;
  {
    const pos = cabin.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const f = (y - o.beltH) / (o.roofH - o.beltH);
      pos.setX(i, pos.getX(i) * (1 - Math.max(0, f) * (1 - topK)));
    }
  }
  // ルーフパネル
  const roofLen = o.roofFront - o.roofRear + 0.1;
  const roof = new THREE.BoxGeometry(o.cabW * topK * 0.98, 0.07, roofLen);
  roof.translate(0, o.roofH + 0.04, (o.roofFront + o.roofRear) / 2);

  // タイヤ（回転体）とリム
  const R = o.wheelR;
  const prof = [
    new THREE.Vector2(R * 0.62, -0.15), new THREE.Vector2(R * 0.9, -0.16), new THREE.Vector2(R, -0.11),
    new THREE.Vector2(R, 0.11), new THREE.Vector2(R * 0.9, 0.16), new THREE.Vector2(R * 0.62, 0.15),
  ];
  const tire = new THREE.LatheGeometry(prof, 22);
  tire.rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(R * 0.64, R * 0.6, 0.3, 18);
  rim.rotateZ(Math.PI / 2);
  const spokes = [];
  for (let i = 0; i < 5; i++) {
    const b = new THREE.BoxGeometry(0.05, R * 1.15, 0.07);
    b.translate(0, R * 0.28, 0);
    b.rotateX((i / 5) * Math.PI * 2);
    b.translate(0.15, 0, 0);
    spokes.push(b);
  }
  const hub = new THREE.CylinderGeometry(0.07, 0.07, 0.34, 8);
  hub.rotateZ(Math.PI / 2);
  spokes.push(hub);
  const spokeGeo = mergeSimple(spokes);

  const res = { o, body, cabin, roof, tire, rim, spokeGeo };
  geoCache.set(type, res);
  return res;
}

// 位置・法線・UV だけの簡易マージ
export function mergeSimple(geos) {
  let n = 0;
  const list = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

// 共通マテリアル
let shared = null;
function sharedMats() {
  if (shared) return shared;
  shared = {
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0a0d14, metalness: 0.9, roughness: 0.06, clearcoat: 1, envMapIntensity: 1.6 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.85 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xb8bcc4, metalness: 1, roughness: 0.25 }),
    darkRim: new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.9, roughness: 0.35 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.5, metalness: 0.3 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 1, roughness: 0.15 }),
    head: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 4, 3.6) }),
    headDim: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.0) }),
    indicator: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 1.2, 0.1) }),
  };
  return shared;
}

function stripeTexture(kind) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const g = c.getContext('2d');
  if (kind === 'police') {
    // 上半分白・下半分黒のツートン（v=y/2.2）
    g.fillStyle = '#0b0b0e'; g.fillRect(0, 0, 64, 256);
    const ySplit = 256 - (0.7 / 2.2) * 256;
    g.fillStyle = '#f2f4f8'; g.fillRect(0, 0, 64, ySplit);
    g.fillStyle = '#c00018'; g.fillRect(0, ySplit - 3, 64, 3);
  } else {
    // プレイヤー：中央の 2 本ストライプ
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 256);
    g.fillStyle = '#16181d';
    g.fillRect(25, 0, 5, 256); g.fillRect(34, 0, 5, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

function textDecal(text, color, bg) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 96);
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, 512, 96); }
  g.font = 'italic 900 64px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(text, 256, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let policeDecal = null;
let radial = null;
export function radialTexture() {
  if (radial) return radial;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  radial = new THREE.CanvasTexture(c);
  return radial;
}

// 接地影（ぼかした黒い楕円）の材質
export function blobMaterial() {
  const M = sharedMats();
  if (!M.blob) M.blob = new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0x000000, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  return M.blob;
}

// ヘッドライトの光の筋（フォグの中に見える円すい）の材質
export function beamMaterial() {
  const M = sharedMats();
  if (!M.beam) {
    M.beam = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(0.55, 0.5, 0.42) } },
      vertexShader: 'varying float vT; varying vec3 vN; varying vec3 vV; void main(){ vT = 0.5 - position.y / 18.0; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uColor; varying float vT; varying vec3 vN; varying vec3 vV; void main(){ float edge = pow(abs(dot(vN, vV)), 1.5); float a = pow(1.0 - clamp(vT,0.0,1.0), 2.2) * edge * 0.22; gl_FragColor = vec4(uColor * a, 1.0); }',
    });
  }
  return M.beam;
}

/**
 * @param {object} opt { type, color, role: 'player'|'police'|'civilian' }
 */
export function createCarModel(opt = {}) {
  const type = opt.type || 'sedan';
  const role = opt.role || 'civilian';
  if (role === 'player') return createPlayerCar({ blobMat: blobMaterial(), beamMat: beamMaterial(), radial: radialTexture() });
  if (role === 'police' && copTemplate) return createCopFromTemplate(copTemplate, blobMaterial());
  const G = buildGeometries(type);
  const o = G.o;
  const M = sharedMats();
  const L = o.len / 2;

  const group = new THREE.Group();
  const chassis = new THREE.Group();
  group.add(chassis);

  let paint;
  if (role === 'police') {
    paint = new THREE.MeshPhysicalMaterial({ map: stripeTexture('police'), metalness: 0.3, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 });
  } else if (role === 'player') {
    const tex = stripeTexture('player');
    paint = new THREE.MeshPhysicalMaterial({ color: opt.color || 0xff1f4b, map: tex, metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04 });
  } else {
    paint = new THREE.MeshPhysicalMaterial({ color: opt.color || 0x3355aa, metalness: 0.5, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.1 });
  }
  const body = new THREE.Mesh(G.body, paint);
  body.castShadow = true;
  chassis.add(body);
  const cabin = new THREE.Mesh(G.cabin, M.glass);
  cabin.castShadow = true;
  chassis.add(cabin);
  const roof = new THREE.Mesh(G.roof, role === 'police' ? paint : paint);
  chassis.add(roof);

  // 接地影（ぼかした黒い楕円）
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(o.width + 1.4, o.len + 1.6), blobMaterial());
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.035;
  blob.renderOrder = 1;
  group.add(blob);

  // 下回りの黒いスカート
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(o.width * 0.92, 0.16, o.len * 0.92), M.trim);
  skirt.position.y = 0.3;
  chassis.add(skirt);

  // グリル
  const grille = new THREE.Mesh(new THREE.BoxGeometry(o.width * 0.5, 0.16, 0.08), M.trim);
  grille.position.set(0, o.noseH - 0.24, L - 0.02);
  chassis.add(grille);

  // ヘッドライト
  const headMat = role === 'police' ? M.headDim : M.head;
  const headGeo = new THREE.BoxGeometry(0.46, 0.12, 0.1);
  const heads = [];
  for (const sx of [-1, 1]) {
    const h = new THREE.Mesh(headGeo, headMat);
    h.position.set(sx * (o.width / 2 - 0.36), o.noseH - 0.04, L - 0.1);
    h.rotation.x = -0.35;
    h.layers.enable(LAYER_GLOW);
    chassis.add(h);
    heads.push(h);
  }
  // テールランプ（ブレーキで明るく）
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.05, 0.08) });
  const tailGeo = new THREE.BoxGeometry(0.5, 0.11, 0.08);
  for (const sx of [-1, 1]) {
    const t = new THREE.Mesh(tailGeo, tailMat);
    t.position.set(sx * (o.width / 2 - 0.34), o.rearTop + 0.06, -L + 0.06);
    t.rotation.x = 0.5;
    t.layers.enable(LAYER_GLOW);
    chassis.add(t);
  }
  if (role === 'player') {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(o.width * 0.5, 0.035, 0.06), tailMat);
    bar.position.set(0, o.rearTop + 0.08, -L + 0.04);
    bar.rotation.x = 0.5;
    bar.layers.enable(LAYER_GLOW);
    chassis.add(bar);
  }
  // ミラー
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.14), role === 'police' ? M.trim : paint);
    m.position.set(sx * (o.width / 2 + 0.05), o.beltH + 0.1, o.cowlZ - 0.15);
    chassis.add(m);
  }
  // マフラー
  const exhausts = [];
  for (const sx of role === 'player' ? [-1, 1] : [1]) {
    const e = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.25, 10), M.chrome);
    e.rotation.x = Math.PI / 2;
    e.position.set(sx * 0.45, 0.34, -L - 0.02);
    chassis.add(e);
    exhausts.push(new THREE.Vector3(sx * 0.45, 0.34, -L - 0.2));
  }

  let lightbar = null;
  let underglow = null;
  if (role === 'player') {
    // ヘッドライトのビーム
    const beamGeo = new THREE.ConeGeometry(3.2, 18, 20, 1, true);
    beamGeo.translate(0, -9, 0);
    beamGeo.rotateX(-Math.PI / 2);
    for (const sx of [-1, 1]) {
      const beam = new THREE.Mesh(beamGeo, beamMaterial());
      beam.position.set(sx * (o.width / 2 - 0.36), o.noseH - 0.04, L - 0.05);
      beam.rotation.x = 0.06;
      beam.renderOrder = 7;
      chassis.add(beam);
    }
    // スポイラー
    const wing = new THREE.Mesh(new THREE.BoxGeometry(o.width * 0.92, 0.05, 0.34), M.trim);
    wing.position.set(0, o.deckH + 0.3, -L + 0.32);
    chassis.add(wing);
    for (const sx of [-0.55, 0.55]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.12), M.trim);
      post.position.set(sx, o.deckH + 0.15, -L + 0.34);
      chassis.add(post);
    }
    // アンダーネオン
    const ugMat = new THREE.MeshBasicMaterial({ map: radialTexture(), color: new THREE.Color(0.1, 0.9, 1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    underglow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 6.4), ugMat);
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.y = 0.04;
    underglow.layers.enable(LAYER_GLOW);
    group.add(underglow);
  }
  if (role === 'police') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.1, 0.32), M.trim);
    base.position.set(0, o.roofH + 0.12, (o.roofFront + o.roofRear) / 2 - 0.05);
    chassis.add(base);
    const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.05, 0.05) });
    const blue = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.02, 0.12, 2.6) });
    const lg = new THREE.BoxGeometry(0.55, 0.13, 0.28);
    const lr = new THREE.Mesh(lg, red); lr.position.set(-0.32, o.roofH + 0.22, base.position.z);
    const lb = new THREE.Mesh(lg, blue); lb.position.set(0.32, o.roofH + 0.22, base.position.z);
    lr.layers.enable(LAYER_GLOW); lb.layers.enable(LAYER_GLOW);
    chassis.add(lr, lb);
    // グリル内のストロボ
    const sr = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.05), red); sr.position.set(-0.25, o.noseH - 0.24, L + 0.03);
    const sb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.05), blue); sb.position.set(0.25, o.noseH - 0.24, L + 0.03);
    sr.layers.enable(LAYER_GLOW); sb.layers.enable(LAYER_GLOW);
    chassis.add(sr, sb);
    lightbar = { red, blue, phase: Math.random() };
    // ドアの架空の表記
    if (!policeDecal) policeDecal = textDecal('PURSUIT', '#10131a', null);
    const dm = new THREE.MeshBasicMaterial({ map: policeDecal, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const sx of [-1, 1]) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.32), dm);
      d.position.set(sx * (o.width / 2 + 0.005), 0.82, -0.15);
      d.rotation.y = sx * Math.PI / 2;
      chassis.add(d);
    }
  }

  // ホイール
  const wheels = [];
  const rimMat = role === 'player' ? M.darkRim : M.rim;
  for (const [sx, wz, front] of [[-1, o.wf, true], [1, o.wf, true], [-1, o.wr, false], [1, o.wr, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * (o.width / 2 - 0.2), o.wheelR, wz);
    const spin = new THREE.Group();
    pivot.add(spin);
    const tire = new THREE.Mesh(G.tire, M.tire);
    tire.castShadow = true;
    const rim = new THREE.Mesh(G.rim, rimMat);
    const sp = new THREE.Mesh(G.spokeGeo, rimMat);
    if (sx < 0) sp.scale.x = -1;
    spin.add(tire, rim, sp);
    group.add(pivot);
    wheels.push({ pivot, spin, front });
  }

  return {
    group, chassis, wheels, tailMat, heads, lightbar, blob, underglow, exhausts, paint,
    dims: { len: o.len, width: o.width, roofH: o.roofH },
    rearWheels: [new THREE.Vector3(-(o.width / 2 - 0.2), 0, o.wr), new THREE.Vector3(o.width / 2 - 0.2, 0, o.wr)],
  };
}

// 車の影と車の下の光（mesh）を路面に置く。ふだんは車体と一緒に動くだけ。
// 浮いている間は車から切り離して、真下の路面に（路面の傾きに合わせて）残す：影が離れて見えるので、跳んでいることがわかる
const _up = new THREE.Vector3(0, 1, 0), _nr = new THREE.Vector3(), _qr = new THREE.Quaternion(), _qy = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
function layOnRoad(mesh, model, car, flatY, slopeY) {
  if (!mesh) return;
  if (car.air && car.airH > 0.05) {
    _qi.copy(model.group.quaternion).invert();
    _nr.set(-(car.gradX || 0), 1, -(car.gradZ || 0)).normalize();
    _qr.setFromUnitVectors(_up, _nr).multiply(_qy.setFromAxisAngle(_up, car.heading)).multiply(_flat);
    mesh.quaternion.copy(_qi).multiply(_qr);
    mesh.position.set(0, car.hs + slopeY - car.y, 0).applyQuaternion(_qi);
    mesh.userData.apart = true;
    return;
  }
  if (mesh.userData.apart) { mesh.userData.apart = false; mesh.quaternion.copy(_flat); mesh.position.set(0, 0, 0); }
  mesh.position.y = car.flat === false ? slopeY : flatY; // 坂では路面が曲がっているので、路面にもぐらないよう少し上げる
}

// 物理状態を見た目へ反映
export function syncCarModel(model, car, dt) {
  model.group.position.set(car.x, car.y || 0, car.z);
  // 坂の傾き（平地では 0）。向き → 前後 → 左右の順に回す
  model.group.rotation.set(-(car.pitch || 0), car.heading, car.roll || 0, 'YXZ');
  model.chassis.position.y = car.sus || 0; // 着地したときの沈み込み
  layOnRoad(model.blob, model, car, 0.035, 0.08);
  layOnRoad(model.underglow, model, car, 0.04, 0.13);
  for (const w of model.wheels) {
    w.spin.rotation.x = car.wheelSpin * (model.spinScale || 1);
    if (w.front) w.pivot.rotation.y = car.wheelAngle;
  }
  // 車体のロールとピッチ
  const roll = Math.max(-0.07, Math.min(0.07, car.yawRate * car.vF * 0.0028));
  const pitch = Math.max(-0.05, Math.min(0.05, -car.accelLong * 0.0018));
  model.chassis.rotation.z += (roll - model.chassis.rotation.z) * Math.min(1, dt * 6);
  model.chassis.rotation.x += (pitch - model.chassis.rotation.x) * Math.min(1, dt * 5);
  const brake = car.braking ? 1 : 0;
  if (model.setBrake) model.setBrake(brake);
  else model.tailMat.color.setRGB(1.6 + brake * 4, 0.05 + brake * 0.1, 0.08 + brake * 0.1);
}
