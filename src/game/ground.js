// 車と路面の高さ（5 段階目：高さのある街、2026-12-24）。
// 車の動き（arcadeBody.js・carBody.js）は x, z だけの平らな計算のまま。その計算が終わったあとにここで、
// 4 輪それぞれの下の路面の高さから、車の高さ（y）・前後の傾き（pitch）・左右の傾き（roll）を決め、坂の重力を速度に足す。
// 平地（map.zoneAt が 0 の所）では何も計算せず、速度にも位置にも触らない＝平地の操作感は今までと完全に同じ。
import { getMap } from '../world/map.js';
import { WATER_Y } from '../world/terrain.js';
import { clamp } from '../util.js';

export const GROUND = {
  gravity: 22, // 落ちるときの重力（m/秒²）。本物は 9.8。ゲームでは長く浮くと操作できず退屈なので強め
  slope: 20, // 坂で速度に足す重力。大きいほど上りが重く、下りが速い
  slopeAI: 0.5, // 警察と一般車は坂の影響をこの割合にする（上りで置いていかれないように）
  stick: 22, // 路面がこれより速く下へ逃げたら浮く（m/秒²）
  stickAI: 60, // 警察と一般車は浮きにくくする（橋から落ちないように）
  airSteer: 0.35, // 浮いている間のハンドルの効き
  landSafe: 12, // 着地の速さ（m/秒）がこれを超えると傷む
};
const WX = 0.8, WZ = 1.4; // 中心から車輪まで（横・前後）

const _s = {}, _w = {};

// 車を (x, z) に置き直す。y は乗せたい面の高さ（省くと、いちばん低い面＝ふつうの道）
export function placeCar(b, x, z, heading, y = 0) {
  b.reset(x, z, heading);
  seatCar(b, y);
}
export function seatCar(b, y = 0) {
  const map = getMap(), s = map.zoneAt(b.x, b.z) ? map.terrain.surfaceAt(b.x, b.z, y, _s) : null;
  b.y = s ? s.y : 0; b.path = s ? s.path : null;
  b.vy = 0; b.air = false; b.airT = 0; b.airH = 0; b.landing = 0; b.splash = false; b.overWater = false;
  b.pitch = 0; b.roll = 0; b.gradX = 0; b.gradZ = 0; b.sus = 0; b.susV = 0;
  b.hs = b.y; b.lx = b.x; b.lz = b.z; b.flat = true;
  if (s) { slopeAt(b, map.terrain); b.hs = b.y; }
}

// 4 輪の下の高さから、路面の高さ・傾きを決める（b.y・pitch・roll・grad はここでは変えず _g に入れる）
const _g = { hs: 0, dF: 0, dL: 0, gx: 0, gz: 0 };
function sampleWheels(b, T, base) {
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading), lx = fz, lz = -fx;
  const h = (sx, sz) => {
    const s = T.surfaceAt(b.x + lx * sx * WX + fx * sz * WZ, b.z + lz * sx * WX + fz * sz * WZ, b.y, _w);
    return s.water || Math.abs(s.y - base) > 1.1 ? base : s.y; // 水の上や段の向こうへ出た車輪は、車の中心の高さとみなす
  };
  const a = h(1, 1), c = h(-1, 1), d = h(1, -1), e = h(-1, -1);
  _g.hs = (a + c + d + e) / 4;
  _g.dF = (a + c - d - e) / (4 * WZ);
  _g.dL = (a + d - c - e) / (4 * WX);
  _g.gx = fx * _g.dF + lx * _g.dL; _g.gz = fz * _g.dF + lz * _g.dL;
  return _g;
}
function slopeAt(b, T) {
  const g = sampleWheels(b, T, b.y);
  b.pitch = Math.atan(g.dF); b.roll = Math.atan(g.dL); b.gradX = g.gx; b.gradZ = g.gz; b.y = g.hs;
}

// 浮いている間の入力：アクセル・ブレーキ・ニトロは効かず、ハンドルは少しだけ効く。地面にいる間は渡された入力をそのまま返す
const _in = {};
export function airInput(b, input) {
  if (!b.air || b.airH < 0.12) return input;
  Object.assign(_in, input);
  _in.throttle = 0; _in.handbrake = false; _in.nitro = false; _in.steer = (input.steer || 0) * GROUND.airSteer;
  return _in;
}

// 車の計算（step と壁の押し戻し）が終わったあとに毎回呼ぶ。ai：警察・一般車なら true
export function groundCar(b, dt, ai = false) {
  const map = getMap();
  const x = b.x, z = b.z;
  const zone = map.zoneAt(x, z);
  if (b.y === undefined || !(b.y > -30 && b.y < 90) || Math.abs(x - b.lx) + Math.abs(z - b.lz) > 9) seatCar(b); // 初めて／壊れた値／離れた場所へ置き直された
  b.lx = x; b.lz = z;
  b.landing = 0;
  if (!zone && !b.air) {
    if (!b.flat) { b.y = 0; b.vy = 0; b.pitch = 0; b.roll = 0; b.gradX = 0; b.gradZ = 0; b.path = null; b.hs = 0; b.airH = 0; b.overWater = false; b.flat = true; }
    if (b.sus !== 0) springs(b, dt);
    return;
  }
  b.flat = false;
  const T = map.terrain;
  const s = zone ? T.surfaceAt(x, z, b.y, _s) : null;
  const water = !!(s && s.water);
  b.path = s ? s.path : null;
  const base = s ? s.y : 0;
  let g;
  if (zone && !water) g = sampleWheels(b, T, base);
  else { g = _g; g.hs = base; g.dF = g.dL = g.gx = g.gz = 0; }
  const vg = b.vx * g.gx + b.vz * g.gz; // 路面に沿って走るときの上下の速さ
  if (!b.air) {
    // 路面の曲がり具合：今の速さで路面に付いていくのに必要な、下向きの加速度
    const need = ((g.gx - b.gradX) * b.vx + (g.gz - b.gradZ) * b.vz) / Math.max(dt, 1e-4);
    if (water || b.y - g.hs > 0.35 || need < -(ai ? GROUND.stickAI : GROUND.stick)) { b.air = true; b.airT = 0; }
    else { b.y = g.hs; b.vy = vg; b.airH = 0; }
  }
  if (b.air) {
    b.vy -= GROUND.gravity * dt;
    b.y += b.vy * dt;
    b.airT += dt;
    b.airH = Math.max(0, b.y - g.hs);
    if (water) {
      b.overWater = true;
      if (b.y < WATER_Y + 1.2) b.splash = true; // 川に落ちた（どうするかは呼び出し側が決める）
    } else if (b.y <= g.hs) {
      b.landing = Math.max(0, vg - b.vy);
      b.y = g.hs; b.vy = vg; b.air = false; b.airH = 0; b.overWater = false;
      b.susV -= Math.min(2.2, b.landing * 0.14);
    }
  }
  b.hs = g.hs;
  // 車体の傾き：地面では路面のとおり、空中では進む向きへゆっくり
  if (b.air) {
    const sp = Math.max(8, Math.hypot(b.vx, b.vz)), k = 1 - Math.exp(-2.2 * dt);
    b.pitch += (clamp(Math.atan2(b.vy, sp), -0.35, 0.3) - b.pitch) * k;
    b.roll += -b.roll * k;
  } else {
    b.pitch = Math.atan(g.dF); b.roll = Math.atan(g.dL);
    // 坂の重力：速さだけを変える（進む向きは変えないので、坂でもドリフトの入り方・抜け方は同じ）。ほぼ止まっているときは滑り落ちない
    if (g.gx !== 0 || g.gz !== 0) {
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 0.6) {
        const a = -GROUND.slope * (ai ? GROUND.slopeAI : 1) * (vg / sp);
        const k = Math.max(0, sp + a * dt) / sp;
        b.vx *= k; b.vz *= k; b.vF *= k;
      }
    }
  }
  b.gradX = g.gx; b.gradZ = g.gz;
  springs(b, dt);
}

// 着地したときの車体の沈み込み（見た目だけ）
function springs(b, dt) {
  if (b.sus === 0 && b.susV === 0) return;
  b.susV += (-b.sus * 260 - b.susV * 18) * dt;
  b.sus = clamp(b.sus + b.susV * dt, -0.16, 0.12);
  if (Math.abs(b.sus) < 0.002 && Math.abs(b.susV) < 0.03) { b.sus = 0; b.susV = 0; }
}

// ── 高さのちがい ──
export const yOf = (b) => b.y || 0;
export const sameLevel = (a, b, h = 2.2) => Math.abs(yOf(a) - yOf(b)) < h;
// 別の階（高架の上と下・トンネルの中と丘の上）にいるとき、道のりとして何 m 余分に離れているとみなすか
export function layerGap(a, b) {
  const pa = a.path || null, pb = b.path || null;
  const dy = Math.abs(yOf(a) - yOf(b));
  return pa !== pb && dy > 3 ? dy * 8 : 0;
}
