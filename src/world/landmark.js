// 町の目印：赤白の格子の鉄塔（下半分）と、アールデコ風の尖塔（上半分）を合体させた巨大な塔。高さ約 340m。
// ロータリーの中の島に立つ。霧を弱くしてあるので、町のどこからでも見える。実在の塔の再現ではない独自のデザイン。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';
import { RING } from './map.js';
import { makeLatticeTexture, makePlazaTexture } from './cityTextures.js';

// 霧を弱める（遠くでも塔が見えるように）。k は霧の濃さの倍率
export function weakFog(mat, k = 0.15) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (prev) prev(shader, r);
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
      #ifdef USE_FOG
        float fd = fogDensity * ${k.toFixed(3)};
        float fogFactor = 1.0 - exp(-fd * fd * vFogDepth * vFogDepth);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
      #endif`);
  };
  mat.customProgramCacheKey = () => 'weakfog' + k;
  return mat;
}

// 塔の上の方の飾り（金色に光るシェブロン＝山形の模様）
function chevronTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#0d0e12'; g.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 4; k++) {
    const y = 40 + k * 56;
    g.strokeStyle = k % 2 ? '#ffe7b0' : '#ffc060'; g.lineWidth = 9; g.shadowColor = '#ffcf80'; g.shadowBlur = 10;
    g.beginPath(); g.moveTo(8, y + 40); g.lineTo(128, y - 10); g.lineTo(248, y + 40); g.stroke();
    g.fillStyle = 'rgba(255,220,150,0.65)';
    for (let x = 30; x < 230; x += 34) { g.beginPath(); g.moveTo(x, y + 44); g.lineTo(x + 10, y + 30); g.lineTo(x + 20, y + 44); g.fill(); }
  }
  g.shadowBlur = 0;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function shaftTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#2a2824'; g.fillRect(0, 0, 128, 512);
  for (let x = 0; x < 128; x += 16) {
    g.fillStyle = '#4a4438'; g.fillRect(x, 0, 6, 512);
    for (let y = 4; y < 512; y += 14) { g.fillStyle = Math.random() < 0.55 ? '#ffd890' : '#1a1712'; g.fillRect(x + 8, y, 6, 9); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// 頂点カラー付きの三角形を貯める
class Tri {
  constructor() { this.p = []; this.c = []; this.uv = []; }
  quad(a, b, c, d, col, uv = [0, 0, 1, 1]) {
    const P = [a, b, c, d], U = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    for (const i of [0, 1, 2, 0, 2, 3]) { this.p.push(...P[i]); this.c.push(...(Array.isArray(col[0]) ? col[i] : col)); this.uv.push(...U[i]); }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    return g;
  }
}

// 正多角形の柱（下の半径 r0 → 上の半径 r1）
function prism(T, n, r0, r1, y0, y1, col, rot = Math.PI / n, uvRepeatU = 1, uvRepeatV = 1) {
  for (let k = 0; k < n; k++) {
    const a0 = rot + (k / n) * Math.PI * 2, a1 = rot + ((k + 1) / n) * Math.PI * 2;
    const p = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
    // 外向きになるよう a1 → a0 の順（u×v が外向き）
    T.quad(p(a1, r0, y0), p(a0, r0, y0), p(a0, r1, y1), p(a1, r1, y1), col, [0, 0, uvRepeatU, uvRepeatV]);
  }
}

export function createLandmark(quality = 'standard') {
  const group = new THREE.Group();
  group.position.set(RING.x, 0, RING.z);
  const glowParts = [];
  // ── 中の島：芝の円・縁石・光る輪 ──
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(RING.inner, RING.inner + 0.3, 0.35, 64), new THREE.MeshStandardMaterial({ map: makePlazaTexture(), roughness: 0.85 }));
  plaza.material.map.repeat.set(6, 6);
  plaza.position.y = 0.175; plaza.receiveShadow = true;
  group.add(plaza);
  const curb = new THREE.Mesh(new THREE.TorusGeometry(RING.inner + 0.1, 0.25, 6, 96), new THREE.MeshStandardMaterial({ color: 0x8a8a90, roughness: 0.6 }));
  curb.rotation.x = Math.PI / 2; curb.position.y = 0.3;
  group.add(curb);
  const ringGlow = new THREE.Mesh(new THREE.TorusGeometry(RING.inner - 0.6, 0.09, 4, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 2.4, 3.2) }));
  ringGlow.rotation.x = Math.PI / 2; ringGlow.position.y = 0.4;
  glowParts.push(ringGlow); group.add(ringGlow);

  // ── 格子の鉄塔（0〜150m）：4 本の脚が上ですぼまる。赤白の帯。下から投光器で照らされている想定で、下ほど明るい ──
  const lattice = makeLatticeTexture();
  const latMat = weakFog(new THREE.MeshBasicMaterial({ map: lattice, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide }));
  const legMat = weakFog(new THREE.MeshBasicMaterial({ vertexColors: true }));
  const T = new THREE.Group();
  group.add(T);
  const LT = new Tri(), LG = new Tri();
  const H1 = 150, B0 = 15, B1 = 4.6;
  const hw = (y) => { const t = y / H1; return B0 + (B1 - B0) * (1 - Math.pow(1 - t, 1.7)); }; // 下で大きく広がる曲線
  const bands = 12;
  const RED = [0.95, 0.16, 0.1], WHITE = [0.92, 0.9, 0.88];
  for (let b = 0; b < bands; b++) {
    const y0 = (b / bands) * H1, y1 = ((b + 1) / bands) * H1;
    const w0 = hw(y0), w1 = hw(y1);
    const lit = (y) => 0.55 + 0.6 * Math.exp(-y / 70); // 下ほど明るい
    const base = b % 2 ? WHITE : RED;
    const c0 = base.map((v) => v * lit(y0)), c1 = base.map((v) => v * lit(y1));
    const reps = Math.max(1, Math.round((w0 + w1) / 7));
    for (let k = 0; k < 4; k++) {
      // 正面の向きごとに、左右の脚の点
      const s = [[1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1], [1, -1, 1, 1]][k];
      const a0 = [s[0] * w0, y0, s[1] * w0], b0 = [s[2] * w0, y0, s[3] * w0], a1 = [s[0] * w1, y1, s[1] * w1], b1 = [s[2] * w1, y1, s[3] * w1];
      LT.quad(a0, b0, b1, a1, [c0, c0, c1, c1], [0, 0, reps, 1]);
    }
    // 脚（角の太い柱）
    for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const t = 0.9;
      const p0 = [sx * w0, y0, sz * w0], p1 = [sx * w1, y1, sz * w1];
      const o0x = [p0[0] - sx * t, y0, p0[2]], o0z = [p0[0], y0, p0[2] - sz * t];
      const o1x = [p1[0] - sx * t, y1, p1[2]], o1z = [p1[0], y1, p1[2] - sz * t];
      LG.quad(o0x, p0, p1, o1x, [c0, c0, c1, c1]);
      LG.quad(p0, o0z, o1z, p1, [c0, c0, c1, c1]);
    }
  }
  const latMesh = new THREE.Mesh(LT.build(), latMat);
  const legMesh = new THREE.Mesh(LG.build(), legMat);
  legMat.side = THREE.DoubleSide;
  T.add(latMesh, legMesh);

  // 展望台（70m と 150m）：八角形の箱。窓の帯が光る
  const deckMat = weakFog(new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.4, metalness: 0.6 }));
  const winMat = weakFog(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 2.2, 2.8) }));
  for (const [y, r, h] of [[68, hw(68) + 2.2, 7], [146, 8.8, 6]]) {
    const D = new Tri();
    prism(D, 8, r, r, y, y + h, [1, 1, 1]);
    prism(D, 8, r, r * 0.92, y + h, y + h + 1.2, [1, 1, 1]);
    const dm = new THREE.Mesh(D.build(), deckMat);
    T.add(dm);
    const W = new Tri();
    prism(W, 8, r + 0.06, r + 0.06, y + h * 0.35, y + h * 0.75, [1, 1, 1]);
    const wm = new THREE.Mesh(W.build(), winMat);
    glowParts.push(wm); T.add(wm);
  }

  // ── アールデコの尖塔（150〜340m）：角を落とした八角形の柱、段々のセットバック、金色の山形の冠、針のような先端 ──
  const shaftMat = weakFog(new THREE.MeshStandardMaterial({ map: shaftTexture(), emissiveMap: null, roughness: 0.5, metalness: 0.4 }));
  shaftMat.emissive = new THREE.Color(0.55, 0.42, 0.25);
  shaftMat.emissiveMap = shaftMat.map;
  const S = new Tri();
  const tiers = [[152, 196, 7.2, 6.8], [196, 228, 6.0, 5.6], [228, 252, 4.8, 4.4]];
  for (const [y0, y1, r0, r1] of tiers) {
    prism(S, 8, r0, r1, y0, y1, [1, 1, 1], Math.PI / 8, 4, (y1 - y0) / 30);
    prism(S, 8, r1 + 0.8, r1 + 0.8, y1 - 0.8, y1, [0.8, 0.8, 0.8], Math.PI / 8, 4, 0.05); // 段の縁
  }
  const shaft = new THREE.Mesh(S.build(), shaftMat);
  T.add(shaft);
  const crownMat = weakFog(new THREE.MeshBasicMaterial({ map: chevronTexture(), color: new THREE.Color(1.6, 1.4, 1.1) }));
  const C = new Tri();
  const crown = [[252, 266, 4.4, 3.6], [266, 278, 3.6, 2.6], [278, 288, 2.6, 1.6]];
  for (const [y0, y1, r0, r1] of crown) prism(C, 8, r0, r1, y0, y1, [1, 1, 1], Math.PI / 8, 2, 1);
  const crownMesh = new THREE.Mesh(C.build(), crownMat);
  glowParts.push(crownMesh); T.add(crownMesh);
  const needle = new THREE.Mesh(new THREE.ConeGeometry(1.3, 52, 8), weakFog(new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 0.95, roughness: 0.25, emissive: 0x332a20 })));
  needle.position.y = 288 + 26;
  T.add(needle);
  // 各段の縁に縦の光の筋（アールデコらしい縦線）
  const stripeMat = weakFog(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.9, 1.0) }));
  const SG = new Tri();
  for (const [y0, y1, r0, r1] of tiers) for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const p = (r, y, da) => [Math.cos(a + da) * (r + 0.05), y, Math.sin(a + da) * (r + 0.05)];
    SG.quad(p(r0, y0, 0.03), p(r0, y0, -0.03), p(r1, y1, -0.03), p(r1, y1, 0.03), [1, 1, 1]);
  }
  const stripes = new THREE.Mesh(SG.build(), stripeMat);
  stripes.material.side = THREE.DoubleSide;
  glowParts.push(stripes); T.add(stripes);

  // 赤い航空障害灯（点滅は city.js の blinkMat を後で差し込む）
  const avGeo = new THREE.OctahedronGeometry(0.9, 0);
  const avMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.1, 0.1), fog: false });
  const avPos = [[0, 341, 0], [0, 290, 0]];
  for (const [y] of [[75], [152], [228]]) { const r = y < 100 ? hw(68) + 2.4 : y < 200 ? 9 : 5; for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) avPos.push([sx * r, y + 6, sz * r]); }
  for (const p of avPos) { const m = new THREE.Mesh(avGeo, avMat); m.position.set(...p); glowParts.push(m); T.add(m); }

  // 投光器の光の柱（「高」画質だけ。足元から脚に沿って上へ）
  const beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.18, 0.08, 0.06), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true });
  const beams = new THREE.Group();
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const g = new THREE.CylinderGeometry(5, 0.6, 110, 12, 1, true);
    g.translate(0, 55, 0);
    const m = new THREE.Mesh(g, beamMat);
    m.position.set(sx * 19, 0, sz * 19);
    m.rotation.set(-sz * 0.13, 0, sx * 0.13);
    beams.add(m);
  }
  beams.renderOrder = 3;
  group.add(beams);

  // 塔のてっぺんから夜空を回るサーチライト 2 本（ビルに隠れても、空の光で塔の場所が分かる）。「標準」と「高」
  const skyMat = weakFog(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.09, 0.12), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), 0.1);
  const sky = new THREE.Group();
  sky.position.y = 286;
  for (let k = 0; k < 2; k++) {
    const g = new THREE.CylinderGeometry(9, 0.8, 520, 10, 1, true);
    g.translate(0, 260, 0);
    const m = new THREE.Mesh(g, skyMat);
    m.rotation.z = 0.55; m.rotation.y = k * Math.PI;
    const arm = new THREE.Group(); arm.add(m); arm.rotation.y = k * Math.PI;
    sky.add(arm);
  }
  sky.renderOrder = 3;
  group.add(sky);

  for (const m of glowParts) m.layers.enable(LAYER_GLOW);
  group.userData = {
    avMat,
    setQuality(level) { beams.visible = level === 'high'; sky.visible = level === 'high' || level === 'standard'; },
    update(t) {
      sky.rotation.y = t * 0.35;
      const on = Math.sin(t * 2.4) > 0.1;
      avMat.color.setRGB(on ? 4 : 0.2, on ? 0.1 : 0.01, on ? 0.1 : 0.01);
    },
  };
  group.userData.setQuality(quality);
  return group;
}
