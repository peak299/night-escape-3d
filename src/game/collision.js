// 当たり判定。町の設計図（src/world/map.js）の多角形（建物・コンテナ・中の島・海）を使う。
//  ・solidAt(x, z, margin)：margin が 0 なら多角形で正確に、margin があれば 1m 方眼の「建物からの距離」で速く調べる
//  ・penetration：めり込んだ点を、いちばん近い縁へ押し出す向きと深さ（車の押し戻しに使う）
// 高さ（5 段階目）：y を渡すと、その高さの面（高架の上・トンネルの中・地面）で調べる。渡さなければ地面。
import { getMap } from '../world/map.js';
import { ELEV } from '../world/terrain.js';

const map = getMap();
const T = map.terrain;

export function solidAt(x, z, margin = 0, y) {
  if (margin <= 0) return !!map.insideObstacle(x, z, y);
  return map.clearanceAt(x, z, y) < margin;
}

const _pen = { nx: 0, nz: 0, depth: 0 };
export function penetration(x, z, y, path, overWater) {
  return map.penetration(x, z, _pen, y, path, overWater);
}

// 点 (x, z) のそばにある重なる道のうち、高さ y の車（中心の z = cz）が走っているもの。
// 車の中心がもう手すりの外に出ていたら null（落ちていく途中の車を、内側へ引き戻さない）
function pathNear(x, z, y, cz) {
  const ps = T.pathsAt(x, z, 3);
  if (ps) for (const p of ps) if (Math.abs(p.y(x) - y) < 1.2 && Math.abs(cz - p.z) < p.half + 0.3) return p;
  return null;
}

// (ax, az) から (bx, bz) まで、車がまっすぐ走って行けるか。
// ya・yb：両端の高さ。路面をたどって高さを追いかけ、段差（擁壁・高架の下と上の境目）があるか、着いた所の高さが違えば「行けない」
const _ls = {};
export function lineClear(ax, az, bx, bz, margin = 1.5, step = 2, ya, yb) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const n = Math.max(1, Math.ceil(len / step));
  let y = ya === undefined ? 0 : ya;
  for (let i = 1; i <= n; i++) {
    const t = i / n, x = ax + dx * t, z = az + dz * t;
    if (map.zoneAt(x, z)) {
      const s = T.surfaceAt(x, z, y, _ls, 1, 0);
      if (Math.abs(s.y - y) > 0.3 + step * 0.3) return false;
      y = s.y;
      if ((s.path ? s.path.half - Math.abs(z - s.path.z) : map.clearanceAt(x, z)) < margin) return false;
    } else { y = 0; if (map.clearanceAt(x, z) < margin) return false; }
  }
  return yb === undefined || Math.abs(yb - y) < 1.6;
}

// 見通し：(ax, az) の高さ ya の車から、(bx, bz) の高さ yb の車が見えるか（目と車体の高さは路面から 1.2m）。
// 平地では今までどおり「建物から 0.8m 以上離れた線」。高さのある場所では、丘の土・高架の床と手すり・トンネルの土がさえぎる
const EYE = 1.2;
export function sightClear(ax, ya, az, bx, yb, bz) {
  const dx = bx - ax, dz = bz - az, dy = yb - ya;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 3));
  for (let i = 1; i <= n; i++) {
    const t = i / n, x = ax + dx * t, z = az + dz * t;
    if (!map.zoneAt(x, z)) { if (map.clearanceAt(x, z) < 0.8) return false; continue; }
    const y = ya + dy * t + EYE;
    if (T.inTunnel(x, z, y)) continue;
    if (y < T.groundY(x, z) + 0.2) return false; // 土の中
    if (y < T.hillY(x, z) + 0.2 && !T.inCut(x, z)) return false;
    if (map.landAt(x, z) === 3) return false; // 建物
  }
  if (T.f.elevated && (ya > 3 || yb > 3)) {
    // 高架：床（z の幅いっぱい）と、両側の手すりの面を横切るか
    const inX = (x) => x > ELEV.deck0 && x < ELEV.deck1;
    const top = ELEV.top, slab = top - 0.4;
    if (dy !== 0) { const t = (slab - ya - EYE) / dy; if (t > 0 && t < 1 && inX(ax + dx * t) && Math.abs(az + dz * t - ELEV.z) < ELEV.half + 0.5) return false; }
    if (dz !== 0) for (const s of [-1, 1]) {
      const t = (ELEV.z + s * (ELEV.half + 0.25) - az) / dz, y = ya + dy * t + EYE;
      if (t > 0 && t < 1 && inX(ax + dx * t) && y > top - ELEV.thick && y < top + ELEV.rail) return false;
    }
  }
  return true;
}

// 任意の点を最寄りの道路の車線上にスナップし、走行方向（heading）も返す
export function snapToLane(x, z, towardX, towardZ, r = Math.random, y) {
  return map.snapToLane(x, z, towardX, towardZ, r, y);
}

// 車体の四隅などのサンプル点で建物との衝突を解決する。最大衝撃速度と接触点を返す。
// 公園の木（直径 1.7m）やベンチのような小さな物が、点の間をすり抜けないよう、側面に 4 点を足してある（点の間隔は最大 1.2m）
const SAMPLES = [
  [1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1], [0, -1], [1, 0], [-1, 0],
  [1, 0.5], [-1, 0.5], [1, -0.5], [-1, -0.5],
  [0, 0], // 車の中心：体当たりなどで細い物の中へ押し込まれても、必ず外へ出す
];
// ai：警察・一般車。浮いていても手すりを越えられないように、路面の高さで調べる
// 警察と一般車は 1 コマに 1 回しか動かさないので、コマ数が低いと 1 回で 2〜3m 進み、手すりやトンネルの壁を飛び越えることがある。
// 前のコマで高架の上・坂道・トンネル・切り通しにいて、宙に浮いていないなら、車の中心を壁の内側に戻す（はね返りは下の押し戻しが計算する）
function holdInside(car) {
  if (car.air || car.lx === undefined || Math.abs(car.x - car.lx) > 9 || !map.zoneAt(car.lx, car.lz)) return;
  const p = T.corridorAt(car.lx, car.lz, car.y);
  if (!p || car.x < p.x0 || car.x > p.x1) return;
  // 車の角が壁に 0.6m より深く入らない所まで戻す（壁の厚みの半分を越えると、押し戻しが外側へ向いてしまう）
  const ext = Math.abs(Math.sin(car.heading)) * car.halfW + Math.abs(Math.cos(car.heading)) * car.halfL;
  const lim = Math.min(p.half - 0.3, p.half + 0.6 - ext), o = car.z - p.z;
  if (Math.abs(o) > lim) car.z = p.z + Math.sign(o) * lim;
}

export function resolveBuildings(car, out, ai = false) {
  out.impact = 0;
  out.hit = false;
  if (ai) holdInside(car);
  const cy = car.y === undefined ? undefined : ai ? Math.min(car.y, car.hs) : car.y;
  for (let iter = 0; iter < 2; iter++) {
    const h = car.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const lx = Math.cos(h), lz = -Math.sin(h);
    for (const [sx, sz] of SAMPLES) {
      const ox = sx * car.halfW, oz = sz * car.halfL;
      const px = car.x + lx * ox + fx * oz;
      const pz = car.z + lz * ox + fz * oz;
      const p = cy === undefined || !map.zoneAt(px, pz) ? penetration(px, pz) : penetration(px, pz, cy, pathNear(px, pz, cy, car.z), car.overWater);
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
          out.x = px; out.y = car.y || 0; out.z = pz; out.nx = p.nx; out.nz = p.nz;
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
  if (Math.abs((a.y || 0) - (b.y || 0)) > 1.9) return 0; // 高さが違う（高架の上と下・飛び越えた）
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
  if (out) { out.x = cx; out.y = ((a.y || 0) + (b.y || 0)) / 2; out.z = cz; out.nx = bnx; out.nz = bnz; }
  return -vrel;
}
