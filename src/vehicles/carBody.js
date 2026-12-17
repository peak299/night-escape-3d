// アーケード寄りの車両物理。前後速度と横速度を分け、横はグリップで減衰させる（弱いとドリフト）。
import { clamp, damp } from '../util.js';

const DEFAULTS = {
  maxSpeed: 60,
  nitroSpeed: 80,
  accel: 16,
  nitroAccel: 1.7,
  brake: 34,
  reverseAccel: 10,
  reverseSpeed: 14,
  drag: 0.03,
  coast: 0.22,
  steerMax: 0.62,
  steerFalloff: 10,
  wheelBase: 2.7,
  yawResponse: 9,
  grip: 7.5,
  slideGrip: 3.2,
  slideThreshold: 5.5,
  handbrakeGrip: 1.1,
  handbrakeDecel: 7,
  mass: 1,
};

export class CarBody {
  constructor(params = {}) {
    this.p = { ...DEFAULTS, ...params };
    this.mass = this.p.mass;
    this.halfW = 0.98;
    this.halfL = 2.25;
    this.reset(0, 0, 0);
  }

  reset(x, z, heading) {
    this.x = x; this.z = z; this.heading = heading;
    this.vx = 0; this.vz = 0; this.yawRate = 0;
    this.wheelAngle = 0; this.wheelSpin = 0;
    this.vF = 0; this.vL = 0; this.slip = 0; this.accelLong = 0;
    this.throttle = 0; this.braking = false;
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  step(dt, input) {
    const p = this.p;
    const h = this.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const lx = Math.cos(h), lz = -Math.sin(h);
    let vF = this.vx * fx + this.vz * fz;
    let vL = this.vx * lx + this.vz * lz;
    const vF0 = vF;
    const boost = input.boost || 1;
    const maxV = input.nitro ? p.nitroSpeed : p.maxSpeed * boost;
    const thr = input.throttle || 0;
    let accel = 0;
    this.braking = false;
    if (thr > 0) {
      if (vF < -1) { accel = p.brake * thr; this.braking = true; }
      else {
        const r = clamp(vF / maxV, 0, 1.3);
        accel = p.accel * thr * (1 - r * r) * (input.nitro ? p.nitroAccel : 1) * (boost > 1 ? 1.4 : 1);
        if (vF > maxV) accel = -(vF - maxV) * 1.5;
      }
    } else if (thr < 0) {
      if (vF > 1) { accel = p.brake * thr; this.braking = true; }
      else {
        accel = p.reverseAccel * thr;
        if (vF < -p.reverseSpeed) accel = 0;
      }
    }
    vF += accel * dt;
    vF -= vF * (p.drag + (thr === 0 ? p.coast * 0.15 : 0)) * dt;
    if (thr === 0 && Math.abs(vF) < 2) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 3 * dt);

    // ステアリング（速度が上がるほど切れ角を小さく）
    const absF = Math.abs(vF);
    const maxSteer = p.steerMax / (1 + absF / p.steerFalloff);
    const target = -(input.steer || 0) * maxSteer;
    this.wheelAngle = damp(this.wheelAngle, target, 12, dt);
    let targetYaw = (vF * Math.tan(this.wheelAngle)) / p.wheelBase;
    if (input.handbrake) targetYaw *= 1.45;
    this.yawRate = damp(this.yawRate, targetYaw, p.yawResponse, dt);
    this.heading += this.yawRate * dt;

    // 横グリップ
    let grip = p.grip;
    if (input.handbrake) {
      grip = p.handbrakeGrip;
      vF -= Math.sign(vF) * Math.min(Math.abs(vF), p.handbrakeDecel * dt);
    } else if (Math.abs(vL) > p.slideThreshold) grip = p.slideGrip;
    vL *= Math.exp(-grip * dt);

    this.slip = Math.abs(vL) + (this.braking && absF > 16 ? 4 : 0) + (input.handbrake && absF > 8 ? 4 : 0)
      + (thr > 0.5 && absF < 9 && !input.handbrake ? 2.5 : 0);
    this.vF = vF; this.vL = vL;
    this.accelLong = (vF - vF0) / Math.max(dt, 1e-4);
    this.throttle = thr;

    this.vx = fx * vF + lx * vL;
    this.vz = fz * vF + lz * vL;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.wheelSpin += (vF * dt) / 0.36;
  }
}
