// 追跡の見た目を撮る：ヘリのサーチライト・検問・すぐ後ろのパトカー（画面の端と壁に映る赤・青）・横から並ぶパトカー
// 使い方: npm run build && node scripts/chase-shots.mjs [名前]   （QUALITY=high|standard|low。screenshots/chase-<名前>-*.png）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4175), NAME = process.argv[2] || 'a', Q = process.env.QUALITY || 'high';
mkdirSync('screenshots', { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${PORT}/?test=1&hq&quality=${Q}`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.keyboard.press('Enter');
await page.waitForTimeout(3600);

// 場面を作る：プレイヤーを (x, z, heading) に速さ sp で置き、パトカーを相対位置に置いて、ゲームの時間を少し進めてから止めて撮る
async function scene(label, setup) {
  const info = await page.evaluate(setup);
  await page.waitForTimeout(1500);
  const calls = await page.evaluate(() => window.__NE.debugState().drawCalls);
  await page.screenshot({ path: `screenshots/chase-${NAME}-${label}.png` });
  console.log(label, JSON.stringify({ ...info, drawCalls: calls }));
}
const common = `
  const NE = window.__NE, g = NE.game, P = g.police, B = g.player.body;
  g.state = 'playing'; NE.debugAutopilot(false);
  const put = (x, z, h, sp) => { B.reset(x, z, h); B.vx = Math.sin(h) * sp; B.vz = Math.cos(h) * sp; };
  const cop = (rx, rz, dh, sp) => { const d = g.difficulty(); const u = P.pool.find((p) => !p.active); const h = B.heading + dh;
    const fx = Math.sin(B.heading), fz = Math.cos(B.heading), lx = Math.cos(B.heading), lz = -Math.sin(B.heading);
    P.activate(u, B.x + lx * rx + fx * rz, B.z + lz * rx + fz * rz, h, d); u.body.vx = Math.sin(h) * sp; u.body.vz = Math.cos(h) * sp; return u; };
  const run = (sec) => { for (let i = 0; i < sec * 60; i++) g.update(1 / 60, 1 / 60); };
`;
// 1. すぐ後ろに 2 台（画面の端・壁の赤青、後ろ寄りのカメラ）
await scene('behind', new Function(common + `
  P.reset(); g.time = 75; g.heat = 3; put(-2.5, -330, 0, 40); cop(-2.5, -12, 0, 41); cop(3, -20, 0, 41); run(0.6);
  return { cops: P.units.length };`));
// 2. 横に並んで体当たりしにくる
await scene('flank', new Function(common + `
  P.reset(); g.time = 75; g.heat = 3; put(-2.5, -330, 0, 38); const u = cop(-5.5, -3, 0, 40); u.role = 'flank'; run(0.5);
  return { role: u.role, ram: +u.ram.toFixed(2) };`));
// 3. 検問（道の先）
await scene('roadblock', new Function(common + `
  P.reset(); g.time = 75; g.heat = 4; put(-2.5, -420, 0, 30); P.blockT = 0; run(0.05); const ok = !!P.roadblock;
  if (ok) { const rb = P.roadblock; put(rb.x - rb.dx * 45, rb.z - rb.dz * 45, Math.atan2(rb.dx, rb.dz), 25); g.player.body.x += 0; }
  run(0.4); return { roadblock: ok, units: P.roadblock ? P.roadblock.units.length : 0 };`));
// 4. ヘリのサーチライト（高のみ）
await scene('heli', new Function(common + `
  P.reset(); g.time = 75; g.heat = 3; P.engaged = true; put(-2.5, -330, 0, 12); g.heli.reset(B); cop(-2.5, -40, 0, 12); run(7);
  g.state = 'paused';
  // 斜め後ろの高い所から、ヘリとサーチライトが入るように撮る
  const cam = NE.camera; cam.position.set(B.x + 18, 14, B.z - 26); cam.lookAt(B.x, 12, B.z + 10); cam.fov = 70; cam.updateProjectionMatrix();
  return { heli: g.heli.active, enabled: g.heli.enabled, y: Math.round(g.heli.y), lit: g.heli.lit, known: P.known };`));
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); try { process.kill(-server.pid); } catch {}
process.exit(0);
