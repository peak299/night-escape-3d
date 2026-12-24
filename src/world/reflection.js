// 濡れた路面の映り込み。
// 発光物（ネオン・街灯・車のライト）だけを鏡像カメラで低解像度テクスチャに描き、
// 路面シェーダーで画面座標から縦にぼかしながら読み出して加算する。
// 画質で 3 段階（src/quality.js の reflection）：
//   2（高）   … 解像度 半分、13 回読み。路面に水たまり、水たまりと水面に雨の波紋
//   1（標準） … 解像度 1/4、7 回読み。水たまりはあるが波紋は無し
//   0（低）   … 映り込みなし。鏡像カメラは回さず、路面のシェーダーにも水たまりを足さない
// 高さ（5 段階目）：鏡は 1 枚だけなので、プレイヤーの車が走っている面（坂ならその傾きも）を鏡にする。
//   鏡の面から離れた高さの路面（高架の下の道・坂の先など）は、映り込みを消す。坂では少し弱める。
//   屋根のある場所（トンネルの中・高架の下）は乾いた路面：水たまりと波紋をなくし、映り込みもほとんど消す。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';
import { mulberry32 } from '../util.js';

const RT_SCALE = [0.5, 0.25, 0.5]; // mode ごとの映り込みテクスチャの大きさ（mode 0 は使わない）
const PUDDLE_TILE = 320; // 水たまりの模様が繰り返す長さ（m）
const PUDDLE_COVER = 0.14; // 路面のうち水たまりになる割合

// 水たまりの場所を決める模様（つなぎ目なし）。値が 0.5 より大きい所が水たまりになるように、しきい値を 0.5 に合わせる
function makePuddleTexture() {
  const S = 512;
  const r = mulberry32(2024);
  const layers = [[16, 0.6], [32, 0.28], [96, 0.12]].map(([n, amp]) => ({ n, amp, v: Float32Array.from({ length: n * n }, () => r()) }));
  const val = new Float32Array(S * S);
  const fade = (t) => t * t * (3 - 2 * t);
  for (const { n, amp, v } of layers) {
    for (let y = 0; y < S; y++) {
      const gy = (y / S) * n, y0 = Math.floor(gy), ty = fade(gy - y0), y1 = (y0 + 1) % n;
      for (let x = 0; x < S; x++) {
        const gx = (x / S) * n, x0 = Math.floor(gx), tx = fade(gx - x0), x1 = (x0 + 1) % n;
        const a = v[y0 * n + x0] + (v[y0 * n + x1] - v[y0 * n + x0]) * tx;
        const b = v[y1 * n + x0] + (v[y1 * n + x1] - v[y1 * n + x0]) * tx;
        val[y * S + x] += (a + (b - a) * ty) * amp;
      }
    }
  }
  const th = Float32Array.from(val).sort()[Math.floor(S * S * (1 - PUDDLE_COVER))];
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const v = Math.max(0, Math.min(255, Math.round(128 + (val[i] - th) * 1600)));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// 雨粒の波紋：1 マス 0.7m ごとに 1 つ、輪が広がって消える。戻り値は輪の傾き（映り込みをゆらす量）
const RIPPLE_GLSL = `
  vec2 rippleAt(vec2 p, float time) {
    vec2 cell = mod(floor(p), 289.0);
    vec2 f = fract(p) - 0.5;
    float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
    float t = fract(time * (0.9 + h * 0.5) + h * 7.0);
    vec2 d = f - (vec2(h, fract(h * 13.7)) - 0.5) * 0.4;
    float len = length(d);
    float x = len - t * 0.32;
    float ring = sin(x * 55.0) * (1.0 - smoothstep(0.0, 0.07, abs(x))) * (1.0 - t);
    return d / max(len, 1e-3) * ring;
  }`;

export class WetReflection {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: true });
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
    this.cam.layers.set(LAYER_GLOW);
    this.mirror = new THREE.Matrix4().makeScale(1, -1, 1); // setPlane で、車のいる面に合わせて変わる
    this.flip = new THREE.Matrix4().makeScale(1, -1, 1);
    this.uniforms = {
      tReflect: { value: this.rt.texture },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uReflStrength: { value: 1.0 },
      tPuddle: { value: makePuddleTexture() },
      uRainAmount: { value: 1.0 }, // 雨の強さ（0〜2）。波紋の濃さに使う
      uRainTime: { value: 0 },
      uPlane: { value: new THREE.Vector4(0, 1, 0, 0) }, // 鏡の面：法線と、原点からの距離
      uSlopeDim: { value: 1 }, // 坂で弱める割合（平地は 1）
      uRoof: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] }, // 屋根のある四角（x0, z0, x1, z1）
      uRoofY: { value: new THREE.Vector2(-1e3, -1e3) }, // その屋根の高さ（これより下が乾いている）
    };
    this.clip = false; this._C = new THREE.Vector4(); this._q = new THREE.Vector4();
    this.enabled = true;
    this.mode = 1;
    this.materials = [];
  }

  setSize(w, h) {
    const k = RT_SCALE[this.mode];
    this.rt.setSize(Math.max(4, Math.floor(w * k)), Math.max(4, Math.floor(h * k)));
    this.uniforms.uResolution.value.set(w, h);
  }

  // 屋根のある場所（terrain.js の roofs、最大 2 つ）
  setRoofs(roofs) {
    roofs.slice(0, 2).forEach((r, i) => { this.uniforms.uRoof.value[i].set(r.x0, r.z0, r.x1, r.z1); this.uniforms.uRoofY.value.setComponent(i, r.y); });
  }

  // 鏡の面を、点 (x, y, z) を通り、傾き (gx, gz) の面にする（平地では y = 0・傾き 0 で、今までと同じ）
  setPlane(x, y, z, gx, gz) {
    if (![x, y, z, gx, gz].every(Number.isFinite)) return;
    const l = Math.hypot(gx, 1, gz), nx = -gx / l, ny = 1 / l, nz = -gz / l, d = nx * x + ny * y + nz * z;
    this.uniforms.uPlane.value.set(nx, ny, nz, d);
    // 車が高い所や坂にいるときは、鏡の面より下の物（高架の下の照明・低い街の看板など）を映さない。
    // これをしないと、面の下の光が路面の「上」に裏返って現れ、太い光の帯になる。平地では今までどおり何もしない
    this.clip = Math.abs(d) > 0.05 || Math.abs(nx) + Math.abs(nz) > 1e-4;
    this.uniforms.uSlopeDim.value = 1 - Math.min(0.6, Math.hypot(gx, gz) * 2.5);
    // 面 n・p = d についての鏡映：p' = p - 2 (n・p - d) n
    this.mirror.set(
      1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * nz, 2 * d * nx,
      -2 * ny * nx, 1 - 2 * ny * ny, -2 * ny * nz, 2 * d * ny,
      -2 * nz * nx, -2 * nz * ny, 1 - 2 * nz * nz, 2 * d * nz,
      0, 0, 0, 1);
  }

  // 画質が変わったら、映り込みを読む材質のシェーダーを作り直す（このあと setSize を呼ぶこと）
  setMode(mode) {
    this.enabled = mode > 0;
    this.uniforms.uReflStrength.value = this.enabled ? 1 : 0;
    if (mode === this.mode) return;
    this.mode = mode;
    for (const m of this.materials) m.needsUpdate = true;
  }

  // strength：映り込みの強さ。puddles：水たまりを作る（地面の材質）。water：水面（波紋を足す）
  patch(material, strength = 1, { puddles = false, water = false } = {}) {
    this.materials.push(material);
    material.onBeforeCompile = (shader) => {
      const mode = this.mode;
      const wetGround = puddles && mode > 0;
      const ripple = mode === 2 && (puddles || water);
      const world = mode > 0;
      Object.assign(shader.uniforms, this.uniforms);
      let fs = shader.fragmentShader;
      if (world) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nvarying vec3 vWetP;${wetGround ? ' varying float vWetUp;' : ''}`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWetP = (modelMatrix * vec4(transformed, 1.0)).xyz;${wetGround ? ' vWetUp = normal.y;' : ''}`); // vWetUp：路面の向き（平らなら 1）
      }
      fs = fs.replace('#include <common>', `#include <common>
          uniform sampler2D tReflect; uniform vec2 uResolution; uniform float uReflStrength;
          ${world ? `varying vec3 vWetP; uniform vec4 uPlane; uniform float uSlopeDim; uniform vec4 uRoof[2]; uniform vec2 uRoofY;
          #define vWetXZ vWetP.xz
          // 屋根の下か（0〜1。ふちの 1.5m はなめらかに）
          float underRoof(vec3 p) {
            float k = 0.0;
            for (int i = 0; i < 2; i++) {
              vec2 a = smoothstep(vec2(0.0), vec2(1.5), p.xz - uRoof[i].xy), b = smoothstep(vec2(0.0), vec2(1.5), uRoof[i].zw - p.xz);
              float top = i == 0 ? uRoofY.x : uRoofY.y;
              k = max(k, a.x * a.y * b.x * b.y * step(p.y, top));
            }
            return k;
          }` : ''}
          ${wetGround ? 'uniform sampler2D tPuddle; varying float vWetUp;' : ''}
          ${ripple ? `uniform float uRainAmount, uRainTime;${RIPPLE_GLSL}` : ''}`);
      if (wetGround) {
        fs = fs
          // 水たまり：暗く、つるつるに、表面は平らに。水たまりの外は「濡れているが、ぼんやり映る」路面にする
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          float dryK = underRoof(vWetP);
          float puddle = smoothstep(0.42, 0.6, texture2D(tPuddle, vWetXZ / ${PUDDLE_TILE.toFixed(1)}).r) * (1.0 - dryK) * smoothstep(0.9965, 0.9995, vWetUp); // 水は坂にはたまらない（傾き 3% から減り、8% で無くなる）
          roughnessFactor = mix(max(roughnessFactor, mix(0.34, 0.62, dryK)), 0.06, puddle); // 水たまりの外は少しざらつかせて、差が見えるように
          diffuseColor.rgb *= 1.0 - 0.5 * puddle;`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = normalize(mix(normal, nonPerturbedNormal, puddle * 0.95));`);
      }
      // 低（mode 0）は、前からある 9 回読みのまま（強さ 0 なので何も映らない）
      const taps = mode === 2 ? 13 : mode === 1 ? 7 : 9;
      const half = (taps - 1) / 2;
      fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          {
            vec2 suv = gl_FragCoord.xy / uResolution;
            suv.y = 1.0 - suv.y;
            float wet = clamp(1.0 - roughnessFactor * 1.4, 0.0, 1.0);
            float spread = 0.008 + roughnessFactor * 0.03;
            float boost = 1.0;
            ${!world ? '' : water ? `
            // 水面：鏡の面からは少し下にある。車がずっと高い所にいるときだけ消す
            // 車が坂や橋の上り下りにいると鏡が傾き、水平な水面には正しく映らないので弱める
            boost *= (1.0 - smoothstep(4.0, 9.0, abs(dot(uPlane.xyz, vWetP) - uPlane.w))) * mix(0.2, 1.0, smoothstep(0.7, 1.0, uSlopeDim));` : `
            // 鏡の面（車のいる面）から離れた高さの路面には、正しい映り込みが作れないので消す。坂と屋根の下では弱める
            boost *= (1.0 - smoothstep(0.45, 1.3, abs(dot(uPlane.xyz, vWetP) - uPlane.w))) * uSlopeDim * (1.0 - 0.8 * ${wetGround ? 'dryK' : 'underRoof(vWetP)'});`}
            ${wetGround ? 'spread = mix(spread, 0.0035, puddle); boost *= 1.0 + puddle * 0.9;' : ''}
            ${ripple ? `
            float near = 1.0 - smoothstep(18.0, 40.0, length(vViewPosition));
            float amount = near * min(uRainAmount, 2.0) * ${puddles ? 'puddle' : '(1.0 - underRoof(vWetP))'};
            if (amount > 0.001) {
              vec2 rp = rippleAt(vWetXZ * 1.4, uRainTime) + rippleAt(vWetXZ * 1.4 + vec2(0.37, 0.61), uRainTime + 0.5);
              suv += rp * 0.008 * amount;
              totalEmissiveRadiance += vec3(0.012, 0.014, 0.022) * max(rp.x + rp.y, 0.0) * amount;
            }` : ''}
            float jit = (fract(sin(dot(floor(gl_FragCoord.xy * 0.5), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * ${mode === 1 ? '0.0' : '0.0015'};
            vec3 refl = vec3(0.0);
            float wsum = 0.0;
            for (int i = 0; i < ${taps}; i++) {
              float o = (float(i) - ${half.toFixed(1)}) / ${half.toFixed(1)};
              float w = 1.0 - abs(o) * 0.75;
              refl += texture2D(tReflect, suv + vec2(jit, o * spread)).rgb * w;
              wsum += w;
            }
            refl /= wsum;
            // 映り込みのテクスチャに NaN・無限大・極端に明るい値が入っても、路面全体を壊さないようにする
            if (any(isnan(refl)) || any(isinf(refl))) refl = vec3(0.0);
            refl = clamp(refl, 0.0, 16.0);
            totalEmissiveRadiance += refl * uReflStrength * ${strength.toFixed(2)} * (0.08 + wet * 0.85) * boost;
          }`);
      shader.fragmentShader = fs;
    };
    material.customProgramCacheKey = () => `wet${this.mode}|${strength}|${puddles}|${water}`;
    material.needsUpdate = true;
  }

  // 鏡像カメラの手前の面（ニアクリップ）を、鏡の面（少し下）に合わせて傾ける。シェーダーを変えずに、面より下の物が描かれなくなる
  // （E. Lengyel "Oblique View Frustum Depth Projection and Clipping"）
  clipBelowPlane(cam) {
    const u = this.uniforms.uPlane.value, e = cam.projectionMatrix.elements;
    // 世界の面 n・p - (d - 0.1) = 0 を、カメラの座標での面 C にする（面は、カメラ→世界の行列の転置で変換する）
    const w = cam.matrixWorld.elements, k = 0.1 - u.w, C = this._C;
    C.set(
      w[0] * u.x + w[1] * u.y + w[2] * u.z,
      w[4] * u.x + w[5] * u.y + w[6] * u.z,
      w[8] * u.x + w[9] * u.y + w[10] * u.z,
      w[12] * u.x + w[13] * u.y + w[14] * u.z + k);
    if (!(C.w < -0.05)) return; // 鏡像カメラが面の上に出ている（ふつうは起きない）ときは何もしない
    const inv = cam.projectionMatrixInverse.elements, q = this._q;
    // 視野の、面から見て反対側の角（クリップ座標）をカメラの座標に戻す
    const cx = inv[0] * C.x + inv[1] * C.y + inv[2] * C.z + inv[3] * C.w, cy = inv[4] * C.x + inv[5] * C.y + inv[6] * C.z + inv[7] * C.w;
    q.set(Math.sign(cx) || 1, Math.sign(cy) || 1, 1, 1).applyMatrix4(cam.projectionMatrixInverse);
    const a = 2 / C.dot(q);
    if (!Number.isFinite(a)) return;
    e[2] = a * C.x - e[3]; e[6] = a * C.y - e[7]; e[10] = a * C.z - e[11]; e[14] = a * C.w - e[15];
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  render(scene, camera) {
    if (!this.enabled) return;
    const r = this.renderer;
    camera.updateMatrixWorld();
    const cam = this.cam;
    cam.projectionMatrix.multiplyMatrices(this.flip, camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.matrixWorld.multiplyMatrices(this.mirror, camera.matrixWorld);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    if (this.clip) this.clipBelowPlane(cam);
    const bg = scene.background;
    scene.background = null;
    const prevTarget = r.getRenderTarget();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(prevTarget);
    r.shadowMap.autoUpdate = prevShadow;
    scene.background = bg;
  }
}
