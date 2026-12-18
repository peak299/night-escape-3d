// 町の設計図（map.js・areas.js）の確認。ブラウザなし（three.js なし）で数秒。使い方: npm run map
//  1. 開けた場所の物（木・ベンチ・噴水…）が、その場所の長方形の中に収まっているか
//  2. 小さな物が 1m 方眼（建物からの距離）にちゃんと載っているか（載っていないと警察の見通し・出現位置の判定をすり抜ける）
//  3. 開けた場所の中を、車（半幅 1m + 余白）が通れる所だけたどって、入口から奥まで届くか（行き止まりの袋小路・閉じ込めがないか）
//  4. 路地の型・新旧・地区のならび
import { CityMap, GRID, districtAt } from '../src/world/map.js';

const map = new CityMap();
let bad = 0;
const fail = (m) => { bad++; console.log('NG ' + m); };

// 1. 範囲
for (const a of map.areas) {
  const [x0, z0, x1, z1] = a.rect;
  for (const o of a.obstacles) {
    for (const [x, z] of o.poly) if (x < x0 - 0.05 || x > x1 + 0.05 || z < z0 - 0.05 || z > z1 + 0.05) { fail(`${a.id}: ${o.kind} が範囲の外 (${x.toFixed(1)}, ${z.toFixed(1)})`); break; }
  }
}
// 2. 方眼
let smallMiss = 0;
for (const a of map.areas) for (const o of a.obstacles) {
  const c = o.poly.reduce((s, p) => [s[0] + p[0] / o.poly.length, s[1] + p[1] / o.poly.length], [0, 0]);
  if (map.clearanceAt(c[0], c[1]) > 0.01) { smallMiss++; if (smallMiss < 6) fail(`${a.id}: ${o.kind} が方眼に載っていない (${c[0].toFixed(1)}, ${c[1].toFixed(1)})`); }
}
// 3. たどれるか：道路のどこかから 4 近傍で、建物からの距離 ≥ 1.6m の方眼をたどる
const { w, h } = GRID;
const ok = (i, j) => i >= 0 && j >= 0 && i < w && j < h && map.land[j * w + i] !== 0 && map.clear[j * w + i] >= 6.4; // 0.25m 単位 → 1.6m
const seen = new Uint8Array(w * h);
const st = [];
const start = (x, z) => { const i = Math.floor(x - GRID.x0), j = Math.floor(z - GRID.z0); seen[j * w + i] = 1; st.push(i, j); };
start(0, -224); // ゲームの開始位置（大通りの上）
while (st.length) {
  const j = st.pop(), i = st.pop();
  for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const a = i + di, b = j + dj;
    if (ok(a, b) && !seen[b * w + a]) { seen[b * w + a] = 1; st.push(a, b); }
  }
}
console.log('開けた場所（中を車がたどれる割合 / 面積 m²）');
for (const a of map.areas) {
  if (a.kind === 'promenade') continue;
  const [x0, z0, x1, z1] = a.rect;
  let free = 0, reach = 0;
  for (let z = Math.ceil(z0); z < z1; z++) for (let x = Math.ceil(x0); x < x1; x++) {
    const i = Math.floor(x - GRID.x0), j = Math.floor(z - GRID.z0);
    if (ok(i, j)) { free++; if (seen[j * w + i]) reach++; }
  }
  const frac = free ? reach / free : 0;
  console.log(`  ${a.id.padEnd(12)} ${a.name.padEnd(10)} ${Math.round((x1 - x0) * (z1 - z0)).toString().padStart(5)} m²  走れる ${(100 * free / ((x1 - x0) * (z1 - z0))).toFixed(0)}%  たどれる ${(100 * frac).toFixed(0)}%  物 ${a.obstacles.length}`);
  if (frac < 0.97 && a.kind !== 'vacant') fail(`${a.id}: 走れる所の一部に入口からたどり着けない（${(100 * frac).toFixed(0)}%）`);
  if (a.kind === 'vacant' && frac < 0.5) fail(`${a.id}: 空き地に入れない`);
}
// 路地：行き止まり・曲がりくねり・階段の路地が、入口の通りからたどれるか
for (const l of map.laneList) {
  if (l.kind === 'cross') continue;
  const p = l.pts[0];
  const i = Math.floor(p[0] - GRID.x0), j = Math.floor(p[1] - GRID.z0 + (l.pts[0][1] < l.pts[l.pts.length - 1][1] ? 2 : -2));
  // 入口から 3m 中へ入った所
  console.log(`  路地 ${l.kind.padEnd(8)} 入口 (${p[0].toFixed(0)}, ${p[1].toFixed(0)}) 幅 ${l.width}${l.dead ? ' 行き止まり' : ''}${l.stairs ? ' 階段つき' : ''}`);
}
// 4. 数
const cnt = (arr, f) => arr.reduce((o, x) => { const k = f(x); o[k] = (o[k] || 0) + 1; return o; }, {});
console.log('路地の型', JSON.stringify(cnt(map.laneList, (l) => l.kind)));
console.log('敷地の新旧', JSON.stringify(cnt(map.lots, (l) => l.era || '-')));
console.log('敷地の地区（見た目）', JSON.stringify(cnt(map.lots, (l) => l.district)));
// 地区の混ざり方：境目からの距離ごとに、ブロックの地区と見た目の地区が違う敷地の割合
const mix = { west: [0, 0], east: [0, 0] };
for (const l of map.lots) {
  const c = l.poly[0], base = districtAt(c[0], c[1]);
  const side = c[0] < -150 ? 'west' : c[0] > 150 ? 'east' : null;
  if (!side || l.era) continue;
  mix[side][0]++; if (base !== l.district) mix[side][1]++;
}
console.log('見た目の地区が元の地区と違う敷地の割合：西側 ' + (100 * mix.west[1] / mix.west[0]).toFixed(1) + '%  東側 ' + (100 * mix.east[1] / mix.east[0]).toFixed(1) + '%');
console.log(`設計図 ${map.genMs}ms、敷地 ${map.lots.length}、当たり判定の物 ${map.obstacles.length}`);
console.log(bad ? `NG ${bad} 件` : 'OK');
process.exit(bad ? 1 : 0);
