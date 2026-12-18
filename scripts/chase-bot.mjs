// 追跡の確認：ゲーム内の自動運転で走らせ、警察の役割（後ろから・横から・回り込み）・検問・見失い・捕まるゲージ・ヘリを記録する。
// 最後に 2 つの場面を作って、ルールが働くかを確かめる：
//   A. 囲まれる：止まったプレイヤーのまわりにパトカー 3 台 → BUSTED になるまでの時間
//   B. 逃げ切り：警察を遠くに置き、見えない場所に止まる → ESCAPED になるまでの時間
// 使い方: npm run build && node scripts/chase-bot.mjs   （SECS=秒数, SKIP=最初に進める秒数, CHASE=追手の強さ, QUALITY=high|standard|low）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4174), SECS = Number(process.env.SECS || 60);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${PORT}/?test=1&quality=${process.env.QUALITY || 'standard'}`);
await page.waitForFunction(() => window.__NE && window.__NE.ready);
await page.evaluate((c) => { if (c) window.__NE.game.gtune.chase = Number(c); }, process.env.CHASE || '');
await page.keyboard.press('Enter');
await page.waitForTimeout(3500);
await page.evaluate((s) => {
  const NE = window.__NE, g = NE.game;
  NE.debugAutopilot(true); NE.debugSkip(s);
  const st = { ev: {}, roles: {}, n: 0, sideRams: 0, rearRams: 0, blocking: 0, bustMax: 0, bustWhy: {}, evadeMax: 0, unseen: 0, heli: 0, cop15: 0, popups: [] };
  window.__CH = st;
  const orig = g.policeEvents.bind(g);
  g.policeEvents = () => { for (const e of g.police.events) st.ev[e.type + (e.clean === false ? '-hit' : '')] = (st.ev[e.type + (e.clean === false ? '-hit' : '')] || 0) + 1; return orig(); };
  const pop = g.hud.popup.bind(g.hud);
  g.hud.popup = (t, c) => { if (st.popups.length < 40) st.popups.push(`${g.time.toFixed(1)}s ${t}`); return pop(t, c); };
  const ramSeen = new WeakMap();
  window.__CH_tick = () => {
    if (g.state !== 'playing') return;
    st.n++;
    const P = g.police;
    for (const u of P.units) {
      const r = u.parked ? 'roadblock' : u.role;
      st.roles[r] = (st.roles[r] || 0) + 1;
      if (u.blocking) st.blocking++;
      if (u.ram > 0 && !ramSeen.get(u)) { ramSeen.set(u, true); if (u.ramKind === 'side') st.sideRams++; else st.rearRams++; }
      if (u.ram <= 0) ramSeen.set(u, false);
    }
    st.bustMax = Math.max(st.bustMax, g.bust);
    if (g.bust > 0.05) st.bustWhy[g.bustWhy] = (st.bustWhy[g.bustWhy] || 0) + 1;
    st.evadeMax = Math.max(st.evadeMax, P.evade);
    if (!P.known) st.unseen++;
    if (g.heli.active) st.heli++;
    if (P.nearestDist < 15) st.cop15++;
  };
}, Number(process.env.SKIP || 0));
// ゲームの時間を直接進める（描画しないので速い）。60 分の 1 秒ずつ、SECS 秒ぶん
for (let t = 0; t < SECS; t += 10) {
  const s = await page.evaluate(async () => {
    const NE = window.__NE, g = NE.game;
    for (let i = 0; i < 600 && g.state === 'playing'; i++) { g.update(1 / 60, 1 / 60); if (i % 3 === 0) window.__CH_tick(); }
    return NE.debugState();
  });
  if (!process.env.QUIET) console.log(JSON.stringify({ t: s.state, kmh: s.speedKmh, hp: s.health, police: s.police, roles: s.roles, known: s.known, evade: s.evade, bust: s.bust, heat: s.heat, near: s.nearestCop, heli: s.heli }));
  if (s.state !== 'playing') break;
}
const run = await page.evaluate(() => {
  const st = window.__CH, g = window.__NE.game, n = Math.max(1, st.n);
  const pct = (x) => +((100 * x) / n).toFixed(1);
  const roles = {}; for (const [k, v] of Object.entries(st.roles)) roles[k] = +(v / n).toFixed(2);
  return { end: g.state === 'playing' ? 'playing' : g.endReason, gameTime: Math.round(g.time), heat: g.heat, hp: Math.round(g.player.health), avgUnitsByRole: roles, events: st.ev, sideRams: st.sideRams, rearRams: st.rearRams,
    blockingPct: pct(st.blocking), bustMax: +st.bustMax.toFixed(2), bustWhy: st.bustWhy, evadeMax: +st.evadeMax.toFixed(2), unseenPct: pct(st.unseen), heliPct: pct(st.heli), cop15Pct: pct(st.cop15), slowmo: g.slowmo.log, closeCalls: g.closeCalls, popups: st.popups };
});
console.log('RUN ' + JSON.stringify(run));

// ── 場面 A：囲まれる ──
const scenA = await page.evaluate(async () => {
  const NE = window.__NE, g = NE.game;
  g.restart(); g.state = 'playing'; g.time = 40; NE.debugAutopilot(false);
  const B = g.player.body; B.reset(-2.5, -150, 0);
  const P = g.police; P.reset();
  const d = g.difficulty();
  const spots = [[-2.5 + 7, -150], [-2.5 - 7, -150], [-2.5, -150 + 8], [-2.5, -150 - 8]];
  for (const [x, z] of spots.slice(0, 3)) { const u = P.pool.find((p) => !p.active); P.activate(u, x, z, 0, d); u.parked = true; }
  for (let i = 0; i < 600 && g.state === 'playing'; i++) g.update(1 / 60, 1 / 60);
  return { end: g.endReason || g.state, why: g.bustWhy, gameSec: +(g.time - 40).toFixed(2) };
});
console.log('SCENARIO surrounded ' + JSON.stringify(scenA));

// ── 場面 B：逃げ切り（路地の奥に止まり、警察は遠く） ──
const scenB = await page.evaluate(async () => {
  const NE = window.__NE, g = NE.game;
  g.restart(); g.state = 'playing'; g.time = 40; NE.debugAutopilot(false);
  const P = g.police; P.reset();
  const B = g.player.body;
  B.reset(-2.5, -150, 0);
  // さっきまで (-250, 120) あたりで追われていて、そこで見失われた、という場面
  P.engaged = true; P.known = false; P.unseenT = 5; P.lastSeen.x = -250; P.lastSeen.z = 120;
  // 警察 2 台を 250m ほど離れた場所に（見えない場所）
  const d = g.difficulty();
  for (const [x, z] of [[-290, 160], [300, 200]]) { const u = P.pool.find((p) => !p.active); P.activate(u, x, z, 0, d); }
  const log = [];
  for (let i = 0; i < 60 * 40 && g.state === 'playing'; i++) {
    g.update(1 / 60, 1 / 60);
    if (i % 60 === 0) log.push([+(g.time - 40).toFixed(1), +P.evade.toFixed(2), P.known ? 1 : 0, Math.round(P.nearestDist)]);
  }
  return { end: g.endReason || g.state, gameSec: +(g.time - 40).toFixed(1), score: g.score, log: log.filter((_, i) => i % 2 === 0) };
});
console.log('SCENARIO escape ' + JSON.stringify(scenB));
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no errors');
await browser.close(); try { process.kill(-server.pid); } catch {}
process.exit(0);
