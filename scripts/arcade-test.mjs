// 操作感のテスト（ブラウザ不要）：プレイヤーのアーケード物理を「人の感覚に近い指標」で確かめる。
//   1. 右を押し続けたとき、どんな状況でも右へ向きが変わるか
//   2. 各速度でフルに切って 90° 曲がるのに必要な広さ（最小半径）
//   3. ドリフト中に左右へ切ったとき、進路がその側へ曲がるか
//   4. スピンしないか・立て直しの速さ
// 使い方: node scripts/arcade-test.mjs   （OVR='{"grip":20}' で数値を試せる。OLD=1 で前の物理（CarBody）と並べる）
import { ArcadeBody, ARCADE } from '../src/vehicles/arcadeBody.js';
import { CarBody } from '../src/vehicles/carBody.js';
import { PLAYER_PARAMS } from '../src/config.js';

const DT = 1 / 120;
const DEGR = 180 / Math.PI;
const OVR = JSON.parse(process.env.OVR || '{}');
const mk = (old) => {
  const c = old ? new CarBody({ ...PLAYER_PARAMS }) : new ArcadeBody({ ...PLAYER_PARAMS }, { ...ARCADE, ...OVR });
  c.reset(0, 0, 0);
  return c;
};
const hold = (c, v) => (c.vF < v - 0.5 ? 1 : c.vF > v + 0.5 ? -0.3 : 0.2);
const velAng = (c) => Math.atan2(c.vx, c.vz);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const side = (rad) => (Math.abs(rad) < 0.002 ? 'まっすぐ' : rad < 0 ? '右' : '左');
const fmt = (rad) => `${side(rad)} ${Math.abs(rad * DEGR).toFixed(0)}°`;
const stepN = (c, secs, inp) => { for (let t = 0; t < secs; t += DT) c.step(DT, { throttle: 0, steer: 0, nitro: false, handbrake: false, ...(typeof inp === 'function' ? inp(c, t) : inp) }); };

// 1. 右を押し続けたときの向きの変化
function holdRight(old) {
  const rows = [];
  const cases = [
    ['30 km/h', 30 / 3.6, {}],
    ['60 km/h', 60 / 3.6, {}],
    ['120 km/h', 120 / 3.6, {}],
    ['200 km/h', 200 / 3.6, {}],
    ['ニトロ中 250 km/h', 70, { nitro: true }],
    ['左ドリフト中から右', 50, { preLeft: true }],
    ['サイドブレーキ中 90 km/h', 25, { handbrake: true }],
    ['ブレーキ中 150 km/h', 42, { brake: true }],
  ];
  for (const [name, v, o] of cases) {
    const c = mk(old);
    c.vz = v;
    if (o.preLeft) stepN(c, 0.9, (cc) => ({ throttle: 1, steer: -1 }));
    const h0 = c.heading, p0 = velAng(c);
    const inp = (cc) => ({ steer: 1, throttle: o.brake ? -1 : hold(cc, v), nitro: !!o.nitro, handbrake: !!o.handbrake });
    stepN(c, 0.25, inp); const h1 = c.heading;
    stepN(c, 0.5, inp);
    rows.push({ 場面: name, '0.25秒後の向き': fmt(h1 - h0), '0.75秒後の向き': fmt(c.heading - h0), '0.75秒後の進路': fmt(wrap(velAng(c) - p0)) });
  }
  return rows;
}

// 2. 90° 曲がるのに必要な広さ：フルに切って速度を保ち、進む向きが 90° 変わるまでの前方・横方向の移動量
function turn90(old) {
  const rows = [];
  for (const kmh of [40, 60, 90, 120, 160, 200]) {
    const v = kmh / 3.6;
    const c = mk(old);
    c.vz = v;
    let t = 0, maxSlip = 0;
    while (t < 8) {
      c.step(DT, { steer: 1, throttle: hold(c, v) });
      t += DT;
      maxSlip = Math.max(maxSlip, Math.abs(wrap(c.heading - velAng(c))) * DEGR);
      if (wrap(velAng(c)) <= -Math.PI / 2) break;
    }
    const done = wrap(velAng(c)) <= -Math.PI / 2 + 1e-3;
    rows.push({
      速度: `${kmh} km/h`,
      '前に進む距離(m)': done ? c.z.toFixed(1) : '曲がり切れず',
      '横に動く距離(m)': done ? (-c.x).toFixed(1) : '-',
      'かかった時間(秒)': done ? t.toFixed(2) : '-',
      '曲がり切った時の速度': `${Math.round(c.speed * 3.6)} km/h`,
      '最大すべり角': `${maxSlip.toFixed(0)}°`,
    });
  }
  return rows;
}

// 3. ドリフト中に切ったときの進路の変化：200 km/h で右へフルに切ってドリフトに入り、そのあと右・左・まっすぐ
function driftSteer(old) {
  const rows = [];
  for (const [name, s] of [['右へ切り続ける', 1], ['左へ切り替える', -1], ['ハンドルを戻す', 0]]) {
    const c = mk(old);
    c.vz = 200 / 3.6;
    stepN(c, 0.8, { steer: 1, throttle: 1 });
    const slip0 = wrap(c.heading - velAng(c));
    const p0 = velAng(c), h0 = c.heading;
    let recoverAt = null, maxSlip = 0, pA = null;
    for (let t = 0; t < 1.5; t += DT) {
      c.step(DT, { steer: s, throttle: 1 });
      if (Math.abs(t - 0.25) < DT / 2) pA = velAng(c);
      if (Math.abs(t - 0.6) < DT / 2) rows.push({ _w: fmt(wrap(velAng(c) - pA)) });
      const b = Math.abs(wrap(c.heading - velAng(c))) * DEGR;
      maxSlip = Math.max(maxSlip, b);
      if (recoverAt === null && b < 3) recoverAt = t;
      if (Math.abs(t - 0.5) < DT / 2) rows.push({
        'ドリフト中の操作': name,
        '入った時のすべり角': `${(Math.abs(slip0) * DEGR).toFixed(0)}°`,
        '0.5秒で進路が曲がった向き': fmt(wrap(velAng(c) - p0)),
        '0.5秒で車の向き': fmt(c.heading - h0),
        '0.25〜0.6秒の進路の曲がり': null,
        _c: c, _r: () => recoverAt,
      });
    }
    const w = rows.pop();
    const r = rows[rows.length - 1];
    r['0.25〜0.6秒の進路の曲がり'] = w._w;
    r['すべり角 3°未満まで(秒)'] = recoverAt === null ? '戻らず' : recoverAt.toFixed(2);
    r['1.5秒後の速度'] = `${Math.round(c.speed * 3.6)} km/h`;
    delete r._c; delete r._r;
  }
  return rows;
}

// 4. スピンしないか
function spin(old) {
  const rows = [];
  const cases = [
    ['最高速でフルに 4 秒', 60, (c, t) => ({ steer: 1, throttle: 1 })],
    ['ニトロ中フルに 3 秒', 75, (c, t) => ({ steer: 1, throttle: 1, nitro: true })],
    ['サイドブレーキ＋フル 90 km/h', 25, (c, t) => ({ steer: 1, handbrake: t < 1.5, throttle: t < 1.5 ? 0 : 1 })],
    ['左右に素早く S 字 180 km/h', 50, (c, t) => ({ steer: Math.floor(t / 0.5) % 2 ? -1 : 1, throttle: 1 })],
  ];
  for (const [name, v, fn] of cases) {
    const c = mk(old);
    c.vz = v;
    let maxSlip = 0;
    for (let t = 0; t < 3.5; t += DT) { c.step(DT, { throttle: 0, steer: 0, ...fn(c, t) }); maxSlip = Math.max(maxSlip, Math.abs(wrap(c.heading - velAng(c))) * DEGR); }
    rows.push({ 場面: name, '最大すべり角': `${maxSlip.toFixed(0)}°`, 判定: maxSlip < 80 ? 'スピンなし' : 'スピン' });
  }
  return rows;
}

const old = !!process.env.OLD;
for (const [title, fn] of [['1. 右を押し続けたとき', holdRight], ['2. フルに切って 90° 曲がるのに必要な広さ（街の道幅は 18 m、交差点の角までは道路の中心から 12 m）', turn90], ['3. ドリフト中（200 km/h から右ドリフト）に切ったとき', driftSteer], ['4. スピンしないか', spin]]) {
  console.log(`\n■ ${title}${old ? '（前の物理）' : ''}`);
  console.table(fn(old));
}
