// 開けた場所での追跡の確認（3 段階目）：公園・広場・市場・神社・空き地・駐車場の中を、プレイヤーが周回しながら逃げる。
// 見るもの：
//   ・警察が止まったまま動かなくならないか（連続で止まっていた最長の秒数・スタック検知の回数）
//   ・車の中心が木・ベンチ・噴水などの中にめり込んでいないか（めり込み 0 が正常）
//   ・追われている間の距離（近すぎず遠すぎず）
// 使い方: npm run build && node scripts/open-chase.mjs   （SECS=秒数, NOAVOID=1 で障害物よけを切って比べる, AREAS=piazza,market のように絞る、DIST=別のビルド、BASE_URL=公開版、SEED=乱数の種。同じ種なら毎回同じ結果）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4177), SECS = Number(process.env.SECS || 45);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`, SEED = Number(process.env.SEED || 1);
const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock', ...(process.env.DIST ? ['--outDir', process.env.DIST] : [])], { stdio: 'ignore', detached: true });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${BASE}?test=1&quality=low`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.keyboard.press('Enter');
await page.waitForTimeout(3500);
const only = process.env.AREAS ? process.env.AREAS.split(',') : ['piazza', 'park-pond', 'market', 'shrine', 'vacant-sw', 'vacant-e', 'carpark', 'court-11,3'];
const results = [];
for (const id of only) {
  const r = await page.evaluate(async ([id, secs, noAvoid, noBust, trace, seed]) => {
    const log = [];
    let sd = 1000 + seed * 7919; Math.random = () => ((sd = (sd * 16807) % 2147483647) / 2147483647); // 毎回同じ条件
    const NE = window.__NE, g = NE.game, map = NE.city.map;
    const a = map.areas.find((q) => q.id === id);
    if (!a) return { id, error: 'no area' };
    const [x0, z0, x1, z1] = a.rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const wrap = (v) => { while (v > Math.PI) v -= 2 * Math.PI; while (v < -Math.PI) v += 2 * Math.PI; return v; };
    g.restart(); g.state = 'playing'; g.time = 60; g.autopilot = false;
    g.player.health = 1e9;
    const P = g.police; P.reset(); P.stuckEvents = 0;
    if (noAvoid) P.avoid = (u, dt, d) => d;
    const B = g.player.body;
    // 周回の道すじ：長方形の中の楕円（広場・公園は半径を大きく、細長い場所は小さく）
    const rx = Math.max(8, (x1 - x0) / 2 - 12), rz = Math.max(8, (z1 - z0) / 2 - 12);
    const way = []; for (let k = 0; k < 16; k++) { const t = (k / 16) * Math.PI * 2; way.push([cx + Math.cos(t) * rx * (k % 2 ? 0.8 : 1), cz + Math.sin(t) * rz * (k % 2 ? 0.8 : 1)]); }
    // 入口：西の端の道路側から入る
    const sx = x0 + 3, sz = cz;
    B.reset(sx, sz, Math.PI / 2);
    const d = g.difficulty();
    const spawn = (px, pz) => { const s = map.snapToLane(px, pz, cx, cz); const u = P.pool.find((p) => !p.active); P.activate(u, s.x, s.z, s.heading, d); };
    spawn(x0 - 25, cz - 6); spawn(x0 - 40, cz + 6); spawn(x1 + 25, cz);
    let wi = 0, botStill = 0, botRev = 0, botSide = 1;
    const clearRay = (h, L) => { for (let s = 2; s <= L; s += 1.5) if (map.clearanceAt(B.x + Math.sin(h) * s, B.z + Math.cos(h) * s) < 1.9) return false; return true; };
    g.autoDrive = () => {
      let [tx, tz] = way[wi];
      if (Math.hypot(tx - B.x, tz - B.z) < 9) { wi = (wi + 1) % way.length; [tx, tz] = way[wi]; }
      const h = Math.atan2(tx - B.x, tz - B.z);
      const sp = B.speed, L = 12 + sp * 1.1;
      let off = 0, blocked = false;
      if (!clearRay(h, L)) { blocked = true; off = 1.6; for (const k of [0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.25, -1.25]) if (clearRay(h + k, L)) { off = k; break; } }
      const diff = wrap(h + off - B.heading);
      // はまったら（ほぼ止まって 0.7 秒）、後ろへ下がって向きを変える（プレイヤー役のボットの救済）
      if (sp < 1.5) botStill += 1 / 60; else botStill = 0;
      if (botStill > 0.7) { botRev = 0.9; botStill = 0; botSide = botSide > 0 ? -1 : 1; }
      if (botRev > 0) { botRev -= 1 / 60; return { throttle: -1, steer: botSide, nitro: false }; }
      return { throttle: (Math.abs(diff) > 0.7 && sp > 11) || (blocked && sp > 13) ? -0.6 : sp > 17 ? 0 : 1, steer: Math.max(-1, Math.min(1, -diff * 2.4)), nitro: false };
    };
    g.autopilot = true;
    const unitStat = new Map();
    let areaStuck = 0, firstIn = null, inObsPlayer = 0, inObsCop = 0, minD = 1e9, sumD = 0, nD = 0, copInside = 0, wallHits = 0, frames = 0;
    for (let i = 0; i < secs * 60 && g.state === 'playing'; i++) {
      g.update(1 / 60, 1 / 60);
      frames++;
      if (noBust) g.bust = 0;
      if (trace && i % 60 === 0) log.push([Math.round(B.x), Math.round(B.z), Math.round(B.speed * 3.6), Math.round(g.bust * 100) / 100, P.units.map((u) => Math.round(Math.hypot(u.body.x - B.x, u.body.z - B.z)) + '/' + Math.round(u.body.speed * 3.6)).join(' ')].join(','));
      { const o = map.insideObstacle(B.x, B.z, B.y); if (o) { inObsPlayer++; if (!firstIn) firstIn = { kind: o.kind || String(o), x: +B.x.toFixed(1), z: +B.z.toFixed(1), kmh: Math.round(B.speed * 3.6), t: +(i / 60).toFixed(1) }; } }
      for (const u of P.units) {
        if (!u.active || u.parked) continue;
        const b = u.body;
        if (map.insideObstacle(b.x, b.z, b.y)) inObsCop++; // 高さも渡す（トンネルを走る車を、頭の上の入口の壁と重ねて数えない）
        const inside = map.areaAt(b.x, b.z) >= 0;
        let st = unitStat.get(u); if (!st) unitStat.set(u, (st = { still: 0, max: 0, flag: false }));
        if (inside && Math.abs(b.vF) < 1.5 && u.reverse <= 0 && !u.blocking) { st.still += 1 / 60; st.max = Math.max(st.max, st.still); if (st.still >= 0.9 && !st.flag) { st.flag = true; areaStuck++; } } else { st.still = 0; st.flag = false; }
        if (inside) copInside++;
        const dd = Math.hypot(b.x - B.x, b.z - B.z); if (map.areaAt(b.x, b.z) >= 0 || map.areaAt(B.x, B.z) >= 0) { minD = Math.min(minD, dd); sumD += dd; nD++; }
      }
    }
    let still = 0; for (const s of unitStat.values()) still = Math.max(still, s.max);
    return { id, end: g.state === 'playing' ? 'playing' : g.endReason || g.state, sec: +(frames / 60).toFixed(1), stuckEvents: P.stuckEvents || 0, stuckInArea: areaStuck, longestStillSec: +still.toFixed(1), playerInObstacle: inObsPlayer, copInObstacle: inObsCop,
      copFramesInArea: copInside, minCopDist: nD ? +minD.toFixed(1) : null, avgCopDist: nD ? +(sumD / nD).toFixed(1) : null, units: P.units.length, firstIn, trace: trace ? log : undefined };
  }, [id, SECS, !!process.env.NOAVOID, !!process.env.NOBUST, !!process.env.TRACE, SEED]);
  results.push(r);
  console.log(JSON.stringify(r));
}
const bad = results.filter((r) => r.error || r.copInObstacle > 0 || r.longestStillSec > 4 || r.playerInObstacle > 15);
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no page errors');
console.log(bad.length ? 'NG: ' + bad.map((r) => r.id).join(', ') : 'OK: 警察は開けた場所で止まらず、車は障害物にめり込まなかった');
await browser.close(); try { server && process.kill(-server.pid); } catch {}
process.exit(bad.length || errors.length ? 1 : 0);
