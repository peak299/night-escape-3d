// 描画の安全装置と調べるための仕組み
//  1. URL のパラメータで機能を 1 つずつ切れる（例：?post=0 ?bloom=0 ?ssao=0 ?shadow=0 ?props=0 ?refl=0 ?grain=0 ?msaa=0 ?hdr=0 ?fx=0 ?heli=0 ?rain=0）
//  2. シェーダーのエラーを拾って、画面の右下に短く表示する（ゲームは動き続ける）
//  3. 描画結果を数回だけ読み取り、全面ほぼ黒なら画質を 1 段ずつ下げる（高 → 標準 → 低 → 最小）
//  4. ?diag=1 で、GPU の名前・WebGL の上限・拡張機能・黒チェックの結果を画面に出す
import * as THREE from 'three';

export function readFlags(params) {
  const off = (k) => params.get(k) === '0';
  return {
    post: !off('post'), // 画面の仕上げ全体（ブルーム・色調整など）。0 なら直接画面に描く
    bloom: !off('bloom'),
    ssao: !off('ssao'),
    shadow: !off('shadow'),
    props: !off('props'), // 街の小物（街路樹・駐車車両・信号など）
    refl: !off('refl'), // 濡れた路面の映り込み
    grain: !off('grain'), // フィルムグレイン
    fx: !off('fx'), // 自作の仕上げパス（色収差・色調整・ビネット・グレイン）
    msaa: !off('msaa'), // 画面の仕上げ用バッファのアンチエイリアス
    hdr: !off('hdr'), // 画面の仕上げ用バッファを浮動小数点（HalfFloat）にする
    sanitize: !off('sanitize'), // ブルームの前に NaN / 無限大を 0 に置き換える
    guard: !off('guard'), // 黒画面の自動検出
    heli: !off('heli'), // 警察のヘリ（画質「高」だけ）
    rain: !off('rain'), // 雨粒
    diag: params.get('diag') === '1',
    inject: params.get('inject') || '', // 検証用：'nan' で画面の隅に NaN を出す小さな板を置く（黒画面の再現）
  };
}

// 検証用：カメラの前の隅に、NaN を出力する小さな板を置く。ブルームが NaN を広げると全面が黒くなる（実機の症状の再現）
export function injectNaN(camera) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uZero: { value: 0 } },
    vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform float uZero; void main(){ gl_FragColor = vec4(vec3(uZero / uZero), 1.0); }',
    depthTest: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.02), mat);
  m.position.set(0.25, -0.12, -1);
  m.renderOrder = 999;
  m.frustumCulled = false;
  camera.add(m);
  return m;
}

// ── 画面の隅の短いメッセージ ──
let box = null;
const lines = [];
function ensureBox() {
  if (box) return box;
  box = document.createElement('div');
  box.id = 'gfx-note';
  box.style.cssText = 'position:fixed;right:8px;bottom:205px;max-width:min(420px,60vw);padding:6px 10px;font:12px/1.5 system-ui,sans-serif;color:#ffd;background:rgba(20,5,30,.78);border:1px solid rgba(255,200,80,.6);border-radius:4px;z-index:60;pointer-events:none;white-space:pre-wrap;display:none';
  document.body.appendChild(box);
  return box;
}
export function note(text, ms = 0) {
  const b = ensureBox();
  const item = { text };
  lines.push(item);
  if (lines.length > 5) lines.shift();
  b.textContent = lines.map((l) => l.text).join('\n');
  b.style.display = 'block';
  if (ms) setTimeout(() => {
    const i = lines.indexOf(item);
    if (i >= 0) lines.splice(i, 1);
    b.textContent = lines.map((l) => l.text).join('\n');
    if (!lines.length) b.style.display = 'none';
  }, ms);
}

// ── シェーダーのエラー ──
export const shaderErrors = [];
export function installShaderErrorHook(renderer) {
  renderer.debug.checkShaderErrors = true;
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    const vLog = gl.getShaderInfoLog(vs) || '';
    const fLog = gl.getShaderInfoLog(fs) || '';
    const pLog = gl.getProgramInfoLog(program) || '';
    const first = (fLog || vLog || pLog).trim().split('\n')[0] || 'link failed';
    shaderErrors.push({ vLog, fLog, pLog });
    console.error('[shader error]\nprogram: ' + pLog + '\nvertex: ' + vLog + '\nfragment: ' + fLog);
    note(`シェーダーのエラー（${shaderErrors.length}件）：${first.slice(0, 90)}\n一部が表示されないことがありますが、ゲームは動いています。`);
  };
}

// ── 描画結果の明るさを調べる（描いた直後、同じフレームの中で読む） ──
// 画面の 7 本の横線を読み、平均の明るさと「黒でない画素」の割合を返す
export function measureFrame(renderer) {
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const row = new Uint8Array(w * 4);
  let sum = 0, lit = 0, n = 0;
  renderer.setRenderTarget(null);
  for (let i = 1; i <= 7; i++) {
    const y = Math.floor((h * i) / 8);
    gl.readPixels(0, y, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
    for (let x = 0; x < w; x += 2) {
      const r = row[x * 4], g = row[x * 4 + 1], b = row[x * 4 + 2];
      sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (Math.max(r, g, b) >= 6) lit++;
      n++;
    }
  }
  return { mean: sum / n, litRatio: lit / n };
}
// 霧の色（0x150c22）だけでも「黒でない画素」になるので、本当に描けていれば割合はほぼ 1 になる
export const isBlack = (m) => m.litRatio < 0.03 && m.mean < 2.5;

// ── WebGL の上限と拡張機能（?diag=1 と自動検証で使う） ──
export function glReport(renderer) {
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const P = (k) => gl.getParameter(gl[k]);
  const prec = (t, p) => { const f = gl.getShaderPrecisionFormat(gl[t], gl[p]); return f ? f.precision : 0; };
  return {
    renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    webgl2: renderer.capabilities.isWebGL2,
    maxTextureSize: P('MAX_TEXTURE_SIZE'),
    maxTextureUnits: P('MAX_TEXTURE_IMAGE_UNITS'),
    maxVertexTextureUnits: P('MAX_VERTEX_TEXTURE_IMAGE_UNITS'),
    maxCombinedTextureUnits: P('MAX_COMBINED_TEXTURE_IMAGE_UNITS'),
    maxVaryingVectors: P('MAX_VARYING_VECTORS'),
    maxVertexUniformVectors: P('MAX_VERTEX_UNIFORM_VECTORS'),
    maxFragmentUniformVectors: P('MAX_FRAGMENT_UNIFORM_VECTORS'),
    maxSamples: gl.MAX_SAMPLES ? P('MAX_SAMPLES') : 0,
    fragHighpFloat: prec('FRAGMENT_SHADER', 'HIGH_FLOAT'),
    colorBufferFloat: !!gl.getExtension('EXT_color_buffer_float'),
    colorBufferHalfFloat: !!gl.getExtension('EXT_color_buffer_half_float'),
    floatLinear: !!gl.getExtension('OES_texture_float_linear'),
    extensions: gl.getSupportedExtensions(),
  };
}

// ── NaN と無限大を消すパス（ブルームが 1 画素の NaN を画面全体に広げて真っ黒にするのを防ぐ） ──
export const SanitizeShader = {
  uniforms: { tDiffuse: { value: null }, uMax: { value: 64.0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uMax; varying vec2 vUv;
    // isnan は最適化で消されることがあるので、ビットで判定する
    bool bad(float x) { return (floatBitsToUint(x) & 0x7f800000u) == 0x7f800000u; }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      if (bad(c.r) || bad(c.g) || bad(c.b)) c.rgb = vec3(0.0);
      gl_FragColor = vec4(min(max(c.rgb, vec3(0.0)), vec3(uMax)), 1.0);
    }`,
};

export function makeTarget(w, h, flags) {
  return new THREE.WebGLRenderTarget(w, h, { type: flags.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: flags.msaa ? 4 : 0 });
}
