// Playwright 自動検証：ビルド済み dist をプレビューサーバーで配信し、
// ヘッドレス Chromium（SwiftShader の WebGL）で開いて、エラー検出とスクリーンショットを行う。
// 使い方: npm run build && npm run verify
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

// 環境にグローバル導入された playwright を使う（無ければローカルの依存を探す）
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT || 4173);
// BASE_URL を指定すると、その URL（公開版など）を検証する
// .html で終わる URL（例: file:///…/night-escape-3d-play.html）なら、その 1 ファイル版を開く
const BASE = process.env.BASE_URL;
const URL = !BASE ? `http://localhost:${PORT}/?test=1` : /\.html$/.test(BASE) ? `${BASE}?test=1` : `${BASE.replace(/\/$/, '')}/?test=1`;
const OUT = 'screenshots';
mkdirSync(OUT, { recursive: true });

const server = BASE ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe' });
const stop = () => { try { server && server.kill('SIGTERM'); } catch {} };
process.on('exit', stop);

async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://localhost:${PORT}/`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('preview server did not start');
}

const errors = [];
const warnings = [];
let exitCode = 0;
try {
  if (!BASE) await waitServer();
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') errors.push(t);
    else if (m.type() === 'warning' && /\[cop model\]/.test(t)) errors.push(t); // パトカーの GLB が読めず自作モデルに戻った
    else if (m.type() === 'warning' && /\[gfx\]/.test(t)) errors.push(t); // 黒画面の安全装置が画質を下げた
    else if (m.type() === 'warning' && /WebGL|GL_|THREE|shader/i.test(t)) warnings.push(t);
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));

  await page.goto(URL);
  await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });
  const gl = await page.evaluate(() => window.__NE.glInfo());
  console.log('GL:', JSON.stringify(gl));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/01-title.png` });
  // 描画結果が全面黒でないこと（平均の明るさと、黒でない画素の割合）
  const checkLit = async (label) => {
    const m = await page.evaluate(() => window.__NE.measure());
    console.log(`BRIGHTNESS ${label}: mean ${m.mean.toFixed(1)}, lit ${(m.litRatio * 100).toFixed(1)}%`);
    if (m.mean < 8 || m.litRatio < 0.5) errors.push(`black frame at ${label}: mean ${m.mean.toFixed(2)}, lit ${m.litRatio.toFixed(3)}`);
  };
  await checkLit('title');

  const shots = (process.env.SHOTS || 'play').split(',');
  if (shots.includes('play')) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/02a-countdown.png` });
    await page.waitForTimeout(2600);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${OUT}/02-drive.png` });
    await checkLit('drive');
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(900);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('Space');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/03-nitro.png` });
    await page.keyboard.up('Space');
    // 時間を進めて警察を増やした状態を確認
    await page.evaluate(() => window.__NE.debugSkip && window.__NE.debugSkip(90));
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${OUT}/04-chase.png` });
    await checkLit('chase');
    const g = await page.evaluate(() => ({ lowered: window.__NE.guard.lowered, results: window.__NE.guard.results, shader: window.__NE.shaderErrors.length }));
    console.log('GUARD:', JSON.stringify(g));
    if (g.lowered.length) errors.push('guard lowered quality: ' + g.lowered.join(','));
    if (g.shader) errors.push('shader errors: ' + g.shader);
    const st = await page.evaluate(() => window.__NE.debugState());
    console.log('STATE:', JSON.stringify(st));
    writeFileSync(`${OUT}/state.json`, JSON.stringify(st, null, 2));
    await page.keyboard.up('ArrowUp');
    await page.evaluate(() => window.__NE.debugKill && window.__NE.debugKill());
    await page.waitForFunction(() => window.__NE.game.state === 'gameover', null, { timeout: 15000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/05-gameover.png` });
    await page.waitForTimeout(1500);
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(4500);
    const st2 = await page.evaluate(() => window.__NE.debugState());
    console.log('AFTER RESTART:', JSON.stringify(st2));
    if (st2.state !== 'playing' && st2.state !== 'countdown') { errors.push('restart failed: state=' + st2.state); }
  }
  await browser.close();
} catch (e) {
  errors.push('verify failed: ' + (e.stack || e.message));
}
stop();
if (warnings.length) console.log('WARNINGS:\n' + [...new Set(warnings)].slice(0, 20).join('\n'));
if (errors.length) {
  console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 30).join('\n'));
  exitCode = 1;
} else console.log('OK: no errors');
process.exit(exitCode);
