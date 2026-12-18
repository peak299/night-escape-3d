// カメラワークの確認：決まった走り（直線 → ドリフト → 戻す → ニトロ → S 字 → ロータリー → 後ろからパトカー）を、
// 物理とカメラだけで 60 分の 1 秒ずつ進め、カメラの向きが回る速さ・視野角の変わる速さ（酔いやすさの目安）を数える。
// 途中の場面を止めて撮影もする（screenshots/cam-<名前>-*.png）。
// 使い方: npm run build && node scripts/camera-check.mjs [名前]   （SHOTS=0 で撮影なし）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4176), NAME = process.argv[2] || 'a';
mkdirSync('screenshots', { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock', ...(process.env.OUTDIR ? ['--outDir', process.env.OUTDIR] : [])], { stdio: 'ignore', detached: true });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${PORT}/?test=1&hq&quality=standard`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.keyboard.press('Enter');
await page.waitForTimeout(3600);

// 走りの台本：[秒, 入力]。stop の場面で止めて撮る
const SCRIPT = [
  { t: 1.5, in: { throttle: 1 }, name: 'straight', stop: true },
  { t: 1.1, in: { throttle: 1, steer: 1 }, name: 'drift', stop: true },
  { t: 1.0, in: { throttle: 1 } },
  { t: 1.4, in: { throttle: 1, nitro: true }, name: 'nitro', stop: true },
  { t: 0.5, in: { throttle: 1, steer: -1 } }, { t: 0.5, in: { throttle: 1, steer: 1 } }, { t: 0.5, in: { throttle: 1, steer: -1 } }, { t: 0.5, in: { throttle: 1 } },
];
const resultP = page.evaluate(async ({ SCRIPT, shots }) => {
  const NE = window.__NE, g = NE.game, B = g.player.body, cam = NE.camera, chase = NE.chase;
  g.state = 'paused'; NE.debugNoWalls(true);
  g.police.reset();
  const v = new (cam.position.constructor)();
  const stats = { maxYawRate: 0, sumYawRate2: 0, n: 0, maxYawAcc: 0, maxFovRate: 0, maxPosAcc: 0, fovMin: 999, fovMax: 0 };
  let lastYaw = null, lastRate = 0, lastFov = cam.fov, lastPos = null, lastVel = null;
  const meas = (dt) => {
    cam.getWorldDirection(v);
    const yaw = Math.atan2(v.x, v.z);
    if (lastYaw !== null) {
      let d = yaw - lastYaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      const rate = (d / dt) * 180 / Math.PI;
      stats.maxYawRate = Math.max(stats.maxYawRate, Math.abs(rate)); stats.sumYawRate2 += rate * rate; stats.n++;
      stats.maxYawAcc = Math.max(stats.maxYawAcc, Math.abs(rate - lastRate) / dt); lastRate = rate;
      stats.maxFovRate = Math.max(stats.maxFovRate, Math.abs(cam.fov - lastFov) / dt);
    }
    const p = cam.position.clone();
    if (lastPos) { const vel = p.clone().sub(lastPos).divideScalar(dt); if (lastVel) stats.maxPosAcc = Math.max(stats.maxPosAcc, vel.clone().sub(lastVel).length() / dt); lastVel = vel; }
    lastPos = p; lastYaw = yaw; lastFov = cam.fov; stats.fovMin = Math.min(stats.fovMin, cam.fov); stats.fovMax = Math.max(stats.fovMax, cam.fov);
  };
  const dt = 1 / 60;
  const cut = () => { lastYaw = null; lastPos = null; lastVel = null; lastRate = 0; lastFov = cam.fov; }; // 場面の切り替え（瞬間移動）は数えない
  const drive = (sec, input, opts = {}) => {
    for (let i = 0; i < Math.round(sec * 60); i++) {
      B.step(dt, { throttle: 0, steer: 0, handbrake: false, nitro: false, ...input });
      chase.update(dt, B, { nitro: !!input.nitro, shake: 0, ...opts });
      meas(dt);
    }
  };
  const frames = [];
  const snap = async (name) => {
    if (!shots) return;
    const S = { x: B.x, z: B.z, h: B.heading };
    g.updateEffects(0); g.police.sync(0.016, cam.position); // 車の見た目を今の位置へ
    await new Promise((r) => setTimeout(r, 900));
    frames.push({ name, fov: Math.round(cam.fov), x: Math.round(S.x), z: Math.round(S.z) });
    window.__SNAP = name;
    await new Promise((r) => { window.__SNAPDONE = r; });
  };
  // 1. 大通りを北へ
  B.reset(-2.5, -520, 0); B.vx = 0; B.vz = 30; chase.snap(B); cut();
  for (const s of SCRIPT) drive(s.t, s.in);
  // 撮影用の短い場面（交差点の手前からドリフト・ニトロ）
  B.reset(-2.5, -560, 0); B.vx = 0; B.vz = 40; chase.snap(B); cut(); drive(1.0, { throttle: 1 }); await snap('straight');
  B.reset(-2.5, -545, 0); B.vx = 0; B.vz = 50; chase.snap(B); cut(); drive(0.3, { throttle: 1 }); drive(0.55, { throttle: 1, steer: 1 }); await snap('drift');
  B.reset(-2.5, -580, 0); B.vx = 0; B.vz = 55; chase.snap(B); cut(); drive(1.2, { throttle: 1, nitro: true }); await snap('nitro');
  // 2. ロータリー（輪の上を反時計回り）
  // 輪の上を 22 m/秒で回る（位置と向きを直接決める）
  let ang = -Math.PI / 2; chase.snap(B); let first = true;
  for (let i = 0; i < 150; i++) {
    const w = 22 / 32; ang += w * dt;
    B.x = Math.cos(ang) * 32; B.z = Math.sin(ang) * 32; B.vx = -Math.sin(ang) * 22; B.vz = Math.cos(ang) * 22;
    B.heading = Math.atan2(B.vx, B.vz); B.vF = 22; B.pathRate = -w; B.yawRate = -w; B.drift = 0;
    if (first) { chase.snap(B); cut(); first = false; }
    chase.update(dt, B, { nitro: false, shake: 0 }); meas(dt);
  }
  await snap('ring');
  // 3. 後ろからパトカーが迫る（直線、パトカーは右後ろ 10m）
  B.reset(-2.5, -330, 0); B.vx = 0; B.vz = 35; chase.snap(B); cut();
  const d0 = g.difficulty(); const u = g.police.pool.find((p) => !p.active); g.police.activate(u, 0.5, -342, 0, d0);
  for (let i = 0; i < 120; i++) {
    B.step(dt, { throttle: 0.6 }); u.body.x = B.x + 3; u.body.z = B.z - 10; u.body.heading = 0; u.body.vx = 0; u.body.vz = B.vz + 2;
    chase.update(dt, B, { nitro: false, shake: 0, threat: 1, threatSide: 1 }); meas(dt);
  }
  g.police.sync(0.016, cam.position);
  await snap('threat');
  // 4. スローの間（寄る・FOV）
  for (let i = 0; i < 40; i++) { B.step(dt, { throttle: 0.6 }); chase.update(dt, B, { nitro: false, shake: 0, slow: 1 }); meas(dt); }
  await snap('slow');
  NE.debugNoWalls(false);
  return { stats: { maxYawRateDeg: Math.round(stats.maxYawRate), rmsYawRateDeg: +(Math.sqrt(stats.sumYawRate2 / Math.max(1, stats.n))).toFixed(1), maxYawAccDeg: Math.round(stats.maxYawAcc), maxFovRate: +stats.maxFovRate.toFixed(1), fovRange: [Math.round(stats.fovMin), Math.round(stats.fovMax)], maxPosAcc: Math.round(stats.maxPosAcc) }, frames };
}, { SCRIPT, shots: process.env.SHOTS !== '0' }).catch((e) => ({ error: e.message }));
// 撮影の合図を待って撮る（ページの中の台本は撮り終わるまで待つ）
let done = false; resultP.then(() => { done = true; });
while (!done) {
  await new Promise((r) => setTimeout(r, 200));
  const name = await page.evaluate(() => window.__SNAP).catch(() => null);
  if (name) {
    await page.screenshot({ path: `screenshots/cam-${NAME}-${name}.png` });
    await page.evaluate(() => { window.__SNAP = null; window.__SNAPDONE(); });
  }
}
const result = await resultP;
console.log(JSON.stringify(result));
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); try { process.kill(-server.pid); } catch {}
process.exit(0);
