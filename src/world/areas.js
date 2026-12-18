// 開けた場所（公園・広場・市場・神社・空き地・駐車場・遊歩道）の設計。3 段階目：街の自由さ（2026-12-18）
// three.js を使わない「データだけ」のモジュール。map.js が呼び、当たり判定の多角形（obstacles）と、見た目の元になる一覧を作る。
//  ・area.floors … 地面（芝・石畳・砂利・タイル）の多角形。city.js が材質ごとにまとめて描く
//  ・area.items … 小物の一覧（木・ベンチ・カフェ・屋台・鳥居…）。col が付いたものは当たり判定の多角形も同じ場所に作る
//  ・area.features … 噴水・池・本殿・看板など、形を作って描くもの
// 当たり判定は 1m 方眼でも見るので、小さな物は最低 1.1m 幅の多角形にする（細すぎると高速でもすり抜ける・方眼に載らない）
import { mulberry32 } from '../util.js';

const TAU = Math.PI * 2;
export const circlePoly = (x, z, r, n = 8) => { const o = []; for (let k = 0; k < n; k++) { const a = Math.PI / n + (k / n) * TAU; o.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); } return o; };
// 向き r（props の回転と同じ。ローカル +z が (sin r, cos r)）で置いた長方形。w はローカル x（横）、d はローカル z（前後）
export function orect(x, z, w, d, r = 0) {
  const lx = [Math.cos(r), -Math.sin(r)], lz = [Math.sin(r), Math.cos(r)];
  const P = (a, b) => [x + lx[0] * a + lz[0] * b, z + lx[1] * a + lz[1] * b];
  return [P(-w / 2, -d / 2), P(w / 2, -d / 2), P(w / 2, d / 2), P(-w / 2, d / 2)];
}
const rectPoly = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
function distSeg(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
  let t = ((px - a[0]) * dx + (pz - a[1]) * dz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(a[0] + dx * t - px, a[1] + dz * t - pz);
}
const distPolyline = (px, pz, pts) => { let d = Infinity; for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, distSeg(px, pz, pts[i], pts[i + 1])); return d; };
function inPoly(p, x, z) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], zi = p[i][1], xj = p[j][0], zj = p[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const distPoly = (p, x, z) => { let d = Infinity; for (let i = 0; i < p.length; i++) d = Math.min(d, distSeg(x, z, p[i], p[(i + 1) % p.length])); return inPoly(p, x, z) ? 0 : d; };
// 折れ線の帯（幅 w）を、四角の多角形の並びにする
function strip(pts, w) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    const nx = (-dz / L) * (w / 2), nz = (dx / L) * (w / 2);
    out.push([[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]);
  }
  return out;
}

// ── 計画：どこに何を作るか（町の碁盤の目のマスの番号 i（東西）, j（南北））──
// cells：このマスを使う。rect：開けた場所の範囲（無ければマスぜんぶ）。frame：残りの帯に建てる建物の種類。
// closeStreet：2 つのマスの間の通りをふさいで、1 つの広場にする（z = 通りの中心、a・b = 両側のアベニューの中心の x）
export const AREA_PLANS = [
  { id: 'piazza', kind: 'piazza', name: '石畳の広場', cells: [[8, 6], [8, 7]], rect: [106, -234, 182, -150], closeStreet: { z: -192, a: 96, b: 192 }, frame: 'old' },
  { id: 'park-pond', kind: 'park', name: '池のある公園', cells: [[10, 3]] },
  { id: 'park-small', kind: 'park', name: '小さな公園', cells: [[1, 14]], small: true },
  { id: 'shrine', kind: 'shrine', name: '神社', cells: [[3, 9]] },
  { id: 'market', kind: 'market', name: '屋台の市場', cells: [[3, 10]] },
  { id: 'vacant-sw', kind: 'vacant', name: '空き地', cells: [[3, 13]] },
  { id: 'vacant-ne', kind: 'vacant', name: '空き地', cells: [[10, 1]] },
  { id: 'vacant-e', kind: 'vacant', name: '空き地', cells: [[12, 9]] },
  { id: 'carpark', kind: 'carpark', name: '駐車場', cells: [[11, 8]] },
];
// 新しい高層ビルが急に建つマス（広場つき）と、古い低層の街並みにするマス
export const NEW_CELLS = { '11,3': 'S', '2,5': 'E', '7,13': 'W', '5,11': 'N', '12,12': 'N', '6,12': 'E' };
export const OLD_CELLS = new Set(['9,9', '9,10', '10,5', '10,4', '12,3', '2,4', '2,6', '1,5', '8,12', '5,12', '6,13', '8,13']);
// 路地の型を決めたいマス（それ以外の東京地区は乱数で決める）
export const LANE_CELLS = { '1,8': 'slant', '2,3': 'zigzag', '2,10': 'stairs', '1,11': 'deadend', '2,8': 'slant', '4,11': 'zigzag', '2,1': 'deadend', '1,3': 'stairs',
  '9,2': 'slant', '8,4': 'deadend', '12,5': 'zigzag', '4,14': 'slant', '2,13': 'deadend', '6,14': 'stairs', '9,14': 'zigzag' };

// ── 共通：小物と当たり判定の入れ物 ──
class Builder {
  constructor(id, kind, rect, name, rng) {
    this.area = { id, kind, name, rect, cx: (rect[0] + rect[2]) / 2, cz: (rect[1] + rect[3]) / 2, floors: [], items: [], features: [], lamps: [], obstacles: [] };
    this.rng = rng;
  }
  floor(poly, mat, col = [1, 1, 1], y = 0.3) { this.area.floors.push({ poly, mat, col, y }); }
  obstacle(poly, kind) { this.area.obstacles.push({ poly, kind }); }
  // 小物（col：当たり判定の多角形があれば渡す。decor：「低」では描かない、hi：「高」だけ）
  item(t, x, z, o = {}, col = null) {
    this.area.items.push({ t, x, y: o.y ?? 0.3, z, r: o.r || 0, s: o.s, sy: o.sy, c: o.c || 0, decor: !!o.decor, hi: !!o.hi });
    if (col) this.obstacle(col, o.kind || t);
  }
  feature(f) { this.area.features.push(f); }
  // 提灯の線：両端に柱（当たり判定つき）
  lanternLine(a, b, h, n, sag) { this.feature({ type: 'lanternLine', a, b, h, n, sag }); for (const e of [a, b]) this.obstacle(orect(e[0], e[1], 1.4, 1.4, 0), 'pole'); }
  lamp(x, z, col = [3.2, 2.3, 1.2], collide = true) { this.area.lamps.push({ x, z, col }); if (collide) this.obstacle(orect(x, z, 1.3, 1.3, 0), 'lamp'); }
  // 木：当たり判定は半径 0.85（足元の植え込みの縁と同じ大きさ）
  tree(x, z, c = 0, s = 1) { this.item('ptree', x, z, { r: this.rng() * 6.28, s, c }, circlePoly(x, z, 0.85, 8)); }
  decorTree(x, z, c = 0, s = 1) { this.item('ptree', x, z, { r: this.rng() * 6.28, s, c, decor: true }); }
  bench(x, z, r) { this.item('bench', x, z, { r }, orect(x, z, 2.1, 1.2, r)); }
}
const pickC = (rng, n) => Math.floor(rng() * n);

// ── 池のある公園：芝・砂利の道・池・木（桜・いちょう・プラタナス）・ベンチ・街灯 ──
function genPark(B, rect, plan) {
  const [x0, z0, x1, z1] = rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rng = B.rng;
  const W = x1 - x0, D = z1 - z0;
  B.floor(rectPoly(x0, z0, x1, z1), 'grass', [1, 1, 1], 0.3);
  // 道：横切る 2 本のゆるいカーブと、池のまわり
  const paths = plan.small
    ? [[[x0, cz], [cx - 8, cz + 3], [cx + 8, cz - 3], [x1, cz]], [[cx, z0], [cx + 2, cz], [cx - 2, z1]]]
    : [[[x0, cz + 12], [cx - 22, cz + 14], [cx, cz + 15.5], [cx + 22, cz + 13], [x1, cz + 10]], [[cx - 18, z0], [cx - 20, cz - 6], [cx - 16, cz + 14]], [[cx + 24, z1], [cx + 22, cz + 18], [cx + 24, cz + 12]]];
  const trail = [];
  for (const p of paths) { for (const q of strip(p, plan.small ? 3.4 : 4)) B.floor(q, 'gravel', [0.92, 0.9, 0.86], 0.32); trail.push(p); }
  // 池（細長いゆがんだ形。小さな公園には池なし）
  let pond = null;
  if (!plan.small) {
    const pc = [cx + 6, cz - 6];
    pond = [];
    const N = 16;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * TAU, wob = 1 + 0.22 * Math.sin(a * 3 + 1) + 0.12 * Math.cos(a * 5);
      pond.push([pc[0] + Math.cos(a) * 15 * wob, pc[1] + Math.sin(a) * 7.2 * wob]);
    }
    B.obstacle(pond, 'pond');
    B.feature({ type: 'pond', poly: pond, y: 0.34 });
  }
  // 木：道・池・縁から離して、間をあけて置く
  const trees = [];
  const nTree = plan.small ? 9 : 24;
  for (let tries = 0; tries < 900 && trees.length < nTree; tries++) {
    const x = x0 + 4 + rng() * (W - 8), z = z0 + 4 + rng() * (D - 8);
    if (pond && distPoly(pond, x, z) < 3.2) continue;
    if (trail.some((p) => distPolyline(x, z, p) < 3.4)) continue;
    if (trees.some((t) => Math.hypot(t[0] - x, t[1] - z) < (plan.small ? 8 : 6.5))) continue;
    trees.push([x, z]);
  }
  trees.forEach(([x, z], k) => B.tree(x, z, k % 4 === 2 ? 2 : pickC(rng, 4), 0.95 + rng() * 0.45));
  // 公園の「かざり」の木（当たり判定なし・「低」では描かない）：縁にそって
  for (let k = 0; k < 10; k++) { const x = x0 + 1.4 + rng() * (W - 2.8), z = rng() < 0.5 ? z0 + 1.6 : z1 - 1.6; B.decorTree(x, z, pickC(rng, 4), 0.8 + rng() * 0.3); }
  // ベンチ：道ばたと池のほとり
  if (pond) {
    const pc = [cx + 6, cz - 6];
    for (const a of [0.55, 2.35, 3.9, 5.6]) {
      const px = pc[0] + Math.cos(a) * 21, pz = pc[1] + Math.sin(a) * 12.6; // 池のまわり
      if (px < x0 + 3 || px > x1 - 3 || pz < z0 + 3 || pz > z1 - 3) continue;
      if (distPoly(pond, px, pz) < 2.6 || trees.some((t) => Math.hypot(t[0] - px, t[1] - pz) < 2.4)) continue;
      B.bench(px, pz, Math.atan2(pc[0] - px, pc[1] - pz));
    }
  }
  const mainPath = paths[0];
  for (const t of plan.small ? [0.3, 0.7] : [0.22, 0.58, 0.82]) {
    const i = Math.min(mainPath.length - 2, Math.floor(t * (mainPath.length - 1)));
    const a = mainPath[i], b = mainPath[i + 1], f = (t * (mainPath.length - 1)) - i;
    const px = a[0] + (b[0] - a[0]) * f, pz = a[1] + (b[1] - a[1]) * f + 3.3;
    if (trees.some((q) => Math.hypot(q[0] - px, q[1] - pz) < 2.6)) continue;
    B.bench(px, pz, Math.PI);
  }
  // 街灯（道にそって）。光は暖かい白
  for (const p of trail) {
    for (let k = 1; k <= (plan.small ? 1 : 2); k++) {
      const i = Math.min(p.length - 2, Math.floor((k / 3) * (p.length - 1))), a = p[i], b = p[i + 1];
      const lx = (a[0] + b[0]) / 2 + 2.6, lz = (a[1] + b[1]) / 2 - 2.6;
      if (trees.some((q) => Math.hypot(q[0] - lx, q[1] - lz) < 2.2) || (pond && distPoly(pond, lx, lz) < 2)) continue;
      B.lamp(lx, lz, [3.0, 2.6, 1.9]);
    }
  }
  for (let k = 0; k < (plan.small ? 6 : 14); k++) {
    const x = x0 + 2 + rng() * (W - 4), z = z0 + 2 + rng() * (D - 4);
    if (pond && distPoly(pond, x, z) < 1.6) continue;
    if (trail.some((p) => distPolyline(x, z, p) < 2.2)) continue;
    B.item('bush', x, z, { r: rng() * 6, s: 0.8 + rng() * 0.7, decor: true });
  }
}

// ── 石畳の広場：噴水・カフェのテラス・プラタナス・ベンチ・街灯（ドリフトで回れる広さ）──
function genPiazza(B, rect) {
  const [x0, z0, x1, z1] = rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rng = B.rng;
  B.floor(rectPoly(x0, z0, x1, z1), 'cobble', [1, 0.96, 0.9], 0.3);
  B.floor(circlePoly(cx, cz, 12.5, 24), 'tile', [1, 1, 1], 0.31);
  B.feature({ type: 'fountain', x: cx, z: cz, r: 6.6 });
  B.obstacle(circlePoly(cx, cz, 6.8, 16), 'fountain');
  // 噴水のまわりのベンチ（中心から 11m。外側を向く）
  for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + (k * Math.PI) / 2, bx = cx + Math.cos(a) * 11.5, bz = cz + Math.sin(a) * 11.5; B.bench(bx, bz, Math.atan2(cx - bx, cz - bz)); }
  // 北と南の建物の前：カフェのテラス（パラソル）と、その外側の並木
  for (const side of [0, 1]) {
    const zz = side ? z1 - 3.6 : z0 + 3.6, face = side ? Math.PI : 0;
    for (let k = 0; k < 8; k++) {
      const x = x0 + 6 + k * ((x1 - x0 - 12) / 7);
      if (rng() < 0.15) continue;
      B.item('cafe', x, zz, { r: face + (rng() - 0.5) * 0.3, c: pickC(rng, 6) }, circlePoly(x, zz, 1.25, 8));
    }
    const tz = side ? z1 - 10.5 : z0 + 10.5;
    for (let k = 0; k < 6; k++) { const x = x0 + 9 + k * ((x1 - x0 - 18) / 5); B.tree(x, tz, 0, 1.1 + rng() * 0.2); }
    for (let k = 0; k < 3; k++) B.lamp(x0 + 20 + k * 18, side ? z1 - 7.2 : z0 + 7.2, [3.2, 2.6, 1.7]);
  }
  // 屋台の花・低い植え込み（かざり）
  for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU; B.item('bush', cx + Math.cos(a) * 14.5, cz + Math.sin(a) * 14.5, { s: 0.9, decor: true }); }
  // 広場の中のお祭り提灯の線（かざり）
  B.lanternLine([x0 + 3, cz - 15], [x1 - 3, cz - 15], 6.2, 12, 0.9);
  B.lanternLine([x0 + 3, cz + 15], [x1 - 3, cz + 15], 6.2, 12, 0.9);
}

// ── 神社：鳥居・参道・石灯籠・拝殿・手水舎・祠・社寺林 ──
function genShrine(B, rect) {
  const [x0, z0, x1, z1] = rect, cx = (x0 + x1) / 2, rng = B.rng;
  B.floor(rectPoly(x0, z0, x1, z1), 'gravel', [0.78, 0.76, 0.72], 0.3);
  B.floor(rectPoly(cx - 2.8, z0 + 24, cx + 2.8, z1), 'tile', [0.9, 0.9, 0.92], 0.32); // 参道の石畳
  B.floor(rectPoly(cx - 9, z0 + 18, cx + 9, z0 + 25), 'tile', [0.9, 0.9, 0.92], 0.32);
  // 拝殿
  const hz = z0 + 12.5;
  B.feature({ type: 'hall', x: cx, z: hz, w: 15, d: 9 });
  B.obstacle(orect(cx, hz, 15.4, 9.4, 0), 'hall');
  // 鳥居（手前と奥）
  for (const [tz, span] of [[z1 - 3.5, 7.4], [z1 - 23, 6]]) {
    B.feature({ type: 'torii', x: cx, z: tz, span, h: 5.8 });
    for (const s of [-1, 1]) B.obstacle(orect(cx + s * span / 2, tz, 1.3, 1.3, 0), 'torii');
  }
  // 石灯籠（参道の両側）
  for (const tz of [z1 - 10, z1 - 16, z1 - 30]) for (const s of [-1, 1]) B.item('slantern', cx + s * 4.6, tz, { r: 0 }, orect(cx + s * 4.6, tz, 1.15, 1.15, 0));
  // 手水舎・祠
  B.feature({ type: 'temizuya', x: cx + 17, z: z0 + 28 });
  B.obstacle(orect(cx + 17, z0 + 28, 4, 3.4, 0), 'temizuya');
  for (const [hx, hz2] of [[cx - 24, z0 + 30], [cx + 26, z0 + 8]]) B.item('hokora', hx, hz2, { r: hx < cx ? Math.PI / 2 : -Math.PI / 2 }, orect(hx, hz2, 1.8, 1.8, 0));
  // 社寺林：縁に沿って濃い木（東西の入口はあける）
  const spots = [];
  for (let k = 0; k < 8; k++) { spots.push([x0 + 3 + k * 5.2, z0 + 3.2]); }
  for (let k = 0; k < 6; k++) { const z = z0 + 8 + k * 6.4; if (k !== 2 && k !== 3) { spots.push([x0 + 3, z]); spots.push([x1 - 3, z]); } }
  for (const [x, z] of spots) B.tree(x + (rng() - 0.5) * 1.2, z + (rng() - 0.5) * 1.2, 3, 1.15 + rng() * 0.35);
  for (let k = 0; k < 6; k++) B.decorTree(x0 + 2 + rng() * (x1 - x0 - 4), z0 + 5 + rng() * 14, 3, 1.0 + rng() * 0.3);
  // 参道の提灯（かざり）
  B.lanternLine([cx - 5.4, z1 - 12], [cx + 5.4, z1 - 12], 4.6, 6, 0.45);
  B.lanternLine([cx - 5.4, z1 - 27], [cx + 5.4, z1 - 27], 4.6, 6, 0.45);
  B.lamp(cx - 12, z1 - 6, [3.4, 2.0, 0.9]); B.lamp(cx + 12, z1 - 6, [3.4, 2.0, 0.9]);
  B.lamp(cx - 14, z0 + 24, [3.4, 2.0, 0.9]);
}

// ── 屋台の市場（アジアの夜市）：屋台の列・頭上の提灯・木箱 ──
function genMarket(B, rect) {
  const [x0, z0, x1, z1] = rect, cx = (x0 + x1) / 2, rng = B.rng;
  B.floor(rectPoly(x0, z0, x1, z1), 'cobble', [0.72, 0.68, 0.66], 0.3);
  const rows = [z0 + 9, z0 + 19.5, z0 + 30, z0 + 40.5];
  rows.forEach((z, ri) => {
    for (let k = 0; k < 5; k++) {
      const x = x0 + 11 + k * 13.5;
      if (rng() < 0.12) continue;
      const r = ri % 2 ? Math.PI : 0;
      B.item('stall', x, z, { r, c: pickC(rng, 6) }, orect(x, z, 3.7, 2.6, r));
      if (rng() < 0.7) B.item('lantern', x - 1.4, z, { y: 3.2, decor: true });
      if (rng() < 0.7) B.item('lantern', x + 1.4, z, { y: 3.2, decor: true });
    }
    // 屋台の列の上に、提灯の線
    B.lanternLine([x0 + 2, z + (ri % 2 ? 4.6 : -4.6)], [x1 - 2, z + (ri % 2 ? 4.6 : -4.6)], 5.4, 10, 0.7);
  });
  for (let k = 0; k < 8; k++) { const x = x0 + 8 + rng() * (x1 - x0 - 16), z = z0 + 4.5 + rng() * (z1 - z0 - 9); B.item('junk', x, z, { r: rng() * 6, c: 4, decor: true }); }
  for (const [x, z] of [[x0 + 5, z0 + 4], [x1 - 5, z0 + 4], [x0 + 5, z1 - 4], [x1 - 5, z1 - 4]]) B.lamp(x, z, [3.4, 1.8, 0.8]);
}

// ── 空き地：砂利・ブロック塀（出入り口あり）・資材・看板・水たまり ──
function genVacant(B, rect) {
  const [x0, z0, x1, z1] = rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rng = B.rng;
  B.floor(rectPoly(x0, z0, x1, z1), 'gravel', [0.5, 0.46, 0.4], 0.3);
  const walls = [];
  const W = x1 - x0, D = z1 - z0;
  const pickGap = (len, w) => { const s = 8 + rng() * (len - 16 - w); return [s, s + w]; };
  // 塀：4 辺。向かい合う 2 辺に 11m の入口、ほかの辺に 5m の崩れた所
  const northOpen = rng() < 0.5;
  const sides = [
    { a: [x0 + 1, z0 + 1], b: [x1 - 1, z0 + 1], gaps: [pickGap(W - 2, northOpen ? 11 : 5)] },
    { a: [x1 - 1, z0 + 1], b: [x1 - 1, z1 - 1], gaps: [pickGap(D - 2, northOpen ? 5 : 11)] },
    { a: [x1 - 1, z1 - 1], b: [x0 + 1, z1 - 1], gaps: [pickGap(W - 2, northOpen ? 11 : 5)] },
    { a: [x0 + 1, z1 - 1], b: [x0 + 1, z0 + 1], gaps: [pickGap(D - 2, northOpen ? 5 : 11)] },
  ];
  for (const s of sides) {
    const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    const cuts = [0, ...s.gaps.flat(), L];
    for (let k = 0; k < cuts.length; k += 2) {
      const s0 = cuts[k], s1 = cuts[k + 1];
      if (s1 - s0 < 1.5) continue;
      const mx = s.a[0] + ux * (s0 + s1) / 2, mz = s.a[1] + uz * (s0 + s1) / 2;
      const rot = Math.abs(ux) > 0.5 ? 0 : Math.PI / 2;
      B.obstacle(orect(mx, mz, s1 - s0, 1.2, rot), 'wall');
      walls.push({ x: mx, z: mz, len: s1 - s0, ux, uz, thick: 1.2, h: 1.6 });
    }
  }
  B.feature({ type: 'walls', list: walls, col: [0.26, 0.26, 0.28] });
  // 資材の山・ドラム缶・タイヤ
  const spots = [[cx - 16, cz + 7], [cx + 14, cz - 6], [cx - 3, cz - 11], [cx + 18, cz + 9], [cx - 21, cz - 7]];
  spots.forEach(([x, z], k) => { if (rng() < 0.85) B.item('junk', x + (rng() - 0.5) * 3, z + (rng() - 0.5) * 3, { r: rng() * 6, c: k % 4 }, circlePoly(x, z, 1.35, 8)); });
  // 看板（2 本の柱の上。通り側＝南向き。柱が当たり判定）
  B.feature({ type: 'billboard', x: cx, z: cz + 3, w: 15, h: 6, y: 5 });
  for (const s of [-1, 1]) B.obstacle(orect(cx + s * 5.5, cz + 3, 1.2, 1.2, 0), 'post');
  B.lamp(x0 + 5, z0 + 5, [3.2, 2.2, 1.1]); B.lamp(x1 - 5, z1 - 5, [3.2, 2.2, 1.1]);
  for (let k = 0; k < 8; k++) B.item('bush', x0 + 4 + rng() * (W - 8), z0 + 4 + rng() * (D - 8), { r: rng() * 6, s: 0.5 + rng() * 0.8, decor: true });
  for (let k = 0; k < 5; k++) B.feature({ type: 'puddle', x: x0 + 8 + rng() * (W - 16), z: z0 + 6 + rng() * (D - 12), r: 2 + rng() * 2.4 });
}

// ── 駐車場（青空）：区画線・止まっている車の列・通路・照明。通路は走れる ──
function genCarpark(B, rect) {
  const [x0, z0, x1, z1] = rect, rng = B.rng;
  B.floor(rectPoly(x0, z0, x1, z1), 'asphalt', [1, 1, 1], 0.3);
  B.feature({ type: 'carparkLines', rect });
  const stall = 2.6, n = Math.floor((x1 - x0 - 8) / stall), sx = x0 + 4 + ((x1 - x0 - 8) - n * stall) / 2;
  // 列：北の壁ぎわ・背中合わせの 2 列・南の壁ぎわ（通路の幅 9m）
  const rows = [[z0 + 6.6, Math.PI], [z0 + 21, 0], [z0 + 26.2, Math.PI], [z0 + 40.6, 0]];
  for (const [z, face] of rows) {
    for (let i = 0; i < n; i++) {
      if (rng() < 0.42) continue;
      const x = sx + (i + 0.5) * stall + (rng() - 0.5) * 0.25;
      const rot = face + (rng() - 0.5) * 0.06;
      B.item('car', x, z, { r: rot, c: pickC(rng, 8) }, orect(x, z, 2.0, 4.7, rot));
    }
  }
  for (const [x, z] of [[x0 + 20, z0 + 4 + 5.4 + 4.6], [x1 - 20, z0 + 4 + 5.4 + 4.6], [x0 + 20, z1 - 4 - 5.4 - 4.6], [x1 - 20, z1 - 4 - 5.4 - 4.6]]) B.lamp(x, z, [3.0, 2.8, 2.4]);
}

// ── 高層ビルの前の小さな広場（タワーの足元）──
function genCourt(B, rect) {
  const [x0, z0, x1, z1] = rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rng = B.rng;
  const W = x1 - x0, D = z1 - z0;
  B.floor(rectPoly(x0, z0, x1, z1), 'tile', [0.8, 0.82, 0.88], 0.3);
  B.floor(circlePoly(cx, cz, Math.min(W, D) * 0.28, 20), 'cobble', [0.7, 0.72, 0.78], 0.31);
  B.feature({ type: 'monument', x: cx, z: cz });
  B.obstacle(orect(cx, cz, 2.4, 2.4, 0.4), 'monument');
  const along = W > D;
  const L = along ? W : D;
  const n = Math.max(2, Math.floor(L / 16));
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n, px = along ? x0 + t * W : x0 + 2.6, pz = along ? z0 + 2.6 : z0 + t * D;
    const qx = along ? px : x1 - 2.6, qz = along ? z1 - 2.6 : pz;
    B.tree(px, pz, 0, 1.0 + rng() * 0.2); B.tree(qx, qz, 0, 1.0 + rng() * 0.2);
    if (k % 2 === 0) { const bx = along ? px + 5 : px + 3.6, bz = along ? pz + 3.6 : pz + 5; B.bench(bx, bz, along ? Math.PI : -Math.PI / 2); }
  }
  B.lamp(x0 + 3, z0 + 3, [2.8, 3.0, 3.4]); B.lamp(x1 - 3, z1 - 3, [2.8, 3.0, 3.4]);
}

// ── 海沿いの遊歩道（外周道路と海の間の細長い歩道）：ベンチと街灯 ──
function genPromenade(B, rect, along, seaDir) {
  const [x0, z0, x1, z1] = rect, rng = B.rng;
  const L = along === 'x' ? x1 - x0 : z1 - z0;
  // 帯の中心から海側へ 1.2m（手すりの内側）にベンチ、道路側 0.8m に街灯
  for (let s = 30; s < L - 20; s += 38 + rng() * 8) {
    const x = along === 'x' ? x0 + s : (x0 + x1) / 2 + seaDir * 1.2, z = along === 'x' ? (z0 + z1) / 2 + seaDir * 1.2 : z0 + s;
    const face = along === 'x' ? (seaDir < 0 ? 0 : Math.PI) : (seaDir < 0 ? Math.PI / 2 : -Math.PI / 2);
    B.bench(x, z, face);
    const lx = along === 'x' ? x + 15 : (x0 + x1) / 2 - seaDir * 1.8, lz = along === 'x' ? (z0 + z1) / 2 - seaDir * 1.8 : z + 15;
    B.lamp(lx, lz, [3.0, 2.5, 1.6]);
  }
}

export function makeArea(plan, rect, seed) {
  const rng = mulberry32(seed);
  const B = new Builder(plan.id, plan.kind, rect, plan.name || plan.kind, rng);
  switch (plan.kind) {
    case 'park': genPark(B, rect, plan); break;
    case 'piazza': genPiazza(B, rect); break;
    case 'shrine': genShrine(B, rect); break;
    case 'market': genMarket(B, rect); break;
    case 'vacant': genVacant(B, rect); break;
    case 'carpark': genCarpark(B, rect); break;
    case 'court': genCourt(B, rect); break;
    case 'promenade': genPromenade(B, rect, plan.along, plan.seaDir); break;
  }
  return B.area;
}
