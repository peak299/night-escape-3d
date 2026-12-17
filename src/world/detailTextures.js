// 街の細部のテクスチャ（Canvas 2D で生成。外部画像は使わない）
//   アスファルトの凹凸（ノーマルマップ）・歩道のタイル・庇の縞・店の看板・駐車場・月・光の円錐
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

// つなぎ目の出ない（タイル状に並べられる）値ノイズ
function tileNoise(size, cells, r) {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = (x / size) * cells, fy = (y / size) * cells;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[(y0 % cells) * cells + (x0 % cells)], b = g[(y0 % cells) * cells + ((x0 + 1) % cells)];
    const c = g[((y0 + 1) % cells) * cells + (x0 % cells)], d = g[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
    out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  }
  return out;
}

// 高さの配列 → ノーマルマップ（RGB）
function heightToNormal(h, size, strength) {
  const [c, g] = canvas(size, size);
  const img = g.createImageData(size, size);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
    const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * size + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255;
    img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
    img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// アスファルトのざらつき：細かい砂利・大きなうねり・ひび割れの溝（約 2.7m 四方で繰り返す）
export function makeAsphaltNormal() {
  const S = 512;
  const r = mulberry32(77);
  const n1 = tileNoise(S, 128, r), n2 = tileNoise(S, 32, r), n3 = tileNoise(S, 8, r);
  const h = new Float32Array(S * S);
  for (let i = 0; i < h.length; i++) h[i] = n1[i] * 0.5 + n2[i] * 0.35 + n3[i] * 0.6;
  // 砂利の粒
  for (let k = 0; k < 9000; k++) {
    const x = Math.floor(r() * S), y = Math.floor(r() * S), v = 0.3 + r() * 0.5;
    h[y * S + x] += v; h[y * S + ((x + 1) % S)] += v * 0.6; h[((y + 1) % S) * S + x] += v * 0.6;
  }
  // ひび（ランダムウォークの溝）
  for (let k = 0; k < 7; k++) {
    let x = r() * S, y = r() * S, a = r() * Math.PI * 2;
    for (let s = 0; s < 220; s++) {
      a += (r() - 0.5) * 0.7;
      x = (x + Math.cos(a) * 1.5 + S) % S; y = (y + Math.sin(a) * 1.5 + S) % S;
      const i = Math.floor(y) * S + Math.floor(x);
      h[i] -= 1.4; h[(i + 1) % h.length] -= 0.7;
    }
  }
  const normal = tex(heightToNormal(h, S, 2.2), false);
  return normal;
}

// 歩道のタイル（0.6m 角、8×8 枚 = 4.8m 四方で繰り返す）：色とノーマルマップ
export function makeSidewalkTextures() {
  const S = 512, n = 8, t = S / n;
  const r = mulberry32(5);
  const [c, g] = canvas(S, S);
  const h = new Float32Array(S * S).fill(1);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = 58 + r() * 18, tint = r() * 6;
    g.fillStyle = `rgb(${v + tint},${v + tint},${v + 4})`;
    g.fillRect(i * t, j * t, t, t);
    for (let k = 0; k < 90; k++) { const w = r() < 0.5 ? 255 : 0; g.fillStyle = `rgba(${w},${w},${w},0.05)`; g.fillRect(i * t + r() * t, j * t + r() * t, 2, 2); }
    if (r() < 0.12) { g.fillStyle = 'rgba(0,0,0,0.18)'; g.beginPath(); g.arc(i * t + r() * t, j * t + r() * t, 6 + r() * 14, 0, 7); g.fill(); } // しみ
  }
  // 目地
  g.fillStyle = '#1e1e22';
  for (let k = 0; k <= n; k++) { g.fillRect(k * t - 2, 0, 4, S); g.fillRect(0, k * t - 2, S, 4); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const mx = x % t, my = y % t;
    const e = Math.min(mx, my, t - mx, t - my);
    h[y * S + x] = e < 3 ? e / 3 : 1;
  }
  return { map: tex(c), normal: tex(heightToNormal(h, S, 1.5), false) };
}

// 庇（ひさし）の縞模様。色は頂点カラーで付けるので白とグレーの縞
export function makeAwningTexture() {
  const [c, g] = canvas(256, 64);
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#9a9aa0'; g.fillRect(i * 32, 0, 32, 64); }
  // 先端のフリル
  g.fillStyle = 'rgba(0,0,0,0.35)'; for (let x = 0; x < 256; x += 16) { g.beginPath(); g.arc(x + 8, 64, 8, Math.PI, 0); g.fill(); }
  const gd = g.createLinearGradient(0, 0, 0, 64); gd.addColorStop(0, 'rgba(0,0,0,0.35)'); gd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gd; g.fillRect(0, 0, 256, 64);
  return tex(c);
}

// 1 階の店の小さな看板（架空の店名だけ）。512×64 を 8 枚
export const SHOP_NAMES = ['TSUKI DINER', 'NEON SUSHI', 'HOSHI BOOKS', 'YORU MART', 'KAZE TEA', 'RETRO PAWN', 'AKARI FLORIST', 'PIXEL GAMES'];
export const SHOP_COLORS = ['#ffcf3f', '#ff3fb4', '#7dd8ff', '#4dff8a', '#ff8a3c', '#c49bff', '#ff7ad9', '#3ff0ff'];
export function makeShopAtlas() {
  const W = 512, H = 512, rh = 64;
  const [c, g] = canvas(W, H);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const rects = [];
  SHOP_NAMES.forEach((name, i) => {
    const y = i * rh, col = SHOP_COLORS[i];
    const bg = g.createLinearGradient(0, y, 0, y + rh);
    bg.addColorStop(0, '#15121d'); bg.addColorStop(1, '#08070c');
    g.fillStyle = bg; g.fillRect(2, y + 2, W - 4, rh - 4);
    g.strokeStyle = col; g.lineWidth = 3; g.shadowColor = col; g.shadowBlur = 10; g.strokeRect(8, y + 8, W - 16, rh - 16);
    g.font = 'bold 34px "Arial Black", "Helvetica Neue", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    let fs = 34; while (g.measureText(name).width > W - 60 && fs > 12) { fs -= 2; g.font = `bold ${fs}px "Arial Black", sans-serif`; }
    g.shadowBlur = 16; g.fillStyle = col; g.fillText(name, W / 2, y + rh / 2 + 1);
    g.shadowBlur = 4; g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillText(name, W / 2, y + rh / 2 + 1);
    g.shadowBlur = 0;
    rects.push({ u0: 0, u1: 1, v0: 1 - (i + 1) / 8, v1: 1 - i / 8, color: col });
  });
  return { texture: tex(c, true, false), rects };
}

// 駐車場の路面（白い区画線。2.6m 幅の枠が 5 つ = 13m で繰り返す）
export function makeParkingTexture() {
  const S = 512, k = S / 13;
  const r = mulberry32(31);
  const [c, g] = canvas(S, S);
  g.fillStyle = '#1b1b1f'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) { const v = 20 + r() * 30; g.fillStyle = `rgba(${v},${v},${v},0.4)`; g.fillRect(r() * S, r() * S, 2, 2); }
  g.fillStyle = '#c9ccd2';
  for (let i = 0; i <= 5; i++) { g.fillRect(i * 2.6 * k - 2, 0, 4, 5.2 * k); g.fillRect(i * 2.6 * k - 2, S - 5.2 * k, 4, 5.2 * k); }
  for (let i = 0; i < 25; i++) { const x = r() * S, y = r() * S, rad = 10 + r() * 30; const gd = g.createRadialGradient(x, y, 0, x, y, rad); gd.addColorStop(0, 'rgba(0,0,0,0.4)'); gd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
  return tex(c);
}

// 月（クレーターの模様）
export function makeMoonTexture() {
  const S = 256;
  const r = mulberry32(3);
  const [c, g] = canvas(S, S);
  const gd = g.createRadialGradient(S * 0.45, S * 0.42, S * 0.05, S / 2, S / 2, S / 2);
  gd.addColorStop(0, '#fffdf2'); gd.addColorStop(0.85, '#e8e4d6'); gd.addColorStop(1, '#bdb8a8');
  g.fillStyle = gd; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, 7); g.fill();
  g.save(); g.clip();
  for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(110,105,95,${0.12 + r() * 0.15})`; g.beginPath(); g.ellipse(r() * S, r() * S, 14 + r() * 40, 10 + r() * 30, r() * 3, 0, 7); g.fill(); } // 海（暗い部分）
  for (let i = 0; i < 40; i++) { const x = r() * S, y = r() * S, rad = 2 + r() * 8; g.strokeStyle = 'rgba(90,85,75,0.25)'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, rad, 0, 7); g.stroke(); }
  g.restore();
  const t = tex(c, true, false);
  return t;
}

// 光の円錐の縦のグラデーション（上ほど明るい）
export function makeConeTexture() {
  const [c, g] = canvas(4, 128);
  const gd = g.createLinearGradient(0, 0, 0, 128);
  gd.addColorStop(0, 'rgba(255,255,255,0)'); gd.addColorStop(0.55, 'rgba(255,255,255,0.35)'); gd.addColorStop(0.92, 'rgba(255,255,255,1)'); gd.addColorStop(1, 'rgba(255,255,255,0.6)');
  g.fillStyle = gd; g.fillRect(0, 0, 4, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// 屋上の防水シート（継ぎ目・しみ・砂ぼこり。8m 四方で繰り返す）
export function makeRoofTexture() {
  const S = 256;
  const r = mulberry32(13);
  const [c, g] = canvas(S, S);
  g.fillStyle = '#2a2b30'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 5000; i++) { const v = 30 + r() * 40; g.fillStyle = `rgba(${v},${v},${v + 3},0.35)`; g.fillRect(r() * S, r() * S, 2, 2); }
  for (let i = 0; i < 14; i++) { const x = r() * S, y = r() * S, rad = 10 + r() * 40; const gd = g.createRadialGradient(x, y, 0, x, y, rad); gd.addColorStop(0, 'rgba(0,0,0,0.3)'); gd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
  g.fillStyle = 'rgba(80,82,90,0.6)';
  for (let k = 0; k < 4; k++) g.fillRect(0, k * 64, S, 2); // シートの継ぎ目
  for (let k = 0; k < 2; k++) g.fillRect(k * 128 + 40, 0, 2, S);
  return tex(c);
}
