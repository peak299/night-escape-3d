// 警察車両の AI：追跡・先回り・体当たり・道路に沿った経路選択
// 経路：目標が見通せれば直行。見通せなければ、道路のつながり（map.js）で目標までの道のりを求め、
//       「見通せる交差点」のうち「そこまでの距離 + そこから目標までの道のり」が最小のものを経由点にする。
// 2026-12-18（追跡の迫力）：
//  ・役割：chase（後ろから追う・体当たり）／flank（横に並んで横から体当たり）／intercept（道の先へ回り込み、正面で道をふさぐ＝挟み撃ち）
//  ・見つかっているか：どれかの警察から見える（近い、または見通せる）間は「追跡中」。見えなくなって少したつと
//    「見失った」になり、最後に見た場所の周りを探す。離れたまま見つからない時間が続くと逃げ切り（evade が 1 になる）。
//  ・検問：ときどき道の先に、パトカー 2〜3 台を道を横切る向きに止めておく。通り過ぎると追跡に加わる。
//  ・高さ（5 段階目）：経路・見通し・検問・距離はすべて、同じ高さの面で考える。高架の上と下、トンネルの中と丘の上は別の道。
//  ・路地は道路のつながりに入っていないので、警察は路地へは経路を引かない（プレイヤーの逃げ道。前のまま）。
import * as THREE from 'three';
import { POLICE_BASE } from '../config.js';
import { getMap } from '../world/map.js';
import { CarBody } from '../vehicles/carBody.js';
import { createCarModel, syncCarModel } from '../vehicles/carModel.js';
import { lineClear, sightClear, solidAt, snapToLane, resolveBuildings } from './collision.js';
import { groundCar, placeCar, airInput, sameLevel, layerGap } from './ground.js';
import { clamp, wrapAngle, rand } from '../util.js';

// ── パトランプの実ライト（周りのビルの壁と路面に映る赤・青）の調整用の数値 ──
// カメラのすぐ近くで強く光らせると、真下の路面と車体だけが極端に明るくなり、にじみ（ブルーム）で画面全体が赤や白に飛ぶ。
// そこで、カメラに近いほどライトを高く上げて弱め（10m ほど離れた壁の明るさはほぼ変わらない）、近い車が何台いても合計が増えすぎないようにする。
const BEACON = {
  power: 60, powerNear: 70, // 強さ：遠いとき／カメラから 60m 以内で足す分
  y: 3.0, yNear: 4.2, // 高さ（m）／カメラのすぐ近くで足す高さ
  closeFrom: 18, closeTo: 5, // カメラからの距離がこの間で、少しずつ「すぐ近く」の扱いになる（m）
  closeDim: 0.5, // すぐ近くで弱める割合
  crowd: 0.8, // すぐ近くに何台もいるとき、1 台あたりを弱める強さ
  roofGap: 1.6, roofDim: 0.45, // トンネルの中・高架の下：天井から離す距離（m）／強さの割合（狭くて光がこもるため）
};

// ── 見える距離（m） ──
const SIGHT = {
  near: 48, far: 175, // 近ければ必ず見える／見通しがあれば見える
  tunnel: 90, tunnelMix: 60, // 両方がトンネルの中／片方だけがトンネルの中（暗くて見えにくい）
};
const BLOCK_GRADE = 0.05; // これより急な坂には検問を置かない（傾きの割合）

class Unit {
  constructor(scene) {
    this.body = new CarBody({ ...POLICE_BASE });
    this.baseMass = this.body.mass;
    this.model = createCarModel({ type: 'sedan', role: 'police' });
    scene.add(this.model.group);
    this.active = false;
    this.model.group.visible = false;
    this.contact = {};
  }
}

export class PoliceManager {
  constructor(scene) {
    this.scene = scene;
    this.pool = [];
    for (let i = 0; i < 13; i++) this.pool.push(new Unit(scene));
    this.units = [];
    this.spawnTimer = 0;
    // 近くの警察車両に割り当てる実ライト（数を固定してシェーダー再コンパイルを防ぐ）。周りのビルの壁に赤・青が映る
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xff0000, 0, 44, 1.5);
      scene.add(l);
      this.lights.push(l);
    }
    this.time = 0;
    this.events = [];
    this.lastSeen = { x: 0, z: 0 };
  }

  reset() {
    for (const u of this.units) { u.active = false; u.model.group.visible = false; u.parked = false; u.body.mass = u.baseMass; }
    this.units = [];
    this.spawnTimer = 1.5;
    for (const l of this.lights) l.intensity = 0;
    this.known = true; // 警察がプレイヤーの居場所を知っているか
    this.seen = false; // 今この瞬間に見えているか
    this.engaged = false; // 一度でも見つかったか（逃げ切りの判定はここから）
    this.unseenT = 0;
    this.lostShown = false;
    this.evade = 0; // 逃げ切りのゲージ（1 で逃げ切り）
    this.blockT = 22; // 次の検問までの時間（手配レベル 2 から）
    this.cutT = 10; // 次に「前へ回り込む車」を作るまでの時間
    this.roadblock = null;
    this.events.length = 0;
    this.field = null; this.fieldAhead = null; this.ahead = null;
  }

  spawn(player, diff, near = false, forceAhead = false) {
    const u = this.pool.find((p) => !p.active);
    if (!u) return null;
    for (let tries = 0; tries < 30; tries++) {
      const ahead = !near && (forceAhead || Math.random() < diff.aheadChance);
      // 先回り：プレイヤーの進行方向の先（正面または横道）に出現
      const base = ahead ? Math.atan2(player.vx, player.vz) || player.heading : player.heading + Math.PI;
      const ang = base + (ahead ? rand(-0.9, 0.9) : rand(-1.3, 1.3));
      const dist = near ? rand(55, 80) : ahead ? rand(120, 170) + player.speed * 1.2 : rand(135, 185);
      const px = player.x + Math.sin(ang) * dist, pz = player.z + Math.cos(ang) * dist;
      const s = snapToLane(px, pz, player.x, player.z, Math.random, 'any');
      if (solidAt(s.x, s.z, 2.5, s.y)) continue;
      if (this.units.some((o) => Math.hypot(o.body.x - s.x, o.body.z - s.z) < 14)) continue;
      this.activate(u, s.x, s.z, s.heading, diff, s.y);
      const sp = diff.policeSpeed * 0.6;
      u.body.vx = Math.sin(s.heading) * sp; u.body.vz = Math.cos(s.heading) * sp;
      u.role = ahead ? 'intercept' : this.pickRole(diff);
      return u;
    }
    return null;
  }

  activate(u, x, z, heading, diff, y = 0) {
    placeCar(u.body, x, z, heading, y);
    u.body.mass = u.baseMass;
    u.body.p.maxSpeed = diff.policeSpeed;
    u.active = true;
    u.parked = false;
    u.model.group.visible = true;
    u.wp = { x, z }; u.direct = true;
    u.replan = 0; u.stuck = 0; u.reverse = 0; u.fwd = 0; u.revBlock = 0; u.ram = 0; u.ramCd = rand(1, 3); u.ramKind = ''; u.avOff = 0; u.avT = 0; u.avSign = 1;
    u.farT = 0; u.behindT = 0; u.nearMissCd = 0; u.minDist = 999; u.losT = 0; u.los = false;
    u.searchT = 0; u.sx = x; u.sz = z; u.blocking = false; u.role = 'chase';
    u.crashCd = 0; u.hitPlayer = false; u.tracking = false; // 前の出番の記録を持ちこさない
    u.lightPhase = Math.random();
    this.units.push(u);
    syncCarModel(u.model, u.body, 0.016);
  }

  // 役割を選ぶ：横から体当たりする車は多くて 2 台（追手の強さで出やすさが変わる）
  pickRole(diff) {
    const flank = this.units.filter((o) => o.role === 'flank').length;
    if (flank < (diff.d > 0.2 ? 2 : 1) && Math.random() < diff.flankChance) return 'flank';
    return 'chase';
  }

  despawn(u) {
    u.active = false;
    u.parked = false;
    u.body.mass = u.baseMass;
    u.model.group.visible = false;
    this.units.splice(this.units.indexOf(u), 1);
    if (this.roadblock) {
      this.roadblock.units = this.roadblock.units.filter((o) => o !== u);
      if (!this.roadblock.units.length) this.roadblock = null;
    }
  }

  // ty：目標の高さ。まっすぐ行けるのは、路面をたどって同じ高さに着けるときだけ（高架の下から真上へは向かわず、坂道へ回る）
  plan(u, tx, tz, field, ty = 0) {
    const b = u.body;
    if (lineClear(b.x, b.z, tx, tz, 1.4, 2, b.y, ty)) return { x: tx, z: tz, direct: true };
    const map = getMap();
    // 高架の手すり・トンネルの壁に張り付いた車は、壁から 1m しか離れていない。上の余裕（1.4m）では「行けない」になり、
    // 交差点の間を行き来して捕まえに来ないので、近くなら余裕を減らして調べ直す
    if (map.zoneAt(tx, tz) && Math.hypot(tx - b.x, tz - b.z) < 60 && lineClear(b.x, b.z, tx, tz, 0.4, 1.5, b.y, ty)) return { x: tx, z: tz, direct: true };
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    const cands = [];
    for (const n of map.nodesNear(b.x, b.z, 2)) {
      const dx = n.x - b.x, dz = n.z - b.z;
      const dn = Math.hypot(dx, dz);
      if (dn < 7 || dn > 175) continue;
      const facing = (dx * fx + dz * fz) / dn; // 1: 前方
      cands.push({ n, cost: dn + (field ? field[n.id] : Math.hypot(tx - n.x, tz - n.z)) + (1 - facing) * 18 });
    }
    cands.sort((p, q) => p.cost - q.cost);
    for (const c of cands) if (lineClear(b.x, b.z, c.n.x, c.n.z, 1.4, 2, b.y, c.n.y)) return { x: c.n.x, z: c.n.z, direct: false, turn: field ? this.turnAt(b, c.n, field) : 0 };
    // どの交差点も見通せない：目標が別の高さなら、いちばん安い交差点へ（真上・真下の目標へ向かって壁を押し続けない）
    if (cands.length && Math.abs(ty - (b.y || 0)) > 3) { const n = cands[0].n; return { x: n.x, z: n.z, direct: false }; }
    return { x: tx, z: tz, direct: true };
  }

  // 次の交差点 n で、目標への道のりがいちばん短い道へ進むときの曲がり角（ラジアン、0 = まっすぐ）
  turnAt(b, n, field) {
    const map = getMap();
    let best = Infinity, a = 0;
    for (const id of n.edges) {
      const e = map.edges[id];
      if (e.oneWay && e.a !== n.id) continue;
      const d = e.a === n.id ? 1 : -1, c = e.len + field[d > 0 ? e.b : e.a];
      if (c < best) { best = c; a = Math.atan2(e.dx * d, e.dz * d); }
    }
    return best < Infinity ? Math.abs(wrapAngle(a - Math.atan2(n.x - b.x, n.z - b.z))) : 0;
  }

  // 開けた場所の中（か、すぐ手前）にいるときの障害物よけ：向き desired の先 L m がふさがっていれば、空いている向きへずらす
  avoid(u, dt, desired) {
    const b = u.body, map = getMap();
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    if (map.areaAt(b.x, b.z) < 0 && map.areaAt(b.x + fx * 16, b.z + fz * 16) < 0) { u.avOff = 0; return desired; }
    u.avT = (u.avT || 0) - dt;
    if (u.avT <= 0) {
      u.avT = 0.12;
      const L = clamp(Math.abs(b.vF) * 0.8 + 9, 10, 26);
      const clear = (off) => { const h = desired + off; return lineClear(b.x, b.z, b.x + Math.sin(h) * L, b.z + Math.cos(h) * L, 1.5, 1.5, b.y); };
      let pick = 0;
      if (!clear(0)) {
        const s0 = u.avSign || 1; // 前回選んだ側を優先して、左右にふらつかない
        pick = null;
        for (const k of [0.3, 0.6, 0.9, 1.25, 1.6]) {
          if (clear(s0 * k)) { pick = s0 * k; break; }
          if (clear(-s0 * k)) { pick = -s0 * k; u.avSign = -s0; break; }
        }
        if (pick === null) pick = s0 * 1.6;
      }
      u.avOff = pick;
    }
    return desired + (u.avOff || 0);
  }

  // 道路のつながりに沿って、(x, z) から速度の向きへ D m 先の道路の中心の点（交差点ではいちばんまっすぐな道を選ぶ）
  roadAhead(x, z, vx, vz, D, y) {
    const m = getMap();
    const q = m.nearestEdge(x, z, 4, y);
    if (!q) return null;
    let e = q.e;
    let dir = vx * e.dx + vz * e.dz >= 0 ? 1 : -1;
    if (e.oneWay) dir = 1;
    let along = dir > 0 ? q.t : e.len - q.t;
    let rest = D;
    for (let k = 0; k < 14; k++) {
      const left = e.len - along;
      if (rest <= left) {
        const t = dir > 0 ? along + rest : e.len - along - rest;
        const A = m.nodes[e.a];
        return { x: A.x + e.dx * t, z: A.z + e.dz * t, y: m.edgeY(e, t), dx: e.dx * dir, dz: e.dz * dir, e, t };
      }
      rest -= left;
      const N = dir > 0 ? e.b : e.a;
      const fx = e.dx * dir, fz = e.dz * dir;
      let best = null, bd = -2;
      for (const id of m.nodes[N].edges) {
        const e2 = m.edges[id];
        if (e2 === e || (e2.oneWay && e2.a !== N)) continue;
        const d2 = e2.a === N ? 1 : -1;
        const dot = e2.dx * d2 * fx + e2.dz * d2 * fz;
        if (dot > bd) { bd = dot; best = { e: e2, dir: d2 }; }
      }
      if (!best || bd < -0.3) return null;
      e = best.e; dir = best.dir; along = 0;
    }
    return null;
  }

  // 検問：道の先（140〜230m）の、交差点から離れた直線の途中に、パトカーを道を横切る向きに止める
  tryRoadblock(P, diff) {
    if (P.speed < 18) return false;
    for (const D of [175, 205, 150, 230]) {
      const r = this.roadAhead(P.x, P.z, P.vx, P.vz, D, P.y);
      if (!r || r.e.oneWay || r.e.kind === 'ring') continue;
      // 坂・橋・トンネル（切り通しも）には置かない（高架の上の平らな所には置く）
      const T = getMap().terrain;
      if (r.e.lv < 0 || T.inRiver(r.x, r.z) || T.inCut(r.x, r.z)) continue;
      if (!r.e.flat) {
        const m = getMap(), g = (s) => Math.abs(m.edgeY(r.e, clamp(r.t + s, 0, r.e.len)) - r.y);
        if (Math.max(g(-8), g(8)) / 8 > BLOCK_GRADE) continue;
      }
      if (r.t < 16 || r.e.len - r.t < 16) continue; // 交差点のすぐそばは避ける
      const w = r.e.width;
      const nx = -r.dz, nz = r.dx; // 道を横切る向き
      const n = diff.heat >= 4 && w < 21 && !r.e.lv ? 3 : 2;
      // 高架は幅がせまく横道も無いので、まん中に 1 台通れるすき間を必ず残す
      const offs = r.e.lv ? [-(w / 2 - 2.6), w / 2 - 2.6] : n === 2 ? [-w * 0.26, w * 0.26] : [-w * 0.33, 0, w * 0.33];
      const spots = offs.map((o) => ({ x: r.x + nx * o, z: r.z + nz * o }));
      if (spots.some((s) => solidAt(s.x, s.z, 2, r.y))) continue;
      if (Math.hypot(r.x - P.x, r.z - P.z) < 110) continue;
      // 空きが足りなければ、後ろに離れている車から片付ける（検問のぶん台数が増えすぎないように）
      const limit = diff.policeCount + 1;
      const fwdX = Math.sin(P.heading), fwdZ = Math.cos(P.heading);
      const behindFar = this.units.filter((o) => !o.parked).sort((a, b) =>
        ((a.body.x - P.x) * fwdX + (a.body.z - P.z) * fwdZ) - ((b.body.x - P.x) * fwdX + (b.body.z - P.z) * fwdZ));
      while ((this.units.length + n > limit || this.pool.filter((p) => !p.active).length < n) && behindFar.length) this.despawn(behindFar.shift());
      if (this.pool.filter((p) => !p.active).length < n) return false;
      const rb = { x: r.x, y: r.y, z: r.z, dx: r.dx, dz: r.dz, w, units: [], side: 1, t: 0, hit: false };
      for (const s of spots) {
        const u = this.pool.find((p) => !p.active);
        const h = Math.atan2(nx, nz) + rand(-0.35, 0.35) + (Math.random() < 0.5 ? Math.PI : 0);
        this.activate(u, s.x, s.z, h, diff, r.y);
        u.parked = true;
        u.body.mass = 3.2; // 止まっている車は重い（ぶつかるとこちらが弾かれる）
        u.role = 'chase';
        rb.units.push(u);
      }
      // プレイヤーがどちら側から来るか（道の向きに沿った位置の符号）
      rb.side = Math.sign((P.x - r.x) * r.dx + (P.z - r.z) * r.dz) || -1;
      this.roadblock = rb;
      this.events.push({ type: 'roadblock' });
      return true;
    }
    return false;
  }

  updateRoadblock(dt, P) {
    const rb = this.roadblock;
    if (!rb) return;
    rb.t += dt;
    const lon = (P.x - rb.x) * rb.dx + (P.z - rb.z) * rb.dz;
    const lat = (P.x - rb.x) * -rb.dz + (P.z - rb.z) * rb.dx;
    for (const u of rb.units) if (u.hitPlayer) rb.hit = true;
    // 検問の線を越えた（車の間・横をすり抜けた）
    if (Math.sign(lon) === -rb.side && Math.abs(lon) < 12 && !rb.crossed) {
      rb.crossed = true;
      if (Math.abs(lat) < rb.w / 2 + 4 && Math.abs(P.y - rb.y) < 3) this.events.push({ type: 'roadblockRun', clean: !rb.hit });
    }
    const d = Math.hypot(P.x - rb.x, P.z - rb.z);
    // 通り過ぎて離れたら、止めていた車も追跡に加わる。放っておかれたら片付ける
    if ((rb.crossed && d > 22) || rb.t > 32 || (d > 260 && rb.t > 6)) {
      for (const u of rb.units) { u.parked = false; u.body.mass = u.baseMass; u.reverse = 0.6; }
      if (d > 260) for (const u of [...rb.units]) this.despawn(u);
      this.roadblock = null;
    }
  }

  // 警察 u が、(x, z) の高さ y の車に手が届くか：同じ高さにいて、間に手すりや壁が無い（壁を調べるのは高さのある場所だけ）
  reaches(u, x, z, y) {
    const b = u.body;
    if (Math.abs((b.y || 0) - y) > 2.2) return false;
    return !getMap().zoneAt(x, z) || Math.hypot(b.x - x, b.z - z) > 14 || lineClear(b.x, b.z, x, z, 0.2, 0.7, b.y, y);
  }

  // 手が届く警察だけを数える（y：高さ）
  countNear(x, z, r, y = 0) {
    let n = 0;
    for (const u of this.units) if (Math.hypot(u.body.x - x, u.body.z - z) < r && this.reaches(u, x, z, y)) n++;
    return n;
  }

  // 警察 b からプレイヤー P が見えるか（d：水平の距離、near：近ければ見通しを調べずに見える距離）
  // トンネルの中は暗いので、見える距離が短い
  sees(b, P, d) {
    const T = getMap().terrain;
    const tb = T.inTunnel(b.x, b.z, b.y), tp = T.inTunnel(P.x, P.z, P.y);
    if (tb !== tp) return d < SIGHT.tunnelMix && sightClear(b.x, b.y, b.z, P.x, P.y, P.z);
    return d < (tb ? SIGHT.tunnel : SIGHT.far) && sightClear(b.x, b.y, b.z, P.x, P.y, P.z);
  }

  update(dt, player, diff, onContact) {
    this.time += dt;
    const P = player.body;
    const map = getMap();
    // ── 見つかっているか（近い／見通せる） ──
    let seen = false, nearest = Infinity;
    for (const u of this.units) {
      const d = Math.hypot(P.x - u.body.x, P.z - u.body.z);
      u.dist = d;
      nearest = Math.min(nearest, d + layerGap(u.body, P)); // 別の階の警察は、そのぶん遠いとみなす
      // 近ければ見える。ただし高さが違う・トンネルの中と外のときは、近くても見通しを調べる
      if (d < SIGHT.near && Math.abs(u.body.y - P.y) < 3 && (u.body.path || null) === (P.path || null)) { seen = true; u.los = true; continue; }
      if (d > SIGHT.far) { u.los = false; continue; }
      u.losT -= dt;
      if (u.losT <= 0) { u.losT = 0.12 + Math.random() * 0.05; u.los = this.sees(u.body, P, d); }
      if (u.los) seen = true;
    }
    this.seen = seen;
    this.nearestDist = nearest;
    if (seen) {
      // 「見失った」と知らせたあとに見つかったときだけ「見つかった」と知らせる（表示がちらつかないように）
      if (this.lostShown) { this.events.push({ type: 'spotted' }); this.lostShown = false; }
      this.known = true; this.engaged = true; this.unseenT = 0;
      this.lastSeen.x = P.x; this.lastSeen.z = P.z; this.lastSeen.y = P.y;
      this.evade = Math.max(0, this.evade - dt * 0.6);
    } else {
      this.unseenT += dt;
      if (this.known) {
        // 見えなくなってから少しの間は、まだ追いかけられる（勢いで追う）
        this.lastSeen.x = P.x + P.vx * 0.9; this.lastSeen.z = P.z + P.vz * 0.9; this.lastSeen.y = P.y;
        if (this.unseenT > 1.4) this.known = false;
      }
      if (this.engaged && !this.lostShown && this.unseenT > 3) { this.lostShown = true; this.events.push({ type: 'lost' }); }
      // 逃げ切り：離れたまま見つからない時間が続く
      if (this.engaged && diff.canEvade && nearest > diff.evadeDist) this.evade = Math.min(1, this.evade + dt / diff.evadeTime);
    }
    const known = this.known;

    // ── 台数の管理（見失っている間は増やさない） ──
    this.spawnTimer -= dt;
    if (known && this.units.length < diff.policeCount && this.spawnTimer <= 0) {
      this.spawn(P, diff);
      this.spawnTimer = diff.spawnInterval;
    }
    // ── 検問 ──
    this.blockT -= dt;
    if (this.blockT <= 0) {
      this.blockT = 6;
      if (known && diff.heat >= 2 && !this.roadblock && this.tryRoadblock(P, diff)) this.blockT = rand(32, 50) / diff.chase;
    }
    this.updateRoadblock(dt, P);
    // 挟み撃ち：前へ回り込む車がいなければ、ときどき後ろに離れた車を 1 台、道の先へ回り込ませる（画面の外で）
    this.cutT -= dt;
    if (this.cutT <= 0) {
      this.cutT = rand(7, 11) / diff.chase;
      if (known && diff.heat >= 2 && P.speed > 15 && !this.units.some((o) => o.role === 'intercept')) {
        const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
        const far = this.units.filter((o) => !o.parked && o.dist > 85 && (o.body.x - P.x) * fx + (o.body.z - P.z) * fz < 0).sort((a, b) => b.dist - a.dist)[0];
        if (far) { this.despawn(far); const nu = this.spawn(P, diff, false, true); if (nu) nu.role = 'intercept'; }
      }
    }

    const lead = diff.lead;
    // 目標までの道のり（すべての交差点）を 0.3 秒ごとに計算し直す。見失っている間は最後に見た場所まで
    this.fieldT = (this.fieldT || 0) - dt;
    if (this.fieldT <= 0 || !this.field) {
      this.fieldT = 0.3;
      this.field = known ? map.distanceField(P.x, P.z, P.y) : map.distanceField(this.lastSeen.x, this.lastSeen.z, this.lastSeen.y);
      // 回り込み用：プレイヤーの道の先の点と、そこまでの道のり
      this.ahead = known && P.speed > 12 ? this.roadAhead(P.x, P.z, P.vx, P.vz, clamp(P.speed * 2.4, 45, 120), P.y) : null;
      this.fieldAhead = this.ahead ? map.distanceField(this.ahead.x, this.ahead.z, this.ahead.y) : null;
    }
    const pf = Math.hypot(P.vx, P.vz) > 3 ? Math.atan2(P.vx, P.vz) : P.heading; // プレイヤーの進む向き
    const fX = Math.sin(pf), fZ = Math.cos(pf), lX = Math.cos(pf), lZ = -Math.sin(pf);

    for (let k = this.units.length - 1; k >= 0; k--) {
      const u = this.units[k];
      const b = u.body;
      const d = u.dist;
      b.p.maxSpeed = diff.policeSpeed;
      // 検問の車は止まったまま（ぶつけられたら少し動く）
      if (u.parked) {
        b.step(dt, { throttle: 0, steer: 0, handbrake: true, nitro: false });
        resolveBuildings(b, u.contact, true);
        groundCar(b, dt, true);
        continue;
      }
      // 川に落ちた車は退場
      if (b.splash) { this.events.push({ type: 'splash', x: b.x, z: b.z, d }); this.despawn(u); continue; }
      // 遠すぎたら再配置
      if (d > 300) { this.despawn(u); continue; }
      const rx = b.x - P.x, rz = b.z - P.z;
      const lon = rx * fX + rz * fZ; // プレイヤーの前（+）・後ろ（-）
      const lat = rx * lX + rz * lZ; // プレイヤーの横
      // 大きく引き離されたら、前方へ回り込ませる（画面外で再配置）。見失っている間はしない
      const behind = lon < 0;
      if (known && d > 130 && behind) u.behindT += dt; else u.behindT = Math.max(0, u.behindT - dt);
      if (u.behindT > diff.leapTime) { this.despawn(u); this.spawn(P, diff, false, true); continue; }

      // ── 目標の点を役割で決める ──
      let tx, tz, ty = P.y, field = this.field, speedCap = Infinity;
      const level = sameLevel(b, P, 4); // 同じ高さにいるか（横に並ぶ・道をふさぐのは、このときだけ）
      u.blocking = false;
      if (!known) {
        // 見失った：最後に見た場所の周りを探す
        u.searchT -= dt;
        if (u.searchT <= 0) {
          u.searchT = rand(3, 5);
          const a = rand(0, Math.PI * 2), r = rand(0, 45);
          u.sx = this.lastSeen.x + Math.sin(a) * r; u.sz = this.lastSeen.z + Math.cos(a) * r;
        }
        tx = u.sx; tz = u.sz; ty = this.lastSeen.y || 0;
        speedCap = diff.policeSpeed * 0.7;
      } else {
        const l = d < 26 ? 0.12 : lead * clamp(d / 60, 0.25, 1);
        tx = P.x + P.vx * l; tz = P.z + P.vz * l;
        if (u.role === 'flank' && level && d < 42 && P.speed > 10) {
          // 横に並ぶ → 横から体当たり
          const side = Math.sign(lat) || 1;
          if (u.ram > 0 && u.ramKind === 'side') { tx = P.x + P.vx * 0.12; tz = P.z + P.vz * 0.12; }
          else {
            tx = P.x + lX * side * 4.3 + fX * (3 + P.speed * 0.3);
            tz = P.z + lZ * side * 4.3 + fZ * (3 + P.speed * 0.3);
            if (Math.abs(lon) < 5 && Math.abs(lat) < 9 && u.ramCd <= 0) { u.ram = 0.6; u.ramKind = 'side'; u.ramCd = 4 - diff.aggression * 1.5; }
          }
        } else if (u.role === 'intercept' && P.speed > 12) {
          if (lon < -12) u.role = 'chase'; // 追い越された → 後ろから追う
          else if (lon > 6 && d < 80 && level) {
            // 前に回り込めた：正面から道をふさぐ（後ろの車と挟み撃ち）
            tx = P.x; tz = P.z;
            speedCap = 20;
            u.blocking = d < 55;
          } else if (this.ahead) { tx = this.ahead.x; tz = this.ahead.z; ty = this.ahead.y; field = this.fieldAhead; }
        }
      }
      u.replan -= dt;
      if (u.replan <= 0) {
        u.replan = 0.2 + Math.random() * 0.12;
        const w = this.plan(u, tx, tz, field, map.zoneAt(tx, tz) ? map.terrain.heightAt(tx, tz, ty + 1) : 0); // 目標の点の高さ（少し先の坂の上など）
        u.wp = w; u.direct = w.direct; u.turn = w.turn || 0;
      }
      const wx = u.direct ? tx : u.wp.x, wz = u.direct ? tz : u.wp.z;
      let desired = Math.atan2(wx - b.x, wz - b.z);
      // 開けた場所（公園・広場・市場…）では、道路の線に沿わず直線で追うので、木・ベンチ・噴水をよける。
      // 進む向きの先がふさがっているときだけ、空いている向きへ少しずらす（道の上の動きは今までどおり）
      desired = this.avoid(u, dt, desired);
      const diffA = wrapAngle(desired - b.heading);
      let steer = clamp(-diffA * 2.4, -1, 1);
      let throttle = 1;
      const vF = b.vF;
      const dw = Math.hypot(wx - b.x, wz - b.z);
      if (Math.abs(diffA) > 0.8 && vF > 20) throttle = -0.7;
      else if (!u.direct && dw < 32 && vF > 24) throttle = -0.4;
      // 目標が別の高さ（高架の上など）：坂道へ回る曲がり角を通り過ぎて行ったり来たりしないよう、手前でしっかり減速する
      // 曲がっている途中も、加速すると道の幅に収まらないので速さを抑える
      if (known && !level && ((!u.direct && u.turn > 0.6 && dw < 44 && vF > 12 + dw * 0.22) || (Math.abs(diffA) > 0.6 && vF > 9))) throttle = -0.8;
      if (vF > speedCap) throttle = Math.min(throttle, -0.5);
      // 体当たり
      u.ramCd -= dt;
      let boost = 1;
      if (known && d > 110) boost = 1.25; // 画面外では追いつく
      if (u.role === 'flank' && known && lon < 2 && d < 60) boost = Math.max(boost, 1.3); // 横に並ぶために追いつく
      if (u.ram > 0) { u.ram -= dt; boost = u.ramKind === 'side' ? 1.25 : 1.32; throttle = 1; }
      else if (known && level && d < 32 && Math.abs(diffA) < 0.45 && u.ramCd <= 0 && Math.random() < diff.aggression * dt * 4) {
        u.ram = 1.3; u.ramCd = 4.5 - diff.aggression * 2; u.ramKind = 'rear';
      }
      // 正面で道をふさぐ：ブレーキをかけながら道を横切る向きへ
      if (u.blocking && u.ram <= 0) {
        const perp = pf + Math.PI / 2;
        const a1 = wrapAngle(perp - b.heading), a2 = wrapAngle(perp + Math.PI - b.heading);
        const a = Math.abs(a1) < Math.abs(a2) ? a1 : a2;
        steer = clamp(-a * 2.5, -1, 1);
        throttle = vF > 3 ? -1 : 0.15;
      }
      // 後ろ向きで低速 → バックで向きを変える
      u.fwd = Math.max(0, u.fwd - dt);
      if (!u.blocking && Math.abs(diffA) > 2.2 && Math.abs(vF) < 7 && u.reverse <= 0 && u.fwd <= 0) u.reverse = 0.9;
      // スタック検知
      if (!u.blocking && Math.abs(vF) < 2 && u.reverse <= 0) { u.stuck += dt; if (u.stuck > (u.fwd > 0 ? 0.5 : 1.0)) { u.reverse = 0.9; u.fwd = 0; u.stuck = 0; this.stuckEvents = (this.stuckEvents || 0) + 1; } }
      else u.stuck = Math.max(0, u.stuck - dt);
      if (u.reverse > 0) {
        u.reverse -= dt;
        throttle = -1;
        steer = clamp(diffA * 3, -1, 1);
        boost = 1;
        // 後ろが壁でつかえて下がれない：バックを繰り返して壁を押し続けないよう、しばらく前へ出ながら向きを変える
        u.revBlock = Math.abs(vF) < 1.2 ? u.revBlock + dt : 0;
        if (u.revBlock > 0.35) { u.reverse = 0; u.revBlock = 0; u.fwd = 1.1; }
      }
      b.step(dt, airInput(b, { throttle, steer, handbrake: false, nitro: false, boost }));
      resolveBuildings(b, u.contact, true);
      groundCar(b, dt, true);
      if (u.contact.impact > 6 && onContact) onContact(u.contact, 'police-wall', u);
      u.nearMissCd -= dt;
    }
  }

  sync(dt, camPos) {
    // 見た目とパトランプ
    const sorted = [];
    for (const u of this.units) {
      syncCarModel(u.model, u.body, dt);
      const t = this.time * 2.2 + u.lightPhase;
      const ph = t % 1;
      const strobe = Math.sin(this.time * 38) > -0.2 ? 1 : 0.15;
      const redOn = ph < 0.5 ? strobe : 0.06;
      const blueOn = ph >= 0.5 ? strobe : 0.06;
      u.model.lightbar.red.color.setRGB(4 * redOn, 0.02 * redOn, 0.03 * redOn);
      u.model.lightbar.blue.color.setRGB(0.02 * blueOn, 0.15 * blueOn, 3.2 * blueOn);
      u.redOn = redOn; u.blueOn = blueOn;
      // 高さのちがう車は、そのぶん遠いとみなす（高架の上の車の赤・青で、下の路面が光らないように）
      u.camDist = Math.hypot(u.body.x - camPos.x, u.body.z - camPos.z) + Math.max(0, Math.abs((u.body.y || 0) - (camPos.y - 2.6)) - 3) * 4;
      sorted.push(u);
    }
    sorted.sort((a, b) => a.camDist - b.camDist);
    this.byCam = sorted;
    // すぐ近くの度合い（0〜1）と、その合計
    const close = this.lights.map((_, i) => (sorted[i] ? clamp((BEACON.closeFrom - sorted[i].camDist) / (BEACON.closeFrom - BEACON.closeTo), 0, 1) : 0));
    const crowd = close.reduce((a, b) => a + b, 0);
    this.lights.forEach((l, i) => {
      const u = sorted[i];
      if (!u) { l.intensity = 0; return; }
      const c = close[i];
      let ly = (u.body.y || 0) + BEACON.y + BEACON.yNear * c, roof = 1;
      // トンネルの中・高架の下：高く上げた光が天井を突き抜けたり、天井だけを真っ白に照らしたりしないよう、天井から離して弱める
      const map = getMap();
      if (map.zoneAt(u.body.x, u.body.z)) { const top = map.terrain.ceilingAt(u.body.x, u.body.z, u.body.y) - BEACON.roofGap; if (top < Infinity) { ly = Math.min(ly, top); roof = BEACON.roofDim; } }
      l.position.set(u.body.x, ly, u.body.z);
      const red = u.redOn > u.blueOn;
      l.color.setRGB(red ? 1 : 0.1, red ? 0.05 : 0.25, red ? 0.05 : 1);
      // 近いほど強く：周りのビルの壁に赤・青がはっきり映る。ただしカメラのすぐ近くでは上の BEACON のとおり抑える
      const near = clamp(1 - u.camDist / 60, 0, 1);
      const dim = (1 - BEACON.closeDim * c) / (1 + BEACON.crowd * Math.max(0, crowd - c) * c);
      l.intensity = (BEACON.power + BEACON.powerNear * near) * dim * roof * Math.max(u.redOn, u.blueOn);
    });
  }

  // いちばん近い警察。y を渡すと、手が届く（同じ高さで、間に壁が無い）車だけ
  nearest(px, pz, y) {
    let best = null, bd = Infinity;
    for (const u of this.units) {
      const d = Math.hypot(u.body.x - px, u.body.z - pz);
      if (y !== undefined && !this.reaches(u, px, pz, y)) continue;
      if (d < bd) { bd = d; best = u; }
    }
    return { unit: best, dist: bd };
  }
}
