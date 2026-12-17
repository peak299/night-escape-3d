// 操作感のテスト（ブラウザ不要）：CarBody を直接動かし、場面ごとのスライド角（車の向きと進む向きのずれ）を数値で出す。
// 使い方: node scripts/handling-test.mjs
import { CarBody } from '../src/vehicles/carBody.js';
import { PLAYER_PARAMS } from '../src/config.js';

const DT = 1 / 120;
const deg = (r) => (r * 180) / Math.PI;

// script(t, car) → { steer, throttle, nitro, handbrake }。target 速度を保つアクセルは hold() で作る
const hold = (car, target) => (car.vF < target - 0.5 ? 1 : car.vF > target + 0.5 ? -0.3 : 0.15);

const OVR = JSON.parse(process.env.OVR || '{}'); // 例: OVR='{"gripLimit":30}' で数値を試せる
function run(name, startSpeed, secs, script) {
  const car = new CarBody({ ...PLAYER_PARAMS, ...OVR });
  car.reset(0, 0, 0);
  car.vz = startSpeed;
  let maxB = 0, maxBnormal = 0, yawSum = 0, n = 0, slideT = 0, recoverAt = null, releasedAt = null;
  for (let i = 0; i * DT < secs; i++) {
    const t = i * DT;
    const inp = script(t, car);
    car.step(DT, { throttle: 0, steer: 0, nitro: false, handbrake: false, ...inp });
    const b = Math.abs(deg(Math.atan2(car.vL, Math.max(Math.abs(car.vF), 1))));
    maxB = Math.max(maxB, b);
    if (car.sliding) slideT += DT;
    yawSum += Math.abs(car.yawRate); n++;
    if (inp.release && releasedAt === null) releasedAt = t;
    if (releasedAt !== null && recoverAt === null && b < 3) recoverAt = t - releasedAt;
  }
  return {
    name,
    '最大スライド角(度)': maxB.toFixed(1),
    'スライド状態(秒)': slideT.toFixed(2),
    '平均旋回(度/秒)': deg(yawSum / n).toFixed(0),
    '終了時の速度(km/h)': Math.round(car.speed * 3.6),
    '戻してから立て直し(秒)': releasedAt === null ? '-' : recoverAt === null ? '戻らず' : recoverAt.toFixed(2),
  };
}

const rows = [
  run('直線 全開加速 0→最高速', 0, 8, (t, c) => ({ throttle: 1 })),
  run('ゆるいカーブ 108km/h 半分ハンドル', 30, 3, (t, c) => ({ throttle: hold(c, 30), steer: 0.5 })),
  run('カーブ 160km/h 半分ハンドル', 45, 3, (t, c) => ({ throttle: hold(c, 45), steer: 0.5 })),
  run('急ハンドル 90km/h フルに切る', 25, 2.5, (t, c) => ({ throttle: hold(c, 25), steer: 1 })),
  run('急ハンドル 54km/h フルに切る', 15, 2.5, (t, c) => ({ throttle: hold(c, 15), steer: 1 })),
  run('ちょん切り 最高速 0.2秒だけ', 59, 2, (t, c) => ({ throttle: 1, steer: t < 0.2 ? 1 : 0 })),
  run('S字 144km/h 0.6秒ごとに左右', 40, 4, (t, c) => ({ throttle: hold(c, 40), steer: Math.floor(t / 0.6) % 2 ? -1 : 1 })),
  run('高速フル 最高速 1.5秒→戻す', 59, 4, (t, c) => ({ throttle: 1, steer: t < 1.5 ? 1 : 0, release: t >= 1.5 })),
  run('ニトロ中 フルに切る 1.2秒→戻す', 70, 3.5, (t, c) => ({ throttle: 1, nitro: true, steer: t < 1.2 ? 1 : 0, release: t >= 1.2 })),
  run('高速フル 最高速 3秒間切りっぱなし', 59, 3, (t, c) => ({ throttle: 1, steer: 1 })),
  run('ニトロ中 半分ハンドル', 70, 2, (t, c) => ({ throttle: 1, nitro: true, steer: 0.4 })),
  run('サイドブレーキ 90km/h', 25, 2.5, (t, c) => ({ throttle: 0, steer: t < 1.2 ? 1 : 0, handbrake: t < 1.0, release: t >= 1.2 })),
];
console.table(rows);
