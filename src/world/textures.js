// Canvas 2D でテクスチャを生成する（外部画像不使用）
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

// 窓テクスチャ：8 列 x 24 階。1 列 = 3.2m、1 階 = 3.5m → 25.6m x 84m で 1 周期
// 色（map）・発光（emissive：明るい窓）・ざらつき（roughness：ガラスはツルツル、壁はザラザラ）の 3 枚を作る
export const WIN_U = 25.6;
export const WIN_V = 84;
export const FACADE_STYLES = 8;
export function makeFacadeTextures(style, seed) {
  const r = mulberry32(seed);
  const W = 512, H = 1024, cols = 8, rows = 24;
  const [c, g] = canvas(W, H);
  const [ce, ge] = canvas(W, H);
  const [cr, gr] = canvas(W, H);
  // 0 オフィス / 1 住宅（ベランダ） / 2 ガラス張り / 3 レンガ（ニューヨークの住宅） / 4 コンクリートの縦ルーバー / 5 古い雑居ビル
  // 6 アールデコの石のビル（縦の柱・金色の明かり） / 7 倉庫（波板・シャッター・明かりは少ない）
  const S = [
    { wall: '#1d2029', band: '#2a2f3c', glass: '#0b0e15', ww: 0.7, wh: 0.66, lit: 0.5, frame: '#3a4050' },
    { wall: '#2b2522', band: '#4a423c', glass: '#0d0f14', ww: 0.6, wh: 0.6, lit: 0.55, frame: '#5b534c', balcony: true },
    { wall: '#0f1a26', band: '#16263a', glass: '#0a1624', ww: 0.96, wh: 0.84, lit: 0.42, frame: '#24384f', curtain: true },
    { wall: '#4a2a20', band: '#6a4a3a', glass: '#0c0c10', ww: 0.5, wh: 0.55, lit: 0.55, frame: '#8a7060', brick: true },
    { wall: '#2f3236', band: '#3c4046', glass: '#0b0d11', ww: 0.62, wh: 0.72, lit: 0.45, frame: '#4c5157', fins: true },
    { wall: '#26231f', band: '#35302a', glass: '#0d0d0f', ww: 0.66, wh: 0.62, lit: 0.6, frame: '#4a433a', old: true },
    { wall: '#3a352e', band: '#4c463d', glass: '#0b0b0e', ww: 0.48, wh: 0.74, lit: 0.55, frame: '#7a6c58', deco: true },
    { wall: '#23272c', band: '#2c3137', glass: '#0a0c0f', ww: 0.42, wh: 0.3, lit: 0.1, frame: '#3a3f46', ware: true },
  ][style % FACADE_STYLES];
  g.fillStyle = S.wall; g.fillRect(0, 0, W, H);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  gr.fillStyle = 'rgb(220,220,220)'; gr.fillRect(0, 0, W, H);
  // 壁のざらつき・汚れ（細かいノイズと、雨だれの縦の筋）
  for (let i = 0; i < 9000; i++) {
    const v = r() < 0.5 ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${0.02 + r() * 0.03})`;
    g.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 3);
  }
  if (S.brick) {
    for (let y = 0; y < H; y += 6) for (let x = (y / 6) % 2 ? -8 : 0; x < W; x += 16) {
      const v = 55 + r() * 35;
      g.fillStyle = `rgb(${v + 50},${v * 0.52},${v * 0.38})`; g.fillRect(x, y, 15, 5);
    }
  }
  if (S.ware) {
    for (let x = 0; x < W; x += 6) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x, 0, 2, H); g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(x + 3, 0, 1, H); }
  }
  const cw = W / cols, rh = H / rows;
  const gold = ['#ffd38a', '#ffc46a', '#ffe2a8'];
  const warm = ['#ffd59a', '#ffc77a', '#ffe7c0', '#fff1d8', '#ffb877'];
  const cool = ['#9fd8ff', '#c6ecff', '#8cc4ff', '#e0f4ff'];
  const curtain = ['#ff9f7a', '#ffd27a', '#c7a2ff', '#9affc8', '#ff7ab8'];
  const neon = ['#ff5fd2', '#62f2ff', '#b28cff', '#ffcf5f'];
  for (let row = 0; row < rows; row++) {
    const y = H - (row + 1) * rh; // canvas の下が地上
    if (row === 0 && S.ware) {
      // 倉庫の 1 階：大きなシャッター（ほとんど閉まっている。少しだけ開いて中のオレンジの明かり）
      g.fillStyle = S.band; g.fillRect(0, y, W, rh);
      for (let col = 0; col < cols; col += 2) {
        const x = col * cw + 8, w = cw * 2 - 16;
        g.fillStyle = '#41454b'; g.fillRect(x, y + 6, w, rh - 6);
        g.fillStyle = 'rgba(0,0,0,0.4)'; for (let k = y + 8; k < y + rh; k += 3) g.fillRect(x, k, w, 1);
        gr.fillStyle = 'rgb(150,150,150)'; gr.fillRect(x, y + 6, w, rh - 6);
        if (r() < 0.25) { const oh = rh * (0.25 + r() * 0.3); ge.fillStyle = '#ff9a3a'; ge.globalAlpha = 0.8; ge.fillRect(x, y + rh - oh, w, oh); ge.globalAlpha = 1; g.fillStyle = '#2a1a0a'; g.fillRect(x, y + rh - oh, w, oh); }
        // 扉の上の小さな灯り
        ge.fillStyle = '#ffb060'; ge.fillRect(x + w / 2 - 4, y + 1, 8, 4);
      }
      continue;
    }
    if (S.ware && row % 3 !== 2) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, y, W, 3); continue; } // 倉庫は高い所に小さな窓が並ぶだけ
    if (row === 0) {
      // 1 階は店舗：大きなガラスと枠。半分以上は明るい
      g.fillStyle = S.band; g.fillRect(0, y, W, rh);
      for (let col = 0; col < cols; col += 2) {
        const x = col * cw + 5, w = cw * 2 - 10;
        g.fillStyle = '#07090d'; g.fillRect(x, y + 10, w, rh - 12);
        gr.fillStyle = 'rgb(25,25,25)'; gr.fillRect(x, y + 10, w, rh - 12);
        if (r() < 0.78) {
          const cc = r() < 0.7 ? warm[Math.floor(r() * warm.length)] : neon[Math.floor(r() * neon.length)];
          const gd = ge.createLinearGradient(0, y + 10, 0, y + rh);
          gd.addColorStop(0, cc); gd.addColorStop(1, 'rgba(0,0,0,0.6)');
          ge.globalAlpha = 0.5; ge.fillStyle = gd; ge.fillRect(x, y + 10, w, rh - 12); ge.globalAlpha = 1;
          // 店内の棚や人影っぽい暗い形
          ge.fillStyle = 'rgba(0,0,0,0.45)';
          for (let k = 0; k < 3; k++) ge.fillRect(x + r() * (w - 14), y + rh * (0.45 + r() * 0.2), 6 + r() * 10, rh * 0.5);
          g.globalAlpha = 0.3; g.fillStyle = cc; g.fillRect(x, y + 10, w, rh - 12); g.globalAlpha = 1;
        } else {
          // シャッター
          g.fillStyle = '#3a3c42'; g.fillRect(x, y + 10, w, rh - 12);
          g.fillStyle = 'rgba(0,0,0,0.35)'; for (let k = y + 12; k < y + rh; k += 4) g.fillRect(x, k, w, 1);
          gr.fillStyle = 'rgb(170,170,170)'; gr.fillRect(x, y + 10, w, rh - 12);
        }
        g.fillStyle = S.frame; g.fillRect(x + w / 2 - 1, y + 10, 2, rh - 12); g.fillRect(x, y + 8, w, 3);
      }
      continue;
    }
    // 階のライン（ベランダの手すり・スラブ）
    g.fillStyle = S.band; g.fillRect(0, y, W, S.balcony ? 9 : 5);
    if (S.balcony) { g.fillStyle = 'rgba(200,200,210,0.18)'; for (let x = 0; x < W; x += 4) g.fillRect(x, y - 10, 1, 10); g.fillRect(0, y - 11, W, 2); }
    const floorLit = r() < 0.62;
    const officeFloor = S.curtain && r() < 0.3; // ガラス張りのビルは、1 フロアまるごと明るいことがある
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const ww = cw * S.ww, wh = rh * S.wh;
      const wx = x + (cw - ww) / 2, wy = y + (S.balcony ? 12 : 8);
      g.fillStyle = S.glass; g.fillRect(wx, wy, ww, wh);
      gr.fillStyle = 'rgb(28,28,28)'; gr.fillRect(wx, wy, ww, wh);
      // 窓枠と、2 枚に分ける縦の桟
      g.fillStyle = S.frame;
      g.fillRect(wx - 2, wy - 2, ww + 4, 2); g.fillRect(wx - 2, wy + wh, ww + 4, 3);
      g.fillRect(wx - 2, wy, 2, wh); g.fillRect(wx + ww, wy, 2, wh);
      if (ww > 28) g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      const p = officeFloor ? 0.95 : floorLit ? S.lit : 0.1;
      if (r() < p) {
        let cc = officeFloor ? '#eef6ff' : S.deco ? gold[Math.floor(r() * gold.length)] : r() < 0.62 ? warm[Math.floor(r() * warm.length)] : cool[Math.floor(r() * cool.length)];
        if (!officeFloor && S.balcony && r() < 0.35) cc = curtain[Math.floor(r() * curtain.length)];
        const a = 0.5 + r() * 0.5;
        // 天井の照明で、窓の上ほど明るい（部屋の奥行きっぽく）
        const gd = ge.createLinearGradient(0, wy, 0, wy + wh);
        gd.addColorStop(0, cc); gd.addColorStop(1, 'rgba(20,14,10,1)');
        ge.globalAlpha = a; ge.fillStyle = gd; ge.fillRect(wx, wy, ww, wh);
        if (r() < 0.35) { ge.globalAlpha = a * 0.55; ge.fillStyle = '#000'; for (let k = 0; k < wh; k += 5) ge.fillRect(wx, wy + k, ww, 2); } // ブラインド
        else if (r() < 0.3) { ge.globalAlpha = 0.8; ge.fillStyle = '#000'; ge.fillRect(wx + ww * (0.3 + r() * 0.4), wy + wh * 0.3, ww * 0.12, wh * 0.7); } // 人影・家具
        if (r() < 0.06) { ge.globalAlpha = 0.9; ge.fillStyle = '#5a8cff'; ge.fillRect(wx + ww * 0.2, wy + wh * 0.35, ww * 0.25, wh * 0.3); } // テレビの青い光
        ge.globalAlpha = 1;
        g.globalAlpha = 0.3; g.fillStyle = cc; g.fillRect(wx, wy, ww, wh); g.globalAlpha = 1;
        gr.fillStyle = 'rgb(70,70,70)'; gr.fillRect(wx, wy, ww, wh);
      } else {
        // 暗い窓：空がうっすら映る
        const gd = g.createLinearGradient(0, wy, 0, wy + wh);
        gd.addColorStop(0, 'rgba(90,110,160,0.22)'); gd.addColorStop(1, 'rgba(90,110,160,0.02)');
        g.fillStyle = gd; g.fillRect(wx, wy, ww, wh);
      }
    }
    if (S.deco) {
      // アールデコ：窓の列の間に明るい石の柱、階の間に暗い飾りの板
      for (let col = 0; col <= cols; col++) { g.fillStyle = '#5a5246'; g.fillRect(col * cw - 6, y, 12, rh); g.fillStyle = 'rgba(255,240,210,0.08)'; g.fillRect(col * cw - 6, y, 3, rh); gr.fillStyle = 'rgb(200,200,200)'; gr.fillRect(col * cw - 6, y, 12, rh); }
      g.fillStyle = 'rgba(20,16,12,0.55)'; g.fillRect(0, y + rh - 6, W, 6);
    }
    if (S.fins) { for (let col = 0; col <= cols; col++) { g.fillStyle = '#3e4248'; g.fillRect(col * cw - 4, y, 8, rh); g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(col * cw + 4, y, 3, rh); gr.fillStyle = 'rgb(220,220,220)'; gr.fillRect(col * cw - 4, y, 8, rh); } }
  }
  // 雨だれの筋と、地面に近いほど暗くする（汚れ・陰り）
  for (let i = 0; i < (S.old ? 50 : 22); i++) {
    const x = r() * W, w = 2 + r() * 8, y0 = r() * H * 0.6, len = 60 + r() * 400;
    const gd = g.createLinearGradient(0, y0, 0, y0 + len);
    gd.addColorStop(0, 'rgba(0,0,0,0.25)'); gd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gd; g.fillRect(x, y0, w, len);
  }
  const ao = g.createLinearGradient(0, H - rh * 1.6, 0, H);
  ao.addColorStop(0, 'rgba(0,0,0,0)'); ao.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = ao; g.fillRect(0, H - rh * 1.6, W, rh * 1.6);
  return { map: tex(c), emissive: tex(ce), roughness: tex(cr, false) };
}

// ネオン看板アトラス（2048×1024）：左半分に横長 16 枚（512×128、2 列×8 段）、右半分に縦長 16 枚（128×512、8 列×2 段）
// 文字はすべて一般的な言葉（実在の店名・ロゴは使わない）。横長はニューヨーク風の英語、縦長は東京風の日本語が中心
export const SIGN_COLORS = ['#ff3fb4', '#3ff0ff', '#ffcf3f', '#9d6bff', '#4dff8a', '#ff5a3c', '#ff7ad9', '#58a8ff'];
const H_WORDS = ['HOTEL', 'RAMEN', 'NIGHT BAR', '24 HOURS', 'ARCADE', 'KARAOKE', 'GARAGE', 'NOODLES', 'DELI', 'PIZZA', 'DINER', 'JAZZ CLUB', 'THEATER', 'BODEGA', 'LIQUORS', 'SUSHI BAR'];
const V_WORDS = ['ラーメン', 'カラオケ', 'ホテル', '居酒屋', 'ゲーム', '夜食', 'BAR', 'CAFE', '焼鳥', '寿司', '喫茶', '酒場', '薬局', '麻雀', '書店', '銭湯'];
export const SIGN_H = 16, SIGN_V = 16;
export function makeSignAtlas() {
  const W = 2048, H = 1024;
  const [c, g] = canvas(W, H);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const neonText = (text, x, y, w, h, col, vertical) => {
    g.fillStyle = '#07060b'; g.fillRect(x + 4, y + 4, w - 8, h - 8);
    g.strokeStyle = col; g.lineWidth = 5; g.shadowColor = col; g.shadowBlur = 16;
    g.strokeRect(x + 12, y + 12, w - 24, h - 24);
    g.fillStyle = '#ffffff';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (!vertical) {
      let fs = Math.floor(h * 0.48);
      g.font = `bold ${fs}px "Arial Black", "Helvetica Neue", sans-serif`;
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
  for (let i = 0; i < SIGN_H; i++) {
    const col = Math.floor(i / 8), row = i % 8;
    const color = SIGN_COLORS[(i + col) % 8];
    neonText(H_WORDS[i], col * 512, row * 128, 512, 128, color, false);
    rects.push({ u0: col / 4, v0: 1 - (row + 1) / 8, u1: (col + 1) / 4, v1: 1 - row / 8, color, vertical: false });
  }
  for (let i = 0; i < SIGN_V; i++) {
    const col = i % 8, row = Math.floor(i / 8);
    const color = SIGN_COLORS[(i + 3 + row) % 8];
    neonText(V_WORDS[i], 1024 + col * 128, row * 512, 128, 512, color, true);
    rects.push({ u0: 0.5 + col / 16, v0: 1 - (row + 1) / 2, u1: 0.5 + (col + 1) / 16, v1: 1 - row / 2, color, vertical: true });
  }
  const t = tex(c, true, false);
  return { texture: t, rects };
}

// 遠景のスカイライン（シルエット + 小さな灯り）
export function makeSkylineTexture(seed = 7) {
  const W = 2048, H = 512;
  const [c, g] = canvas(W, H);
  const r = mulberry32(seed);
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
