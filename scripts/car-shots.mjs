// 車の見た目の自己評価用：UI を隠して、プレイヤー車（横・斜め前・斜め後ろ・近距離・遠距離）とパトカーを撮る。
// 使い方: npm run build && node scripts/car-shots.mjs [接頭辞]   → screenshots/car-<接頭辞>-*.png
// QUERY='nocopmodel' を付けると、パトカーの GLB 読み込み失敗時（自作パトカー）を撮る
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4177), TAG = process.argv[2] || 'v';
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe', detached: true });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
await page.goto(`http://localhost:${PORT}/?test=1&${process.env.QUERY || ''}`);
await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 30000 });
await page.addStyleTag({ content: '.layer,#mute,#hud,.hud{display:none!important}' });
await page.evaluate(() => {
  const { game, chase } = window.__NE;
  chase.updateTitle = () => {};
  const B = game.player.body;
  if (!game.police.units.length) game.police.spawn(B, game.difficulty(), true);
  const u = game.police.units[0].body;
  u.x = B.x + 9; u.z = B.z + 2; u.heading = B.heading; u.vx = u.vz = 0;
});
// [名前, 対象, 横, 高さ, 前後, 注視点の高さ, fov]
const views = [
  ['side', 'P', 6.2, 1.0, 0, 0.6, 40], ['front34', 'P', 3.6, 1.3, 5.2, 0.6, 40], ['rear34', 'P', -3.4, 1.5, -5.4, 0.7, 40],
  ['close', 'P', 1.7, 0.9, 2.9, 0.55, 45], ['far', 'P', 9, 4.5, -16, 0.6, 40],
  ['cop-side', 'C', 6.2, 1.1, 0, 0.7, 40], ['cop-front34', 'C', 3.8, 1.5, 5.6, 0.7, 40], ['cop-rear34', 'C', -3.6, 1.7, -5.6, 0.8, 40],
];
for (const [name, who, dx, dy, dz, ly, fov] of views) {
  await page.evaluate(([who, dx, dy, dz, ly, fov]) => {
    const { game, camera } = window.__NE;
    // プレイヤー車を撮るときは、パトランプの光が当たらないようにパトカーを遠ざける
    const P = game.player.body, u = game.police.units[0].body;
    u.x = P.x + (who === 'P' ? 60 : 9); u.z = P.z + 2;
    const b = who === 'P' ? game.player.body : game.police.units[0].body;
    const s = Math.sin(b.heading), c = Math.cos(b.heading);
    camera.position.set(b.x + c * dx + s * dz, dy, b.z - s * dx + c * dz);
    camera.lookAt(b.x, ly, b.z);
    camera.fov = fov; camera.updateProjectionMatrix();
  }, [who, dx, dy, dz, ly, fov]);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `screenshots/car-${TAG}-${name}.png` });
}
const info = await page.evaluate(() => ({ cop: window.__NE.game.police.units[0].model.spinScale ? 'glb' : 'procedural', draw: window.__NE.debugState().drawCalls }));
console.log(JSON.stringify(info));
console.log(errors.length ? 'MESSAGES\n' + errors.join('\n') : 'no errors');
await browser.close(); try { process.kill(-server.pid); } catch {}
process.exit(0);
