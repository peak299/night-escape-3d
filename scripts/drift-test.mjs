// ドリフトの操作感テスト（ブラウザ不要）：CarBody を直接動かし、ドリフト中の 3 場面で
// 「向きの変化率（ヨーレート）」「進む向きの曲がる速さ」「すべり角」を 0.1 秒ごとに出す。
// 使い方: npm run drift            （OVR='{"driftMaxSlipDeg":25}' で数値を試せる）
//        OLD=/path/to/old/carBody.js npm run drift   … 古い版と並べて比べる
import { CarBody } from '../src/vehicles/carBody.js';
import { PLAYER_PARAMS } from '../src/config.js';

const DT = 1 / 120;
const deg = (r) => (r * 180) / Math.PI;
const OVR = JSON.parse(process.env.OVR || '{}');
const versions = [['新', CarBody]];
if (process.env.OLD) versions.unshift(['旧', (await import(process.env.OLD)).CarBody]);

// ドリフトの入り方：最高速付近（200 km/h）でフルに切る。steer は +1 = 右
const scenes = {
  'a. ドリフト中にカーブ方向へ切る（1.2秒フルで進入 → 半分 → フル）': (t) => (t < 1.2 ? 1 : t < 1.9 ? 0.4 : 1),
  'b. カウンターを当てる（1.2秒フル → 反対へフル）': (t) => (t < 1.2 ? 1 : t < 1.8 ? -1 : 0),
  'c. ハンドルを戻す（1.2秒フル → まっすぐ）': (t) => (t < 1.2 ? 1 : 0),
};

function sim(Body, script, secs = 3, start = 56) {
  const car = new Body({ ...PLAYER_PARAMS, ...OVR });
  car.reset(0, 0, 0);
  car.vz = start;
  const rows = [];
  let prevDir = Math.atan2(car.vx, car.vz), maxSlip = 0, spun = false;
  for (let i = 0; i * DT < secs + 1e-9; i++) {
    const t = i * DT;
    const steer = script(t);
    car.step(DT, { throttle: 1, steer, nitro: false, handbrake: false });
    const dir = Math.atan2(car.vx, car.vz);
    let dd = dir - prevDir; dd = Math.atan2(Math.sin(dd), Math.cos(dd)); prevDir = dir;
    // 符号：右へ回るのを正にそろえる（heading が減る向き = 右）
    const slip = deg(Math.atan2(car.vL, Math.max(Math.abs(car.vF), 1))); // 正 = 右を向いたまま左へ流れる（右ドリフト）
    maxSlip = Math.max(maxSlip, Math.abs(slip));
    if (Math.abs(slip) > 60) spun = true;
    if (i % 12 === 11) rows.push({ t: +(t + DT).toFixed(1), steer, yaw: -deg(car.yawRate), path: -deg(dd / DT), slip, kmh: car.speed * 3.6, drift: car.drift ?? (car.sliding ? 1 : 0) });
  }
  return { rows, maxSlip, spun, car };
}

for (const [name, script] of Object.entries(scenes)) {
  console.log(`\n■ ${name}`);
  const res = versions.map(([v, B]) => [v, sim(B, script)]);
  const table = res[0][1].rows.map((_, i) => {
    const o = { '時刻(秒)': res[0][1].rows[i].t, 'ハンドル': res[0][1].rows[i].steer };
    for (const [v, r] of res) {
      const x = r.rows[i];
      o[`${v} ヨーレート(度/秒)`] = Math.round(x.yaw);
      o[`${v} 進路の曲がり(度/秒)`] = Math.round(x.path);
      o[`${v} すべり角(度)`] = +x.slip.toFixed(1);
      o[`${v} 速度`] = Math.round(x.kmh);
    }
    return o;
  });
  console.table(table);
  for (const [v, r] of res) console.log(`  ${v}: 最大すべり角 ${r.maxSlip.toFixed(1)}°  スピン ${r.spun ? 'あり' : 'なし'}  3秒で向きが変わった角度 ${Math.round(-deg(r.car.heading))}°  進む向きが変わった角度 ${Math.round(-deg(Math.atan2(r.car.vx, r.car.vz)))}°`);
}
