// 追従カメラ：速度で距離・FOV が変わり、速度と衝撃で揺れる
import { clamp, damp, dampAngle } from './util.js';
import { solidAt } from './game/collision.js';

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

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    this.x = 0; this.y = 3; this.z = -8;
    this.fov = 62;
    this.orbit = 0;
    this.t = 0;
  }

  snap(car) {
    this.yaw = car.heading;
    this.x = car.x - Math.sin(this.yaw) * 7;
    this.z = car.z - Math.cos(this.yaw) * 7;
    this.y = 2.6;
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

  update(dt, car, opts) {
    this.t += dt;
    const speed = car.speed;
    const velAng = speed > 6 ? Math.atan2(car.vx, car.vz) : car.heading;
    const target = car.heading + Math.atan2(Math.sin(velAng - car.heading), Math.cos(velAng - car.heading)) * 0.4;
    this.yaw = dampAngle(this.yaw, car.vF < -2 ? car.heading : target, 4.5, dt);
    const nitro = opts.nitro ? 1 : 0;
    const dist = 6.6 + speed * 0.03 + nitro * 1.0;
    const height = 2.3 + speed * 0.01;
    let tx = car.x - Math.sin(this.yaw) * dist;
    let tz = car.z - Math.cos(this.yaw) * dist;
    // カメラがビルにめり込まないように
    for (let k = 1; k <= 6 && solidAt(tx, tz, 0.6); k++) {
      const f = 1 - k * 0.13;
      tx = car.x - Math.sin(this.yaw) * dist * f;
      tz = car.z - Math.cos(this.yaw) * dist * f;
    }
    const kpos = 9;
    this.x = damp(this.x, tx, kpos, dt);
    this.z = damp(this.z, tz, kpos, dt);
    this.y = damp(this.y, height, 4, dt);

    // 揺れ：速度による細かい振動 + 衝撃
    const S = CAMERA_SHAKE;
    const sp = clamp((speed - S.speedStart) / Math.max(1, S.speedFull - S.speedStart), 0, 1);
    const a = sp * S.speed + nitro * S.nitro + Math.min(opts.shake, S.impactMax) * S.impact;
    const t = this.t;
    const sx = (Math.sin(t * 37.1) + Math.sin(t * 23.7) * 0.6) * a;
    const sy = (Math.sin(t * 41.3) + Math.sin(t * 29.1) * 0.5) * a;
    const cam = this.camera;
    cam.position.set(this.x + sx, this.y + sy, this.z);
    cam.lookAt(car.x + Math.sin(this.yaw) * 5, 1.0, car.z + Math.cos(this.yaw) * 5);
    cam.rotateZ(-car.yawRate * 0.02 * clamp(speed / 40, 0, 1) + sx * CAMERA_SHAKE.roll);

    const targetFov = 60 + clamp(speed, 0, 80) * 0.26 + nitro * 9;
    this.fov = damp(this.fov, targetFov, 3, dt);
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
  }
}
