// 街並みの見た目の自己評価用：UI を隠して、地区ごとに場所と角度を変えて何枚も撮る。描画回数（ドローコール）も記録する。
// 使い方: npm run build && node scripts/city-shots.mjs <名前>   （QUALITY=high|standard|low, BASE_URL=公開版, ONLY=avenue,alley のように絞れる）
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
// 地図から撮影場所を探す
const spots = await page.evaluate(() => {
  const m = window.__NE.city.map;
  const alley = m.alleys.filter((a) => a.axis === 'z').sort((a, b) => Math.hypot(a.x0 + 380, a.z0 + 200) - Math.hypot(b.x0 + 380, b.z0 + 200))[0];
  const yard = m.yards[4];
  // 3 段階目：開けた場所・新旧の建物・斜めや階段の路地
  const ar = Object.fromEntries(m.areas.map((a) => [a.id, a.rect]));
  const oldLot = m.lots.find((l) => l.era === 'old' && l.kind === 'building'), newLot = m.lots.find((l) => l.era === 'new');
  const c = (l) => [l.poly.reduce((s, p) => s + p[0], 0) / l.poly.length, l.poly.reduce((s, p) => s + p[1], 0) / l.poly.length];
  const lane = (k) => m.laneList.find((l) => l.kind === k);
  return { alley: { x: (alley.x0 + alley.x1) / 2, z0: alley.z0, z1: alley.z1 }, yard, ar, oldC: c(oldLot), newC: c(newLot), stairs: lane('stairs'), slant: lane('slant'), zig: lane('zigzag') };
});
const A = spots.alley, Y = spots.yard, AR = spots.ar;
const mid = (r) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
const laneView = (l, back = 5) => { const [a, b] = l.pts; const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L; return [a[0] - ux * back, a[1] - uz * back, [a[0] - ux * back, 2.2, a[1] - uz * back], [a[0] + ux * 20, 3.5, a[1] + uz * 20]]; };
// [名前, プレイヤーの位置x, z, カメラ位置, 注視点, fov]
const views = [
  ['avenue', -2.5, -224, [-1, 2.2, -236], [0, 30, -40], 62],
  ['roundabout', 0, -60, [0, 120, -190], [0, 10, 0], 55],
  ['ring-drive', 30, 6, [33, 2.4, -6], [14, 4, 30], 70],
  ['tower', -36, -20, [-36, 2, -20], [0, 170, 0], 68],
  ['scramble', -230, -293, [-225, 5, -288], [-252, 3, -322], 66],
  ['alley', A.x, A.z0 + 10, [A.x, 2.0, A.z0 + 2], [A.x, 3.2, A.z1], 64],
  ['tokyo-street', -384, -100, [-378, 2.2, -150], [-383, 8, -60], 62],
  ['brick', 300, -440, [292, 2.5, -470], [300, 10, -400], 62],
  ['warehouse', 480, 100, [474, 2.4, 60], [482, 5, 140], 62],
  ['harbor', Y.x0 + 10, Y.z0 + 20, [Y.x0 - 6, 6, Y.z0 - 6], [Y.x0 + 40, 2, Y.z1], 62],
  ['quay', -300, 620, [-330, 4, 600], [-260, 15, 650], 62],
  ['brick-close', 240, -452, [236, 2.2, -453], [400, 9, -440], 62],
  ['far-tower', 576, -576, [576, 2.5, -576], [0, 120, 0], 55],
  ['diagonal', -160, -205, [-170, 2.5, -218], [0, 6, 0], 62],
  // ── 3 段階目 ──
  ['piazza-in', 110, -192, [100, 3, -192], [144, 3, -192], 72],
  ['piazza-air', 144, -192, [144, 85, -135], [144, 0, -192], 62],
  ['piazza-cafe', 120, -226, [128, 2.4, -200], [140, 2, -232], 66],
  ['park-pond', ...mid(AR['park-pond']), [AR['park-pond'][0] + 4, 3.5, AR['park-pond'][1] + 30], [mid(AR['park-pond'])[0] + 6, 0, mid(AR['park-pond'])[1] - 6], 66],
  ['park-air', ...mid(AR['park-pond']), [mid(AR['park-pond'])[0], 70, AR['park-pond'][3] + 38], [mid(AR['park-pond'])[0], 0, mid(AR['park-pond'])[1]], 62],
  ['shrine', mid(AR.shrine)[0], AR.shrine[3] + 4, [mid(AR.shrine)[0], 2.6, AR.shrine[3] + 12], [mid(AR.shrine)[0], 4, AR.shrine[1] + 10], 64],
  ['shrine-side', mid(AR.shrine)[0] - 14, AR.shrine[3] - 8, [mid(AR.shrine)[0] - 18, 2.2, AR.shrine[3] - 6], [mid(AR.shrine)[0] + 5, 3, AR.shrine[3] - 40], 66],
  ['market', mid(AR.market)[0], AR.market[3] + 4, [mid(AR.market)[0] - 4, 2.6, AR.market[3] + 10], [mid(AR.market)[0], 3, AR.market[1] + 10], 68],
  ['vacant', mid(AR['vacant-sw'])[0], AR['vacant-sw'][3] + 4, [mid(AR['vacant-sw'])[0] - 20, 3.2, AR['vacant-sw'][3] + 8], [mid(AR['vacant-sw'])[0] + 4, 3, mid(AR['vacant-sw'])[1]], 68],
  ['carpark', AR.carpark[0] - 6, mid(AR.carpark)[1], [AR.carpark[0] - 12, 4, mid(AR.carpark)[1] + 8], [mid(AR.carpark)[0], 0, mid(AR.carpark)[1]], 68],
  ['new-tower', spots.newC[0], spots.newC[1] + 70, [spots.newC[0] + 10, 3, spots.newC[1] + 90], [spots.newC[0], 60, spots.newC[1]], 66],
  ['old-street', spots.oldC[0], spots.oldC[1] + 30, [spots.oldC[0] + 6, 2.4, spots.oldC[1] + 45], [spots.oldC[0], 8, spots.oldC[1]], 66],
  ['lane-stairs', ...laneView(spots.stairs).flatMap((v, i) => (i === 0 ? [v] : i === 1 ? [v] : [v])).slice(0, 2), ...laneView(spots.stairs).slice(2), 64],
  ['lane-slant', ...laneView(spots.slant).slice(0, 2), ...laneView(spots.slant).slice(2), 66],
  ['lane-zig', ...laneView(spots.zig).slice(0, 2), ...laneView(spots.zig).slice(2), 66],
];
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const stats = [];
for (const [name, px, pz, cp, look, fov] of views) {
  if (only && !only.includes(name)) continue;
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
  stats.push({ view: name, drawCalls: st.drawCalls, triangles: st.triangles });
  await page.screenshot({ path: `screenshots/${NAME}-${name}.png` });
}
const info = await page.evaluate(() => ({ mapMs: window.__NE.city.map.genMs, buildMs: window.__NE.city.buildMs, chunks: window.__NE.city.chunks.size, props: window.__NE.city.propList.length }));
console.table(stats);
console.log('city:', JSON.stringify(info));
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); if (server) try { process.kill(-server.pid); } catch {}
process.exit(0);
