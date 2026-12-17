// HUD と各画面（タイトル・ポーズ・ゲームオーバー）
import { BLOCK } from '../config.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');

export class HUD {
  constructor() {
    this.el = {
      hud: $('hud'), title: $('title'), over: $('gameover'), pause: $('pause'),
      score: $('score'), dist: $('dist'), best: $('best'), speed: $('speed'), gear: $('gear'),
      arc: $('speed-arc'), nitro: $('nitro-fill'), health: $('health-fill'), healthTxt: $('health-txt'),
      stars: $('stars'), cops: $('cops'), popups: $('popups'), bust: $('bust'), bustFill: $('bust-fill'),
      titleBest: $('title-best'), heatFill: $('heat-fill'), hint: $('hint'), count: $('countdown'), mute: $('mute'), damage: $('damage-vignette'),
    };
    this.map = $('minimap');
    this.mctx = this.map.getContext('2d');
    this.arcLen = 0;
    this.lastHeat = 0;
    this.lastStars = -1;
  }

  showTitle(best) {
    this.el.title.classList.add('show');
    this.el.hud.classList.remove('show');
    this.el.over.classList.remove('show');
    this.el.titleBest.textContent = best > 0 ? `BEST  ${fmt(best)}` : '';
  }
  showPlaying() {
    this.el.title.classList.remove('show');
    this.el.over.classList.remove('show');
    this.el.pause.classList.remove('show');
    this.el.hud.classList.add('show');
    this.el.popups.innerHTML = '';
  }
  countdown(text) {
    const c = this.el.count;
    c.textContent = text;
    c.classList.remove('go'); void c.offsetWidth; c.classList.add('go');
    if (text === 'GO!') { this.el.hint.classList.add('show'); setTimeout(() => this.el.hint.classList.remove('show'), 7000); }
  }
  showPause(on) { this.el.pause.classList.toggle('show', on); }
  setMuted(m) { this.el.mute.textContent = m ? '🔇 M' : '🔊 M'; }

  showGameOver(s) {
    this.el.hud.classList.remove('show');
    const o = this.el.over;
    $('go-reason').textContent = s.reason;
    $('go-reason').className = s.reason === 'BUSTED' ? 'busted' : 'wrecked';
    $('go-score').textContent = fmt(s.score);
    $('go-dist').textContent = `${fmt(s.distance)} m`;
    $('go-near').textContent = s.nearMisses;
    $('go-heat').textContent = '★'.repeat(s.heat);
    $('go-time').textContent = `${Math.floor(s.time / 60)}:${String(Math.floor(s.time % 60)).padStart(2, '0')}`;
    $('go-best').textContent = fmt(s.best);
    $('go-record').style.display = s.isBest ? 'block' : 'none';
    o.classList.add('show');
  }

  popup(text, cls = '') {
    const d = document.createElement('div');
    d.className = 'popup ' + cls;
    d.textContent = text;
    this.el.popups.appendChild(d);
    setTimeout(() => d.remove(), 1800);
    while (this.el.popups.children.length > 4) this.el.popups.firstChild.remove();
  }

  damageFlash() {
    const d = this.el.damage;
    d.classList.remove('hit');
    void d.offsetWidth;
    d.classList.add('hit');
  }

  update(g) {
    const P = g.player, B = P.body;
    const kmh = Math.round(B.speed * 3.6);
    this.el.score.textContent = fmt(g.score);
    this.el.dist.textContent = `${fmt(g.distance)} m`;
    this.el.best.textContent = fmt(Math.max(g.best, g.score));
    this.el.speed.textContent = kmh;
    this.el.gear.textContent = B.vF < -1 ? 'R' : String(g.audio.gear || 1);
    if (!this.arcLen) this.arcLen = this.el.arc.getTotalLength();
    const f = Math.min(1, kmh / 300);
    this.el.arc.style.strokeDashoffset = String(this.arcLen * (1 - f));
    this.el.arc.classList.toggle('nitro', P.nitroOn);
    this.el.nitro.style.width = `${P.nitro}%`;
    this.el.nitro.parentElement.classList.toggle('active', P.nitroOn);
    const hp = Math.max(0, P.health);
    this.el.health.style.width = `${hp}%`;
    this.el.health.style.background = hp > 60 ? 'linear-gradient(90deg,#20e3a0,#7dffcf)' : hp > 30 ? 'linear-gradient(90deg,#ffb020,#ffe070)' : 'linear-gradient(90deg,#ff2040,#ff7a7a)';
    this.el.healthTxt.textContent = Math.ceil(hp);
    if (this.lastStars !== g.heat) {
      this.lastStars = g.heat;
      this.el.stars.innerHTML = [1, 2, 3, 4, 5].map((i) => `<span class="${i <= g.heat ? 'on' : ''}">★</span>`).join('');
    }
    this.el.cops.textContent = `${g.police.units.length}`;
    this.el.heatFill.style.width = `${Math.round((g.heatProgress || 0) * 100)}%`;
    const bust = Math.min(1, g.bustT / 3);
    this.el.bust.classList.toggle('show', bust > 0.02);
    this.el.bustFill.style.width = `${bust * 100}%`;
    this.el.damage.classList.toggle('low', hp < 30);
    this.drawMinimap(g);
  }

  drawMinimap(g) {
    const c = this.mctx, W = this.map.width, H = this.map.height;
    const B = g.player.body;
    const scale = W / 260; // 260m 四方
    c.clearRect(0, 0, W, H);
    c.save();
    c.beginPath(); c.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); c.clip();
    c.fillStyle = 'rgba(8,6,20,0.78)'; c.fillRect(0, 0, W, H);
    c.translate(W / 2, H / 2);
    c.rotate(B.heading + Math.PI);
    c.scale(scale, scale);
    c.translate(-B.x, -B.z);
    // 道路（ワールド x → 画面 x を反転させて左右を合わせる）
    c.strokeStyle = 'rgba(120,110,190,0.55)';
    c.lineWidth = 18;
    const r = 180;
    const x0 = Math.floor((B.x - r) / BLOCK) * BLOCK, z0 = Math.floor((B.z - r) / BLOCK) * BLOCK;
    c.beginPath();
    for (let x = x0; x < B.x + r; x += BLOCK) { c.moveTo(x, B.z - r); c.lineTo(x, B.z + r); }
    for (let z = z0; z < B.z + r; z += BLOCK) { c.moveTo(B.x - r, z); c.lineTo(B.x + r, z); }
    c.stroke();
    // 一般車
    c.fillStyle = 'rgba(200,200,220,0.6)';
    for (const t of g.traffic.cars) if (t.active) { c.fillRect(t.body.x - 2, t.body.z - 2, 4, 4); }
    // アイテム
    for (const it of g.pickups.items) if (it.active) { c.fillStyle = it.kind === 'repair' ? '#4dff8a' : '#3ff0ff'; c.fillRect(it.x - 4, it.z - 4, 8, 8); }
    // 警察
    const blink = Math.floor(performance.now() / 160) % 2;
    for (const u of g.police.units) {
      c.fillStyle = (blink ^ (u.lightPhase > 0.5 ? 1 : 0)) ? '#ff3050' : '#3a7bff';
      c.beginPath(); c.arc(u.body.x, u.body.z, 5, 0, Math.PI * 2); c.fill();
    }
    c.restore();
    // プレイヤー（中央の矢印）
    c.save();
    c.translate(W / 2, H / 2);
    c.fillStyle = '#4dfcff';
    c.shadowColor = '#4dfcff'; c.shadowBlur = 8;
    c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 7); c.lineTo(0, 3); c.lineTo(-6, 7); c.closePath(); c.fill();
    c.restore();
    c.strokeStyle = 'rgba(255,80,200,0.7)'; c.lineWidth = 2;
    c.beginPath(); c.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); c.stroke();
  }
}
