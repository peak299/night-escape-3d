// Canvas 2D でテクスチャを生成する（外部画像不使用）
import * as THREE from 'three';
import { BLOCK, HALF_ROAD } from '../config.js';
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

// 窓テクスチャ：8 列 x 24 階。1 列 = 3.2m、1 階 = 3.5m → 25.6m x 84m で 1 周期
export const WIN_U = 25.6;
export const WIN_V = 84;
export function makeFacadeTextures(style, seed) {
  const r = mulberry32(seed);
  const W = 512, H = 1024, cols = 8, rows = 24;
  const [c, g] = canvas(W, H);
  const [ce, ge] = canvas(W, H);
  const bases = [['#1b1d26', '#262a36'], ['#221a22', '#30242c'], ['#141a1f', '#1f2a30'], ['#1e1e1e', '#2b2b2b']];
  const [b0, b1] = bases[style % bases.length];
  g.fillStyle = b0; g.fillRect(0, 0, W, H);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  const cw = W / cols, rh = H / rows;
  const warm = ['#ffd59a', '#ffc77a', '#ffe7c0', '#fff1d8'];
  const cool = ['#9fd8ff', '#c6ecff', '#8cc4ff', '#e0f4ff'];
  const neon = ['#ff5fd2', '#62f2ff', '#b28cff'];
  for (let row = 0; row < rows; row++) {
    const y = H - (row + 1) * rh; // canvas の下が地上
    if (row === 0) {
      // 1 階は明るい店舗
      g.fillStyle = b1; g.fillRect(0, y, W, rh);
      for (let col = 0; col < cols; col += 2) {
        const lit = r() < 0.8;
        const x = col * cw + 6;
        g.fillStyle = '#0d1016'; g.fillRect(x, y + 8, cw * 2 - 12, rh - 10);
        if (lit) {
          const cc = r() < 0.75 ? warm[Math.floor(r() * 4)] : neon[Math.floor(r() * 3)];
          ge.fillStyle = cc; ge.globalAlpha = 0.62; ge.fillRect(x, y + 8, cw * 2 - 12, rh - 10);
          ge.globalAlpha = 1;
          g.fillStyle = cc; g.globalAlpha = 0.5; g.fillRect(x, y + 8, cw * 2 - 12, rh - 10); g.globalAlpha = 1;
        }
      }
      continue;
    }
    // フロアのライン
    g.fillStyle = b1; g.fillRect(0, y, W, 5);
    const floorLit = r() < 0.65;
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const ww = style === 2 ? cw - 6 : cw - 18, wh = style === 1 ? rh - 20 : rh - 14;
      const wx = x + (cw - ww) / 2, wy = y + 8;
      g.fillStyle = '#0a0c12'; g.fillRect(wx, wy, ww, wh);
      const p = floorLit ? 0.55 : 0.12;
      if (r() < p) {
        const cc = r() < 0.6 ? warm[Math.floor(r() * 4)] : cool[Math.floor(r() * 4)];
        const a = 0.45 + r() * 0.55;
        ge.globalAlpha = a; ge.fillStyle = cc; ge.fillRect(wx, wy, ww, wh);
        // ブラインド
        if (r() < 0.4) { ge.globalAlpha = a * 0.5; ge.fillStyle = '#000'; for (let k = 0; k < wh; k += 5) ge.fillRect(wx, wy + k, ww, 2); }
        ge.globalAlpha = 1;
        g.globalAlpha = 0.35; g.fillStyle = cc; g.fillRect(wx, wy, ww, wh); g.globalAlpha = 1;
      } else {
        // 暗い窓にもうっすら反射
        g.fillStyle = 'rgba(80,100,140,0.12)'; g.fillRect(wx, wy, ww, wh * 0.4);
      }
    }
    if (style === 3) { g.fillStyle = '#111'; for (let col = 0; col <= cols; col++) g.fillRect(col * cw - 2, y, 4, rh); }
  }
  return { map: tex(c), emissive: tex(ce) };
}

// 道路タイル：1 BLOCK x 1 BLOCK。タイルの縁に道路の中心線が来る
export function makeRoadTextures() {
  const S = 1024, k = S / BLOCK; // px per m
  const [c, g] = canvas(S, S);
  const [cr, gr] = canvas(S, S);
  const r = mulberry32(42);
  // 歩道側（街区）
  g.fillStyle = '#2a2a2e'; g.fillRect(0, 0, S, S);
  const drawWrapped = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.save(); g.translate(ox, oy); fn(g); g.restore(); } };
  const R = HALF_ROAD * k;
  // アスファルト
  g.fillStyle = '#16161a';
  drawWrapped((g) => { g.fillRect(-R, 0, R * 2, S); g.fillRect(0, -R, S, R * 2); g.fillRect(S - R, 0, R * 2, S); g.fillRect(0, S - R, S, R * 2); });
  // ノイズ
  for (let i = 0; i < 26000; i++) {
    const x = r() * S, y = r() * S, v = Math.floor(18 + r() * 30);
    g.fillStyle = `rgba(${v},${v},${v + 4},0.35)`;
    g.fillRect(x, y, 1 + r() * 2, 1 + r() * 2);
  }
  // 車線マーキング（交差点の外側だけ）
  const line = (x0, y0, x1, y1, w, col) => {
    g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  };
  const segStart = R + 3.5 * k, segEnd = S - R - 3.5 * k;
  drawWrapped(() => {
    for (const base of [0, S]) {
      // 縦の道路（x = base）
      for (const sx of [-1, 1]) {
        line(base + sx * 0.2 * k, segStart, base + sx * 0.2 * k, segEnd, 0.14 * k, '#c9a227');
        line(base + sx * 8.3 * k, segStart, base + sx * 8.3 * k, segEnd, 0.16 * k, '#bfc3c9');
        for (let y = segStart; y < segEnd - 3 * k; y += 9 * k) line(base + sx * 4.5 * k, y, base + sx * 4.5 * k, y + 4 * k, 0.14 * k, '#a9adb3');
      }
      // 横の道路（y = base）
      for (const sy of [-1, 1]) {
        line(segStart, base + sy * 0.2 * k, segEnd, base + sy * 0.2 * k, 0.14 * k, '#c9a227');
        line(segStart, base + sy * 8.3 * k, segEnd, base + sy * 8.3 * k, 0.16 * k, '#bfc3c9');
        for (let x = segStart; x < segEnd - 3 * k; x += 9 * k) line(x, base + sy * 4.5 * k, x + 4 * k, base + sy * 4.5 * k, 0.14 * k, '#a9adb3');
      }
    }
    // 横断歩道
    g.fillStyle = '#b8bcc2';
    for (const cx of [0, S]) for (const cy of [0, S]) {
      for (let t = -R + 0.6 * k; t < R - 0.6 * k; t += 1.4 * k) {
        g.fillRect(cx + t, cy + R + 0.6 * k, 0.7 * k, 2.6 * k);
        g.fillRect(cx + t, cy - R - 3.2 * k, 0.7 * k, 2.6 * k);
        g.fillRect(cx + R + 0.6 * k, cy + t, 2.6 * k, 0.7 * k);
        g.fillRect(cx - R - 3.2 * k, cy + t, 2.6 * k, 0.7 * k);
      }
    }
  });
  // 汚れ
  for (let i = 0; i < 60; i++) {
    const x = r() * S, y = r() * S, rad = (2 + r() * 6) * k;
    const gg = g.createRadialGradient(x, y, 0, x, y, rad);
    gg.addColorStop(0, 'rgba(0,0,0,0.35)'); gg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // ラフネス：基本 0.5、水たまりは 0.05 前後（暗いほどツルツル）
  gr.fillStyle = 'rgb(120,120,120)'; gr.fillRect(0, 0, S, S);
  for (let i = 0; i < 90; i++) {
    const x = r() * S, y = r() * S, rad = (2 + r() * 9) * k;
    const gg = gr.createRadialGradient(x, y, 0, x, y, rad);
    gg.addColorStop(0, 'rgba(8,8,8,0.95)'); gg.addColorStop(0.6, 'rgba(15,15,15,0.7)'); gg.addColorStop(1, 'rgba(120,120,120,0)');
    gr.fillStyle = gg;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) gr.fillRect(x - rad + ox, y - rad + oy, rad * 2, rad * 2);
  }
  for (let i = 0; i < 9000; i++) {
    const v = Math.floor(60 + r() * 120);
    gr.fillStyle = `rgba(${v},${v},${v},0.25)`;
    gr.fillRect(r() * S, r() * S, 2, 2);
  }
  return { map: tex(c), roughness: tex(cr, false) };
}

// ネオン看板アトラス：左半分に横長 8 枚（512x128）、右半分に縦長 8 枚（128x512）
export const SIGN_COLORS = ['#ff3fb4', '#3ff0ff', '#ffcf3f', '#9d6bff', '#4dff8a', '#ff5a3c', '#ff7ad9', '#58a8ff'];
const H_WORDS = ['HOTEL', 'RAMEN', 'NIGHT BAR', '24 HOURS', 'ARCADE', 'KARAOKE', 'GARAGE', 'NOODLES'];
const V_WORDS = ['ラーメン', 'カラオケ', 'ホテル', '居酒屋', 'ゲーム', '夜食', 'BAR', 'CAFE'];
export function makeSignAtlas() {
  const S = 1024;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  const neonText = (text, x, y, w, h, col, vertical) => {
    g.fillStyle = '#07060b'; g.fillRect(x + 4, y + 4, w - 8, h - 8);
    g.strokeStyle = col; g.lineWidth = 5; g.shadowColor = col; g.shadowBlur = 16;
    g.strokeRect(x + 12, y + 12, w - 24, h - 24);
    g.fillStyle = '#ffffff';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (!vertical) {
      g.font = `bold ${Math.floor(h * 0.48)}px "Arial Black", "Helvetica Neue", sans-serif`;
      let fs = Math.floor(h * 0.48);
      while (g.measureText(text).width > w - 50 && fs > 10) { fs -= 2; g.font = `bold ${fs}px "Arial Black", sans-serif`; }
      g.shadowBlur = 22; g.fillStyle = col; g.fillText(text, x + w / 2, y + h / 2 + 2);
      g.shadowBlur = 6; g.fillStyle = '#ffffff'; g.globalAlpha = 0.85; g.fillText(text, x + w / 2, y + h / 2 + 2); g.globalAlpha = 1;
    } else {
      const chars = [...text];
      const isLatin = /^[A-Z]+$/.test(text);
      const fs = Math.min(w * 0.62, (h - 40) / chars.length * (isLatin ? 0.95 : 0.85));
      g.font = `bold ${Math.floor(fs)}px "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", sans-serif`;
      chars.forEach((ch, i) => {
        const cy = y + 20 + (i + 0.5) * ((h - 40) / chars.length);
        g.shadowBlur = 20; g.fillStyle = col; g.fillText(ch, x + w / 2, cy);
        g.shadowBlur = 5; g.fillStyle = '#fff'; g.globalAlpha = 0.8; g.fillText(ch, x + w / 2, cy); g.globalAlpha = 1;
      });
    }
    g.shadowBlur = 0;
  };
  const rects = [];
  for (let i = 0; i < 8; i++) {
    neonText(H_WORDS[i], 0, i * 128, 512, 128, SIGN_COLORS[i], false);
    rects.push({ u0: 0, v0: 1 - (i + 1) / 8, u1: 0.5, v1: 1 - i / 8, color: SIGN_COLORS[i], vertical: false });
  }
  for (let i = 0; i < 8; i++) {
    const col = i % 4, row = Math.floor(i / 4);
    const ci = (i + 3) % 8;
    neonText(V_WORDS[i], 512 + col * 128, row * 512, 128, 512, SIGN_COLORS[ci], true);
    rects.push({ u0: 0.5 + col / 8, v0: 1 - (row + 1) / 2, u1: 0.5 + (col + 1) / 8, v1: 1 - row / 2, color: SIGN_COLORS[ci], vertical: true });
  }
  const t = tex(c, true, false);
  return { texture: t, rects };
}

// 遠景のスカイライン（シルエット + 小さな灯り）
export function makeSkylineTexture() {
  const W = 2048, H = 512;
  const [c, g] = canvas(W, H);
  const r = mulberry32(7);
  g.clearRect(0, 0, W, H);
  for (let layer = 0; layer < 2; layer++) {
    let x = 0;
    while (x < W) {
      const w = 20 + r() * 70, h = (layer === 0 ? 120 : 60) + r() * (layer === 0 ? 320 : 220);
      const shade = layer === 0 ? 16 : 26;
      g.fillStyle = `rgb(${shade},${shade - 4},${shade + 14})`;
      g.fillRect(x, H - h, w, h);
      for (let wy = H - h + 6; wy < H - 4; wy += 7) for (let wx = x + 3; wx < x + w - 3; wx += 6) {
        if (r() < 0.12) { g.fillStyle = r() < 0.7 ? 'rgba(255,200,140,0.8)' : 'rgba(150,210,255,0.8)'; g.fillRect(wx, wy, 2, 3); }
      }
      if (r() < 0.25) { g.fillStyle = '#ff2030'; g.fillRect(x + w / 2 - 1, H - h - 6, 3, 3); }
      x += w + (layer === 0 ? r() * 10 : 0);
    }
  }
  const t = tex(c, true, false);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
