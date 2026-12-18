// 当たり判定。町の設計図（src/world/map.js）の多角形（建物・コンテナ・中の島・海）を使う。
//  ・solidAt(x, z, margin)：margin が 0 なら多角形で正確に、margin があれば 1m 方眼の「建物からの距離」で速く調べる
//  ・penetration：めり込んだ点を、いちばん近い縁へ押し出す向きと深さ（車の押し戻しに使う）
import { getMap } from '../world/map.js';

const map = getMap();

export function solidAt(x, z, margin = 0) {
  if (margin <= 0) return !!map.insideObstacle(x, z);
  return map.clearanceAt(x, z) < margin;
}

const _pen = { nx: 0, nz: 0, depth: 0 };
export function penetration(x, z) {
  return map.penetration(x, z, _pen);
}

export function lineClear(ax, az, bx, bz, margin = 1.5, step = 2) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const n = Math.max(1, Math.ceil(len / step));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    if (map.clearanceAt(ax + dx * t, az + dz * t) < margin) return false;
  }
  return true;
}

// 任意の点を最寄りの道路の車線上にスナップし、走行方向（heading）も返す
export function snapToLane(x, z, towardX, towardZ, r = Math.random) {
  return map.snapToLane(x, z, towardX, towardZ, r);
}

// 車体の四隅などのサンプル点で建物との衝突を解決する。最大衝撃速度と接触点を返す。
// 公園の木（直径 1.7m）やベンチのような小さな物が、点の間をすり抜けないよう、側面に 4 点を足してある（点の間隔は最大 1.2m）
const SAMPLES = [
  [1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1], [0, -1], [1, 0], [-1, 0],
  [1, 0.5], [-1, 0.5], [1, -0.5], [-1, -0.5],
  [0, 0], // 車の中心：体当たりなどで細い物の中へ押し込まれても、必ず外へ出す
];
export function resolveBuildings(car, out) {
  out.impact = 0;
  out.hit = false;
  for (let iter = 0; iter < 2; iter++) {
    const h = car.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const lx = Math.cos(h), lz = -Math.sin(h);
    for (const [sx, sz] of SAMPLES) {
      const ox = sx * car.halfW, oz = sz * car.halfL;
      const px = car.x + lx * ox + fx * oz;
      const pz = car.z + lz * ox + fz * oz;
      const p = penetration(px, pz);
      if (!p) continue;
      // 深すぎる押し出し（車体の幅以上）は、すり抜けて反対側に出たもの。浅い向きへ戻すため上限をつける
      const depth = Math.min(p.depth, 3);
      car.x += p.nx * depth;
      car.z += p.nz * depth;
      const vn = car.vx * p.nx + car.vz * p.nz;
      if (vn < 0) {
        const e = 0.25;
        const jx = -(1 + e) * vn * p.nx, jz = -(1 + e) * vn * p.nz;
        car.vx += jx;
        car.vz += jz;
        // 接線方向の摩擦
        const tx = -p.nz, tz = p.nx;
        const vt = car.vx * tx + car.vz * tz;
        car.vx -= tx * vt * 0.12;
        car.vz -= tz * vt * 0.12;
        // 角の衝突で車体が回る
        const rx = px - car.x, rz = pz - car.z;
        car.yawRate += (rz * jx - rx * jz) * 0.06;
        if (car.bump) car.bump(-vn); // ぶつかってすべったときは、ドリフトの曲がり方にしない
        if (-vn > out.impact) {
          out.impact = -vn;
          out.x = px; out.z = pz; out.nx = p.nx; out.nz = p.nz;
          out.scrape = Math.abs(vt);
        }
        out.hit = true;
      }
    }
  }
  return out;
}
// 車同士：前後 2 つの円で近似
const _ca = [0, 0, 0, 0], _cb = [0, 0, 0, 0];
function circles(car, arr) {
  const fx = Math.sin(car.heading) * 1.15, fz = Math.cos(car.heading) * 1.15;
  arr[0] = car.x + fx; arr[1] = car.z + fz; arr[2] = car.x - fx; arr[3] = car.z - fz;
}
export function collideCars(a, b, out) {
  const dx0 = b.x - a.x, dz0 = b.z - a.z;
  if (dx0 * dx0 + dz0 * dz0 > 36) return 0;
  circles(a, _ca); circles(b, _cb);
  const R = 2.15;
  let best = 0, bnx = 0, bnz = 0, cx = 0, cz = 0;
  for (let i = 0; i < 4; i += 2) {
    for (let j = 0; j < 4; j += 2) {
      const dx = _cb[j] - _ca[i], dz = _cb[j + 1] - _ca[i + 1];
      const d = Math.hypot(dx, dz);
      if (d < R && R - d > best) {
        best = R - d;
        bnx = d > 1e-4 ? dx / d : 1; bnz = d > 1e-4 ? dz / d : 0;
        cx = (_ca[i] + _cb[j]) / 2; cz = (_ca[i + 1] + _cb[j + 1]) / 2;
      }
    }
  }
  if (best <= 0) return 0;
  const ima = 1 / a.mass, imb = 1 / b.mass, sum = ima + imb;
  a.x -= bnx * best * (ima / sum); a.z -= bnz * best * (ima / sum);
  b.x += bnx * best * (imb / sum); b.z += bnz * best * (imb / sum);
  const vrel = (b.vx - a.vx) * bnx + (b.vz - a.vz) * bnz;
  if (vrel >= 0) return 0;
  const e = 0.3;
  const J = (-(1 + e) * vrel) / sum;
  a.vx -= J * ima * bnx; a.vz -= J * ima * bnz;
  b.vx += J * imb * bnx; b.vz += J * imb * bnz;
  // スピン
  const rax = cx - a.x, raz = cz - a.z, rbx = cx - b.x, rbz = cz - b.z;
  a.yawRate += (raz * -J * bnx - rax * -J * bnz) * 0.05 * ima;
  b.yawRate += (rbz * J * bnx - rbx * J * bnz) * 0.05 * imb;
  if (a.bump) a.bump(-vrel);
  if (b.bump) b.bump(-vrel);
  if (out) { out.x = cx; out.z = cz; out.nx = bnx; out.nz = bnz; }
  return -vrel;
}
