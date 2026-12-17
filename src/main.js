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
import { Game } from './game/game.js';
import { TuningPanel } from './ui/tuning.js';
import { QUALITY, loadQuality, saveQuality, nextQuality } from './quality.js';
import { damp } from './util.js';
import { loadCopTemplate } from './vehicles/copModel.js';
import { setCopTemplate } from './vehicles/carModel.js';
import copModelUrl from './assets/models/cop.glb?url';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');

const canvas = document.getElementById('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  document.body.innerHTML = '<div style="color:#fff;font:16px sans-serif;padding:40px;line-height:1.8">このブラウザでは WebGL（3D 表示）が使えないため、ゲームを起動できませんでした。<br>Chrome / Edge / Firefox / Safari の最新版でお試しください。</div>';
  throw e;
}
renderer.info.autoReset = false;
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); game.state === 'playing' && game.togglePause(); });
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
scene.environmentIntensity = 0.55;
const lights = createLights(scene);
const sky = createSky();
scene.add(sky);
const reflection = new WetReflection(renderer);
const city = new City(scene, reflection);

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
// パトカーの 3D モデルを読み込む（失敗したら自作のパトカー）。?nocopmodel で失敗時の動作を試せる
setCopTemplate(await loadCopTemplate(params.has('nocopmodel') ? 'missing.glb' : copModelUrl));
const game = new Game({ scene, audio, hud, input, fx });
const tuning = new TuningPanel(game.player.body.t, () => game.player.body);

const size = new THREE.Vector2();
const post = createPost(renderer, scene, camera, innerWidth * pixelRatio, innerHeight * pixelRatio);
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
  lights.moon.castShadow = Q.shadows;
  if (lights.moon.shadow.mapSize.x !== Q.shadowSize) {
    lights.moon.shadow.mapSize.set(Q.shadowSize, Q.shadowSize);
    if (lights.moon.shadow.map) { lights.moon.shadow.map.dispose(); lights.moon.shadow.map = null; }
  }
  reflection.enabled = Q.reflection;
  reflection.uniforms.uReflStrength.value = Q.reflection ? 1 : 0;
  post.ao.enabled = Q.ao;
  city.setQuality(level);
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
applyQuality(quality, false);

hud.showTitle(game.best);
hud.setMuted(audio.muted);
city.update(0, 0, 0);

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

let last = performance.now();
let elapsed = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const realDt = (now - last) / 1000;
  const rawDt = Math.min(0.05, realDt);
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
  if (input.hit('KeyQ')) { const q = nextQuality(quality); saveQuality(q); applyQuality(q, true); }
  input.endFrame();

  game.update(rawDt, realDt);
  const B = game.player.body;
  if (game.state === 'title') chase.updateTitle(rawDt, B);
  else if (game.state !== 'paused') chase.update(rawDt, B, { nitro: game.player.nitroOn, shake: game.shake });

  speedLines.update(rawDt, game.state === 'playing' ? B.speed : 0, game.player.nitroOn);
  city.update(B.x, B.z, rawDt);
  lights.follow(B.x, B.z);
  sky.userData.update(camera, elapsed);
  game.police.sync(rawDt, camera.position);

  // 音
  const playing = game.state === 'playing';
  const near = game.police.nearest(camera.position.x, camera.position.z);
  let pan = 0;
  if (near.unit) {
    const dx = near.unit.body.x - camera.position.x, dz = near.unit.body.z - camera.position.z;
    const yaw = chase.yaw;
    pan = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / Math.max(1, near.dist) * -1;
  }
  audio.updateEngine(B.speed, Math.max(0, B.throttle), game.player.nitroOn, game.state !== 'title');
  audio.updateSkid(playing || game.state === 'wrecking' ? Math.max(0, (B.slip - 4.5) / 6) * Math.min(1, B.speed / 10) : 0);
  audio.updateSiren(near.dist, pan, game.heat, game.state !== 'title');
  audio.updateNitro(game.player.nitroOn);

  // ポストエフェクトのパラメータ
  const u = post.final.uniforms;
  u.uTime.value = elapsed;
  u.uRadial.value = damp(u.uRadial.value, game.player.nitroOn ? 1 : Math.max(0, (B.speed - 50) / 60), 4, rawDt);
  u.uFlash.value = game.flash * 0.6;
  u.uDamage.value = playing ? Math.max(0, 1 - game.player.health / 35) : 0;
  post.bloom.strength = 0.62 + (game.player.nitroOn ? 0.25 : 0);

  if (game.state === 'playing' || game.state === 'wrecking' || game.state === 'countdown') hud.update(game);
  tuning.update();

  reflection.render(scene, camera);
  post.render();
}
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
    };
  },
  debugSkip(sec) { game.time += sec; },
  debugAutopilot(on) { game.autopilot = on; },
  debugAI() { return { stuck: game.police.stuckEvents || 0, dists: game.police.units.map((u) => Math.round(u.dist)), speeds: game.police.units.map((u) => Math.round(u.body.speed * 3.6)) }; },
  debugKill() { game.player.health = 0; },
  debugNoWalls(on) { game.debugNoWalls = on; },
  setQuality(q) { applyQuality(q, false); },
  get quality() { return quality; }, // ドリフト計測ボット用：ビルとの当たり判定を切る
};
