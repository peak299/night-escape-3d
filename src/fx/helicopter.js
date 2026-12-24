// 警察のヘリコプター（画質「高」だけ）。上空からサーチライトでプレイヤーを照らす。
// 描画を増やしすぎないよう、部品は 5 つだけ：機体（形を 1 つにまとめた）・ローター・点滅灯・光の柱・地面の光の円。
// 本物のライト（SpotLight）は使わない（ライトの数が変わるとすべての材質のシェーダーが作り直しになり、重くなるため）。
// 地面の光の円は、道路の上に重ねた明るい板で表す（坂ではその傾きに合わせる）。
// ヘリは見た目と音だけで、捕まる・逃げ切りのルールには関係しない（画質で遊びやすさが変わらないように）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { radialTexture } from '../vehicles/carModel.js';
import { getMap } from '../world/map.js';
import { clamp, damp, dampAngle } from '../util.js';

const ALT = 46; // 飛ぶ高さ（m）
const SPOT_R = 7.5; // 地面の光の円の半径（m）

function rotorTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.translate(64, 64);
  // 回っているローターのぼやけた羽根（4 枚）
  for (let b = 0; b < 4; b++) {
    g.rotate(Math.PI / 2);
    const grd = g.createLinearGradient(0, 0, 62, 0);
    grd.addColorStop(0, 'rgba(40,44,52,0.9)'); grd.addColorStop(1, 'rgba(40,44,52,0.25)');
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 62, -0.32, 0.05); g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Helicopter {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.enabled = false;
    this.active = false;
    this.y = 130; this.x = 0; this.z = 0;
    this.heading = 0; this.t = 0; this.orbit = Math.random() * 6;
    this.aim = new THREE.Vector3();
    this.lit = false;

    // 機体（1 つにまとめる）
    const parts = [];
    const body = new THREE.SphereGeometry(1.6, 12, 8); body.scale(1, 0.85, 1.9); parts.push(body);
    const boom = new THREE.CylinderGeometry(0.22, 0.45, 5.4, 6); boom.rotateX(Math.PI / 2); boom.translate(0, 0.25, -4.3); parts.push(boom);
    const fin = new THREE.BoxGeometry(0.12, 1.5, 0.9); fin.translate(0, 0.9, -6.8); parts.push(fin);
    const stab = new THREE.BoxGeometry(1.8, 0.1, 0.5); stab.translate(0, 0.3, -6.2); parts.push(stab);
    for (const sx of [-1.05, 1.05]) {
      const skid = new THREE.BoxGeometry(0.12, 0.12, 3.6); skid.translate(sx, -1.65, 0.1); parts.push(skid);
      for (const sz of [-0.8, 0.9]) { const st = new THREE.BoxGeometry(0.08, 0.55, 0.08); st.translate(sx * 0.85, -1.35, sz); parts.push(st); }
    }
    const mast = new THREE.CylinderGeometry(0.12, 0.18, 0.6, 6); mast.translate(0, 1.55, 0); parts.push(mast);
    const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
    this.body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x1b1f27, metalness: 0.55, roughness: 0.45 }));
    this.group.add(this.body);

    // ローター（ぼやけた円盤）
    const rg = new THREE.CircleGeometry(5.8, 24); rg.rotateX(-Math.PI / 2);
    this.rotor = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ map: rotorTexture(), transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    this.rotor.position.y = 1.9;
    this.group.add(this.rotor);

    // 点滅灯（赤・緑・白をまとめて 1 つ。いっしょに点滅）
    const lights = [];
    const addL = (x, y, z, r, g, b) => { const s = new THREE.SphereGeometry(0.16, 6, 4); s.translate(x, y, z); const n = s.attributes.position.count; const col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([r, g, b], i * 3); s.setAttribute('color', new THREE.BufferAttribute(col, 3)); lights.push(s.index ? s.toNonIndexed() : s); };
    addL(-1.55, 0.1, 0.4, 4, 0.1, 0.1); addL(1.55, 0.1, 0.4, 0.1, 4, 0.3); addL(0, 1.45, -6.9, 5, 5, 5); addL(0, -1.35, 0.8, 5, 0.3, 0.2);
    this.beacon = new THREE.Mesh(mergeGeometries(lights), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    this.group.add(this.beacon);

    // サーチライトの光の柱（ヘリ → 地面。上が細く、下が太い。加算で重ねる）
    const cg = new THREE.CylinderGeometry(1, 0.06, 1, 18, 1, true); cg.translate(0, -0.5, 0); // 上端 = 原点、下端 = -1
    this.coneMat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: `varying float vH; varying vec3 vN; varying vec3 vV;
        void main(){ vH = -position.y; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uOpacity; varying float vH; varying vec3 vN; varying vec3 vV;
        void main(){ float edge = abs(dot(normalize(vN), normalize(vV))); float a = uOpacity * pow(edge, 1.6) * (1.0 - vH * 0.55);
          gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * a, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.cone = new THREE.Mesh(cg, this.coneMat);
    this.cone.frustumCulled = false;
    scene.add(this.cone);

    // 地面の光の円
    const sg = new THREE.PlaneGeometry(1, 1); sg.rotateX(-Math.PI / 2);
    this.spotMat = new THREE.MeshBasicMaterial({ map: radialTexture(), color: new THREE.Color(0, 0, 0), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 });
    this.spot = new THREE.Mesh(sg, this.spotMat);
    this.spot.scale.set(SPOT_R * 2.6, 1, SPOT_R * 2.6);
    this.spot.renderOrder = 2;
    scene.add(this.spot);
    this.cone.visible = this.spot.visible = false;
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) { this.group.visible = this.cone.visible = this.spot.visible = false; this.active = false; this.y = 130; }
  }

  reset(P) {
    this.active = false; this.y = 130; this.x = P.x; this.z = P.z - 120;
    this.group.visible = this.cone.visible = this.spot.visible = false;
  }

  // want：出てくるか（手配レベル 2 以上で追跡中）、known：警察が居場所を知っているか、lastSeen：見失った場所
  update(dt, P, want, known, lastSeen) {
    this.t += dt;
    if (!this.enabled) return;
    const show = want;
    if (show && !this.active) { this.active = true; this.x = P.x - Math.sin(P.heading) * 140; this.z = P.z - Math.cos(P.heading) * 140; this.y = 120; }
    if (!this.active) return;
    // 上空を少し遅れてついてくる。見失っている間は最後に見た場所の上を回る
    this.orbit += dt * 0.22;
    const cx = known ? P.x + P.vx * 0.8 : lastSeen.x, cz = known ? P.z + P.vz * 0.8 : lastSeen.z;
    const tx = cx + Math.sin(this.orbit) * 26, tz = cz + Math.cos(this.orbit) * 26;
    const px = this.x, pz = this.z;
    this.x = damp(this.x, tx, 0.9, dt); this.z = damp(this.z, tz, 0.9, dt);
    this.y = damp(this.y, show ? ALT : 140, show ? 0.8 : 0.5, dt);
    if (!show && this.y > 125) { this.active = false; this.group.visible = this.cone.visible = this.spot.visible = false; return; }
    const vx = (this.x - px) / Math.max(dt, 1e-4), vz = (this.z - pz) / Math.max(dt, 1e-4);
    const sp = Math.hypot(vx, vz);
    if (sp > 2) this.heading = dampAngle(this.heading, Math.atan2(vx, vz), 1.5, dt);
    this.group.visible = true;
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.set(clamp(sp / 60, 0, 0.35), this.heading, 0, 'YXZ'); // 進む向きへ少し前傾
    this.rotor.rotation.y += dt * 40;
    this.beacon.visible = (this.t % 1) < 0.12;

    // サーチライトの狙い：追跡中はプレイヤー（少し遅れる）、見失っている間は最後に見た場所の周りを探す
    const ax = known ? P.x + P.vx * 0.2 : lastSeen.x + Math.sin(this.t * 0.7) * 24;
    const az = known ? P.z + P.vz * 0.2 : lastSeen.z + Math.cos(this.t * 0.53) * 24;
    this.aim.x = damp(this.aim.x, ax, known ? 2.4 : 0.8, dt);
    this.aim.z = damp(this.aim.z, az, known ? 2.4 : 0.8, dt);
    this.lit = Math.hypot(this.aim.x - P.x, this.aim.z - P.z) < SPOT_R;
    const on = show ? clamp((ALT + 30 - this.y) / 30, 0, 1) : 0;
    // 光の柱：ヘリの下 → 狙った地面へ向ける
    const ox = this.x, oy = this.y - 1.6, oz = this.z;
    // 光が当たる面：上から見ていちばん上の路面（高架の上・丘の上）。坂では光の円もその傾きに合わせる
    const map = getMap(), T = map.terrain, zone = map.zoneAt(this.aim.x, this.aim.z);
    const gy = zone ? Math.max(0, T.heightAt(this.aim.x, this.aim.z, 99)) : 0;
    const dx = this.aim.x - ox, dy = gy - oy, dz = this.aim.z - oz;
    const len = Math.hypot(dx, dy, dz);
    this.cone.visible = this.spot.visible = on > 0.01;
    this.cone.position.set(ox, oy, oz);
    this.cone.scale.set(SPOT_R * 0.95, len, SPOT_R * 0.95);
    // 円柱の -Y を (dx, dy, dz) へ向ける
    this.cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
    this.coneMat.uniforms.uOpacity.value = 0.16 * on;
    this.spot.position.set(this.aim.x, gy + 0.06, this.aim.z);
    if (zone) { const e = 2, gx = (T.hillY(this.aim.x + e, this.aim.z) - T.hillY(this.aim.x - e, this.aim.z)) / (2 * e), gz = (T.hillY(this.aim.x, this.aim.z + e) - T.hillY(this.aim.x, this.aim.z - e)) / (2 * e); this.spot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-gx, 1, -gz).normalize()); }
    else this.spot.quaternion.identity();
    this.spotMat.color.setRGB(0.7 * on, 0.78 * on, 1.0 * on);
  }

  distTo(x, z) { return this.active && this.enabled ? Math.hypot(this.x - x, this.z - z, this.y) : Infinity; }
}
