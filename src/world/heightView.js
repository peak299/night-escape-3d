// 高さのある街の見た目（5 段階目、2026-12-24）：川と橋・高架・トンネル。
// 形の寸法はすべて terrain.js の数値から作る（当たり判定も同じ数値から作っているので、見た目とぶつかる場所がずれない）。
// 材質は町のほかの物と同じもの（plain・lit・decals・mark・道路）だけを使い、描画回数を増やさない。
import { ELEV, TUNNEL, RIVER, HILL, WATER_Y } from './terrain.js';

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
      const q = clip(clip(poly, 1, 0, -X[i]), -1, 0, X[i + 1]);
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
  city.baseY = 0; // ここでは高さをすべて自分で書く（足元の高さを足させない）
  if (T.f.river) buildRiver(city, T);
  if (T.f.elevated) buildElevated(city, T);
  if (T.f.hill && T.f.tunnel) buildTunnel(city, T);
  city.baseY = keep;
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
      D.face([lx - 6.5, 0.03, z + 6.5], [13, 0, 0], [0, 0, -13], [0, 0, 1, 1], WARM.map((v) => v * 0.085));
      D.drape = null;
    }
  }
}

function buildElevated() {}
function buildTunnel() {}
void HILL;
