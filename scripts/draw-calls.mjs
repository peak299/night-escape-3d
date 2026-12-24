// 画質ごとの描画回数（ドローコール）を、毎回同じ条件で数える。
// 乱数を固定し、ゲームの時間を同じだけ進めて止めてから（車が同じ場所に並ぶ）、決まった場所・向きで数える。
// 使い方: npm run build && npm run draws   （BASE_URL=公開版。QUALITIES=high,standard,low）
// 雨や映り込みの光の板がある版では、それぞれを隠した回数も出す（増えた分の内訳）。
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 4178;
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe', detached: true });
process.on('exit', () => { try { server && process.kill(-server.pid, 'SIGTERM'); } catch {} });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const VIEWS = [
  // [名前, 車 x, z, カメラ, 注視点]
  ['avenue', -2.5, -224, [-1, 2.6, -236], [0, 2, -190]],
  ['roundabout', 0, -60, [0, 30, -110], [0, 0, 0]],
  ['scramble', -230, -293, [-225, 5, -288], [-252, 3, -322]],
  ['tokyo-street', -384, -100, [-378, 2.2, -150], [-383, 8, -60]],
  ['brick', 300, -440, [292, 2.5, -470], [300, 10, -400]],
  ['quay', -300, 620, [-330, 4, 600], [-260, 2, 650]],
];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const out = {};
let errors = 0;
for (const q of (process.env.QUALITIES || 'high,standard,low').split(',')) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => { errors++; console.log(e.message); });
  // 起動した瞬間（最初の描画の前）に乱数をまき直し、ゲームの時間を 60 回だけ進めて止める。
  // こうすると、版がちがっても一般車が同じ場所に並ぶ。
  await page.addInitScript(() => {
    let s = 12345;
    const seeded = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    Math.random = seeded;
    let ne;
    Object.defineProperty(window, '__NE', {
      configurable: true,
      get: () => ne,
      set(v) {
        ne = v;
        s = 999;
        for (const c of v.game.traffic.cars) c.active = false;
        v.game.traffic.reset(v.game.player.body);
        for (let i = 0; i < 60; i++) v.game.update(1 / 60, 1 / 60);
        v.game.update = () => {};
        v.chase.updateTitle = () => {};
      },
    });
  });
  await page.goto(`${BASE}?test=1&hq=1&guard=0&quality=${q}`);
  await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });
  out[q] = {};
  for (const [name, px, pz, cp, look] of VIEWS) {
    await page.evaluate(([px, pz, cp, look]) => {
      const { game, camera } = window.__NE;
      game.player.body.x = px; game.player.body.z = pz; game.player.body.heading = 0;
      camera.position.set(...cp); camera.lookAt(...look); camera.fov = 65; camera.updateProjectionMatrix();
    }, [px, pz, cp, look]);
    await page.waitForTimeout(2000);
    out[q][name] = await page.evaluate(async () => {
      const NE = window.__NE;
      const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const count = async () => { await frames(); return NE.renderer.info.render.calls; };
      const res = { calls: await count(), triangles: NE.renderer.info.render.triangles };
      for (const [key, obj] of Object.entries(NE.wetParts || {})) {
        obj.userData.off = true;
        res['without_' + key] = await count();
        obj.userData.off = false;
      }
      return res;
    });
  }
  await page.close();
}
await browser.close();
for (const [q, v] of Object.entries(out)) { console.log(`── ${q} ──`); console.table(v); }
console.log(JSON.stringify(out));
process.exit(errors ? 1 : 0);
