// 町の設計図（1 段階目の作り直し：東京とニューヨークが混ざった、海に囲まれた島の町）
// three.js を使わない「データだけ」のモジュール。当たり判定・警察の経路・一般車の走路・ミニマップ・町の見た目は、すべてここから作る。
//
//  ・土台はニューヨーク風の碁盤の目（南北の大通り＝アベニュー 96m おき、東西の通り＝ストリート 64m おき）
//  ・斜めの大通り 2 本（D1 は中央のロータリーを通る。D2 は東京地区で D1 と交わり、大きなスクランブル交差点になる）
//  ・中央 (0,0) にロータリー（中の島に巨大な塔）。ドリフトで回れるよう、走る輪の中心半径 32m・幅 20m
//  ・東京地区の街区には細い路地（幅 7m）を不規則に入れる
//  ・南は埠頭（コンテナ置き場・岸壁・クレーン・桟橋）。まわりは海
//  ・3 段階目（街の自由さ）：開けた場所（公園・石畳の広場・神社・市場・空き地・駐車場。areas.js）、斜め・行き止まり・曲がりくねり・階段の路地、
//    新しい高層ビル（足元に小さな広場）と古い低層の街並みの混在、地区の境目（西はゆるやかに混ざる・東は急に切り替わる）
//  ・5 段階目（高さのある街）：丘・川と橋・高架・トンネル。高さそのものは terrain.js（this.terrain）。
//    ここでは、それに合わせて道のつながり（点・辺に高さ y と階 lv）と当たり判定（下端 lo・上端 hi の付いた物）を作る
//
// 座標：x = 東、z = 南（three.js のワールド座標そのまま）。単位はメートル。
import { mulberry32, hash2 } from '../util.js';
import { makeArea, AREA_PLANS, NEW_CELLS, OLD_CELLS, LANE_CELLS, circlePoly, orect } from './areas.js';
import { Terrain, FEATURES, ELEV, TUNNEL, RIVER, HILL, PLANTERS, PLANTER_H } from './terrain.js';

export const SIDEWALK = 3;
export const LAND = { x0: -640, x1: 640, z0: -640, z1: 640 };
// 道路の種類ごとの幅と、片側の車線の位置（道路の中心から右へのずれ）
export const ROAD_KIND = {
  avenue: { width: 20 },
  street: { width: 16 },
  perimeter: { width: 18 },
  diagonal: { width: 22 },
  harbor: { width: 20 },
  quay: { width: 24 },
  ring: { width: 20, oneWay: true },
  elevated: { width: 13 }, // 高架（lv 1）
  tunnel: { width: 14.8 }, // トンネル（lv -1）
};
export const ALLEY_WIDTH = 7;
export const RING = { x: 0, z: 0, inner: 22, outer: 42, mid: 32 };
export const AVENUES = []; for (let k = -6; k <= 6; k++) AVENUES.push(k * 96);
export const STREETS = []; for (let k = -9; k <= 7; k++) STREETS.push(k * 64);
const PERIM = 624; // 外周道路の中心（x = ±624、z = -624）
const HARBOR_Z = 528; // 港の道路（東西）
const QUAY_Z = 620; // 岸壁の道路（東西）
// 斜めの大通り：D1 はロータリーの中心を通る（南北から 38° 傾く）。D2 は D1 と z = -320 の通りが交わる点を通る
const D1_ANGLE = (38 * Math.PI) / 180;
const D1 = { px: 0, pz: 0, dx: Math.sin(D1_ANGLE), dz: Math.cos(D1_ANGLE) };
const D2_ANGLE = (-60 * Math.PI) / 180;
const D2 = { px: (D1.dx / D1.dz) * -320, pz: -320, dx: Math.sin(D2_ANGLE), dz: Math.cos(D2_ANGLE) };
export const DIAGONALS = [D1, D2];
export const SCRAMBLE = { x: D2.px, z: D2.pz };
export const PIERS = [{ x0: -430, x1: -370, z0: 640, z1: 740 }, { x0: 350, x1: 410, z0: 640, z1: 740 }];
export const GRID = { x0: -680, z0: -680, w: 1360, h: 1460 }; // 1m 方眼（当たり判定の余白・ミニマップ・配置の確認）

// ── 小さな道具 ──
const polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; } return a / 2; };
const polyPerim = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; s += Math.hypot(r[0] - q[0], r[1] - q[1]); } return s; };
export { polyArea, polyPerim };
const rectPoly = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
export function pointInPoly(p, x, z) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], zi = p[i][1], xj = p[j][0], zj = p[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
// 半平面 n・p >= c だけ残す（Sutherland–Hodgman）
function clipHalf(poly, nx, nz, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = nx * a[0] + nz * a[1] - c, db = nx * b[0] + nz * b[1] - c;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out.length >= 3 ? out : null;
}
// 多角形から円を引く（ロータリーの角の街区を弧で欠く）
function subtractDisk(poly, cx, cz, r) {
  const ins = (p) => (p[0] - cx) ** 2 + (p[1] - cz) ** 2 < r * r;
  // 交点を入れた点列（各点に「円の中か」の印）
  const pts = [];
  let any = false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    pts.push({ p: a, inside: ins(a) });
    const dx = b[0] - a[0], dz = b[1] - a[1], fx = a[0] - cx, fz = a[1] - cz;
    const A = dx * dx + dz * dz, B = 2 * (fx * dx + fz * dz), C = fx * fx + fz * fz - r * r;
    const disc = B * B - 4 * A * C;
    if (disc > 0) {
      const s = Math.sqrt(disc);
      for (const t of [(-B - s) / (2 * A), (-B + s) / (2 * A)]) if (t > 1e-6 && t < 1 - 1e-6) { pts.push({ p: [a[0] + dx * t, a[1] + dz * t], cross: true }); any = true; }
    }
  }
  if (!any) return pts.every((q) => q.inside) ? null : poly;
  const out = [];
  const n = pts.length;
  // 最初の「円の外の点」から回る
  let start = pts.findIndex((q) => !q.inside && !q.cross);
  if (start < 0) start = pts.findIndex((q) => q.cross);
  for (let k = 0; k < n; k++) {
    const q = pts[(start + k) % n];
    if (q.inside) continue;
    out.push(q.p);
    if (q.cross) {
      // 次の点が円の中へ向かうなら、次の交点まで弧をたどる
      const nxt = pts[(start + k + 1) % n];
      const goesIn = nxt.inside || (nxt.cross && ins([(q.p[0] + nxt.p[0]) / 2, (q.p[1] + nxt.p[1]) / 2]));
      if (!goesIn) continue;
      let m = k + 1;
      while (m < k + n && !pts[(start + m) % n].cross) m++;
      const e = pts[(start + m) % n].p;
      const a0 = Math.atan2(q.p[1] - cz, q.p[0] - cx), a1 = Math.atan2(e[1] - cz, e[0] - cx);
      // 2 つの向きのうち、弧の中点が元の多角形の内側にあるほうを選ぶ
      let dA = a1 - a0; while (dA <= 0) dA += Math.PI * 2;
      const midCCW = a0 + dA / 2;
      const useCCW = pointInPoly(poly, cx + Math.cos(midCCW) * r * 1.001, cz + Math.sin(midCCW) * r * 1.001);
      const span = useCCW ? dA : dA - Math.PI * 2;
      const steps = Math.max(2, Math.ceil(Math.abs(span) / 0.12));
      for (let s = 1; s < steps; s++) { const a = a0 + (span * s) / steps; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
      out.push(e);
      k = m; // 交点 e まで進める
    }
  }
  return out.length >= 3 ? out : null;
}
// 斜めの大通り・ロータリーで多角形を切る（inset は道路の縁からさらに離す距離）
function cutPiece(poly, inset, lanes = null) {
  let pieces = [poly];
  for (const D of lanes && lanes.length ? DIAGONALS.concat(lanes) : DIAGONALS) {
    const nx = D.dz, nz = -D.dx; // 道路の向きに直角
    const c0 = nx * D.px + nz * D.pz;
    // 斜めの路地（lane）は、建物の敷地では 0.6m、歩道の板では 0m だけ離す。大通りは今までどおり
    const half = D.width ? D.width / 2 + (inset > 0 ? D.laneInset : 0) : ROAD_KIND.diagonal.width / 2 + inset;
    const next = [];
    for (const p of pieces) {
      let mn = Infinity, mx = -Infinity;
      for (const q of p) { const s = nx * q[0] + nz * q[1] - c0; mn = Math.min(mn, s); mx = Math.max(mx, s); }
      if (mn >= half || mx <= -half) { next.push(p); continue; }
      const a = clipHalf(p, nx, nz, c0 + half); if (a) next.push(a);
      const b = clipHalf(p, -nx, -nz, -c0 + half); if (b) next.push(b);
    }
    pieces = next;
  }
  const out = [];
  for (const p of pieces) { const q = subtractDisk(p, RING.x, RING.z, RING.outer + inset); if (q) out.push(q); }
  return out;
}
// 長方形 r から、長方形 g を抜く（残りは最大 4 つの長方形。g に面した辺は cutInset だけ建物を離す）
function subtractRect(r, g, cutInset) {
  const ox0 = Math.max(r.x0, g.x0), ox1 = Math.min(r.x1, g.x1), oz0 = Math.max(r.z0, g.z0), oz1 = Math.min(r.z1, g.z1);
  if (ox0 >= ox1 - 0.01 || oz0 >= oz1 - 0.01) return [r];
  const out = [], I = r.inset;
  const west = ox0 > r.x0 + 0.01, east = ox1 < r.x1 - 0.01;
  if (west) out.push({ x0: r.x0, z0: r.z0, x1: ox0, z1: r.z1, inset: [I[0], I[1], cutInset, I[3]] });
  if (east) out.push({ x0: ox1, z0: r.z0, x1: r.x1, z1: r.z1, inset: [cutInset, I[1], I[2], I[3]] });
  if (oz0 > r.z0 + 0.01) out.push({ x0: ox0, z0: r.z0, x1: ox1, z1: oz0, inset: [west ? 0.1 : I[0], I[1], east ? 0.1 : I[2], cutInset] });
  if (oz1 < r.z1 - 0.01) out.push({ x0: ox0, z0: oz1, x1: ox1, z1: r.z1, inset: [west ? 0.1 : I[0], cutInset, east ? 0.1 : I[2], I[3]] });
  return out;
}
function polyCentroid(p) {
  let sx = 0, sz = 0;
  for (const q of p) { sx += q[0]; sz += q[1]; }
  return [sx / p.length, sz / p.length];
}
function noise2(x, z, scale, seed) {
  const fx = x / scale, fz = z / scale, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const h = (i, j) => (hash2(i + seed * 101, j - seed * 37) % 10000) / 10000;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  return (h(ix, iz) * (1 - sx) + h(ix + 1, iz) * sx) * (1 - sz) + (h(ix, iz + 1) * (1 - sx) + h(ix + 1, iz + 1) * sx) * sz;
}

// 地区：downtown 繁華街（高層） / tokyo 東京地区（路地・縦長ネオン） / residential 住宅地（レンガ） / warehouse 倉庫街 / harbor 埠頭
export function districtAt(x, z) {
  const n = noise2(x, z, 160, 3) - 0.5;
  if (z > 455) return 'harbor';
  const r = Math.hypot(x - RING.x, z - RING.z);
  if (r < 290 + n * 90) return 'downtown';
  if (x < -150 + n * 60 && z < 130 + n * 70 && z > -600) return 'tokyo';
  if (x > 250 + n * 70 && z > -260 + n * 80) return 'warehouse';
  return 'residential';
}
// 地区の境目：建物の見た目（高さ・外壁・看板）を決める地区。西側（東京地区のまわり）は、境目から 90m ほどの幅で隣の地区が乱数で混ざる＝ゆるやかに変わる。
// 東側（繁華街とレンガの住宅地、住宅地と倉庫街）と、倉庫街・埠頭は混ぜない＝急に切り替わる。間は x = 120 → -60 でなめらかに混ざり方を強める
export function softDistrict(x, z, rng) {
  const base = districtAt(x, z);
  if (base === 'warehouse' || base === 'harbor') return base;
  const t = Math.min(1, Math.max(0, (120 - x) / 180));
  const spread = 90 * t * t * (3 - 2 * t);
  if (spread < 8) return base;
  const d = districtAt(x + (rng() - 0.5) * 2 * spread, z + (rng() - 0.5) * 2 * spread);
  return d === 'warehouse' || d === 'harbor' ? base : d;
}
export const DISTRICT_LABEL = { downtown: '繁華街', tokyo: '東京地区', residential: '住宅地', warehouse: '倉庫街', harbor: '埠頭' };

const _s = {};

export class CityMap {
  constructor(seed = 20261218, { features = FEATURES } = {}) {
    this.seed = seed;
    this.terrain = new Terrain({ features, diagonal: D1 });
    const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
    this.blocks = []; // 歩道の板（多角形）
    this.lots = []; // 建物を建てる敷地（多角形）
    this.obstacles = []; // 当たり判定のある物（多角形）
    this.alleys = []; // 路地（見た目と配置用の長方形）
    this.yards = []; // コンテナ置き場
    this.containers = []; // コンテナの山（敷地・段数・色）
    this.cranes = []; // 岸壁のクレーン
    this.areas = []; // 開けた場所（公園・広場・神社・市場・空き地・駐車場・小さな広場・遊歩道）。areas.js
    this.laneList = []; // 斜め・行き止まり・曲がりくねり・階段の路地の中心線（見た目の飾り用）
    this.buildRoads();
    this.buildBlocks();
    this.buildPromenades();
    this.buildHarbor();
    this.buildWater();
    this.buildHeights();
    this.indexObstacles();
    this.buildGraph();
    this.buildRaster();
    this.genMs = Math.round((typeof performance !== 'undefined' ? performance : Date).now() - t0);
  }

  // ── 道路（中心線の線分）──
  buildRoads() {
    const R = (ax, az, bx, bz, kind) => ({ ax, az, bx, bz, kind, width: ROAD_KIND[kind].width });
    const segs = [];
    const F = this.terrain.f, hillTunnel = F.hill && F.tunnel;
    // 川：橋のない大通りは、両岸の通りで止める
    const bridged = new Set(this.terrain.bridges.filter((b) => !b.diagonal).map((b) => b.x));
    for (const x of AVENUES) {
      if (F.river && !bridged.has(x)) { segs.push(R(x, -PERIM, x, RIVER.bank0 - 8, 'avenue')); segs.push(R(x, RIVER.bank1 + 8, x, QUAY_Z, 'avenue')); } else segs.push(R(x, -PERIM, x, QUAY_Z, 'avenue'));
    }
    // 通り（東西）。広場（areas.js の closeStreet）になる区間は、歩行者天国にして道路から外す
    for (const z of STREETS) {
      const cl = AREA_PLANS.filter((p) => p.closeStreet && p.closeStreet.z === z).map((p) => p.closeStreet);
      // 高架の坂道とトンネルの切り通しになる区間は、地面の通りから外す（重なる道の辺が代わりにつなぐ）
      if (F.elevated && z === ELEV.z) cl.push({ a: -384, b: -288 }, { a: 0, b: 96 });
      if (hillTunnel && z === TUNNEL.z) cl.push({ a: 192, b: 288 }, { a: 480, b: 576 });
      cl.sort((p, q) => p.a - q.a);
      let x = -PERIM;
      for (const c of cl) { segs.push(R(x, z, c.a, z, 'street')); x = c.b; }
      segs.push(R(x, z, PERIM, z, 'street'));
    }
    segs.push(R(-PERIM, -PERIM, PERIM, -PERIM, 'perimeter'));
    segs.push(R(-PERIM, -PERIM, -PERIM, QUAY_Z, 'perimeter'));
    segs.push(R(PERIM, -PERIM, PERIM, QUAY_Z, 'perimeter'));
    segs.push(R(-PERIM, HARBOR_Z, PERIM, HARBOR_Z, 'harbor'));
    segs.push(R(-PERIM, QUAY_Z, PERIM, QUAY_Z, 'quay'));
    // 斜めの大通りは、外周道路（北・西・東）と港の道路で止める
    for (const D of DIAGONALS) {
      const ts = [];
      const add = (t) => { const x = D.px + D.dx * t, z = D.pz + D.dz * t; if (x >= -PERIM - 1e-6 && x <= PERIM + 1e-6 && z >= -PERIM - 1e-6 && z <= HARBOR_Z + 1e-6) ts.push(t); };
      if (Math.abs(D.dx) > 1e-9) { add((-PERIM - D.px) / D.dx); add((PERIM - D.px) / D.dx); }
      if (Math.abs(D.dz) > 1e-9) { add((-PERIM - D.pz) / D.dz); add((HARBOR_Z - D.pz) / D.dz); }
      ts.sort((a, b) => a - b);
      const t0 = ts[0], t1 = ts[ts.length - 1];
      segs.push(R(D.px + D.dx * t0, D.pz + D.dz * t0, D.px + D.dx * t1, D.pz + D.dz * t1, 'diagonal'));
    }
    // 重なる道：両端だけで地面の道とつながる。mid = 途中に置く点（同じ階の中だけのつなぎ目）
    if (F.elevated) segs.push({ ...R(-384, ELEV.z, 96, ELEV.z, 'elevated'), lv: 1, mid: [-288, -192, -96, 0] });
    if (hillTunnel) segs.push({ ...R(192, TUNNEL.z, 576, TUNNEL.z, 'tunnel'), lv: -1, mid: [288, 384, 480] });
    this.segs = segs;
  }

  // ── 街区：碁盤の目のマス → 開けた場所を抜く → 路地で分ける → 斜めの道・ロータリーで切る ──
  buildBlocks() {
    const xs = [{ c: -PERIM, w: ROAD_KIND.perimeter.width }, ...AVENUES.map((c) => ({ c, w: ROAD_KIND.avenue.width })), { c: PERIM, w: ROAD_KIND.perimeter.width }];
    const zs = [{ c: -PERIM, w: ROAD_KIND.perimeter.width }, ...STREETS.map((c) => ({ c, w: ROAD_KIND.street.width })), { c: HARBOR_Z, w: ROAD_KIND.harbor.width }];
    const planByCell = new Map();
    for (const pl of AREA_PLANS) for (const [i, j] of pl.cells) planByCell.set(i + ',' + j, pl);
    const madeAreas = new Set();
    let lotId = 0;
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
      const x0 = xs[i].c + xs[i].w / 2, x1 = xs[i + 1].c - xs[i + 1].w / 2;
      const z0 = zs[j].c + zs[j].w / 2, z1 = zs[j + 1].c - zs[j + 1].w / 2;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const district = districtAt(cx, cz);
      const river = this.terrain.f.river && j === RIVER.row; // 川になる列。敷地の番号（見た目の乱数の種）がずれないよう、計算だけして登録しない
      const key = i + ',' + j;
      const rng = mulberry32(hash2(i * 7 + 3, j * 13 + 5) ^ this.seed);
      // 敷地の長方形と、4 辺それぞれの「建物を下げる距離」（通り側は歩道 3m、路地側は 0.6m）
      let rects = [{ x0, z0, x1, z1, inset: [SIDEWALK, SIDEWALK, SIDEWALK, SIDEWALK] }]; // [西, 北, 東, 南]
      let era = null, lanes = null, recipe = null;
      const plan = planByCell.get(key);
      if (plan) {
        // 開けた場所：マス（または広場の長方形）を抜く。残りの帯には古い建物が広場に向かって建つ
        const ar = plan.rect || [x0, z0, x1, z1];
        if (!madeAreas.has(plan.id)) { madeAreas.add(plan.id); this.addArea(makeArea(plan, ar, hash2(plan.id.length * 131, ar[0] | 0) ^ this.seed), district); }
        rects = subtractRect(rects[0], { x0: ar[0], z0: ar[1], x1: ar[2], z1: ar[3] }, 1.0);
        era = 'old';
      } else if (district !== 'harbor' && district !== 'warehouse') {
        // 新旧の混在：高層ビルのマス（足元に小さな広場）／古い低層の街並みのマス
        const h = ((hash2(i * 53 + 7, j * 97 + 11) ^ this.seed) >>> 0) % 1000;
        if (NEW_CELLS[key]) era = 'new';
        else if (OLD_CELLS.has(key)) era = 'old';
        else if (district === 'downtown' && h < 160) era = 'old';
        else if (district !== 'downtown' && h < 55) era = 'new';
        if (era === 'new') {
          // 斜めの大通り・ロータリーで切られるマスには広場を作らない
          const whole = cutPiece(rectPoly(x0, z0, x1, z1), 0);
          if (whole.length !== 1 || polyArea(whole[0]) < 0.995 * (x1 - x0) * (z1 - z0)) era = 'old';
        }
        if (era === 'new') {
          const side = NEW_CELLS[key] || 'SENW'[h % 4];
          const depth = side === 'N' || side === 'S' ? 17 : 24;
          const cr = side === 'N' ? [x0, z0, x1, z0 + depth] : side === 'S' ? [x0, z1 - depth, x1, z1] : side === 'W' ? [x0, z0, x0 + depth, z1] : [x1 - depth, z0, x1, z1];
          if (!river) this.addArea(makeArea({ id: 'court-' + key, kind: 'court', name: '高層ビルの足元の広場' }, cr, hash2(i * 17, j * 31) ^ this.seed), district);
          rects = subtractRect(rects[0], { x0: cr[0], z0: cr[1], x1: cr[2], z1: cr[3] }, 1.2);
        }
        // 路地の型（東京地区は乱数で決める。指定したマスは型を決めてある）
        recipe = LANE_CELLS[key] || (district === 'tokyo' && x1 - x0 > 50 && era !== 'new' ? 'cross' : null);
        if (era === 'new') recipe = null;
        if (recipe === 'cross') rects = this.alleySplit(rects[0], rng);
        else if (recipe) { const r = this.laneRecipe(recipe, rects, rng, x0, z0, x1, z1); rects = r.rects; lanes = r.lanes; }
      }
      for (const r of rects) {
        // 歩道の板
        if (!river) for (const p of cutPiece(rectPoly(r.x0, r.z0, r.x1, r.z1), 0, lanes)) this.blocks.push({ poly: p, district });
        // 建物の敷地：内側へ下げた長方形を区画に分け、斜めの道・ロータリーで切る
        const bx0 = r.x0 + r.inset[0], bz0 = r.z0 + r.inset[1], bx1 = r.x1 - r.inset[2], bz1 = r.z1 - r.inset[3];
        if (bx1 - bx0 < 4 || bz1 - bz0 < 4) continue;
        const cells = [];
        let minSize = { tokyo: 9, residential: 8, downtown: 20, warehouse: 26, harbor: 30 }[district];
        if (era === 'old') minSize = Math.min(minSize, 10);
        if (era === 'new') cells.push([bx0, bz0, bx1, bz1]);
        else splitLots(rng, bx0, bz0, bx1, bz1, 0, cells, minSize, era === 'old' && district === 'downtown' ? 'tokyo' : district);
        const gap = district === 'tokyo' || era === 'old' ? 0.3 : district === 'residential' ? 0.15 : 0.6;
        for (const [lx0, lz0, lx1, lz1] of cells) {
          for (const p of cutPiece(rectPoly(lx0 + gap / 2, lz0 + gap / 2, lx1 - gap / 2, lz1 - gap / 2), SIDEWALK, lanes)) {
            const a = polyArea(p);
            if (a < 30 || a / polyPerim(p) < 1.7) continue; // 小さすぎる・細すぎる敷地は広場（歩道のまま）にする
            const [pcx, pcz] = polyCentroid(p);
            const lr = mulberry32(hash2(lotId * 31 + 5, i * 977 + j));
            const lot = { id: lotId++, poly: p, district: era ? district : softDistrict(pcx, pcz, lr), area: a, seed: hash2(lotId * 31, i * 977 + j), era, cell: key };
            // 一部は駐車場・小さな公園にする（ビルの代わり）。新しい高層ビルのマスと広場の帯は建物だけ
            const rr = rng();
            if (era) lot.kind = 'building';
            else if (district !== 'downtown' && district !== 'tokyo' && a > 200 && a < 900 && rr < 0.07) lot.kind = 'parking';
            else if (district !== 'warehouse' && district !== 'harbor' && a > 150 && a < 1200 && rr > 0.965) lot.kind = 'park';
            else lot.kind = 'building';
            if (river) continue;
            // 急な坂の途中には、平らな場所のいる駐車場・公園を作らない
            if (lot.kind !== 'building' && this.terrain.f.hill && this.heightSpread(p) > 1.2) lot.kind = 'building';
            this.lots.push(lot);
            this.obstacles.push({ poly: p, kind: lot.kind, lot });
          }
        }
      }
    }
    // 海沿いの遊歩道（外周道路と岸の間）
    const e = PERIM + ROAD_KIND.perimeter.width / 2;
    this.blocks.push({ poly: rectPoly(LAND.x0, LAND.z0, LAND.x1, -e), district: 'residential', promenade: true });
    // 川の出口で切る（川が無ければ 1 本のまま）
    const runs = this.terrain.f.river ? [[-e, RIVER.z0], [RIVER.z1, QUAY_Z - 12]] : [[-e, QUAY_Z - 12]];
    for (const [a, b] of runs) {
      this.blocks.push({ poly: rectPoly(LAND.x0, a, -e, b), district: 'residential', promenade: true });
      this.blocks.push({ poly: rectPoly(e, a, LAND.x1, b), district: 'warehouse', promenade: true });
    }
  }

  // 多角形の角と中心の、地面の高さの差（m）
  heightSpread(poly) {
    let lo = Infinity, hi = -Infinity;
    for (const [x, z] of [...poly, polyCentroid(poly)]) { const y = this.terrain.hillY(x, z); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    return hi - lo;
  }

  // 開けた場所を登録する（歩道の板の代わりに地面を張る。当たり判定の多角形を足す）
  addArea(a, district) {
    a.index = this.areas.length;
    a.district = district;
    this.areas.push(a);
    if (a.kind !== 'promenade') this.blocks.push({ poly: rectPoly(...a.rect), district, open: true, area: a.id });
    for (const o of a.obstacles) this.obstacles.push({ poly: o.poly, kind: o.kind, area: a.id });
  }

  // 海沿いの遊歩道：ベンチと街灯（北・西・東の帯）
  buildPromenades() {
    const e = PERIM + ROAD_KIND.perimeter.width / 2, L = LAND;
    const list = [
      { id: 'prom-n', rect: [L.x0 + 20, L.z0, L.x1 - 20, -e], along: 'x', seaDir: -1 },
      { id: 'prom-w', rect: [L.x0, -e + 20, -e, QUAY_Z - 40], along: 'z', seaDir: -1 },
      { id: 'prom-e', rect: [e, -e + 20, L.x1, QUAY_Z - 40], along: 'z', seaDir: 1 },
    ];
    for (const p of list) {
      const a = makeArea({ id: p.id, kind: 'promenade', name: '海沿いの遊歩道', along: p.along, seaDir: p.seaDir }, p.rect, hash2(p.id.length, 77) ^ this.seed);
      if (this.terrain.f.river) {
        const dry = (z) => z < RIVER.bank0 - 2 || z > RIVER.bank1 + 2; // 川の出口には物を置かない
        a.items = a.items.filter((q) => dry(q.z)); a.lamps = a.lamps.filter((q) => dry(q.z));
        a.obstacles = a.obstacles.filter((o) => o.poly.every((q) => dry(q[1])));
      }
      this.addArea(a, 'residential');
    }
  }

  // ── 高さのある場所の当たり判定：川の岸と橋の手すり・高架の坂道の壁と柱・切り通しの壁・トンネルの入口の上 ──
  // lo・hi：この高さの間だけ当たる（数か、(x, z) の関数）。low：低い物（見通しをさえぎらない）。noRaster：1m 方眼には描かない
  buildHeights() {
    const T = this.terrain, F = T.f;
    const add = (poly, kind, o) => this.obstacles.push({ poly, kind, ...o });
    if (F.river) {
      const R = RIVER, zA = R.z0 - 0.4, zB = R.z1 + 0.4, zm = (zA + zB) / 2;
      const bs = T.bridges.slice().sort((a, b) => T.bridgeX(a, zm) - T.bridgeX(b, zm));
      this.riverGaps = [];
      for (let i = 0; i <= bs.length; i++) {
        const L = bs[i - 1], Rr = bs[i];
        const xl = (z, o) => (L ? T.bridgeX(L, z) + (o ? L.halfO : L.half) : LAND.x0), xr = (z, o) => (Rr ? T.bridgeX(Rr, z) - (o ? Rr.halfO : Rr.half) : LAND.x1);
        const hi = (x, z) => R.rail + (L && x - xl(z) < 2.5 ? T.bridgeY(L, z) : Rr && xr(z) - x < 2.5 ? T.bridgeY(Rr, z) : 0);
        add([[xl(zA), zA], [xr(zA), zA], [xr(zB), zB], [xl(zB), zB]], 'river', { hi, low: true });
        // 岸の歩道（川の両側 3m）
        for (const [a, b] of [[R.bank0, R.z0], [R.z1, R.bank1]]) {
          if (!L || !Rr) continue; // 海ぎわは遊歩道の板がある
          this.blocks.push({ poly: [[xl(a, 1), a], [xr(a, 1), a], [xr(b, 1), b], [xl(b, 1), b]], district: districtAt((xl(a) + xr(a)) / 2, a), bank: true });
        }
        this.riverGaps.push({ left: L || null, right: Rr || null, xl, xr });
      }
    }
    this.pillars = [];
    if (F.elevated) {
      const E = ELEV, y = (x) => T.elevY(x);
      for (const [a, b, fa, fb] of [[E.x0, E.deck0, E.x0 + 22, E.deck0], [E.deck1, E.x1, E.deck1, E.x1 - 22]]) {
        for (const s of [-1, 1]) add(rectPoly(a, Math.min(E.z + s * E.half, E.z + s * E.outer), b, Math.max(E.z + s * E.half, E.z + s * E.outer)), 'parapet', { hi: (x) => y(x) + E.rail, low: true });
        add(rectPoly(fa, E.z - E.half, fb, E.z + E.half), 'rampfill', { hi: (x) => y(x) - 1, low: true, noRaster: true }); // 坂道の下（中身の詰まった壁）
      }
      for (const [a, b, c, d] of PLANTERS) add(rectPoly(a, c, b, d), 'planter', { hi: PLANTER_H, low: true });
      for (const x of [-272, -240, -208, -176, -144, -112, -80, -48, -16]) for (const s of [-1, 1]) {
        const z = E.z + s * 9.7;
        this.pillars.push({ x, z });
        add(rectPoly(x - 0.65, z - 0.65, x + 0.65, z + 0.65), 'pillar', { hi: 5.8, low: true });
      }
    }
    if (F.hill && F.tunnel) {
      const U = TUNNEL, top = (x, z) => T.hillY(x, z) + U.rail;
      for (const [a, b] of [[U.x0, U.in0 + 1.4], [U.in1 - 1.4, U.x1]]) for (const s of [-1, 1]) {
        const p = U.z + s * U.half, q = U.z + s * (U.half + U.plant);
        add(rectPoly(a, Math.min(p, q), b, Math.max(p, q)), 'cutwall', { hi: top, low: true });
      }
      for (const [a, b] of [[U.in0 - 0.8, U.in0 + 1.4], [U.in1 - 1.4, U.in1 + 0.8]]) add(rectPoly(a, U.z - U.half, b, U.z + U.half), 'portal', { lo: U.ceil, hi: (x, z) => T.hillY(Math.min(U.in1 - 0.1, Math.max(U.in0 + 0.1, x)), z) + U.rail, low: true, noRaster: true });
    }
  }

  // 東京地区の街区を、幅 7m の路地で 2〜4 つに分ける（隣の街区とそろえないので、不規則な路地になる）
  alleySplit(r, rng) {
    const W = ALLEY_WIDTH, A = 0.6, S = SIDEWALK;
    const out = [];
    const ax = r.x0 + 22 + rng() * (r.x1 - r.x0 - 44);
    this.alleys.push({ x0: ax - W / 2, z0: r.z0, x1: ax + W / 2, z1: r.z1, axis: 'z' });
    this.laneList.push({ pts: [[ax, r.z0], [ax, r.z1]], width: W, kind: 'cross' });
    const halves = [
      { x0: r.x0, z0: r.z0, x1: ax - W / 2, z1: r.z1, inset: [S, S, A, S] },
      { x0: ax + W / 2, z0: r.z0, x1: r.x1, z1: r.z1, inset: [A, S, S, S] },
    ];
    for (const h of halves) {
      if (h.x1 - h.x0 > 18 && h.z1 - h.z0 > 40 && rng() < 0.65) {
        const az = h.z0 + 16 + rng() * (h.z1 - h.z0 - 32);
        this.alleys.push({ x0: h.x0, z0: az - W / 2 + 0.5, x1: h.x1, z1: az + W / 2 - 0.5, axis: 'x' });
        this.laneList.push({ pts: [[h.x0, az], [h.x1, az]], width: W - 1, kind: 'cross' });
        out.push({ x0: h.x0, z0: h.z0, x1: h.x1, z1: az - W / 2 + 0.5, inset: [h.inset[0], S, h.inset[2], A] });
        out.push({ x0: h.x0, z0: az + W / 2 - 0.5, x1: h.x1, z1: h.z1, inset: [h.inset[0], A, h.inset[2], S] });
      } else out.push(h);
    }
    return out;
  }

  // 不規則な路地：deadend 行き止まり／zigzag 曲がりくねり／stairs 階段の路地（奥が階段で車は入れない）／slant 斜め
  // rects：今の建物の長方形の一覧。返す：{ rects, lanes（斜めの路地は敷地を切る半平面） }
  laneRecipe(kind, rects, rng, x0, z0, x1, z1) {
    const W = kind === 'zigzag' ? 6.4 : 6, S = SIDEWALK, A = 0.6;
    const wd = x1 - x0, dp = z1 - z0;
    const base = rects;
    const sub = (list, g) => list.flatMap((r) => subtractRect(r, g, A));
    if (kind === 'slant') {
      const a = ((rng() < 0.5 ? -1 : 1) * (22 + rng() * 14) * Math.PI) / 180;
      const lane = { px: (x0 + x1) / 2 + (rng() - 0.5) * 16, pz: (z0 + z1) / 2, dx: Math.sin(a), dz: Math.cos(a), width: 7, laneInset: A };
      // 中心線を長方形の中に収める（見た目の飾り用）
      const t = Math.min(dp / 2 / Math.abs(lane.dz), (wd / 2 - 1) / Math.max(1e-6, Math.abs(lane.dx)));
      this.laneList.push({ pts: [[lane.px - lane.dx * t, lane.pz - lane.dz * t], [lane.px + lane.dx * t, lane.pz + lane.dz * t]], width: 7, kind: 'slant' });
      return { rects: base, lanes: [lane] };
    }
    let list = base;
    if (kind === 'zigzag') {
      const ax1 = x0 + 18 + rng() * (wd - 36), J = (rng() < 0.5 ? -1 : 1) * (15 + rng() * 10);
      const ax2 = Math.min(x1 - 14, Math.max(x0 + 14, ax1 + J)), zm = z0 + dp * (0.38 + rng() * 0.24);
      const h = W / 2;
      for (const g of [{ x0: ax1 - h, z0: z0 - 1, x1: ax1 + h, z1: zm + h }, { x0: Math.min(ax1, ax2) - h, z0: zm - h, x1: Math.max(ax1, ax2) + h, z1: zm + h }, { x0: ax2 - h, z0: zm - h, x1: ax2 + h, z1: z1 + 1 }]) list = sub(list, g);
      this.laneList.push({ pts: [[ax1, z0], [ax1, zm], [ax2, zm], [ax2, z1]], width: W, kind: 'zigzag' });
    } else {
      // deadend / stairs：北か南の通りから入って、奥は行き止まり（建物でふさがれる）
      const fromN = rng() < 0.5, ax = x0 + 20 + rng() * (wd - 40), depth = dp * (0.6 + rng() * 0.12);
      const g = fromN ? { x0: ax - W / 2, z0: z0 - 1, x1: ax + W / 2, z1: z0 + depth } : { x0: ax - W / 2, z0: z1 - depth, x1: ax + W / 2, z1: z1 + 1 };
      list = sub(list, g);
      const zEnd = fromN ? z0 + depth : z1 - depth, zStart = fromN ? z0 : z1;
      const lane = { pts: [[ax, zStart], [ax, zEnd]], width: W, kind, dead: true };
      if (kind === 'stairs') {
        // 奥の 9m が階段（上りの道。車は入れない）
        const sdir = fromN ? 1 : -1, zs0 = zEnd - sdir * 9;
        lane.stairs = { x: ax, z0: zs0, z1: zEnd, w: W - 0.6 };
        this.obstacles.push({ poly: rectPoly(ax - W / 2, Math.min(zs0, zEnd), ax + W / 2, Math.max(zs0, zEnd)), kind: 'stairs' });
      }
      this.laneList.push(lane);
    }
    return { rects: list, lanes: null };
  }

  // ── 埠頭：コンテナ置き場（アベニューの間）・岸壁のクレーン ──
  buildHarbor() {
    const xs = [-PERIM, ...AVENUES, PERIM];
    const z0 = HARBOR_Z + ROAD_KIND.harbor.width / 2 + 4, z1 = QUAY_Z - ROAD_KIND.quay.width / 2 - 2;
    for (let i = 0; i < xs.length - 1; i++) {
      const wA = i === 0 ? ROAD_KIND.perimeter.width : ROAD_KIND.avenue.width;
      const wB = i === xs.length - 2 ? ROAD_KIND.perimeter.width : ROAD_KIND.avenue.width;
      const x0 = xs[i] + wA / 2 + 3, x1 = xs[i + 1] - wB / 2 - 3;
      const yard = { x0, z0, x1, z1 };
      this.yards.push(yard);
      const rng = mulberry32(hash2(i, 991) ^ this.seed);
      // コンテナの山：長さ 12.2m（東西）× 幅 2.44m を 3 列（南北 7.3m）。山の間は車が通れる 7m
      const CL = 12.2, CW = 2.44;
      for (let z = z0 + 2; z + 3 * CW <= z1 - 1; z += 3 * CW + 7) {
        for (let x = x0 + 3 + rng() * 4; x + 2 * CL <= x1 - 2; x += 2 * CL + 6 + rng() * 6) {
          if (rng() < 0.18) continue; // 空き地（抜け道）
          const stacks = [];
          for (let a = 0; a < 2; a++) for (let b = 0; b < 3; b++) stacks.push({ x: x + CL / 2 + a * CL, z: z + CW / 2 + b * CW, tiers: 1 + Math.floor(rng() * (rng() < 0.3 ? 2 : 4)), color: Math.floor(rng() * 8) });
          const poly = rectPoly(x, z, x + 2 * CL, z + 3 * CW);
          this.containers.push({ poly, stacks });
          this.obstacles.push({ poly, kind: 'container' });
        }
      }
    }
    // クレーン：岸壁の道路をまたぐ。脚（1.6m 角）だけが当たり判定
    for (const cx of [-528, -300, -150, 150, 300, 528]) {
      const legs = [];
      for (const sx of [-8, 8]) for (const lz of [QUAY_Z - 10.5, QUAY_Z + 17]) legs.push([cx + sx, lz]);
      this.cranes.push({ x: cx, z: QUAY_Z, legs });
      for (const [lx, lz] of legs) this.obstacles.push({ poly: rectPoly(lx - 0.8, lz - 0.8, lx + 0.8, lz + 0.8), kind: 'crane' });
    }
    // ロータリーの中の島（塔が立つ）も当たり判定のある円（24 角形）
    const isl = [];
    for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2; isl.push([RING.x + Math.cos(a) * RING.inner, RING.z + Math.sin(a) * RING.inner]); }
    this.obstacles.push({ poly: isl, kind: 'island' });
  }

  // ── 海（陸と桟橋の外は通れない）──
  buildWater() {
    const B = 820, L = LAND;
    const W = [
      rectPoly(-B, -B, L.x0, B), rectPoly(L.x1, -B, B, B), rectPoly(L.x0, -B, L.x1, L.z0),
    ];
    // 南の海は桟橋をよけて分ける
    let x = L.x0;
    for (const p of PIERS) { W.push(rectPoly(x, L.z1, p.x0, B)); W.push(rectPoly(p.x0, p.z1, p.x1, B)); x = p.x1; }
    W.push(rectPoly(x, L.z1, L.x1, B));
    for (const poly of W) this.obstacles.push({ poly, kind: 'water' });
  }

  indexObstacles() {
    const C = 16;
    this.cell = C;
    // 高さのある場所の印（16m のマス。まわり 1 マスも含める）
    this.zone = new Uint8Array(128 * 128);
    for (const [x0, z0, x1, z1] of this.terrain.rects()) {
      for (let i = Math.floor(x0 / C) - 1; i <= Math.floor(x1 / C) + 1; i++) for (let j = Math.floor(z0 / C) - 1; j <= Math.floor(z1 / C) + 1; j++) if (i > -64 && i < 64 && j > -64 && j < 64) this.zone[(i + 64) * 128 + j + 64] = 1;
    }
    this.oIndex = new Map();
    for (const o of this.obstacles) {
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (const [x, z] of o.poly) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, z); d = Math.max(d, z); }
      o.minx = a; o.maxx = b; o.minz = c; o.maxz = d;
      // 海の大きな四角は、陸の近くのマスだけに登録する（遠くの海は方眼の外＝通れない扱い）
      const i0 = Math.floor(Math.max(a, GRID.x0 - 32) / C), i1 = Math.floor(Math.min(b, GRID.x0 + GRID.w + 32) / C);
      const j0 = Math.floor(Math.max(c, GRID.z0 - 32) / C), j1 = Math.floor(Math.min(d, GRID.z0 + GRID.h + 32) / C);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = i * 4096 + j;
        let l = this.oIndex.get(k); if (!l) this.oIndex.set(k, (l = [])); l.push(o);
      }
    }
  }
  obstaclesNear(x, z) { return this.oIndex.get(Math.floor(x / this.cell) * 4096 + Math.floor(z / this.cell)); }

  // 高さのある場所の近くか（0 なら、まわりもふくめて高さ 0 の平地）
  zoneAt(x, z) { const i = Math.floor(x / 16) + 64, j = Math.floor(z / 16) + 64; return i < 0 || j < 0 || i > 127 || j > 127 ? 0 : this.zone[i * 128 + j]; }
  groundY(x, z) { return this.zoneAt(x, z) ? this.terrain.groundY(x, z) : 0; }

  // 点が物の中にあるか（正確）。y：車の路面の高さ（無ければ、その場所の地面に置いた物として調べる）
  insideObstacle(x, z, y) {
    const l = this.obstaclesNear(x, z);
    if (!l) return !this.inGrid(x, z);
    for (const o of l) {
      if (!(x >= o.minx && x <= o.maxx && z >= o.minz && z <= o.maxz && pointInPoly(o.poly, x, z))) continue;
      if (o.hi !== undefined || o.lo !== undefined) {
        if (y === undefined) y = this.groundY(x, z);
        // 車の体は、路面から 0.3m（またげる高さ）〜 1.2m
        if (o.hi !== undefined && y + 0.3 >= (typeof o.hi === 'function' ? o.hi(x, z) : o.hi)) continue;
        if (o.lo !== undefined && y + 1.2 <= o.lo) continue;
      }
      return o;
    }
    return null;
  }
  inGrid(x, z) { return x >= GRID.x0 && z >= GRID.z0 && x < GRID.x0 + GRID.w && z < GRID.z0 + GRID.h; }

  // 物の中にある点を、いちばん近い縁へ押し出す向きと深さ
  // path：車が重なる道（高架の上・トンネルの中）にいるなら、その道。壁は道の中心からのずれで決まり、必ず内側へ押し戻す
  // overWater：川の上を飛んでいる（もう手すりを越えた）ので、岸へ押し戻さない
  penetration(x, z, out, y, path = null, overWater = false) {
    if (path && x >= path.x0 && x <= path.x1) {
      const off = z - path.z, d = Math.abs(off) - path.half;
      if (d <= 0 || (path.rail !== null && y > path.y(x) + path.rail)) return null;
      out.nx = 0; out.nz = -Math.sign(off); out.depth = d + 0.001;
      return out;
    }
    const o = this.insideObstacle(x, z, y);
    if (!o || (overWater && o.kind === 'river')) return null;
    if (o === true) { out.nx = -Math.sign(x) || 1; out.nz = 0; out.depth = 0.5; return out; }
    const p = o.poly;
    let best = Infinity, bx = 0, bz = 0, enx = 0, enz = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = a[0] + dx * t, cz = a[1] + dz * t, d = Math.hypot(cx - x, cz - z);
      if (d < best) { best = d; bx = cx; bz = cz; const L = Math.sqrt(L2); enx = dz / L; enz = -dx / L; }
    }
    if (best > 1e-4) { out.nx = (bx - x) / best; out.nz = (bz - z) / best; }
    else { const s = polyArea(p) > 0 ? 1 : -1; out.nx = enx * s; out.nz = enz * s; }
    out.depth = best + 0.001;
    return out;
  }

  // ── 道路のつながり（交差点＝点、道路＝辺）。警察の経路と一般車の走路 ──
  buildGraph() {
    const segs = this.segs;
    const pts = segs.map((s) => [{ t: 0 }, { t: 1 }]);
    const segLen = (s) => Math.hypot(s.bx - s.ax, s.bz - s.az);
    // 線分どうしの交点
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i], b = segs[j];
      if (a.lv || b.lv) continue; // 重なる道（高架・トンネル）は、途中の道とはつながらない
      const rx = a.bx - a.ax, rz = a.bz - a.az, sx = b.bx - b.ax, sz = b.bz - b.az;
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) continue;
      const qx = b.ax - a.ax, qz = b.az - a.az;
      const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
      const eA = 1e-6, eB = 1e-6;
      if (t < -eA || t > 1 + eA || u < -eB || u > 1 + eB) continue;
      pts[i].push({ t: Math.min(1, Math.max(0, t)) }); pts[j].push({ t: Math.min(1, Math.max(0, u)) });
    }
    segs.forEach((s, i) => { if (s.lv) for (const x of s.mid) pts[i].push({ t: (x - s.ax) / (s.bx - s.ax), lv: s.lv }); });
    // ロータリー：中心を通る道路は、走る輪（半径 mid）で止める
    const ringEntries = [];
    segs.forEach((s, i) => {
      const L = segLen(s), dx = (s.bx - s.ax) / L, dz = (s.bz - s.az) / L;
      const tc = ((RING.x - s.ax) * dx + (RING.z - s.az) * dz) / L;
      const px = s.ax + dx * tc * L, pz = s.az + dz * tc * L;
      if (Math.hypot(px - RING.x, pz - RING.z) > 1) return;
      s.ring = true;
      pts[i] = pts[i].filter((p) => Math.abs(p.t - tc) * L > RING.outer + 4);
      for (const sg of [-1, 1]) { const t = tc + (sg * RING.mid) / L; pts[i].push({ t, ringEntry: true }); ringEntries.push({ seg: i, t }); }
      s.ringT = [tc - RING.mid / L, tc + RING.mid / L];
    });
    // 点を作る（近い点はまとめる＝スクランブル交差点）
    const nodes = [];
    const nodeAt = (x, z, merge = 1.5, lv = 0) => {
      for (const n of nodes) if (n.lv === lv && Math.hypot(n.x - x, n.z - z) < merge) return n.id;
      nodes.push({ id: nodes.length, x, z, lv, edges: [] });
      return nodes.length - 1;
    };
    const edges = [];
    const addEdge = (a, b, kind, width, extra = {}) => {
      if (a === b) return;
      const A = nodes[a], B = nodes[b];
      const len = Math.hypot(B.x - A.x, B.z - A.z);
      if (len < 0.5) return;
      const e = { id: edges.length, a, b, kind, width, len, dx: (B.x - A.x) / len, dz: (B.z - A.z) / len, lv: 0, ...extra };
      edges.push(e); A.edges.push(e.id); B.edges.push(e.id);
    };
    segs.forEach((s, i) => {
      const list = pts[i].sort((p, q) => p.t - q.t);
      const ids = list.map((p) => nodeAt(s.ax + (s.bx - s.ax) * p.t, s.az + (s.bz - s.az) * p.t, p.ringEntry ? 0.5 : 1.5, p.lv || 0));
      for (let k = 0; k < list.length - 1; k++) {
        const tm = (list[k].t + list[k + 1].t) / 2;
        if (s.ring && tm > s.ringT[0] && tm < s.ringT[1]) continue; // ロータリーの中は通らない
        addEdge(ids[k], ids[k + 1], s.kind, s.width, s.lv ? { lv: s.lv } : {});
      }
    });
    // ロータリーの輪：入口の点と、間を埋める点を角度順に並べて一方通行でつなぐ（島が左手＝右側通行の反時計回り）
    const ringNodes = [];
    for (const n of nodes) { const d = Math.hypot(n.x - RING.x, n.z - RING.z); if (Math.abs(d - RING.mid) < 0.6) ringNodes.push({ id: n.id, a: Math.atan2(n.z - RING.z, n.x - RING.x) }); }
    ringNodes.sort((p, q) => p.a - q.a);
    const filled = [];
    for (let k = 0; k < ringNodes.length; k++) {
      const p = ringNodes[k], q = ringNodes[(k + 1) % ringNodes.length];
      filled.push(p.id);
      let span = q.a - p.a; if (span <= 0) span += Math.PI * 2;
      const steps = Math.ceil(span / 0.42);
      for (let s = 1; s < steps; s++) { const a = p.a + (span * s) / steps; filled.push(nodeAt(RING.x + Math.cos(a) * RING.mid, RING.z + Math.sin(a) * RING.mid, 0.5)); }
    }
    for (let k = 0; k < filled.length; k++) {
      const a = filled[k], b = filled[(k + 1) % filled.length];
      // 向き：a→b の左手に島の中心が来るように
      const A = nodes[a], B = nodes[b];
      const dx = B.x - A.x, dz = B.z - A.z, mx = (A.x + B.x) / 2 - RING.x, mz = (A.z + B.z) / 2 - RING.z;
      const leftIsCenter = (-mx) * dz + (-mz) * -dx > 0; // left = (dz, -dx)
      if (leftIsCenter) addEdge(a, b, 'ring', ROAD_KIND.ring.width, { oneWay: true });
      else addEdge(b, a, 'ring', ROAD_KIND.ring.width, { oneWay: true });
    }
    this.nodes = nodes; this.edges = edges;
    // 交差点の広さ（路面の線を止める距離）
    for (const n of nodes) {
      let w = 0; for (const id of n.edges) w = Math.max(w, edges[id].width);
      n.radius = w / 2 + 1.5;
      n.degree = n.edges.length;
      n.ring = Math.abs(Math.hypot(n.x - RING.x, n.z - RING.z) - RING.mid) < 0.6;
      n.y = n.lv > 0 ? this.terrain.elevY(n.x) : n.lv < 0 ? 0 : this.groundY(n.x, n.z);
    }
    // 高さのある辺の印：flat = 端から端まで高さ 0。grade = いちばん急な傾き
    for (const e of edges) {
      e.flat = true; e.grade = 0;
      let py = this.edgeY(e, 0, true);
      for (let s = 2; s <= e.len; s += 2) { const y = this.edgeY(e, s, true); if (y !== 0 || py !== 0) e.flat = false; e.grade = Math.max(e.grade, Math.abs(y - py) / 2); py = y; }
      // 高架の下になる辺（街灯・信号などを置かない）
      const A = nodes[e.a], B = nodes[e.b];
      e.under = !e.lv && this.terrain.f.elevated && A.z === ELEV.z && B.z === ELEV.z && A.x >= ELEV.deck0 && B.x <= ELEV.deck1;
    }
    // 辺を方眼に登録（近い道路を探す用）
    const C = 32;
    this.eCell = C;
    this.eIndex = new Map();
    for (const e of edges) {
      const A = nodes[e.a], B = nodes[e.b];
      const pad = e.width / 2 + 6;
      const i0 = Math.floor((Math.min(A.x, B.x) - pad) / C), i1 = Math.floor((Math.max(A.x, B.x) + pad) / C);
      const j0 = Math.floor((Math.min(A.z, B.z) - pad) / C), j1 = Math.floor((Math.max(A.z, B.z) + pad) / C);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        // 線分とマスの距離がおおよそ近いものだけ
        const cx = (i + 0.5) * C, cz = (j + 0.5) * C;
        if (this.distToEdge(e, cx, cz).d > C * 0.75 + pad) continue;
        const k = i * 4096 + j;
        let l = this.eIndex.get(k); if (!l) this.eIndex.set(k, (l = [])); l.push(e);
      }
    }
    this.nIndex = new Map();
    for (const n of nodes) { const k = Math.floor(n.x / 64) * 4096 + Math.floor(n.z / 64); let l = this.nIndex.get(k); if (!l) this.nIndex.set(k, (l = [])); l.push(n); }
  }

  // 辺の途中（a から t m）の路面の高さ
  edgeY(e, t, force = false) {
    if (e.flat && !force) return 0;
    const A = this.nodes[e.a], x = A.x + e.dx * t, z = A.z + e.dz * t;
    return e.lv > 0 ? this.terrain.elevY(x) : e.lv < 0 ? 0 : this.groundY(x, z);
  }

  distToEdge(e, x, z) {
    const A = this.nodes[e.a];
    let t = (x - A.x) * e.dx + (z - A.z) * e.dz;
    t = t < 0 ? 0 : t > e.len ? e.len : t;
    const px = A.x + e.dx * t, pz = A.z + e.dz * t;
    return { d: Math.hypot(px - x, pz - z), t, px, pz };
  }
  // y：高さ。渡すと、高さの違う道（高架の上と下・トンネルと丘の上）を遠いものとして数える。渡さなければ地面の道を優先
  nearestEdge(x, z, maxR = 4, y) {
    const far = (e, q) => {
      if (y === undefined) return e.lv ? 0.01 : 0;
      const dy = Math.abs(this.edgeY(e, q.t) - y);
      return dy > 1.5 ? dy * 8 : 0;
    };
    const C = this.eCell, ci = Math.floor(x / C), cj = Math.floor(z / C);
    for (let r = 0; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
        if (r > 0 && Math.abs(i - ci) < r && Math.abs(j - cj) < r) continue;
        const l = this.eIndex.get(i * 4096 + j);
        if (!l) continue;
        for (const e of l) { const q = this.distToEdge(e, x, z); const d = q.d + far(e, q); if (d < bd) { bd = d; best = { e, ...q }; } }
      }
      if (best && (bd < (r + 0.5) * C || r === maxR)) return best;
    }
    // 遠くの海の上など：いちばん近い道路を全部から探す
    let best = null, bd = Infinity;
    for (const e of this.edges) { const q = this.distToEdge(e, x, z); const d = q.d + far(e, q); if (d < bd) { bd = d; best = { e, ...q }; } }
    return best;
  }
  nodesNear(x, z, r = 1) {
    const ci = Math.floor(x / 64), cj = Math.floor(z / 64), out = [];
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) { const l = this.nIndex.get(i * 4096 + j); if (l) out.push(...l); }
    return out;
  }
  // 車線の位置（e の a→b を dir=+1 として、dir の向きに走るときの右側 offset）
  lanePoint(e, t, dir, offset) {
    const A = this.nodes[e.a];
    const px = A.x + e.dx * t, pz = A.z + e.dz * t;
    const fx = e.dx * dir, fz = e.dz * dir;
    // 右 = (-fz, fx)（向き +z のとき右は -x）
    const x = px - fz * offset, z = pz + fx * offset;
    return { x, z, y: e.flat ? 0 : e.lv ? this.edgeY(e, t) : this.groundY(x, z), heading: Math.atan2(fx, fz) };
  }
  lanes(e) { const w = e.width; return e.oneWay ? [-w / 4, w / 4] : [w / 8, (3 * w) / 8]; }

  // 点からいちばん近い道路の車線に乗せる（toward の方へ走る向き）
  // y：高さ（同じ高さの道を選ぶ）。'any' なら、上下に道が重なる所ではどちらかを乱数で選ぶ（車を出す場所用）
  snapToLane(x, z, towardX, towardZ, r = Math.random, y) {
    let q = this.nearestEdge(x, z, 4, y === 'any' ? undefined : y);
    if (y === 'any' && !q.e.lv && this.zoneAt(x, z)) {
      const up = (this.eIndex.get(Math.floor(q.px / this.eCell) * 4096 + Math.floor(q.pz / this.eCell)) || []).filter((e) => e.lv);
      for (const e of up) { const w = this.distToEdge(e, x, z); if (w.d < q.d + 1 && r() < 0.5) { q = { e, ...w }; break; } }
    }
    const e = q.e;
    let dir = 1;
    if (!e.oneWay) dir = (towardX - q.px) * e.dx + (towardZ - q.pz) * e.dz >= 0 ? 1 : -1;
    const ls = this.lanes(e);
    const lane = ls[Math.floor(r() * ls.length)];
    const t = Math.min(e.len - 2, Math.max(2, q.t));
    const p = this.lanePoint(e, t, dir, lane);
    return { x: p.x, z: p.z, y: p.y, heading: p.heading, edge: e.id, dir, lane, t };
  }

  // 目標の点（いちばん近い道路の両端）からの道のりを、すべての交差点について求める（ダイクストラ法）
  distanceField(x, z, y) {
    const q = this.nearestEdge(x, z, 4, y);
    const N = this.nodes.length;
    const dist = new Float64Array(N).fill(Infinity);
    const heap = [];
    const push = (id, d) => { if (d < dist[id]) { dist[id] = d; heap.push([d, id]); siftUp(heap, heap.length - 1); } };
    push(q.e.a, q.t + q.d);
    push(q.e.b, q.e.len - q.t + q.d);
    while (heap.length) {
      const [d, id] = popHeap(heap);
      if (d > dist[id]) continue;
      for (const eid of this.nodes[id].edges) {
        const e = this.edges[eid];
        const o = e.a === id ? e.b : e.a;
        push(o, d + e.len);
      }
    }
    return dist;
  }

  // ── 1m 方眼（地面だけ。重なる道は入れない）：0 海・川 / 1 道路 / 2 歩道 / 3 建物など / 4 低い壁や柱（通れないが、向こうは見える）。当たり判定の余白（建物からの距離）も作る ──
  buildRaster() {
    const { x0, z0, w, h } = GRID;
    const land = new Uint8Array(w * h);
    const fill = (poly, v, only = null, arr = land) => {
      let mnz = Infinity, mxz = -Infinity;
      for (const p of poly) { mnz = Math.min(mnz, p[1]); mxz = Math.max(mxz, p[1]); }
      const j0 = Math.max(0, Math.floor(mnz - z0)), j1 = Math.min(h - 1, Math.ceil(mxz - z0));
      const xsI = [];
      for (let j = j0; j <= j1; j++) {
        const zc = z0 + j + 0.5;
        xsI.length = 0;
        for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
          const a = poly[i], b = poly[k];
          if ((a[1] > zc) !== (b[1] > zc)) xsI.push(a[0] + ((zc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        }
        xsI.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xsI.length; k += 2) {
          const i0 = Math.max(0, Math.ceil(xsI[k] - x0 - 0.5)), i1 = Math.min(w - 1, Math.floor(xsI[k + 1] - x0 - 0.5));
          for (let i = i0; i <= i1; i++) { const idx = j * w + i; if (only === null || arr[idx] === only) arr[idx] = v; }
        }
      }
    };
    fill(rectPoly(LAND.x0, LAND.z0, LAND.x1, LAND.z1), 1);
    for (const p of PIERS) fill(rectPoly(p.x0, p.z0, p.x1, p.z1), 1);
    for (const b of this.blocks) fill(b.poly, 2);
    for (const o of this.obstacles) if (o.kind !== 'water' && !o.noRaster) fill(o.poly, o.kind === 'river' ? 0 : o.low ? 4 : 3);
    this.land = land;
    // 開けた場所の地図（0 = 外、それ以外 = areas の番号 + 1）。警察が開けた場所で障害物をよけるかの判定と、ミニマップの色づけに使う
    const open = new Uint8Array(w * h);
    for (const a of this.areas) if (a.kind !== 'promenade') fill(rectPoly(...a.rect), a.index + 1, null, open);
    this.open = open;
    // 建物・海からの距離（0.25m 単位、最大 63m）。2 回なめる距離変換（3-4 チャンファー）
    const D = new Uint16Array(w * h);
    const BIG = 60000;
    for (let i = 0; i < w * h; i++) D[i] = land[i] === 0 || land[i] >= 3 ? 0 : BIG;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i; let v = D[k]; if (!v) continue;
      if (i > 0) v = Math.min(v, D[k - 1] + 3);
      if (j > 0) { v = Math.min(v, D[k - w] + 3); if (i > 0) v = Math.min(v, D[k - w - 1] + 4); if (i < w - 1) v = Math.min(v, D[k - w + 1] + 4); }
      D[k] = v;
    }
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
      const k = j * w + i; let v = D[k]; if (!v) continue;
      if (i < w - 1) v = Math.min(v, D[k + 1] + 3);
      if (j < h - 1) { v = Math.min(v, D[k + w] + 3); if (i < w - 1) v = Math.min(v, D[k + w + 1] + 4); if (i > 0) v = Math.min(v, D[k + w - 1] + 4); }
      D[k] = v;
    }
    // 3 = 1m。セルの中心から縁までの 0.5m を引いて、0.25m 単位にする
    const clear = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) clear[i] = D[i] === 0 ? 0 : Math.min(255, Math.max(1, Math.round((D[i] / 3 - 0.5) * 4)));
    this.clear = clear;
  }
  landAt(x, z) {
    const i = Math.floor(x - GRID.x0), j = Math.floor(z - GRID.z0);
    if (i < 0 || j < 0 || i >= GRID.w || j >= GRID.h) return 0;
    return this.land[j * GRID.w + i];
  }
  // 開けた場所の番号（this.areas の添字）。無ければ -1
  areaAt(x, z) {
    const i = Math.floor(x - GRID.x0), j = Math.floor(z - GRID.z0);
    if (i < 0 || j < 0 || i >= GRID.w || j >= GRID.h) return -1;
    return this.open[j * GRID.w + i] - 1;
  }
  // 壁や水までの距離。y を渡すと、その高さの面で調べる（高架の上なら手すりまで、トンネルの中なら壁まで）
  clearanceAt(x, z, y) {
    if (y !== undefined && this.zoneAt(x, z)) {
      const s = this.terrain.surfaceAt(x, z, y, _s, 1, 0);
      if (s.path) return s.path.half - Math.abs(z - s.path.z);
      if (this.terrain.inRampBody(x, z, y)) return 0; // 高架の坂道の下は詰まっている（方眼には描いていないので、ここで調べる）
    }
    const i = Math.floor(x - GRID.x0), j = Math.floor(z - GRID.z0);
    if (i < 0 || j < 0 || i >= GRID.w || j >= GRID.h) return 0;
    return this.clear[j * GRID.w + i] / 4;
  }
}

function splitLots(rng, x0, z0, x1, z1, depth, out, minSize, district) {
  const w = x1 - x0, d = z1 - z0;
  const canX = w > minSize * 2, canZ = d > minSize * 2;
  const maxDepth = district === 'tokyo' || district === 'residential' ? 4 : 2;
  const stop = district === 'tokyo' || district === 'residential' ? 0.12 : 0.25;
  if (depth > maxDepth || (!canX && !canZ) || (depth > 0 && rng() < stop)) { out.push([x0, z0, x1, z1]); return; }
  const splitX = canX && (!canZ || w > d || rng() < 0.5);
  const t = 0.35 + rng() * 0.3;
  if (splitX) { const xm = x0 + w * t; splitLots(rng, x0, z0, xm, z1, depth + 1, out, minSize, district); splitLots(rng, xm, z0, x1, z1, depth + 1, out, minSize, district); }
  else { const zm = z0 + d * t; splitLots(rng, x0, z0, x1, zm, depth + 1, out, minSize, district); splitLots(rng, x0, zm, x1, z1, depth + 1, out, minSize, district); }
}
function siftUp(h, i) { while (i > 0) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }
function popHeap(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === i) break; [h[m], h[i]] = [h[i], h[m]]; i = m; }
  }
  return top;
}

// ゲーム全体で 1 つだけ作る
let _map = null;
export function getMap() { if (!_map) _map = new CityMap(); return _map; }
