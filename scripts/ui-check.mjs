// 画面の UI の確認：パソコンではタッチ用ボタンが出ない・スマホでは出る・「T：操作の調整」が HULL / NITRO と重ならない
// 使い方: npm run build && node scripts/ui-check.mjs（BASE_URL で公開版も）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const PORT = Number(process.env.PORT || 4177);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe', detached: true });
process.on('exit', () => { try { server && process.kill(-server.pid, 'SIGTERM'); } catch {} });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const fails = [];
const overlap = (a, b) => a && b && a.width && b.width && !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
async function run(label, ctxOpts, expectTouch, touchFirst) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const sep = BASE.includes('?') ? '&' : '?';
  await page.goto(`${BASE}${sep}test=1`);
  await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });
  if (touchFirst) await page.touchscreen.tap(400, 200); else await page.keyboard.press('Enter');
  await page.waitForTimeout(4500);
  const r = await page.evaluate(() => {
    const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
    const box = (el) => { if (!vis(el)) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width }; };
    const labels = [...document.querySelectorAll('#hud .bl .label')];
    return { touch: vis(document.getElementById('touch')), tip: box(document.getElementById('tune-tip')), labels: labels.map(box), bars: [...document.querySelectorAll('#hud .bl .bar2')].map(box), state: window.__NE.game.state };
  });
  const tipOverlap = [...r.labels, ...r.bars].some((b) => overlap(r.tip, b));
  console.log(label, JSON.stringify({ touchButtons: r.touch, tip: !!r.tip, tipOverlap, state: r.state }));
  if (r.touch !== expectTouch) fails.push(`${label}: touch buttons ${r.touch ? 'shown' : 'hidden'}`);
  if (tipOverlap) fails.push(`${label}: T hint overlaps HULL/NITRO`);
  if (!expectTouch && !r.tip) fails.push(`${label}: T hint missing`);
  await page.screenshot({ path: `screenshots/ui-${label}.png` });
  await ctx.close();
}
await run('desktop', { viewport: { width: 1280, height: 720 } }, false, false);
await run('desktop-small', { viewport: { width: 900, height: 560 } }, false, false);
await run('touch-laptop', { viewport: { width: 1280, height: 720 }, hasTouch: true }, false, false);
await run('phone', { ...devices['Pixel 7'] }, true, true);
await run('tablet', { ...devices['iPad Mini landscape'] }, true, true);
await browser.close();
console.log(fails.length ? 'NG:\n' + fails.join('\n') : 'OK: UI checks passed');
process.exit(fails.length ? 1 : 0);
