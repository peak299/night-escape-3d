// ゲーム本体：プレイヤー、警察、交通、スコア、ダメージ、演出のまとめ役
import * as THREE from 'three';
import { GAME, PLAYER_PARAMS } from '../config.js';

// スタート地点：中央のロータリー（目印の塔）へ向かう大通りの北側
export const START = { x: -2.5, z: -224, heading: 0 };
import { ArcadeBody } from '../vehicles/arcadeBody.js';
import { loadTune } from '../ui/tuning.js';
import { loadGameTune } from './gameTune.js';
import { createCarModel, syncCarModel } from '../vehicles/carModel.js';
import { resolveBuildings, collideCars, snapToLane } from './collision.js';
import { LaneFollower } from './laneFollow.js';
import { groundCar, placeCar, airInput, GROUND, layerGap } from './ground.js';
import { PoliceManager } from './police.js';
import { TrafficManager } from './traffic.js';
import { Pickups } from './pickups.js';
import { Helicopter } from '../fx/helicopter.js';
import { SlowMo } from './slowmo.js';
import { getMap } from '../world/map.js';
import { clamp, damp, rand } from '../util.js';

// 危機一髪の判定に使う、車体の外周の点（左右 × 前・中・後ろ。halfW・halfL を掛ける）
const CC_POINTS = [[1, 1], [-1, 1], [1, 0], [-1, 0], [1, -0.8], [-1, -0.8]];

export class Game {
  constructor({ scene, audio, hud, input, fx }) {
    this.scene = scene;
    this.audio = audio;
    this.hud = hud;
    this.input = input;
    this.fx = fx;
    this.state = 'title';
    this.best = Number(localStorage.getItem('ne3d-best') || 0);

    // プレイヤーはアーケード物理（操作の数値は調整パネル／ブラウザの保存から読む）。警察・一般車は CarBody のまま
    const body = new ArcadeBody({ ...PLAYER_PARAMS }, loadTune());
    const model = createCarModel({ role: 'player' });
    scene.add(model.group);
    // ヘッドライト（SpotLight）
    const heads = [];
    for (const sx of [-0.52, 0.52]) {
      const s = new THREE.SpotLight(0xfff1dc, 160, 90, 0.42, 0.55, 1.4);
      s.position.set(sx, 0.55, 2.15);
      s.target.position.set(sx * 1.5, 0, 24);
      s.castShadow = false;
      model.group.add(s, s.target);
      heads.push(s);
    }
    this.player = { body, model, heads, health: GAME.maxHealth, nitro: GAME.nitroMax * 0.6, nitroOn: false, contact: {} };

    this.police = new PoliceManager(scene);
    this.traffic = new TrafficManager(scene, 16);
    this.pickups = new Pickups(scene, 5);
    this.heli = new Helicopter(scene); // 画質「高」のときだけ main.js が有効にする
    this.contact = {};
    this.shake = 0;
    this.flash = 0;
    this.timeScale = 1;
    this.gtune = loadGameTune(); // 追手の強さ・スロー（調整パネルの下の段）
    this.slowmo = new SlowMo(this.gtune);
    this.reset();
  }

  reset() {
    const p = this.player;
    placeCar(p.body, START.x, START.z, START.heading);
    this.safe = { x: START.x, z: START.z, y: 0, heading: START.heading, t: 0 }; // 最後に道の上を走っていた場所（川に落ちたら、ここへ戻す）
    this.ap = null;
    p.health = GAME.maxHealth;
    p.nitro = GAME.nitroMax * 0.6;
    p.nitroOn = false;
    p.steer = 0;
    this.time = 0;
    this.distance = 0;
    this.bonus = 0;
    this.score = 0;
    this.nearMisses = 0;
    this.combo = 0;
    this.lastNearMiss = -99;
    this.heat = 1;
    this.maxHeat = 1;
    this.bustT = 0;
    this.bust = 0; // 捕まるゲージ（1 で BUSTED）
    this.bustWhy = '';
    this.driftT = 0;
    this.driftPts = 0;
    this.wreckT = 0;
    this.endReason = '';
    this.escapeBonus = 0;
    this.lastHitT = -99;
    this.closeCall = { on: false, t: 0, min: 9, dirty: false };
    this.closeCalls = 0;
    if (this.slowmo) this.slowmo.reset();
    p.slow = 0; // ぶつかった直後に少し遅くなる量（0〜）
    this.timeScale = 1;
    this.shake = 0;
    this.flash = 0;
    this.police.reset();
    this.traffic.reset(p.body);
    this.pickups.reset(p.body);
    this.heli.reset(p.body);
    this.fx.sparks.clear(); this.fx.smoke.clear(); this.fx.skids.clear();
    // タイトル用に後ろで待機するパトカー
    const u = this.police.spawn(p.body, this.difficulty(), true);
    if (u) { placeCar(u.body, START.x - 5, START.z - 16, 0.25); }
    syncCarModel(p.model, p.body, 0.016);
  }

  // 時間とともに強くなる。追手の強さ（調整パネル、c = 0.5〜1.5、標準 1）で全体を強め・弱める
  difficulty() {
    const t = this.time;
    const d = clamp(t / 210, 0, 1);
    const c = clamp(this.gtune.chase, 0.3, 2);
    return {
      d,
      chase: c,
      heat: this.heat,
      policeCount: clamp(Math.round((2 + Math.floor(t / 18)) * (0.6 + 0.4 * c)), 1, 10),
      policeSpeed: (50 + 17 * d) * (0.9 + 0.1 * c),
      lead: (0.35 + 1.3 * d) * (0.55 + 0.45 * c),
      aggression: (0.25 + 0.75 * d) * c,
      aheadChance: (0.25 + 0.35 * d) * Math.min(1.2, c),
      flankChance: clamp(0.5 * c, 0, 0.8),
      leapTime: (6 - 3 * d) / Math.sqrt(c),
      spawnInterval: (3 - 1.5 * d) / c,
      // 逃げ切り：警察から evadeDist m 以上離れ、どの警察からも見えない時間が evadeTime 秒続く
      evadeDist: 80,
      evadeTime: (9 + 1.5 * this.heat) * (0.6 + 0.4 * c),
      canEvade: t > 40, // 始まってすぐ（警察が 2 台だけの間）は逃げ切りにしない
    };
  }

  start() {
    if (this.state === 'gameover') this.reset();
    this.state = 'countdown';
    this.countdown = 3;
    this.lastCount = 4;
    this.hud.showPlaying();
    this.audio.init();
    this.audio.setMusicIntensity(0, true);
  }

  restart() {
    this.reset();
    this.start();
  }

  togglePause() {
    if (this.state === 'playing') { this.state = 'paused'; this.hud.showPause(true); }
    else if (this.state === 'paused') { this.state = 'playing'; this.hud.showPause(false); }
  }

  // ---- 毎フレーム ----
  update(rawDt, realDt = rawDt) {
    // スローモーション：実時間で進め、ゲームの時間の倍率を決める（大破・逃げ切りの演出中は下の wrecking の処理が決める）
    if (this.state !== 'wrecking' && this.state !== 'paused') {
      this.slowmo.update(rawDt);
      this.timeScale = this.state === 'playing' ? this.slowmo.scale : 1;
    }
    // ゲームの時間（物理・警察・一般車・火花や煙・パトランプ）はすべてこの dt で進む。キー入力は毎フレームそのまま読む
    const dt = rawDt * this.timeScale;
    const P = this.player;
    const B = P.body;
    const I = this.input;
    const playing = this.state === 'playing';
    const wrecking = this.state === 'wrecking';
    if (this.state === 'paused') return;
    if (this.state === 'countdown') {
      this.countdown -= Math.min(0.25, realDt);
      const n = Math.ceil(this.countdown);
      if (n !== this.lastCount && n > 0) { this.lastCount = n; this.hud.countdown(String(n)); this.audio.blip(660, 0.15, 0.12, 'square'); }
      if (this.countdown <= 0) {
        this.state = 'playing';
        this.hud.countdown('GO!');
        this.audio.blip(1320, 0.4, 0.12, 'square');
        this.audio.setMusicIntensity(1, true);
        this.audio.alarm();
      }
    }

    if (playing || wrecking) this.time += playing ? dt : 0;
    const diff = this.difficulty();

    // 入力
    let throttle = 0, steerIn = 0, hand = false, nitroWant = false;
    if (playing && this.autopilot) {
      ({ throttle, steer: steerIn, nitro: nitroWant } = this.autoDrive(dt));
    } else if (playing) {
      throttle = I.throttle; steerIn = I.steer; hand = I.handbrake; nitroWant = I.nitro;
    } else if (this.state === 'title') {
      throttle = 0;
    }
    P.steer = steerIn; // なめらかな追従は ArcadeBody 側（steerRate）で行う
    // ニトロ
    const wasOn = P.nitroOn;
    P.nitroOn = nitroWant && P.nitro > (wasOn ? 0 : 8) && throttle >= 0;
    if (P.nitroOn) { P.nitro = Math.max(0, P.nitro - GAME.nitroUse * dt); throttle = 1; }
    else if (playing) P.nitro = Math.min(GAME.nitroMax, P.nitro + GAME.nitroRegen * dt);
    if (P.nitroOn && !wasOn) { this.audio.nitroBurst(); this.shake += 0.3; }

    // ぶつかった直後は少し遅くなる（1.5 秒ほどで戻る）。耐久が減ると最高速もわずかに落ちる
    P.slow = Math.max(0, P.slow - dt * 0.22);
    const cap = 1 - Math.min(0.3, P.slow) - (1 - Math.max(0, P.health) / GAME.maxHealth) * 0.08;
    // 物理（サブステップ）
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    let maxImpact = 0, landing = 0;
    for (let s = 0; s < steps; s++) {
      if (this.state !== 'title' && this.state !== 'countdown') B.step(h, airInput(B, { throttle, steer: P.steer, handbrake: hand, nitro: P.nitroOn, cap, steerDt: h / Math.max(0.05, this.timeScale) }));
      if (!this.debugNoWalls) resolveBuildings(B, P.contact); // debugNoWalls はドリフト計測用（ふだんは常に判定する）
      if (P.contact.impact > maxImpact) { maxImpact = P.contact.impact; Object.assign(this.contact, P.contact); }
      groundCar(B, h); // 路面の高さ・坂の傾き・浮き・着地（平地では何もしない）
      if (B.landing > landing) landing = B.landing;
    }
    if (landing > 4) this.onLanding(landing);
    this.trackSafe(dt);
    if (maxImpact > 3) this.onPlayerHit(maxImpact, this.contact, 'wall');
    else if (P.contact.hit && B.speed > 8 && this.contact.scrape > 6) {
      // 壁に擦りながら走る火花
      this.emitSparks(this.contact.x, B.y + 0.5, this.contact.z, 2, this.contact.nx, this.contact.nz, 8);
      P.health -= 2.5 * dt;
    }

    if (this.state !== 'title' && this.state !== 'countdown') {
      this.police.update(dt, P, diff, (c, kind, u) => {
        if (c.impact > 9) { this.emitSparks(c.x, c.y + 0.5, c.z, 14, c.nx, c.nz, 12); this.puff(c.x, c.z, 6, c.y); }
        if (c.impact > 14 && u.dist < 60) this.copCrashed(u, 'COP CRASHED +300', 300);
      });
      this.policeEvents();
      this.traffic.update(dt, P, this.allBodies(), (c) => { if (c.impact > 9) this.emitSparks(c.x, c.y + 0.5, c.z, 8, c.nx, c.nz, 10); });
      this.carCollisions();
      this.nearMissCheck();
      if (playing) this.pickups.update(dt, B, (kind, label) => {
        if (kind === 'repair') P.health = Math.min(GAME.maxHealth, P.health + 30);
        else P.nitro = Math.min(GAME.nitroMax, P.nitro + 50);
        this.bonus += 100;
        this.hud.popup(label, kind === 'repair' ? 'repair' : 'near');
        [880, 1100, 1320].forEach((f, i) => this.audio.blip(f, 0.12, 0.07, 'triangle', i * 0.06));
      });
    }

    if (playing) {
      // スコア
      this.distance += Math.max(0, B.vF) * dt;
      // ドリフト
      if (B.slip > 5.5 && B.speed > 18 && !P.contact.hit) { this.driftT += dt; this.driftPts += B.speed * dt * 4; }
      else if (this.driftT > 0) {
        if (this.driftT > 1.0) {
          const pts = Math.round(this.driftPts / 10) * 10;
          this.bonus += pts;
          this.hud.popup(`DRIFT +${pts}`, 'drift');
        }
        // 長く・きれいに（ぶつからずに）決めて抜けた → スロー
        if (this.driftT > 1.8 && !P.contact.hit && this.time - this.lastHitT > this.driftT) this.slowmo.trigger('drift');
        this.driftT = 0; this.driftPts = 0;
      }
      this.checkCloseCall(dt);
      this.score = Math.floor(this.distance) + this.bonus;
      // 手配レベル
      const t = this.time;
      const heat = 1 + (t > 30) + (t > 70) + (t > 120) + (t > 180);
      const th = [0, 30, 70, 120, 180];
      this.heatProgress = heat >= 5 ? 1 : (t - th[heat - 1]) / (th[heat] - th[heat - 1]);
      if (heat > this.heat) {
        this.heat = heat; this.maxHeat = Math.max(this.maxHeat, heat);
        this.hud.popup(`HEAT LEVEL ${heat}`, 'heat');
        this.audio.alarm();
        this.audio.setMusicIntensity(heat, true);
      }
      // 逮捕判定（捕まるゲージ）：
      //   ・止まりかけで、すぐ横に警察（今までのルール。3 秒）
      //   ・囲まれる：13m 以内に 3 台以上いて、遅い（1.2 秒）
      //   ・くっつかれる：6.5m 以内に張り付かれ続ける（遅いと 3 秒、速く走っていても 7 秒ほど）
      // 数えるのは同じ高さにいる警察だけ（高架の上と下では捕まらない）
      const near = this.police.nearest(B.x, B.z, B.y);
      const n13 = this.police.countNear(B.x, B.z, 13, B.y);
      let rate = 0, why = '';
      if (B.speed < 3 && near.dist < 8.5) { rate = 1 / GAME.bustTime; why = 'STOPPED'; }
      if (n13 >= 3 && B.speed < 14 && 1 / 1.2 > rate) { rate = 1 / 1.2; why = 'SURROUNDED'; }
      if (near.dist < 6.5) { const r = B.speed < 20 ? 1 / 3 : 1 / 7; if (r > rate) { rate = r; why = 'PINNED'; } }
      if (rate > 0) { this.bust += dt * rate * (0.7 + 0.3 * diff.chase); this.bustWhy = why; }
      else this.bust = Math.max(0, this.bust - dt * 0.5);
      this.bustT = this.bust * GAME.bustTime; // 以前の表示・ボットとの互換
      if (this.bust >= 1) this.endGame('BUSTED');
      // 逃げ切り
      else if (this.police.evade >= 1) this.endGame('ESCAPED');
      if (P.health <= 0) { P.health = 0; this.endGame('WRECKED'); }
    }
    if (wrecking) {
      this.wreckT += Math.min(0.25, realDt); // 実時間で進める（低 fps でもゲームオーバー画面が遅れない）
      this.timeScale = damp(this.timeScale, 0.25, 3, rawDt);
      if (this.wreckT > 2.2) this.showGameOver();
    }

    this.hitCd = Math.max(0, (this.hitCd || 0) - dt);
    this.shake = Math.max(0, this.shake - rawDt * 2.2);
    this.flash = Math.max(0, this.flash - rawDt * 3);
    this.updateEffects(dt);
  }

  // 検証用の簡易ボット：前方の交差点をランダムに選んで走る
  // テスト用の自動運転：道路のつながりに沿って走り、交差点でときどき曲がる（曲がる前に減速）
  autoDrive(dt) {
    const B = this.player.body;
    const ap = this.ap || (this.ap = { nav: new LaneFollower(), stuck: 0, rev: 0 });
    if (!ap.nav.e || Math.hypot(ap.lx - B.x, ap.lz - B.z) > 40) ap.nav.reset(snapToLane(B.x, B.z, B.x + Math.sin(B.heading) * 50, B.z + Math.cos(B.heading) * 50, Math.random, B.y));
    const look = clamp(B.speed * 0.45, 10, 26);
    const tg = ap.nav.target(B.x, B.z, look, Math.random, 0.5);
    ap.lx = B.x; ap.lz = B.z;
    const da = Math.atan2(tg.x - B.x, tg.z - B.z) - B.heading;
    const a = Math.atan2(Math.sin(da), Math.cos(da));
    const corner = Math.abs(tg.turn) > 0.4 ? 15 : 60;
    const brakeDist = Math.max(0, (B.vF * B.vF - corner * corner) / (2 * 24)) + 10;
    let throttle = 1;
    if (tg.remaining < brakeDist && B.vF > corner) throttle = -1;
    else if (Math.abs(a) > 0.6 && B.vF > 16) throttle = -0.7;
    ap.stuck = Math.abs(B.vF) < 2 ? ap.stuck + dt : 0;
    if (ap.stuck > 1) { ap.rev = 1.0; ap.stuck = 0; }
    if (ap.rev > 0) { ap.rev -= dt; return { throttle: -1, steer: clamp(a * 3, -1, 1), nitro: false }; }
    return { throttle, steer: clamp(-a * 2.5, -1, 1), nitro: Math.abs(a) < 0.1 && tg.remaining > 80 && this.player.nitro > 40 };
  }

  allBodies() {
    const arr = [this.player.body];
    for (const u of this.police.units) arr.push(u.body);
    for (const c of this.traffic.cars) if (c.active) arr.push(c.body);
    return arr;
  }

  carCollisions() {
    const P = this.player;
    const tmp = {};
    const police = this.police.units;
    const traffic = this.traffic.cars.filter((c) => c.active);
    for (const u of police) {
      const imp = collideCars(P.body, u.body, tmp);
      if (imp > 0) { u.hitPlayer = true; if (imp > 2) this.onPlayerHit(imp, tmp, 'police'); }
    }
    for (const c of traffic) {
      const imp = collideCars(P.body, c.body, tmp);
      if (imp > 0) {
        c.hitPlayer = true;
        if (imp > 6) c.wrecked = 4;
        if (imp > 2.5) this.onPlayerHit(imp, tmp, 'traffic');
      }
    }
    for (let i = 0; i < police.length; i++) {
      for (let j = i + 1; j < police.length; j++) {
        const imp = collideCars(police[i].body, police[j].body, tmp);
        // パトカー同士の衝突（横・正面から来た車どうしがぶつかる）
        if (imp > 8 && Math.min(police[i].dist, police[j].dist) < 55) {
          this.emitSparks(tmp.x, tmp.y + 0.6, tmp.z, 16, tmp.nx, tmp.nz, 12); this.puff(tmp.x, tmp.z, 5, tmp.y);
          this.copCrashed(police[i], 'COP PILE-UP +400', 400);
        }
      }
      for (const c of traffic) {
        const imp = collideCars(police[i].body, c.body, tmp);
        if (imp > 6) {
          c.wrecked = 4; this.emitSparks(tmp.x, tmp.y + 0.6, tmp.z, 10, tmp.nx, tmp.nz, 10);
          if (imp > 10 && police[i].dist < 55) this.copCrashed(police[i], 'COP CRASHED +300', 300);
        }
      }
    }
    for (let i = 0; i < traffic.length; i++) for (let j = i + 1; j < traffic.length; j++) {
      const imp = collideCars(traffic[i].body, traffic[j].body, tmp);
      if (imp > 5) { traffic[i].wrecked = 4; traffic[j].wrecked = 4; }
    }
  }

  onPlayerHit(impact, c, kind) {
    const P = this.player;
    const playing = this.state === 'playing';
    let dmg = 0;
    if (kind === 'wall') dmg = Math.max(0, impact - 4.5) * 1.25;
    else if (kind === 'police') dmg = Math.max(0, impact - 2.5) * 1.5;
    else dmg = Math.max(0, impact - 3.5) * 1.1;
    // 1 回の上限と、車同士の連続ヒットを防ぐ短い無敵時間
    dmg = Math.min(dmg, kind === 'wall' ? 38 : 28);
    if (kind !== 'wall') { if (this.hitCd > 0) dmg *= 0.15; else if (dmg > 3) this.hitCd = 0.45; }
    if (playing) P.health -= dmg;
    if (impact > 3) this.lastHitT = this.time;
    const k = clamp(impact / 25, 0, 1);
    this.shake += 0.25 + k * 1.2;
    if (dmg > 2) this.flash = Math.min(1, this.flash + 0.25 + k * 0.6);
    this.audio.crash(k);
    this.emitSparks(c.x, (c.y || 0) + 0.6, c.z, 10 + Math.floor(k * 40), c.nx, c.nz, 6 + impact * 0.6);
    if (impact > 10) this.puff(c.x, c.z, 3 + Math.floor(k * 8), c.y);
    if (playing && dmg > 6) this.hud.damageFlash();
    // ぶつかると少し遅くなる
    if (playing && dmg > 2) P.slow = Math.min(0.3, P.slow + dmg / 90);
  }

  // 着地：弱ければ車体が沈むだけ。強く落ちるほど揺れ・火花・損傷（坂のジャンプや、高架から落ちたとき）
  onLanding(v) {
    const P = this.player, B = P.body, playing = this.state === 'playing';
    const k = clamp((v - 4) / 18, 0, 1);
    this.shake += 0.15 + k * 0.9;
    if (v > 7) { this.audio.crash(0.15 + k * 0.5); this.emitSparks(B.x, B.y + 0.15, B.z, 6 + Math.floor(k * 26), 0, 0, 7); this.puff(B.x, B.z, 2 + Math.floor(k * 6), B.y); }
    const dmg = Math.min(26, Math.max(0, v - GROUND.landSafe) * 1.5);
    if (playing && dmg > 1) {
      P.health -= dmg; this.lastHitT = this.time;
      P.slow = Math.min(0.3, P.slow + dmg / 90);
      if (dmg > 5) { this.hud.damageFlash(); this.flash = Math.min(1, this.flash + 0.2); }
    }
  }

  // 道の上を走っている間、ときどき場所を覚えておく。川に落ちたら耐久を減らして、そこへ戻す
  trackSafe(dt) {
    const P = this.player, B = P.body, S = this.safe, map = getMap();
    if (B.splash) {
      B.splash = false;
      if (this.state === 'playing') { P.health -= 30; this.lastHitT = this.time; this.hud.popup('SPLASH! -30', 'heat'); this.hud.damageFlash(); }
      for (let i = 0; i < 40; i++) this.fx.smoke.emit(B.x + rand(-2, 2), -2, B.z + rand(-2, 2), rand(-3, 3), rand(4, 10), rand(-3, 3), rand(0.7, 1.4), 0.8, 3, 0.6, 0.68, 0.8, 12, 0.6, 0.5);
      this.audio.crash(0.6);
      this.shake += 0.8;
      this.backToRoad();
      return;
    }
    // 手すりを越えて植え込みなど「物の中」に落ち、押し戻しても出られないとき：最後に走っていた道に戻す（ダメージなし）
    S.stuck = map.zoneAt(B.x, B.z) && !B.air && map.insideObstacle(B.x, B.z, B.y) ? (S.stuck || 0) + dt : 0;
    if (S.stuck > 1) { S.stuck = 0; this.backToRoad(); return; }
    S.t += dt;
    if (S.t < 0.25 || B.air || B.speed < 3) return;
    if (map.zoneAt(B.x, B.z) && map.terrain.inRiver(B.x, B.z)) return; // 橋の上は覚えない
    if (map.clearanceAt(B.x, B.z, B.y) < 2) return;
    S.t = 0; S.x = B.x; S.z = B.z; S.y = B.y; S.heading = Math.atan2(B.vx, B.vz);
  }

  // 最後に走っていた道へ戻す
  backToRoad() {
    const S = this.safe;
    const s = getMap().snapToLane(S.x, S.z, S.x + Math.sin(S.heading) * 40, S.z + Math.cos(S.heading) * 40, () => 0, S.y);
    placeCar(this.player.body, s.x, s.z, s.heading, s.y);
    this.respawned = true; // カメラもいっしょに飛ばす（main.js）
    this.hitCd = 1;
  }

  // パトカーがクラッシュした（振り切った）
  copCrashed(u, label, pts) {
    if (u.crashCd > this.time || layerGap(u.body, this.player.body) > 0) return; // 高架の上など、別の階での衝突は数えない
    u.crashCd = this.time + 3;
    this.audio.crash(0.4);
    this.hud.popup(label, 'drift');
    if (this.state === 'playing') {
      this.bonus += pts;
      if (u.dist < 45) this.slowmo.trigger('copCrash'); // パトカーを振り切った・クラッシュさせた瞬間 → スロー
    }
  }

  // 危機一髪：建物（や岸）のすぐ横を、ぶつからずに高速で抜けた瞬間
  // 車体の外周の 6 点で「建物からの距離」を調べ、0.9m 未満まで近づいてから 2.2m 以上に離れたら成立（壁に沿って長く走るのは除く）
  checkCloseCall(dt) {
    if (this.debugNoWalls) return; // 壁を切った計測中は数えない
    const B = this.player.body, P = this.player, cc = this.closeCall, map = getMap();
    const fx = Math.sin(B.heading), fz = Math.cos(B.heading), lx = Math.cos(B.heading), lz = -Math.sin(B.heading);
    let gap = Infinity;
    for (const [sx, sz] of CC_POINTS) {
      const ox = sx * B.halfW, oz = sz * B.halfL;
      gap = Math.min(gap, map.clearanceAt(B.x + lx * ox + fx * oz, B.z + lz * ox + fz * oz, B.y));
    }
    const fast = B.speed > 28;
    if (!cc.on) {
      // 高架とトンネルは外側の車線でも壁まで 0.65m しかないので、本当にぎりぎりのときだけ数える
      if (gap < (map.zoneAt(B.x, B.z) && map.terrain.corridorAt(B.x, B.z, B.y) ? 0.45 : 0.9) && fast && !P.contact.hit) { cc.on = true; cc.t = 0; cc.min = gap; cc.dirty = false; }
      return;
    }
    cc.t += dt;
    cc.min = Math.min(cc.min, gap);
    if (P.contact.hit) cc.dirty = true;
    if (gap > 2.2 || !fast) {
      if (!cc.dirty && fast && cc.t < 1.2 && this.time - this.lastHitT > 1) {
        this.closeCalls++;
        this.bonus += 150;
        this.hud.popup('CLOSE CALL +150', 'near');
        this.audio.whoosh();
        this.slowmo.trigger('closeCall');
      }
      cc.on = false;
    }
  }

  // 警察からの知らせ（検問・見失った・見つかった）
  policeEvents() {
    const ev = this.police.events;
    const playing = this.state === 'playing';
    for (const e of ev) {
      if (!playing) continue;
      if (e.type === 'roadblock') { this.hud.popup('ROADBLOCK AHEAD', 'heat'); this.audio.alarm(); }
      else if (e.type === 'lost') { this.hud.popup('LOST THEM — STAY HIDDEN', 'near'); }
      else if (e.type === 'spotted') { this.hud.popup('SPOTTED!', 'heat'); this.audio.blip(990, 0.1, 0.07, 'square'); this.audio.blip(740, 0.14, 0.07, 'square', 0.12); }
      else if (e.type === 'roadblockRun' && e.clean) { this.bonus += 500; this.hud.popup('ROADBLOCK RUN +500', 'drift'); this.audio.whoosh(); this.slowmo.trigger('roadblock'); }
    }
    ev.length = 0;
  }

  nearMissCheck() {
    const P = this.player.body;
    const check = (o, kind) => {
      const d = Math.hypot(o.body.x - P.x, o.body.z - P.z);
      if (d < 9 && Math.abs((o.body.y || 0) - P.y) < 2.5) {
        if (!o.tracking) { o.tracking = true; o.minDist = d; o.hitPlayer = false; o.relMax = 0; }
        o.minDist = Math.min(o.minDist, d);
        o.relMax = Math.max(o.relMax, Math.hypot(P.vx - o.body.vx, P.vz - o.body.vz));
      } else if (o.tracking) {
        o.tracking = false;
        if (!o.hitPlayer && o.minDist < 4.3 && P.speed > 20 && o.relMax > 12 && this.state === 'playing') {
          this.nearMiss(kind);
          // とくにぎりぎり（車の中心どうし 3.6m 未満 ≒ 車体の間 1.6m 未満）を高速で抜けた → スロー
          if (o.minDist < 3.6 && P.speed > 28 && o.relMax > 20) this.slowmo.trigger('nearMiss');
        }
      }
    };
    for (const u of this.police.units) check(u, 'police');
    for (const c of this.traffic.cars) if (c.active) check(c, 'traffic');
  }

  nearMiss(kind) {
    const now = this.time;
    this.combo = now - this.lastNearMiss < 4 ? Math.min(5, this.combo + 1) : 1;
    this.lastNearMiss = now;
    const pts = GAME.nearMissBonus * this.combo * (kind === 'police' ? 1.5 : 1);
    this.bonus += pts;
    this.nearMisses++;
    this.player.nitro = Math.min(GAME.nitroMax, this.player.nitro + GAME.nearMissNitro);
    this.hud.popup(`NEAR MISS +${pts}${this.combo > 1 ? `  x${this.combo}` : ''}`, 'near');
    this.audio.whoosh();
  }

  endGame(reason) {
    if (this.state !== 'playing') return;
    this.state = 'wrecking';
    this.endReason = reason;
    this.wreckT = 0;
    this.player.nitroOn = false;
    if (reason === 'ESCAPED') {
      // 逃げ切り：手配レベルと時間に応じたボーナス
      this.escapeBonus = 1000 * this.heat + Math.floor(this.time) * 10;
      this.bonus += this.escapeBonus;
      this.score = Math.floor(this.distance) + this.bonus;
      this.hud.popup(`ESCAPED +${this.escapeBonus}`, 'repair');
      this.audio.escapeJingle();
      return;
    }
    this.shake += 1.2;
    this.flash = 1;
    this.audio.crash(1);
    this.audio.gameOverSting();
    const B = this.player.body;
    if (reason === 'WRECKED') {
      for (let i = 0; i < 60; i++) this.fx.sparks.emit(B.x, B.y + 0.8, B.z, rand(-9, 9), rand(2, 12), rand(-9, 9), rand(0.4, 1.2), 0.16, 0.04, 3, rand(0.8, 1.6), 0.3, 14, 0.5);
      for (let i = 0; i < 14; i++) this.fx.sparks.emit(B.x + rand(-1, 1), B.y + rand(0.4, 1.4), B.z + rand(-1, 1), rand(-2, 2), rand(1, 4), rand(-2, 2), rand(0.4, 0.8), 1.0, 2.2, 1.2, 0.4, 0.06, -1, 1, 0.3);
    }
  }

  showGameOver() {
    this.state = 'gameover';
    this.timeScale = 1;
    const isBest = this.score > this.best;
    if (isBest) { this.best = this.score; localStorage.setItem('ne3d-best', String(this.best)); }
    this.hud.showGameOver({
      reason: this.endReason, score: this.score, distance: Math.floor(this.distance), nearMisses: this.nearMisses,
      heat: this.maxHeat, time: this.time, best: this.best, isBest, escapeBonus: this.escapeBonus,
    });
    this.audio.setMusicIntensity(0, false);
  }

  puff(x, z, n, y = 0) {
    for (let i = 0; i < n; i++) this.fx.smoke.emit(x + rand(-1, 1), y + 0.6, z + rand(-1, 1), rand(-2, 2), rand(0.5, 2), rand(-2, 2), rand(0.8, 1.6), 1, 4, 0.5, 0.48, 0.52, -0.3, 1.5, 0.4);
  }

  emitSparks(x, y, z, n, nx = 0, nz = 0, speed = 8) {
    const S = this.fx.sparks;
    for (let i = 0; i < n; i++) {
      S.emit(x, y + rand(-0.2, 0.3), z,
        nx * speed * rand(0.2, 1) + rand(-1, 1) * speed * 0.6, rand(1, 6), nz * speed * rand(0.2, 1) + rand(-1, 1) * speed * 0.6,
        rand(0.25, 0.7), rand(0.12, 0.22), 0.04, 4, rand(1.6, 2.6), 0.5, 14, 0.6, 1);
    }
  }

  updateEffects(dt) {
    const P = this.player;
    const B = P.body;
    const fx = this.fx;
    const h = B.heading;
    const fX = Math.sin(h), fZ = Math.cos(h), lX = Math.cos(h), lZ = -Math.sin(h);
    const tP = Math.tan(B.pitch), tR = Math.tan(B.roll);
    const toWorld = (v) => [B.x + lX * v.x + fX * v.z, B.y + v.y + v.z * tP + v.x * tR, B.z + lZ * v.x + fZ * v.z];
    fx.sparks.floorY = fx.smoke.floorY = B.air ? B.hs : B.y; // 火花がはね返る床の高さ
    const active = this.state !== 'title';
    // 排気
    if (active && Math.random() < 0.5 + B.throttle * 0.4) {
      for (const e of P.model.exhausts) {
        const [x, y, z] = toWorld(e);
        fx.smoke.emit(x, y, z, -fX * 2 + rand(-0.4, 0.4), rand(0.3, 0.9), -fZ * 2 + rand(-0.4, 0.4), rand(0.5, 0.9), 0.25, 1.1, 0.5, 0.5, 0.55, -0.3, 1.2, 0.18);
      }
    }
    // ニトロ炎
    if (P.nitroOn) {
      for (const e of P.model.exhausts) {
        const [x, y, z] = toWorld(e);
        for (let k = 0; k < 4; k++) {
          fx.sparks.emit(x, y, z, B.vx - fX * rand(8, 16) + rand(-0.6, 0.6), rand(-0.3, 0.5), B.vz - fZ * rand(8, 16) + rand(-0.6, 0.6),
            rand(0.08, 0.18), rand(0.45, 0.7), 0.1, 0.4, 1.2, 4, 0, 4, 0.9);
        }
      }
    }
    // タイヤスモークとスキッドマーク
    const slip = active ? B.slip : 0;
    const skidI = clamp((slip - 4) / 6, 0, 1);
    P.model.rearWheels.forEach((w, i) => {
      const [x, , z] = toWorld(w), y = B.y + w.z * tP + w.x * tR;
      fx.skids.add('p' + i, x, z, fX, fZ, skidI > 0.05 && B.speed > 3 && !B.air ? skidI : 0, undefined, B.flat ? y : y + 0.035); // 坂では、見た目の路面が最大 5cm 高いので少し上げる
      if (skidI > 0.15 && !B.air && Math.random() < skidI) {
        fx.smoke.emit(x, y + 0.3, z, rand(-1, 1) + B.vx * 0.2, rand(0.5, 1.5), rand(-1, 1) + B.vz * 0.2, rand(0.9, 1.8), 0.8, 4.2, 0.62, 0.6, 0.66, -0.4, 1.4, 0.35 * skidI);
      }
    });
    // 警察と一般車のスキッド
    for (const u of this.police.units) {
      const b = u.body;
      const si = clamp((b.slip - 5) / 6, 0, 1);
      fx.skids.add('u' + this.police.pool.indexOf(u), b.x - Math.sin(b.heading) * 1.4, b.z - Math.cos(b.heading) * 1.4, 0, 0, si > 0.1 && b.speed > 4 && !b.air ? si : 0, 0.5, b.flat ? 0 : b.y - Math.tan(b.pitch) * 1.4 + 0.035);
    }
    // 損傷の煙・炎
    if (active && P.health < 45) {
      const k = 1 - P.health / 45;
      const [x, y, z] = toWorld({ x: 0, y: 0.9, z: 1.6 });
      if (Math.random() < 0.3 + k * 0.6) fx.smoke.emit(x, y, z, rand(-0.5, 0.5) - B.vx * 0.1, rand(1.5, 3), rand(-0.5, 0.5) - B.vz * 0.1, rand(1, 2), 0.6, 3, 0.08, 0.08, 0.09, -0.5, 1, 0.55 * (0.4 + k));
      if (P.health < 20 && Math.random() < 0.5) fx.sparks.emit(x, y, z, rand(-0.5, 0.5), rand(1, 2.5), rand(-0.5, 0.5), rand(0.2, 0.5), 0.6, 0.2, 3, 1, 0.15, -2, 1, 0.8);
    }
    if (this.state === 'wrecking' || (this.state === 'gameover' && this.endReason === 'WRECKED')) {
      if (Math.random() < 0.7) fx.smoke.emit(B.x + rand(-1, 1), B.y + 1, B.z + rand(-1, 1), rand(-0.5, 0.5), rand(2, 4), rand(-0.5, 0.5), rand(1.5, 3), 1, 5, 0.06, 0.06, 0.07, -0.6, 0.8, 0.6);
      if (Math.random() < 0.5) fx.sparks.emit(B.x + rand(-0.8, 0.8), B.y + 0.9, B.z + rand(-0.8, 0.8), rand(-0.3, 0.3), rand(1.5, 3), rand(-0.3, 0.3), rand(0.3, 0.6), 0.6, 0.2, 1.4, 0.45, 0.08, -2, 1, 0.4);
    }
    fx.sparks.update(dt);
    fx.smoke.update(dt);
    // ヘリ：手配レベル 2 から、追跡中に上空へ来る（見失うと最後に見た場所を探す）
    const pol = this.police;
    this.heli.update(dt, B, (this.state === 'playing' || this.state === 'wrecking') && this.heat >= 2 && pol.engaged, pol.known, pol.lastSeen);

    // 見た目の同期
    syncCarModel(P.model, B, dt);
    P.model.underglow.material.color.setRGB(P.nitroOn ? 0.4 : 0.1, P.nitroOn ? 0.6 : 0.9, P.nitroOn ? 2.4 : 1.6);
    if (P.model.update) P.model.update(dt, { nitro: P.nitroOn, throttle: B.throttle, speed: B.speed });
    this.traffic.sync(dt);
  }
}
