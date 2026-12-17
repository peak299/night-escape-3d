// アーケード寄りの車両物理。前後速度と横速度を分け、横はタイヤのグリップで打ち消す。
// 普段はグリップして素直に曲がり、「高速で大きく切ったとき」「ニトロ中」「サイドブレーキ」だけドリフトする。
// ドリフト中は別の曲がり方（DRIFT）に切り替わり、ハンドルで車の向き（すべり角）を作れる。切り替えは少しずつ混ぜるので、急に効きが変わらない。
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
  nitroGripScale: 0.72, // ニトロ中のグリップの割合。小さいほどニトロ中にドリフトしやすい
  recoverAssist: 2.2, // すべり始め（ドリフトに切り替わる途中）でハンドルを戻したとき、車の向きを進む方向へ寄せる強さ

  // ── サイドブレーキ（Shift） ──
  handbrakeGripLimit: 7, // サイドブレーキ中の横グリップの限界。小さいほど大きく流れる
  handbrakeGripRate: 1.5,
  handbrakeDecel: 7, // サイドブレーキでの減速

  wheelBase: 2.7, // 前輪と後輪の距離（m）。ふつうは変えない

  // ════════════════ ドリフト中の曲がり方 ════════════════
  // 考え方：ドリフト中は「ハンドルの切り具合 → 目標のすべり角」になる。
  //   曲がりたい方へフルに切る → すべり角が driftMaxSlipDeg まで深くなり、車の向きがその方へ回る
  //   ハンドルを戻す（まっすぐ）→ すべり角が 0 へ戻って立て直す
  //   反対へ切る（カウンター）→ もっと早く立て直す（そのまま切り続けると、ふつうのグリップ走行で反対へ曲がる）
  // ドリフト中も、タイヤが横に踏ん張る力（driftGripLimit）で進む向きそのものが曲がっていく。
  driftSteerMax: 0.3, // ドリフト中の最大の切れ角（約 17 度）。ふだんは高速ほど切れ角が小さく制限されるが、ドリフト中はここまでゆるめる
  driftMaxSlipDeg: 30, // フルに切ったときに目指すすべり角（度）。大きいほど深く横を向いたドリフトになる
  driftHardMaxSlipDeg: 35, // すべり角の絶対の上限（度）。これ以上は車の向きが回らない＝スピンしない
  driftSteerRate: 4, // 切り増したとき、すべり角が目標へ近づく速さ。大きいほどハンドルに対して車の向きがキビキビ回る
  driftRecoverRate: 3.5, // ハンドルを戻したとき、すべり角が 0 へ戻る速さ。大きいほど早く立て直す
  driftCounterBoost: 0.8, // カウンターを当てたとき、戻る速さを何割増しにするか（フルに当てて 1.8 倍）
  driftGripLimit: 36, // ドリフト中にタイヤが横に踏ん張る力（m/秒²）。大きいほどドリフトしながら進む向きが曲がる（＝小さく回れる）
  driftGripRate: 6, // ドリフト中に横すべりを打ち消す強さ。小さいほど横に流れる感じが残る
  driftSpeedKeep: 0.5, // ドリフト中、横に踏ん張ることで失う速さのうち何割を残すか。1 に近いほど速さを保ったまま流れる、0 だと大きく減速する
  driftArmSpeed: 25, // すべり始めた瞬間にこの速度（約 90 km/h）以上なら、ドリフトの曲がり方を使う（サイドブレーキなら速度に関係なく使う）
  driftFadeSpeedLow: 8, // ドリフト中に速度がこれ（約 30 km/h）まで落ちると、ふつうの曲がり方に戻りきる
  driftFadeSpeedHigh: 16, // この速度（約 58 km/h）以上なら、ドリフトの曲がり方をフルに使う
  driftBlendIn: 7, // ふつうの走り → ドリフトの曲がり方へ切り替わる速さ（1 秒あたり）。小さいほどゆっくり混ざる
  driftBlendOut: 5, // ドリフト → ふつうの走りへ戻る速さ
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
    this.drift = 0; // ドリフトの度合い（0 = ふつうの走り、1 = ドリフトの曲がり方）
    this.driftArmed = false; // 今のすべりが「自分で起こしたドリフト」か（ぶつかってすべったときは false）
    this.pathRate = 0; // 進む向きが曲がっている速さ（rad/秒、前のステップの値）
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  // 壁や車にぶつかったとき（collision.js から呼ぶ）。ぶつかって起きたすべりはドリフトの曲がり方にせず、ふつうのグリップで立て直す
  bump(impact) { if (impact > 2) this.driftArmed = false; }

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
    const gripSteer = Math.min(p.steerMax, Math.atan((p.wheelBase * fullLockG) / Math.max(absF * absF, 1)));
    // ドリフトの度合い：すべり中なら 1 へ、グリップに戻ったら 0 へ、少しずつ近づける（急に効きが変わらないように）
    const driftOn = this.sliding && this.driftArmed;
    const fade = smooth01((vF - p.driftFadeSpeedLow) / Math.max(1, p.driftFadeSpeedHigh - p.driftFadeSpeedLow));
    const dRate = driftOn ? p.driftBlendIn : p.driftBlendOut;
    this.drift += ((driftOn ? fade : 0) - this.drift) * (1 - Math.exp(-dRate * dt));
    const d = this.drift;
    // ドリフト中は切れ角の制限をゆるめる（見た目の前輪の角度にも反映）
    const maxSteer = gripSteer + (Math.max(gripSteer, p.driftSteerMax) - gripSteer) * d;
    this.wheelAngle = -this.steerIn * maxSteer;

    // ふつうの走りの向きの変わり方（前輪の角度から計算。今までと同じ）
    let gripYaw = (vF * Math.tan(-this.steerIn * gripSteer)) / p.wheelBase;
    if (input.handbrake) gripYaw *= 1.45;
    const slipAng = Math.atan2(vL, Math.max(absF, 1));
    // すべり始めにハンドルを戻すと、車の向きを進行方向へ寄せる
    if (this.sliding && vF > 3 && !input.handbrake) gripYaw += p.recoverAssist * slipAng * (1 - Math.abs(this.steerIn));

    // ドリフト中の向きの変わり方：ハンドルの切り具合から「目標のすべり角」を決め、そこへ向きを回す
    //   beta = 車の向きが進む向きより何ラジアン先に回っているか（ハンドルを切った方向が正）
    let targetYaw = gripYaw;
    const beta = -slipAng;
    if (d > 0.001) {
      const maxSlip = p.driftMaxSlipDeg / 57.2958;
      const steerDir = -this.steerIn; // 向きが回る方向で表したハンドル
      // すべっている向きへ切っている間だけ「深くする」。反対へ切る（カウンター）と目標は 0（まっすぐ）になり、
      // 切った量に応じて早く戻る。0 を通り越して反対向きのドリフトへ急に振られることはない
      const counter = steerDir * beta < 0 || !this.sliding;
      const betaWant = counter ? 0 : steerDir * maxSlip;
      const deepen = !counter && Math.abs(betaWant) > Math.abs(beta);
      const k = deepen ? p.driftSteerRate
        : p.driftRecoverRate * (1 + (steerDir * beta < 0 ? p.driftCounterBoost * Math.abs(steerDir) : 0));
      const driftYaw = this.pathRate + k * (betaWant - beta);
      targetYaw = gripYaw + (driftYaw - gripYaw) * d;
    }
    this.yawRate = damp(this.yawRate, targetYaw, p.yawResponse, dt);
    // スピン防止：すべり角が上限を超えているときは、それ以上深くなる方向へは向きを回さない（引き戻しは許す）
    if (vF > 5) {
      const hardMax = p.driftHardMaxSlipDeg / 57.2958;
      const grow = this.yawRate - this.pathRate; // 正ならすべり角（beta）が正の方向へ増える
      if (beta > hardMax && grow > 0) this.yawRate = this.pathRate - Math.min((beta - hardMax) * 4, 1);
      else if (beta < -hardMax && grow < 0) this.yawRate = this.pathRate + Math.min((-hardMax - beta) * 4, 1);
    }
    this.heading += this.yawRate * dt;

    // ── タイヤのグリップ（横すべりを打ち消す） ──
    // 打ち消せる量には上限（横Gの限界）がある。上限を超えるとすべり始める＝ドリフトの入り口
    // ドリフトの度合いに合わせて、ふつうのグリップとドリフト中のグリップ（driftGripLimit）を混ぜる
    const d2 = this.drift;
    let limit = p.gripLimit * (input.nitro ? p.nitroGripScale : 1);
    limit += (p.driftGripLimit - limit) * d2;
    let rateG = p.gripRate + (p.driftGripRate - p.gripRate) * d2;
    if (input.handbrake) {
      limit = p.handbrakeGripLimit;
      rateG = p.handbrakeGripRate;
      vF -= Math.sign(vF) * Math.min(Math.abs(vF), p.handbrakeDecel * dt);
    }
    const want = vL * (1 - Math.exp(-rateG * dt));
    const cap = limit * dt;
    const dvL = -clamp(want, -cap, cap);
    const spBefore = Math.hypot(vF, vL);
    vL += dvL;
    // ドリフト中は、横すべりを打ち消すときに失う速さの一部を残す（深いドリフトで急に遅くならないように）
    if (d2 > 0.001 && !input.handbrake && vF > 5) {
      const spAfter = Math.hypot(vF, vL);
      const keep = (spAfter + (spBefore - spAfter) * p.driftSpeedKeep * d2) / Math.max(spAfter, 1e-3);
      vF *= keep; vL *= keep;
    }
    // 横すべりが打ち消された分だけ、進む向きが曲がる（次のステップのドリフト計算に使う）
    this.pathRate = dvL / dt / Math.max(Math.hypot(vF, vL), 5);
    // スライド判定（ヒステリシス付き：大きくずれたら「すべり中」、十分戻ったら「グリップ」）
    const slipDeg = Math.abs(Math.atan2(vL, Math.max(absF, 1))) * 57.2958;
    if (!this.sliding && slipDeg > p.slideStartDeg && Math.abs(vL) > p.slideMinSide) {
      this.sliding = true;
      // 高速で自分から起こしたすべり（またはサイドブレーキ）だけをドリフトにする
      this.driftArmed = vF >= p.driftArmSpeed || !!input.handbrake;
    } else if (this.sliding && (slipDeg < p.slideEndDeg || absF < 4)) { this.sliding = false; this.driftArmed = false; }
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
