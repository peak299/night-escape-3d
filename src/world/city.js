// 無限に続くネオン街。街区のバリエーションを先に作り、プレイヤー周辺に配置し直して使い回す。
// 同じバリエーションの街区は InstancedMesh でまとめて描く（バリエーション × 材質の数だけのドローコール）。
// 街路樹・駐車車両・信号などの小物は props.js（種類ごとに InstancedMesh 1 つ）。
import * as THREE from 'three';
import { BLOCK, BUILD_HALF, LOT_HALF, GRID_RADIUS, LAYER_GLOW } from '../config.js';
import { mulberry32, hash2 } from '../util.js';
import { makeFacadeTextures, makeRoadTextures, makeSignAtlas, WIN_U, WIN_V, FACADE_STYLES } from './textures.js';
import { makeAsphaltNormal, makeSidewalkTextures, makeAwningTexture, makeShopAtlas, makeParkingTexture, makeRoofTexture } from './detailTextures.js';
import { radialTexture } from '../vehicles/carModel.js';
import { Props } from './props.js';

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


const AWNING_COLS = [[0.55, 0.08, 0.08], [0.06, 0.26, 0.15], [0.08, 0.14, 0.38], [0.48, 0.3, 0.06], [0.3, 0.08, 0.32], [0.22, 0.22, 0.24]];

export class City {
  constructor(scene, reflection) {
    this.scene = scene;
    this.radius = GRID_RADIUS;
    this.lastKey = '';
    this.blinkTime = 0;
    this.time = 0;

    // ── 材質 ──
    this.mats = {};
    for (let s = 0; s < FACADE_STYLES; s++) {
      const t = makeFacadeTextures(s, 100 + s * 17);
      this.mats['facade' + s] = new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emissive, emissive: 0xffffff, emissiveIntensity: 0.95, roughnessMap: t.roughness, roughness: 1, metalness: 0.25, envMapIntensity: 1.1 });
    }
    const M = this.mats;
    M.roof = new THREE.MeshStandardMaterial({ map: makeRoofTexture(), roughness: 0.92 });
    M.cornice = new THREE.MeshStandardMaterial({ color: 0x34363d, roughness: 0.75, metalness: 0.2 });
    M.metal = new THREE.MeshStandardMaterial({ color: 0x2c2f36, roughness: 0.5, metalness: 0.7 });
    const swt = makeSidewalkTextures();
    swt.map.repeat.set(9.6, 9.6); swt.normal.repeat.set(9.6, 9.6);
    M.sidewalk = new THREE.MeshStandardMaterial({ map: swt.map, normalMap: swt.normal, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.5, metalness: 0.1 });
    M.curb = new THREE.MeshStandardMaterial({ color: 0x6a6a70, roughness: 0.6 });
    M.glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    const atlas = makeSignAtlas();
    this.signRects = atlas.rects;
    M.signs = new THREE.MeshBasicMaterial({ map: atlas.texture, color: new THREE.Color(1.9, 1.9, 1.9) });
    M.blade = new THREE.MeshBasicMaterial({ map: atlas.texture, color: new THREE.Color(1.9, 1.9, 1.9), side: THREE.DoubleSide }); // 壁から突き出す縦長の看板は両面
    const shop = makeShopAtlas();
    this.shopRects = shop.rects;
    M.shop = new THREE.MeshBasicMaterial({ map: shop.texture, color: new THREE.Color(1.6, 1.6, 1.6) });
    // 庇は店の明かりに下から照らされている想定で、明るさを固定（ライトの計算をしない）
    M.awning = new THREE.MeshBasicMaterial({ map: makeAwningTexture(), vertexColors: true, side: THREE.DoubleSide });
    const pk = makeParkingTexture();
    M.parking = new THREE.MeshStandardMaterial({ map: pk, roughness: 0.55, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -1 });
    M.decals = new THREE.MeshBasicMaterial({ map: radialTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.blinkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.1, 0.1) });
    M.blink = this.blinkMat;
    if (reflection) { reflection.patch(M.sidewalk, 0.35); reflection.patch(M.parking, 0.4); }

    // ── 地面（道路） ──
    const road = makeRoadTextures();
    const n = 3 * 2 + 4;
    road.map.repeat.set(n, n);
    road.roughness.repeat.set(n, n);
    const asphalt = makeAsphaltNormal();
    asphalt.repeat.set(n * 24, n * 24); // 1 枚 ≒ 2.7m（細かいざらつき）
    this.roadMat = new THREE.MeshStandardMaterial({ map: road.map, roughnessMap: road.roughness, normalMap: asphalt, normalScale: new THREE.Vector2(0.15, 0.15), roughness: 0.85, metalness: 0.15, envMapIntensity: 1.2 });
    if (reflection) reflection.patch(this.roadMat, 0.6);
    const gg = new THREE.PlaneGeometry(BLOCK * n, BLOCK * n);
    gg.rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(gg, this.roadMat);
    this.ground.receiveShadow = true;
    scene.add(this.ground);

    // ── 街区のバリエーション（InstancedMesh にする） ──
    const MAX = 49;
    this.variants = [];
    for (let i = 0; i < 18; i++) {
      const v = this.buildVariant(mulberry32(9001 + i * 31), i);
      v.meshes = v.parts.map((pt) => {
        const m = new THREE.InstancedMesh(pt.geo, this.mats[pt.mat], MAX);
        m.count = 0;
        m.castShadow = !!pt.cast;
        m.receiveShadow = !!pt.receive;
        if (pt.glow) m.layers.enable(LAYER_GLOW);
        if (pt.order) m.renderOrder = pt.order;
        scene.add(m);
        return m;
      });
      this.variants.push(v);
    }
    this.props = new Props(scene, this.blinkMat, MAX);
  }

  // 品質の切り替え：表示する街区の範囲（低 = 5×5、標準・高 = 7×7）と小物の細かさ
  setQuality(level) {
    this.radius = level === 'low' || level === 'min' ? 2 : 3;
    this.props.setDetail(level);
    this.lastKey = '';
  }

  buildVariant(rng, idx) {
    const styleA = idx % FACADE_STYLES, styleB = (idx * 7 + 3) % FACADE_STYLES;
    const B = {};
    const b = (k) => B[k] || (B[k] = new GeoBuilder());
    const props = [];
    const downtown = rng() < 0.4;
    const uOff = () => Math.floor(rng() * 8) * (WIN_U / 8);
    const lots = [];
    splitLots(rng, -BUILD_HALF, -BUILD_HALF, BUILD_HALF, BUILD_HALF, 0, lots);
    const gap = 0.6;
    let parkingDone = false;
    for (const [x0, z0, x1, z1] of lots) {
      const w = x1 - x0 - gap, d = z1 - z0 - gap;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const faces = [];
      if (x1 >= BUILD_HALF - 0.01) faces.push([1, 0]);
      if (x0 <= -BUILD_HALF + 0.01) faces.push([-1, 0]);
      if (z1 >= BUILD_HALF - 0.01) faces.push([0, 1]);
      if (z0 <= -BUILD_HALF + 0.01) faces.push([0, -1]);

      // ── 駐車場（ビルの代わりに、ガードレールで囲んだ平面の駐車場） ──
      if (!parkingDone && !downtown && faces.length && w > 11 && d > 11 && w * d < 520 && rng() < 0.3) {
        parkingDone = true;
        this.buildParking(b, props, rng, x0 + gap / 2, z0 + gap / 2, x1 - gap / 2, z1 - gap / 2, faces);
        continue;
      }

      const fac = b('facade' + (rng() < 0.35 ? styleB : styleA));
      let h = downtown ? 30 + rng() * 52 : 12 + rng() * 34;
      h = Math.round(h / 3.5) * 3.5;
      const side = (uo) => (len, hh) => [uo / WIN_U, 0, (uo + len) / WIN_U, hh / WIN_V];
      const shape = rng();
      let topH = h, topW = w, topD = d;
      if (shape < 0.22 && h > 20) {
        // 低層部（2 階分）の上に、ひと回り細い塔
        const ph = 7;
        fac.box(cx, 0, cz, w, ph, d, null, side(uOff()), false);
        b('cornice').box(cx, ph, cz, w + 0.3, 0.45, d + 0.3);
        topW = w * (0.62 + rng() * 0.2); topD = d * (0.62 + rng() * 0.2);
        const uo = uOff();
        fac.box(cx, ph, cz, topW, h - ph, topD, null, (len, hh) => [uo / WIN_U, 2 / 24, (uo + len) / WIN_U, 2 / 24 + hh / WIN_V], false);
      } else {
        fac.box(cx, 0, cz, w, h, d, null, side(uOff()), false);
      }
      b('roof').face([cx - topW / 2, h, cz + topD / 2], [topW, 0, 0], [0, 0, -topD], [0, 0, topW / 8, topD / 8]);
      // 屋上の縁（パラペット）と、壁の上端の帯
      const cor = b('cornice');
      cor.box(cx, h, cz + topD / 2 - 0.2, topW, 0.9, 0.4);
      cor.box(cx, h, cz - topD / 2 + 0.2, topW, 0.9, 0.4);
      cor.box(cx + topW / 2 - 0.2, h, cz, 0.4, 0.9, topD);
      cor.box(cx - topW / 2 + 0.2, h, cz, 0.4, 0.9, topD);
      if (rng() < 0.5) cor.box(cx, h - 1.2, cz, topW + 0.25, 0.35, topD + 0.25, null, null, false);
      // セットバック（上に小さい塔）
      if (h > 40 && rng() < 0.6) {
        const w2 = topW * (0.5 + rng() * 0.25), d2 = topD * (0.5 + rng() * 0.25), h2 = Math.round((8 + rng() * 22) / 3.5) * 3.5;
        const uo2 = uOff();
        fac.box(cx, h, cz, w2, h2, d2, null, (len, hh) => [uo2 / WIN_U, 7 / 24, (uo2 + len) / WIN_U, 7 / 24 + hh / WIN_V], false);
        b('roof').face([cx - w2 / 2, h + h2, cz + d2 / 2], [w2, 0, 0], [0, 0, -d2], [0, 0, w2 / 8, d2 / 8]);
        topH = h + h2; topW = w2; topD = d2;
        if (rng() < 0.6) b('glow').box(cx, topH - 0.5, cz, w2 + 0.12, 0.3, d2 + 0.12, NEON[Math.floor(rng() * NEON.length)], null, false);
      }
      // 屋上のネオンライン・縦のネオン帯
      if (rng() < 0.4) b('glow').box(cx, h + 0.95, cz, w + 0.1, 0.22, d + 0.1, NEON[Math.floor(rng() * NEON.length)], null, false);
      if (rng() < 0.3) {
        const sx = rng() < 0.5 ? -1 : 1;
        b('glow').box(cx + sx * (w / 2), 4, cz + d / 2, 0.25, h - 6, 0.25, NEON[Math.floor(rng() * NEON.length)], null, false);
      }
      // 屋上の設備：室外機・給水タンク・アンテナと赤い航空障害灯
      const nAC = Math.floor(rng() * 5);
      for (let k = 0; k < nAC; k++) props.push({ t: 'ac', x: cx + (rng() - 0.5) * topW * 0.6, y: topH, z: cz + (rng() - 0.5) * topD * 0.6, r: Math.floor(rng() * 2) * Math.PI / 2 });
      if (!downtown && rng() < 0.3) props.push({ t: 'tank', x: cx + (rng() - 0.5) * topW * 0.4, y: topH, z: cz + (rng() - 0.5) * topD * 0.4 });
      if (topH > 40 && rng() < 0.75) {
        const ah = 6 + rng() * 10;
        props.push({ t: 'antenna', x: cx, y: topH, z: cz, s: 1, sy: ah });
        props.push({ t: 'avlight', x: cx, y: topH + ah, z: cz });
        if (topH > 55) { props.push({ t: 'avlight', x: cx + topW / 2 - 0.5, y: topH + 1.2, z: cz + topD / 2 - 0.5 }); props.push({ t: 'avlight', x: cx - topW / 2 + 0.5, y: topH + 1.2, z: cz - topD / 2 + 0.5 }); }
      } else if (rng() < 0.4) {
        props.push({ t: 'avlight', x: cx + topW / 2 - 0.6, y: h + 1.2, z: cz + topD / 2 - 0.6 });
      }
      // ── 道路に面した側：看板・庇・店の小さな看板 ──
      for (const [nx, nz] of faces) {
        const along = nx !== 0 ? d : w;
        const fcx = cx + (nx * w) / 2, fcz = cz + (nz * d) / 2;
        const tx = -nz, tz = nx; // 面に沿った右方向
        // 1 階の庇と店名の看板（約 6.4m ごと＝店の窓 1 つぶん）
        const nShop = Math.floor(along / 6.4);
        for (let k = 0; k < nShop; k++) {
          if (rng() > 0.55) continue;
          const sw = 5.2, off = -along / 2 + 3.2 + k * 6.4;
          if (Math.abs(off) + sw / 2 > along / 2) continue;
          const col = AWNING_COLS[Math.floor(rng() * AWNING_COLS.length)];
          const ax = fcx + tx * (off - sw / 2), az = fcz + tz * (off - sw / 2);
          // 壁から 1.3m 張り出して少し下がる面と、前の垂れ
          b('awning').face([ax + nx * 1.3, 2.85, az + nz * 1.3], [tx * sw, 0, tz * sw], [-nx * 1.3, 0.45, -nz * 1.3], [0, 0, 1, 1], col);
          b('awning').face([ax + nx * 1.3, 2.55, az + nz * 1.3], [tx * sw, 0, tz * sw], [0, 0.3, 0], [0, 0.9, 1, 1], col);
          if (rng() < 0.8) {
            const rect = this.shopRects[Math.floor(rng() * this.shopRects.length)];
            const ssw = 4.2, ssh = ssw / 8;
            const sx0 = fcx + nx * 0.12 + tx * (off - ssw / 2), sz0 = fcz + nz * 0.12 + tz * (off - ssw / 2);
            // 道路側から読めるよう、右端から左へ向けて面を張る（u×v が外向きになる）
            b('shop').face([sx0 + tx * ssw, 3.42, sz0 + tz * ssw], [-tx * ssw, 0, -tz * ssw], [0, ssh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
            const lc = hexToRgb(rect.color).map((v) => v * 0.28);
            const px = fcx + nx * 2.2 + tx * off, pz = fcz + nz * 2.2 + tz * off;
            b('decals').face([px - 2.6, 0.27, pz + 2.6], [5.2, 0, 0], [0, 0, -5.2], [0, 0, 1, 1], lc);
          }
        }
        // 横長看板（2 階の高さ）
        if (rng() < 0.6 && along > 9) {
          const rect = this.signRects[Math.floor(rng() * 8)];
          const sw = Math.min(along - 2, 7 + rng() * 4), sh = sw / 4;
          const off = (rng() - 0.5) * (along - sw - 1);
          const ox = fcx + nx * 0.15 + tx * (off - sw / 2), oz = fcz + nz * 0.15 + tz * (off - sw / 2);
          const sy = 4.6 + rng() * 1.5;
          b('signs').face([ox + tx * sw, sy, oz + tz * sw], [-tx * sw, 0, -tz * sw], [0, sh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
          const col = hexToRgb(rect.color).map((v) => v * 0.55);
          const px = fcx + nx * 3 + tx * off, pz = fcz + nz * 3 + tz * off;
          b('decals').face([px - 4.5, 0.27, pz + 4.5], [9, 0, 0], [0, 0, -9], [0, 0, 1, 1], col);
        }
        // 縦長のブレード看板（壁から突き出す）
        if (rng() < 0.55 && h > 16) {
          const rect = this.signRects[8 + Math.floor(rng() * 8)];
          const bh = 7 + rng() * 5, bw = bh / 4;
          const off = (rng() - 0.5) * (along - 3);
          const bx = fcx + tx * off, bz = fcz + tz * off;
          const by = 6 + rng() * Math.max(1, h - bh - 9);
          b('blade').face([bx + nx * 0.2, by, bz + nz * 0.2], [nx * bw, 0, nz * bw], [0, bh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
          b('blade').face([bx + nx * (bw + 0.2) - tx * 0.05, by, bz + nz * (bw + 0.2) - tz * 0.05], [-nx * bw, 0, -nz * bw], [0, bh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
          b('glow').box(bx + nx * (bw / 2 + 0.2), by - 0.15, bz + nz * (bw / 2 + 0.2), nx ? bw : 0.12, 0.12, nz ? bw : 0.12, hexToRgb(rect.color), null, true);
        }
      }
    }

    // ── 歩道と縁石 ──
    b('sidewalk').box(0, 0, 0, LOT_HALF * 2, 0.25, LOT_HALF * 2);
    const ce = LOT_HALF - 0.17;
    b('curb').box(0, 0, ce, LOT_HALF * 2, 0.3, 0.34);
    b('curb').box(0, 0, -ce, LOT_HALF * 2, 0.3, 0.34);
    b('curb').box(ce, 0, 0, 0.34, 0.3, LOT_HALF * 2);
    b('curb').box(-ce, 0, 0, 0.34, 0.3, LOT_HALF * 2);
    // ── 街灯（光の円錐つき）・街路樹・ゴミ箱・消火栓 ──
    const lampCol = [3.2, 2.3, 1.2];
    const poolCol = [0.42, 0.3, 0.14];
    const E = LOT_HALF - 0.8;
    let hydrantSide = Math.floor(rng() * 4);
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([nx, nz], si) => {
      const tx = -nz, tz = nx;
      for (const t of [-11, 11]) {
        const px = nx * E + tx * t, pz = nz * E + tz * t;
        b('metal').box(px, 0.25, pz, 0.22, 7.2, 0.22);
        b('metal').box(px + nx * 1, 7.3, pz + nz * 1, nx ? 2.2 : 0.18, 0.16, nz ? 2.2 : 0.18);
        b('glow').box(px + nx * 1.9, 7.1, pz + nz * 1.9, nx ? 0.9 : 0.4, 0.14, nz ? 0.9 : 0.4, lampCol, null, false);
        props.push({ t: 'cone', x: px + nx * 1.9, y: 0.05, z: pz + nz * 1.9 });
        const qx = px + nx * 3.5, qz = pz + nz * 3.5;
        b('decals').face([qx - 7, 0.03, qz + 7], [14, 0, 0], [0, 0, -14], [0, 0, 1, 1], poolCol);
        if (rng() < 0.55) props.push({ t: 'bin', x: px + tx * 1.3 - nx * 0.3, y: 0.25, z: pz + tz * 1.3 - nz * 0.3 });
      }
      const TE = LOT_HALF - 1.5;
      for (const t of [-17, -5.5, 5.5, 17]) {
        if (rng() < 0.3) continue;
        props.push({ t: 'tree', x: nx * TE + tx * t, y: 0.25, z: nz * TE + tz * t, r: rng() * 6.28, s: 0.8 + rng() * 0.3 });
      }
      if (si === hydrantSide) props.push({ t: 'hydrant', x: nx * (LOT_HALF - 0.7) + tx * 7.5, y: 0.25, z: nz * (LOT_HALF - 0.7) + tz * 7.5 });
    });
    // ── 信号機（街区の 4 つの角。腕を道路の上へ伸ばす） ──
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const px = sx * (LOT_HALF - 0.6), pz = sz * (LOT_HALF - 0.6);
      const r = sx * sz > 0 ? sx * Math.PI / 2 : (sz > 0 ? 0 : Math.PI);
      props.push({ t: 'signal', x: px, y: 0.25, z: pz, r });
    }

    const parts = [];
    const add = (k, opts = {}) => { if (B[k] && !B[k].empty) parts.push({ geo: B[k].build(), mat: k, ...opts }); };
    add('sidewalk', { receive: true });
    add('curb', { receive: true });
    for (let s = 0; s < FACADE_STYLES; s++) add('facade' + s, { cast: true, receive: true });
    add('roof', { cast: true, receive: true });
    add('cornice', { cast: true, receive: true });
    add('metal', { cast: true });
    add('parking', { receive: true });
    add('awning', { cast: true });
    add('glow', { glow: true });
    add('signs', { glow: true });
    add('blade', { glow: true });
    add('shop', { glow: true });
    add('decals', { order: 2 });
    return { parts, props };
  }

  // 駐車場：区画線のある路面、止まっている車、ガードレール、照明
  buildParking(b, props, rng, x0, z0, x1, z1, faces) {
    const w = x1 - x0, d = z1 - z0;
    const alongX = w >= d; // 車を並べる向き（区画は長い辺に沿って並べる）
    const L = alongX ? w : d, D = alongX ? d : w;
    // 路面（区画線のテクスチャは 13m で繰り返し。手前と奥の 2 列）
    const P = b('parking');
    const u = alongX ? [1, 0, 0] : [0, 0, 1], vv = alongX ? [0, 0, 1] : [1, 0, 0];
    const o = alongX ? [x0, 0.27, z0] : [x0, 0.27, z0];
    // face の向きを上にそろえる（u×v が上を向くように）
    const up = (oo, uu, vvv, uv) => {
      const ny = uu[2] * vvv[0] - uu[0] * vvv[2];
      if (ny > 0) P.face(oo, uu, vvv, uv); else P.face([oo[0] + vvv[0], oo[1], oo[2] + vvv[2]], uu, [-vvv[0], 0, -vvv[2]], [uv[0], uv[3], uv[2], uv[1]]);
    };
    up(o, [u[0] * L, 0, u[2] * L], [vv[0] * D, 0, vv[2] * D], [0, 0, L / 13, D / 13]);
    const n = Math.floor((L - 1) / 2.6);
    const start = (L - n * 2.6) / 2;
    for (const row of D >= 12 ? [0, 1] : [0]) {
      const dz = row === 0 ? 2.7 : D - 2.7;
      for (let i = 0; i < n; i++) {
        if (rng() < 0.3) continue;
        const a = start + 1.3 + i * 2.6;
        const x = alongX ? x0 + a : x0 + dz, z = alongX ? z0 + dz : z0 + a;
        const r = (alongX ? 0 : Math.PI / 2) + (row ? Math.PI : 0) + (rng() - 0.5) * 0.06;
        props.push({ t: 'car', x, y: 0.27, z, r, c: Math.floor(rng() * 8) });
      }
    }
    // 道路側にガードレール（真ん中は入口として空ける）
    for (const [nx, nz] of faces) {
      const len = nx !== 0 ? d : w;
      const ex = nx !== 0 ? (nx > 0 ? x1 - 0.3 : x0 + 0.3) : 0, ez = nz !== 0 ? (nz > 0 ? z1 - 0.3 : z0 + 0.3) : 0;
      const segs = Math.floor(len / 4);
      for (let i = 0; i < segs; i++) {
        const t = -len / 2 + 2 + i * 4 + (len - segs * 4) / 2;
        if (Math.abs(t) < 3) continue; // 入口
        const x = nx !== 0 ? ex : (x0 + x1) / 2 + t, z = nz !== 0 ? ez : (z0 + z1) / 2 + t;
        props.push({ t: 'rail', x, y: 0.25, z, r: nx !== 0 ? 0 : Math.PI / 2 });
      }
    }
    // 照明（真ん中に 1 本）
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    b('metal').box(cx, 0.25, cz, 0.25, 8, 0.25);
    b('glow').box(cx, 8.1, cz, 1.4, 0.15, 0.5, [3, 2.6, 2], null, false);
    props.push({ t: 'cone', x: cx, y: 0.05, z: cz, s: 1.3, sy: 1.15 });
    b('decals').face([cx - 9, 0.3, cz + 9], [18, 0, 0], [0, 0, -18], [0, 0, 1, 1], [0.3, 0.27, 0.22]);
  }

  update(px, pz, dt) {
    this.blinkTime += dt;
    this.time += dt;
    const bl = (Math.sin(this.blinkTime * 3) > 0.2) ? 4 : 0.15;
    this.blinkMat.color.setRGB(bl, bl * 0.03, bl * 0.03);
    this.props.update(dt, this.time);

    const ci = Math.floor(px / BLOCK), cj = Math.floor(pz / BLOCK);
    const key = ci + ',' + cj + ',' + this.radius;
    if (key === this.lastKey) return;
    this.lastKey = key;
    // 周りの街区に、どのバリエーションをどの向きで置くか
    const R = this.radius;
    const per = this.variants.map(() => []);
    const slots = [];
    for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) {
      const i = ci + di, j = cj + dj;
      const h = hash2(i, j);
      const vi = h % this.variants.length;
      const slot = { x: (i + 0.5) * BLOCK, z: (j + 0.5) * BLOCK, rot: ((h >>> 8) % 4) * (Math.PI / 2), props: this.variants[vi].props };
      per[vi].push(slot);
      slots.push(slot);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    this.variants.forEach((v, vi) => {
      const list = per[vi];
      for (const m of v.meshes) {
        list.forEach((s, k) => m.setMatrixAt(k, m4.compose(pos.set(s.x, 0, s.z), q.setFromAxisAngle(up, s.rot), one)));
        m.count = list.length;
        m.instanceMatrix.needsUpdate = true;
        m.boundingSphere = null;
        if (m.count) m.computeBoundingSphere();
      }
    });
    this.props.rebuild(slots);
    this.ground.position.set(ci * BLOCK, 0, cj * BLOCK);
  }
}
