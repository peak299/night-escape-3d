// 高さのある場所での、ゲームのルールを実際のゲームで確かめる（5 段階目）
//   落ちたとき
//   ・プレイヤーが川に落ちる → 耐久 -30、最後に走っていた道に戻る、ゲームは続く。耐久が少なければゲームオーバー
//   ・プレイヤーが高架から飛び降りる → 下の道に着地して、そのまま走れる
//   ・警察の車が川に落ちる → 退場する（沈んだまま残らない）
//   捕まる・逃げ道
//   ・トンネルの壁・切り通しの壁・高架の手すりに張り付いて止まっても、平地と同じように捕まる
//   ・高架の上で止まっていても、下にいる警察が坂道へ回って捕まえに来る
//   ・坂道の壁ごしには捕まらない
//   警察
//   ・検問は、トンネル・切り通し・川の上には置かれない
//   ・コマ数が低い（20fps）ときに壁へ突っ込んでも、手すりやトンネルの壁を突き抜けない
//   ・坂道と建物のすき間には入れず、上から落ちても道に戻れる
//   ・高架から落ちた一般車は、下の道を走り続ける。高架で車線を変えるだけでは CLOSE CALL にならない
//   ・高架の上でパトカー同士がぶつかっても、下の道のプレイヤーにボーナスは入らない
// 使い方: npm run build && node scripts/height-rules.mjs （BASE_URL=公開版、DIST=別のビルド、SEEDS=回数、ONLY=fall,wall,deck,rule,block,breach）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.PORT || 4183), BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock', ...(process.env.DIST ? ['--outDir', process.env.DIST] : [])], { stdio: 'ignore', detached: true });
process.on('exit', () => { try { server && process.kill(-server.pid, 'SIGTERM'); } catch {} });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`${BASE}?test=1&quality=low&guard=0`);
await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });
const only = process.env.ONLY ? process.env.ONLY.split(',') : ['fall', 'wall', 'deck', 'rule', 'block', 'breach'];
const res = await page.evaluate(([only, SEEDS]) => {
  const NE = window.__NE, g = NE.game, T = NE.city.map.terrain, out = [];
  const ok = (c, n, e = '') => out.push([!!c, n, e]);
  let s = 1; const seed = (n) => { s = 1000 + n * 7919; }; Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647); // 毎回同じ条件
  const begin = (x, z, h, y) => { g.restart(); g.state = 'playing'; g.time = 5; g.autopilot = true; g.autoDrive = () => ({ throttle: 0, steer: 0, nitro: false }); g.police.reset(); NE.place(x, z, h, y); };
  const run = (sec, f) => { for (let i = 0; i < sec * 60; i++) { g.update(1 / 60, 1 / 60); if (f && f(i)) return i / 60; } return sec; };
  // 車を空中に置く（lx・lz も合わせないと、瞬間移動とみなされて路面に置き直される）
  const toss = (B, x, z, y, vx, vz) => { B.x = B.lx = x; B.z = B.lz = z; B.y = y; B.vx = vx; B.vz = vz; B.vy = 0; B.air = true; B.path = null; B.flat = false; B.overWater = T.inRiver(x, z); };
  // 川の上の空中に置いて落とす
  const drop = (hp) => {
    begin(-240, 387, Math.PI / 2, 0); g.autoDrive = () => ({ throttle: 1, steer: 0, nitro: false }); run(1.2); // 川沿いの通りを走る（戻る場所を覚えさせる）
    g.player.health = hp; g.autoDrive = () => ({ throttle: 0, steer: 0, nitro: false });
    const B = g.player.body; toss(B, B.x, 410, 1.5, 0, 6); // 手すりを越えて川の上へ飛び出した状態
    const from = B.x, t = run(6, () => g.player.health < hp || g.state !== 'playing'); run(1.5);
    return { t, hp: g.player.health, state: g.state, x: B.x, z: B.z, y: B.y, from, spd: B.speed, air: B.air, on: T.heightAt(B.x, B.z, B.y + 0.5), river: T.inRiver(B.x, B.z) };
  };
  if (only.includes('fall')) {
  const a = drop(100);
  ok(a.t > 0.3 && a.hp === 70 && Math.hypot(a.x - a.from, a.z - 387) < 40 && a.state === 'playing' && !a.river && !a.air && Math.abs(a.y - a.on) < 0.1, '川に落ちる：耐久 100 → 70、道に戻って続く', JSON.stringify(a));
  const b = drop(20);
  ok(b.hp <= 0 && b.state !== 'playing', '耐久が少ないと、ゲームオーバー', JSON.stringify(b));
  // 高架の手すりを越えて下へ
  begin(-150, 195, 0, 6.6); run(0.3);
  { const B = g.player.body; toss(B, -138, 201.5, 8, 0, 3); run(2.5); const h = g.player.health; B.heading = Math.PI / 2; g.autoDrive = () => ({ throttle: 1, steer: 0, nitro: false }); run(1.5);
    ok(g.state === 'playing' && B.y < 0.3 && !B.air && h >= 60 && B.speed > 8, '高架から飛び降りる：下の道に着地して続く', JSON.stringify({ hp: h, y: B.y, spd: B.speed, x: B.x, z: B.z })); }
  // 警察が川に落ちる
  begin(-200, 385, 0, 0); run(0.2);
  { const P = g.police; for (const u of [...P.units]) P.despawn(u); const u = P.pool.find((p) => !p.active); P.activate(u, -200, 385, 0, g.difficulty(), 0); toss(u.body, -200, 416, 1.5, 0, 2);
    const t = run(6, () => !u.active);
    ok(!u.active && t > 0.3, '警察の車が川に落ちると退場する', JSON.stringify({ t, active: u.active, x: u.body.x, z: u.body.z })); }
  }

  const P = g.police, B = g.player.body, D = () => g.difficulty();
  const cop = (x, z, h, y, v = 0) => { const u = P.pool.find((p) => !p.active); if (!u) return null; P.activate(u, x, z, h, D(), y); u.body.vx = Math.sin(h) * v; u.body.vz = Math.cos(h) * v; return u; };
  const clearCops = () => { for (const u of [...P.units]) P.despawn(u); };
  const med = (a) => a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)];
  // 止まったプレイヤーが終わるまでの秒数（警察は居場所を知っている。limit 秒で打ち切り）
  const caught = (limit) => { const t = run(limit, () => { P.known = true; P.unseenT = 0; P.evade = 0; P.spawnTimer = 9; P.blockT = 9; P.cutT = 9; return g.state !== 'playing'; }); return { t, how: g.endReason || g.state }; };

  if (only.includes('wall')) {
    // 壁に張り付いて止まる。22〜38m 後ろに 3 台
    for (const [name, on, x, z, y] of [['平地の道ばた（比べる用）', true, 200, 59.2, 0], ['トンネルの壁', T.f.tunnel, 380, -377.7, 0], ['切り通しの壁', T.f.tunnel, 236, -377.7, 0], ['高架の手すり', T.f.elevated, -150, 197.4, 6.6]]) {
      if (!on) continue;
      const ts = [], how = {}; let free = 0;
      for (let k = 0; k < SEEDS; k++) {
        seed(k); begin(x, z, Math.PI / 2, y); g.time = 60; clearCops();
        const zc = y ? 192 : name.startsWith('平地') ? 64 : -384;
        for (let j = 0; j < 3; j++) cop(x - 22 - j * 8, zc + (j % 2 ? -2.6 : 2.6), Math.PI / 2, y, 12);
        const q = caught(25); ts.push(q.t); how[q.how] = (how[q.how] || 0) + 1; if (q.t >= 25) free++;
      }
      // 平地は今までの AI のままなので、比べるための数字だけ出す
      if (name.startsWith('平地')) { ok(true, `参考：${name}`, `まん中の値 ${med(ts).toFixed(1)} 秒・最長 ${Math.max(...ts).toFixed(1)} 秒`); continue; }
      ok(free === 0 && med(ts) < 12, `${name}に張り付いて止まる：捕まる`, `${SEEDS} 回、まん中の値 ${med(ts).toFixed(1)} 秒・最長 ${Math.max(...ts).toFixed(1)} 秒、25 秒たっても自由 ${free} 回 ${JSON.stringify(how)}`);
    }
  }
  if (only.includes('deck') && T.f.elevated) {
    const ts = []; let free = 0;
    for (let k = 0; k < SEEDS; k++) {
      seed(k + 50); begin(-150, 192, Math.PI / 2, 6.6); g.time = 60; clearCops();
      for (const [cx, cz, h] of [[-192, 130, 0], [-96, 250, Math.PI], [-240, 189, 1.57], [-288, 150, 0]]) cop(cx + 3 * (k % 2 ? 1 : -1), cz, h, 0, 10);
      const q = caught(60); ts.push(q.t); if (q.t >= 60) free++;
    }
    ok(free === 0, '高架の上で止まる：下の警察が坂道へ回って来る', `${SEEDS} 回、まん中の値 ${med(ts).toFixed(1)} 秒・最長 ${Math.max(...ts).toFixed(1)} 秒、60 秒たっても自由 ${free} 回`);
  }
  if (only.includes('rule') && T.f.elevated) {
    // 坂道の途中（高さ 1.6m）で止まり、手すり壁の外の地面に警察を置く
    const E = 192, x = -370 + 25; seed(1); begin(x, E + 5, Math.PI / 2, 3); const yR = B.y; clearCops();
    const u = cop(x, E + 10.6, Math.PI / 2, 0); let m = 0;
    run(6, () => { u.body.x = u.body.lx = x; u.body.z = u.body.lz = E + 10.6; u.body.y = 0; u.body.vx = u.body.vz = 0; u.body.path = null; m = Math.max(m, g.bust); return g.state !== 'playing'; });
    ok(m < 0.05 && g.state === 'playing', '坂道の壁ごしには捕まらない', `高さ ${yR.toFixed(1)}m、ゲージ最大 ${m.toFixed(2)}`);
    // 高架の上の衝突
    begin(-150, 192, 0, 0); g.time = 500; clearCops(); const b0 = g.bonus;
    const c1 = cop(-160, 192, Math.PI / 2, 6.6, 22), c2 = cop(-140, 192, -Math.PI / 2, 6.6, 22); run(1.2);
    ok(g.bonus === b0 && c1 && c2, '高架の上のパトカー同士の衝突では、下のプレイヤーにボーナスは入らない', `ボーナス ${g.bonus - b0}`);
    // 坂道の横のすき間（建物との間）に入れない
    let open = 0, n = 0;
    for (const [a, b] of [[-368, -300], [13, 80]]) for (let q = a; q <= b; q += 2) for (const zz of [182, 183, 200.8, 201.4]) { if (zz > 200 && q < 36 && (q < -358 || q > -349)) continue; n++; if (!NE.city.map.insideObstacle(q, zz, 0)) open++; }
    if (T.f.tunnel) for (const [a, b] of [[206, 245], [523, 562]]) for (let q = a; q <= b; q += 2) for (const d of [9.4, 10.1, 10.8]) for (const sd of [-1, 1]) { n++; if (!NE.city.map.insideObstacle(q, -384 + sd * d, T.groundY(q, -384 + sd * d))) open++; }
    ok(open === 0, '高架の坂道・切り通しと、建物のすき間はふさがっている', `${n} 点のうち入れる点 ${open}`);
    // 手すりを越えてそこに落ちても、道に戻れる
    begin(-330, 192, Math.PI / 2, 9); clearCops(); run(1);
    B.x = B.lx = -330; B.z = B.lz = 182.6; B.y = 3; B.vx = B.vz = 0; B.air = true; B.path = null; const hp = g.player.health; run(4);
    ok(!NE.city.map.insideObstacle(B.x, B.z, B.y) && NE.city.map.clearanceAt(B.x, B.z, B.y) > 1 && g.player.health === hp, '植え込みの中に落ちたら、最後に走っていた道に戻る', `${B.x.toFixed(0)},${B.z.toFixed(0)} 高さ ${B.y.toFixed(1)}`);
    // 高架の外側の車線を普通に走る・車線を変えるだけでは CLOSE CALL にならない
    begin(-280, 192, Math.PI / 2, 6.6); clearCops(); g.time = 500; g.lastHitT = -9; const c0 = g.closeCalls;
    for (let i = 0; i < 60 * 7; i++) { for (const c of g.traffic.cars) c.active = false; B.x = -280 + i * 32 / 60; B.z = 192 + 4.85 * Math.sin((i / 60) * 2.4); B.lx = B.x; B.lz = B.z; B.vx = 32; B.vz = 0; B.speed = 32; B.heading = Math.PI / 2; g.checkCloseCall(1 / 60); }
    ok(g.closeCalls === c0, '高架で車線を変えるだけでは CLOSE CALL にならない', `${g.closeCalls - c0} 回`);
    // 高架から落ちた一般車は、下の道に乗り換えて走り続ける
    let stop = 0, cars = 0;
    for (let k = 0; k < 4; k++) {
      seed(k + 9); begin(-150, 120, 0, 0); clearCops(); const c = g.traffic.cars[0], m = NE.city.map;
      for (const o of g.traffic.cars) o.active = false;
      const up = m.snapToLane(-200 + k * 30, 192, 0, 192, Math.random, 6.6);
      NE.placeCar(c.body, up.x, up.z, up.heading, 0); c.nav.reset(up); c.cruise = 14; c.wrecked = 0; c.active = true; c.body.y = 0;
      let still = 0;
      for (let i = 0; i < 60 * 25; i++) { NE.place(c.body.x, c.body.z - 90, 0, 0); P.spawnTimer = 9; clearCops(); g.update(1 / 60, 1 / 60); g.player.health = 100; if (Math.hypot(c.body.vx, c.body.vz) < 1) still++; else still = 0; if (still > 60 * 6) { stop++; break; } if (!c.active) break; }
      cars++;
    }
    ok(stop === 0, '高架から落ちた一般車は、下の道を走り続ける', `${cars} 台のうち止まった車 ${stop}`);
  }
  if (only.includes('block')) {
    let n = 0, bad = 0, where = '';
    const m = NE.city.map; seed(3); begin(0, -224, 0, 0); g.time = 200;
    for (const e of m.edges) for (const dir of [1, -1]) for (let t = 8; t < e.len; t += 24) {
      if (e.oneWay && dir < 0) continue;
      const p = m.lanePoint(e, t, dir, m.lanes(e)[0]);
      NE.place(p.x, p.z, p.heading, p.y); B.vx = Math.sin(p.heading) * 30; B.vz = Math.cos(p.heading) * 30; B.speed = 30;
      clearCops(); P.roadblock = null;
      if (!P.tryRoadblock(B, D())) continue;
      for (const u of P.roadblock.units) { n++; const b = u.body; if (T.inTunnel(b.x, b.z, b.y) || T.inCut(b.x, b.z) || T.inRiver(b.x, b.z) || m.insideObstacle(b.x, b.z, b.y)) { bad++; where = `${b.x.toFixed(0)},${b.z.toFixed(0)}`; } }
    }
    ok(n > 500 && bad === 0, '検問は、トンネル・切り通し・川・物の中に置かれない', `${n} 台のうち ${bad} 台 ${where}`);
  }
  if (only.includes('breach')) {
    // 20fps で、壁ぎわのプレイヤーに 6 台が 25〜60m/s で突っ込む
    const run6 = SEEDS * 8, rnd = () => Math.random();
    for (const [name, on, x0, z0, y, half, xa, xb] of [['トンネル', T.f.tunnel, 400, -384, 0, 7.4, 250, 518], ['切り通し', T.f.tunnel, 226, -384, 0, 7.4, 204, 245], ['高架', T.f.elevated, -140, 192, 6.6, 6.5, -297, 9]]) {
      if (!on) continue;
      let bad = 0, N = 0;
      for (let k = 0; k < run6; k++) {
        seed(k + 200); const h = (Math.PI / 2) * (rnd() < 0.5 ? 1 : -1) + rnd() - 0.5;
        begin(x0, z0 + (rnd() < 0.5 ? -1 : 1) * (half - 1.45 + rnd() * 0.4), h, y); g.time = 200; clearCops();
        for (let j = 0; j < 6; j++) {
          const sd = rnd() < 0.5 ? -1 : 1, x = x0 + sd * (name === '切り通し' ? 8 + j * 2 : 15 + j * 6 + rnd() * 5), z = z0 + (rnd() - 0.5) * 9;
          if (cop(x, z, Math.atan2(B.x - x, B.z - z), y, 25 + rnd() * 35)) N++;
        }
        const inside = new Set();
        for (let i = 0; i < 20 * 4; i++) {
          g.bust = 0; g.player.health = 100; P.known = true; P.unseenT = 0; P.spawnTimer = 9; P.blockT = 9; P.cutT = 9;
          g.update(1 / 20, 1 / 20); if (g.state !== 'playing') g.state = 'playing';
          for (const u of P.units) {
            const b = u.body, dz = Math.abs(b.z - z0);
            if (b.x < xa || b.x > xb) { inside.delete(u); continue; }
            if (inside.has(u) && dz > half + 0.5 && dz < half + 6) { bad++; inside.delete(u); } else if (dz <= half && Math.abs(b.y - y) < 1) inside.add(u);
          }
        }
      }
      ok(bad === 0 && N > 100, `20fps で壁へ突っ込む警察が、${name}の壁を突き抜けない`, `のべ ${N} 台のうち ${bad} 台`);
    }
  }
  return out;
}, [only, Number(process.env.SEEDS || 6)]);
let bad = errors.length;
for (const [c, n, e] of res) { console.log(`${c ? '  ok ' : '  NG '} ${n}  … ${e}`); if (!c) bad++; }
if (errors.length) console.log(errors.slice(0, 3).join('\n'));
console.log(bad ? `NG ${bad} 件` : 'OK');
await browser.close(); process.exit(bad ? 1 : 0);
