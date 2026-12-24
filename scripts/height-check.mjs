// 高さのある街の自動テスト（ブラウザ不要、数秒）。
//   1. 平地では、高さの計算を足しても車の動きが 1 ビットも変わらないか
//   2. 高さの関数：道に段差が無いか・いちばん急な傾き・点と辺の高さが合うか
//   3. 車が坂・橋・高架・トンネルの全部の道を、止まらず・落ちずに走り抜けられるか（両方向・全車線）
//   4. 当たり判定が高さで分かれるか（高架の上と下・トンネルの中と丘の上・手すり・柱・川）
//   5. 落ちたときどうなるか（下の道に着地・川に落ちる）
//   6. 見通しが高さで分かれるか（警察の「見える・見えない」）
//   7. 道のつながり（途中でつながらない・道のりが坂道へ回る）
//   8. カメラが路面・天井・トンネルの壁・高架の桁に入らないか（ドリフト・ニトロ・壁への衝突・スロー・後ろにパトカーを混ぜて乱暴に走る）
// 使い方: node scripts/height-check.mjs
import { getMap } from '../src/world/map.js';
import { ELEV, TUNNEL, RIVER, HILL, WATER_Y } from '../src/world/terrain.js';
import { ArcadeBody, ARCADE } from '../src/vehicles/arcadeBody.js';
import { CarBody } from '../src/vehicles/carBody.js';
import { PLAYER_PARAMS } from '../src/config.js';
import { groundCar, placeCar, airInput, layerGap } from '../src/game/ground.js';
import { resolveBuildings, collideCars, sightClear, lineClear, solidAt } from '../src/game/collision.js';
import { LaneFollower } from '../src/game/laneFollow.js';
import { wrapAngle, clamp, mulberry32 } from '../src/util.js';
import { ChaseCamera } from '../src/camera.js';
import { PerspectiveCamera } from 'three';

const map = getMap(), T = map.terrain, F = T.f;
let bad = 0;
const ok = (c, name, extra = '') => { console.log(`${c ? '  ok ' : '  NG '} ${name}${extra !== '' ? `  … ${extra}` : ''}`); if (!c) bad++; };
const DT = 1 / 120;
const player = () => new ArcadeBody({ ...PLAYER_PARAMS }, { ...ARCADE });
const npc = (v = 22) => new CarBody({ maxSpeed: v, accel: 8, grip: 8, mass: 1 });

console.log('1. 平地の操作感');
{
  const r = mulberry32(5), a = player(), b = player(), c = {}, d = {};
  a.reset(-2.5, -224, 0); placeCar(b, -2.5, -224, 0);
  let same = true, dist = 0, inp = { throttle: 1, steer: 0 }, zone = 0;
  for (let i = 0; i < 120 * 40; i++) {
    if (i % 60 === 0) inp = { throttle: r() < 0.8 ? 1 : -1, steer: r() < 0.3 ? 0 : r() < 0.5 ? -1 : 1, handbrake: r() < 0.15, nitro: r() < 0.3, steerDt: DT };
    a.step(DT, inp); a.y = undefined; resolveBuildings(a, c);
    if (map.zoneAt(a.x, a.z) || i % 480 === 479) { const q = [[-2.5, -224, 0], [-187, -300, 0], [-200, 57, 1.57], [380, 60, 0], [-500, -322, 1.57]][Math.floor(i / 480) % 5]; a.reset(...q); placeCar(b, ...q); continue; } // 平地だけを比べる。4 秒ごとに別の通りへ
    b.step(DT, airInput(b, inp)); resolveBuildings(b, d); groundCar(b, DT);
    dist += a.speed * DT;
    if (a.x !== b.x || a.z !== b.z || a.vx !== b.vx || a.vz !== b.vz || a.heading !== b.heading) { same = false; break; }
  }
  ok(same, '高さの計算あり・なしで、位置・速さ・向きが完全に同じ', `${Math.round(dist)}m 走行`);
}

console.log('2. 高さの関数');
{
  let step = 0, grade = 0, mism = 0, where = '';
  const hilly = map.edges.filter((e) => !e.flat);
  for (const e of hilly) for (const dir of [1, -1]) for (const off of map.lanes(e)) {
    let p = map.lanePoint(e, 0, dir, off);
    for (let t = 0.25; t <= e.len; t += 0.25) {
      const q = map.lanePoint(e, t, dir, off), y = T.heightAt(q.x, q.z, q.y);
      if (Math.abs(y - q.y) > 0.02) mism++;
      const d = Math.abs(q.y - p.y); if (d > step) { step = d; where = `${q.x.toFixed(0)},${q.z.toFixed(0)}`; }
      grade = Math.max(grade, d / 0.25); p = q;
    }
  }
  ok(step < 0.07, '道に段差が無い（25cm 進む間の高さの変化）', `最大 ${(step * 100).toFixed(1)}cm (${where})、高さのある道 ${hilly.length} 本、いちばん急な所 ${(grade * 100).toFixed(1)}%`);
  ok(mism === 0, '道の高さと、その場所に乗る面の高さが同じ', mism);
  const nn = map.nodes.filter((n) => Math.abs(T.heightAt(n.x, n.z, n.y) - n.y) > 0.02);
  ok(nn.length === 0, '交差点の高さが合っている', nn.length);
}

// 道に沿って車線の先を目標にして走らせる
function drive(e, dir, off, v) {
  const b = npc(v), A = dir > 0 ? 0 : e.len, s = map.lanePoint(e, A, dir, off), c = {};
  placeCar(b, s.x, s.z, s.heading, s.y); b.vx = Math.sin(s.heading) * v * 0.7; b.vz = Math.cos(s.heading) * v * 0.7;
  let slowT = 0, maxSlow = 0, wall = 0, off2 = 0, air = 0, t = 0;
  for (; t < 60; t += DT) {
    const N = map.nodes[e.a], along = ((b.x - N.x) * e.dx + (b.z - N.z) * e.dz), done = dir > 0 ? along > e.len - 6 : along < 6;
    if (done) return { done: true, t, maxSlow, wall, off: off2, air };
    const p = map.lanePoint(e, clamp(along + dir * 12, 0, e.len), dir, off), da = wrapAngle(Math.atan2(p.x - b.x, p.z - b.z) - b.heading);
    b.step(DT, airInput(b, { throttle: b.vF < v ? 1 : 0, steer: clamp(-da * 2, -1, 1), nitro: false, handbrake: false }));
    resolveBuildings(b, c, true); groundCar(b, DT, true);
    if (c.hit) wall += DT;
    if (b.air) air = Math.max(air, b.airH);
    if (b.splash) return { done: false, why: '川に落ちた', t };
    const want = map.edgeY(e, clamp(along, 0, e.len)); if (!b.air) off2 = Math.max(off2, Math.abs(b.y - want));
    if (b.speed < 2) { slowT += DT; maxSlow = Math.max(maxSlow, slowT); } else slowT = 0;
  }
  return { done: false, why: '時間切れ', t, maxSlow, wall };
}
console.log('3. 坂・橋・高架・トンネルを走り抜ける（全部の道 × 両方向 × 全車線 × ゆっくり／速い）');
{
  let n = 0, fail = [], slow = 0, wall = 0, off = 0, air = 0;
  for (const e of map.edges) {
    if (e.flat) continue;
    for (const dir of [1, -1]) for (const o of map.lanes(e)) for (const v of [14, 60]) {
      const r = drive(e, dir, o, v); n++;
      if (!r.done) fail.push(`${e.kind} (${map.nodes[e.a].x.toFixed(0)},${map.nodes[e.a].z.toFixed(0)})→ ${r.why}`);
      slow = Math.max(slow, r.maxSlow || 0); wall = Math.max(wall, r.wall || 0); off = Math.max(off, r.off || 0); air = Math.max(air, r.air || 0);
    }
  }
  ok(fail.length === 0, `${n} 回すべて走り抜けた`, fail.slice(0, 4).join(' / '));
  ok(slow < 0.5, '途中で止まらない', `止まりかけた最長 ${slow.toFixed(2)} 秒`);
  ok(wall < 0.1, '壁に当たらない', `${wall.toFixed(2)} 秒`);
  ok(off < 0.8, '車の高さが道の高さに沿う', `ずれ最大 ${off.toFixed(2)}m、浮いた高さ最大 ${air.toFixed(2)}m`);
}

const go = (b, secs, inp) => { const c = {}; let hit = false; for (let t = 0; t < secs; t += DT) { b.step(DT, airInput(b, inp)); resolveBuildings(b, c); groundCar(b, DT); hit = hit || c.hit; if (b.splash) return { hit, splash: true, t }; } return { hit }; };
const at = (x, z, h, y, v = 0, mk = player) => { const b = mk(); placeCar(b, x, z, h, y); b.vx = Math.sin(h) * v; b.vz = Math.cos(h) * v; return b; };

if (F.elevated) {
  console.log('4a. 高架');
  const X = -140, up = at(X, ELEV.z, Math.PI / 2, 7), low = at(X, ELEV.z, Math.PI / 2, 0);
  ok(Math.abs(up.y - ELEV.top) < 0.05 && low.y === 0, '同じ場所に、上の車と下の車がいられる', `${up.y.toFixed(2)}m / ${low.y}m`);
  ok(collideCars(at(X, ELEV.z, 1.57, 7, 10), at(X + 2, ELEV.z, 1.57, 0), {}) === 0, '上の車と下の車はぶつからない');
  ok(collideCars(at(X, ELEV.z, 1.57, 7, 10), at(X + 3.5, ELEV.z, 1.57, 7), {}) > 0, '上の車どうしはぶつかる');
  let kept = true, hit = false;
  for (const v of [15, 30, 60]) for (const a of [0.3, 0.8, 1.4]) { const b = at(-200, ELEV.z, Math.PI / 2 - a, 7, v), r = go(b, 1.2, { throttle: 1, steer: 0 }); hit = hit || r.hit; if (b.y < 5 || Math.abs(b.z - ELEV.z) > ELEV.half + 0.5) kept = false; }
  ok(kept && hit, '手すりに斜めにぶつかっても落ちない（54〜216km/h・17〜80°）');
  ok(map.insideObstacle(-208, ELEV.z + 9.7, 0)?.kind === 'pillar' && !map.insideObstacle(-208, ELEV.z + 9.7, 6.6), '柱は下の車だけに当たる');
  const under = at(-292, ELEV.z, -Math.PI / 2, 0, 20), r = go(under, 1, { throttle: 1, steer: 0 });
  ok(r.hit && under.y < 0.5 && under.x > ELEV.deck0, '下の道から、坂道の下の壁へは入れない', `x ${under.x.toFixed(1)}`);
}
if (F.hill && F.tunnel) {
  console.log('4b. トンネル');
  const top = at(400, TUNNEL.z, Math.PI / 2, 13, 20), tube = at(400, TUNNEL.z, Math.PI / 2, 0, 20);
  ok(Math.abs(top.y - HILL.top) < 0.1 && tube.y === 0 && tube.path?.id === 'tube', '丘の上の車と、トンネルの中の車', `${top.y.toFixed(1)}m / ${tube.y}m`);
  ok(collideCars(at(400, TUNNEL.z, 1.57, 13, 10), at(402, TUNNEL.z, 1.57, 0), {}) === 0, '丘の上とトンネルの中はぶつからない');
  let kept = true;
  for (const v of [15, 40, 70]) for (const a of [0.4, 1.2]) { const b = at(330, TUNNEL.z, Math.PI / 2 - a, 0, v), r = go(b, 1.2, { throttle: 1, steer: 0 }); if (!r.hit || Math.abs(b.z - TUNNEL.z) > TUNNEL.half + 0.3 || b.y > 0.1) kept = false; }
  ok(kept, 'トンネルの壁をすり抜けない');
  const cut = at(225, TUNNEL.z, Math.PI / 2 - 1, 0, 30); go(cut, 1, { throttle: 1, steer: 0 });
  ok(cut.y < 0.2 && Math.abs(cut.z - TUNNEL.z) < TUNNEL.half + 0.3, '切り通しの壁をすり抜けない');
  const edge = at(262, TUNNEL.z, -Math.PI / 2, 13, 25); go(edge, 1, { throttle: 1, steer: 0 });
  ok(edge.y > 5, '丘の上から、入口の上の柵を破って落ちない', `x ${edge.x.toFixed(1)} y ${edge.y.toFixed(1)}`);
  ok(T.ceilingAt(400, TUNNEL.z, 0) < 7 && T.ceilingAt(400, TUNNEL.z, 13) === Infinity, '天井は中にだけある');
}
if (F.river) {
  console.log('4c. 川と橋');
  let kept = true;
  for (const v of [15, 40, 70]) { const b = at(48, 384, 0, 0, v), r = go(b, 1, { throttle: 1, steer: 0 }); if (r.splash || b.z > RIVER.z0) kept = false; }
  ok(kept, '岸の手すりで止まる（川へは入れない）');
  kept = true; let hit = 0;
  for (const B of T.bridges) for (const v of [15, 30]) for (const a of [0.5, -0.5]) { const h = Math.atan2(B.k, 1) + a, b = at(T.bridgeX(B, 400), 400, h, 0, v), r = go(b, 0.8, { throttle: 1, steer: 0 }); hit += r.hit; if (r.splash || T.isWater(b.x, b.z)) kept = false; }
  ok(kept && hit > 0, 'すべての橋の手すりで止まる', `当たった ${hit} 回`);
  console.log('5. 落ちたとき');
  const b = at(48, 384, 0, 0, 0); b.x = 48; b.z = 410; b.lx = 48; b.lz = 410; b.y = 2; b.air = true; b.vy = 0;
  const r = go(b, 3, { throttle: 0, steer: 0 });
  ok(r.splash, '川の上に出た車は水に落ちる', `${r.t?.toFixed(2)} 秒後`);
}
if (F.elevated) {
  const b = at(-240, ELEV.z + 3, 1.15, 7, 30); b.y = ELEV.top + 3; b.vy = 1; b.air = true;
  const c = {}; let land = 0;
  for (let t = 0; t < 3; t += DT) { b.step(DT, airInput(b, { throttle: 0, steer: 0 })); resolveBuildings(b, c); groundCar(b, DT); land = Math.max(land, b.landing); }
  ok(b.y === 0 && !b.air && land > 10, '高架の手すりを飛び越えた車は、下の道に着地して走れる', `着地の速さ ${land.toFixed(1)} m/秒`);
}

console.log('6. 見通し');
if (F.elevated) {
  const z = ELEV.z, y = ELEV.top;
  ok(!sightClear(-140, y, z, -140, 0, z + 30) && !sightClear(-140, y, z, -100, 0, z), '高架の上と下は互いに見えない');
  ok(sightClear(-200, y, z, -90, y, z), '高架の上どうしは見える（110m）');
  ok(sightClear(-250, 0, z, -150, 0, z), '高架の下どうしは見える（100m）');
  ok(layerGap({ y, path: T.paths[0] }, { y: 0, path: null }) > 40, '逃げ切りの距離では、上と下は遠いとみなす');
}
if (F.hill && F.tunnel) {
  const z = TUNNEL.z;
  ok(!sightClear(400, 13, z, 420, 0, z), '丘の上からトンネルの中は見えない');
  ok(sightClear(330, 0, z, 400, 0, z), 'トンネルの中どうしは見える（70m）');
  ok(sightClear(228, 0, z, 270, 0, z), '入口の外から中が少し見える（42m）');
}
if (F.hill) ok(!sightClear(192, 0, -300, 576, 0, -300), '丘の向こう側は見えない');
if (F.river) ok(sightClear(48, 0, 384, 48, 0, 448), '川の向こう岸は見える');

console.log('7. 道のつながり');
for (const p of T.paths) {
  const es = map.edges.filter((e) => e.lv === p.lv), ns = new Set(es.flatMap((e) => [e.a, e.b])), inner = [...ns].filter((i) => map.nodes[i].lv !== 0);
  ok(inner.every((i) => map.nodes[i].edges.every((k) => map.edges[k].lv === p.lv)), `${p.id}：途中の交差点とはつながらない`, `辺 ${es.length}、両端の点 ${ns.size - inner.length}`);
  ok(ns.size - inner.length === 2, `${p.id}：両端は地面の道とつながる`);
}
if (F.elevated) {
  const f = map.distanceField(-140, ELEV.z, ELEV.top), n = map.nodes.find((q) => q.x === -192 && q.z === ELEV.z && q.lv === 0);
  ok(f[n.id] > 150, '高架の下から真上への道のりは、坂道へ回る長さになる', `${Math.round(f[n.id])}m`);
  ok(!lineClear(-140, ELEV.z, -140, ELEV.z + 0.1, 1, 2, 0, ELEV.top), '真下から真上へ「まっすぐ行ける」とは判断しない');
  ok(lineClear(-384, ELEV.z, -200, ELEV.z, 1.4, 2, 0, ELEV.top), '坂道の下から高架の上へは、まっすぐ行ける');
  ok(!solidAt(-140, ELEV.z, 2, ELEV.top), '高架の上は走れる場所');
}
// 道案内：高さのある道を含めて、4 分ぶん走り続けられるか（一般車と同じ道案内）
{
  const r = mulberry32(9); let still = 0, worst = 0, splash = 0, lv = { 1: 0, 0: 0, '-1': 0 }, zone = 0, n = 0;
  for (let k = 0; k < 24; k++) {
    const b = npc(20), nav = new LaneFollower(), e = map.edges.filter((q) => !q.flat && !q.oneWay)[Math.floor(r() * map.edges.filter((q) => !q.flat && !q.oneWay).length) || 0] || map.edges[k * 7];
    const s = map.lanePoint(e, e.len / 2, 1, map.lanes(e)[0]); placeCar(b, s.x, s.z, s.heading, s.y);
    nav.reset({ edge: e.id, dir: 1, lane: map.lanes(e)[0] });
    const c = {}; let st = 0;
    for (let t = 0; t < 60; t += 1 / 60) {
      const tg = nav.target(b.x, b.z, 12, r), da = wrapAngle(Math.atan2(tg.x - b.x, tg.z - b.z) - b.heading);
      let v = 17; if (Math.abs(tg.turn) > 0.4 && tg.remaining < 26) v = Math.min(v, 7 + tg.remaining * 0.2);
      b.step(1 / 60, airInput(b, { throttle: b.vF < v - 1 ? 0.7 : b.vF > v + 1 ? -0.5 : 0.05, steer: clamp(-da * 2, -1, 1) })); resolveBuildings(b, c, true); groundCar(b, 1 / 60, true);
      if (b.splash) { splash++; break; }
      st = b.speed < 1.5 ? st + 1 / 60 : 0; if (st > worst) { worst = st; still = `${b.x.toFixed(0)},${b.z.toFixed(0)} y${b.y.toFixed(1)}`; }
      lv[nav.e.lv]++; if (map.zoneAt(b.x, b.z)) zone++; n++;
    }
  }
  ok(splash === 0 && worst < 1.5, '一般車 24 台 × 60 秒：止まらない・落ちない', `止まった最長 ${worst.toFixed(1)} 秒 ${still || ''}、高さのある地区にいた ${(100 * zone / n).toFixed(0)}%、高架 ${(100 * lv[1] / n).toFixed(0)}%、トンネル ${(100 * lv[-1] / n).toFixed(0)}%`);
}
console.log('8. カメラ');
{
  const PLACES = [
    ['トンネルの中', F.tunnel, [380, -381, Math.PI / 2, 0]], ['トンネルの入口', F.tunnel, [225, -381, Math.PI / 2, 0]], ['トンネルの出口', F.tunnel, [540, -387, -Math.PI / 2, 0]],
    ['高架の上', F.elevated, [-150, 195, Math.PI / 2, 6.6]], ['高架の坂道', F.elevated, [-345, 195, Math.PI / 2, 3]], ['高架の下', F.elevated, [-180, 195, Math.PI / 2, 0]], ['高架の下の行き止まり（西）', F.elevated, [-295, 192, Math.PI / 2, 0]], ['高架の下の行き止まり（東）', F.elevated, [6, 192, -Math.PI / 2, 0]], ['高架の下を横切る', F.elevated, [-93, 215, Math.PI, 0]],
    ['橋', F.river, [2, 402, 0, 1]], ['丘の坂', F.hill, [235, -317, Math.PI / 2, 5]], ['丘の北の坂', F.hill, [387, -500, 0, 6]],
  ];
  for (const [name, on, at] of PLACES) {
    if (!on) continue;
    const r = mulberry32(77), b = player(), c = {}, chase = new ChaseCamera(new PerspectiveCamera(60, 16 / 9, 0.1, 2000)), cam = chase.camera;
    const start = () => { placeCar(b, at[0], at[1], at[2], T.heightAt(at[0], at[1], at[3] + 0.5)); chase.snap(b); };
    start();
    let n = 0, low = 0, high = 0, wall = 0, minG = 9, minC = 9, inp = {}, o = {}, where = '';
    // 最初の 2 秒は止まったまま（壁を背にして止まったときに、カメラが壁の中に残らないか）
    for (let i = -120; i < 60 * 90; i++) {
      if (i < 0) { inp = { throttle: 0, steer: 0, steerDt: DT }; o = { nitro: false, shake: 0, slow: 0, threat: 0, threatSide: 0 }; } else if (i % 40 === 0) { inp = { throttle: r() < 0.75 ? 1 : -1, steer: r() < 0.3 ? 0 : r() < 0.5 ? -1 : 1, handbrake: r() < 0.25, nitro: r() < 0.3, steerDt: DT }; o = { nitro: inp.nitro, shake: 0, slow: r() < 0.1 ? 1 : 0, threat: r() < 0.3 ? 1 : 0, threatSide: r() < 0.5 ? -1 : 1 }; }
      if (i % 480 === 479 || b.splash) { start(); b.splash = false; continue; } // 8 秒ごとに元の場所から
      for (let k = 0; k < 2; k++) { b.step(DT, airInput(b, inp)); resolveBuildings(b, c); groundCar(b, DT); }
      chase.update(1 / 60, b, o);
      const { x, y, z } = cam.position; n++;
      if (![x, y, z].every(Number.isFinite)) { ok(false, name, 'カメラの位置が数でない'); break; }
      const g = T.heightAt(x, z, y), ce = T.ceilingAt(x, z, Math.min(y, b.y + 1));
      minG = Math.min(minG, y - g); minC = Math.min(minC, ce - y);
      if (y - g < 0.3) { low++; where = `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`; }
      if (ce - y < 0.15) { high++; where = `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`; }
      // トンネルの壁（上のほうは内側へ斜め）と、切り通しの壁・高架の坂道の横の壁
      const dz = Math.abs(z - TUNNEL.z);
      if (F.tunnel && T.inTunnel(b.x, b.z, b.y) && x > TUNNEL.in0 && x < TUNNEL.in1 && (dz > TUNNEL.half - 0.15 || y > 3.7 + ((TUNNEL.half - dz) / 1.5) * (TUNNEL.ceil - 3.7) - 0.1)) { wall++; where = `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`; }
      if (F.tunnel && T.inCut(x, z) === false && T.inCut(b.x, b.z) && b.y < 0.5 && y < T.groundY(x, z) && !T.inTunnel(x, z, 0)) { wall++; where = `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`; }
    }
    ok(low + high + wall === 0, `${name}：路面・天井・壁に入らない`, `${n} コマ、路面から最小 ${minG.toFixed(2)}m、天井まで最小 ${minC > 8 ? '（天井なし）' : minC.toFixed(2) + 'm'}${low + high + wall ? `、路面 ${low}・天井 ${high}・壁 ${wall}（${where}）` : ''}`);
  }
}

console.log(bad ? `NG ${bad} 件` : 'OK');
process.exit(bad ? 1 : 0);
void WATER_Y;
