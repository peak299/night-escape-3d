// 描画の診断：画質と機能の切り替え（?post=0 など）ごとに、画面が黒くないか・シェーダーのエラー・WebGL の上限を調べる
// 使い方: npm run build && node scripts/gfx-diag.mjs
//   GL=llvmpipe … Xvfb 上の Mesa（llvmpipe）で描く（SwiftShader とは別のソフトウェア描画。xvfb-run で起動すること）
//   CASES='quality=standard,quality=standard&shadow=0' … 調べる組み合わせ（既定は下の一覧）
//   BASE_URL=… … 公開版などを調べる
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4175);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
const OUT = 'screenshots/diag';
mkdirSync(OUT, { recursive: true });
const CASES = (process.env.CASES || [
  'quality=high', 'quality=standard', 'quality=low', 'quality=min',
  'quality=standard&post=0', 'quality=standard&bloom=0', 'quality=standard&shadow=0', 'quality=standard&refl=0', 'quality=standard&props=0', 'quality=standard&sanitize=0',
].join(',')).split(',');

const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe', detached: true });
process.on('exit', () => { try { server && process.kill(-server.pid, 'SIGTERM'); } catch {} });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const args = process.env.GL === 'llvmpipe'
  ? ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ headless: process.env.GL !== 'llvmpipe', args });
const rows = [];
let failed = 0;
for (const c of CASES) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('console', (m) => { if ((m.type() === 'error' && !/Failed to load resource/.test(m.text())) || /\[gfx\]/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const sep = BASE.includes('?') ? '&' : '?';
  await page.goto(`${BASE}${sep}test=1&${c.includes("guard=") ? "" : "guard=0&"}${c}`);
  await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  const title = await page.evaluate(() => window.__NE.measure());
  await page.keyboard.press('Enter');
  await page.waitForTimeout(4200);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  const drive = await page.evaluate(() => window.__NE.measure());
  await page.screenshot({ path: `${OUT}/${c.replace(/[&=]/g, '_')}.png` });
  const info = await page.evaluate(() => ({ lowered: window.__NE.guard.lowered, q: window.__NE.quality, shader: window.__NE.shaderErrors.length, gl: window.__NE.glReport(), st: window.__NE.debugState() }));
  const black = title.litRatio < 0.03 || drive.litRatio < 0.03;
  if (black || info.shader || errors.length) failed++;
  rows.push({ case: c, quality: info.q, lowered: info.lowered.join(' '), titleMean: +title.mean.toFixed(1), titleLit: +title.litRatio.toFixed(3), driveMean: +drive.mean.toFixed(1), driveLit: +drive.litRatio.toFixed(3), shaderErrors: info.shader, errors: errors.slice(0, 3), calls: info.st.drawCalls, tris: info.st.triangles });
  if (rows.length === 1) { const { extensions, ...g } = info.gl; console.log('GL:', JSON.stringify(g)); console.log('EXT:', extensions.join(' ')); }
  console.log(JSON.stringify(rows[rows.length - 1]));
  await page.close();
}
await browser.close();
writeFileSync(`${OUT}/result-${process.env.GL || 'swiftshader'}.json`, JSON.stringify(rows, null, 2));
console.log(failed ? `NG: ${failed} case(s) black or with errors` : 'OK: all cases rendered');
process.exit(failed ? 1 : 0);
