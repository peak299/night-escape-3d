// 開けた場所（areas.js）の見た目を作る。3 段階目：街の自由さ（2026-12-18）
// areas.js が決めた「地面・小物・形を作って描くもの・街灯」を、city.js の材質ごとのまとめ（city.B）と小物（city.prop）に入れていく。
// 当たり判定は areas.js の obstacles（map.js が町の当たり判定に入れてある）。ここで描く形は、その多角形と同じ大きさにそろえてある。
import { circlePoly, orect } from './areas.js';

const TAU = Math.PI * 2;
const area2 = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; } return a / 2; }; // 町の多角形は面積が正（walls の外向きがそろう）
const orient = (p) => (area2(p) < 0 ? p.slice().reverse() : p);
// 多角形を d だけ外へ広げる（各点を、両隣の点から決めた外向きの向きへ動かす）
function offsetPoly(p, d) {
  const n = p.length;
  return p.map((q, i) => {
    const a = p[(i + n - 1) % n], b = p[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [q[0] + (dz / L) * d, q[1] - (dx / L) * d];
  });
}
function centroid(p) { let x = 0, z = 0; for (const q of p) { x += q[0]; z += q[1]; } return [x / p.length, z / p.length]; }
const ringBand = (B, inner, outer, y, col) => { for (let i = 0; i < inner.length; i++) { const j = (i + 1) % inner.length; B.polyTop([inner[i], inner[j], outer[j], outer[i]], y, 1, col); } };
const FLOOR_Y = (y) => 0.27 + (y - 0.3) * 3; // 床の重なり（石畳の上のタイルなど）が遠くでちらつかないよう、段差を 3 倍にする
const VCOL = { cobble: true, gravel: true }; // 頂点カラーを使う材質（そうでない材質に色を渡すと、頂点の数がずれて描けない）
const FLOOR_UV = { grass: 6, gravel: 6.4, cobble: 6.4, sidewalk: 4.8, asphalt: 1 };

export function buildAreas(city) {
  const map = city.map;
  for (const a of map.areas) {
    // 地面
    for (const f of a.floors) {
      const [cx, cz] = centroid(f.poly);
      const mat = f.mat === 'tile' ? 'sidewalk' : f.mat === 'parking' ? 'asphalt' : f.mat;
      const k = mat === 'gravel' ? 1.7 : mat === 'cobble' ? 1.35 : 1; // 夜の街の光でも道や石畳の質感が見えるように、頂点カラーで明るく
      city.B(cx, cz, mat).polyTop(f.poly, FLOOR_Y(f.y), FLOOR_UV[mat] || 6, VCOL[mat] ? f.col.map((v) => v * k) : null);
    }
    // 小物（木・ベンチ・カフェ・屋台・石灯籠・祠・資材）
    for (const it of a.items) city.prop(it.t, it.x, it.y, it.z, { r: it.r, s: it.s, sy: it.sy, c: it.c, decor: it.decor, hi: it.hi });
    for (const f of a.features) FEATURE[f.type]?.(city, a, f);
    for (const l of a.lamps) areaLamp(city, l);
  }
  for (const lane of map.laneList) if (lane.kind !== 'cross') laneDecor(city, lane);
}

// ── 街灯（道の街灯と同じ光り方。柱の足もとは当たり判定と同じ大きさの台）──
function areaLamp(city, l) {
  const { x, z, col } = l;
  const B = (m) => city.B(x, z, m);
  B('metal').box(x, 0.27, z, 1.1, 0.45, 1.1);
  B('metal').box(x, 0.27, z, 0.22, 6.9, 0.22);
  B('metal').box(x, 7.0, z, 0.7, 0.14, 0.7);
  B('glow').box(x, 7.14, z, 0.9, 0.16, 0.9, col, null, false);
  city.prop('cone', x, 0.05, z, { col: col.map((v) => v / 3) });
  B('decals').face([x - 7, 0.03, z + 7], [14, 0, 0], [0, 0, -14], [0, 0, 1, 1], col.map((v) => v * 0.13));
}

const FEATURE = {
  // 池：水面と、石の縁（外側と内側の壁と、てっぺんの帯）
  pond(city, a, f) {
    const poly = orient(f.poly), [cx, cz] = centroid(poly);
    const out = offsetPoly(poly, 0.55), inn = offsetPoly(poly, -0.05);
    const Bw = city.B(cx, cz, 'pond'), Bc = city.B(cx, cz, 'curb');
    Bw.polyTop(poly, 0.42, 720);
    Bc.walls(out, 0.27, 0.62);
    Bc.walls(inn.slice().reverse(), 0.27, 0.62);
    ringBand(Bc, inn, out, 0.62);
    // 池の底の縁：水の下へ向かう暗い帯（水面が白く飛ばないように）
  },
  // 噴水：丸い水盤・中央の台と鉢・光る輪。「高」では水柱（加算で光る細い柱）も
  fountain(city, a, f) {
    const { x, z, r } = f;
    const B = (m) => city.B(x, z, m);
    const outer = circlePoly(x, z, r, 28), inner = circlePoly(x, z, r - 0.7, 28);
    B('curb').walls(outer, 0.27, 0.78);
    B('curb').walls(inner.slice().reverse(), 0.27, 0.78);
    ringBand(B('curb'), inner, outer, 0.78);
    B('pond').polyTop(inner, 0.6, 720);
    B('metal').prism(circlePoly(x, z, 1.1, 12), 0.27, 2.2);
    B('curb').prism(circlePoly(x, z, 2.5, 16), 0.27, 0.9);
    B('metal').prism(circlePoly(x, z, 2.1, 16), 2.2, 2.55);
    B('glow').walls(circlePoly(x, z, r + 0.02, 28), 0.5, 0.62, 0, 1, 1, 0, [0.6, 1.5, 2.6]);
    B('glow').walls(circlePoly(x, z, 2.12, 16), 2.35, 2.5, 0, 1, 1, 0, [0.7, 1.7, 3.0]);
    B('decals').face([x - 15, 0.04, z + 15], [30, 0, 0], [0, 0, -30], [0, 0, 1, 1], [0.05, 0.12, 0.2]);
    // 水柱（高画質のみ）
    const D = city.B(x, z, 'deco');
    D.box(x, 2.55, z, 0.16, 3.2, 0.16, [0.5, 0.75, 1.1], null, false);
    for (let k = 0; k < 8; k++) {
      const an = (k / 8) * TAU, jx = x + Math.cos(an) * 1.7, jz = z + Math.sin(an) * 1.7;
      D.box(jx, 2.4, jz, 0.08, 1.1, 0.08, [0.4, 0.6, 0.95], null, false);
      D.box(x + Math.cos(an) * 3.6, 0.7, z + Math.sin(an) * 3.6, 0.06, 1.2, 0.06, [0.3, 0.5, 0.85], null, false);
    }
  },
  // 鳥居：朱色の 2 本の柱・上の梁（笠木）・下の梁（貫）
  torii(city, a, f) {
    const { x, z, span, h } = f;
    const RED = [0.55, 0.07, 0.04], BLACK = [0.04, 0.04, 0.05];
    const B = () => city.B(x, z, 'paint');
    for (const s of [-1, 1]) {
      B().box(x + (s * span) / 2, 0.27, z, 0.8, h, 0.8, RED);
      B().box(x + (s * span) / 2, 0.27, z, 1.15, 0.5, 1.15, [0.3, 0.3, 0.3]);
    }
    B().box(x, 0.27 + h * 0.74, z, span + 0.4, 0.36, 0.5, RED); // 貫
    B().box(x, 0.27 + h - 0.1, z, span + 2.6, 0.38, 0.8, RED); // 島木
    B().box(x, 0.27 + h + 0.28, z, span + 3.4, 0.3, 1.1, BLACK); // 笠木
    B().box(x, 0.27 + h * 0.74 + 0.36, z, 0.5, h * 0.26 - 0.45, 0.4, RED); // 額束
    city.prop('lantern', x, 0.27 + h * 0.74 - 0.55, z + 0.7, { s: 0.8, col: [2.2, 0.8, 0.3] });
  },
  // 拝殿：木の壁・朱色の柱・瓦の屋根・賽銭箱・中の明かり
  hall(city, a, f) {
    const { x, z, w, d } = f;
    const poly = orient(orect(x, z, w, d, 0));
    const B = (m) => city.B(x, z, m);
    B('metal').box(x, 0.27, z, w + 0.3, 1.0, d + 0.3, [0.3, 0.3, 0.3], null, true); // 基壇（当たり判定の中に収める）
    B('paint').box(x, 1.27, z, w - 1, 3.4, d - 1, [0.17, 0.1, 0.07]);
    for (let k = 0; k < 5; k++) B('paint').box(x - w / 2 + 1 + (k * (w - 2)) / 4, 1.27, z + d / 2 - 0.3, 0.5, 3.4, 0.5, [0.55, 0.07, 0.04]);
    B('glow').box(x, 1.8, z + d / 2 - 0.45, w - 4, 1.6, 0.06, [1.8, 0.9, 0.35], null, false);
    B('paint').box(x, 1.27, z + d / 2 + 0.3, 1.6, 0.7, 0.7, [0.14, 0.09, 0.06]); // 賽銭箱
    city.pagodaRoof(poly.map(([px, pz]) => [x + (px - x) * 0.96, z + (pz - z) * 0.96]), 4.67, () => 0.5, false);
    city.prop('lantern', x - w / 2 + 2, 3.3, z + d / 2 + 0.8, { s: 1.5 });
    city.prop('lantern', x + w / 2 - 2, 3.3, z + d / 2 + 0.8, { s: 1.5 });
    B('decals').face([x - 14, 0.3, z + d / 2 + 12], [28, 0, 0], [0, 0, -24], [0, 0, 1, 1], [0.18, 0.08, 0.02]);
  },
  // 手水舎：石の水盤と、柱 4 本の小さな瓦屋根
  temizuya(city, a, f) {
    const { x, z } = f;
    const B = (m) => city.B(x, z, m);
    B('metal').box(x, 0.27, z, 2.6, 0.85, 1.6, [0.3, 0.3, 0.3]);
    B('pond').polyTop([[x - 1.1, z - 0.6], [x + 1.1, z - 0.6], [x + 1.1, z + 0.6], [x - 1.1, z + 0.6]], 1.1, 720);
    for (const sx of [-1.8, 1.8]) for (const sz of [-1.4, 1.4]) B('paint').box(x + sx, 0.27, z + sz, 0.3, 3.0, 0.3, [0.17, 0.1, 0.07]);
    city.pagodaRoof(orient(orect(x, z, 4.4, 3.8, 0)), 3.3, () => 0.5, false);
    city.prop('lantern', x, 3.0, z + 1.9, { s: 0.9 });
  },
  // 提灯の線：両端の柱の間に線を張り、提灯（広場は温かい電球色）を等間隔に下げる
  lanternLine(city, a, f) {
    const warm = a.kind === 'piazza';
    const { a: p, b: q, h, n, sag } = f;
    const p0 = [p[0], h, p[1]], p1 = [q[0], h, q[1]];
    city.wire(p0, p1, sag);
    for (const e of [p, q]) {
      city.B(e[0], e[1], 'metal').box(e[0], 0.27, e[1], 0.3, h, 0.3);
      city.B(e[0], e[1], 'metal').box(e[0], 0.27, e[1], 0.8, 0.4, 0.8);
    }
    for (let k = 1; k < n; k++) {
      const t = k / n;
      city.prop('lantern', p[0] + (q[0] - p[0]) * t, h - 4 * sag * t * (1 - t) - 0.45, p[1] + (q[1] - p[1]) * t, warm ? { s: 0.6, col: [2.4, 1.6, 0.75] } : { s: 1 });
    }
  },
  // 空き地の大きな看板（広告）：2 本の柱の上の板。南向き
  billboard(city, a, f) {
    const { x, z, w, h, y } = f;
    const B = (m) => city.B(x, z, m);
    for (const s of [-1, 1]) B('metal').box(x + s * 5.5, 0.27, z, 0.9, y, 0.9);
    B('metal').box(x, y, z - 0.12, w + 0.6, h + 0.6, 0.2);
    const rect = city.adRects[Math.floor(((x * 13 + z * 7) % 1000 + 1000) % 1000) % city.adRects.length];
    B('screen').face([x - w / 2, y + 0.3, z + 0.02], [w, 0, 0], [0, h, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
    B('decals').face([x - 12, 0.04, z + 18], [24, 0, 0], [0, 0, -22], [0, 0, 1, 1], [0.3, 0.14, 0.34]);
  },
  // 水たまり：暗くてつやのある円
  puddle(city, a, f) {
    if (city.hill) { const [gx, gz] = city.hill.grad(f.x, f.z); if (Math.hypot(gx, gz) > 0.01) return; } // 坂に水はたまらない
    city.B(f.x, f.z, 'pond').polyTop(circlePoly(f.x, f.z, f.r, 12), 0.285, 720);
  },
  // ブロック塀：灰色の塀（上に薄い笠石）
  walls(city, a, f) {
    for (const w of f.list) {
      const B = city.B(w.x, w.z, 'curb');
      B.obox(w.x, 0.27, w.z, w.len, w.h, w.thick, w.ux, w.uz, f.col);
      city.B(w.x, w.z, 'metal', true).obox(w.x, 0.27 + w.h, w.z, w.len + 0.1, 0.12, w.thick + 0.15, w.ux, w.uz, [0.34, 0.34, 0.36]);
    }
  },
  // 記念碑：段のある台の上に細い石柱。てっぺんが光る
  monument(city, a, f) {
    const { x, z } = f;
    const B = (m) => city.B(x, z, m);
    const dx = Math.cos(0.4), dz = -Math.sin(0.4);
    B('curb').obox(x, 0.27, z, 3.0, 0.4, 3.0, dx, dz);
    B('metal').obox(x, 0.67, z, 2.0, 0.5, 2.0, dx, dz);
    B('metal').obox(x, 1.17, z, 1.0, 6.5, 1.0, dx, dz);
    B('glow').box(x, 7.7, z, 0.5, 0.5, 0.5, [0.8, 2.4, 3.0], null, true);
    city.prop('cone', x, 0.05, z, { s: 0.7, sy: 0.9, col: [0.1, 0.25, 0.3] });
  },
  // 駐車場の区画線
  carparkLines(city, a, f) {
    const [x0, z0, x1, z1] = f.rect;
    const stall = 2.6, n = Math.floor((x1 - x0 - 8) / stall), sx = x0 + 4 + ((x1 - x0 - 8) - n * stall) / 2;
    const W = [0.2, 0.205, 0.22], Y = [0.3, 0.2, 0.04];
    const line = (x, z, w, d, col) => city.B(x, z, 'mark').face([x - w / 2, 0.29, z + d / 2], [w, 0, 0], [0, 0, -d], [0, 0, 1, 1], col);
    for (const zc of [z0 + 6.6, z0 + 21, z0 + 26.2, z0 + 40.6]) {
      for (let i = 0; i <= n; i += 1) line(sx + i * stall, zc, 0.12, 5.2, W);
      line((x0 + x1) / 2, zc + (zc < (z0 + z1) / 2 ? 2.6 : -2.6), x1 - x0 - 8, 0.12, W);
    }
    // 通路の矢印（長い線）
    for (const zc of [z0 + 13.8, z0 + 33.4]) for (let x = x0 + 8; x < x1 - 14; x += 9) line(x + 2, zc, 3.5, 0.14, Y);
  },
};

// ── 路地の飾り（直交以外の型）：頭上の電線・提灯・入口の自動販売機・階段 ──
function laneDecor(city, lane) {
  const rA = (() => { let s = Math.round(lane.pts[0][0] * 31 + lane.pts[0][1] * 17) >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const half = lane.width / 2 + 0.4;
  for (let i = 0; i + 1 < lane.pts.length; i++) {
    const a = lane.pts[i], b = lane.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 6) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, px = -uz, pz = ux;
    for (let s = 4; s < L - 3; s += 6 + rA() * 4) {
      const x = a[0] + ux * s, z = a[1] + uz * s, j = (rA() - 0.5) * 5;
      const p0 = [x - px * half - ux * j, 7.4 + rA(), z - pz * half - uz * j], p1 = [x + px * half + ux * j, 7.2 + rA(), z + pz * half + uz * j];
      city.wire(p0, p1, 0.3);
      if (rA() < 0.6) for (let k = 1; k <= 3; k++) { const t = k / 4; city.prop('lantern', p0[0] + (p1[0] - p0[0]) * t, (p0[1] + p1[1]) / 2 - 0.9 - Math.sin(t * Math.PI) * 0.3, p0[2] + (p1[2] - p0[2]) * t); }
    }
  }
  const st = lane.stairs;
  if (st) {
    // 階段：奥へ 9m で 3m のぼる（段ごとの箱）。両側に低い壁、上に灯り
    const n = 10, dir = st.z1 > st.z0 ? 1 : -1, len = Math.abs(st.z1 - st.z0) / n;
    const zc = (st.z0 + st.z1) / 2;
    const B = (m) => city.B(st.x, zc, m);
    for (let k = 0; k < n; k++) {
      const z = st.z0 + dir * (k + 0.5) * len;
      B('curb').box(st.x, 0.02, z, st.w, 0.25 + 0.3 * (k + 1), len, [0.34, 0.33, 0.33]);
    }
    for (const s of [-1, 1]) {
      const poly = [[st.x + s * (st.w / 2 + 0.2), st.z0], [st.x + s * (st.w / 2 + 0.2), st.z1], [st.x + s * st.w / 2, st.z1], [st.x + s * st.w / 2, st.z0]];
      B('metal').prism(orient(poly), 0.25, 1.6);
    }
    for (const k of [2, 6]) city.prop('lantern', st.x + (k % 4 ? -1 : 1) * (st.w / 2 - 0.4), 0.25 + 0.3 * (k + 1) + 2.4, st.z0 + dir * (k + 0.5) * len, { s: 1.1 });
    city.prop('vending', st.x + lane.width / 2 + 0.1, 0.25, st.z0 - dir * 2.5, { r: -Math.PI / 2, c: 1 });
  }
}
