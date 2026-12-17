// 自動運転ボットで長めに走らせ、警察 AI の挙動（距離・詰まり回数・ダメージ）を記録する
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 4173, SECS = Number(process.env.SECS || 60);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${PORT}/?test=1`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.keyboard.press('Enter');
await page.waitForTimeout(3500);
await page.evaluate((s) => { window.__NE.debugAutopilot(true); window.__NE.debugSkip(s); }, Number(process.env.SKIP || 0));
for (let t = 0; t < SECS; t += 5) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => ({ ...window.__NE.debugState(), ai: window.__NE.debugAI(), near: window.__NE.game.nearMisses }));
  console.log(JSON.stringify(s));
  if (s.state !== 'playing') { await page.screenshot({ path: 'screenshots/bot-end.png' }); break; }
}
await page.screenshot({ path: 'screenshots/bot.png' });
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); server.kill();
process.exit(0);
