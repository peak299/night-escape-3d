// スローモーション：見せ場（危機一髪・長いドリフト・パトカーを振り切った）で、短く（0.4〜0.8 秒）ゆっくりにする。
// 時間の倍率（scale）は、game.js がゲーム内の時間全体（物理・警察・一般車・火花や煙・パトランプ）に同じようにかける。
// キー入力は毎フレームそのまま読む（遅らせない）。カメラと画面の仕上げは実時間で動く。
// 入りと戻りはなめらかに（入り 0.1 秒・戻り 0.3 秒）。連続で発動しないよう、終わってから cooldown 秒は次が出ない。
import { clamp } from '../util.js';

const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

export const SLOWMO = {
  easeIn: 0.1, // ゆっくりになるまでの時間（実時間の秒）
  easeOut: 0.3, // 元の速さに戻るまでの時間
  cooldown: 6, // 終わってから次が出るまでの時間（実時間の秒）
  dur: { closeCall: 0.55, nearMiss: 0.5, drift: 0.7, copCrash: 0.75, roadblock: 0.6 }, // 場面ごとの長さ（入りと戻りを含む、実時間の秒）
};

export class SlowMo {
  constructor(tune) {
    this.tune = tune; // { slowOn, slowScale }（調整パネル）
    this.reset();
  }

  reset() { this.t = 0; this.dur = 0; this.cd = 0; this.k = 0; this.kind = ''; this.count = 0; this.log = []; }

  get active() { return this.t < this.dur; }

  // 発動できたら true
  trigger(kind) {
    if (!this.tune.slowOn || this.active || this.cd > 0) return false;
    this.kind = kind;
    this.dur = SLOWMO.dur[kind] || 0.6;
    this.t = 0;
    this.count++;
    if (this.log.length < 50) this.log.push(kind);
    return true;
  }

  // realDt：実時間の経過（ゲームの時間の倍率に関係なく進める）
  update(realDt) {
    if (this.active) {
      this.t += realDt;
      const a = smooth(this.t / SLOWMO.easeIn), b = smooth((this.dur - this.t) / SLOWMO.easeOut);
      this.k = this.active ? Math.min(a, b) : 0;
      if (!this.active) { this.k = 0; this.cd = SLOWMO.cooldown; }
    } else {
      this.k = 0;
      this.cd = Math.max(0, this.cd - realDt);
    }
    if (!this.tune.slowOn) this.k = 0;
  }

  // ゲームの時間の倍率（1 = ふつう、tune.slowScale = いちばんゆっくり）
  get scale() { return 1 - (1 - clamp(this.tune.slowScale, 0.2, 1)) * this.k; }
}
