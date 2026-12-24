// 町の高さ（5 段階目：高さのある街、2026-12-24）。three.js を使わない「データだけ」のモジュール。
//
// 面は 2 種類：
//  ・地面 … どの場所にも 1 枚だけある面（平地・丘・橋・高架へ上がる坂道・トンネル前後の切り通し・川の水面）。groundY(x, z)
//  ・重なる道 … 地面とは別の高さにもう 1 枚ある道（高架の上＝deck、トンネルの中＝tube）。paths
// 同じ x, z でも、高さ y を渡せばどちらの面にいるかが決まる：surfaceAt(x, z, y)
//
// 町のほとんどは高さ 0 の平地のまま。高さのある場所は 16m のマスで印をつけておき（zoneAt）、印のないマスでは何も計算しない。
// 重なる道はどちらも東西にまっすぐ（z が一定）なので、壁までの距離は「道の中心からのずれ」だけで求まる。

export const FEATURES = { hill: true, river: true, elevated: true, tunnel: true }; // どれも消せる（消した場所は平地に戻る。テスト用）

export const STEP_UP = 1.0; // これより高い段は「乗れる面」とみなさない（m）
export const WATER_Y = -2.2; // 川と海の水面

// ── 丘：東西は両側が急な坂、南はゆるい坂、北は途中（z = -512 の通り）に平らな段のある急な坂 ──
export const HILL = {
  x0: 202, x1: 566, z0: -566, z1: -136, top: 13,
  west: [202, 278], east: [490, 566], ew: 14, // 坂の始まりと終わり、傾きがなめらかに変わる長さ
  north1: [-566, -522], north2: [-502, -458], nc: 10,
  south: [-374, -136], sc: 30,
};
// ── 高架：z = 192 の通りの上。両端は地面からの坂道（ramp）、その間が重なる道（deck）──
export const ELEV = { z: 192, x0: -370, x1: 82, deck0: -299, deck1: 11, half: 6.5, outer: 8, top: 6.6, ramp: 78, curve: 14, thick: 0.9, beam: 4.7, rail: 1.0 };
const RAMP_W = { x0: ELEV.x0, x1: ELEV.deck0, z: ELEV.z, half: ELEV.half }, RAMP_E = { x0: ELEV.deck1, x1: ELEV.x1, z: ELEV.z, half: ELEV.half };
// 坂道の壁と、となりの建物の間に残る幅 3m ほどの行き止まり（車がはまる・警察が入れない）を埋める植え込み [x0, x1, z0, z1]
// 南西の 1 つは、空き地の門が坂道の壁に向いていた所
export const PLANTERS = [[-370, -299, 180.6, 184], [11, 82, 180.6, 184], [35.5, 82, 200, 203.4], [-359.2, -347.4, 200, 201.6]];
export const PLANTER_H = 1.0;
// ── トンネル：z = -384 の通り。x0〜in0 と in1〜x1 は切り通し（両側が壁で空が見える）、in0〜in1 が中 ──
export const TUNNEL = { z: -384, x0: 202, x1: 566, in0: 247, in1: 521, half: 7.4, wall: 1.6, plant: 3.9, ceil: 5.6, rail: 1.05 }; // plant：切り通しの壁の外の植え込みの外側まで（建物の際まで埋めて、車がはまる 2m のすき間を残さない）
// ── 川：水のある範囲 z0〜z1、両岸の歩道 bank0〜z0 と z1〜bank1 ──
export const RIVER = { z0: 395, z1: 437, bank0: 392, bank1: 440, row: 16, rail: 1.05 };
// 橋のかかる大通り（rise = まん中の盛り上がり）。ここに無い大通りは川で行き止まり
export const BRIDGES = [
  { x: -624, width: 18, rise: 0.8 }, { x: -480, width: 20, rise: 1.0 }, { x: -288, width: 20, rise: 1.0 }, { x: -96, width: 20, rise: 1.0 },
  { x: 0, width: 20, rise: 1.8, grand: true }, { x: 192, width: 20, rise: 1.0 }, { x: null, width: 22, rise: 1.0, diagonal: true },
  { x: 480, width: 20, rise: 1.0 }, { x: 624, width: 18, rise: 0.8 },
];
const BRIDGE_RAIL = 0.3; // 道の縁から手すりまで

// 長さ L の坂の高さの割合（0〜1）。両端の c m は放物線で、傾きがなめらかに 0 から変わる
export function rampProfile(d, L, c) {
  if (d <= 0) return 0;
  if (d >= L) return 1;
  const m = 1 / (L - c);
  if (d < c) return (m * d * d) / (2 * c);
  if (d > L - c) return 1 - (m * (L - d) * (L - d)) / (2 * c);
  return m * (d - c / 2);
}

export class Terrain {
  // features：段階ごとに切り替えられる（テスト用）。diagonal：斜めの大通り D1 { px, pz, dx, dz }
  constructor({ features = FEATURES, diagonal = null } = {}) {
    const f = (this.f = { ...features });
    this.bridges = [];
    if (f.river) {
      for (const b of BRIDGES) {
        if (b.diagonal) {
          if (!diagonal) continue;
          const k = diagonal.dx / diagonal.dz; // z が 1m 進むと x が k m 動く
          this.bridges.push({ ...b, x0: diagonal.px - k * diagonal.pz, k, halfO: b.width / 2 / diagonal.dz, half: (b.width / 2 - BRIDGE_RAIL) / diagonal.dz });
        } else this.bridges.push({ ...b, x0: b.x, k: 0, halfO: b.width / 2, half: b.width / 2 - BRIDGE_RAIL });
      }
    }
    // 重なる道：lv = 階（1 上、-1 下）、half = 中心から壁まで、rail = 手すりの高さ（null は天井まで壁）
    this.paths = [];
    if (f.elevated) this.paths.push({ id: 'deck', kind: 'elevated', lv: 1, x0: ELEV.deck0, x1: ELEV.deck1, z: ELEV.z, half: ELEV.half, y: (x) => this.elevY(x), rail: ELEV.rail, under: ELEV.beam });
    if (f.hill && f.tunnel) this.paths.push({ id: 'tube', kind: 'tunnel', lv: -1, x0: TUNNEL.in0, x1: TUNNEL.in1, z: TUNNEL.z, half: TUNNEL.half, y: () => 0, rail: null, ceil: TUNNEL.ceil });
    // 雨の当たらない場所：この四角の中で、高さ y より下
    this.roofs = this.paths.map((p) => (p.id === 'deck' ? { x0: p.x0, x1: p.x1, z0: p.z - 7, z1: p.z + 7, y: 5.6 } : { x0: p.x0, x1: p.x1, z0: p.z - p.half - 0.4, z1: p.z + p.half + 0.4, y: p.ceil + 0.6 }));
  }

  // ── 丘 ──
  hillA(x) { const H = HILL; return x < (H.west[1] + H.east[0]) / 2 ? rampProfile(x - H.west[0], H.west[1] - H.west[0], H.ew) : rampProfile(H.east[1] - x, H.east[1] - H.east[0], H.ew); }
  hillB(z) {
    const H = HILL, L = H.north1[1] - H.north1[0];
    if (z < H.north2[0]) return 0.5 * rampProfile(z - H.north1[0], L, H.nc);
    if (z < H.south[0]) return 0.5 + 0.5 * rampProfile(z - H.north2[0], H.north2[1] - H.north2[0], H.nc);
    return rampProfile(H.south[1] - z, H.south[1] - H.south[0], H.sc);
  }
  hillY(x, z) {
    const H = HILL;
    if (!this.f.hill || x <= H.x0 || x >= H.x1 || z <= H.z0 || z >= H.z1) return 0;
    return H.top * this.hillA(x) * this.hillB(z);
  }

  // ── 高架の路面の高さ（坂道も含む）──
  elevY(x) {
    const E = ELEV;
    if (x <= E.x0 || x >= E.x1) return 0;
    return E.top * Math.min(rampProfile(x - E.x0, E.ramp, E.curve), rampProfile(E.x1 - x, E.ramp, E.curve));
  }
  onRamp(x, z) { const E = ELEV; return this.f.elevated && Math.abs(z - E.z) <= E.outer && ((x > E.x0 && x < E.deck0) || (x > E.deck1 && x < E.x1)); }
  // ── トンネル前後の切り通し ──
  inCut(x, z) { const T = TUNNEL; return this.f.hill && this.f.tunnel && Math.abs(z - T.z) <= T.half && ((x > T.x0 && x < T.in0) || (x > T.in1 && x < T.x1)); }

  // ── 川と橋 ──
  bridgeX(b, z) { return b.x0 + b.k * z; }
  bridgeY(b, z) { const t = (z - RIVER.z0) / (RIVER.z1 - RIVER.z0); return t <= 0 || t >= 1 ? 0 : b.rise * 0.5 * (1 - Math.cos(Math.PI * 2 * t)); }
  bridgeAt(x, z) { for (const b of this.bridges) if (Math.abs(x - this.bridgeX(b, z)) <= b.halfO) return b; return null; }
  inRiver(x, z) { return this.f.river && z > RIVER.z0 && z < RIVER.z1 && x > -640 && x < 640; }
  isWater(x, z) { return this.inRiver(x, z) && !this.bridgeAt(x, z); }

  // ── 地面の高さ ──
  groundY(x, z) {
    const H = HILL, f = this.f;
    if (f.hill && x > H.x0 && x < H.x1 && z > H.z0 && z < H.z1) return this.inCut(x, z) ? 0 : H.top * this.hillA(x) * this.hillB(z);
    if (f.river && z > RIVER.z0 && z < RIVER.z1 && x > -640 && x < 640) { const b = this.bridgeAt(x, z); return b ? this.bridgeY(b, z) : WATER_Y; }
    if (f.elevated && this.onRamp(x, z)) return this.elevY(x);
    return 0;
  }

  // (x, z) の真上か真下にある重なる道。pad は幅の余裕（m）
  pathsAt(x, z, pad = 0) {
    let r = null;
    for (const p of this.paths) if (x >= p.x0 && x <= p.x1 && Math.abs(z - p.z) <= p.half + pad) (r || (r = [])).push(p);
    return r;
  }

  // 高さ y にいる物が乗る面：y + up 以下でいちばん高い面。無ければいちばん低い面
  surfaceAt(x, z, y = 0, out = {}, up = STEP_UP, pad = 0.4) {
    const g = this.groundY(x, z);
    out.y = g; out.path = null;
    const ps = this.paths.length ? this.pathsAt(x, z, pad) : null;
    if (ps) {
      const lim = y + up;
      for (const p of ps) {
        const py = p.y(x);
        const better = py <= lim ? out.y > lim || py > out.y : out.y > lim && py < out.y;
        if (better) { out.y = py; out.path = p; }
      }
    }
    out.water = !out.path && this.isWater(x, z);
    return out;
  }
  heightAt(x, z, y = 0) { return this.surfaceAt(x, z, y, _tmp).y; }

  // 高さ y の面の、その場所での傾き（見た目用：影や光の円を路面に合わせる）。段差をまたぐ向きは 0
  gradAt(x, z, y = 0, e = 1) {
    const d = (a, b) => (Math.abs(a - b) > e ? 0 : (a - b) / (2 * e));
    return [d(this.heightAt(x + e, z, y), this.heightAt(x - e, z, y)), d(this.heightAt(x, z + e, y), this.heightAt(x, z - e, y))];
  }

  // 高さ y の点が、高架へ上がる坂道の下（中身の詰まった部分）の中か
  inRampBody(x, z, y) { return this.onRamp(x, z) && this.elevY(x) > y + 1.3; }
  // 車（x, z, y）が両側を壁にはさまれた道（高架の上・坂道・切り通し・トンネル）にいれば、その範囲 { x0, x1, z, half }
  corridorAt(x, z, y) {
    for (const p of this.paths) if (x >= p.x0 && x <= p.x1 && Math.abs(z - p.z) <= p.half && Math.abs(p.y(x) - y) < 1.2) return p;
    if (this.f.elevated && this.onRamp(x, z) && Math.abs(z - ELEV.z) <= ELEV.half && Math.abs(this.elevY(x) - y) < 1.2) return x < ELEV.deck0 ? RAMP_W : RAMP_E;
    return this.inCut(x, z) && y < 2.5 ? TUNNEL : null;
  }

  // 頭の上の天井の高さ（無ければ Infinity）。高架は桁（beam）の下端
  ceilingAt(x, z, y = 0) {
    const ps = this.paths.length ? this.pathsAt(x, z, 0.8) : null;
    if (!ps) return Infinity;
    let c = Infinity;
    for (const p of ps) {
      if (p.kind === 'tunnel') { if (y < p.ceil) c = Math.min(c, p.ceil); }
      else if (y < p.y(x) - 1.5) c = Math.min(c, p.under);
    }
    return c;
  }
  // いまトンネルの中か・屋根（高架）の下か
  roofOver(x, z, y = 0) { for (const r of this.roofs) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1 && y < r.y - 1) return true; return false; }
  // 車（x, z, y）がトンネルか切り通しの底にいて、もう一つの点（x2。カメラなど）も同じ区間にあるとき、両側の壁の位置を返す
  wallsAt(x, z, y, x2) {
    const t = TUNNEL;
    if (!this.f.tunnel || !this.f.hill || x < t.x0 || x > t.x1 || x2 < t.x0 || x2 > t.x1 || Math.abs(z - t.z) > t.half || y > 2.5) return null;
    return t;
  }
  inTunnel(x, z, y = 0) { for (const p of this.paths) if (p.kind === 'tunnel' && x > p.x0 && x < p.x1 && Math.abs(z - p.z) <= p.half + 0.4 && y < p.ceil) return true; return false; }

  // 高さのある場所の四角（印つけ・ミニマップ・メッシュ作りに使う）
  rects() {
    const r = [], f = this.f;
    if (f.hill) r.push([HILL.x0, HILL.z0, HILL.x1, HILL.z1]);
    if (f.elevated) r.push([ELEV.x0, ELEV.z - 12, ELEV.x1, ELEV.z + 12]);
    if (f.river) r.push([-640, RIVER.bank0, 640, RIVER.bank1]);
    return r;
  }
}
const _tmp = {};

// ── 丘の地面のメッシュ用の升目 ──
// 地面・歩道・路面の線・光の溜まりを、すべて同じ升目（と同じ対角線）で切って同じ高さに乗せる。
// こうすると、重ねた板どうしの高さの関係がどこでも保たれ、めり込みやちらつきが起きない。
// 傾きの変わる所は 3.5m、まっすぐな坂は 8〜22m、平らな所は 50m ほどの升目にして三角形の数を抑える（本当の高さとの差は最大 5cm ほど）。
export class HillGrid {
  constructor(terrain) {
    this.T = terrain;
    const H = HILL, U = TUNNEL;
    const run = (out, a, b, step) => { const n = Math.max(1, Math.round((b - a) / step)); for (let i = 1; i <= n; i++) out.push(a + ((b - a) * i) / n); };
    const xs = [H.x0]; const c = H.ew;
    run(xs, H.west[0], H.west[0] + c, 3.5); run(xs, H.west[0] + c, U.in0, 8); run(xs, U.in0, H.west[1] - c, 8); run(xs, H.west[1] - c, H.west[1], 3.5);
    run(xs, H.west[1], H.east[0], 53);
    run(xs, H.east[0], H.east[0] + c, 3.5); run(xs, H.east[0] + c, U.in1, 8); run(xs, U.in1, H.east[1] - c, 8); run(xs, H.east[1] - c, H.east[1], 3.5);
    const zs = [H.z0], n = H.nc;
    for (const [a, b] of [H.north1, H.north2]) { run(zs, a, a + n, 3.4); run(zs, a + n, b - n, 8); run(zs, b - n, b, 3.4); if (b < H.north2[0]) zs.push(H.north2[0]); }
    zs.push(U.z - U.half, U.z + U.half);
    zs.push(H.south[0]); run(zs, H.south[0], H.south[0] + H.sc, 10); run(zs, H.south[0] + H.sc, H.south[1] - H.sc, 22); run(zs, H.south[1] - H.sc, H.south[1], 10);
    this.xs = xs; this.zs = zs;
    this.h = xs.map((x) => zs.map((z) => terrain.hillY(x, z)));
  }
  find(a, v) { let lo = 0, hi = a.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= v) lo = m; else hi = m - 1; } return lo; }
  over(x0, z0, x1, z1) { const H = HILL; return this.T.f.hill && x1 > H.x0 && x0 < H.x1 && z1 > H.z0 && z0 < H.z1; }
  // 升目の三角形の上の高さ（見た目用。車の計算は terrain.groundY の正確な値を使う）
  y(x, z) {
    const { xs, zs, h } = this;
    if (x <= xs[0] || x >= xs[xs.length - 1] || z <= zs[0] || z >= zs[zs.length - 1]) return 0;
    const i = this.find(xs, x), j = this.find(zs, z);
    const u = (x - xs[i]) / (xs[i + 1] - xs[i]), v = (z - zs[j]) / (zs[j + 1] - zs[j]);
    const a = h[i][j], b = h[i + 1][j], c = h[i][j + 1], d = h[i + 1][j + 1];
    // 対角線は (i, j) - (i+1, j+1)
    return u >= v ? a + (b - a) * u + (d - b) * v : a + (c - a) * v + (d - c) * u;
  }
  // 傾き（なめらかな法線用）
  grad(x, z) {
    const T = this.T, e = 0.05;
    return [(T.hillY(x + e, z) - T.hillY(x - e, z)) / (2 * e), (T.hillY(x, z + e) - T.hillY(x, z - e)) / (2 * e)];
  }
  // 多角形（各点は数の配列で、先頭が x、3 番目が z）を升目と対角線で切り分け、小さな凸多角形ごとに emit を呼ぶ
  // 切り通し（トンネルの前後で、丘をくりぬいた所）の上にかかる分は捨てる（路面の光が宙に浮いて見えるため）
  split(poly, emit0) {
    const { xs, zs } = this, T = this.T;
    const emit = (q) => { let x = 0, z = 0; for (const p of q) { x += p[0]; z += p[2]; } if (!T.inCut(x / q.length, z / q.length)) emit0(q); };
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
    const X = [-Infinity, ...xs, Infinity], Z = [-Infinity, ...zs, Infinity], E = 1e-6;
    for (let i = 0; i + 1 < X.length; i++) {
      if (X[i + 1] <= x0 + (x1 - x0 > E ? E : -E) || X[i] >= x1 - (x1 - x0 > E ? E : 0)) { if (!(x1 - x0 <= E && X[i] < x0 + E && X[i + 1] > x0 + E)) continue; }
      let a = poly;
      if (X[i] > x0) a = clip(a, 1, 0, -X[i]);
      if (X[i + 1] < x1) a = clip(a, -1, 0, X[i + 1]);
      if (a.length < 3) continue;
      for (let j = 0; j + 1 < Z.length; j++) {
        if (Z[j + 1] <= z0 + (z1 - z0 > E ? E : -E) || Z[j] >= z1 - (z1 - z0 > E ? E : 0)) { if (!(z1 - z0 <= E && Z[j] < z0 + E && Z[j + 1] > z0 + E)) continue; }
        let b = a;
        if (Z[j] > z0) b = clip(b, 0, 1, -Z[j]);
        if (Z[j + 1] < z1) b = clip(b, 0, -1, Z[j + 1]);
        if (b.length < 3) continue;
        if (!Number.isFinite(X[i]) || !Number.isFinite(X[i + 1]) || !Number.isFinite(Z[j]) || !Number.isFinite(Z[j + 1])) { emit(b); continue; }
        // 対角線：u - v = 0
        const ku = 1 / (X[i + 1] - X[i]), kv = 1 / (Z[j + 1] - Z[j]), k0 = -X[i] * ku + Z[j] * kv;
        let lo = 0, hi = 0;
        for (const p of b) { const s = p[0] * ku - p[2] * kv + k0; lo = Math.min(lo, s); hi = Math.max(hi, s); }
        if (hi <= 1e-5 || lo >= -1e-5) { emit(b); continue; }
        const c = clip(b, ku, -kv, k0), d = clip(b, -ku, kv, -k0);
        if (c.length >= 3) emit(c);
        if (d.length >= 3) emit(d);
      }
    }
  }
}
// 半平面 ax*x + az*z + c >= 0 で切る（ほかの成分は線形に補間）
function clip(poly, ax, az, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const s = ax * p[0] + az * p[2] + c, t = ax * q[0] + az * q[2] + c;
    if (s >= 0) out.push(p);
    if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const k = s / (s - t); out.push(p.map((v, m) => v + (q[m] - v) * k)); }
  }
  return out;
}
