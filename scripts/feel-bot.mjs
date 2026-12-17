// 「人が遊んだときの感触」に近い確認：本物のゲームに、本物のキー入力（矢印キー・Shift）を送って、
//   1. 右キーを押し続けると右へ向きが変わるか（速度を変えて）
//   2. ドリフト中に左右へ切ったとき、進路がその側へ曲がるか
//   3. 操作の調整パネル（T キー）が開き、スライダーで数値が変わり、コピーの文字が作れるか
// を確かめる。ビルの当たり判定だけ切って走る（物理はゲームのものそのまま）。
// 使い方: npm run build && node scripts/feel-bot.mjs   （BASE_URL=公開版を試すとき）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4175);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
let server = null;
if (!process.env.BASE_URL) {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe', detached: true });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
}
mkdirSync('screenshots', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${BASE}${BASE.includes('?') ? '&' : '?'}test=1`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.evaluate(() => localStorage.removeItem('ne3d-tuning'));

const st = () => page.evaluate(() => {
  const g = window.__NE.game, B = g.player.body;
  return { t: g.time, h: B.heading, p: Math.atan2(B.vx, B.vz), kmh: B.speed * 3.6, slip: B.slipAngle, drift: B.drift, state: g.state };
});
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const side = (r) => (Math.abs(r) < 0.01 ? 'まっすぐ' : r < 0 ? '右' : '左');
const D = 180 / Math.PI;
// ゲーム内の時間で待つ（ソフトウェア描画は遅いので実時間ではなくゲーム時間で区切る）
const waitGame = async (secs) => { const t0 = (await st()).t; while ((await st()).t - t0 < secs) await page.waitForTimeout(30); };
async function startRun(speedKmh) {
  await page.keyboard.press('KeyR');
  await page.waitForFunction(() => window.__NE.game.state === 'playing', null, { timeout: 20000 });
  await page.evaluate((v) => {
    const NE = window.__NE, B = NE.game.player.body;
    NE.debugNoWalls(true);
    NE.game.police.units.forEach((u) => { u.body.x += 4000; }); // 計測中は警察を遠ざける
    B.vx = Math.sin(B.heading) * v; B.vz = Math.cos(B.heading) * v;
  }, speedKmh / 3.6);
}

const rows1 = [];
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__NE.game.state === 'playing', null, { timeout: 20000 });
for (const kmh of [40, 90, 140, 200]) {
  await startRun(kmh);
  await page.keyboard.down('ArrowUp');
  const a = await st();
  await page.keyboard.down('ArrowRight');
  await waitGame(0.6);
  const b = await st();
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowUp');
  rows1.push({ 速度: `${kmh} km/h`, '右キー 0.6秒で車の向き': `${side(wrap(b.h - a.h))} ${Math.abs(wrap(b.h - a.h) * D).toFixed(0)}°`, '進路': `${side(wrap(b.p - a.p))} ${Math.abs(wrap(b.p - a.p) * D).toFixed(0)}°`, 'その時のすべり角': `${b.slip.toFixed(0)}°` });
}
console.log('\n■ 右キーを押し続けたとき（本物のキー入力）');
console.table(rows1);

const rows2 = [];
for (const [name, key2] of [['右ドリフト中にさらに右', 'ArrowRight'], ['右ドリフト中に左へ切る', 'ArrowLeft'], ['右ドリフト中にキーを離す', null]]) {
  await startRun(200);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowRight');
  await waitGame(0.7);
  const a = await st();
  if (key2 !== 'ArrowRight') await page.keyboard.up('ArrowRight');
  if (key2 === 'ArrowLeft') await page.keyboard.down('ArrowLeft');
  await waitGame(0.25);
  const m = await st();
  await waitGame(0.35);
  const b = await st();
  for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp']) await page.keyboard.up(k);
  rows2.push({ 操作: name, '切る前のすべり角': `${a.slip.toFixed(0)}°（ドリフト ${Math.round(a.drift * 100)}%）`, '0.25〜0.6秒の進路の曲がり': `${side(wrap(b.p - m.p))} ${Math.abs(wrap(b.p - m.p) * D).toFixed(0)}°`, '0.6秒後のすべり角': `${b.slip.toFixed(0)}°` });
}
console.log('\n■ ドリフト中に切ったとき（本物のキー入力、200 km/h）');
console.table(rows2);

// 調整パネル
await page.keyboard.press('KeyT');
await page.waitForTimeout(300);
const panel = await page.evaluate(() => {
  const el = document.getElementById('tune');
  const inp = el.querySelector('input[type=range]');
  inp.value = '3.0';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  return { visible: getComputedStyle(el).display !== 'none', sliders: el.querySelectorAll('input[type=range]').length, turnRate: window.__NE.game.player.body.t.turnRate, saved: localStorage.getItem('ne3d-tuning'), text: window.__NE.tuning.text() };
});
await page.screenshot({ path: 'screenshots/tuning-panel.png' });
await page.click('#tune button[data-a="copy"]');
await page.waitForTimeout(300);
const msg = await page.evaluate(() => document.querySelector('#tune .msg').textContent);
await page.click('#tune button[data-a="reset"]');
const after = await page.evaluate(() => ({ turnRate: window.__NE.game.player.body.t.turnRate }));
await page.keyboard.press('KeyT');
const closed = await page.evaluate(() => getComputedStyle(document.getElementById('tune')).display === 'none');
console.log('\n■ 調整パネル');
console.log(JSON.stringify({ ...panel, text: undefined, copyMessage: msg, afterReset: after.turnRate, closedByT: closed }));
console.log(panel.text);
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); if (server) try { process.kill(-server.pid); } catch {}
process.exit(0);
