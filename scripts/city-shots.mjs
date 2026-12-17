// 街並みの見た目の自己評価用：UI を隠して、場所と角度を変えて何枚も撮る。描画回数（ドローコール）も記録する。
// 使い方: npm run build && node scripts/city-shots.mjs <名前>   （QUALITY=high|standard|low, BASE_URL=公開版）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const NAME = process.argv[2] || 'city';
const PORT = Number(process.env.PORT || 4176);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
let server = null;
if (!process.env.BASE_URL) {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe', detached: true });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
}
mkdirSync('screenshots', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const q = process.env.QUALITY ? `&quality=${process.env.QUALITY}` : '';
await page.goto(`${BASE}?test=1&hq=1${q}`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.addStyleTag({ content: '.layer,#mute,#tune-tip,#touch{display:none!important}' });
// 駐車場のある街区を探す
const park = await page.evaluate(() => {
  const { city } = window.__NE;
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const h = ((Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0);
    let x = Math.imul(h ^ (h >>> 13), 1274126177); x = (x ^ (x >>> 16)) >>> 0;
    const v = city.variants[x % city.variants.length];
    const car = v.props.find((p) => p.t === 'car');
    if (car) { const rot = ((x >>> 8) % 4) * Math.PI / 2; const c = Math.cos(rot), s = Math.sin(rot); return { x: (i + 0.5) * 64 + car.x * c + car.z * s, z: (j + 0.5) * 64 - car.x * s + car.z * c }; }
  }
  return { x: 32, z: 32 };
});
// [名前, プレイヤーの位置x, z, カメラ位置, 注視点, fov]
const views = [
  ['street', 0, 0, [2, 1.6, -18], [-3, 3, 40], 60],
  ['chase', 0, 120, [-2.2, 2.6, 113], [-2.2, 1.2, 128], 62],
  ['intersection', 64, 64, [70, 5, 40], [56, 2, 80], 60],
  ['storefront', 0, 200, [-6, 1.7, 188], [-18, 3.5, 205], 55],
  ['shops', 0, 260, [-3.5, 2.2, 252], [-12, 2.8, 262], 60],
  ['aerial', 0, 0, [60, 70, -60], [0, 0, 40], 55],
  ['parking', park.x, park.z, [park.x + 10, 4.5, park.z - 10], [park.x, 0.5, park.z], 55],
  ['sky', 0, 0, [0, 2, 0], [-38, 42, -56], 70],
  ['moon', 0, 0, [32, 60, 32], [-348, 480, -528], 60],
];
const stats = [];
for (const [name, px, pz, cp, look, fov] of views) {
  await page.evaluate(([px, pz, cp, look, fov]) => {
    const { game, chase, camera } = window.__NE;
    chase.updateTitle = () => {};
    const B = game.player.body;
    B.x = px; B.z = pz; B.heading = 0;
    camera.position.set(...cp); camera.lookAt(...look);
    camera.fov = fov; camera.updateProjectionMatrix();
  }, [px, pz, cp, look, fov]);
  await page.waitForTimeout(2500);
  const st = await page.evaluate(() => window.__NE.debugState());
  stats.push({ view: name, drawCalls: st.drawCalls, triangles: st.triangles, fps: st.fps });
  await page.screenshot({ path: `screenshots/${NAME}-${name}.png` });
}
console.table(stats);
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); if (server) try { process.kill(-server.pid); } catch {}
process.exit(0);
