// 無限に続くネオン街。街区のバリエーションを先に作り、プレイヤー周辺に配置し直して使い回す。
import * as THREE from 'three';
import { BLOCK, BUILD_HALF, LOT_HALF, GRID_RADIUS, LAYER_GLOW } from '../config.js';
import { mulberry32, hash2 } from '../util.js';
import { makeFacadeTextures, makeRoadTextures, makeSignAtlas, WIN_U, WIN_V } from './textures.js';
import { radialTexture } from '../vehicles/carModel.js';

// 位置・法線・UV・色を貯めて BufferGeometry を作るヘルパー
class GeoBuilder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; }
  // o: 原点, u: 右方向ベクトル, v: 上方向ベクトル（法線は u×v）
  face(o, u, v, uv = [0, 0, 1, 1], col = null) {
    const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    const P = [
      o, [o[0] + u[0], o[1] + u[1], o[2] + u[2]],
      [o[0] + u[0] + v[0], o[1] + u[1] + v[1], o[2] + u[2] + v[2]], [o[0] + v[0], o[1] + v[1], o[2] + v[2]],
    ];
    const T = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(...P[i]); this.n.push(nx / l, ny / l, nz / l); this.uv.push(...T[i]);
      if (col) this.c.push(col[0], col[1], col[2]);
    }
  }
  // 直方体（底面なし）。sideUV(w or d, h) で各面の UV を決める
  box(cx, y0, cz, w, h, d, col = null, sideUV = null, top = true) {
    const hw = w / 2, hd = d / 2, y1 = y0 + h;
    const uvf = (len) => (sideUV ? sideUV(len, h) : [0, 0, 1, 1]);
    this.face([cx + hw, y0, cz + hd], [0, 0, -d], [0, h, 0], uvf(d), col);
    this.face([cx - hw, y0, cz - hd], [0, 0, d], [0, h, 0], uvf(d), col);
    this.face([cx - hw, y0, cz + hd], [w, 0, 0], [0, h, 0], uvf(w), col);
    this.face([cx + hw, y0, cz - hd], [-w, 0, 0], [0, h, 0], uvf(w), col);
    if (top) this.face([cx - hw, y1, cz + hd], [w, 0, 0], [0, 0, -d], [0, 0, 1, 1], col);
  }
  get empty() { return this.p.length === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

const NEON = [[3, 0.3, 1.8], [0.3, 2.6, 3], [3, 1.8, 0.3], [1.8, 0.6, 3], [0.5, 3, 1.2]];
const hexToRgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

function splitLots(rng, x0, z0, x1, z1, depth, out) {
  const w = x1 - x0, d = z1 - z0;
  const canX = w > 22, canZ = d > 22;
  if (depth > 2 || (!canX && !canZ) || (depth > 0 && rng() < 0.25)) { out.push([x0, z0, x1, z1]); return; }
  const splitX = canX && (!canZ || w > d || rng() < 0.5);
  const t = 0.35 + rng() * 0.3;
  if (splitX) { const xm = x0 + w * t; splitLots(rng, x0, z0, xm, z1, depth + 1, out); splitLots(rng, xm, z0, x1, z1, depth + 1, out); }
  else { const zm = z0 + d * t; splitLots(rng, x0, z0, x1, zm, depth + 1, out); splitLots(rng, x0, zm, x1, z1, depth + 1, out); }
}

export class City {
  constructor(scene, reflection) {
    this.scene = scene;
    this.slots = new Map();
    this.lastKey = '';
    this.blinkTime = 0;

    // マテリアル
    this.facades = [0, 1, 2, 3].map((s) => {
      const t = makeFacadeTextures(s, 100 + s * 17);
      return new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emissive, emissive: 0xffffff, emissiveIntensity: 0.95, roughness: 0.7, metalness: 0.2 });
    });
    this.roofMat = new THREE.MeshStandardMaterial({ color: 0x1a1b20, roughness: 0.9 });
    this.metalMat = new THREE.MeshStandardMaterial({ color: 0x2c2f36, roughness: 0.5, metalness: 0.7 });
    this.sidewalkMat = new THREE.MeshStandardMaterial({ color: 0x3a3a40, roughness: 0.45, metalness: 0.1 });
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const atlas = makeSignAtlas();
    this.signRects = atlas.rects;
    this.signMat = new THREE.MeshBasicMaterial({ map: atlas.texture, color: new THREE.Color(1.9, 1.9, 1.9) });
    this.decalMat = new THREE.MeshBasicMaterial({ map: radialTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.blinkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.1, 0.1) });
    if (reflection) { reflection.patch(this.sidewalkMat, 0.35); }

    // 地面（道路）
    const road = makeRoadTextures();
    const n = GRID_RADIUS * 2 + 4;
    road.map.repeat.set(n, n);
    road.roughness.repeat.set(n, n);
    this.roadMat = new THREE.MeshStandardMaterial({ map: road.map, roughnessMap: road.roughness, roughness: 0.85, metalness: 0.15, envMapIntensity: 1.2 });
    if (reflection) reflection.patch(this.roadMat, 0.6);
    const gg = new THREE.PlaneGeometry(BLOCK * n, BLOCK * n);
    gg.rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(gg, this.roadMat);
    this.ground.receiveShadow = true;
    scene.add(this.ground);

    // 街区のバリエーション
    this.variants = [];
    for (let i = 0; i < 18; i++) this.variants.push(this.buildVariant(mulberry32(9001 + i * 31), i));
  }

  buildVariant(rng, idx) {
    const group = new THREE.Group();
    const style = idx % 4;
    const facade = new GeoBuilder(), roof = new GeoBuilder(), metal = new GeoBuilder();
    const glow = new GeoBuilder(), signs = new GeoBuilder(), decals = new GeoBuilder(), blink = new GeoBuilder();
    const downtown = rng() < 0.4;
    const uOff = () => Math.floor(rng() * 8) * (WIN_U / 8);
    const lots = [];
    splitLots(rng, -BUILD_HALF, -BUILD_HALF, BUILD_HALF, BUILD_HALF, 0, lots);
    const gap = 0.6;
    for (const [x0, z0, x1, z1] of lots) {
      const w = x1 - x0 - gap, d = z1 - z0 - gap;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      let h = downtown ? 30 + rng() * 52 : 12 + rng() * 34;
      h = Math.round(h / 3.5) * 3.5;
      const uo = uOff();
      const side = (len, hh) => [uo / WIN_U, 0, (uo + len) / WIN_U, hh / WIN_V];
      facade.box(cx, 0, cz, w, h, d, null, side, false);
      roof.face([cx - w / 2, h, cz + d / 2], [w, 0, 0], [0, 0, -d]);
      // 屋上の縁
      roof.box(cx, h, cz + d / 2 - 0.2, w, 0.8, 0.4, null, null);
      roof.box(cx, h, cz - d / 2 + 0.2, w, 0.8, 0.4, null, null);
      roof.box(cx + w / 2 - 0.2, h, cz, 0.4, 0.8, d, null, null);
      roof.box(cx - w / 2 + 0.2, h, cz, 0.4, 0.8, d, null, null);
      let topH = h;
      // セットバック（上に小さい塔）
      if (h > 40 && rng() < 0.6) {
        const w2 = w * (0.5 + rng() * 0.25), d2 = d * (0.5 + rng() * 0.25), h2 = Math.round((8 + rng() * 22) / 3.5) * 3.5;
        const uo2 = uOff();
        facade.box(cx, h, cz, w2, h2, d2, null, (len, hh) => [uo2 / WIN_U, 7 / 24, (uo2 + len) / WIN_U, 7 / 24 + hh / WIN_V], false);
        roof.face([cx - w2 / 2, h + h2, cz + d2 / 2], [w2, 0, 0], [0, 0, -d2]);
        topH = h + h2;
        if (rng() < 0.6) {
          const col = NEON[Math.floor(rng() * NEON.length)];
          glow.box(cx, h + h2 - 0.5, cz, w2 + 0.12, 0.3, d2 + 0.12, col, null, false);
        }
      }
      // 屋上のネオンライン
      if (rng() < 0.45) {
        const col = NEON[Math.floor(rng() * NEON.length)];
        glow.box(cx, h + 0.55, cz, w + 0.1, 0.25, d + 0.1, col, null, false);
      }
      // 縦のネオン帯
      if (rng() < 0.3) {
        const col = NEON[Math.floor(rng() * NEON.length)];
        const sx = rng() < 0.5 ? -1 : 1;
        glow.box(cx + sx * (w / 2), 4, cz + d / 2, 0.25, h - 6, 0.25, col, null, false);
      }
      // 屋上設備
      const nAC = Math.floor(rng() * 4);
      for (let k = 0; k < nAC; k++) {
        metal.box(cx + (rng() - 0.5) * w * 0.6, topH, cz + (rng() - 0.5) * d * 0.6, 1.5 + rng() * 2, 1 + rng() * 1.5, 1.5 + rng() * 2);
      }
      if (topH > 45 && rng() < 0.7) {
        const ah = 6 + rng() * 10;
        metal.box(cx, topH, cz, 0.3, ah, 0.3);
        blink.box(cx, topH + ah, cz, 0.7, 0.7, 0.7);
      } else if (rng() < 0.4) {
        blink.box(cx + w / 2 - 0.6, h + 0.8, cz + d / 2 - 0.6, 0.5, 0.5, 0.5);
      }
      // 看板（道路に面した面のみ）
      const faces = [];
      if (x1 >= BUILD_HALF - 0.01) faces.push([1, 0]);
      if (x0 <= -BUILD_HALF + 0.01) faces.push([-1, 0]);
      if (z1 >= BUILD_HALF - 0.01) faces.push([0, 1]);
      if (z0 <= -BUILD_HALF + 0.01) faces.push([0, -1]);
      for (const [nx, nz] of faces) {
        const along = nx !== 0 ? d : w;
        const fcx = cx + (nx * w) / 2, fcz = cz + (nz * d) / 2;
        const tx = -nz, tz = nx; // 面に沿った右方向
        // 横長看板（2 階の高さ）
        if (rng() < 0.7 && along > 9) {
          const rect = this.signRects[Math.floor(rng() * 8)];
          const sw = Math.min(along - 2, 7 + rng() * 4), sh = sw / 4;
          const off = (rng() - 0.5) * (along - sw - 1);
          const ox = fcx + nx * 0.15 + tx * (off - sw / 2), oz = fcz + nz * 0.15 + tz * (off - sw / 2);
          const sy = 4.2 + rng() * 1.5;
          signs.face([ox, sy, oz], [tx * sw, 0, tz * sw], [0, sh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
          const col = hexToRgb(rect.color).map((v) => v * 0.55);
          const px = fcx + nx * 3 + tx * off, pz = fcz + nz * 3 + tz * off;
          decals.face([px - 4.5, 0.27, pz + 4.5], [9, 0, 0], [0, 0, -9], [0, 0, 1, 1], col);
        }
        // 縦長のブレード看板（壁から突き出す）
        if (rng() < 0.55 && h > 16) {
          const rect = this.signRects[8 + Math.floor(rng() * 8)];
          const bh = 7 + rng() * 5, bw = bh / 4;
          const off = (rng() - 0.5) * (along - 3);
          const bx = fcx + tx * off, bz = fcz + tz * off;
          const by = 6 + rng() * Math.max(1, h - bh - 9);
          // 両面
          signs.face([bx + nx * 0.2, by, bz + nz * 0.2], [nx * bw, 0, nz * bw], [0, bh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
          signs.face([bx + nx * (bw + 0.2) - tx * 0.05, by, bz + nz * (bw + 0.2) - tz * 0.05], [-nx * bw, 0, -nz * bw], [0, bh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
          const col = hexToRgb(rect.color);
          glow.box(bx + nx * (bw / 2 + 0.2), by - 0.15, bz + nz * (bw / 2 + 0.2), nx ? bw : 0.12, 0.12, nz ? bw : 0.12, col, null, true);
        }
      }
    }

    // 歩道
    const sw = new GeoBuilder();
    sw.box(0, 0, 0, LOT_HALF * 2, 0.25, LOT_HALF * 2);
    // 街灯と信号
    const lampCol = [3.2, 2.3, 1.2];
    const poolCol = [0.42, 0.3, 0.14];
    const E = LOT_HALF - 0.8;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const tx = -nz, tz = nx;
      for (const t of [-11, 11]) {
        const px = nx * E + tx * t, pz = nz * E + tz * t;
        metal.box(px, 0.25, pz, 0.22, 7.2, 0.22);
        metal.box(px + nx * 1, 7.3, pz + nz * 1, nx ? 2.2 : 0.18, 0.16, nz ? 2.2 : 0.18);
        glow.box(px + nx * 1.9, 7.1, pz + nz * 1.9, nx ? 0.9 : 0.4, 0.14, nz ? 0.9 : 0.4, lampCol, null, false);
        const qx = px + nx * 3.5, qz = pz + nz * 3.5;
        decals.face([qx - 7, 0.03, qz + 7], [14, 0, 0], [0, 0, -14], [0, 0, 1, 1], poolCol);
      }
    }
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const px = sx * (LOT_HALF - 0.6), pz = sz * (LOT_HALF - 0.6);
      metal.box(px, 0.25, pz, 0.2, 4.6, 0.2);
      metal.box(px, 4.4, pz, 0.5, 1.4, 0.5);
      const state = Math.floor(rng() * 3);
      const cols = [[3, 0.15, 0.1], [3, 1.6, 0.1], [0.1, 3, 0.8]];
      glow.box(px, 4.5 + (2 - state) * 0.42, pz, 0.56, 0.3, 0.56, cols[state], null, false);
    }

    const add = (b, mat, opts = {}) => {
      if (b.empty) return;
      const m = new THREE.Mesh(b.build(), mat);
      m.castShadow = !!opts.cast;
      m.receiveShadow = !!opts.receive;
      if (opts.glow) m.layers.enable(LAYER_GLOW);
      if (opts.order) m.renderOrder = opts.order;
      group.add(m);
    };
    add(sw, this.sidewalkMat, { receive: true });
    add(facade, this.facades[style], { cast: true, receive: true });
    add(roof, this.roofMat, { cast: true, receive: true });
    add(metal, this.metalMat, { cast: true });
    add(glow, this.glowMat, { glow: true });
    add(signs, this.signMat, { glow: true });
    add(decals, this.decalMat, { order: 2 });
    add(blink, this.blinkMat, { glow: true });
    return group;
  }

  update(px, pz, dt) {
    this.blinkTime += dt;
    const b = (Math.sin(this.blinkTime * 3) > 0.2) ? 4 : 0.15;
    this.blinkMat.color.setRGB(b, b * 0.03, b * 0.03);

    const ci = Math.floor(px / BLOCK), cj = Math.floor(pz / BLOCK);
    const key = ci + ',' + cj;
    if (key === this.lastKey) return;
    this.lastKey = key;
    const needed = new Set();
    for (let di = -GRID_RADIUS; di <= GRID_RADIUS; di++) {
      for (let dj = -GRID_RADIUS; dj <= GRID_RADIUS; dj++) {
        const i = ci + di, j = cj + dj;
        const k = i + ',' + j;
        needed.add(k);
        if (!this.slots.has(k)) {
          const h = hash2(i, j);
          const g = this.variants[h % this.variants.length].clone();
          g.position.set((i + 0.5) * BLOCK, 0, (j + 0.5) * BLOCK);
          g.rotation.y = ((h >>> 8) % 4) * (Math.PI / 2);
          this.scene.add(g);
          this.slots.set(k, g);
        }
      }
    }
    for (const [k, g] of this.slots) {
      if (!needed.has(k)) { this.scene.remove(g); this.slots.delete(k); }
    }
    this.ground.position.set(ci * BLOCK, 0, cj * BLOCK);
  }
}
