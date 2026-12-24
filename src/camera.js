// 追従カメラ：速度で距離・FOV が変わり、速度と衝撃で揺れる
// 2026-12-18（カメラワーク）：ドリフト中に少し遅れて回り込む・カーブの先読み・ロータリーで高く広く・
//   パトカーに追いつかれそうなときは後ろ寄りに・ニトロで引く・スローモーションで寄る。
//   どれも「なめらかに少しだけ」動かす（酔いにくさを優先）。揺れの強さ（CAMERA_SHAKE）は変えていない。
import { clamp, damp, dampAngle, wrapAngle } from './util.js';
import { solidAt } from './game/collision.js';
import { RING, getMap } from './world/map.js';
import { ELEV } from './world/terrain.js';

// ════════════════════════════════════════════════════════════════
//  画面揺れの調整用の数値（大きいほど揺れが強い。0 にするとその揺れは無くなる）
//  ※ 揺れの単位はメートル（カメラが上下左右にずれる幅）。0.01 = 1 cm
//  ※ 2026-12-17：全体を以前の約半分に弱めた（ニトロ・衝突は迫力を残すため 6〜7 割程度に）
// ════════════════════════════════════════════════════════════════
export const CAMERA_SHAKE = {
  speed: 0.017, // 速く走っているときの細かい振動（最高速付近での幅）。以前は 0.035
  speedStart: 25, // この速度（m/秒、約 90 km/h）から振動が始まる。上げると高速になるまで揺れない
  speedFull: 75, // この速度で振動が最大になる
  nitro: 0.02, // ニトロ中に足される振動。スピード感のため少し強めに残している。以前は 0.03
  impact: 0.16, // 衝突・ニトロ点火の「ドン」という揺れの強さ。以前は 0.25
  impactMax: 1.6, // 衝突が続いても揺れがこれ以上大きくならない上限（衝撃の強さの値）
  roll: 0.15, // 揺れに合わせて画面が傾く量。以前は 0.3。大きいと酔いやすい
};

// ════════════════════════════════════════════════════════════════
//  カメラワークの調整用の数値（2026-12-18）
// ════════════════════════════════════════════════════════════════
export const CAMERA_WORK = {
  fovBase: 60, // 止まっているときの視野角（度）
  fovSpeed: 0.26, // 速さ 1 m/秒あたり広げる角度（最高 80 m/秒まで）→ 最高速で約 +21°
  fovNitro: 11, // ニトロ中にさらに広げる角度
  nitroPull: 1.5, // ニトロ中にカメラを後ろへ引く距離（m）
  driftLag: 2.0, // ドリフト中、カメラが車の向きに追いつく速さを下げる量（大きいほど遅れて回り込む）
  driftBlend: 0.3, // ドリフト中、カメラの向きを進む向き（流れる向き）へ寄せる割合の増分
  lookAhead: 0.32, // カーブで先を見る時間（秒）：曲がっている速さ × この時間だけ、見る向きを曲がる側へずらす
  lookAheadMax: 0.3, // 先読みでずらす角度の上限（ラジアン、約 17°）
  ringUp: 1.1, // ロータリーで高くする量（m）
  ringBack: 1.3, // ロータリーで後ろへ引く量（m）
  ringFov: 4, // ロータリーで広げる角度
  threatBack: 1.8, // パトカーが後ろに迫ったとき、後ろへ引く量（m）。後ろの車が画面に入りやすくなる
  threatUp: 0.35, // そのとき高くする量（m）
  threatSwing: 0.18, // そのとき、パトカーのいる側へカメラを回す角度（ラジアン、約 10°）
  threatFov: 4, // そのとき広げる角度
  slowCloser: 0.2, // スローの間、カメラが車に寄る割合（0.2 = 2 割近く）
  slowFov: -6, // スローの間に変える視野角（マイナス＝少しズーム）
  slowSwing: 0.14, // スローの間、横へ回り込む角度（ラジアン）
  // ── 高さ（5 段階目）。平地では 0 なので、今までと同じ動き ──
  slopeFollow: 0.8, // 坂の向きに合わせてカメラを上下させる割合（1 = 坂と平行に後ろをついていく、0 = 水平のまま）
  heightFollow: 16, // 車の高さに追いつく速さ。小さいほどジャンプや上り坂でカメラが遅れる
  ceilingGap: 0.45, // トンネルや高架の天井から離しておく距離（m）
  groundGap: 0.9, // 坂の路面から離しておく距離（m）
  wallGap: 0.6, // トンネルと切り通しの壁から離しておく距離（m）
};

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    this.x = 0; this.y = 3; this.z = -8;
    this.fov = 62;
    this.orbit = 0;
    this.t = 0;
    this.look = 0; this.nitroK = 0; this.ringK = 0; this.threatK = 0; this.threatSide = 0; this.slowK = 0; this.slowSide = 1; this.driftK = 0;
    this.baseY = 0; this.grade = 0;
  }

  snap(car) {
    this.yaw = car.heading;
    this.x = car.x - Math.sin(this.yaw) * 7;
    this.z = car.z - Math.cos(this.yaw) * 7;
    this.y = 2.6; // 路面からの高さ
    this.baseY = car.y || 0; this.grade = 0;
    this.look = 0; this.nitroK = 0; this.ringK = 0; this.threatK = 0; this.slowK = 0; this.driftK = 0;
  }

  updateTitle(dt, car) {
    this.t += dt;
    this.orbit += dt * 0.16;
    const a = this.orbit + 2.4;
    const r = 9.5;
    const cam = this.camera;
    cam.position.set(car.x + Math.sin(a) * r, 2.4 + Math.sin(this.t * 0.3) * 0.6, car.z + Math.cos(a) * r);
    cam.lookAt(car.x, 0.9, car.z - 2);
    cam.fov = 50;
    cam.updateProjectionMatrix();
    this.snap(car);
  }

  // opts：nitro（ニトロ中か）、shake（衝撃の強さ）、slow（スローの強さ 0〜1）、threat（パトカーが迫っている度合い 0〜1）、threatSide（その向き：-1 左〜1 右）
  update(dt, car, opts) {
    this.t += dt;
    const W = CAMERA_WORK;
    const speed = car.speed;
    const velAng = speed > 6 ? Math.atan2(car.vx, car.vz) : car.heading;
    const slipA = wrapAngle(velAng - car.heading);
    // ドリフト中：進む向き（流れる向き）へ多めに寄せ、追いつく速さを下げる → 少し遅れて回り込む
    this.driftK = damp(this.driftK, clamp(car.drift || 0, 0, 1) * clamp((speed - 12) / 15, 0, 1), 2.2, dt);
    const target = car.heading + slipA * (0.4 + W.driftBlend * this.driftK);
    this.yaw = dampAngle(this.yaw, car.vF < -2 ? car.heading : target, 4.5 - W.driftLag * this.driftK, dt);
    // カーブの先読み：進む向きが曲がっている速さから、少し先の向きを見る
    const turn = car.pathRate !== undefined ? car.pathRate : car.yawRate;
    const la = clamp(turn * W.lookAhead, -W.lookAheadMax, W.lookAheadMax) * clamp((speed - 5) / 20, 0, 1);
    this.look = damp(this.look, car.vF < -2 ? 0 : la, 2.5, dt);
    // ロータリー：輪の中・まわりにいる間
    const dr = Math.hypot(car.x - RING.x, car.z - RING.z);
    this.ringK = damp(this.ringK, dr < RING.outer + 14 ? 1 : 0, 1.6, dt);
    // パトカーが後ろに迫っている
    this.threatK = damp(this.threatK, clamp(opts.threat || 0, 0, 1), 1.8, dt);
    this.threatSide = damp(this.threatSide, clamp(opts.threatSide || 0, -1, 1), 1.5, dt);
    // スロー：入りは速め、戻りはなめらかに
    const sl = clamp(opts.slow || 0, 0, 1);
    this.slowK = damp(this.slowK, sl, sl > this.slowK ? 7 : 3.5, dt);
    if (sl > 0.5 && Math.abs(slipA) > 0.05) this.slowSide = Math.sign(slipA);
    const nitro = opts.nitro ? 1 : 0;
    this.nitroK = damp(this.nitroK, nitro, 3, dt);

    let dist = 6.6 + speed * 0.03 + this.nitroK * W.nitroPull + this.ringK * W.ringBack + this.threatK * W.threatBack;
    dist *= 1 - W.slowCloser * this.slowK;
    const height = 2.3 + speed * 0.01 + this.ringK * W.ringUp + this.threatK * W.threatUp - this.slowK * 0.25;
    const camYaw = this.yaw + this.threatSide * this.threatK * W.threatSwing + this.slowSide * this.slowK * W.slowSwing;
    let tx = car.x - Math.sin(camYaw) * dist;
    let tz = car.z - Math.cos(camYaw) * dist;
    // カメラがビルにめり込まないように
    // （高さ car.y の面で調べる：高架の上なら手すり、トンネルの中なら壁）
    for (let k = 1; k <= 6 && solidAt(tx, tz, 0.6, car.y); k++) {
      const f = 1 - k * 0.13;
      tx = car.x - Math.sin(camYaw) * dist * f;
      tz = car.z - Math.cos(camYaw) * dist * f;
    }
    const kpos = 9;
    this.x = damp(this.x, tx, kpos, dt);
    this.z = damp(this.z, tz, kpos, dt);
    // トンネルと、その前後の切り通し：カメラは遅れてついてくるので、横すべり中に壁を突き抜けることがある。壁の内側に収める
    const T0 = getMap().terrain;
    const tz0 = T0.wallsAt(car.x, car.z, car.y || 0, this.x);
    if (tz0) this.z = clamp(this.z, tz0.z - tz0.half + W.wallGap, tz0.z + tz0.half - W.wallGap);
    // 高架の下の行き止まり（坂道の下の壁）を背にして止まったとき：壁の手前に収める
    if (T0.inRampBody(this.x, this.z, car.y || 0)) {
      if (car.x > ELEV.deck0 && this.x < ELEV.deck0) this.x = Math.min(car.x, ELEV.deck0 + W.wallGap);
      else if (car.x < ELEV.deck1 && this.x > ELEV.deck1) this.x = Math.max(car.x, ELEV.deck1 - W.wallGap);
    }
    this.y = damp(this.y, height, 4, dt); // 路面からの高さ
    // 高さ：車のいる面の高さ（少し遅れてついていく）と、坂の傾き
    const cy = car.y || 0;
    this.baseY = Math.abs(this.baseY - cy) < 1e-3 ? cy : damp(this.baseY, cy, W.heightFollow, dt);
    const gv = (car.gradX || 0) * Math.sin(camYaw) + (car.gradZ || 0) * Math.cos(camYaw);
    this.grade = gv === 0 && Math.abs(this.grade) < 1e-4 ? 0 : damp(this.grade, gv, 5, dt);
    const back = Math.hypot(this.x - car.x, this.z - car.z);
    let camY = this.baseY + this.y - this.grade * back * W.slopeFollow;
    const map = getMap();
    if (map.zoneAt(this.x, this.z)) {
      // 坂の路面より上、天井より下に収める
      const T = map.terrain;
      const g = T.heightAt(this.x, this.z, cy + 0.6);
      if (g > camY - W.groundGap && g < cy + 6) camY = g + W.groundGap;
      const ceil = Math.min(T.ceilingAt(this.x, this.z, cy), T.ceilingAt(car.x, car.z, cy));
      if (camY > ceil - W.ceilingGap) camY = ceil - W.ceilingGap;
    }

    // 揺れ：速度による細かい振動 + 衝撃（2026-12-17 に半減した強さのまま）
    const S = CAMERA_SHAKE;
    const sp = clamp((speed - S.speedStart) / Math.max(1, S.speedFull - S.speedStart), 0, 1);
    const a = sp * S.speed + nitro * S.nitro + Math.min(opts.shake, S.impactMax) * S.impact;
    const t = this.t;
    const sx = (Math.sin(t * 37.1) + Math.sin(t * 23.7) * 0.6) * a;
    const sy = (Math.sin(t * 41.3) + Math.sin(t * 29.1) * 0.5) * a;
    const cam = this.camera;
    cam.position.set(this.x + sx, camY + sy, this.z);
    const lookYaw = this.yaw + this.look;
    cam.lookAt(car.x + Math.sin(lookYaw) * 5, this.baseY + 1.0 + this.grade * 5, car.z + Math.cos(lookYaw) * 5);
    cam.rotateZ(-car.yawRate * 0.02 * clamp(speed / 40, 0, 1) + sx * CAMERA_SHAKE.roll);

    const targetFov = W.fovBase + clamp(speed, 0, 80) * W.fovSpeed + this.nitroK * W.fovNitro + this.ringK * W.ringFov + this.threatK * W.threatFov + this.slowK * W.slowFov;
    this.fov = damp(this.fov, targetFov, 3, dt);
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
  }
}
