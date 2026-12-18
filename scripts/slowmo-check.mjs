// スローモーションの確認：場面を作って、ゲームの時間を 60 分の 1 秒ずつ進め、
//   ・発動したか（種類）・いちばん遅いときの時間の倍率・続いた長さ（実時間）・クールダウン
//   ・スロー中はプレイヤーもパトカーも同じ倍率で遅くなるか
// を数える。使い方: npm run build && node scripts/slowmo-check.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4179);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${PORT}/?test=1`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.keyboard.press('Enter');
await page.waitForTimeout(3600);

const out = await page.evaluate(() => {
  const NE = window.__NE, g = NE.game, B = g.player.body, S = g.slowmo, P = g.police;
  const dt = 1 / 60;
  // 1 フレーム進める（入力を指定）。プレイヤーの入力はゲームの入力の代わりに自動運転の口を使う
  let input = { throttle: 0, steer: 0, nitro: false };
  g.autopilot = true; g.autoDrive = () => input;
  const prep = (x, z, h, sp) => {
    g.restart(); g.state = 'playing'; g.time = 40; P.reset(); S.reset();
    for (const c of g.traffic.cars) { c.active = false; c.model.group.visible = false; }
    B.reset(x, z, h); B.vx = Math.sin(h) * sp; B.vz = Math.cos(h) * sp; g.player.health = 100; g.lastHitT = -99;
  };
  const watch = (sec) => {
    const r = { minScale: 1, slowSec: 0, kinds: [], copScaled: null };
    for (let i = 0; i < sec * 60; i++) {
      const before = S.count;
      g.update(dt, dt);
      if (S.count > before) r.kinds.push(S.kind);
      r.minScale = Math.min(r.minScale, g.timeScale);
      if (S.k > 0) r.slowSec += dt;
    }
    r.minScale = +r.minScale.toFixed(2); r.slowSec = +r.slowSec.toFixed(2);
    return r;
  };
  const res = {};
  // 1. 危機一髪：大通りの建物のすぐ横（車体と壁の間 0.5m 前後）を 150 km/h で抜け、道の中央へ戻る
  // 壁の面（建物からの距離が 0 になる x）を探し、車体の右側と壁の間が約 0.55m になる位置に置く
  let x0 = null; const z0 = -300;
  for (let x = 2; x < 40; x += 0.05) {
    let c = Infinity; for (let dz = 0; dz <= 30; dz += 1) c = Math.min(c, NE.clear(x, z0 + dz));
    if (c <= 0) { x0 = x - B.halfW - 0.55; break; }
  }
  g.traffic.update = () => {}; // 一般車は出さない
  const hitLog = []; const oh = g.onPlayerHit.bind(g); g.onPlayerHit = (imp, c, kind) => { hitLog.push(kind + ':' + imp.toFixed(1)); return oh(imp, c, kind); };
  if (x0 !== null) {
    prep(x0, z0, 0, 42);
    input = { throttle: 1, steer: 0 }; let a = watch(0.25);
    input = { throttle: 1, steer: x0 > 0 ? 0.6 : -0.6 }; const b = watch(0.3);
    input = { throttle: 0, steer: x0 > 0 ? -0.6 : 0.6 }; const c = watch(0.5);
    res.closeCall = { x0: +x0.toFixed(1), closeCalls: g.closeCalls, kinds: [...a.kinds, ...b.kinds, ...c.kinds], minScale: Math.min(a.minScale, b.minScale, c.minScale), slowSec: +(a.slowSec + b.slowSec + c.slowSec).toFixed(2), hits: hitLog };
  } else res.closeCall = 'no wall found';
  // 2. 長いドリフト（壁を切って、200 km/h でフルに 2.2 秒切ってから戻す）
  prep(-2.5, -560, 0, 55); NE.debugNoWalls(true);
  input = { throttle: 1, steer: 1 }; const d1 = watch(2.2);
  input = { throttle: 1, steer: 0 }; const d2 = watch(1.5);
  NE.debugNoWalls(false);
  res.drift = { kinds: [...d1.kinds, ...d2.kinds], minScale: d2.minScale, slowSec: d2.slowSec };
  // 3. パトカーのクラッシュ → スロー。スロー中はパトカーもプレイヤーも同じ倍率で遅くなるか
  prep(-2.5, -330, 0, 30);
  const u = P.pool.find((p) => !p.active); P.activate(u, -2.5, -300, Math.PI, g.difficulty()); u.body.vx = 0; u.body.vz = -30; u.dist = 30;
  input = { throttle: 0, steer: 0 };
  g.copCrashed(u, 'COP CRASHED +300', 300);
  const pz0 = B.z, cz0 = u.body.z; g.update(dt, dt); g.update(dt, dt);
  for (let i = 0; i < 8; i++) g.update(dt, dt);
  const scaleMid = g.timeScale;
  const p1 = { x: B.x, z: B.z, v: B.speed }, c1 = { x: u.body.x, z: u.body.z, v: u.body.speed };
  g.update(dt, dt);
  const pStep = Math.hypot(B.x - p1.x, B.z - p1.z), cStep = Math.hypot(u.body.x - c1.x, u.body.z - c1.z);
  const rest = watch(1.0);
  res.copCrash = { triggered: S.log.includes('copCrash'), timeScaleAtMid: +scaleMid.toFixed(2), playerStepRatio: +(pStep / (p1.v / 60)).toFixed(2), copStepRatio: +(cStep / (c1.v / 60)).toFixed(2), slowSec: rest.slowSec };
  // 4. クールダウン：続けて 2 回起こしても 1 回だけ
  prep(-2.5, -330, 0, 30); input = { throttle: 0, steer: 0 };
  const okA = S.trigger('nearMiss'); watch(0.3); const okB = S.trigger('drift'); watch(1.5); const okC = S.trigger('drift');
  res.cooldown = { first: okA, during: okB, rightAfter: okC };
  // 5. OFF にすると出ない
  g.gtune.slowOn = 0; S.reset(); const off = S.trigger('drift'); g.gtune.slowOn = 1;
  res.offBlocks = !off;
  g.autopilot = false;
  return res;
});
console.log(JSON.stringify(out, null, 1));
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); try { process.kill(-server.pid); } catch {}
process.exit(0);
