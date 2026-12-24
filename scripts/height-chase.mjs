// 高さのある場所での追跡の確認（5 段階目）：坂・川と橋・高架・トンネルを、プレイヤー役が周回しながら逃げる。
// 警察（既定で 6 台）が、坂や橋で止まらないか、落ちないか、同じ高さまで追いついてこられるかを数える。
// 見るもの：
//   ・警察が続けて止まっていた最長の秒数（検問・道をふさぐ動きは除く）
//   ・川に落ちた台数、高架から落ちた台数、路面より下に沈んだ・物にめり込んだ回数
//   ・プレイヤーが高架の上・トンネルの中にいる間に、同じ高さで 45m 以内まで来た警察がいたか
// FORCE=1：高さの無い版（比べる用）でも走らせる。
// 使い方: npm run build && node scripts/height-chase.mjs  （SECS=秒数, ONLY=hill,bridge のように絞る, BASE_URL=公開版）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4181), SECS = Number(process.env.SECS || 40);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock', ...(process.env.DIST ? ['--outDir', process.env.DIST] : [])], { stdio: 'ignore', detached: true });
process.on('exit', () => { try { server && process.kill(-server.pid, 'SIGTERM'); } catch {} });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

// 道すじ：[x, z] を順に回る（高さは「今いる面から続く路面」をたどるので書かなくてよい）。need：その町の部品が無い版では飛ばす
const COURSES = {
  hill: { need: 'hill', at: [180, -320, 0], way: [[290, -320], [384, -320], [480, -320], [576, -320], [576, -256], [480, -256], [384, -256], [288, -256], [180, -256], [96, -256], [96, -320]] },
  'hill-ns': { need: 'hill', at: [384, -120, 0], way: [[384, -200], [384, -320], [384, -448], [384, -512], [384, -576], [288, -576], [288, -512], [288, -448], [288, -320], [288, -200], [288, -128], [384, -128]] },
  bridge: { need: 'river', at: [0, 330, 0], way: [[0, 384], [0, 448], [0, 512], [192, 512], [192, 448], [192, 384], [192, 320], [0, 320]] },
  'bridge-w': { need: 'river', at: [-288, 330, 0], way: [[-288, 384], [-288, 448], [-288, 512], [-480, 512], [-480, 448], [-480, 384], [-480, 320], [-288, 320]] },
  deck: { need: 'elevated', at: [-400, 192, 0], way: [[-370, 192], [-290, 192], [-140, 192], [0, 192], [90, 192], [192, 192], [192, 256], [0, 256], [-192, 256], [-384, 256], [-384, 192]] },
  'deck-under': { need: 'elevated', at: [-192, 60, 0], way: [[-192, 128], [-192, 192], [-192, 256], [-96, 256], [-96, 192], [-96, 128], [-192, 128]] },
  tunnel: { need: 'tunnel', at: [170, -384, 0], way: [[202, -384], [250, -384], [384, -384], [520, -384], [566, -384], [624, -384], [624, -448], [576, -448], [384, -448], [192, -448], [96, -448], [96, -384]] },
};
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const only = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(COURSES);
async function run(id) {
  const c = COURSES[id];
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  page.on('pageerror', (e) => errors.push(id + ': ' + e.message));
  await page.goto(`${BASE}?test=1&quality=low&guard=0`);
  await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });
  const r = await page.evaluate(([id, c, secs, trace, force]) => {
    const NE = window.__NE, g = NE.game, map = NE.city.map, T = map.terrain;
    if (!T.f[c.need] && !force) return { id, skip: true };
    // 乱数を固定して、毎回同じ条件にする
    let s = 4321; Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const wrap = (v) => Math.atan2(Math.sin(v), Math.cos(v));
    g.restart(); g.state = 'playing'; g.time = 100; g.autopilot = true;
    const P = g.police, B = g.player.body; P.reset(); P.stuckEvents = 0;
    NE.place(c.at[0], c.at[1], Math.atan2(c.way[0][0] - c.at[0], c.way[0][1] - c.at[1]), c.at[2]);
    // 始めに 5 台を近くに出す（プレイヤーを見失うと新しい車は出ないので、逃げ切りのゲージは毎回 0 に戻す）
    for (let k = 0; k < 5; k++) P.spawn(B, g.difficulty(), true);
    let wi = 0, laps = 0, bStill = 0, bRev = 0, bSide = 1, pStillMax = 0, pStill = 0;
    g.autoDrive = () => {
      const n = c.way.length;
      let [tx, tz] = c.way[wi];
      if (Math.hypot(tx - B.x, tz - B.z) < 13) { wi = (wi + 1) % n; if (!wi) laps++; [tx, tz] = c.way[wi]; }
      const [qx, qz] = c.way[(wi + n - 1) % n];
      // 前の点から次の点への線の右側（右側通行）を、少し先を見ながらたどる
      const L = Math.hypot(tx - qx, tz - qz) || 1, dx = (tx - qx) / L, dz = (tz - qz) / L;
      const along = Math.min(L, Math.max(0, (B.x - qx) * dx + (B.z - qz) * dz) + 14);
      const off = L > 30 ? 3 : 0;
      const ax = qx + dx * along - dz * off, az = qz + dz * along + dx * off;
      const a = wrap(Math.atan2(ax - B.x, az - B.z) - B.heading), sp = B.speed, left = Math.hypot(tx - B.x, tz - B.z);
      const [ex, ez] = c.way[(wi + 1) % n], turn = Math.abs(wrap(Math.atan2(ex - tx, ez - tz) - Math.atan2(dx, dz)));
      if (sp < 1.5) { bStill += 1 / 60; pStill += 1 / 60; pStillMax = Math.max(pStillMax, pStill); } else { bStill = 0; pStill = 0; }
      if (bStill > 0.7) { bRev = 1; bStill = 0; bSide = -bSide; }
      if (bRev > 0) { bRev -= 1 / 60; return { throttle: -1, steer: bSide, nitro: false }; }
      const vmax = turn > 0.5 && left < 34 ? 13 : 24;
      return { throttle: sp > vmax + 3 ? -0.7 : sp > vmax ? 0 : 1, steer: Math.max(-1, Math.min(1, -a * 2.5)), nitro: false };
    };
    const st = new Map(), out = { id, stillMax: 0, stillAt: '', splash: 0, fellDeck: 0, sunk: 0, inObs: 0, highFrames: 0, highNear: 0, dSum: 0, dN: 0, minD: 1e9, slopeFrames: 0 };
    const log = [];
    for (let i = 0; i < secs * 60; i++) {
      g.update(1 / 60, 1 / 60);
      g.bust = 0; g.player.health = 100; P.evade = 0; P.known = true; P.unseenT = Math.min(P.unseenT, 1);
      if (g.state !== 'playing') { out.end = g.endReason || g.state; break; }
      const pathP = B.path ? B.path.id : '';
      if (pathP) out.highFrames++;
      let near = false;
      for (const u of P.units) {
        if (!u.active) continue;
        const b = u.body;
        let q = st.get(u); if (!q || q.x === undefined || Math.hypot(b.x - q.x, b.z - q.z) > 15) st.set(u, (q = { still: 0, deckY: null }));
        q.x = b.x; q.z = b.z;
        const zone = map.zoneAt(b.x, b.z);
        if (zone && !b.flat) out.slopeFrames++;
        if (!u.parked && !u.blocking && Math.abs(b.vF) < 1.5 && b.speed < 1.5) { q.still += 1 / 60; if (trace && Math.abs(q.still - 1.2) < 0.009) log.push(`  still ${(i / 60).toFixed(1)}s (${b.x.toFixed(1)},${b.y.toFixed(1)},${b.z.toFixed(1)}) h${b.heading.toFixed(2)} ${u.role} direct=${u.direct} wp=${u.wp.x.toFixed(0)},${u.wp.z.toFixed(0)} rev=${u.reverse.toFixed(1)} av=${(u.avOff || 0).toFixed(1)} clr=${map.clearanceAt(b.x, b.z, b.y).toFixed(1)} hit=${u.contact.impact?.toFixed(1)} d=${Math.hypot(b.x - B.x, b.z - B.z).toFixed(0)}`); if (q.still > out.stillMax) { out.stillMax = q.still; out.stillAt = `${b.x.toFixed(0)},${b.y.toFixed(1)},${b.z.toFixed(0)}`; } } else q.still = 0;
        if (b.path && b.path.lv > 0) q.deckY = b.y;
        else if (q.deckY !== null) { if (q.deckY - b.y > 2.5 && q.deckY > 3) out.fellDeck++; q.deckY = null; }
        if (zone && b.y < T.heightAt(b.x, b.z, b.y + 0.5) - 0.6) out.sunk++;
        if (map.insideObstacle(b.x, b.z, b.y)) out.inObs++;
        const d = Math.hypot(b.x - B.x, b.z - B.z);
        out.dSum += d; out.dN++; out.minD = Math.min(out.minD, d);
        if (pathP && b.path && b.path.id === pathP && d < 45) near = true;
      }
      for (const e of P.events) if (e.type === 'splash') out.splash++;
      if (near) out.highNear++;
      if (trace && i % 120 === 0) log.push(`${(i / 60).toFixed(0)}s P(${B.x.toFixed(0)},${B.y.toFixed(1)},${B.z.toFixed(0)}) ${(B.speed * 3.6).toFixed(0)}km/h wp${wi} | ` + P.units.map((u) => `${Math.hypot(u.body.x - B.x, u.body.z - B.z).toFixed(0)}${u.parked ? 'P' : ''}/y${u.body.y.toFixed(1)}/${(u.body.speed * 3.6).toFixed(0)}`).join(' '));
    }
    return { id, laps: laps + '+' + wi + '/' + c.way.length, end: out.end, playerStill: +pStillMax.toFixed(1), stillMax: +out.stillMax.toFixed(1), stillAt: out.stillAt, splash: out.splash, fellDeck: out.fellDeck, sunk: out.sunk, inObs: out.inObs,
      units: P.units.length, avgD: +(out.dSum / Math.max(1, out.dN)).toFixed(0), minD: +out.minD.toFixed(1), slopeSec: +(out.slopeFrames / 60).toFixed(0), upSec: +(out.highFrames / 60).toFixed(0), upNearSec: +(out.highNear / 60).toFixed(0), stuckEvents: P.stuckEvents, log };
  }, [id, c, SECS, !!process.env.TRACE, !!process.env.FORCE]);
  await page.close();
  return r;
}
// 3 つずつ同時に走らせる
const results = [];
const queue = [...only];
await Promise.all([0, 1, 2].map(async () => { while (queue.length) { const r = await run(queue.shift()); results.push(r); const { log, ...s } = r; console.log(JSON.stringify(s)); if (process.env.TRACE && log) console.log(log.join('\n')); } }));
const done = results.filter((r) => !r.skip);
const bad = done.filter((r) => r.stillMax > 4 || r.splash > 0 || r.fellDeck > 0 || r.sunk > 0 || r.inObs > 12 || r.playerStill > 3 || (r.upSec > 5 && r.upNearSec < 1) || r.units < 3 || !r.slopeSec);
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no page errors');
console.log(bad.length ? 'NG: ' + bad.map((r) => r.id).join(', ') : `OK: ${done.length} コースで、警察は坂・橋・高架・トンネルで止まらず、落ちなかった`);
await browser.close();
process.exit(bad.length || errors.length ? 1 : 0);
