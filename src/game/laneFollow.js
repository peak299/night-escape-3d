// 道路のつながり（map.js の辺と点）に沿って車線を走るための道案内。一般車と、自動運転（テスト用）が使う。
// 今いる辺の車線の少し先を「目標の点」として返し、辺の終わりが近づいたら次の辺を選ぶ（一方通行のロータリーは向きを守る）。
import { getMap } from '../world/map.js';
import { wrapAngle } from '../util.js';

export class LaneFollower {
  constructor() { this.map = getMap(); this.e = null; }

  // s: map.snapToLane の結果
  reset(s) {
    const m = this.map;
    this.e = m.edges[s.edge];
    this.dir = s.dir;
    const ls = m.lanes(this.e);
    this.laneI = Math.max(0, ls.indexOf(s.lane));
    this.next = null;
  }

  lane(e) { const ls = this.map.lanes(e); return ls[Math.min(this.laneI, ls.length - 1)]; }
  endNode() { return this.dir > 0 ? this.e.b : this.e.a; }

  // 次に進む辺を選ぶ（まっすぐを好む。U ターンはほかに道が無いときだけ）
  chooseNext(rng, preferTurn = 0) {
    const m = this.map, N = this.endNode();
    const fx = this.e.dx * this.dir, fz = this.e.dz * this.dir;
    const cands = [];
    for (const id of m.nodes[N].edges) {
      const e = m.edges[id];
      if (e === this.e) continue;
      if (e.oneWay && e.a !== N) continue;
      const dir = e.a === N ? 1 : -1;
      const dot = e.dx * dir * fx + e.dz * dir * fz;
      if (dot < -0.6) continue;
      const w = dot > 0.9 ? 3 - preferTurn * 2.5 : 1 + preferTurn;
      cands.push({ e, dir, w: Math.max(0.1, w) });
    }
    if (!cands.length) { this.next = { e: this.e, dir: -this.dir }; return; }
    let sum = 0; for (const c of cands) sum += c.w;
    let k = rng() * sum;
    for (const c of cands) { k -= c.w; if (k <= 0) { this.next = c; return; } }
    this.next = cands[cands.length - 1];
  }

  // 位置 (x, z) から、look m 先の車線上の点。turn = 次の辺への曲がり角（ラジアン）、remaining = 辺の終わりまでの距離
  target(x, z, look = 12, rng = Math.random, preferTurn = 0) {
    const m = this.map;
    let e = this.e;
    let A = m.nodes[e.a];
    let t = (x - A.x) * e.dx + (z - A.z) * e.dz;
    let along = this.dir > 0 ? t : e.len - t;
    // 辺の終わりを過ぎたら次の辺へ
    if (e.len - along < 1.5) {
      if (!this.next) this.chooseNext(rng, preferTurn);
      this.e = this.next.e; this.dir = this.next.dir; this.next = null;
      e = this.e; A = m.nodes[e.a];
      t = (x - A.x) * e.dx + (z - A.z) * e.dz;
      along = this.dir > 0 ? t : e.len - t;
    }
    let remaining = e.len - along;
    if (remaining < look + 8 && !this.next) this.chooseNext(rng, preferTurn);
    // 交差点の内側を回って、もう次の道に入っている（辺の終わりの線を通らずに曲がり終えた）→ 次の辺へ進める。
    // これが無いと、通り過ぎた交差点を目標にし続けて、その場で回って壁に当たって止まる
    if (this.next && this.next.e !== e && remaining < 14) {
      const n = this.next, N = m.nodes[this.endNode()];
      const nx = n.e.dx * n.dir, nz = n.e.dz * n.dir;
      const p = (x - N.x) * nx + (z - N.z) * nz, side = Math.abs((x - N.x) * nz - (z - N.z) * nx);
      if (p > 5 && side < n.e.width / 2 && nx * e.dx * this.dir + nz * e.dz * this.dir < 0.9) {
        this.e = n.e; this.dir = n.dir; this.next = null;
        e = this.e;
        along = Math.max(0, p);
        remaining = e.len - along;
        if (remaining < look + 8) this.chooseNext(rng, preferTurn);
      }
    }
    let p;
    if (remaining > look) {
      const tt = this.dir > 0 ? along + look : e.len - along - look;
      p = m.lanePoint(e, tt, this.dir, this.lane(e));
    } else {
      const n = this.next;
      const rest = look - remaining;
      const tt = n.dir > 0 ? Math.min(n.e.len, rest) : Math.max(0, n.e.len - rest);
      p = m.lanePoint(n.e, tt, n.dir, this.lane(n.e));
    }
    let turn = 0;
    if (this.next) turn = wrapAngle(Math.atan2(this.next.e.dx * this.next.dir, this.next.e.dz * this.next.dir) - Math.atan2(e.dx * this.dir, e.dz * this.dir));
    return { x: p.x, z: p.z, remaining, turn };
  }
}
