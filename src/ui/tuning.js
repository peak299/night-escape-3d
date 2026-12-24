// 操作の調整パネル（T キーで開閉）。スライダーで走りの数値を遊びながら変えられる。
// 変えた数値はブラウザに保存され、次に開いたときも使われる。「コピー」で一覧をクリップボードへ。
import { ARCADE, ARCADE_UI } from '../vehicles/arcadeBody.js';
import { GAME_TUNE, GAME_TUNE_UI, saveGameTune } from '../game/gameTune.js';

const KEY = 'ne3d-tuning';

// 保存してある数値を読み込んで、走りに使うオブジェクトを作る（このオブジェクトを書き換えると、すぐに走りへ反映される）
export function loadTune() {
  const t = { ...ARCADE };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const k of Object.keys(ARCADE)) if (typeof saved[k] === 'number' && isFinite(saved[k])) t[k] = saved[k];
  } catch { /* 壊れた保存データは無視 */ }
  return t;
}

const CSS = `
#tune { position: fixed; left: 16px; top: 108px; width: 300px; max-height: calc(100vh - 230px); overflow-y: auto; z-index: 30;
  padding: 12px 14px 14px; background: rgba(8, 4, 24, .86); border: 1px solid rgba(63, 240, 255, .55); border-radius: 6px;
  box-shadow: 0 0 18px rgba(63, 240, 255, .25); font-size: 12px; color: #e6e0ff; display: none; pointer-events: auto; user-select: none; }
#tune.show { display: block; }
#tune h3 { font-size: 13px; letter-spacing: .12em; color: #3ff0ff; margin-bottom: 2px; }
#tune .note { opacity: .65; font-size: 11px; margin-bottom: 8px; line-height: 1.5; }
#tune .row { margin: 5px 0; }
#tune .top { display: flex; justify-content: space-between; align-items: baseline; }
#tune .val { font-variant-numeric: tabular-nums; color: #ffcf3f; font-weight: 700; }
#tune .hint { opacity: .5; font-size: 10px; }
#tune input[type=range] { width: 100%; accent-color: #ff3fb4; height: 16px; margin-top: 2px; }
#tune .live { margin: 8px 0 4px; padding: 6px 8px; background: rgba(255,255,255,.06); border-radius: 4px; font-variant-numeric: tabular-nums; line-height: 1.6; }
#tune .btns { display: flex; gap: 6px; margin-top: 10px; }
#tune button { flex: 1; padding: 6px 4px; font: inherit; font-weight: 700; color: #fff; background: rgba(255, 63, 180, .18);
  border: 1px solid #ff3fb4; border-radius: 4px; cursor: pointer; }
#tune button:hover { background: rgba(255, 63, 180, .35); }
#tune .msg { margin-top: 6px; min-height: 14px; color: #7dff9a; font-size: 11px; }
#tune h4 { font-size: 12px; letter-spacing: .1em; color: #3ff0ff; margin: 12px 0 2px; padding-top: 8px; border-top: 1px solid rgba(63,240,255,.3); }
#tune .tg { display: flex; justify-content: space-between; align-items: center; cursor: pointer; }
#tune .tg input { width: 16px; height: 16px; accent-color: #ff3fb4; }
#tune textarea { width: 100%; height: 90px; margin-top: 6px; font: 11px monospace; color: #fff; background: #000; border: 1px solid #555; display: none; }
#tune-tip { margin-bottom: 8px; font-size: 11px; opacity: .5; text-shadow: 0 0 6px #000; }
`;

const fmt = (v, step, percent) => {
  if (percent) return `${Math.round(v * 100)}%`;
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return Number(v).toFixed(d);
};

export class TuningPanel {
  // tune：走りの数値（ARCADE と同じ形）、gameTune：ゲームの調整（GAME_TUNE と同じ形。追手の強さ・スロー）
  constructor(tune, getBody, gameTune = { ...GAME_TUNE }) {
    this.tune = tune;
    this.gameTune = gameTune;
    this.getBody = getBody;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const el = document.createElement('div');
    el.id = 'tune';
    el.innerHTML = `<h3>操作の調整パネル</h3>
      <div class="note">T キーで閉じる。走りながら動かすと、すぐに反映されます。変えた数値はこのブラウザに保存されます。</div>
      <div class="rows"></div>
      <div class="live"></div>
      <h4>ゲームの調整</h4>
      <div class="grows"></div>
      <div class="btns"><button data-a="copy">コピー</button><button data-a="reset">初期値に戻す</button><button data-a="close">閉じる</button></div>
      <div class="msg"></div>
      <textarea readonly></textarea>`;
    document.body.appendChild(el);
    const tip = document.createElement('div');
    tip.id = 'tune-tip';
    tip.textContent = 'T：操作の調整';
    // HUD の左下（HULL・NITRO の上）に、同じ流れの中で置く（重ならない）
    const bl = document.querySelector('#hud .bl');
    if (bl) bl.prepend(tip); else document.body.appendChild(tip);
    this.el = el;
    this.rows = {};
    const rowsEl = el.querySelector('.rows');
    for (const it of ARCADE_UI) {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<div class="top"><span>${it.label}</span><span class="val"></span></div>
        <input type="range" min="${it.min}" max="${it.max}" step="${it.step}"><div class="hint">${it.hint}</div>`;
      const input = row.querySelector('input');
      const val = row.querySelector('.val');
      input.addEventListener('input', () => {
        this.tune[it.key] = Number(input.value);
        val.textContent = fmt(input.value, it.step);
        this.save();
      });
      // スライダーを動かしたあと、矢印キーやスペースがスライダーではなく車の操作に使われるようにする
      input.addEventListener('change', () => input.blur());
      input.addEventListener('pointerup', () => input.blur());
      rowsEl.appendChild(row);
      this.rows[it.key] = { input, val, it };
    }
    // ゲームの調整（追手の強さ・スロー）。保存は別のキー
    this.grows = {};
    const growsEl = el.querySelector('.grows');
    for (const it of GAME_TUNE_UI) {
      const row = document.createElement('div');
      row.className = 'row';
      if (it.toggle) {
        row.innerHTML = `<label class="top tg"><span>${it.label}</span><input type="checkbox"></label><div class="hint">${it.hint}</div>`;
        const input = row.querySelector('input');
        input.addEventListener('change', () => { this.gameTune[it.key] = input.checked ? 1 : 0; saveGameTune(this.gameTune); input.blur(); });
        this.grows[it.key] = { input, it };
      } else {
        row.innerHTML = `<div class="top"><span>${it.label}</span><span class="val"></span></div>
          <input type="range" min="${it.min}" max="${it.max}" step="${it.step}"><div class="hint">${it.hint}</div>`;
        const input = row.querySelector('input');
        const val = row.querySelector('.val');
        input.addEventListener('input', () => {
          this.gameTune[it.key] = Number(input.value);
          val.textContent = fmt(input.value, it.step, it.percent);
          saveGameTune(this.gameTune);
        });
        input.addEventListener('change', () => input.blur());
        input.addEventListener('pointerup', () => input.blur());
        this.grows[it.key] = { input, val, it };
      }
      growsEl.appendChild(row);
    }
    el.addEventListener('click', (e) => {
      const a = e.target.dataset && e.target.dataset.a;
      if (a === 'copy') this.copy();
      else if (a === 'reset') { Object.assign(this.tune, ARCADE); Object.assign(this.gameTune, GAME_TUNE); this.save(); saveGameTune(this.gameTune); this.refresh(); this.say('初期値に戻しました'); }
      else if (a === 'close') this.toggle(false);
    });
    // パネルの上でのクリック・キー操作がゲームに伝わりすぎないように
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.refresh();
    this.liveEl = el.querySelector('.live');
    this.msgEl = el.querySelector('.msg');
    this.ta = el.querySelector('textarea');
  }

  get open() { return this.el.classList.contains('show'); }

  toggle(on = !this.open) {
    this.el.classList.toggle('show', on);
    if (on) this.refresh();
    else if (document.activeElement && this.el.contains(document.activeElement)) document.activeElement.blur();
  }

  refresh() {
    for (const { input, val, it } of Object.values(this.rows)) {
      input.value = this.tune[it.key];
      val.textContent = fmt(this.tune[it.key], it.step);
    }
    for (const { input, val, it } of Object.values(this.grows || {})) {
      if (it.toggle) input.checked = !!this.gameTune[it.key];
      else { input.value = this.gameTune[it.key]; val.textContent = fmt(this.gameTune[it.key], it.step, it.percent); }
    }
  }

  save() {
    const diff = {};
    for (const k of Object.keys(ARCADE)) if (this.tune[k] !== ARCADE[k]) diff[k] = this.tune[k];
    try { localStorage.setItem(KEY, JSON.stringify(diff)); } catch { /* 保存できない環境では保存しない */ }
  }

  text() {
    const lines = ['【NIGHT ESCAPE 3D 操作の調整】'];
    for (const it of ARCADE_UI) {
      const v = this.tune[it.key], d = ARCADE[it.key];
      lines.push(`${it.label}（${it.key}）: ${fmt(v, it.step)}${v !== d ? `　← 初期値 ${fmt(d, it.step)}` : ''}`);
    }
    lines.push('― ゲームの調整 ―');
    for (const it of GAME_TUNE_UI) {
      const v = this.gameTune[it.key], d = GAME_TUNE[it.key];
      const show = (x) => (it.toggle ? (x ? 'ON' : 'OFF') : fmt(x, it.step, it.percent));
      lines.push(`${it.label}（${it.key}）: ${show(v)}${v !== d ? `　← 初期値 ${show(d)}` : ''}`);
    }
    const all = {};
    for (const it of ARCADE_UI) all[it.key] = this.tune[it.key];
    lines.push(JSON.stringify(all));
    const g = {};
    for (const it of GAME_TUNE_UI) g[it.key] = this.gameTune[it.key];
    lines.push(JSON.stringify(g));
    return lines.join('\n');
  }

  async copy() {
    const t = this.text();
    try {
      await navigator.clipboard.writeText(t);
      this.say('コピーしました。チャットに貼り付けてください');
      this.ta.style.display = 'none';
    } catch {
      // クリップボードが使えない環境（ファイルを直接開いたときなど）は、選択した状態の文字を出す
      this.ta.value = t;
      this.ta.style.display = 'block';
      this.ta.focus(); this.ta.select();
      try { document.execCommand('copy'); this.say('コピーしました（できていなければ下の文字を Ctrl+C）'); } catch { this.say('下の文字を選んで Ctrl+C でコピーしてください'); }
    }
  }

  say(m) {
    this.msgEl.textContent = m;
    clearTimeout(this._t);
    this._t = setTimeout(() => { this.msgEl.textContent = ''; }, 3500);
  }

  // 毎フレーム：開いているときだけ、今の走りの様子を表示
  update() {
    if (!this.open) return;
    const b = this.getBody();
    this.liveEl.innerHTML = `速度 ${Math.round(b.speed * 3.6)} km/h　すべり角 ${Math.round(b.slipAngle || 0)}°<br>ドリフト ${Math.round((b.drift || 0) * 100)}%　ハンドル ${Math.round((b.steerIn || 0) * 100)}%`;
  }
}
