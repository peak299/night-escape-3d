// 新しい町（東京×ニューヨーク）のためのテクスチャ。すべて Canvas 2D で生成（外部画像なし・実在のロゴなし）
//   アスファルト（線なし）・非常階段・格子（塔とアンテナ）・コンテナ・マンホール・自動販売機・大型ビジョン・提灯・中の島の芝
import * as THREE from 'three';
import { mulberry32 } from '../util.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// アスファルト（車線の線は別のメッシュで描くので、ここは路面だけ）。40m 四方で繰り返す
export function makeAsphaltTextures() {
  const S = 1024, k = S / 40;
  const [c, g] = canvas(S, S);
  const [cr, gr] = canvas(S, S);
  const r = mulberry32(42);
  g.fillStyle = '#17171b'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 30000; i++) {
    const v = Math.floor(18 + r() * 30);
    g.fillStyle = `rgba(${v},${v},${v + 4},0.35)`;
    g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
  }
  // 補修のつぎはぎ
  for (let i = 0; i < 22; i++) {
    const x = r() * S, y = r() * S, w = (1.5 + r() * 5) * k, h = (1 + r() * 3) * k;
    g.fillStyle = `rgba(${8 + r() * 10},${8 + r() * 10},${12 + r() * 10},0.55)`; g.fillRect(x, y, w, h);
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1; g.strokeRect(x, y, w, h);
  }
  // ひび割れ
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  for (let i = 0; i < 45; i++) {
    let x = r() * S, y = r() * S, a = r() * Math.PI * 2;
    g.lineWidth = 0.6 + r() * 1.2; g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 12 + r() * 30; s++) { a += (r() - 0.5) * 1.1; x += Math.cos(a) * 3; y += Math.sin(a) * 3; g.lineTo(x, y); }
    g.stroke();
  }
  // 汚れ・油じみ
  for (let i = 0; i < 70; i++) {
    const x = r() * S, y = r() * S, rad = (1.5 + r() * 6) * k;
    const gg = g.createRadialGradient(x, y, 0, x, y, rad);
    gg.addColorStop(0, 'rgba(0,0,0,0.35)'); gg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // ラフネス：基本 0.5、水たまりは 0.05 前後（暗いほどツルツル＝濡れた反射）
  gr.fillStyle = 'rgb(120,120,120)'; gr.fillRect(0, 0, S, S);
  for (let i = 0; i < 80; i++) {
    const x = r() * S, y = r() * S, rad = (2 + r() * 8) * k;
    const gg = gr.createRadialGradient(x, y, 0, x, y, rad);
    gg.addColorStop(0, 'rgba(8,8,8,0.95)'); gg.addColorStop(0.6, 'rgba(15,15,15,0.7)'); gg.addColorStop(1, 'rgba(120,120,120,0)');
    gr.fillStyle = gg;
    // 端からはみ出す分は反対側に続きを描く（ぼかしの中心ごと動かさないと、40m ごとの継ぎ目で模様が直線に切れて見える）
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { gr.setTransform(1, 0, 0, 1, ox, oy); gr.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    gr.setTransform(1, 0, 0, 1, 0, 0);
  }
  for (let i = 0; i < 9000; i++) { const v = Math.floor(60 + r() * 120); gr.fillStyle = `rgba(${v},${v},${v},0.25)`; gr.fillRect(r() * S, r() * S, 2, 2); }
  return { map: tex(c), roughness: tex(cr, false) };
}

// マンホールのふた（格子模様）
export function makeManholeTexture() {
  const S = 128;
  const [c, g] = canvas(S, S);
  g.clearRect(0, 0, S, S);
  g.fillStyle = '#2b2b2f'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
  g.fillStyle = '#18181b'; g.beginPath(); g.arc(64, 64, 54, 0, 7); g.fill();
  g.strokeStyle = 'rgba(140,140,150,0.6)'; g.lineWidth = 2;
  for (let q = -48; q <= 48; q += 8) { const hw = Math.sqrt(54 * 54 - q * q); g.beginPath(); g.moveTo(64 - hw, 64 + q); g.lineTo(64 + hw, 64 + q); g.stroke(); }
  g.beginPath(); g.arc(64, 64, 54, 0, 7); g.stroke();
  return tex(c, true, false);
}

// 非常階段（ニューヨークのレンガのビルの外側にある鉄の階段）。透明の部分は alphaTest で抜く。
// 幅 1 = 5m、高さ 1 = 3.5m（1 階ぶん）で繰り返す
export function makeFireEscapeTexture() {
  const W = 256, H = 180;
  const [c, g] = canvas(W, H);
  g.clearRect(0, 0, W, H);
  const col = '#5a524c', hi = '#8a8078';
  // 踊り場（下の段）と手すり
  g.fillStyle = col; g.fillRect(0, H - 14, W, 14);
  g.fillStyle = hi; g.fillRect(0, H - 14, W, 3);
  g.fillStyle = col; g.fillRect(0, H - 70, W, 5); // 手すりの上の棒
  for (let x = 2; x < W; x += 12) g.fillRect(x, H - 70, 3, 58);
  g.fillRect(0, H - 42, W, 3);
  // 斜めのはしご（踊り場から上の階へ）
  g.strokeStyle = col; g.lineWidth = 6;
  g.beginPath(); g.moveTo(W * 0.2, H - 14); g.lineTo(W * 0.78, -4); g.stroke();
  g.beginPath(); g.moveTo(W * 0.28, H - 14); g.lineTo(W * 0.86, -4); g.stroke();
  g.lineWidth = 3;
  for (let t = 0.06; t < 1; t += 0.085) {
    const x0 = W * (0.2 + 0.58 * t), y0 = H - 14 - (H - 10) * t;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + W * 0.08, y0); g.stroke();
  }
  // 両端の支柱
  g.fillStyle = col; g.fillRect(0, 0, 4, H); g.fillRect(W - 4, 0, 4, H);
  const t = tex(c);
  return t;
}

// 格子（赤白の鉄塔・屋上のアンテナ塔）：横の帯と X 字の筋交い。色は白（頂点カラーで赤白に塗る）
export function makeLatticeTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  g.clearRect(0, 0, S, S);
  g.strokeStyle = '#ffffff'; g.lineCap = 'square';
  g.lineWidth = 14; g.strokeRect(0, 0, S, S); // 枠（隣のマスと共有）
  g.lineWidth = 9;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(S, S); g.moveTo(S, 0); g.lineTo(0, S); g.stroke();
  g.lineWidth = 5;
  g.beginPath(); g.moveTo(0, S / 2); g.lineTo(S, S / 2); g.stroke();
  const t = tex(c);
  return t;
}

// コンテナの側面（波板の縦筋・扉の取っ手）。色はインスタンスの色で塗る
export function makeContainerTexture() {
  const W = 512, H = 128;
  const [c, g] = canvas(W, H);
  g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, W, H);
  for (let x = 0; x < W; x += 8) { g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, 0, 3, H); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x + 4, 0, 2, H); }
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, W, 6); g.fillRect(0, H - 8, W, 8); g.fillRect(0, 0, 6, H); g.fillRect(W - 6, 0, 6, H);
  // さび・汚れ
  const r = mulberry32(5);
  for (let i = 0; i < 40; i++) { const x = r() * W, y = r() * H; g.fillStyle = `rgba(60,30,10,${0.08 + r() * 0.12})`; g.fillRect(x, y, 2 + r() * 10, 4 + r() * 30); }
  return tex(c);
}

// 自動販売機の正面（白く光る。飲み物の列とボタン）。発光用
export function makeVendingTexture() {
  const W = 128, H = 256;
  const [c, g] = canvas(W, H);
  const r = mulberry32(9);
  g.fillStyle = '#e8f2ff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#ffffff'; g.fillRect(8, 8, W - 16, 120);
  const cols = ['#ff4a4a', '#4aa8ff', '#ffd84a', '#5aff8a', '#ff8ad0', '#ffffff', '#ff9a3a'];
  for (let row = 0; row < 4; row++) for (let k = 0; k < 6; k++) {
    g.fillStyle = cols[Math.floor(r() * cols.length)];
    g.fillRect(12 + k * 18, 16 + row * 28, 12, 20);
    g.fillStyle = '#ff3030'; g.fillRect(14 + k * 18, 38 + row * 28, 8, 3);
  }
  g.fillStyle = '#9fb4c8'; g.fillRect(8, 136, W - 16, 50);
  g.fillStyle = '#20242a'; g.fillRect(16, 200, W - 32, 36);
  return tex(c, true, false);
}

// 大型ビジョン（繁華街のビルの壁の画面）。架空の言葉と抽象的な図形だけ。512×256 を 4 枚（1024×512）
const AD_WORDS = [['NIGHT', 'RUN'], ['夜の街', 'NEON'], ['FAST', 'LANE'], ['未来', 'FUTURE']];
const AD_COLS = [['#ff2fa0', '#2a0aff'], ['#00e5ff', '#ff3ac8'], ['#ffb300', '#ff2050'], ['#7a3cff', '#00ffb0']];
export function makeBillboardAtlas() {
  const W = 1024, H = 512;
  const [c, g] = canvas(W, H);
  const r = mulberry32(21);
  const rects = [];
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 256;
    const [a, b] = AD_COLS[i];
    const gd = g.createLinearGradient(x, y, x + 512, y + 256);
    gd.addColorStop(0, a); gd.addColorStop(1, b);
    g.fillStyle = gd; g.fillRect(x, y, 512, 256);
    // 抽象的な図形（円・帯）
    g.globalAlpha = 0.35;
    for (let k = 0; k < 6; k++) { g.fillStyle = k % 2 ? '#ffffff' : '#000000'; g.beginPath(); g.arc(x + r() * 512, y + r() * 256, 20 + r() * 90, 0, 7); g.fill(); }
    g.globalAlpha = 0.25; g.fillStyle = '#000'; for (let k = 0; k < 256; k += 4) g.fillRect(x, y + k, 512, 1); // 走査線
    g.globalAlpha = 1;
    g.fillStyle = '#ffffff'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.shadowColor = '#ffffff'; g.shadowBlur = 12;
    g.font = 'bold 86px "Arial Black", "Hiragino Sans", "Noto Sans CJK JP", sans-serif';
    g.fillText(AD_WORDS[i][0], x + 30, y + 88);
    g.font = 'bold 60px "Arial Black", "Hiragino Sans", "Noto Sans CJK JP", sans-serif';
    g.fillText(AD_WORDS[i][1], x + 34, y + 176);
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 6; g.strokeRect(x + 6, y + 6, 500, 244);
    rects.push({ u0: (i % 2) / 2, u1: (i % 2 + 1) / 2, v0: 1 - (Math.floor(i / 2) + 1) / 2, v1: 1 - Math.floor(i / 2) / 2 });
  }
  return { texture: tex(c, true, false), rects };
}

// 中の島の芝と石畳
export function makePlazaTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const r = mulberry32(17);
  g.fillStyle = '#15261a'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 6000; i++) { const v = r(); g.fillStyle = `rgba(${40 + v * 30},${70 + v * 50},${40 + v * 20},0.5)`; g.fillRect(r() * S, r() * S, 2, 2); }
  return tex(c);
}

// 波（海のノーマルマップ用の高さ）→ 法線
export function makeWaterNormal() {
  const S = 256;
  const r = mulberry32(55);
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  const waves = [];
  for (let k = 0; k < 7; k++) waves.push({ fx: Math.floor(1 + r() * 6), fy: Math.floor(1 + r() * 6), ph: r() * 6.28, a: 0.4 + r() * 0.6 });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) { const p = ((x * w.fx + y * w.fy) / S) * Math.PI * 2 + w.ph; const cs = Math.cos(p) * w.a; dx += cs * w.fx; dy += cs * w.fy; }
    dx *= 0.06; dy *= 0.06;
    const l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c, false);
}

// 石畳（広場・市場）：6.4m 四方で繰り返す。石は約 0.3m、1 段ごとにずらして並べ、色と明るさをばらつかせる。目地は暗くてザラザラ
// 戻り値の roughness は、石の面は少しツルツル（濡れた夜の照り返し）、目地はザラザラ
export function makeCobbleTexture() {
  const S = 512, rows = 22, rh = S / rows;
  const [c, g] = canvas(S, S);
  const [cr, gr] = canvas(S, S);
  const r = mulberry32(2718);
  g.fillStyle = '#17151a'; g.fillRect(0, 0, S, S);
  gr.fillStyle = 'rgb(215,215,215)'; gr.fillRect(0, 0, S, S);
  const tones = [[104, 98, 96], [122, 112, 100], [88, 90, 98], [132, 120, 104], [96, 92, 86]];
  for (let row = 0; row < rows; row++) {
    const y = row * rh;
    let x = -r() * 18;
    while (x < S) {
      const w = 15 + r() * 11, t = tones[Math.floor(r() * tones.length)], k = 0.78 + r() * 0.4;
      const col = `rgb(${t[0] * k | 0},${t[1] * k | 0},${t[2] * k | 0})`;
      for (const ox of [0, -S]) {
        g.fillStyle = col; g.beginPath(); g.roundRect(x + 1.3 + ox, y + 1.2, w - 2.6, rh - 2.4, 4); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(x + 2.5 + ox, y + 1.6, w - 5, 2);
        gr.fillStyle = `rgb(${95 + r() * 55 | 0},${95 + r() * 55 | 0},${95 + r() * 55 | 0})`; gr.beginPath(); gr.roundRect(x + 1.3 + ox, y + 1.2, w - 2.6, rh - 2.4, 4); gr.fill();
      }
      x += w;
    }
  }
  for (let i = 0; i < 2200; i++) { const v = r() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${0.03 + r() * 0.04})`; g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2); }
  // しみ・苔
  for (let i = 0; i < 24; i++) { const x = r() * S, y = r() * S, rad = 14 + r() * 40; const gd = g.createRadialGradient(x, y, 0, x, y, rad); gd.addColorStop(0, r() < 0.5 ? 'rgba(10,20,12,0.35)' : 'rgba(0,0,0,0.3)'); gd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
  return { map: tex(c), roughness: tex(cr, false) };
}

// 砂利・土（空き地・神社の境内）：6.4m 四方で繰り返す。細かい石のつぶと、雑草のまだら
export function makeGravelTexture() {
  const S = 512;
  const [c, g] = canvas(S, S);
  const [cr, gr] = canvas(S, S);
  const r = mulberry32(3141);
  g.fillStyle = '#26221e'; g.fillRect(0, 0, S, S);
  gr.fillStyle = 'rgb(205,205,205)'; gr.fillRect(0, 0, S, S);
  for (let i = 0; i < 16000; i++) {
    const v = 48 + r() * 110, w = 1 + r() * 3.2;
    g.fillStyle = `rgba(${v * 1.02 | 0},${v * 0.97 | 0},${v * 0.9 | 0},${0.45 + r() * 0.4})`;
    for (const ox of [0, -S]) g.fillRect(r() * S + ox, r() * S, w, w * (0.6 + r() * 0.6));
  }
  for (let i = 0; i < 60; i++) { const x = r() * S, y = r() * S, rad = 12 + r() * 36; const gd = g.createRadialGradient(x, y, 0, x, y, rad); gd.addColorStop(0, i % 3 ? 'rgba(22,40,18,0.55)' : 'rgba(10,8,6,0.5)'); gd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
  for (let i = 0; i < 14; i++) { const x = r() * S, y = r() * S, rad = 10 + r() * 26; const gd = gr.createRadialGradient(x, y, 0, x, y, rad); gd.addColorStop(0, 'rgba(10,10,10,0.9)'); gd.addColorStop(1, 'rgba(205,205,205,0)'); gr.fillStyle = gd; gr.fillRect(x - rad, y - rad, rad * 2, rad * 2); } // 水たまり
  return { map: tex(c), roughness: tex(cr, false) };
}
