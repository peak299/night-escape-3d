// プレイヤー車：オリジナルの「近未来のレトロなくさび形スポーツカー」をコードで作る（外部モデル不使用・ロゴなし）。
// 車体は箱の組み合わせではなく、断面（角の丸い四角＝スーパー楕円）を前後に並べてつないだ曲面（ロフト）で作る。
// 座標：+Z が前、X が横、Y が上。原点は車の中心の真下（地面）。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';

// ════════════════════════════════════════════════════════════════
//  見た目の調整用の数値
// ════════════════════════════════════════════════════════════════
const CAR = {
  L: 2.2, // 車の長さの半分（m）
  wheelR: { front: 0.31, rear: 0.33 }, // タイヤの半径（後ろを少し大きく）
  wheelZ: { front: 1.36, rear: -1.3 }, // 前輪・後輪の位置
  track: 0.8, // タイヤの横位置（中心からの距離）
  metalColor: 0xe8ebf0, // 金属の地の色（明るいほど銀色に見える）
  metalness: 0.8, // 金属っぽさ（1 だと周りを映すだけで、夜は黒っぽく見える）
  metalRough: 0.46, // ブラッシュドメタルのざらつき（小さいほど鏡のように映り込むが、月明かりの白いテカりも強くなる）
  metalEnv: 1.1, // 周りのネオンの映り込みの強さ（大きいと白くにじんでまぶしい）
  brushAniso: 0, // 光沢を筋状に伸ばす強さ。月明かりが車体全体に白い帯として広がるので0（筋はラフネスのテクスチャで出す）
  glow: { // 光の色と強さ（1 を超えるとブルームで光って見える）
    head: [1.25, 1.3, 1.4], // ヘッドライト（白）
    under: [0.08, 0.8, 1.5], // アンダーグロー（青）
    exhaust: [1.2, 0.45, 0.12], // 排気口のふだんの光（オレンジ）
    exhaustNitro: [0.5, 1.1, 3.4], // ニトロ中の排気口（青白）
  },
};

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
// 区分直線をなめらかにつなぐ（[[z, 値], ...] は z の大きい順でなくてよい）
function curve(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  return (z) => {
    if (z <= p[0][0]) return p[0][1];
    for (let i = 1; i < p.length; i++) {
      if (z <= p[i][0]) { const t = (z - p[i - 1][0]) / (p[i][0] - p[i - 1][0]); return lerp(p[i - 1][1], p[i][1], t * t * (3 - 2 * t)); }
    }
    return p[p.length - 1][1];
  };
}

// ── ブラッシュドメタルのテクスチャ（前後方向の細かい筋） ──
let brushed = null;
function brushedTextures() {
  if (brushed) return brushed;
  const W = 256, H = 1024;
  const mk = (fn) => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rows = new Float32Array(H);
    for (let y = 0; y < H; y++) rows[y] = rnd();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const streak = rows[y] * 0.7 + rows[(y + 1) % H] * 0.3;
        const dash = rnd() < 0.004 ? 1 : 0;
        const v = fn(streak, dash);
        const i = (y * W + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const rough = mk((s, d) => 255 * (0.78 + s * 0.22 - d * 0.12));
  const color = mk((s, d) => 255 * (0.88 + s * 0.12 - d * 0.06));
  color.colorSpace = THREE.SRGBColorSpace;
  brushed = { rough, color };
  return brushed;
}

// ── ロフト（断面をつないだ曲面） ──
// sec(z) → { w: 半幅, yb: 下端, yt: 上端, ym: いちばん幅が広い高さ, nT/nB: 角の丸さ（大きいほど角張る）, tumble: 上すぼまり, arch: (x)=>そのxでの下端の持ち上げ }
function loft(zs, sec, M, opts = {}) {
  const N = zs.length;
  const pos = new Float32Array(N * (M + 1) * 3);
  const uv = new Float32Array(N * (M + 1) * 2);
  const L2 = opts.uLen || 4.4;
  for (let i = 0; i < N; i++) {
    const z = zs[i];
    const S = sec(z);
    for (let j = 0; j <= M; j++) {
      const th = -Math.PI / 2 + (j / M) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      const top = s > 0;
      const ex = 2 / (top ? S.nT : S.nB);
      let x = S.w * Math.sign(c) * Math.pow(Math.abs(c), ex);
      if (top) x *= 1 - S.tumble * s * s;
      let y = S.ym + (top ? S.yt - S.ym : S.ym - S.yb) * Math.sign(s) * Math.pow(Math.abs(s), ex);
      if (S.arch) {
        const a = S.arch(Math.abs(x));
        if (a > y) y = a;
      }
      const k = (i * (M + 1) + j);
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      uv[k * 2] = (z + L2 / 2) / L2 * (opts.uRep || 3);
      uv[k * 2 + 1] = j / M * (opts.vRep || 2);
    }
  }
  const idx = [];
  const groupOf = [];
  for (let i = 0; i < N - 1; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * (M + 1) + j, b = a + 1, c = a + (M + 1), d = c + 1;
      idx.push(a, b, c, b, d, c);
      const yC = (pos[a * 3 + 1] + pos[d * 3 + 1]) / 2;
      groupOf.push(opts.trimBelow !== undefined && yC < opts.trimBelow ? 1 : 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // 材質ごとにインデックスを並べ替えてグループ化（上：金属、下：黒い樹脂）
  const sorted = [[], []];
  for (let q = 0; q < groupOf.length; q++) sorted[groupOf[q]].push(idx[q * 6], idx[q * 6 + 1], idx[q * 6 + 2], idx[q * 6 + 3], idx[q * 6 + 4], idx[q * 6 + 5]);
  g.setIndex([...sorted[0], ...sorted[1]]);
  g.addGroup(0, sorted[0].length, 0);
  g.addGroup(sorted[0].length, sorted[1].length, 1);
  g.computeVertexNormals();
  g.userData.ring = (i) => { const out = []; for (let j = 0; j <= M; j++) { const k = i * (M + 1) + j; out.push(new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2])); } return out; };
  return g;
}

// 断面の輪から平らなふたを作る
function capFrom(ring, normalZ) {
  const c = ring.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / ring.length);
  const pos = [c.x, c.y, c.z];
  for (const p of ring) pos.push(p.x, p.y, p.z);
  const idx = [];
  for (let j = 1; j < ring.length; j++) normalZ > 0 ? idx.push(0, j, j + 1 > ring.length - 1 ? 1 : j + 1) : idx.push(0, j + 1 > ring.length - 1 ? 1 : j + 1, j);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // 平面に投影した UV（UV が全部 0 だと異方性反射の計算が壊れて画面が真っ黒になる）
  const uvs = [];
  for (let k = 0; k < pos.length; k += 3) uvs.push(pos[k] * 1.3, pos[k + 1] * 1.3);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // 平らなふたなので、法線はすべて同じ向きにする（三角形に使われない頂点の法線が 0 のままだと、GPU によっては NaN になる）
  const nrm = g.attributes.normal;
  const nz = nrm.getZ(1) >= 0 ? 1 : -1;
  for (let k = 0; k < nrm.count; k++) nrm.setXYZ(k, 0, 0, nz);
  return g;
}

function stations(a, b, n, dense = []) {
  // 端と、指定した場所の近くで細かくする
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(lerp(a, b, 0.5 - 0.5 * Math.cos(t * Math.PI)));
  }
  for (const d of dense) for (let k = -6; k <= 6; k++) out.push(d + k * 0.06);
  return [...new Set(out.filter((z) => z >= Math.min(a, b) && z <= Math.max(a, b)).map((z) => +z.toFixed(4)))].sort((p, q) => p - q);
}

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

let cached = null;
function buildShared() {
  if (cached) return cached;
  const { L } = CAR;
  const WR = CAR.wheelR, WZ = CAR.wheelZ;

  // ── 車体の形 ──
  const halfW = curve([[-L, 0.9], [-1.9, 0.95], [-1.3, 0.975], [-0.4, 0.95], [0.6, 0.94], [1.36, 0.955], [1.75, 0.92], [2.05, 0.83], [L, 0.7]]);
  const yTop = curve([[-L, 0.93], [-2.08, 0.97], [-1.5, 0.92], [-0.6, 0.9], [0.7, 0.86], [1.36, 0.79], [1.9, 0.6], [L, 0.46]]);
  const yBot = curve([[-L, 0.3], [-2.0, 0.24], [-1.6, 0.21], [1.7, 0.21], [2.0, 0.28], [L, 0.4]]);
  const archAt = (z) => {
    let best = 0;
    for (const [wz, r] of [[WZ.front, WR.front], [WZ.rear, WR.rear]]) {
      const ra = r + 0.07, dz = z - wz;
      if (Math.abs(dz) < ra) best = Math.max(best, r + Math.sqrt(ra * ra - dz * dz));
    }
    return best;
  };
  const bodySec = (z) => {
    const yt = yTop(z), yb = yBot(z);
    const a = archAt(z);
    return {
      w: halfW(z), yt, yb, ym: lerp(yb, yt, 0.52), nT: 8, nB: 10, tumble: 0.14,
      arch: a > 0 ? (x) => lerp(-1, a, smooth(0.44, 0.7, x)) : null,
    };
  };
  const zs = stations(-L, L, 56, [WZ.front, WZ.rear]);
  const body = loft(zs, bodySec, 64, { trimBelow: 0.36, uRep: 1.5, vRep: 8 });
  const tail = capFrom(body.userData.ring(0), -1);
  const nose = capFrom(body.userData.ring(zs.length - 1), 1);

  // ── キャビン（暗いガラスの泡のような屋根） ──
  const cz0 = 0.78, cz1 = -1.5;
  const canTop = curve([[cz1, 0.0], [-1.1, 0.16], [-0.55, 0.27], [-0.1, 0.285], [0.3, 0.2], [cz0, 0.0]]);
  const canW = curve([[cz1, 0.42], [-1.0, 0.64], [-0.2, 0.68], [0.4, 0.66], [cz0, 0.5]]);
  const canSec = (z) => {
    const base = yTop(z) - 0.03;
    const h = Math.max(0.004, canTop(z));
    return { w: canW(z), yb: base - 0.1, yt: base + h, ym: base, nT: 2.6, nB: 4, tumble: 0.18 };
  };
  const cabin = loft(stations(cz1, cz0, 40), canSec, 36, {});
  cabin.clearGroups();

  // ── タイヤとホイール ──
  const wheelGeo = (R) => {
    const W = 0.135;
    const tp = [[0.7, -W * 0.95], [0.9, -W], [0.98, -W * 0.82], [1, -W * 0.45], [1, W * 0.45], [0.98, W * 0.82], [0.9, W], [0.7, W * 0.95]].map(([r, y]) => new THREE.Vector2(r * R, y));
    const tire = new THREE.LatheGeometry(tp, 30);
    tire.rotateZ(-Math.PI / 2);
    // リム（皿形）：外側の縁から内側へくぼむ
    const rp = [[0.08, W * 0.25], [0.58, W * 0.55], [0.66, W * 0.86], [0.71, W * 0.92], [0.72, W * 0.75], [0.7, -W * 0.6]].map(([r, y]) => new THREE.Vector2(r * R, y));
    const rim = new THREE.LatheGeometry(rp, 30);
    rim.rotateZ(-Math.PI / 2);
    // スポーク（面取りした台形を 6 本）
    const sp = new THREE.Shape();
    sp.moveTo(-0.045, 0.06); sp.lineTo(0.045, 0.06); sp.lineTo(0.028, R * 0.66); sp.lineTo(-0.028, R * 0.66); sp.lineTo(-0.045, 0.06);
    const one = new THREE.ExtrudeGeometry(sp, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2 });
    one.rotateY(Math.PI / 2);
    one.translate(W * 0.62, 0, 0);
    const spokes = [];
    for (let i = 0; i < 6; i++) { const g = one.clone(); g.rotateX((i / 6) * Math.PI * 2); spokes.push(g); }
    const cap = new THREE.CylinderGeometry(0.06, 0.07, 0.05, 16);
    cap.rotateZ(Math.PI / 2); cap.translate(W * 0.72, 0, 0);
    spokes.push(cap);
    const disc = new THREE.CylinderGeometry(R * 0.58, R * 0.58, 0.03, 24);
    disc.rotateZ(Math.PI / 2); disc.translate(-W * 0.1, 0, 0);
    return { tire, rim, spokes: mergeList(spokes), disc };
  };

  cached = { L, zs, body, tail, nose, cabin, yTop, yBot, halfW, wheels: { front: wheelGeo(WR.front), rear: wheelGeo(WR.rear) } };
  return cached;
}

function mergeList(list) {
  let n = 0;
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of geos) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of geos) {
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

/** プレイヤー車を作る。opts: { blobMat, beamMat, radial } */
export function createPlayerCar(opts) {
  const S = buildShared();
  const { L } = S;
  const tex = brushedTextures();
  const G = CAR.glow;

  const metal = new THREE.MeshPhysicalMaterial({
    color: CAR.metalColor, map: tex.color, metalness: CAR.metalness, roughness: CAR.metalRough, roughnessMap: tex.rough,
    anisotropy: CAR.brushAniso, envMapIntensity: CAR.metalEnv,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.45, metalness: 0.4 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x04060b, metalness: 0.3, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.8 });
  const gloss = new THREE.MeshPhysicalMaterial({ color: 0x050507, metalness: 0.5, roughness: 0.15, clearcoat: 1 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x121213, roughness: 0.88 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 0.9, roughness: 0.2, envMapIntensity: 2.2 });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x2a2b2e, metalness: 0.8, roughness: 0.45 });
  const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...G.head) });
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.05, 0.08) });
  const underMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...G.under) });
  const exhaustMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...G.exhaust) });

  const group = new THREE.Group();
  const chassis = new THREE.Group();
  group.add(chassis);
  const add = (geo, mat, shadow = false, glow = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    if (glow) m.layers.enable(LAYER_GLOW);
    chassis.add(m);
    return m;
  };

  add(S.body, [metal, trim], true);
  add(S.tail, metal);
  add(S.nose, trim);
  add(S.cabin, glass, true);

  // ── 前：刃のような細い LED ライトバー ＋ 左右のライト ──
  const heads = [];
  const zN = L + 0.004;
  const barCurve = new THREE.CatmullRomCurve3([-0.66, -0.33, 0, 0.33, 0.66].map((x) => new THREE.Vector3(x, 0.445, zN - 0.12 * (x / 0.66) ** 2)));
  heads.push(add(new THREE.TubeGeometry(barCurve, 24, 0.014, 8, false), headMat, false, true));
  for (const sx of [-1, 1]) {
    const lamp = new THREE.ExtrudeGeometry(roundedRect(0.34, 0.07, 0.03), { depth: 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2 });
    const hm = add(lamp, headMat, false, true);
    hm.position.set(sx * 0.52, S.yTop(2.02) - 0.005, 2.02);
    hm.rotation.x = -Math.PI / 2 + 0.38;
    heads.push(hm);
    // 黒い縁取り
    const rimG = new THREE.ExtrudeGeometry(roundedRect(0.42, 0.13, 0.05), { depth: 0.01, bevelEnabled: false });
    const r = add(rimG, gloss);
    r.position.set(sx * 0.52, S.yTop(2.02) - 0.012, 2.02);
    r.rotation.x = -Math.PI / 2 + 0.38;
  }
  // ヘッドライトの光の筋
  const beamGeo = new THREE.ConeGeometry(3.2, 18, 20, 1, true);
  beamGeo.translate(0, -9, 0);
  beamGeo.rotateX(-Math.PI / 2);
  for (const sx of [-1, 1]) {
    const beam = add(beamGeo, opts.beamMat);
    beam.position.set(sx * 0.52, 0.5, L);
    beam.rotation.x = 0.06;
    beam.renderOrder = 7;
  }

  // ── 後ろ：黒い帯の中に横一文字のテールランプ、排気口 ──
  const zT = -L - 0.004;
  const band = new THREE.ExtrudeGeometry(roundedRect(1.62, 0.2, 0.08), { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2 });
  const bandM = add(band, gloss);
  bandM.position.set(0, 0.7, zT - 0.02);
  const tailCurve = new THREE.CatmullRomCurve3([-0.74, 0, 0.74].map((x) => new THREE.Vector3(x, 0.7, zT - 0.06)));
  add(new THREE.TubeGeometry(tailCurve, 8, 0.03, 8, false), tailMat, false, true);
  for (const sx of [-1, 1]) {
    const blk = add(new THREE.BoxGeometry(0.3, 0.1, 0.02), tailMat, false, true);
    blk.position.set(sx * 0.62, 0.7, zT - 0.065);
  }
  const exhausts = [];
  const nozzleGeo = new THREE.LatheGeometry([[0.05, 0.0], [0.075, 0.0], [0.08, -0.06], [0.07, -0.16], [0.055, -0.16]].map(([r, y]) => new THREE.Vector2(r, y)), 20);
  nozzleGeo.rotateX(Math.PI / 2);
  const glowGeo = new THREE.CircleGeometry(0.052, 16);
  glowGeo.rotateY(Math.PI);
  const haloMat = new THREE.MeshBasicMaterial({ map: opts.radial, color: new THREE.Color(...G.exhaust).multiplyScalar(0.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const halos = [];
  for (const sx of [-1, 1]) {
    const n = add(nozzleGeo, rimMat);
    n.position.set(sx * 0.34, 0.34, zT + 0.02);
    const gl = add(glowGeo, exhaustMat, false, true);
    gl.position.set(sx * 0.34, 0.34, zT - 0.02);
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), haloMat);
    halo.rotation.y = Math.PI;
    halo.position.set(sx * 0.34, 0.34, zT - 0.08);
    halo.layers.enable(LAYER_GLOW);
    chassis.add(halo);
    halos.push(halo);
    exhausts.push(new THREE.Vector3(sx * 0.34, 0.34, zT - 0.25));
  }

  // ── リアウイング（翼断面を押し出して面取り） ──
  const foil = new THREE.Shape();
  foil.moveTo(0, 0); foil.quadraticCurveTo(0.12, 0.05, 0.34, 0.012); foil.lineTo(0.34, -0.005); foil.quadraticCurveTo(0.14, 0.0, 0, -0.018); foil.lineTo(0, 0);
  const wing = new THREE.ExtrudeGeometry(foil, { depth: 1.7, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2, curveSegments: 8 });
  wing.translate(-0.17, 0, -0.85);
  wing.rotateY(Math.PI / 2);
  const wm = add(wing, metal, true);
  wm.position.set(0, S.yTop(-1.98) + 0.2, -1.98);
  wm.rotation.x = 0.06;
  for (const sx of [-0.62, 0.62]) {
    const fin = new THREE.Shape();
    fin.moveTo(-0.1, 0); fin.lineTo(0.12, 0); fin.lineTo(0.06, 0.2); fin.lineTo(-0.04, 0.2); fin.lineTo(-0.1, 0);
    const fg = new THREE.ExtrudeGeometry(fin, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1 });
    fg.rotateY(Math.PI / 2);
    const f = add(fg, trim);
    f.position.set(sx, S.yTop(-1.98) - 0.01, -1.98);
  }

  // ── 側面のキャラクターライン（いちばん幅が広い高さに沿った細い黒い線）──
  for (const sx of [-1, 1]) {
    const pts = [];
    for (let z = -2.12; z <= 2.08; z += 0.12) {
      const yb = S.yBot(z), yt = S.yTop(z);
      pts.push(new THREE.Vector3(sx * (S.halfW(z) + 0.004), lerp(yb, yt, 0.52), z));
    }
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.011, 6, false), gloss);
  }

  // ── ドアの合わせ目（車体の表面に沿った細い溝）──
  for (const zc of [0.62, -0.78]) {
    let bi = 0;
    for (let i = 0; i < S.zs.length; i++) if (Math.abs(S.zs[i] - zc) < Math.abs(S.zs[bi] - zc)) bi = i;
    const ring = S.body.userData.ring(bi);
    for (const sx of [-1, 1]) {
      const pts = ring.filter((p) => p.x * sx > 0.5 && p.y > 0.3 && p.y < S.yTop(zc) - 0.06).sort((a, b) => a.y - b.y)
        .map((p) => new THREE.Vector3(p.x + sx * 0.004, p.y, p.z));
      if (pts.length > 1) add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.006, 4, false), gloss);
    }
  }

  // ── ミラー ──
  for (const sx of [-1, 1]) {
    const mg = new THREE.SphereGeometry(0.08, 12, 8);
    mg.scale(1.1, 0.55, 1.5);
    const m = add(mg, gloss);
    m.position.set(sx * 0.74, S.yTop(0.42) + 0.1, 0.42);
    const st = add(new THREE.BoxGeometry(0.1, 0.02, 0.05), trim);
    st.position.set(sx * 0.67, S.yTop(0.42) + 0.08, 0.42);
  }

  // ── 側面の黒いエアインテーク（後輪の前） ──
  const intake = new THREE.Shape();
  intake.moveTo(0, 0); intake.lineTo(0.62, 0.02); intake.quadraticCurveTo(0.7, 0.03, 0.7, 0.1); intake.lineTo(0.66, 0.17); intake.lineTo(0.1, 0.06); intake.lineTo(0, 0);
  const intakeG = new THREE.ShapeGeometry(intake, 6);
  for (const sx of [-1, 1]) {
    const im = new THREE.Mesh(intakeG, new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.6, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide }));
    im.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    im.position.set(sx * (S.halfW(-0.5) + 0.002), 0.46, -0.1);
    if (sx < 0) im.scale.x = -1;
    chassis.add(im);
  }

  // ── アンダーグロー（車体の下の青いネオン管と、路面の光だまり） ──
  for (const sx of [-1, 1]) {
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(sx * 0.84, 0.2, -0.88), new THREE.Vector3(sx * 0.86, 0.2, 0.9)]);
    add(new THREE.TubeGeometry(c, 2, 0.02, 6, false), underMat, false, true);
  }
  const front = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.55, 0.24, 1.92), new THREE.Vector3(0.55, 0.24, 1.92)]);
  add(new THREE.TubeGeometry(front, 2, 0.018, 6, false), underMat, false, true);
  const ugMat = new THREE.MeshBasicMaterial({ map: opts.radial, color: new THREE.Color(...G.under), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const underglow = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 5.8), ugMat);
  underglow.rotation.x = -Math.PI / 2;
  underglow.position.y = 0.04;
  underglow.layers.enable(LAYER_GLOW);
  group.add(underglow);

  // ── 接地影 ──
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.95 + 1.3, 4.4 + 1.5), opts.blobMat);
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.035;
  blob.renderOrder = 1;
  group.add(blob);

  // ── ホイール ──
  const wheels = [];
  for (const [sx, front] of [[-1, true], [1, true], [-1, false], [1, false]]) {
    const W = S.wheels[front ? 'front' : 'rear'];
    const R = CAR.wheelR[front ? 'front' : 'rear'];
    const pivot = new THREE.Group();
    pivot.position.set(sx * CAR.track, R, CAR.wheelZ[front ? 'front' : 'rear']);
    const spin = new THREE.Group();
    spin.scale.x = sx; // ホイールの表側を外へ向ける
    pivot.add(spin);
    const t = new THREE.Mesh(W.tire, tireMat); t.castShadow = true;
    spin.add(t, new THREE.Mesh(W.rim, rimMat), new THREE.Mesh(W.spokes, rimMat), new THREE.Mesh(W.disc, discMat));
    group.add(pivot);
    wheels.push({ pivot, spin, front });
  }

  const cE = new THREE.Color(...G.exhaust), cN = new THREE.Color(...G.exhaustNitro);
  return {
    group, chassis, wheels, tailMat, heads, lightbar: null, blob, underglow, exhausts, paint: metal,
    dims: { len: 2 * L, width: 1.95, roofH: 1.15 },
    rearWheels: [new THREE.Vector3(-CAR.track, 0, CAR.wheelZ.rear), new THREE.Vector3(CAR.track, 0, CAR.wheelZ.rear)],
    spinScale: 0.36 / ((CAR.wheelR.front + CAR.wheelR.rear) / 2),
    // 排気口とネオン管の明るさ（毎フレーム）
    update(dt, st) {
      const k = st.nitro ? 1 : 0;
      const thr = Math.max(0, st.throttle || 0);
      exhaustMat.color.copy(cE).lerp(cN, k).multiplyScalar(0.7 + thr * 0.5 + k * 0.6);
      haloMat.color.copy(cE).lerp(cN, k).multiplyScalar(0.25 + thr * 0.25 + k * 0.9);
      for (const h of halos) h.scale.setScalar(1 + k * 1.2);
      underMat.color.setRGB(st.nitro ? 0.4 : G.under[0], st.nitro ? 0.7 : G.under[1], st.nitro ? 2.6 : G.under[2]);
    },
  };
}
