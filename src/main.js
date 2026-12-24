// エントリーポイント：レンダラー・ワールド・ゲームループの組み立て
import * as THREE from 'three';
import { City } from './world/city.js';
import { createSky, createEnvironment, createLights, FOG_COLOR } from './world/atmosphere.js';
import { WetReflection } from './world/reflection.js';
import { createPost } from './fx/post.js';
import { ParticleSystem, SkidMarks } from './fx/particles.js';
import { AudioEngine } from './audio/audio.js';
import { HUD } from './ui/hud.js';
import { Input } from './input.js';
import { ChaseCamera } from './camera.js';
import { SpeedLines } from './fx/speedlines.js';
import { Rain } from './fx/rain.js';
import { ReflectionGlows } from './fx/reflGlows.js';
import { Game } from './game/game.js';
import { placeCar } from './game/ground.js';
import { sightClear, lineClear } from './game/collision.js';
import { TuningPanel } from './ui/tuning.js';
import { QUALITY, QUALITY_ORDER, loadQuality, saveQuality, nextQuality } from './quality.js';
import { readFlags, installShaderErrorHook, measureFrame, isBlack, glReport, note, shaderErrors, injectNaN } from './safety.js';
import { damp } from './util.js';
import { getMap } from './world/map.js';
import { loadCopTemplate } from './vehicles/copModel.js';
import { setCopTemplate } from './vehicles/carModel.js';
import copModelUrl from './assets/models/cop.glb?url';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const FLAGS = readFlags(params); // ?post=0 などで機能を 1 つずつ切れる（src/safety.js）

const canvas = document.getElementById('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  document.body.innerHTML = '<div style="color:#fff;font:16px sans-serif;padding:40px;line-height:1.8">このブラウザでは WebGL（3D 表示）が使えないため、ゲームを起動できませんでした。<br>Chrome / Edge / Firefox / Safari の最新版でお試しください。</div>';
  throw e;
}
renderer.info.autoReset = false;
installShaderErrorHook(renderer);
// GPU が描けなくなった（コンテキスト喪失）とき：画質を 1 段下げて、ページを読み込み直す（同じタブで 2 回まで）
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  try { if (game.state === 'playing') game.togglePause(); } catch { /* 起動中 */ }
  const n = Number(sessionStorage.getItem('ne3d-lost') || 0);
  const lower = QUALITY_ORDER[Math.min(QUALITY_ORDER.length - 1, QUALITY_ORDER.indexOf(quality) + 1)];
  console.error('[gfx] WebGL context lost at quality ' + quality);
  if (n < 2) {
    sessionStorage.setItem('ne3d-lost', String(n + 1));
    saveQuality(lower);
    note(`GPU が描画できなくなりました。画質を「${QUALITY[lower].label}」に下げて読み込み直します…`);
    setTimeout(() => location.reload(), 1500);
  } else note('GPU が描画できなくなりました。ブラウザを再起動するか、別のブラウザでお試しください。');
});
let quality = loadQuality(params);
let basePR = TEST ? 0.75 : Math.min(window.devicePixelRatio || 1, QUALITY[quality].pr);
let pixelRatio = basePR;
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0062);
scene.background = FOG_COLOR.clone();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 2200);
camera.position.set(0, 4, -10);

scene.environment = createEnvironment(renderer);
const ENV_K = 0.55; // 空の照り返しの強さ
scene.environmentIntensity = ENV_K;
const lights = createLights(scene);
const sky = createSky();
scene.add(sky);
const reflection = new WetReflection(renderer);
const city = new City(scene, reflection);
const rain = new Rain(scene);
const reflGlows = new ReflectionGlows(scene); // 映り込みにだけ出る光（街灯・車のライト・パトランプ）

const fx = {
  sparks: new ParticleSystem(scene, 3000, true),
  smoke: new ParticleSystem(scene, 2000, false),
  skids: new SkidMarks(scene, 1800),
};
const audio = new AudioEngine();
const hud = new HUD();
const input = new Input();
input.bindTouch(document);
const chase = new ChaseCamera(camera);
scene.add(camera);
const speedLines = new SpeedLines(camera);
if (FLAGS.inject === 'nan') injectNaN(camera);
// パトカーの 3D モデルを読み込む（失敗したら自作のパトカー）。?nocopmodel で失敗時の動作を試せる
setCopTemplate(await loadCopTemplate(params.has('nocopmodel') ? 'missing.glb' : copModelUrl));
const game = new Game({ scene, audio, hud, input, fx });
const tuning = new TuningPanel(game.player.body.t, () => game.player.body, game.gtune);

const size = new THREE.Vector2();
const post = createPost(renderer, scene, camera, innerWidth * pixelRatio, innerHeight * pixelRatio, FLAGS);
function resize() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  post.composer.setPixelRatio(pixelRatio);
  post.setSize(innerWidth, innerHeight);
  renderer.getDrawingBufferSize(size);
  reflection.setSize(size.x, size.y);
  const s = size.y * 0.9;
  fx.sparks.uniforms.uScale.value = s;
  fx.smoke.uniforms.uScale.value = s;
}
addEventListener('resize', resize);
resize();

// 画質の切り替え（高 / 標準 / 低）
const qToast = document.createElement('div');
qToast.style.cssText = 'position:fixed;top:46%;left:50%;transform:translate(-50%,-50%);padding:10px 26px;font:700 18px system-ui,sans-serif;letter-spacing:.1em;color:#fff;background:rgba(10,4,30,.75);border:1px solid #3ff0ff;border-radius:4px;opacity:0;transition:opacity .4s;pointer-events:none;z-index:40';
document.body.appendChild(qToast);
function applyQuality(level, show) {
  quality = level;
  const Q = QUALITY[level];
  if (!TEST || params.has('hq')) basePR = Math.min(window.devicePixelRatio || 1, Q.pr);
  if (TEST && !params.has('hq')) basePR = 0.75;
  pixelRatio = basePR;
  lights.moon.castShadow = Q.shadows && FLAGS.shadow;
  if (lights.moon.shadow.mapSize.x !== Q.shadowSize) {
    lights.moon.shadow.mapSize.set(Q.shadowSize, Q.shadowSize);
    if (lights.moon.shadow.map) { lights.moon.shadow.map.dispose(); lights.moon.shadow.map = null; }
  }
  reflection.setMode(FLAGS.refl ? Q.reflection : 0); // 映り込みテクスチャの大きさは、下の resize() で合わせる
  rain.setQuality(level);
  post.ao.enabled = Q.ao && FLAGS.ssao;
  post.bloom.enabled = Q.bloom && FLAGS.bloom;
  usePost = Q.post && FLAGS.post;
  city.setQuality(level);
  game.heli.setEnabled(level === 'high' && FLAGS.heli); // ヘリは画質「高」だけ
  if (!FLAGS.props) for (const m of Object.values(city.props.mesh)) m.visible = false;
  resize();
  const lab = document.getElementById('q-label');
  if (lab) lab.textContent = Q.label;
  if (show) {
    qToast.textContent = `画質：${Q.label}`;
    qToast.style.opacity = '1';
    clearTimeout(applyQuality.t);
    applyQuality.t = setTimeout(() => { qToast.style.opacity = '0'; }, 1300);
  }
}
let usePost = true;
applyQuality(quality, false);

hud.showTitle(game.best);
hud.setMuted(audio.muted);
city.update(game.player.body.x, game.player.body.z, 0);

// 画面のボタン
document.getElementById('start-btn').addEventListener('click', () => game.start());
document.getElementById('retry-btn').addEventListener('click', () => game.restart());
document.getElementById('mute').addEventListener('click', () => { audio.init(); audio.setMuted(!audio.muted); hud.setMuted(audio.muted); });

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (game.state === 'playing') game.togglePause(); audio.ctx && audio.ctx.suspend(); }
  else if (audio.ctx) audio.ctx.resume();
});

// 解像度の自動調整（重い環境で fps を保つ）
let fpsAcc = 0, fpsFrames = 0, fps = 60, lowTimer = 0;
function autoQuality(dt) {
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 1) {
    fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0;
    if (TEST) return;
    if (fps < 42 && pixelRatio > 0.6) { lowTimer++; if (lowTimer >= 2) { pixelRatio = Math.max(0.6, pixelRatio - 0.15); resize(); lowTimer = 0; } }
    else if (fps > 58 && pixelRatio < basePR) { pixelRatio = Math.min(basePR, pixelRatio + 0.05); resize(); lowTimer = 0; }
    else lowTimer = 0;
  }
}

// パトカーが後ろから迫っている度合い（0〜1）と、その向き（-1 左〜1 右）。カメラを少し後ろ寄りにして、迫ってくる感じを出す
function pursuitThreat(B) {
  let threat = 0, side = 0;
  if (game.state !== 'playing') return { threat, threatSide: side };
  const fx = Math.sin(B.heading), fz = Math.cos(B.heading);
  for (const u of game.police.units) {
    if (u.parked || Math.abs(u.body.y - B.y) > 3) continue;
    const dx = u.body.x - B.x, dz = u.body.z - B.z, d = Math.hypot(dx, dz);
    if (d > 32 || dx * fx + dz * fz > 2) continue; // 後ろ（と真横）だけ
    const closing = (dx * (B.vx - u.body.vx) + dz * (B.vz - u.body.vz)) / Math.max(1, d) > -1; // 離れていっていない
    const k = Math.min(1, Math.max(0, (32 - d) / 20)) * (closing ? 1 : 0.5);
    if (k > threat) { threat = k; side = Math.sign(dz * fx - dx * fz) || 0; } // 正 = 右
  }
  return { threat, threatSide: side };
}

reflection.setRoofs(getMap().terrain.roofs);
rain.setRoofs(getMap().terrain.roofs);
const wetPlane = { y: 0, off: 0, last: 0, gx: 0, gz: 0 }; // 映り込みの鏡の面（なめらかに車のいる面へついていく）

let last = performance.now();
let elapsed = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const realDt = Math.max(0, (now - last) / 1000);
  // 起動直後の 1 コマ目は now が last より前になることがある。マイナスのまま進めると、被弾の赤い点滅などが逆に増えて画面が一瞬赤くなる
  const rawDt = Math.max(0, Math.min(0.05, realDt));
  last = now;
  elapsed += rawDt;
  autoQuality(rawDt);
  renderer.info.reset();

  // キー操作
  if (input.hit('Enter') || input.hit('TouchStart')) {
    if (game.state === 'title' || game.state === 'gameover') game.start();
  }
  if (input.hit('KeyR') && game.state !== 'title') game.restart();
  if (input.hit('KeyM')) { audio.init(); audio.setMuted(!audio.muted); hud.setMuted(audio.muted); }
  if (input.hit('KeyP') || input.hit('Escape')) game.togglePause();
  if (input.hit('KeyT')) tuning.toggle();
  if (input.hit('KeyQ')) { const q = nextQuality(quality); saveQuality(q); applyQuality(q, true); guard.recheck(); }
  input.endFrame();

  game.update(rawDt, realDt);
  const B = game.player.body;
  if (game.respawned) { game.respawned = false; chase.snap(B); }
  if (game.state === 'title') chase.updateTitle(rawDt, B);
  else if (game.state !== 'paused') chase.update(rawDt, B, { nitro: game.player.nitroOn, shake: game.shake, slow: game.slowmo.k, ...pursuitThreat(B) });

  speedLines.update(rawDt, game.state === 'playing' ? B.speed : 0, game.player.nitroOn);
  city.update(B.x, B.z, rawDt);
  lights.follow(B.x, B.z);
  sky.userData.update(camera, elapsed);
  game.police.sync(rawDt, camera.position);

  // 音：近い 2 台のサイレン（左右の位置と、近づく速さで音程が変わる）
  const playing = game.state === 'playing';
  const cx = camera.position.x, cz = camera.position.z, yaw = chase.yaw;
  const sirenList = [];
  for (const u of (game.police.byCam || []).slice(0, 2)) {
    const dx = u.body.x - cx, dz = u.body.z - cz, d = Math.max(1, Math.hypot(dx, dz), u.camDist || 0); // camDist：高さのちがいも入れた距離
    const pan = (dz * Math.sin(yaw) - dx * Math.cos(yaw)) / d; // 正 = 右
    const vr = -(dx * (u.body.vx - B.vx) + dz * (u.body.vz - B.vz)) / d; // 正 = 近づいている
    sirenList.push({ dist: d, pan, vr, u });
  }
  audio.updateEngine(B.speed, Math.max(0, B.throttle), game.player.nitroOn, game.state !== 'title');
  audio.updateSkid(playing || game.state === 'wrecking' ? Math.max(0, (B.slip - 4.5) / 6) * Math.min(1, B.speed / 10) : 0);
  audio.updateSiren(sirenList, game.heat, game.state !== 'title');
  audio.updateNitro(game.player.nitroOn);
  audio.setSlow(game.state === 'paused' ? 0 : game.slowmo.k);
  audio.updateHeli(game.heli.distTo(cx, cz), game.heli.active && game.state !== 'title');

  // ポストエフェクトのパラメータ
  const u = post.final.uniforms;
  u.uTime.value = elapsed;
  u.uRadial.value = damp(u.uRadial.value, game.player.nitroOn ? 1 : Math.max(0, (B.speed - 50) / 60), 4, rawDt);
  u.uFlash.value = game.flash * 0.6;
  u.uVignette.value = 1 + game.slowmo.k * 0.7; // スローの間は周りを少し暗くして車を目立たせる
  u.uDamage.value = playing ? Math.max(0, 1 - game.player.health / 35) : 0;
  post.bloom.strength = 0.62 + (game.player.nitroOn ? 0.25 : 0);
  // いちばん近いパトカーの赤・青の光を、画面の端ににじませる（45m 以内。12m より近くでは、それ以上濃くしない＝画面全体を染めない）
  const s0 = sirenList[0];
  const sk = s0 && game.state !== 'title' ? Math.pow(Math.max(0, 1 - Math.max(12, s0.dist) / 45), 1.5) * 0.42 * Math.max(s0.u.redOn, s0.u.blueOn) : 0;
  const red = s0 && s0.u.redOn > s0.u.blueOn;
  const wl = s0 ? Math.min(1, Math.max(0.15, 0.55 - s0.pan * 0.6)) : 0, wr = s0 ? Math.min(1, Math.max(0.15, 0.55 + s0.pan * 0.6)) : 0;
  u.uSirenL.value.setRGB((red ? 1 : 0.08) * sk * wl, (red ? 0.04 : 0.2) * sk * wl, (red ? 0.05 : 1) * sk * wl);
  u.uSirenR.value.setRGB((red ? 1 : 0.08) * sk * wr, (red ? 0.04 : 0.2) * sk * wr, (red ? 0.05 : 1) * sk * wr);

  if (game.state === 'playing' || game.state === 'wrecking' || game.state === 'countdown') hud.update(game);
  tuning.update();

  // 雨と、映り込みの光
  const rainOn = !!game.gtune.rainOn && FLAGS.rain;
  const paused = game.state === 'paused';
  const rainDt = paused ? 0 : rawDt * game.timeScale;
  rain.update(rainDt, realDt, B, camera, rainOn, game.gtune.rain);
  // 鏡の面を、車のいる路面に合わせる（空中では真下の路面）。傾きは急に変わらないようにならす
  // 高さは路面そのまま（遅れさせると、坂で映り込みがずれる）。段差を飛び降りたときだけ、差をなめらかに消す
  const step = B.hs - wetPlane.last; wetPlane.last = B.hs;
  if (Math.abs(step) > 0.2 + B.speed * 0.25 * rawDt) wetPlane.off = Math.abs(step) > 4 ? 0 : wetPlane.off - step;
  wetPlane.off = Math.abs(wetPlane.off) < 1e-3 ? 0 : damp(wetPlane.off, 0, 14, rawDt);
  wetPlane.y = B.hs + wetPlane.off;
  wetPlane.gx = damp(wetPlane.gx, B.gradX, 8, rawDt); wetPlane.gz = damp(wetPlane.gz, B.gradZ, 8, rawDt);
  if (B.flat && Math.abs(wetPlane.gx) + Math.abs(wetPlane.gz) < 1e-3) wetPlane.gx = wetPlane.gz = 0;
  reflection.setPlane(B.x, wetPlane.y, B.z, wetPlane.gx, wetPlane.gz);
  // トンネルの中には空が無いので、空の照り返し（路面と車のつや）を弱める。高架の下も同じ（横が開いているので少しだけ）
  const cp = camera.position, envTo = city.T.inTunnel(cp.x, cp.z, cp.y) ? ENV_K * 0.35 : city.T.roofOver(cp.x, cp.z, cp.y) ? ENV_K * 0.6 : ENV_K;
  if (scene.environmentIntensity !== envTo) scene.environmentIntensity = Math.abs(scene.environmentIntensity - envTo) < 0.003 ? envTo : damp(scene.environmentIntensity, envTo, 6, rawDt);
  reflection.uniforms.uRainAmount.value = rainOn ? game.gtune.rain : 0;
  reflection.uniforms.uRainTime.value = (reflection.uniforms.uRainTime.value + rainDt) % 600;
  reflGlows.mesh.visible = reflection.enabled && !reflGlows.mesh.userData.off;
  if (reflGlows.mesh.visible) reflGlows.update(game, city.propList);

  reflection.render(scene, camera);
  if (usePost) post.render();
  else { renderer.setRenderTarget(null); renderer.render(scene, camera); }
  guard.check();
}

// ── 黒画面の安全装置：起動して少したったら描画結果を読み、全面ほぼ黒なら画質を 1 段ずつ下げる ──
const guard = {
  frames: 0, checks: [0.8, 1.6, 2.4, 4, 7], at: 0, t0: performance.now(), results: [], lowered: [],
  // Q キーで画質を変えたあとも、少ししてから確かめる
  recheck() {
    const t = (performance.now() - this.t0) / 1000;
    this.checks = this.checks.slice(0, this.at).concat([t + 1.2, t + 2.5]);
    this.lowered.length = 0; this.saved = false;
  },
  check() {
    if (!FLAGS.guard && !FLAGS.diag) return;
    const t = (performance.now() - this.t0) / 1000;
    if (this.at >= this.checks.length || t < this.checks[this.at]) return;
    this.at++;
    const m = measureFrame(renderer);
    const black = isBlack(m);
    this.results.push({ t: Math.round(t * 10) / 10, quality, mean: Math.round(m.mean * 10) / 10, lit: Math.round(m.litRatio * 1000) / 1000, black });
    if (FLAGS.diag) diagUpdate();
    if (!black) {
      // 下げた画質で映ったら、その画質を保存して次回から使う
      if (this.lowered.length && !this.saved) { this.saved = true; saveQuality(quality); }
      return;
    }
    if (!FLAGS.guard) return;
    const i = QUALITY_ORDER.indexOf(quality);
    if (i >= QUALITY_ORDER.length - 1) { note('画面が真っ黒のままです。ブラウザの「ハードウェア アクセラレーション」の設定や、別のブラウザでお試しください。'); return; }
    const lower = QUALITY_ORDER[i + 1];
    this.lowered.push(quality + '>' + lower);
    console.warn(`[gfx] black frame at quality ${quality} (mean ${m.mean.toFixed(2)}, lit ${m.litRatio.toFixed(3)}) -> ${lower}`);
    applyQuality(lower, false);
    note(`画面が真っ黒だったため、画質を「${QUALITY[lower].label}」に下げました（Q キーで変更できます）。`, 9000);
    // 次のチェックまで少し待つ（新しいシェーダーの準備の時間）
    this.checks.push(t + 0.8, t + 1.6);
    this.checks.sort((a, b) => a - b);
  },
};
// 読み込み直しが成功したら、コンテキスト喪失の回数を戻す
setTimeout(() => sessionStorage.removeItem('ne3d-lost'), 20000);

// ── ?diag=1：GPU と描画の情報を画面に出す（不具合の報告用） ──
let diagEl = null;
function diagUpdate() {
  if (!diagEl) {
    diagEl = document.createElement('pre');
    diagEl.style.cssText = 'position:fixed;left:8px;top:110px;max-width:46vw;max-height:70vh;overflow:auto;margin:0;padding:8px;font:11px/1.4 monospace;color:#cfe;background:rgba(0,0,0,.75);z-index:61;pointer-events:auto;user-select:text;-webkit-user-select:text';
    document.body.appendChild(diagEl);
  }
  const r = glReport(renderer);
  const flags = Object.entries(FLAGS).filter(([, v]) => v === false).map(([k]) => k + '=0').join(' ') || '(なし)';
  diagEl.textContent = [
    `GPU: ${r.renderer}`, `WebGL2: ${r.webgl2}  画質: ${quality}  pixelRatio: ${pixelRatio}  切った機能: ${flags}`,
    `上限: texture ${r.maxTextureSize}, units ${r.maxTextureUnits}/${r.maxCombinedTextureUnits}, varyings ${r.maxVaryingVectors}, fragUniforms ${r.maxFragmentUniformVectors}, samples ${r.maxSamples}, highp ${r.fragHighpFloat}`,
    `浮動小数点バッファ: float ${r.colorBufferFloat}, half ${r.colorBufferHalfFloat}, floatLinear ${r.floatLinear}`,
    `シェーダーのエラー: ${shaderErrors.length}件`, ...shaderErrors.slice(0, 3).map((e) => (e.fLog || e.vLog || e.pLog).slice(0, 300)),
    `黒チェック: ${guard.results.map((x) => `${x.t}s ${x.quality} 明るさ${x.mean} 割合${x.lit}${x.black ? ' 黒!' : ''}`).join(' / ')}`,
    `自動で下げた: ${guard.lowered.join(', ') || 'なし'}`,
    `描画: ${renderer.info.render.calls} calls, ${renderer.info.render.triangles} tris, fps ${Math.round(fps)}`,
  ].join('\n');
}
if (FLAGS.diag) setInterval(diagUpdate, 1000);
requestAnimationFrame(frame);

// 自動検証用のフック
window.__NE = {
  ready: true,
  game,
  tuning,
  city,
  renderer,
  chase,
  camera,
  wetParts: { rain: rain.mesh, glows: reflGlows.mesh }, // 検証用（描画回数の内訳）
  glInfo() {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { webgl2: renderer.capabilities.isWebGL2, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'n/a', error: gl.getError() };
  },
  debugState() {
    const B = game.player.body;
    return {
      state: game.state, fps: Math.round(fps), speedKmh: Math.round(B.speed * 3.6), score: game.score, distance: Math.round(game.distance),
      health: Math.round(game.player.health), nitro: Math.round(game.player.nitro), police: game.police.units.length, heat: game.heat,
      drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, pos: [Math.round(B.x), Math.round(B.z)],
      nearestCop: Math.round(game.police.nearest(B.x, B.z).dist), glError: renderer.getContext().getError(),
      slowmo: game.slowmo.count, timeScale: +game.timeScale.toFixed(2), known: game.police.known, evade: +game.police.evade.toFixed(2), bust: +game.bust.toFixed(2), roles: game.police.units.map((x) => (x.parked ? 'P' : x.role[0])).join(''), heli: game.heli.active,
    };
  },
  debugSkip(sec) { game.time += sec; },
  debugAutopilot(on) { game.autopilot = on; },
  debugAI() { return { stuck: game.police.stuckEvents || 0, dists: game.police.units.map((u) => Math.round(u.dist)), speeds: game.police.units.map((u) => Math.round(u.body.speed * 3.6)) }; },
  debugKill() { game.player.health = 0; },
  debugNoWalls(on) { game.debugNoWalls = on; },
  clear(x, z, y) { return getMap().clearanceAt(x, z, y); }, // 検証用：建物からの距離（m）
  place(x, z, heading, y = 0) { placeCar(game.player.body, x, z, heading, y); chase.snap(game.player.body); }, // 検証用：高さを決めて車を置く
  placeCar, sightClear, lineClear, // 検証用
  setQuality(q) { applyQuality(q, false); },
  get quality() { return quality; },
  guard,
  shaderErrors,
  flags: FLAGS,
  glReport() { return glReport(renderer); },
  // 自動検証用：今の画面（描いた直後）の明るさを測る
  measure() { if (usePost) post.render(); else renderer.render(scene, camera); return measureFrame(renderer); }, // ドリフト計測ボット用：ビルとの当たり判定を切る
};
