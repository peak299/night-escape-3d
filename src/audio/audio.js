// Web Audio API ですべての音を合成する（音声ファイルなし）
import { clamp } from '../util.js';

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('ne3d-muted') === '1';
    this.musicLevel = 0;
    this.started = false;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
    // スローモーションの間だけ音をこもらせるフィルター（ふだんは素通し）
    this.slowLp = ctx.createBiquadFilter(); this.slowLp.type = 'lowpass'; this.slowLp.frequency.value = 20000; this.slowLp.Q.value = 0.5;
    this.master.connect(this.slowLp).connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.music = ctx.createGain(); this.music.gain.value = 0.0; this.music.connect(this.master);

    // ノイズバッファ
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // 残響（自前のインパルス応答）
    this.reverb = ctx.createConvolver();
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.8, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const x = ir.getChannelData(ch);
      for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / x.length, 2.6);
    }
    this.reverb.buffer = ir;
    const revGain = ctx.createGain(); revGain.gain.value = 0.35;
    this.reverb.connect(revGain).connect(this.master);

    this.setupEngine();
    this.setupSkid();
    this.setupSiren();
    this.setupNitro();
    this.setupMusic();
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('ne3d-muted', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  noiseSource(loop = true) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise; s.loop = loop;
    s.loopStart = Math.random(); s.loopEnd = s.loopStart + 0.9;
    return s;
  }

  // ---- エンジン音 ----
  setupEngine() {
    const ctx = this.ctx;
    this.engOut = ctx.createGain(); this.engOut.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.Q.value = 3;
    this.engFilter.connect(this.engOut).connect(this.sfx);
    this.eng1 = ctx.createOscillator(); this.eng1.type = 'sawtooth';
    this.eng2 = ctx.createOscillator(); this.eng2.type = 'square';
    this.eng3 = ctx.createOscillator(); this.eng3.type = 'sawtooth';
    const g1 = ctx.createGain(); g1.gain.value = 0.5;
    const g2 = ctx.createGain(); g2.gain.value = 0.3;
    const g3 = ctx.createGain(); g3.gain.value = 0.25;
    this.eng1.connect(g1).connect(this.engFilter);
    this.eng2.connect(g2).connect(this.engFilter);
    this.eng3.connect(g3).connect(this.engFilter);
    // うなり（AM）
    const lfo = ctx.createOscillator(); lfo.frequency.value = 18;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.15;
    lfo.connect(lfoG).connect(g1.gain);
    this.engLfo = lfo;
    // ゴロゴロ
    const rumble = this.noiseSource();
    const rf = ctx.createBiquadFilter(); rf.type = 'bandpass'; rf.frequency.value = 120; rf.Q.value = 1.2;
    this.rumbleGain = ctx.createGain(); this.rumbleGain.gain.value = 0.2;
    rumble.connect(rf).connect(this.rumbleGain).connect(this.engFilter);
    for (const o of [this.eng1, this.eng2, this.eng3, lfo, rumble]) o.start();
    this.gear = 1;
  }

  // speed: m/s, throttle 0..1
  updateEngine(speed, throttle, nitro, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const gears = [0, 11, 22, 34, 47, 61, 90];
    let g = 1;
    while (g < gears.length - 1 && speed > gears[g]) g++;
    this.gear = g;
    const lo = gears[g - 1], hi = gears[g];
    const f = clamp((speed - lo) / (hi - lo), 0, 1);
    const rpm = 1000 + f * 5600 + (g === 1 ? 0 : 900) + throttle * 300;
    const base = rpm / 60 * 1.5;
    this.rpm = rpm;
    this.eng1.frequency.setTargetAtTime(base, t, 0.04);
    this.eng2.frequency.setTargetAtTime(base * 0.5, t, 0.04);
    this.eng3.frequency.setTargetAtTime(base * 1.01 * (nitro ? 2 : 1), t, 0.04);
    this.engLfo.frequency.setTargetAtTime(base * 0.25, t, 0.05);
    this.engFilter.frequency.setTargetAtTime(500 + throttle * 1600 + f * 1200 + (nitro ? 1500 : 0), t, 0.05);
    this.engOut.gain.setTargetAtTime(active ? 0.16 + throttle * 0.12 : 0.05, t, 0.08);
  }

  // ---- スキッド ----
  setupSkid() {
    const ctx = this.ctx;
    const n = this.noiseSource();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 2.5;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'peaking'; bp2.frequency.value = 2600; bp2.gain.value = 8;
    this.skidGain = ctx.createGain(); this.skidGain.gain.value = 0;
    n.connect(bp).connect(bp2).connect(this.skidGain).connect(this.sfx);
    n.start();
    this.skidFilter = bp;
  }
  updateSkid(amount) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.skidGain.gain.setTargetAtTime(clamp(amount, 0, 1) * 0.22, t, 0.05);
    this.skidFilter.frequency.setTargetAtTime(1100 + amount * 700, t, 0.1);
  }

  // ---- サイレン ----
  // 近い 2 台ぶんの声（ウェイル）。近づいてくると音程が上がり、離れていくと下がる（ドップラー効果を大げさにしたもの）
  setupSiren() {
    const ctx = this.ctx;
    this.sirens = [];
    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator(); osc.type = 'square';
      const base = i === 0 ? 900 : 760;
      osc.frequency.value = base;
      const lfo = ctx.createOscillator(); lfo.type = 'triangle'; lfo.frequency.value = i === 0 ? 0.35 : 0.29;
      const depth = ctx.createGain(); depth.gain.value = 380;
      lfo.connect(depth).connect(osc.frequency);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
      const gain = ctx.createGain(); gain.gain.value = 0;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
      osc.connect(lp).connect(gain).connect(pan).connect(this.sfx);
      const send = ctx.createGain(); send.gain.value = 0.3; gain.connect(send).connect(this.reverb);
      osc.start(); lfo.start();
      this.sirens.push({ osc, lfo, depth, gain, pan, lp, base, pitch: 1 });
    }
  }
  // list：近い順に { dist, pan, vr }（vr = 近づく速さ m/秒。正で近づいている）
  updateSiren(list, heat, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const yelp = heat >= 3; // 手配レベルが上がると「ウェイル」→「イェルプ」へ
    this.sirens.forEach((s, i) => {
      const c = list[i];
      const v = active && c ? Math.pow(clamp(1 - c.dist / 170, 0, 1), 1.6) * (i === 0 ? 0.075 : 0.05) : 0;
      s.gain.gain.setTargetAtTime(v, t, 0.1);
      if (!c) return;
      if (s.pan.pan) s.pan.pan.setTargetAtTime(clamp(c.pan, -0.8, 0.8), t, 0.1);
      // ドップラー：近づく速さ 1 m/秒あたり約 0.45%（実際の音速より大げさに）。近いほどわずかに高く・明るく
      const near = clamp(1 - c.dist / 120, 0, 1);
      const pitch = clamp(1 + c.vr / 220, 0.78, 1.3) * (1 + near * 0.05);
      s.pitch = pitch;
      s.osc.frequency.setTargetAtTime(s.base * pitch, t, 0.12);
      s.depth.gain.setTargetAtTime((yelp ? 260 : 380) * pitch, t, 0.2);
      s.lfo.frequency.setTargetAtTime(yelp ? (i ? 3.6 : 3.2) : (i ? 0.29 : 0.35), t, 0.2);
      s.lp.frequency.setTargetAtTime(1500 + near * 1500, t, 0.2);
    });
  }

  // ---- ヘリコプター（画質「高」で出る）：ローターの「バタバタ」 ----
  setupHeli() {
    const ctx = this.ctx;
    const n = this.noiseSource();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
    const chop = ctx.createGain(); chop.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 11;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 0.5;
    lfo.connect(lfoAmt).connect(chop.gain);
    this.heliGain = ctx.createGain(); this.heliGain.gain.value = 0;
    n.connect(lp).connect(chop).connect(this.heliGain).connect(this.sfx);
    n.start(); lfo.start();
  }
  updateHeli(dist, on) {
    if (!this.ctx) return;
    if (!this.heliGain) this.setupHeli();
    const v = on ? Math.pow(clamp(1 - dist / 220, 0, 1), 1.4) * 0.22 : 0;
    this.heliGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.3);
  }

  // ---- ニトロ ----
  setupNitro() {
    const ctx = this.ctx;
    const n = this.noiseSource();
    const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 600; hp.Q.value = 0.7;
    this.nitroGain = ctx.createGain(); this.nitroGain.gain.value = 0;
    n.connect(hp).connect(this.nitroGain).connect(this.sfx);
    n.start();
    this.nitroFilter = hp;
  }
  updateNitro(on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.nitroGain.gain.setTargetAtTime(on ? 0.12 : 0, t, on ? 0.03 : 0.15);
    this.nitroFilter.frequency.setTargetAtTime(on ? 900 : 400, t, 0.2);
  }
  nitroBurst() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noiseSource(false);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.5;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3500, t + 0.5);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    n.connect(f).connect(g).connect(this.sfx);
    n.start(t); n.stop(t + 0.8);
  }

  // ---- 単発の効果音 ----
  crash(intensity) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (this.lastCrash && t - this.lastCrash < 0.08) return;
    this.lastCrash = t;
    const k = clamp(intensity, 0.15, 1);
    // ノイズの衝撃
    const n = this.noiseSource(false);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(5000, t); lp.frequency.exponentialRampToValueAtTime(300, t + 0.4);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.9 * k, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    n.connect(lp).connect(g).connect(this.sfx);
    const send = ctx.createGain(); send.gain.value = 0.5; g.connect(send).connect(this.reverb);
    n.start(t); n.stop(t + 0.6);
    // 低いドン
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.3);
    const og = ctx.createGain(); og.gain.setValueAtTime(1.0 * k, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 0.4);
    // 金属音
    for (let i = 0; i < 3; i++) {
      const m = ctx.createOscillator(); m.type = 'square';
      m.frequency.value = 700 + Math.random() * 1800;
      const mg = ctx.createGain(); mg.gain.setValueAtTime(0.06 * k, t + i * 0.02); mg.gain.exponentialRampToValueAtTime(0.0005, t + 0.15 + i * 0.05);
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = m.frequency.value; bp.Q.value = 8;
      m.connect(bp).connect(mg).connect(this.sfx); m.start(t + i * 0.02); m.stop(t + 0.3);
    }
  }

  whoosh() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noiseSource(false);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(2500, t); f.frequency.exponentialRampToValueAtTime(400, t + 0.35);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.06); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    n.connect(f).connect(g).connect(this.sfx); n.start(t); n.stop(t + 0.45);
    this.blip(1320, 0.08, 0.06, 'triangle', 0.05);
    this.blip(1760, 0.1, 0.05, 'triangle', 0.1);
  }

  blip(freq, dur = 0.1, vol = 0.1, type = 'square', delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + dur + 0.02);
  }

  alarm() { // 手配レベル上昇
    this.blip(660, 0.12, 0.08, 'square', 0);
    this.blip(880, 0.12, 0.08, 'square', 0.14);
    this.blip(1320, 0.2, 0.07, 'square', 0.28);
  }

  // スローモーションの強さ k（0〜1）：音を少しこもらせる
  setSlow(k) {
    if (!this.ctx || this.slowK === k) return;
    this.slowK = k;
    this.slowLp.frequency.setTargetAtTime(20000 * Math.pow(0.06, k), this.ctx.currentTime, 0.05);
  }

  escapeJingle() { // 逃げ切り
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.blip(f, 0.22, 0.07, 'triangle', i * 0.09));
    this.blip(1568, 0.5, 0.06, 'square', 0.5);
  }

  gameOverSting() {
    if (!this.ctx) return;
    [0, 0.18, 0.36, 0.6].forEach((d, i) => this.blip([392, 349, 311, 196][i], 0.5, 0.08, 'sawtooth', d));
  }

  // ---- BGM：シンセウェーブ風シーケンサー ----
  setupMusic() {
    const ctx = this.ctx;
    this.delay = ctx.createDelay(1.0);
    const fb = ctx.createGain(); fb.gain.value = 0.35;
    const dl = ctx.createGain(); dl.gain.value = 0.3;
    this.delay.connect(fb).connect(this.delay);
    this.delay.connect(dl).connect(this.music);
    const rs = ctx.createGain(); rs.gain.value = 0.25;
    this.music.connect(rs).connect(this.reverb);
    this.bpm = 112;
    this.delay.delayTime.value = (60 / this.bpm) * 0.75;
    this.step = 0;
    this.nextTime = ctx.currentTime + 0.1;
    // Am - F - C - G（ルートの MIDI 番号と和音）
    this.prog = [
      { root: 45, chord: [57, 60, 64] },
      { root: 41, chord: [53, 57, 60] },
      { root: 48, chord: [55, 60, 64] },
      { root: 43, chord: [55, 59, 62] },
    ];
    this.intensity = 0; // 0: タイトル, 1..5: 手配レベル
    this.timer = setInterval(() => this.schedule(), 25);
  }

  setMusicIntensity(level, playing) {
    this.intensity = level;
    if (!this.ctx) return;
    this.music.gain.setTargetAtTime(playing ? 0.32 : 0.22, this.ctx.currentTime, 0.5);
  }

  schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const spb = 60 / this.bpm / 4; // 16 分音符
    while (this.nextTime < ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime, spb);
      this.nextTime += spb;
      this.step = (this.step + 1) % 64;
    }
  }

  playStep(step, t, spb) {
    const lvl = this.intensity;
    const bar = Math.floor(step / 16) % 4;
    const s = step % 16;
    const P = this.prog[bar];
    if (lvl >= 1 || s % 8 === 0) {
      if (s % 4 === 0) this.kick(t, lvl >= 1 ? 0.9 : 0.5);
    }
    if (lvl >= 1 && (s === 4 || s === 12)) this.snare(t);
    if (lvl >= 1 && s % 2 === 0) this.hat(t, s % 4 === 2 ? 0.09 : 0.04, s % 4 === 2);
    if (lvl >= 3 && s % 2 === 1) this.hat(t, 0.025, false);
    // ベース：8 分でオクターブ
    if (s % 2 === 0) this.bass(NOTE(P.root + (s % 4 === 2 ? 12 : 0)), t, spb * 1.8);
    // パッド：小節の頭
    if (s === 0) this.pad(P.chord.map(NOTE), t, spb * 16);
    // アルペジオ
    if (lvl >= 2) {
      const notes = [...P.chord, P.chord[0] + 12, P.chord[1] + 12];
      const n = notes[(s * (lvl >= 4 ? 3 : 1)) % notes.length] + 12;
      this.arp(NOTE(n), t, spb * 0.9, lvl >= 4 ? 0.05 : 0.035);
    }
    // リード（高レベル）
    if (lvl >= 4 && (s === 0 || s === 6 || s === 10)) {
      this.lead(NOTE(P.chord[(s / 2) % 3] + 24), t, spb * 3);
    }
  }

  kick(t, v) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.music); o.start(t); o.stop(t + 0.32);
  }
  snare(t) {
    const ctx = this.ctx;
    const n = this.noiseSource(false);
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1200;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(f).connect(g).connect(this.music);
    const send = ctx.createGain(); send.gain.value = 0.6; g.connect(send).connect(this.reverb);
    n.start(t); n.stop(t + 0.2);
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(120, t + 0.08);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.25, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og).connect(this.music); o.start(t); o.stop(t + 0.12);
  }
  hat(t, v, open) {
    const ctx = this.ctx;
    const n = this.noiseSource(false);
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + (open ? 0.12 : 0.04));
    n.connect(f).connect(g).connect(this.music); n.start(t); n.stop(t + 0.15);
  }
  bass(freq, t, dur) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(220, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.28, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f).connect(g).connect(this.music); o.start(t); o.stop(t + dur + 0.02);
  }
  pad(freqs, t, dur) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1100;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.09, t + dur * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    f.connect(g).connect(this.music);
    const send = ctx.createGain(); send.gain.value = 0.5; g.connect(send).connect(this.reverb);
    for (const fr of freqs) for (const det of [-8, 8]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
  }
  arp(freq, t, dur, v) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(f).connect(g); g.connect(this.music); g.connect(this.delay);
    o.start(t); o.stop(t + dur + 0.02);
  }
  lead(freq, t, dur) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq;
    const vib = ctx.createOscillator(); vib.frequency.value = 5.5; const vg = ctx.createGain(); vg.gain.value = 6;
    vib.connect(vg).connect(o.detune);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3000;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(f).connect(g); g.connect(this.music); g.connect(this.delay);
    o.start(t); vib.start(t); o.stop(t + dur + 0.02); vib.stop(t + dur + 0.02);
  }
}
