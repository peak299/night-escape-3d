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

  bindTouch(root) {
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
