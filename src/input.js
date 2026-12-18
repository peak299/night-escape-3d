// キーボード入力（矢印 / WASD / Space / Shift / R / M / P / Enter）+ タッチ操作
const BLOCKED = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this.touch = { up: false, down: false, left: false, right: false, nitro: false };
    addEventListener('keydown', (e) => {
      if (BLOCKED.has(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  // タッチ用ボタンを出すのは、タッチで操作する端末のときだけ。
  //   ・マウスなど細かく指せる入力がなく、タッチできる端末（スマホ・タブレット）は最初から出す
  //   ・パソコン（タッチ画面付きも含む）は最初は出さず、画面に指で触れたら出す。キーボードを押したら隠す
  setupTouchUI() {
    const body = document.body;
    const fine = matchMedia('(any-pointer: fine)').matches;
    const touchable = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
    body.classList.toggle('touch-ui', touchable && !fine);
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') body.classList.add('touch-ui'); }, true);
    addEventListener('keydown', () => body.classList.remove('touch-ui'), true);
  }

  bindTouch(root) {
    this.setupTouchUI();
    root.querySelectorAll('[data-touch]').forEach((el) => {
      const k = el.dataset.touch;
      const on = (e) => { e.preventDefault(); this.touch[k] = true; if (k === 'up') this.pressed.add('TouchStart'); };
      const off = (e) => { e.preventDefault(); this.touch[k] = false; };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointerleave', off);
      el.addEventListener('pointercancel', off);
    });
  }

  down(...codes) { return codes.some((c) => this.keys.has(c)); }
  hit(code) { return this.pressed.has(code); }
  endFrame() { this.pressed.clear(); }
  get throttle() { return (this.down('ArrowUp', 'KeyW') || this.touch.up ? 1 : 0) - (this.down('ArrowDown', 'KeyS') || this.touch.down ? 1 : 0); }
  get steer() { return (this.down('ArrowRight', 'KeyD') || this.touch.right ? 1 : 0) - (this.down('ArrowLeft', 'KeyA') || this.touch.left ? 1 : 0); }
  get nitro() { return this.down('Space') || this.touch.nitro; }
  get handbrake() { return this.down('ShiftLeft', 'ShiftRight'); }
}
