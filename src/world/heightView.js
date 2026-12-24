// 高さのある街の見た目（5 段階目、2026-12-24）：川と橋・高架・トンネル。
// 形の寸法はすべて terrain.js の数値から作る（当たり判定も同じ数値から作っているので、見た目とぶつかる場所がずれない）。
// 材質は町のほかの物と同じもの（plain・lit・decals・mark・道路）だけを使い、描画回数を増やさない。
import { ELEV, TUNNEL, RIVER, WATER_Y, PLANTERS, PLANTER_H } from './terrain.js';

const UVS = 1280; // 地面の材質の UV（町全体で 1 枚）
const lerp = (a, b, t) => a + (b - a) * t;
function lines(a, b, step) { const n = Math.max(1, Math.round((b - a) / step)), out = []; for (let i = 0; i <= n; i++) out.push(lerp(a, b, i / n)); return out; }

// 川を渡る方向の区切り（橋の面・手すり・路面の線を、すべて同じ所で折る）
const RZ = lines(RIVER.z0, RIVER.z1, 3);
// 高架の坂道の区切り。傾きの変わる両端は細かく
const RAMP = (() => { const E = ELEV, c = E.curve, L = E.ramp; return [...lines(0, c, 2.8), ...lines(c, L - c, 10).slice(1), ...lines(L - c, L, 2.8).slice(1)]; })();
const RAMP_X = [RAMP.map((d) => ELEV.x0 + d), RAMP.map((d) => ELEV.x1 - d).reverse()];
const DECK_X = [...RAMP_X[0], ...lines(ELEV.deck0, ELEV.deck1, 31).slice(1, -1), ...RAMP_X[1]];

// 半平面 ax*x + az*z + c >= 0 で切る（点は [x, y, z, ...]。ほかの成分は線形に補間）
function clip(poly, ax, az, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], s = ax * p[0] + az * p[2] + c, t = ax * q[0] + az * q[2] + c;
    if (s >= 0) out.push(p);
    if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const k = s / (s - t); out.push(p.map((v, m) => v + (q[m] - v) * k)); }
  }
  return out;
}
const seg = (a, v) => { let i = 0; while (i < a.length - 2 && a[i + 1] <= v) i++; return i; };

// 橋の面に沿わせる敷き物（路面の線・光の溜まり）。川の上で橋からはみ出す部分は捨てる（光が宙に浮かないように）
export class RiverDrape {
  constructor(T) { this.T = T; }
  over(x0, z0, x1, z1) { return z1 > RIVER.z0 && z0 < RIVER.z1; }
  y(x, z) {
    if (z <= RIVER.z0 || z >= RIVER.z1) return 0;
    const b = this.T.bridgeAt(x, z);
    if (!b) return 0;
    const i = seg(RZ, z);
    return lerp(this.T.bridgeY(b, RZ[i]), this.T.bridgeY(b, RZ[i + 1]), (z - RZ[i]) / (RZ[i + 1] - RZ[i]));
  }
  grad(x, z) { const b = z > RIVER.z0 && z < RIVER.z1 ? this.T.bridgeAt(x, z) : null; return b ? [0, (this.T.bridgeY(b, z + 0.05) - this.T.bridgeY(b, z - 0.05)) / 0.1] : [0, 0]; }
  split(poly, emit) {
    const put = (p) => { if (p.length >= 3) emit(p); };
    let z0 = Infinity, z1 = -Infinity;
    for (const p of poly) { z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
    if (z1 <= RIVER.z0 || z0 >= RIVER.z1) { emit(poly); return; }
    if (z0 < RIVER.z0) put(clip(poly, 0, -1, RIVER.z0));
    if (z1 > RIVER.z1) put(clip(poly, 0, 1, -RIVER.z1));
    for (const b of this.T.bridges) {
      let q = clip(poly, 1, -b.k, b.half - b.x0);
      q = clip(q, -1, b.k, b.half + b.x0);
      if (q.length < 3) continue;
      for (let i = 0; i + 1 < RZ.length; i++) {
        if (RZ[i] >= z1 || RZ[i + 1] <= z0) continue;
        put(clip(clip(q, 0, 1, -RZ[i]), 0, -1, RZ[i + 1]));
      }
    }
  }
}
// 高架の坂道と、その上の道の面に沿わせる敷き物
export class DeckDrape {
  constructor(T) { this.T = T; this.h = DECK_X.map((x) => T.elevY(x)); }
  y(x) { if (x <= ELEV.x0 || x >= ELEV.x1) return 0; const i = seg(DECK_X, x); return lerp(this.h[i], this.h[i + 1], (x - DECK_X[i]) / (DECK_X[i + 1] - DECK_X[i])); }
  grad(x) { return [(this.T.elevY(x + 0.05) - this.T.elevY(x - 0.05)) / 0.1, 0]; }
  split(poly, emit) {
    let x0 = Infinity, x1 = -Infinity;
    for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); }
    const X = [-1e6, ...DECK_X, 1e6];
    for (let i = 0; i + 1 < X.length; i++) {
      if (X[i] >= x1 || X[i + 1] <= x0) continue;
      const q = clip(clip(clip(clip(poly, 1, 0, -X[i]), -1, 0, X[i + 1]), 0, 1, ELEV.half - ELEV.z), 0, -1, ELEV.half + ELEV.z); // 手すりの外へはみ出す分は捨てる
      if (q.length >= 3) emit(q);
    }
  }
}

// ── 地面のメッシュ（道路の材質）に足す面：橋・高架の坂道と上・トンネルの床 ──
export function heightHoles(T) {
  const h = [];
  if (T.f.river) h.push([-640, RIVER.z0, 640, RIVER.z1]);
  if (T.f.elevated) { h.push([ELEV.x0, ELEV.z - ELEV.outer, ELEV.deck0, ELEV.z + ELEV.outer]); h.push([ELEV.deck1, ELEV.z - ELEV.outer, ELEV.x1, ELEV.z + ELEV.outer]); }
  return h;
}
export function addHeightGround(G, T) {
  // 四隅（なめらかな法線つき）から 1 枚の面を作る。a 左手前, b 右手前, c 左奥, d 右奥（x が右、z が手前）
  const put = (v) => { G.p.push(v[0], v[1], v[2]); G.n.push(v[3], v[4], v[5]); G.uv.push((v[0] + 640) / UVS, (v[2] + 640) / UVS); };
  const V = (x, y, z, gx, gz) => { const l = Math.hypot(gx, 1, gz); return [x, y, z, -gx / l, 1 / l, -gz / l]; };
  const quad = (nw, ne, sw, se) => { for (const v of [nw, sw, se, nw, se, ne]) put(v); };
  for (const b of T.bridges) for (let i = 0; i + 1 < RZ.length; i++) {
    const P = (z, s) => V(T.bridgeX(b, z) + s * b.halfO, T.bridgeY(b, z), z, 0, (T.bridgeY(b, z + 0.05) - T.bridgeY(b, z - 0.05)) / 0.1);
    quad(P(RZ[i], -1), P(RZ[i], 1), P(RZ[i + 1], -1), P(RZ[i + 1], 1));
  }
  if (T.f.elevated) for (let i = 0; i + 1 < DECK_X.length; i++) {
    const P = (x, s) => V(x, T.elevY(x), ELEV.z + s * ELEV.outer, (T.elevY(x + 0.05) - T.elevY(x - 0.05)) / 0.1, 0);
    quad(P(DECK_X[i], -1), P(DECK_X[i + 1], -1), P(DECK_X[i], 1), P(DECK_X[i + 1], 1));
  }
  if (T.f.hill && T.f.tunnel) for (const [a, b] of [[TUNNEL.in0, TUNNEL.in1]]) {
    const P = (x, s) => V(x, 0, TUNNEL.z + s * TUNNEL.half, 0, 0);
    quad(P(a, -1), P(b, -1), P(a, 1), P(b, 1));
  }
}

// ── 高さのある物をまとめて作る ──
export function buildHeightView(city) {
  const T = city.T;
  const keep = city.baseY;
  city.baseY = 0; city.noDrape = true; // ここでは高さをすべて自分で書く（足元の高さを足させず、丘にも沿わせない）
  if (T.f.river) buildRiver(city, T);
  if (T.f.elevated) buildElevated(city, T);
  if (T.f.hill && T.f.tunnel) buildTunnel(city, T);
  city.baseY = keep; city.noDrape = false;
}

const CONC = [0.17, 0.17, 0.185], CONC_D = [0.1, 0.1, 0.112], STEEL = [0.05, 0.055, 0.07];
const WARM = [3.2, 2.1, 1.0], CYAN = [0.35, 2.4, 3.0], MAG = [3.0, 0.35, 1.7], GOLD = [3.0, 1.9, 0.6];

// 折れ線に沿った帯：各点 [x, z] で高さ y0(i)〜y1(i) の、縦の面（表は進む向きの右側）
function ribbon(B, pts, y0, y1, col) {
  let u = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const A0 = [a[0], y0(i), a[1]], B0 = [b[0], y0(i + 1), b[1]], A1 = [a[0], y1(i), a[1]], B1 = [b[0], y1(i + 1), b[1]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    B.tri(B0, A0, A1, [u + L, 0], [u, 0], [u, 1], col); B.tri(B0, A1, B1, [u + L, 0], [u, 1], [u + L, 1], col);
    u += L;
  }
}
// 折れ線に沿った手すり壁：内側 pi・外側 po の 2 本の折れ線の間を、高さ y0〜y1 で箱にする（side = 1：外側が進む向きの右）
function parapet(B, pi, po, y0, y1, yOut, col, side) {
  const rev = (p) => p.slice().reverse(), n = pi.length, fl = (f) => (i) => f(n - 1 - i);
  if (side > 0) { ribbon(B, po, yOut, y1, col); ribbon(B, rev(pi), fl(y0), fl(y1), col); } else { ribbon(B, rev(po), fl(yOut), fl(y1), col); ribbon(B, pi, y0, y1, col); }
  for (let i = 0; i + 1 < n; i++) {
    const a = [pi[i][0], y1(i), pi[i][1]], b = [pi[i + 1][0], y1(i + 1), pi[i + 1][1]], c = [po[i + 1][0], y1(i + 1), po[i + 1][1]], d = [po[i][0], y1(i), po[i][1]];
    if (side > 0) { B.tri(a, d, c, [0, 0], [0, 0], [0, 0], col); B.tri(a, c, b, [0, 0], [0, 0], [0, 0], col); } else { B.tri(a, b, c, [0, 0], [0, 0], [0, 0], col); B.tri(a, c, d, [0, 0], [0, 0], [0, 0], col); }
  }
}
// 街灯（足元 y、道の内側へ (ax, az) の向きに腕を出す）
function lamp(city, x, y, z, ax, az, col, drape, o = {}) {
  const B = (m) => city.B(x, z, m), H = o.h || 6.4, arm = o.arm || 1.8;
  B('metal').box(x, y, z, 0.18, H, 0.18);
  B('metal').box(x + (ax * arm) / 2, y + H, z + (az * arm) / 2, Math.abs(ax) > 0.5 ? arm : 0.14, 0.12, Math.abs(az) > 0.5 ? arm : 0.14);
  B('glow').box(x + ax * arm, y + H - 0.14, z + az * arm, Math.abs(ax) > 0.5 ? 0.9 : 0.36, 0.13, Math.abs(az) > 0.5 ? 0.9 : 0.36, col, null, false);
  const fy = drape ? drape.y(x + ax * arm, z + az * arm) : y;
  city.prop('cone', x + ax * arm, fy + 0.05, z + az * arm, { sy: (y + H - fy) / 7, col: col.map((v) => v / 3) });
  const D = city.B(x, z, 'decals'), qx = x + ax * 3.6, qz = z + az * 3.6, r = o.r || 6.5;
  D.drape = drape || null; D.dy = drape ? 0 : y;
  D.face([qx - r, 0.03, qz + r], [2 * r, 0, 0], [0, 0, -2 * r], [0, 0, 1, 1], col.map((v) => v * 0.12));
  D.drape = null; D.dy = 0;
}

// ══ 川と橋 ══
function buildRiver(city, T) {
  const R = RIVER, bed = WATER_Y - 0.6;
  // 両岸の護岸：水面へ下りる壁と、上の笠石。橋の下も続いている
  for (const [z, s] of [[R.z0, 1], [R.z1, -1]]) for (let x = -640; x < 640; x += 40) {
    const B = city.B(x + 20, z, 'seawall');
    if (s > 0) B.face([x, bed, z], [40, 0, 0], [0, -bed, 0], [0, 0, 1, 1], CONC_D); else B.face([x + 40, bed, z], [-40, 0, 0], [0, -bed, 0], [0, 0, 1, 1], CONC_D);
    // 水ぎわの暗い帯（ぬれた跡）
    const y1 = WATER_Y + 0.35;
    if (s > 0) B.face([x, bed, z + 0.02], [40, 0, 0], [0, y1 - bed, 0], [0, 0, 1, 1], [0.03, 0.035, 0.045]); else B.face([x + 40, bed, z - 0.02], [-40, 0, 0], [0, y1 - bed, 0], [0, 0, 1, 1], [0.03, 0.035, 0.045]);
  }
  // 手すり（柱と 2 本の横棒）と、その上の小さな灯り（水面に映る）。橋と橋の間ごと
  for (const g of city.map.riverGaps) for (const [z, s] of [[R.z0 - 0.2, -1], [R.z1 + 0.2, 1]]) {
    const xa = g.xl(z, true), xb = g.xr(z, true);
    if (xb - xa < 3) continue;
    for (let a = xa; a < xb - 0.1; a += 40) {
      const b = Math.min(xb, a + 40), m = (a + b) / 2, M = city.B(m, z, 'metal');
      M.box(m, 0.95, z, b - a, 0.1, 0.12, STEEL); M.box(m, 0.55, z, b - a, 0.06, 0.06, STEEL);
      city.B(m, z, 'curb').box(m, 0, z, b - a, 0.35, 0.44, CONC);
    }
    const n = Math.max(1, Math.round((xb - xa) / 4));
    for (let i = 0; i <= n; i++) {
      const x = lerp(xa + 0.1, xb - 0.1, i / n);
      city.B(x, z, 'metal').box(x, 0.3, z, 0.12, 0.7, 0.12, STEEL);
      if (i % 3 === 1) { city.B(x, z, 'glow').box(x, 1.05, z, 0.26, 0.22, 0.26, WARM.map((v) => v * 0.85)); const D = city.B(x, z, 'decals'); D.face([x - 2.2, 0.28, z + s * 1.4 + 1.3], [4.4, 0, 0], [0, 0, -2.6], [0, 0, 1, 1], [0.3, 0.2, 0.1]); }
    }
  }
  const drape = city.river;
  T.bridges.forEach((b, k) => {
    const cx = T.bridgeX(b, (R.z0 + R.z1) / 2), cz = (R.z0 + R.z1) / 2;
    const B = (m) => city.B(cx, cz, m);
    const line = (s, o) => RZ.map((z) => [T.bridgeX(b, z) + s * o, z]), y = (i) => T.bridgeY(b, RZ[i]);
    const slab = b.grand ? 1.1 : 0.8;
    // 側面（桁）と手すり壁
    for (const s of [-1, 1]) {
      // z が増える向きに進むと、右は -x 側
      parapet(B('curb'), line(s, b.half), line(s, b.halfO), y, (i) => y(i) + R.rail, (i) => y(i) - slab, CONC, -s);
      // 手すり壁の外側の下に光の線（水面に映る）
      const L = line(s, b.halfO + 0.03), col = b.grand ? GOLD : [CYAN, MAG, WARM][k % 3];
      ribbon(B('glow'), s < 0 ? L : L.slice().reverse(), (i) => (s < 0 ? y(i) : y(RZ.length - 1 - i)) - slab + 0.04, (i) => (s < 0 ? y(i) : y(RZ.length - 1 - i)) - slab + 0.34, col.map((v) => v * 0.6));
      // 内側の足元にも細い反射板の線（夜でも道の端が分かる）
      const Li = line(s, b.half - 0.02);
      ribbon(B('glow'), s < 0 ? Li.slice().reverse() : Li, (i) => (s < 0 ? y(RZ.length - 1 - i) : y(i)) + 0.62, (i) => (s < 0 ? y(RZ.length - 1 - i) : y(i)) + 0.7, col.map((v) => v * 0.35));
    }
    // 裏側と、水の中の橋脚
    for (let i = 0; i + 1 < RZ.length; i++) {
      const p = (z, s) => [T.bridgeX(b, z) + s * b.halfO, T.bridgeY(b, z) - slab, z];
      const a = p(RZ[i], -1), c = p(RZ[i], 1), d = p(RZ[i + 1], -1), e = p(RZ[i + 1], 1);
      B('curb').tri(a, c, e, [0, 0], [0, 0], [0, 0], CONC_D); B('curb').tri(a, e, d, [0, 0], [0, 0], [0, 0], CONC_D);
    }
    for (const t of b.grand ? [] : [0.33, 0.67]) {
      const z = lerp(R.z0, R.z1, t), x = T.bridgeX(b, z);
      B('seawall').box(x, bed, z, b.halfO * 2 - 1.2, T.bridgeY(b, z) - slab - bed + 0.02, 1.4, CONC_D, null, false);
    }
    // 街灯：両側の手すり壁の上
    if (!b.grand) for (const [t, s] of [[0.18, -1], [0.5, 1], [0.82, -1]]) {
      const z = lerp(R.z0, R.z1, t), x = T.bridgeX(b, z) + s * (b.half + 0.15);
      lamp(city, x, T.bridgeY(b, z) + R.rail, z, -s, 0, WARM, drape, { h: 5.6, arm: 2 });
    }
    if (b.grand) grandArch(city, T, b);
  });
}

// 中央の大きな橋（x = 0）：両側のアーチと吊り材。光の線が水面に映る
function grandArch(city, T, b) {
  const R = RIVER, z0 = R.z0 - 0.5, z1 = R.z1 + 0.5, H = 13, n = 22;
  const B = (m) => city.B(b.x0, (z0 + z1) / 2, m);
  const h = (t) => 0.2 + H * 4 * t * (1 - t);
  for (const s of [-1, 1]) {
    const x = b.x0 + s * (b.halfO + 0.55);
    // 足元の台
    for (const z of [z0, z1]) B('curb').box(x, WATER_Y - 0.6, z, 1.6, 0.9 - WATER_Y + 0.6, 2.6, CONC);
    for (let i = 0; i < n; i++) {
      const a = i / n, c = (i + 1) / n, za = lerp(z0, z1, a), zc = lerp(z0, z1, c), ya = h(a), yc = h(c), w = 0.42, th = 0.75;
      const M = B('metal');
      const q = (x1, y1, z1v, x2, y2, z2v, x3, y3, z3v, x4, y4, z4v, col, m = M) => { m.tri([x1, y1, z1v], [x2, y2, z2v], [x3, y3, z3v], [0, 0], [0, 0], [0, 0], col); m.tri([x1, y1, z1v], [x3, y3, z3v], [x4, y4, z4v], [0, 0], [0, 0], [0, 0], col); };
      const ARC = [0.34, 0.3, 0.27];
      q(x + w, ya, za, x + w, ya + th, za, x + w, yc + th, zc, x + w, yc, zc, ARC);
      q(x - w, ya, za, x - w, yc, zc, x - w, yc + th, zc, x - w, ya + th, za, ARC);
      q(x - w, ya + th, za, x - w, yc + th, zc, x + w, yc + th, zc, x + w, ya + th, za, ARC);
      q(x - w, ya, za, x + w, ya, za, x + w, yc, zc, x - w, yc, zc, ARC);
      // 外側と内側の光の線
      for (const e of [1, -1]) q(x + e * (w + 0.03), ya + 0.2, za, x + e * (w + 0.03), ya + 0.55, za, x + e * (w + 0.03), yc + 0.55, zc, x + e * (w + 0.03), yc + 0.2, zc, GOLD.map((v) => v * 0.75), B('glow'));
      // 吊り材
      if (i > 1 && i < n - 1 && i % 2 === 0) { const yb = T.bridgeY(b, za) + R.rail; if (ya - yb > 0.6) B('metal').box(x - s * 0.35, yb - 0.2, za, 0.09, ya - yb + 0.4, 0.09, [0.3, 0.3, 0.32], null, false); }
    }
  }
  // 上の横桁（車の上、十分高い所だけ）と、そこに付けた灯り
  for (const t of [0.26, 0.38, 0.5, 0.62, 0.74]) {
    const z = lerp(z0, z1, t), y = h(t) + 0.2;
    B('metal').box(b.x0, y, z, b.halfO * 2 + 1.4, 0.4, 0.4, [0.3, 0.27, 0.25]);
    if (y < 7) continue;
    for (const s of [-1, 1]) {
      const lx = b.x0 + s * 5, D = city.B(b.x0, z, 'decals');
      B('glow').box(lx, y - 0.12, z, 1.4, 0.12, 0.3, WARM, null, false);
      D.drape = city.river; D.dy = 0;
      D.face([lx - 6.5, 0.03, z + 6.5], [13, 0, 0], [0, 0, -13], [0, 0, 1, 1], WARM.map((v) => v * 0.036)); // 10 枚が重なるので 1 枚は弱く（強いと路面が砂の色に見える）
      D.drape = null;
    }
  }
}

// 丘や橋に沿わせずに、書いた高さのまま敷く（drape を渡すと、その面に沿わせる）
function flat(city, x, z, mat, drape = null) { const b = city.B(x, z, mat); b.drape = drape; b.dy = 0; return b; }
const LINE_W = [0.2, 0.205, 0.22], LINE_Y = [0.3, 0.2, 0.04];
// 東西の道の路面の線：中央の二重の黄線・外側の白線・車線の間の破線（x0〜x1、中心 z、端の線 edge、破線 dash）
function roadLines(city, x0, x1, z, edge, dash, drape) {
  for (let a = x0; a < x1; a += 40) {
    const b = Math.min(x1, a + 40), M = flat(city, (a + b) / 2, z, 'mark', drape);
    const bar = (p, q, off, w, col) => M.face([p, 0.02, z + off + w / 2], [q - p, 0, 0], [0, 0, -w], [0, 0, 1, 1], col);
    for (const s of [-1, 1]) { bar(a, b, s * 0.2, 0.13, LINE_Y); bar(a, b, s * edge, 0.15, LINE_W); }
    for (let p = a + 2; p < b - 3; p += 9) for (const s of [-1, 1]) bar(p, p + 3.5, s * dash, 0.14, LINE_W);
    M.drape = null;
  }
}

// ══ 高架 ══（z = 192 の通りの上。両端は坂道）
function buildElevated(city, T) {
  const E = ELEV, Z = E.z, deck = city.deck, y = (x) => deck.y(x);
  const GIRDER = [0.115, 0.125, 0.145], PIER = [0.2, 0.195, 0.2];
  roadLines(city, E.x0 - 3, E.x1 + 3, Z, E.half - 0.35, E.half / 2, deck);
  // 手すり壁（half から 0.45m）と、外側の細い張り出し・桁の側面。長いので 60m ほどずつに分けて、近くのまとまりに入れる
  for (let i = 0; i + 1 < DECK_X.length; ) {
    let j = i + 1; while (j + 1 < DECK_X.length && DECK_X[j + 1] - DECK_X[i] < 64) j++;
    const xs = DECK_X.slice(i, j + 1), mx = (xs[0] + xs[xs.length - 1]) / 2, Y = xs.map(y), ramp = mx < E.deck0 || mx > E.deck1;
    const low = (k) => (ramp ? 0 : Y[k] - E.thick); // 坂道は地面まで壁
    for (const s of [-1, 1]) {
      const B = city.B(mx, Z, 'curb'), G = city.B(mx, Z, 'glow');
      const line = (o) => xs.map((x) => [x, Z + s * o]);
      // x が増える向きに進むと、右は +z 側
      parapet(B, line(E.half), line(E.half + 0.45), (k) => Y[k], (k) => Y[k] + E.rail, (k) => Y[k], CONC, s);
      const L = s > 0 ? line(E.outer) : line(E.outer).reverse(), at = (k) => (s > 0 ? k : xs.length - 1 - k);
      ribbon(B, L, (k) => low(at(k)), (k) => Y[at(k)] + 0.02, ramp ? CONC_D : GIRDER);
      // 桁の側面の光の線（街の側から見える）と、手すりの内側の細い反射板の線
      const L2 = s > 0 ? line(E.outer + 0.03) : line(E.outer + 0.03).reverse();
      ribbon(G, L2, (k) => Y[at(k)] - 0.42, (k) => Y[at(k)] - 0.16, (s > 0 ? MAG : CYAN).map((v) => v * 0.6));
      const L3 = s > 0 ? line(E.half - 0.02).reverse() : line(E.half - 0.02);
      ribbon(G, L3, (k) => Y[s > 0 ? xs.length - 1 - k : k] + 0.66, (k) => Y[s > 0 ? xs.length - 1 - k : k] + 0.74, WARM.map((v) => v * 0.3));
    }
    i = j;
  }
  // 坂道の先頭：黄色と黒の衝突よけ
  for (const [x, d] of [[E.x0, -1], [E.x1, 1]]) for (const s of [-1, 1]) {
    const z = Z + s * (E.half + 0.75);
    city.B(x, z, 'curb').box(x + d * 0.1, 0, z, 1.2, 0.95, 1.5, [0.42, 0.29, 0.03]);
    for (const k of [0.2, 0.5]) city.B(x, z, 'glow').box(x + d * 0.72, k + 0.08, z, 0.04, 0.14, 1.3, [2.6, 1.5, 0.2]);
  }
  // 坂道の横のすき間を埋める植え込み（コンクリートの縁と、刈り込んだ低い木）
  for (const [a, b, c, d] of PLANTERS) {
    const n = Math.max(1, Math.round((b - a) / 36)), w = (b - a) / n, mz = (c + d) / 2, dp = d - c;
    for (let i = 0; i < n; i++) {
      const x = a + w * (i + 0.5);
      city.B(x, mz, 'curb').box(x, 0, mz, w, 0.45, dp, CONC);
      city.B(x, mz, 'hedge').box(x, 0.4, mz, w - 0.5, PLANTER_H - 0.4, dp - 0.5);
    }
  }
  // 坂道の下の端の壁（桁の下の空間の行き止まり）
  for (const [x, d] of [[E.deck0, 1], [E.deck1, -1]]) {
    const B = city.B(x, Z, 'curb'), h = y(x);
    if (d > 0) B.face([x, 0, Z + E.outer], [0, 0, -2 * E.outer], [0, h, 0], [0, 0, 1, 1], CONC_D); else B.face([x, 0, Z - E.outer], [0, 0, 2 * E.outer], [0, h, 0], [0, 0, 1, 1], CONC_D);
    for (let k = -2; k <= 2; k++) city.B(x, Z, 'glow').box(x + d * 0.06, 0.7, Z + k * 2.8, 0.05, 0.5, 1.4, k % 2 ? [2.4, 1.4, 0.2] : [2.4, 0.3, 0.1]);
    // 行き止まりの矢羽根：まん中から左右へ（横道へ曲がれ、の意味）
    const G = city.B(x, Z, 'glow'), xa = x + d * 0.05, AMB = [1.5, 0.85, 0.12];
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
      const z = Z + s * (1.1 + k * 1.6), w = 0.42;
      for (const m of [-1, 1]) {
        const p = [xa, 2.6, z + s * 0.75], q = [xa, 2.6, z + s * (0.75 - w)], r = [xa, 2.6 + m * 0.75, z], t = [xa, 2.6 + m * 0.75, z - s * w];
        const f = d * s * m > 0; // 表の向きをそろえる
        if (f) { G.tri(p, r, q, [0, 0], [0, 0], [0, 0], AMB); G.tri(q, r, t, [0, 0], [0, 0], [0, 0], AMB); } else { G.tri(p, q, r, [0, 0], [0, 0], [0, 0], AMB); G.tri(q, t, r, [0, 0], [0, 0], [0, 0], AMB); }
      }
    }
  }
  // 桁の裏と、縦の桁 3 本
  for (let a = E.deck0; a < E.deck1; a += 31) {
    const b = Math.min(E.deck1, a + 31), m = (a + b) / 2, B = city.B(m, Z, 'curb');
    const ya = y(a) - E.thick, yb = y(b) - E.thick;
    B.tri([a, ya, Z - E.outer], [b, yb, Z - E.outer], [b, yb, Z + E.outer], [0, 0], [0, 0], [0, 0], GIRDER); B.tri([a, ya, Z - E.outer], [b, yb, Z + E.outer], [a, ya, Z + E.outer], [0, 0], [0, 0], [0, 0], GIRDER);
    for (const o of [-5, 0, 5]) B.box(m, E.beam + 0.35, Z + o, b - a, Math.min(ya, yb) - E.beam - 0.35 + 0.03, 0.7, GIRDER, null, false);
  }
  // 柱（門の形）：歩道に立つ 2 本の柱と、道をまたぐ梁。柱にはネオンの縦の線、梁の下に白い照明
  const xsP = [...new Set(city.map.pillars.map((p) => p.x))];
  xsP.forEach((x, i) => {
    const B = city.B(x, Z, 'curb'), G = city.B(x, Z, 'glow'), col = [MAG, CYAN, GOLD][i % 3].map((v) => v * 0.7);
    B.box(x, E.beam, Z, 1.3, 5.72 - E.beam, 9.7 * 2 + 1.3, PIER);
    for (const s of [-1, 1]) {
      const z = Z + s * 9.7;
      B.box(x, 0, z, 1.3, E.beam + 0.05, 1.3, PIER, null, false);
      B.box(x, 0.2, z, 1.56, 0.5, 1.56, [0.42, 0.29, 0.03]); // 足元の黄色い当て物
      for (const d of [-1, 1]) G.box(x + d * 0.67, 1.1, z - s * 0.4, 0.05, 3.2, 0.12, col, null, false);
    }
    // 下の道の照明：柱と柱の間に 2 列
    for (const q of [x + 8, x + 24]) {
      if (q > E.deck1 - 4) continue;
      for (const o of [-2.5, 2.5]) { city.B(q, Z, 'glow').box(q, E.beam + 0.7, Z + o, 2.6, 0.1, 0.22, [1.7, 2.3, 2.5], null, true); const L = city.B(q, Z, 'glow'); L.face([q - 1.3, E.beam + 0.69, Z + o - 0.11], [2.6, 0, 0], [0, 0, 0.22], [0, 0, 1, 1], [1.7, 2.3, 2.5]); }
      flat(city, q, Z, 'decals').face([q - 8, 0.035, Z + 7.6], [16, 0, 0], [0, 0, -15.2], [0, 0, 1, 1], [0.13, 0.19, 0.21]);
    }
  });
  // 上の道の街灯（外側の張り出しに立てる）
  for (let x = E.x0 + 46, k = 0; x < E.x1 - 40; x += 30, k++) { const s = k % 2 ? 1 : -1; lamp(city, x, y(x), Z + s * 7.45, 0, -s, k % 4 < 2 ? [2.6, 2.8, 3.2] : WARM, deck, { h: 6.8, arm: 2.6 }); }
  // 遮音壁（すりガラスの板と光る縁）：ところどころ、片側だけ
  for (const [a, b, s] of [[-262, -212, -1], [-176, -118, 1], [-84, -26, -1]]) for (let x = a; x < b; x += 6) {
    const z = Z + s * 7.0, M = city.B(x, z, 'metal'), yy = E.top;
    M.box(x, yy, z, 0.12, 2.9, 0.14, STEEL);
    M.face([x + 0.06, yy + 1.0, z], [5.9, 0, 0], [0, 1.8, 0], [0, 0, 1, 1], [0.07, 0.1, 0.13]);
    city.B(x, z, 'glow').box(x + 3, yy + 2.84, z, 6, 0.07, 0.1, (s > 0 ? MAG : CYAN).map((v) => v * 0.7));
  }
  // 案内の門：黒い板に矢印（文字は入れない）
  for (const [x, d] of [[-228, 1], [-60, -1]]) {
    const M = city.B(x, Z, 'metal'), G = city.B(x, Z, 'glow'), yy = E.top;
    for (const s of [-1, 1]) M.box(x, yy, Z + s * 7.5, 0.3, 6.6, 0.3, STEEL);
    M.box(x, yy + 6.2, Z, 0.35, 0.35, 15.3, STEEL);
    for (const o of [-3.4, 3.4]) {
      M.box(x, yy + 4.7, Z + o, 0.16, 2.2, 5.2, [0.02, 0.09, 0.06]);
      // 矢印は、その側を走ってくる車の方を向ける（右側通行：+x へ走る車は +z 側）
      const f = o > 0 ? -1 : 1;
      for (const q of [-1.3, 1.3]) for (const m of [-1, 1]) G.tri([x + f * 0.1, yy + 6.4, Z + o + q], [x + f * 0.1, yy + 5.5, Z + o + q + m * 0.75], [x + f * 0.1, yy + 5.9, Z + o + q], [0, 0], [0, 0], [0, 0], [1.2, 2.6, 1.9]);
      for (const q of [-1.3, 1.3]) G.box(x + f * 0.1, yy + 5.0, Z + o + q, 0.03, 0.9, 0.26, [1.2, 2.6, 1.9]);
    }
    void d;
  }
}

// ══ トンネル ══（z = -384 の丘の下）
function buildTunnel(city, T) {
  const U = TUNNEL, Z = U.z, W = U.half, C = U.ceil;
  const hill = (x, z) => city.hill.y(x, z);
  const TILE = [0.3, 0.29, 0.27], TILE_D = [0.12, 0.12, 0.13], ROOF = [0.085, 0.085, 0.095];
  const AMBER = [3.2, 1.75, 0.6];
  roadLines(city, U.x0 - 3, U.x1 + 3, Z, W - 0.4, W / 2, null);
  // ── 切り通し：両側の壁（道の床から丘の上の手すりまで）と、その外側の植え込み ──
  for (const [a, b] of [[U.x0, U.in0], [U.in1, U.x1]]) {
    const xs = city.hill.xs.filter((x) => x >= a - 1e-6 && x <= b + 1e-6), mx = (a + b) / 2;
    for (const s of [-1, 1]) {
      const B = city.B(mx, Z + s * W, 'curb'), G = city.B(mx, Z + s * W, 'glow'), H = city.B(mx, Z + s * W, 'plinth');
      const zi = Z + s * W, zm = Z + s * (W + 0.6), zo = Z + s * (W + U.plant);
      const line = (z) => xs.map((x) => [x, z]), top = (i) => hill(xs[i], zm) + U.rail, g = (i) => hill(xs[i], zm);
      parapet(B, line(zi), line(zm), () => 0, top, g, CONC, s);
      // 植え込み（手すり壁の外、歩道との間）
      parapet(H, line(zm), line(zo), (i) => g(i) + 0.55, (i) => g(i) + 0.55, (i) => g(i) - 0.1, [0.035, 0.075, 0.045], s);
      for (const x of [a + 0.2, b - 0.2]) { const y = hill(x, zo); B.box(x, y - 0.4, (zm + zo) / 2, 0.4, 1.0, Math.abs(zo - zm), CONC); } // 植え込みの両端の縁
      // 壁の光の線：入口へ向かう 2 本
      const L = s > 0 ? line(zi - 0.03).reverse() : line(zi + 0.03);
      ribbon(G, L, () => 0.95, () => 1.07, AMBER.map((v) => v * 0.7));
      ribbon(G, L, () => 0.12, () => 0.18, [0.5, 0.5, 0.55]);
    }
    // 壁の上の足元灯
    for (let x = a + 6; x < b - 3; x += 9) for (const s of [-1, 1]) city.B(x, Z, 'glow').box(x, hill(x, Z + s * W) + U.rail, Z + s * (W + 0.3), 0.3, 0.2, 0.3, WARM.map((v) => v * 0.8));
  }
  // ── 入口：上の壁と、開口部をふちどる光 ──
  for (const [x, d] of [[U.in0, -1], [U.in1, 1]]) {
    const xf = x + d * 0.8, B = city.B(x, Z, 'curb'), G = city.B(x, Z, 'glow'), t = hill(x, Z) + U.rail, w = W + U.wall;
    // 上の壁（外を向いた面・裏・上面）。両わきは切り通しの壁につながる
    B.box((xf + x + (d < 0 ? 0.3 : -0.3)) / 2, C, Z, 1.1, t - C, w * 2, CONC);
    B.box(xf - d * 0.1, t, Z, 0.5, 0.18, w * 2 + 0.3, [0.26, 0.25, 0.24]);
    // 縁の光（門の形）。入る瞬間に画面いっぱいに近づくので、にじみで車が見えなくならない明るさにする
    const RIM = CYAN.map((v) => v * 0.5);
    const xg = xf + d * 0.04;
    G.box(xg, C + 0.12, Z, 0.06, 0.26, W * 2 + 0.4, RIM);
    for (const s of [-1, 1]) G.box(xg, 0.3, Z + s * (W - 0.13), 0.06, C - 0.2, 0.22, RIM);
    // 上の壁の飾り：矢羽根の列（光は弱め）
    for (let k = -4; k <= 4; k++) for (const m of [-1, 1]) G.tri([xg, C + 1.7, Z + k * 1.5], [xg, C + 0.95, Z + k * 1.5 + m * 0.55], [xg, C + 1.25, Z + k * 1.5], [0, 0], [0, 0], [0, 0], [1.6, 0.35, 1.1]);
    // 丘の上の側（行き止まりの展望台）：赤い反射板
    for (let k = -2; k <= 2; k++) G.box(x - d * 0.28, hill(x, Z) + 0.45, Z + k * 2.9, 0.05, 0.4, 1.3, [2.2, 0.25, 0.15]);
  }
  // ── 中：壁（下は暗い腰壁、上は明るいタイル）・斜めの肩・天井・照明 ──
  const step = 18.27, n = Math.round((U.in1 - U.in0) / step);
  for (let i = 0; i < n; i++) {
    const a = lerp(U.in0, U.in1, i / n), b = lerp(U.in0, U.in1, (i + 1) / n), L = b - a, m = (a + b) / 2;
    const B = city.B(m, Z, 'curb'), G = city.B(m, Z, 'glow');
    for (const s of [-1, 1]) {
      const zi = Z + s * W, face = (y0, y1, z0, z1, col) => (s > 0 ? B.face([b, y0, z0], [-L, 0, 0], [0, y1 - y0, z1 - z0], [0, 0, 1, 1], col) : B.face([a, y0, z0], [L, 0, 0], [0, y1 - y0, z1 - z0], [0, 0, 1, 1], col));
      face(0, 0.85, zi, zi, TILE_D); face(0.85, 3.7, zi, zi, TILE); face(3.7, C, zi, zi - s * 1.5, ROOF);
      // 腰壁の上の光の線・肩の照明（だいだい色）
      const zg = zi - s * 0.03;
      const glow = (y0, y1, x0, x1, z0, z1, col) => (s > 0 ? G.face([x1, y0, z0], [x0 - x1, 0, 0], [0, y1 - y0, z1 - z0], [0, 0, 1, 1], col) : G.face([x0, y0, z0], [x1 - x0, 0, 0], [0, y1 - y0, z1 - z0], [0, 0, 1, 1], col));
      glow(0.85, 0.95, a, b, zg, zg, CYAN.map((v) => v * 0.55));
      for (const t of [0.25, 0.75]) {
        const x = lerp(a, b, t);
        glow(4.35, 4.75, x - 1.5, x + 1.5, zi - s * (0.513 + 0.03), zi - s * (0.829 + 0.03), AMBER);
        // 壁に落ちる光
        const D = flat(city, x, Z, 'decals');
        if (s > 0) D.face([x + 4.6, 0.5, zg - 0.01], [-9.2, 0, 0], [0, 4.2, 0], [0, 0, 1, 1], [0.34, 0.19, 0.075]); else D.face([x - 4.6, 0.5, zg + 0.01], [9.2, 0, 0], [0, 4.2, 0], [0, 0, 1, 1], [0.34, 0.19, 0.075]);
      }
      // 非常口の緑の灯り
      if (i % 4 === 2) G.box(m, 2.5, zi - s * 0.08, 1.1, 0.45, 0.08, [0.25, 2.2, 0.9]);
    }
    // 天井（下向き）と、床に落ちる光
    B.face([a, C, Z - W + 1.5], [L, 0, 0], [0, 0, 2 * W - 3], [0, 0, 1, 1], ROOF);
    for (const t of [0.25, 0.75]) flat(city, m, Z, 'decals').face([lerp(a, b, t) - 6, 0.03, Z + 7.3], [12, 0, 0], [0, 0, -14.6], [0, 0, 1, 1], [0.2, 0.11, 0.042]);
    // 天井のまん中の細い帯（等間隔の白い点）
    G.face([m - 1.0, C - 0.02, Z - 0.12], [2, 0, 0], [0, 0, 0.24], [0, 0, 1, 1], [1.5, 1.6, 1.8]);
  }
}
