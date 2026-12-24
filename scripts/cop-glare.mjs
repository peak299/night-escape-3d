// パトカーがすぐ後ろ・すぐ横に来たときに、画面全体が白や赤に飛ばないかを測る。
// 車とカメラを決まった場所に止め、パトカーの位置と点滅の色を変えながら、画面の明るさ・飛んだ画素の割合・色かぶりを数える。
// 使い方: npm run build && npm run glare   （QUALITY=high|standard|low、PARTS=1 で光を 1 つずつ消した内訳も出す、SHOT=crowd,touch で撮影、PLACE=tunnel|under でトンネルの中・高架の下を測る）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = Number(process.env.PORT || 4181), Q = process.env.QUALITY || 'standard', NAME = process.argv[2] || 'a';
const BASE = process.env.BASE_URL || `http://localhost:${PORT}/`;
mkdirSync('screenshots', { recursive: true });
const server = process.env.BASE_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock', ...(process.env.DIST ? ['--outDir', process.env.DIST] : [])], { stdio: 'ignore', detached: true });
process.on('exit', () => { try { server && process.kill(-server.pid); } catch {} });
if (server) for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${BASE}?test=1&hq&guard=0&rain=0&quality=${Q}`);
await page.waitForFunction(() => window.__NE && window.__NE.ready, null, { timeout: 90000 });

// 位置（プレイヤーから見た 横・前後）の一覧。カメラは車の 7〜10m 後ろなので、-8〜-14 がカメラのすぐ近く
const SPOTS = [
  ['none', []], ['touch', [[0.3, -4.9]]], ['near-cam', [[-2.2, -8.5]]], ['at-cam', [[0.4, -10.5]]], ['behind', [[2.5, -18]]],
  ['side', [[-3.2, -1]]], ['front', [[2.5, 9]]], ['crowd', [[0.3, -4.9], [-2.6, -9], [2.6, -8]]], ['pair-cam', [[0.5, -8.8], [-3, -12]]],
].filter((x) => !process.env.SPOTS || process.env.SPOTS.split(',').includes(x[0]));
const AT = { avenue: [-2.5, -330, 0, 0], tunnel: [380, -381, Math.PI / 2, 0], under: [-165, 195, Math.PI / 2, 0] }[process.env.PLACE || 'avenue'];
const res = await page.evaluate(async ({ SPOTS, parts, AT }) => {
  const NE = window.__NE, g = NE.game, P = g.police, B = g.player.body;
  document.getElementById('start-btn').click();
  g.update = () => {}; g.state = 'playing'; g.flash = 0; g.shake = 0;
  for (const c of g.traffic.cars) { c.active = false; c.model.group.visible = false; }
  const frame = () => new Promise((r) => requestAnimationFrame(() => r())); // 本物の 1 コマ（仕上げのパスの値が入る）を待つ
  const gl = NE.renderer.getContext();
  const stat = () => {
    NE.measure();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let lum = 0, white = 0, hot = 0, red = 0, blue = 0; const n = w * h;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], gg = px[i + 1], b = px[i + 2];
      lum += 0.2126 * r + 0.7152 * gg + 0.0722 * b;
      if (Math.min(r, gg, b) > 235) white++;
      if (Math.max(r, gg, b) > 250) hot++;
      if (r > 150 && r > 2 * gg && r > 1.5 * b) red++;
      if (b > 150 && b > 1.7 * r) blue++;
    }
    const pc = (v) => +(100 * v / n).toFixed(1);
    return { lum: +(lum / n).toFixed(1), white: pc(white), hot: pc(hot), red: pc(red), blue: pc(blue) };
  };
  const out = [];
  const H = AT[2], sh = Math.sin(H), ch = Math.cos(H);
  if (H) NE.place(...AT); else B.reset(-2.5, -330, 0);
  B.vx = 40 * sh; B.vz = 40 * ch; B.vF = 40; B.speed = 40; g.time = 75; g.heat = 3;
  g.player.model.group.position.set(B.x, 0, B.z); g.player.model.group.rotation.y = H;
  window.__scene = (cops, blue) => {
    P.reset();
    for (const at of cops) { const u = P.pool.find((p) => !p.active); P.activate(u, B.x + at[0] * ch + at[1] * sh, B.z + at[1] * ch - at[0] * sh, H, g.difficulty()); u.body.vx = 41 * sh; u.body.vz = 41 * ch; u.lightPhase = 0; }
    // カメラを落ち着かせる（パトカーが迫っているときの引いた位置）
    NE.chase.snap(B);
    const near = cops.length ? Math.min(...cops.map((c) => Math.hypot(...c))) : 99;
    const threat = cops.some((c) => c[1] < 2) ? Math.min(1, Math.max(0, (32 - near) / 20)) : 0;
    for (let i = 0; i < 240; i++) NE.chase.update(1 / 60, B, { nitro: false, shake: 0, slow: 0, threat, threatSide: cops.length ? -Math.sign(cops[0][0]) : 0 });
    P.time = blue ? 0.3 : 0.05; // 点滅の位相（赤が点く時刻・青が点く時刻）
    for (let k = 0; k < 40 && Math.sin(P.time * 38) <= 0; k++) P.time += 0.005;
  };
  window.__scene([], false); for (let i = 0; i < 3; i++) { await frame(); NE.measure(); } // 最初の数コマ（にじみの準備）は測らない
  for (const [name, at] of SPOTS) {
    for (const color of at.length ? ['red', 'blue'] : ['-']) {
      window.__scene(at, color === 'blue');
      const u = P.units[0];
      await frame();
      const row = { spot: name, color, camDist: u ? +Math.hypot(u.body.x - NE.camera.position.x, u.body.z - NE.camera.position.z).toFixed(1) : '-', ...stat() };
      out.push(row);
      if (parts && u) {
        // 光を 1 つずつ消して、明るさがどれだけ下がるかを見る
        const M = u.model, sync = P.sync.bind(P);
        const without = async (label, on, off) => { on(); await frame(); const s = stat(); row['no_' + label] = `${s.lum}/${s.hot}/${s.red + s.blue}`; off(); };
        await without('point', () => { P.sync = (a, b) => { sync(a, b); for (const l of P.lights) l.intensity = 0; }; }, () => { P.sync = sync; });
        await without('bar', () => { P.sync = (a, b) => { sync(a, b); M.lightbar.red.color.setRGB(0, 0, 0); M.lightbar.blue.color.setRGB(0, 0, 0); }; }, () => { P.sync = sync; });
        await without('heads', () => { for (const h of M.heads) h.visible = false; }, () => { for (const h of M.heads) h.visible = true; });
        await without('edge', () => { P.sync = (a, b) => { sync(a, b); P.byCam = []; }; }, () => { P.sync = sync; });
        if (NE.wetParts) await without('glows', () => { NE.wetParts.glows.userData.off = true; }, () => { NE.wetParts.glows.userData.off = false; });
        await without('model', () => { M.group.visible = false; }, () => { M.group.visible = true; });
      }
    }
  }
  return out;
}, { SPOTS, parts: !!process.env.PARTS, AT });
console.table(res);
for (const name of (process.env.SHOT || '').split(',').filter(Boolean)) {
  for (const blue of [false, true]) {
    await page.evaluate(({ cops, blue }) => { window.__scene(cops, blue); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }, { cops: SPOTS.find((x) => x[0] === name)[1], blue });
    await page.screenshot({ path: `screenshots/glare-${NAME}-${name}-${blue ? 'blue' : 'red'}.png` });
  }
}
// 合否：(1) 飛んだ画素・色に染まった画素・明るさの増え方が、画面の一定の割合を超えない。(2) 弱めすぎて赤・青の迫力が消えていない（横に並んだとき。もともと明るいトンネル・高架の下は、色だけで見る）
const LIMIT = { hot: 3, tint: 26, rise: 32 };
const base = (res.find((r) => r.spot === 'none') || { lum: 42 }).lum;
const bad = res.filter((r) => r.hot > LIMIT.hot || r.red + r.blue > LIMIT.tint || r.lum - base > LIMIT.rise);
const weak = res.filter((r) => r.spot === 'side' && (r.red + r.blue < 4 || (base < 60 && r.lum - base < 3)));
console.log(errors.length ? 'ERRORS ' + errors.slice(0, 5).join('\n') : 'no errors');
if (weak.length) console.log('NG: 赤・青の光が弱すぎる', weak.map((r) => r.color).join(', '));
console.log(bad.length ? `NG: ${bad.map((r) => `${r.spot}/${r.color}`).join(', ')}` : 'OK: 画面が飛ぶ場面なし');
await browser.close();
process.exit(errors.length || bad.length || weak.length ? 1 : 0);
