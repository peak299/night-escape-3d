// ドリフト計測ボット：本物のゲーム（ブラウザ）で、200 km/h からドリフトに入り、3 つの場面のハンドル操作をして
// ヨーレート（車の向きが変わる速さ）とすべり角を記録する。ビルの当たり判定だけ切って、物理はゲームのものをそのまま使う。
// 使い方: npm run build && node scripts/drift-bot.mjs   （PORT=ポート, BASE_URL=公開版を試すとき）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4174);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
let server = null;
if (!process.env.BASE_URL) {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe', detached: true });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
}
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${BASE}${BASE.includes('?') ? '&' : '?'}test=1`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);

// steer: +1 = 右。ドリフトに入るまで 1.2 秒フルに切り、そのあと場面ごとの操作をする
const scenes = {
  'a. カーブ方向へ切る（半分→フル）': [[1.2, 1], [1.9, 0.4], [3.0, 1]],
  'b. カウンターを当てる': [[1.2, 1], [1.8, -1], [3.0, 0]],
  'c. ハンドルを戻す': [[1.2, 1], [3.0, 0]],
};
const results = {};
let first = true;
for (const [name, plan] of Object.entries(scenes)) {
  if (first) await page.keyboard.press('Enter'); else await page.keyboard.press('KeyR');
  first = false;
  await page.waitForFunction(() => window.__NE.game.state === 'playing', null, { timeout: 20000 });
  const out = await page.evaluate((plan) => new Promise((resolve) => {
    const NE = window.__NE, g = NE.game, B = g.player.body;
    NE.debugNoWalls(true);
    // 進んでいる向きのまま 200 km/h にする
    const fx = Math.sin(B.heading), fz = Math.cos(B.heading);
    B.vx = fx * 56; B.vz = fz * 56;
    const t0 = g.time, h0 = B.heading, samples = [];
    let prevDir = Math.atan2(B.vx, B.vz), prevT = 0;
    g.autopilot = true;
    g.autoDrive = function () {
      const t = this.time - t0;
      const seg = plan.find((p) => t < p[0]);
      const dir = Math.atan2(B.vx, B.vz);
      let dd = dir - prevDir; dd = Math.atan2(Math.sin(dd), Math.cos(dd));
      const dts = Math.max(t - prevT, 1e-3);
      samples.push({ t, steer: seg ? seg[1] : 0, yaw: (-B.yawRate * 180) / Math.PI, path: (-dd / dts) * 180 / Math.PI, slip: (Math.atan2(B.vL, Math.max(Math.abs(B.vF), 1)) * 180) / Math.PI, kmh: B.speed * 3.6, drift: B.drift, cop: g.police.nearest(B.x, B.z).dist });
      prevDir = dir; prevT = t;
      if (!seg) { g.autopilot = false; NE.debugNoWalls(false); resolve({ samples, turned: (-(B.heading - h0) * 180) / Math.PI, fps: NE.debugState().fps }); }
      return { throttle: 1, steer: seg ? seg[1] : 0, nitro: false };
    };
  }), plan);
  results[name] = out;
}
for (const [name, r] of Object.entries(results)) {
  console.log(`\n■ ${name}（fps ${r.fps}、3 秒で車の向きが変わった角度 ${Math.round(r.turned)}°）`);
  // 0.1 秒ごとに間引いて表にする
  const rows = []; let next = 0.1;
  for (const s of r.samples) if (s.t >= next - 1e-6) { rows.push({ '時刻(秒)': +s.t.toFixed(2), 'ハンドル': s.steer, 'ヨーレート(度/秒)': Math.round(s.yaw), '進路の曲がり(度/秒)': Math.round(s.path), 'すべり角(度)': +s.slip.toFixed(1), '速度(km/h)': Math.round(s.kmh), 'ドリフト度合い': +s.drift.toFixed(2) }); next += 0.1; }
  console.table(rows);
  const maxSlip = Math.max(...r.samples.map((s) => Math.abs(s.slip)));
  const minCop = Math.min(...r.samples.map((s) => s.cop));
  console.log(`  最大すべり角 ${maxSlip.toFixed(1)}°、いちばん近い警察 ${Math.round(minCop)}m`);
}
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); if (server) try { process.kill(-server.pid); } catch {}
process.exit(0);
