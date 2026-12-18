// プレイヤー用のアーケード物理（レースゲーム風）。リアルなタイヤの計算はしない。
//
// 考え方は 2 つだけ：
//   1. 車の向き … ハンドル入力に素直に比例して回る。右を押せば右へ、左を押せば左へ（どんな状況でも）。
//   2. 進む向き（速度の向き）… 車の向きへ、グリップの強さに応じて追いかける。
//      ふだんはグリップが強く、ほぼ車の向きどおりに進む。
//      ドリフト中はグリップを一時的に弱めるので、車の向きが先に回り、進む向きが遅れてついてくる（＝すべりながら曲がる）。
//      すべり角（車の向きと進む向きのずれ）には上限があり、上限に達したら進む向きが引っぱられる。だからスピンしない。
// ハンドルを戻すと、車の向きが進む向きへ戻り（立て直し）、ドリフトも自然に終わる。
//
// 数値は ARCADE にまとめてある。ゲーム内の「操作の調整パネル」（T キー）からも、遊びながら変えられる。
import { clamp, damp, wrapAngle } from '../util.js';

const smooth01 = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const DEG = Math.PI / 180;

// ════════════════════════════════════════════════════════════════
//  操作感の調整用の数値（調整パネルの初期値）
//  ※ 速度は m/秒（× 3.6 で km/h）
// ════════════════════════════════════════════════════════════════
export const ARCADE = {
  // ── ハンドル ──
  turnRate: 2.1, // ハンドルの効き：フルに切ったとき、1 秒あたり何ラジアン向きが変わるか（2.1 ≒ 120 度/秒）
  gripTurn: 0.9, // ふだん（ドリフトしていないとき）の曲がりやすさの倍率。1 で turnRate のまま。ドリフト中の曲がり方には影響しない
  highSpeedTurn: 0.62, // 高速（216 km/h）でのハンドルの効きの割合。1 なら速度で弱まらない。小さいほど高速で曲がりにくい
  steerRate: 7, // ハンドルを切る速さ。大きいほどキーを押した瞬間にフルに切れる
  steerReturnRate: 10, // ハンドルを戻す速さ
  yawResponse: 14, // 車の向きがハンドルに追いつく速さ。大きいほどキビキビ

  // ── グリップ（進む向きが車の向きを追いかける強さ） ──
  grip: 16, // ふだんのグリップ。大きいほど車の向きどおりにピタッと進む
  driftGrip: 4, // ドリフト中のグリップ。小さいほど横に流れる

  // ── ドリフト ──
  driftEase: 5, // ドリフトのしやすさ（0〜10）。大きいほど低い速度・小さいハンドルでドリフトに入る（5 なら約 120 km/h 以上でフルに切る）
  driftTurnBoost: 1.55, // ドリフト中のハンドルの効きの倍率。大きいほどドリフト中に小さく回れる
  maxSlipDeg: 34, // すべり角の上限（度）。大きいほど深く横を向く
  driftDrag: 0.3, // ドリフト中の減速の強さ。0 なら速さを保ったまま流れる
  nitroDrift: 1, // 1 ならニトロ中にハンドルを切るとドリフトしやすくなる（0 で無効）

  // ── 立て直し ──
  recover: 4, // 立て直しの速さ。ハンドルを戻したとき、ドリフトが終わってグリップが戻る速さ
  selfAlign: 3, // ハンドルを戻したとき、車の向きが進む向きへ戻る強さ

  // ── サイドブレーキ（Shift） ──
  handbrakeGrip: 1.4, // サイドブレーキ中のグリップ。小さいほど大きく流れる
  handbrakeDecel: 6, // サイドブレーキでの減速（m/秒²）
};

// 調整パネルに出す項目（名前・範囲・刻み・説明）
export const ARCADE_UI = [
  { key: 'turnRate', label: 'ハンドルの効き', min: 1, max: 4, step: 0.05, hint: '大きいほどよく曲がる' },
  { key: 'gripTurn', label: 'ふだんの曲がりやすさ', min: 0.5, max: 1.3, step: 0.01, hint: 'ドリフトしていないときだけ。ドリフト中は変わらない' },
  { key: 'highSpeedTurn', label: '高速での効き', min: 0.3, max: 1, step: 0.01, hint: '1 で速度に関係なく同じ' },
  { key: 'steerRate', label: 'ハンドルの反応', min: 2, max: 20, step: 0.5, hint: '大きいほど切った瞬間に効く' },
  { key: 'grip', label: 'グリップ', min: 4, max: 30, step: 0.5, hint: '大きいほどすべらない' },
  { key: 'driftEase', label: 'ドリフトのしやすさ', min: 0, max: 10, step: 0.5, hint: '大きいほど低速から入る' },
  { key: 'driftGrip', label: 'ドリフト中のグリップ', min: 0.5, max: 10, step: 0.1, hint: '小さいほど横に流れる' },
  { key: 'driftTurnBoost', label: 'ドリフト中の曲がり', min: 1, max: 2, step: 0.05, hint: '大きいほど小さく回る' },
  { key: 'maxSlipDeg', label: 'すべり角の上限（度）', min: 15, max: 60, step: 1, hint: '大きいほど深く横を向く' },
  { key: 'driftDrag', label: 'ドリフトでの減速', min: 0, max: 1, step: 0.05, hint: '0 で速さを保つ' },
  { key: 'recover', label: '立て直しの速さ', min: 1, max: 12, step: 0.5, hint: '大きいほど早くグリップが戻る' },
  { key: 'selfAlign', label: '向きの戻りやすさ', min: 0, max: 8, step: 0.25, hint: 'ハンドルを離したとき' },
];

// ドリフトのしやすさ（0〜10）→ ドリフトに入る速度とハンドルの切り具合
export function driftThresholds(ease) {
  const e = clamp(ease, 0, 10);
  return { speed: (170 - 10 * e) / 3.6, steer: 0.95 - 0.035 * e };
}

const DRIVE = {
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
};

export class ArcadeBody {
  // tune には ARCADE と同じ形のオブジェクトを渡す（同じオブジェクトを書き換えると、すぐに走りへ反映される）
  constructor(params = {}, tune = ARCADE) {
    this.p = { ...DRIVE, ...params };
    this.t = tune;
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
    this.drift = 0; // ドリフトの度合い（0 = グリップ走行、1 = ドリフト）
    this.pathRate = 0; // 進む向きが曲がっている速さ（rad/秒）。正 = 左回り
    this.beta = 0; // すべり角（rad）。正 = 車の向きが進む向きより左に回っている
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  // 壁や車にぶつかったとき（collision.js から呼ぶ）。ぶつかって起きたすべりはドリフトにしない
  bump(impact) { if (impact > 2) this.drift *= 0.3; }

  step(dt, input) {
    const p = this.p, T = this.t;
    let h = this.heading;
    let fx = Math.sin(h), fz = Math.cos(h);
    let lx = Math.cos(h), lz = -Math.sin(h);
    let vF = this.vx * fx + this.vz * fz;
    let vL = this.vx * lx + this.vz * lz;
    const vF0 = vF;

    // ── 前後（アクセル・ブレーキ・空気抵抗） ──
    const boost = input.boost || 1;
    // cap：ぶつかった直後などに最高速を下げる倍率（ゲームから渡す。無ければ 1）
    const maxV = (input.nitro ? p.nitroSpeed : p.maxSpeed * boost) * (input.cap || 1);
    const thr = input.throttle || 0;
    let accel = 0;
    this.braking = false;
    if (thr > 0) {
      if (vF < -1) { accel = p.brake * thr; this.braking = true; }
      else {
        const r = clamp(vF / maxV, 0, 1.3);
        accel = p.accel * thr * (1 - r * r) * (input.nitro ? p.nitroAccel : 1);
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
    if (input.handbrake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), T.handbrakeDecel * dt);

    // ── ハンドル入力（なめらかに追従。戻すときは速め） ──
    const raw = clamp(input.steer || 0, -1, 1);
    const returning = Math.abs(raw) < Math.abs(this.steerIn) || raw * this.steerIn < 0;
    // steerDt：ハンドルの追従に使う時間。スローモーション中もキー操作が遅れないよう、ゲームから実時間を渡す（無ければ dt）
    const rate = (returning ? T.steerReturnRate : T.steerRate) * (input.steerDt || dt);
    this.steerIn += clamp(raw - this.steerIn, -rate, rate);
    const steer = this.steerIn;
    const aSteer = Math.abs(steer);

    const speed = Math.hypot(vF, vL);
    const forward = vF > -0.5;

    // ── ドリフトの度合い（入るきっかけ：高速で大きく切る／ニトロ中に切る／サイドブレーキ） ──
    const th = driftThresholds(T.driftEase);
    // すべっている向きと反対へ切ったとき（カウンター）は、ドリフトを終わらせてグリップを戻す（＝切った側へ早く進路が変わる）
    const counter = steer !== 0 && this.beta * -steer < -0.03;
    const want = !counter && (input.handbrake && speed > 5)
      || (!counter && T.nitroDrift > 0.5 && input.nitro && aSteer > 0.45 && speed > 15)
      || (!counter && speed > th.speed && aSteer >= th.steer);
    if (want && vF > 3) this.drift += (1 - this.drift) * (1 - Math.exp(-8 * dt));
    else this.drift -= this.drift * (1 - Math.exp(-T.recover * dt));
    if (speed < 6) this.drift *= Math.exp(-6 * dt); // 遅くなったらドリフトは終わる
    const d = this.drift;

    // ── 車の向き：ハンドルに比例して回す ──
    // 止まっているときは回らない（低速ほど効きを弱める）。高速では highSpeedTurn まで少しだけ弱める
    const low = smooth01(Math.abs(vF) / 7);
    const hi = clamp((speed - 15) / 45, 0, 1);
    const turn = T.turnRate * low * (1 + (T.highSpeedTurn - 1) * hi);
    const dir = forward ? 1 : -1; // バックのときは実際の車と同じく向きの回り方が逆になる
    // ふだん（d = 0）は gripTurn 倍、ドリフト中（d = 1）は driftTurnBoost 倍。その間はなめらかにつなぐ
    let targetYaw = -steer * turn * dir * (T.gripTurn + (T.driftTurnBoost - T.gripTurn) * d);
    // すべり角（進む向きから見た車の向きのずれ）
    const velAng = Math.atan2(this.vx, this.vz);
    let beta = speed > 1 && forward ? wrapAngle(h - velAng) : 0;
    // ハンドルを戻している間は、車の向きを進む向きへ戻す（立て直し）
    if (forward && speed > 3) targetYaw -= beta * T.selfAlign * (1 - aSteer);
    if (input.handbrake && speed > 5) targetYaw *= 1.25;
    this.yawRate = damp(this.yawRate, targetYaw, T.yawResponse, dt);
    h += this.yawRate * dt;
    this.heading = h;

    // ── 進む向き：車の向きをグリップの強さで追いかける ──
    fx = Math.sin(h); fz = Math.cos(h);
    lx = Math.cos(h); lz = -Math.sin(h);
    let vx, vz;
    if (forward && speed > 0.5) {
      let g = T.grip + (T.driftGrip - T.grip) * d;
      if (input.handbrake) g = Math.min(g, T.handbrakeGrip);
      // 前進中：速さを保ったまま、速度の向きを車の向きへ回す
      let sp = Math.max(0, vF) > 0 ? Math.hypot(vF, vL) : 0;
      beta = wrapAngle(h - velAng);
      let ang = velAng + beta * (1 - Math.exp(-g * dt));
      // すべり角の上限：これを超えないよう、進む向きを車の向きの側へ引っぱる（＝スピンしない）
      const maxSlip = T.maxSlipDeg * DEG;
      let rest = wrapAngle(h - ang);
      if (rest > maxSlip) ang = h - maxSlip;
      else if (rest < -maxSlip) ang = h + maxSlip;
      rest = wrapAngle(h - ang);
      // ドリフト中の減速（横を向いているほど速さを失う）
      sp *= 1 - T.driftDrag * Math.abs(Math.sin(rest)) * d * dt * 1.2;
      this.pathRate = wrapAngle(ang - velAng) / dt;
      vx = Math.sin(ang) * sp; vz = Math.cos(ang) * sp;
      vF = vx * fx + vz * fz; vL = vx * lx + vz * lz;
      this.beta = rest;
    } else {
      // バック中・ほぼ停止：横すべりを打ち消す
      vL *= Math.exp(-T.grip * dt);
      vx = fx * vF + lx * vL; vz = fz * vF + lz * vL;
      this.pathRate = 0;
      this.beta = 0;
    }

    // ── 見た目・演出用の値 ──
    const slipDeg = Math.abs(this.beta) / DEG;
    this.slipAngle = slipDeg;
    this.sliding = d > 0.35 || slipDeg > 10;
    this.wheelAngle = -steer * (0.55 - 0.32 * hi);
    // タイヤスモーク・スキッド音・ドリフト得点の目安（ドリフト中は横すべりの速さそのまま、グリップ中は控えめ）
    const absF = Math.abs(vF);
    this.slip = Math.abs(vL) * (0.45 + 0.55 * d) + (this.braking && absF > 16 ? 4 : 0) + (input.handbrake && absF > 8 ? 4 : 0)
      + (thr > 0.5 && absF < 9 && !input.handbrake ? 2.5 : 0);
    this.vF = vF; this.vL = vL;
    this.accelLong = (vF - vF0) / Math.max(dt, 1e-4);
    this.throttle = thr;

    this.vx = vx; this.vz = vz;
    this.x += vx * dt;
    this.z += vz * dt;
    this.wheelSpin += (vF * dt) / 0.36;
  }
}
