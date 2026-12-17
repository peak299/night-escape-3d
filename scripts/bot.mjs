// 自動運転ボットで長めに走らせ、警察 AI の挙動（距離・詰まり回数・ダメージ）と操作感（スライド角）を記録する
// 使い方: npm run build && node scripts/bot.mjs   （SECS=秒数, SKIP=最初に進める秒数（手配レベルを上げる）, PORT=ポート）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4173), SECS = Number(process.env.SECS || 60);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', ...(process.env.OUTDIR ? ['--outDir', process.env.OUTDIR, '--bypass-lock'] : [])], { stdio: 'pipe', detached: true });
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
await page.evaluate(({ s, POL }) => {
  window.__NE.debugAutopilot(true); window.__NE.debugSkip(s);
  // 0.05 秒ごとにスライド角（車の向きと進む向きのずれ）と警察との距離を記録する
  const st = { n: 0, normal: { n: 0, sum: 0, max: 0, over6: 0, over10: 0 }, nitro: { n: 0, sum: 0, max: 0, over6: 0, over10: 0 }, copSum: 0, cop30: 0, cop15: 0, t0: performance.now(), tEnd: 0, hpMin: 100 };
  window.__BOT = st;
  const g0 = window.__NE.game;
  // ぶつかった回数を記録（ぶつかった直後のスピンは「操作によるスライド」から除くため）
  st.hits = { wall: 0, police: 0, traffic: 0 }; st.lastHit = -1e9;
  const origHit = g0.onPlayerHit.bind(g0);
  g0.onPlayerHit = (imp, c, kind) => { if (g0.state === 'playing' && imp > 4) { st.hits[kind]++; st.lastHit = performance.now(); if (kind === 'wall') (st.wallLog || (st.wallLog = [])).push({ imp: +imp.toFixed(1), kmh: Math.round(g0.player.body.speed * 3.6), steerIn: +(g0.player.body.steerIn || 0).toFixed(2), turning: !!(g0.ap2 && g0.ap2.turn), rev: (g0.ap2 && g0.ap2.rev > 0) || false, slip: Math.round(g0.player.body.slipAngle || 0) }); } return origHit(imp, c, kind); };
  // 人間に近い運転をするボット：次の交差点で曲がる方向を早めに決め、曲がる前に減速する（新旧どちらの版にも同じものを使う）
  g0.autoDrive = function (dt) {
    const B = this.player.body, BL = 64;
    const fx = Math.sin(B.heading), fz = Math.cos(B.heading);
    const ap = this.ap2 || (this.ap2 = {});
    const missed = ap.node && ((B.x - ap.node.x) * ap.from[0] + (B.z - ap.node.z) * ap.from[1]) > 25 && !(ap.turn && ((B.x - ap.node.x) * ap.dir[0] + (B.z - ap.node.z) * ap.dir[1]) > 0);
    if (!ap.node || ap.passed || missed) {
      const ax = Math.abs(fx) > Math.abs(fz) ? Math.sign(fx) : 0, az = ax ? 0 : Math.sign(fz);
      let nx = Math.round(B.x / BL) * BL, nz = Math.round(B.z / BL) * BL;
      if ((nx - B.x) * ax + (nz - B.z) * az < 10) { nx += ax * BL; nz += az * BL; }
      const dirs = [[ax, az], [ax, az], [az, -ax], [-az, ax]];
      ap.node = { x: nx, z: nz }; ap.dir = dirs[Math.floor(Math.random() * dirs.length)]; ap.turn = ap.dir[0] !== ax || ap.dir[1] !== az; ap.passed = false;
      ap.from = [ax, az];
    }
    const dn = Math.hypot(ap.node.x - B.x, ap.node.z - B.z);
    // 交差点に近づいたら、曲がった先の点を目標にして曲がり始める
    const turning = ap.turn && dn < 14;
    const tx = turning ? ap.node.x + ap.dir[0] * 30 : ap.node.x + ap.from[0] * 20, tz = turning ? ap.node.z + ap.dir[1] * 30 : ap.node.z + ap.from[1] * 20;
    if (turning && ((B.x - ap.node.x) * ap.dir[0] + (B.z - ap.node.z) * ap.dir[1]) > 6) ap.passed = true;
    if (!ap.turn && ((B.x - ap.node.x) * ap.from[0] + (B.z - ap.node.z) * ap.from[1]) > 0) ap.passed = true;
    const da = Math.atan2(tx - B.x, tz - B.z) - B.heading;
    const a = Math.atan2(Math.sin(da), Math.cos(da));
    const corner = 16; // 曲がるときの目標速度（m/秒）
    const brakeDist = Math.max(0, (B.vF * B.vF - corner * corner) / (2 * 26)) + 12;
    let throttle = 1;
    if (ap.turn && !turning && dn < brakeDist && B.vF > corner) throttle = -1;
    else if (turning && B.vF > corner + 2) throttle = -0.6;
    else if (Math.abs(a) > 0.6 && B.vF > 16) throttle = -0.7;
    // 壁などで止まったらバックして抜け出す
    ap.stuckT = Math.abs(B.vF) < 2 ? (ap.stuckT || 0) + dt : 0;
    if (ap.stuckT > 1) { ap.rev = 1.0; ap.stuckT = 0; }
    if (ap.rev > 0) { ap.rev -= dt; return { throttle: -1, steer: Math.max(-1, Math.min(1, a * 3)), nitro: false }; }
    const nitro = !ap.turn && Math.abs(a) < 0.1 && dn > 50 && this.player.nitro > 40;
    return { throttle, steer: Math.max(-1, Math.min(1, -a * 2.5)), nitro };
  };
  setInterval(() => {
    const g = window.__NE.game, B = g.player.body;
    for (const u of g.police.units) Object.assign(u.body.p, POL); // POLICE='{"gripLimit":25}' で警察の数値を試せる
    if (g.state !== 'playing') { if (!st.tEnd) st.tEnd = performance.now(); return; }
    st.n++;
    const beta = (Math.atan2(Math.abs(B.vL), Math.max(Math.abs(B.vF), 1)) * 180) / Math.PI;
    const d0 = g.police.nearest(B.x, B.z).dist;
    const recentHit = performance.now() - st.lastHit < 1500 || g.player.contact.hit || d0 < 7; // ぶつかった直後・壁に接触中・警察に押されている間は除く
    if (recentHit) st.hitSamples = (st.hitSamples || 0) + 1;
    else if (B.speed > 8) {
      const k = g.player.nitroOn ? st.nitro : st.normal;
      k.n++; k.sum += beta; k.max = Math.max(k.max, beta); if (beta > 6) k.over6++; if (beta > 10) k.over10++;
      // 大きくすべった瞬間の状況を記録（原因調べ用。SUMMARY の bigSlip に出る）
      if (beta > 6 && (st.big || (st.big = [])).length < 30) st.big.push({ t: +g.time.toFixed(2), beta: +beta.toFixed(1), kmh: Math.round(B.speed * 3.6), vF: +B.vF.toFixed(1), steerIn: +(B.steerIn || 0).toFixed(2), drift: +(B.drift || 0).toFixed(2), sliding: !!B.sliding, thr: B.throttle, rev: !!(g.ap2 && g.ap2.rev > 0), turning: !!(g.ap2 && g.ap2.turn), sinceHit: Math.round(performance.now() - st.lastHit), cop: Math.round(d0) });
    }
    const d = g.police.nearest(B.x, B.z).dist;
    if (isFinite(d)) { st.copSum += Math.min(d, 300); if (d < 30) st.cop30++; if (d < 15) st.cop15++; }
    st.hpMin = Math.min(st.hpMin, g.player.health);
  }, 50);
}, { s: Number(process.env.SKIP || 0), POL: JSON.parse(process.env.POLICE || '{}') });
for (let t = 0; t < SECS; t += 5) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => ({ ...window.__NE.debugState(), ai: window.__NE.debugAI(), near: window.__NE.game.nearMisses }));
  if (!process.env.QUIET) console.log(JSON.stringify(s));
  if (s.state !== 'playing') { await page.screenshot({ path: 'screenshots/bot-end.png' }); break; }
}
const sum = await page.evaluate(() => {
  const st = window.__BOT, g = window.__NE.game;
  const f = (k) => ({ samples: k.n, avgSlipDeg: +(k.sum / Math.max(1, k.n)).toFixed(2), maxSlipDeg: +k.max.toFixed(1), over6pct: +((100 * k.over6) / Math.max(1, k.n)).toFixed(1), over10pct: +((100 * k.over10) / Math.max(1, k.n)).toFixed(1) });
  return {
    end: g.state, gameTime: Math.round(g.time), score: g.score, health: Math.round(g.player.health), hpMin: Math.round(st.hpMin), heat: g.heat,
    normal: f(st.normal), nitro: f(st.nitro),
    copAvgDist: Math.round(st.copSum / Math.max(1, st.n)), copWithin30pct: +((100 * st.cop30) / Math.max(1, st.n)).toFixed(1), copWithin15pct: +((100 * st.cop15) / Math.max(1, st.n)).toFixed(1),
    stuck: window.__NE.debugAI().stuck, hits: st.hits, bigSlip: st.big || [], wallLog: st.wallLog || [], samplesNearHit: st.hitSamples || 0,
  };
});
await page.screenshot({ path: 'screenshots/bot.png' });
console.log('SUMMARY ' + JSON.stringify(sum));
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); try { process.kill(-server.pid); } catch {}
process.exit(0);
