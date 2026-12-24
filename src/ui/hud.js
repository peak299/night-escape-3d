// HUD と各画面（タイトル・ポーズ・ゲームオーバー）
import { getMap, GRID, RING } from '../world/map.js';
import { ELEV, TUNNEL, RIVER, HILL } from '../world/terrain.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');

export class HUD {
  constructor() {
    this.el = {
      hud: $('hud'), title: $('title'), over: $('gameover'), pause: $('pause'),
      score: $('score'), dist: $('dist'), best: $('best'), speed: $('speed'), gear: $('gear'),
      arc: $('speed-arc'), nitro: $('nitro-fill'), health: $('health-fill'), healthTxt: $('health-txt'),
      stars: $('stars'), cops: $('cops'), popups: $('popups'), bust: $('bust'), bustFill: $('bust-fill'),
      evade: $('evade'), evadeFill: $('evade-fill'), evadeLabel: $('evade-label'),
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
    $('go-reason').className = s.reason === 'BUSTED' ? 'busted' : s.reason === 'ESCAPED' ? 'escaped' : 'wrecked';
    $('go-escape').style.display = s.reason === 'ESCAPED' ? 'block' : 'none';
    $('go-escape').textContent = s.reason === 'ESCAPED' ? `逃げ切りボーナス +${fmt(s.escapeBonus || 0)}` : '';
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
    const bust = Math.min(1, g.bust || 0);
    this.el.bust.classList.toggle('show', bust > 0.02);
    this.el.bustFill.style.width = `${bust * 100}%`;
    // 逃げ切りのゲージ：見つからずに離れている間たまる
    const pol = g.police, ev = pol.evade || 0;
    const showEv = g.state === 'playing' && pol.engaged && (!pol.known || ev > 0.02);
    this.el.evade.classList.toggle('show', showEv);
    if (showEv) {
      const far = pol.nearestDist > 80;
      const label = pol.seen ? 'SPOTTED' : far ? 'EVADING…' : 'HIDDEN — GET FARTHER';
      if (this.el.evadeLabel.textContent !== label) this.el.evadeLabel.textContent = label;
      this.el.evade.classList.toggle('seen', pol.seen);
      this.el.evadeFill.style.width = `${Math.round(ev * 100)}%`;
    }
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
    // 町の地図（1px = 1m の画像を、プレイヤーのまわり 400m 四方だけ切り出して描く）
    const img = this.mapImage();
    const sx = Math.max(0, Math.floor(B.x - 200 - GRID.x0)), sy = Math.max(0, Math.floor(B.z - 200 - GRID.z0));
    const sw = Math.min(400, GRID.w - sx), sh = Math.min(400, GRID.h - sy);
    if (sw > 0 && sh > 0) c.drawImage(img, sx, sy, sw, sh, GRID.x0 + sx, GRID.z0 + sy, sw, sh);
    // 目印の塔
    c.fillStyle = '#ff4060';
    c.beginPath(); c.arc(RING.x, RING.z, 9, 0, Math.PI * 2); c.fill();
    // 一般車（高架の上と下など、高さの違う車はうすく描く）
    const other = (b) => Math.abs((b.y || 0) - B.y) > 3.2;
    for (const t of g.traffic.cars) if (t.active) { c.fillStyle = other(t.body) ? 'rgba(200,200,220,0.22)' : 'rgba(200,200,220,0.6)'; c.fillRect(t.body.x - 2, t.body.z - 2, 4, 4); }
    // アイテム
    for (const it of g.pickups.items) if (it.active) { c.fillStyle = it.kind === 'repair' ? '#4dff8a' : '#3ff0ff'; c.fillRect(it.x - 4, it.z - 4, 8, 8); }
    // 見失われている間：警察が探している場所（最後に見られた場所）
    if (g.police.engaged && !g.police.known) {
      c.strokeStyle = 'rgba(255,80,110,0.7)'; c.lineWidth = 3;
      c.beginPath(); c.arc(g.police.lastSeen.x, g.police.lastSeen.z, 30, 0, Math.PI * 2); c.stroke();
    }
    // 警察
    const blink = Math.floor(performance.now() / 160) % 2;
    for (const u of g.police.units) {
      c.fillStyle = (blink ^ (u.lightPhase > 0.5 ? 1 : 0)) ? '#ff3050' : '#3a7bff';
      c.globalAlpha = other(u.body) ? 0.45 : 1;
      c.beginPath(); c.arc(u.body.x, u.body.z, other(u.body) ? 4 : 5, 0, Math.PI * 2); c.fill();
    }
    c.globalAlpha = 1;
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
    // 塔が地図の外にあるときは、縁に向きの印
    const dx = RING.x - B.x, dz = RING.z - B.z, dd = Math.hypot(dx, dz);
    if (dd * scale > W / 2 - 8) {
      const a = Math.atan2(dz, dx) + B.heading + Math.PI; // 地図と同じ回転
      const R = W / 2 - 9;
      const px = W / 2 + Math.cos(a) * R, py = H / 2 + Math.sin(a) * R;
      c.save(); c.translate(px, py); c.rotate(a);
      c.fillStyle = '#ff4060'; c.shadowColor = '#ff4060'; c.shadowBlur = 6;
      c.beginPath(); c.moveTo(7, 0); c.lineTo(-4, 5); c.lineTo(-4, -5); c.closePath(); c.fill();
      c.restore();
    }
  }

  // 丘：高い所ほど少し明るくし、3m ごとに等高線を入れる
  shadeHill(m, d) {
    const T = m.terrain;
    if (!T.f.hill) return;
    for (let z = HILL.z0; z < HILL.z1; z++) for (let x = HILL.x0; x < HILL.x1; x++) {
      const y = T.hillY(x + 0.5, z + 0.5);
      if (y < 0.3) continue;
      const line = Math.floor(y / 3) !== Math.floor(T.hillY(x + 2, z + 0.5) / 3) || Math.floor(y / 3) !== Math.floor(T.hillY(x + 0.5, z + 2) / 3);
      const i = ((z - GRID.z0) * GRID.w + (x - GRID.x0)) * 4, k = (y / HILL.top) * 20 + (line ? 34 : 0);
      d[i] += k; d[i + 1] += k * 0.9; d[i + 2] += k * 0.8;
    }
  }
  // 橋・トンネル・高架（1 番上に高架を重ねる）
  drawHeights(m, g) {
    const T = m.terrain;
    g.save(); g.translate(-GRID.x0, -GRID.z0);
    const quad = (p) => { g.beginPath(); p.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z))); g.closePath(); };
    const line = (x0, z0, x1, z1) => { g.beginPath(); g.moveTo(x0, z0); g.lineTo(x1, z1); g.stroke(); };
    for (const b of T.bridges) {
      const a = RIVER.z0 - 1, c = RIVER.z1 + 1, x = (z, s) => T.bridgeX(b, z) + s * b.halfO;
      quad([[x(a, -1), a], [x(a, 1), a], [x(c, 1), c], [x(c, -1), c]]);
      g.fillStyle = 'rgba(176,168,240,0.8)'; g.fill();
      g.strokeStyle = b.grand ? '#ffc860' : '#e6e0ff'; g.lineWidth = b.grand ? 3 : 2;
      line(x(a, -1), a, x(c, -1), c); line(x(a, 1), a, x(c, 1), c);
    }
    if (T.f.hill && T.f.tunnel) {
      const U = TUNNEL, z0 = U.z - U.half, z1 = U.z + U.half;
      g.fillStyle = 'rgba(40,210,255,0.2)'; g.fillRect(U.in0, z0, U.in1 - U.in0, z1 - z0);
      g.strokeStyle = '#4be0ff'; g.lineWidth = 2;
      g.setLineDash([7, 5]); line(U.in0, z0, U.in1, z0); line(U.in0, z1, U.in1, z1); g.setLineDash([]);
      g.lineWidth = 4; line(U.in0, z0 - 3, U.in0, z1 + 3); line(U.in1, z0 - 3, U.in1, z1 + 3); // 出入口
    }
    if (T.f.elevated) {
      const E = ELEV, z0 = E.z - E.outer, z1 = E.z + E.outer, gr = g.createLinearGradient(E.x0, 0, E.x1, 0), k = E.ramp / (E.x1 - E.x0);
      gr.addColorStop(0, 'rgba(150,130,200,0.9)'); gr.addColorStop(k, 'rgba(255,184,92,0.92)'); gr.addColorStop(1 - k, 'rgba(255,184,92,0.92)'); gr.addColorStop(1, 'rgba(150,130,200,0.9)');
      g.fillStyle = gr; g.fillRect(E.x0, z0, E.x1 - E.x0, z1 - z0);
      g.strokeStyle = '#fff0c8'; g.lineWidth = 2; line(E.x0, z0, E.x1, z0); line(E.x0, z1, E.x1, z1);
    }
    g.restore();
  }

  // 町の地図の画像（最初の 1 回だけ作る）：道路・歩道・建物・海を色分け
  mapImage() {
    if (this._mapImg) return this._mapImg;
    const m = getMap();
    const cv = document.createElement('canvas');
    cv.width = GRID.w; cv.height = GRID.h;
    const g = cv.getContext('2d');
    const im = g.createImageData(GRID.w, GRID.h);
    const COL = [[14, 26, 70, 200], [120, 110, 190, 150], [52, 46, 86, 150], [18, 14, 34, 120], [96, 90, 130, 170]]; // 海と川・道路・歩道・建物・低い壁や柱
    // 公園・広場・神社などの開けた場所は、歩道とは少し違う緑がかった色で見分けられるようにする
    const OPEN = [40, 78, 62, 165];
    for (let i = 0; i < GRID.w * GRID.h; i++) { const l = m.land[i]; const c = m.open[i] && l === 2 ? OPEN : COL[l]; im.data.set(c, i * 4); }
    this.shadeHill(m, im.data);
    g.putImageData(im, 0, 0);
    this.drawHeights(m, g);
    this._mapImg = cv;
    return cv;
  }
}
