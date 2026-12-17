// アーケード寄りの車両物理。前後速度と横速度を分け、横はタイヤのグリップで打ち消す。
// 普段はグリップして素直に曲がり、「高速で大きく切ったとき」「ニトロ中」「サイドブレーキ」だけドリフトする。
import { clamp, damp } from '../util.js';

const smooth01 = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };

// ════════════════════════════════════════════════════════════════
//  操作感の調整用の数値（ここをいじると走りの感じが変わります）
//  ※ 速度は m/秒（× 3.6 で km/h）、角度はラジアン（0.1 ≒ 6 度）
//  ※ プレイヤーだけ変えたいときは src/config.js の PLAYER_PARAMS に同じ名前で書く
// ════════════════════════════════════════════════════════════════
export const HANDLING = {
  // ── ハンドル ──
  steerMax: 0.6, // 低速での最大の切れ角。大きいほど止まりかけのときに小回りがきく
  steerRate: 2.8, // ハンドルを切る速さ（1 秒あたり）。2.8 なら約 0.35 秒でフルに切れる。小さいほどじわっと切れる
  steerReturnRate: 6, // ハンドルを戻す速さ。大きいほど手を離したときにまっすぐへ早く戻る
  yawResponse: 9, // 車の向きがハンドルに追いつく速さ。大きいほどキビキビ、小さいほどおっとり

  // ── どれだけ曲がれるか（速度が上がるほど切れ角を自動で小さくする） ──
  steerGripRatio: 0.85, // ふだんの速度でフルに切ったとき、タイヤの限界の何割まで使うか。1 未満ならフルに切ってもすべらない
  highSpeedSteerRatio: 1.5, // 高速でフルに切ったときの割合。1 を超えた分だけタイヤが負けてドリフトになる。大きいほど高速でドリフトしやすい
  driftSpeedLow: 36, // この速度（約 130 km/h）から上で、上の割合が 0.85 → 1.5 へ増えはじめる
  driftSpeedHigh: 54, // この速度（約 195 km/h）で割合が最大になる。下げるともっと低い速度からドリフトしやすくなる

  // ── タイヤのグリップ ──
  gripLimit: 26, // タイヤが横に踏ん張れる限界（m/秒²、約 2.6G）。大きいほど高速でもすべらず曲がれる
  gripRate: 20, // 横すべりを打ち消す強さ。大きいほどレールに乗ったようにピタッと曲がる
  slideStartDeg: 9, // 車の向きと進む向きのずれがこの角度を超えると「すべり中」になる
  slideEndDeg: 4, // すべり中、ずれがこの角度まで戻ると再びグリップする
  slideMinSide: 3, // 横すべりの速さがこれ（m/秒）未満なら「すべり中」にしない（低速でのふらつき防止）
  slideGripScale: 0.6, // すべり中はグリップがこの割合に弱まる。小さいほど一度すべると長く流れる
  nitroGripScale: 0.72, // ニトロ中のグリップの割合。小さいほどニトロ中にドリフトしやすい
  recoverAssist: 2.2, // すべり中にハンドルを戻したとき、車の向きを進む方向へ寄せる強さ。大きいほど立て直しが楽

  // ── サイドブレーキ（Shift） ──
  handbrakeGripLimit: 7, // サイドブレーキ中の横グリップの限界。小さいほど大きく流れる
  handbrakeGripRate: 1.5,
  handbrakeDecel: 7, // サイドブレーキでの減速

  wheelBase: 2.7, // 前輪と後輪の距離（m）。ふつうは変えない
};

const DEFAULTS = {
  maxSpeed: 60,
  nitroSpeed: 80,
  accel: 16,
  nitroAccel: 1.7,
  brake: 34,
  reverseAccel: 10,
  reverseSpeed: 14,
  drag: 0.03,
  coast: 0.22,
  mass: 1,
  ...HANDLING,
};

export class CarBody {
  constructor(params = {}) {
    this.p = { ...DEFAULTS, ...params };
    this.mass = this.p.mass;
    this.halfW = 0.98;
    this.halfL = 2.25;
    this.reset(0, 0, 0);
  }

  reset(x, z, heading) {
    this.x = x; this.z = z; this.heading = heading;
    this.vx = 0; this.vz = 0; this.yawRate = 0;
    this.wheelAngle = 0; this.wheelSpin = 0;
    this.vF = 0; this.vL = 0; this.slip = 0; this.accelLong = 0;
    this.throttle = 0; this.braking = false;
    this.steerIn = 0; this.sliding = false; this.slipAngle = 0;
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  step(dt, input) {
    const p = this.p;
    const h = this.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const lx = Math.cos(h), lz = -Math.sin(h);
    let vF = this.vx * fx + this.vz * fz;
    let vL = this.vx * lx + this.vz * lz;
    const vF0 = vF;
    const boost = input.boost || 1;
    const maxV = input.nitro ? p.nitroSpeed : p.maxSpeed * boost;
    const thr = input.throttle || 0;
    let accel = 0;
    this.braking = false;
    if (thr > 0) {
      if (vF < -1) { accel = p.brake * thr; this.braking = true; }
      else {
        const r = clamp(vF / maxV, 0, 1.3);
        accel = p.accel * thr * (1 - r * r) * (input.nitro ? p.nitroAccel : 1) * (boost > 1 ? 1.4 : 1);
        if (vF > maxV) accel = -(vF - maxV) * 1.5;
      }
    } else if (thr < 0) {
      if (vF > 1) { accel = p.brake * thr; this.braking = true; }
      else {
        accel = p.reverseAccel * thr;
        if (vF < -p.reverseSpeed) accel = 0;
      }
    }
    vF += accel * dt;
    vF -= vF * (p.drag + (thr === 0 ? p.coast * 0.15 : 0)) * dt;
    if (thr === 0 && Math.abs(vF) < 2) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 3 * dt);

    // ── ステアリング ──
    // 入力をなめらかに追従させる（キーを押しても一瞬で最大にはならない。戻すときは速め）
    const raw = clamp(input.steer || 0, -1, 1);
    const returning = Math.abs(raw) < Math.abs(this.steerIn) || raw * this.steerIn < 0;
    const rate = (returning ? p.steerReturnRate : p.steerRate) * dt;
    this.steerIn += clamp(raw - this.steerIn, -rate, rate);
    // 速度が上がるほど最大舵角を小さくする：「フルに切ったときの横G」が決まった値になるように角度を逆算
    const absF = Math.abs(vF);
    const hi = smooth01((absF - p.driftSpeedLow) / Math.max(1, p.driftSpeedHigh - p.driftSpeedLow));
    const fullLockG = p.gripLimit * (p.steerGripRatio + (p.highSpeedSteerRatio - p.steerGripRatio) * hi);
    const maxSteer = Math.min(p.steerMax, Math.atan((p.wheelBase * fullLockG) / Math.max(absF * absF, 1)));
    this.wheelAngle = -this.steerIn * maxSteer;
    let targetYaw = (vF * Math.tan(this.wheelAngle)) / p.wheelBase;
    if (input.handbrake) targetYaw *= 1.45;
    // スライド中にハンドルを戻すと、車の向きを進行方向へ寄せて自然に立て直す
    const slipAng = Math.atan2(vL, Math.max(absF, 1));
    if (this.sliding && vF > 3 && !input.handbrake) targetYaw += p.recoverAssist * slipAng * (1 - Math.abs(this.steerIn));
    this.yawRate = damp(this.yawRate, targetYaw, p.yawResponse, dt);
    this.heading += this.yawRate * dt;

    // ── タイヤのグリップ（横すべりを打ち消す） ──
    // 打ち消せる量には上限（横Gの限界）がある。上限を超えるとすべり始め、すべりが大きい間は上限が下がる＝ドリフト
    let limit = p.gripLimit * (input.nitro ? p.nitroGripScale : 1);
    if (this.sliding) limit *= p.slideGripScale;
    let rateG = p.gripRate;
    if (input.handbrake) {
      limit = p.handbrakeGripLimit;
      rateG = p.handbrakeGripRate;
      vF -= Math.sign(vF) * Math.min(Math.abs(vF), p.handbrakeDecel * dt);
    }
    const want = vL * (1 - Math.exp(-rateG * dt));
    const cap = limit * dt;
    vL -= clamp(want, -cap, cap);
    // スライド判定（ヒステリシス付き：大きくずれたら「すべり中」、十分戻ったら「グリップ」）
    const slipDeg = Math.abs(Math.atan2(vL, Math.max(absF, 1))) * 57.2958;
    if (!this.sliding && slipDeg > p.slideStartDeg && Math.abs(vL) > p.slideMinSide) this.sliding = true;
    else if (this.sliding && (slipDeg < p.slideEndDeg || absF < 4)) this.sliding = false;
    this.slipAngle = slipDeg;

    this.slip = Math.abs(vL) + (this.braking && absF > 16 ? 4 : 0) + (input.handbrake && absF > 8 ? 4 : 0)
      + (thr > 0.5 && absF < 9 && !input.handbrake ? 2.5 : 0);
    this.vF = vF; this.vL = vL;
    this.accelLong = (vF - vF0) / Math.max(dt, 1e-4);
    this.throttle = thr;

    this.vx = fx * vF + lx * vL;
    this.vz = fz * vF + lz * vL;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.wheelSpin += (vF * dt) / 0.36;
  }
}
