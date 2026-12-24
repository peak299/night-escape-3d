// 東京とニューヨークが混ざった夜の町（1 段階目の作り直し、2026-12-18）
// 町の設計図（map.js）から、見た目のメッシュを作る。
//  ・町を 160m 四方の「チャンク」に分け、チャンク × 材質ごとに形をまとめて 1 回で描く（遠いチャンクは描かない）
//  ・街路樹・信号・自動販売機などの小物は props.js（種類ごとに InstancedMesh 1 つ。プレイヤーの近くだけ置く）
//  ・目印の塔は landmark.js、マンホールの蒸気は steam.js
// 地区ごとに、建物の高さ・外壁・窓の明かり・ネオンの量を変える（繁華街／東京地区／住宅地／倉庫街／埠頭）。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';
import { mulberry32, hash2, clamp } from '../util.js';
import { getMap, SIDEWALK, RING, LAND, PIERS, ALLEY_WIDTH, pointInPoly, districtAt } from './map.js';
import { HillGrid, HILL, RIVER, ELEV, WATER_Y } from './terrain.js';
import { RiverDrape, DeckDrape, heightHoles, addHeightGround, buildHeightView } from './heightView.js';
import { makeFacadeTextures, makeSignAtlas, WIN_U, WIN_V, FACADE_STYLES } from './textures.js';
import { makeAsphaltNormal, makeSidewalkTextures, makeAwningTexture, makeShopAtlas, makeParkingTexture, makeRoofTexture } from './detailTextures.js';
import { makeAsphaltTextures, makeManholeTexture, makeFireEscapeTexture, makeBillboardAtlas, makeWaterNormal, makePlazaTexture, makeCobbleTexture, makeGravelTexture } from './cityTextures.js';
import { buildAreas } from './areaView.js';
import { radialTexture } from '../vehicles/carModel.js';
import { Props } from './props.js';
import { createLandmark } from './landmark.js';
import { Steam } from './steam.js';

const CHUNK = 256;
const FLOOR = 3.5;
const pickCol = (r) => { const k = r(); const c = k < 0.6 ? [0.3, 0.17, 0.06] : k < 0.8 ? [0.06, 0.16, 0.2] : [0.2, 0.06, 0.14], m = 0.35 + r() * 0.65; return c.map((v) => v * m); }; // 地階の窓の明かり（弱め）
// 画質ごとの描く範囲（m）。霧（約 250m でほぼ見えない）の外は描かない
const VIEW = { high: 460, standard: 370, low: 290, min: 290 };
const PROP_R = { high: 270, standard: 220, low: 150, min: 150 };
const STEAM_N = { high: 16, standard: 7, low: 0, min: 0 };

// 位置・法線・UV・色を貯めて BufferGeometry を作るヘルパー
// 材質をまとめて描画回数を減らすため、curCol（色を指定しなかった面の色）と uvMap（テクスチャの一部への付け替え）を持てる
class GeoBuilder {
  // dy：これから足す形をまるごと持ち上げる高さ。drape：HillGrid を入れると、形を升目で切って丘の面に沿わせる（0 と null なら今までどおり）
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.curCol = null; this.uvMap = null; this.dy = 0; this.drape = null; }
  // 丘に沿わせた三角形：升目で切り、各点に地面の高さを足す。上を向いた面は、なめらかな坂の法線にする
  drapeTri(P, T, n, col) {
    const D = this.drape, up = n[1] > 0.9;
    D.split([0, 1, 2].map((i) => [P[i][0], P[i][1], P[i][2], T[i][0], T[i][1]]), (q) => {
      const v = q.map((a) => {
        let N = n;
        if (up) { const [gx, gz] = D.grad(a[0], a[2]), l = Math.hypot(gx, 1, gz); N = [-gx / l, 1 / l, -gz / l]; }
        return [a[0], a[1] + D.y(a[0], a[2]), a[2], a[3], a[4], N];
      });
      for (let i = 1; i + 1 < v.length; i++) for (const a of [v[0], v[i], v[i + 1]]) {
        this.p.push(a[0], a[1], a[2]); this.n.push(a[5][0], a[5][1], a[5][2]); this.uv.push(a[3], a[4]);
        if (col) this.c.push(col[0], col[1], col[2]);
      }
    });
  }
  // o: 原点, u: 右方向, v: 上方向（法線は u×v）
  face(o, u, v, uv = [0, 0, 1, 1], col = null) {
    if (!col) col = this.curCol;
    if (this.uvMap) uv = this.uvMap(uv);
    const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    const P = [o, [o[0] + u[0], o[1] + u[1], o[2] + u[2]], [o[0] + u[0] + v[0], o[1] + u[1] + v[1], o[2] + u[2] + v[2]], [o[0] + v[0], o[1] + v[1], o[2] + v[2]]];
    const T = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    if (this.drape) {
      const N = [nx / l, ny / l, nz / l];
      this.drapeTri([P[0], P[1], P[2]], [T[0], T[1], T[2]], N, col); this.drapeTri([P[0], P[2], P[3]], [T[0], T[2], T[3]], N, col);
      return;
    }
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(P[i][0], P[i][1] + this.dy, P[i][2]); this.n.push(nx / l, ny / l, nz / l); this.uv.push(T[i][0], T[i][1]);
      if (col) this.c.push(col[0], col[1], col[2]);
    }
  }
  tri(a, b, c, ua, ub, uc, col = null) {
    if (!col) col = this.curCol;
    if (this.uvMap) [ua, ub, uc] = [ua, ub, uc].map((t) => this.uvMap([t[0], t[1], t[0], t[1]]));
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    if (this.drape) { this.drapeTri([a, b, c], [ua, ub, uc], [nx / l, ny / l, nz / l], col); return; }
    for (const [p, t] of [[a, ua], [b, ub], [c, uc]]) { this.p.push(p[0], p[1] + this.dy, p[2]); this.n.push(nx / l, ny / l, nz / l); this.uv.push(t[0], t[1]); if (col) this.c.push(col[0], col[1], col[2]); }
  }
  // 直方体（底面なし）
  box(cx, y0, cz, w, h, d, col = null, sideUV = null, top = true) {
    const hw = w / 2, hd = d / 2, y1 = y0 + h;
    const uvf = (len) => (sideUV ? sideUV(len, h) : [0, 0, 1, 1]);
    this.face([cx + hw, y0, cz + hd], [0, 0, -d], [0, h, 0], uvf(d), col);
    this.face([cx - hw, y0, cz - hd], [0, 0, d], [0, h, 0], uvf(d), col);
    this.face([cx - hw, y0, cz + hd], [w, 0, 0], [0, h, 0], uvf(w), col);
    this.face([cx + hw, y0, cz - hd], [-w, 0, 0], [0, h, 0], uvf(w), col);
    if (top) this.face([cx - hw, y1, cz + hd], [w, 0, 0], [0, 0, -d], [0, 0, 1, 1], col);
  }
  // 向きのある直方体（中心 x,z、向き：長さ方向 (dx,dz)）
  obox(cx, y0, cz, len, h, wid, dx, dz, col = null) {
    const lx = -dz, lz = dx; // 横方向
    const a = [cx - dx * len / 2 - lx * wid / 2, cz - dz * len / 2 - lz * wid / 2];
    const poly = [a, [a[0] + dx * len, a[1] + dz * len], [a[0] + dx * len + lx * wid, a[1] + dz * len + lz * wid], [a[0] + lx * wid, a[1] + lz * wid]];
    this.prism(poly, y0, y0 + h, col);
  }
  // 多角形の上面（法線は上）
  polyTop(poly, y, uvScale = 1, col = null) {
    const pts = poly.map((p) => new THREE.Vector2(p[0], p[1]));
    const tris = THREE.ShapeUtils.triangulateShape(pts, []);
    for (const [i, j, k] of tris) {
      let a = poly[i], b = poly[j], c = poly[k];
      // 上から見て表になる向き（(b-a)×(c-a) の y が正）にそろえる
      if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) [b, c] = [c, b];
      this.tri([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [a[0] / uvScale, a[1] / uvScale], [b[0] / uvScale, b[1] / uvScale], [c[0] / uvScale, c[1] / uvScale], col);
    }
  }
  // 多角形を縦に押し出した壁（外向き）。vMap(y) でテクスチャの v を決める
  walls(poly, y0, y1, uOff = 0, uScale = 1, vScale = 1, vOff = 0, col = null) {
    let U = uOff;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.01) continue;
      // b から a へ向けて u を張ると、外から見て左→右に読める
      this.face([b[0], y0, b[1]], [a[0] - b[0], 0, a[1] - b[1]], [0, y1 - y0, 0], [(U - L) * uScale, vOff, U * uScale, vOff + (y1 - y0) * vScale], col);
      U -= L;
    }
  }
  prism(poly, y0, y1, col = null) { this.walls(poly, y0, y1, 0, 1, 1, 0, col); this.polyTop(poly, y1, 1, col); }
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

const NEON = [[3, 0.3, 1.8], [0.3, 2.6, 3], [3, 1.8, 0.3], [1.8, 0.6, 3], [0.5, 3, 1.2], [3, 0.25, 0.4]];
const hexToRgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const AWNING_COLS = [[0.55, 0.08, 0.08], [0.06, 0.26, 0.15], [0.08, 0.14, 0.38], [0.48, 0.3, 0.06], [0.3, 0.08, 0.32], [0.22, 0.22, 0.24]];
const LAMP_COL = { downtown: [2.6, 2.8, 3.2], tokyo: [3.2, 2.3, 1.2], residential: [3.2, 2.1, 1.0], warehouse: [3.4, 1.5, 0.4], harbor: [3.4, 1.5, 0.4] };
// 材質ごとの設定：glow = 路面に映る、cast/receive = 影、order = 描く順、low = 「低」でも描くか
const MAT_OPTS = {
  sidewalk: { receive: true }, roof: { cast: true, receive: true }, plain: { cast: true, receive: true }, parking: { receive: true },
  lit: { glow: true }, decals: { order: 2 }, mark: {}, manhole: {}, grass: { receive: true }, wire: { noLow: true }, fire: { noLow: true },
  cobble: { receive: true }, gravel: { receive: true }, pond: {},
  deco: { glow: true, noLow: true, highOnly: true }, // 噴水の水柱など：「高」だけ
};
// 丘の面に沿わせる材質（地面に敷く物）。ほかの材質は、形を保ったまま足元の高さへ持ち上げる
const DRAPE = new Set(['sidewalk', 'curb', 'mark', 'decals', 'manhole', 'parking', 'grass', 'hedge', 'cobble', 'gravel', 'asphalt']);
const ON_BRIDGE = new Set(['mark', 'decals', 'manhole']);
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
// まとめた材質の中での色とテクスチャの場所（lit のテクスチャ：上半分 0.5〜1 が看板、0.25〜0.5 の帯に店の看板・ビジョン・庇）
const ALIAS = {
  cornice: { to: 'plain', col: lin(0x34363d) }, metal: { to: 'plain', col: lin(0x2c2f36) }, curb: { to: 'plain', col: lin(0x6a6a70) },
  plinth: { to: 'plain', col: [0.075, 0.065, 0.06] }, // 坂の途中の建物の土台
  seawall: { to: 'plain', col: lin(0x3a3c42) }, paint: { to: 'plain', col: [0.5, 0.5, 0.5] }, tile: { to: 'plain', col: [0.13, 0.15, 0.2] },
  hedge: { to: 'plain', col: lin(0x1c3320) }, asphalt: { to: 'plain', col: lin(0x1b1c21) },
  signs: { to: 'lit', col: [1.9, 1.9, 1.9], uv: (u) => [u[0], 0.5 + 0.5 * u[1], u[2], 0.5 + 0.5 * u[3]] },
  blade: { to: 'lit', col: [1.9, 1.9, 1.9], uv: (u) => [u[0], 0.5 + 0.5 * u[1], u[2], 0.5 + 0.5 * u[3]] },
  shop: { to: 'lit', col: [1.6, 1.6, 1.6], uv: (u) => [u[0] * 0.25, 0.25 + 0.25 * u[1], u[2] * 0.25, 0.25 + 0.25 * u[3]] },
  screen: { to: 'lit', col: [1.5, 1.5, 1.5], uv: (u) => [0.25 + u[0] * 0.5, 0.25 + 0.25 * u[1], 0.25 + u[2] * 0.5, 0.25 + 0.25 * u[3]] },
  awning: { to: 'lit', col: [0.5, 0.5, 0.5], uv: (u) => [0.75 + u[0] * 0.25, 0.4375 + 0.0625 * u[1], 0.75 + u[2] * 0.25, 0.4375 + 0.0625 * u[3]] },
  glow: { to: 'lit', col: [2, 2, 2], uv: () => [0.7578, 0.3926, 0.7734, 0.4082] },
};

export class City {
  constructor(scene, reflection) {
    this.scene = scene;
    this.map = getMap();
    this.quality = 'standard';
    this.time = 0;
    this.blinkTime = 0;
    this.lastProps = { x: 1e9, z: 1e9 };
    this.visT = 99;

    // ── 材質 ──
    const M = (this.mats = {});
    for (let s = 0; s < FACADE_STYLES; s++) {
      const t = makeFacadeTextures(s, 100 + s * 17);
      M['facade' + s] = new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emissive, emissive: 0xffffff, emissiveIntensity: s === 7 ? 0.8 : 0.95, roughnessMap: t.roughness, roughness: 1, metalness: 0.25, envMapIntensity: 1.1 });
      MAT_OPTS['facade' + s] = { cast: true, receive: true };
    }
    M.roof = new THREE.MeshStandardMaterial({ map: makeRoofTexture(), roughness: 0.92 });
    const swt = makeSidewalkTextures();
    M.sidewalk = new THREE.MeshStandardMaterial({ map: swt.map, normalMap: swt.normal, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.5, metalness: 0.1 });
    // 光る物のテクスチャを 1 枚（2048×2048）にまとめる：上半分＝ネオン看板、下＝店の看板・大型ビジョン・庇・白い点（ネオンの帯用）
    const atlas = makeSignAtlas(), shop = makeShopAtlas(), ads = makeBillboardAtlas();
    const lc = document.createElement('canvas'); lc.width = 2048; lc.height = 2048;
    const lg = lc.getContext('2d');
    lg.fillStyle = '#000'; lg.fillRect(0, 0, 2048, 2048);
    lg.drawImage(atlas.texture.image, 0, 0);
    lg.drawImage(shop.texture.image, 0, 1024);
    lg.drawImage(ads.texture.image, 512, 1024);
    lg.drawImage(makeAwningTexture().image, 1536, 1024, 512, 128);
    lg.fillStyle = '#fff'; lg.fillRect(1544, 1208, 48, 48);
    atlas.texture.dispose(); shop.texture.dispose(); ads.texture.dispose();
    const litTex = new THREE.CanvasTexture(lc);
    litTex.colorSpace = THREE.SRGBColorSpace; litTex.anisotropy = 8;
    this.hSigns = atlas.rects.filter((r) => !r.vertical);
    this.vSigns = atlas.rects.filter((r) => r.vertical);
    this.shopRects = shop.rects;
    this.adRects = ads.rects;
    M.lit = new THREE.MeshBasicMaterial({ map: litTex, vertexColors: true, side: THREE.DoubleSide });
    M.plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.3, side: THREE.DoubleSide });
    M.parking = new THREE.MeshStandardMaterial({ map: makeParkingTexture(), roughness: 0.55, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -1 });
    M.decals = new THREE.MeshBasicMaterial({ map: radialTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }); // 路面の線（-2）より手前に：後ろだと、光の溜まりの中で線だけが黒く残る
    M.mark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    M.manhole = new THREE.MeshStandardMaterial({ map: makeManholeTexture(), alphaTest: 0.5, roughness: 0.35, metalness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const grass = makePlazaTexture();
    M.grass = new THREE.MeshStandardMaterial({ map: grass, roughness: 0.9 });
    M.wire = new THREE.MeshBasicMaterial({ color: 0x34323e, side: THREE.DoubleSide }); // 真っ黒だと夜空にまぎれるので、街の明かりで少し照らされた色
    const fe = makeFireEscapeTexture();
    M.fire = new THREE.MeshStandardMaterial({ map: fe, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.4, emissive: 0x16110e });
    // 石畳・砂利（広場・市場・神社・空き地）：頂点カラーで色を変えて、同じ絵を使い回す
    const cob = makeCobbleTexture(), grv = makeGravelTexture();
    M.cobble = new THREE.MeshStandardMaterial({ map: cob.map, roughnessMap: cob.roughness, vertexColors: true, roughness: 1, metalness: 0.05 });
    M.gravel = new THREE.MeshStandardMaterial({ map: grv.map, roughnessMap: grv.roughness, vertexColors: true, roughness: 1, metalness: 0.02 });
    // 噴水の水柱・水しぶき（足し算で光る。「高」だけ）
    M.deco = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    this.blinkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.1, 0.1) });
    if (reflection) { reflection.patch(M.sidewalk, 0.35); reflection.patch(M.parking, 0.4); reflection.patch(M.cobble, 0.35); reflection.patch(M.gravel, 0.15); }

    // ── 地面（陸と桟橋のアスファルト）と海 ──
    const road = makeAsphaltTextures();
    const asphalt = makeAsphaltNormal();
    asphalt.repeat.set(1280 / 2.7, 1280 / 2.7);
    road.map.repeat.set(32, 32); road.roughness.repeat.set(32, 32);
    this.roadMat = new THREE.MeshStandardMaterial({ map: road.map, roughnessMap: road.roughness, normalMap: asphalt, normalScale: new THREE.Vector2(0.15, 0.15), roughness: 0.85, metalness: 0.15, envMapIntensity: 1.2 });
    if (reflection) reflection.patch(this.roadMat, 0.6, { puddles: true });
    this.T = this.map.terrain;
    this.hill = this.T.f.hill ? new HillGrid(this.T) : null;
    this.river = this.T.f.river ? new RiverDrape(this.T) : null;
    this.deck = this.T.f.elevated ? new DeckDrape(this.T) : null;
    this.noDrape = false; // true の間、B() は丘や橋に沿わせない（heightView.js が高さを自分で書くとき）
    this.baseY = null; // 数を入れると、B() と prop() がその高さに持ち上げる（建物 1 棟ぶんなど）
    const G = new GeoBuilder();
    this.buildGround(G);
    this.ground = new THREE.Mesh(G.build(), this.roadMat);
    this.ground.receiveShadow = true;
    scene.add(this.ground);
    const wn = makeWaterNormal();
    wn.repeat.set(120, 120);
    this.waterMat = new THREE.MeshStandardMaterial({ color: 0x060a14, roughness: 0.24, metalness: 0.6, normalMap: wn, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 1.2 });
    if (reflection) reflection.patch(this.waterMat, 0.9, { water: true });
    M.pond = this.waterMat; // 池・噴水・水たまりは海と同じ水の材質
    const water = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), this.waterMat);
    water.position.y = this.T.f.river ? WATER_Y : -1.3;
    scene.add(water);
    this.water = water;

    // ── 町の形を作る（チャンクごと）──
    this.chunks = new Map();
    this.propList = [];
    this.manholes = [];
    const t0 = performance.now();
    this.buildBlocks();
    this.buildLots();
    this.buildStreets();
    this.buildHarbor();
    this.buildShore();
    buildAreas(this);
    buildHeightView(this);
    this.finishChunks();
    this.buildMs = Math.round(performance.now() - t0);

    // 小物（種類ごとの数で InstancedMesh を作る）
    this.props = new Props(scene, this.blinkMat);
    const caps = {};
    for (const p of this.propList) { caps[p.t] = (caps[p.t] || 0) + 1; if (p.t === 'signal') caps.lamp = (caps.lamp || 0) + 6; if (p.t === 'vending') caps.vendlight = (caps.vendlight || 0) + 1; if (['tree', 'bin', 'hydrant', 'vending', 'car', 'ptree', 'stall'].includes(p.t)) caps.shadow = (caps.shadow || 0) + 1; if (p.t === 'ptree') caps.ptrunk = (caps.ptrunk || 0) + 1; if (p.t === 'slantern') caps.lamp = (caps.lamp || 0) + 2; }
    for (const k of Object.keys(caps)) caps[k] = Math.min(caps[k], 4000);
    this.props.setItems(this.propList, caps);
    // 小物を探しやすいよう、64m のマスに分けておく
    this.propGrid = new Map();
    for (const p of this.propList) { const k = Math.floor(p.x / 64) * 4096 + Math.floor(p.z / 64); let l = this.propGrid.get(k); if (!l) this.propGrid.set(k, (l = [])); l.push(p); }

    this.steam = new Steam(scene, 16);
    this.landmark = createLandmark();
    scene.add(this.landmark);
  }

  // ── 地面のメッシュ：高さのある四角（丘・川・高架の坂道）をくりぬいた平地 ＋ 丘の升目 ──
  // すべて同じアスファルトの材質なので、1 回で描ける
  buildGround(G) {
    const uvs = 1280, T = this.T;
    const rect = (x0, z0, x1, z1, y = 0) => G.face([x0, y, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], [(x0 + 640) / uvs, (z1 + 640) / uvs, (x1 + 640) / uvs, (z0 + 640) / uvs]);
    const holes = [];
    if (T.f.hill) holes.push([HILL.x0, HILL.z0, HILL.x1, HILL.z1]);
    holes.push(...heightHoles(T));
    const cut = (r, hs) => {
      const h = hs.find((q) => q[0] < r[2] && q[2] > r[0] && q[1] < r[3] && q[3] > r[1]);
      if (!h) { rect(...r); return; }
      const rest = hs.filter((q) => q !== h), [x0, z0, x1, z1] = r, hz0 = Math.max(z0, h[1]), hz1 = Math.min(z1, h[3]);
      if (h[1] > z0) cut([x0, z0, x1, h[1]], rest);
      if (h[3] < z1) cut([x0, h[3], x1, z1], rest);
      if (h[0] > x0) cut([x0, hz0, h[0], hz1], rest);
      if (h[2] < x1) cut([h[2], hz0, x1, hz1], rest);
    };
    cut([LAND.x0, LAND.z0, LAND.x1, LAND.z1], holes);
    for (const p of PIERS) rect(p.x0, p.z0, p.x1, p.z1);
    // 継ぎ目に髪の毛ほどのすき間が見えないよう、くりぬいた縁の下に細い帯を敷く
    for (const [x0, z0, x1, z1] of T.f.hill ? holes.slice(0, 1) : []) { rect(x0 - 1, z0 - 1, x1 + 1, z0 + 0.3, -0.03); rect(x0 - 1, z1 - 0.3, x1 + 1, z1 + 1, -0.03); rect(x0 - 1, z0, x0 + 0.3, z1, -0.03); rect(x1 - 0.3, z0, x1 + 1, z1, -0.03); }
    if (this.hill) {
      const { xs, zs, h } = this.hill;
      const V = (i, j) => { const x = xs[i], z = zs[j], [gx, gz] = this.hill.grad(x, z), l = Math.hypot(gx, 1, gz); return [x, h[i][j], z, -gx / l, 1 / l, -gz / l]; };
      const put = (v) => { G.p.push(v[0], v[1], v[2]); G.n.push(v[3], v[4], v[5]); G.uv.push((v[0] + 640) / uvs, (v[2] + 640) / uvs); };
      for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
        const mx = (xs[i] + xs[i + 1]) / 2, mz = (zs[j] + zs[j + 1]) / 2;
        if (T.inCut(mx, mz)) { rect(xs[i], zs[j], xs[i + 1], zs[j + 1]); continue; } // トンネル前後の切り通しの床
        const a = V(i, j), b = V(i + 1, j), c = V(i, j + 1), d = V(i + 1, j + 1);
        for (const v of [a, d, b, a, c, d]) put(v);
      }
    }
    addHeightGround(G, T);
  }
  // 地面の見た目の高さ（小物・建物の足元）。川の上は橋の面
  hy(x, z) {
    if (this.hill && x > HILL.x0 && x < HILL.x1 && z > HILL.z0 && z < HILL.z1) return this.hill.y(x, z);
    return this.river ? this.river.y(x, z) : 0;
  }

  // チャンクごと・材質ごとの GeoBuilder。
  // 色だけ違う材質（コーニス・金属・縁石・岸壁・塗装・瓦・生け垣）は 'plain'（頂点カラー）に、
  // 光る物（看板・店の看板・大型ビジョン・ネオン・庇）は 1 枚のテクスチャにまとめた 'lit' に入れる（描画回数を減らす）
  B(x, z, mat, drape = false) {
    const ci = Math.floor(x / CHUNK), cj = Math.floor(z / CHUNK), key = ci * 4096 + cj;
    let ch = this.chunks.get(key);
    if (!ch) { ch = { ci, cj, x: (ci + 0.5) * CHUNK, z: (cj + 0.5) * CHUNK, b: {}, meshes: [] }; this.chunks.set(key, ch); }
    const al = ALIAS[mat];
    const k = al ? al.to : mat;
    const g = ch.b[k] || (ch.b[k] = new GeoBuilder());
    g.curCol = al ? al.col : null;
    g.uvMap = al ? al.uv || null : null;
    // 丘の上：敷く物は面に沿わせ、立つ物は足元の高さへ持ち上げる
    // 川の近くの敷き物は橋の面に沿わせる（路面の線・光の溜まり・マンホールだけ）
    g.drape = null;
    if (!this.noDrape && (this.baseY === null || DRAPE.has(mat))) {
      if (this.hill && (DRAPE.has(mat) || drape) && this.hill.over(x - 130, z - 130, x + 130, z + 130)) g.drape = this.hill;
      else if (this.river && ON_BRIDGE.has(mat) && this.river.over(x - 40, z - 40, x + 40, z + 40)) g.drape = this.river;
    }
    g.dy = g.drape ? 0 : this.baseY !== null ? this.baseY : this.hy(x, z);
    return g;
  }
  prop(t, x, y, z, o = {}) { this.propList.push({ t, x, y: y + (this.baseY !== null ? this.baseY : this.hy(x, z)), z, ...o }); }

  // ── 歩道の板と縁石 ──
  buildBlocks() {
    // 外周の歩道のように長い帯は、チャンクの線で切って入れる（まるごと 1 つのチャンクに入れると、そのチャンクが遠い町の角では描かれない）
    const list = [];
    for (const b of this.map.blocks) {
      const xs = b.poly.map((p) => p[0]), zs = b.poly.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
      if (b.poly.length !== 4 || Math.max(x1 - x0, z1 - z0) < CHUNK * 2 || Math.min(x1 - x0, z1 - z0) > 20) { list.push(b); continue; }
      const alongX = x1 - x0 > z1 - z0, [a0, a1] = alongX ? [x0, x1] : [z0, z1];
      const cuts = [a0]; for (let k = Math.floor(a0 / CHUNK) + 1; k * CHUNK < a1; k++) cuts.push(k * CHUNK); cuts.push(a1);
      const at = (v, s) => clamp(v, s[0], s[1]); // 長さの向きの座標だけを、切った範囲に収める
      for (let k = 0; k + 1 < cuts.length; k++) list.push({ ...b, poly: b.poly.map(([x, z]) => (alongX ? [at(x, [cuts[k], cuts[k + 1]]), z] : [x, at(z, [cuts[k], cuts[k + 1]])])) });
    }
    for (const b of list) {
      const c = centroid(b.poly);
      if (!b.open) this.B(c[0], c[1], 'sidewalk').polyTop(b.poly, 0.25, 4.8); // 開けた場所は地面（areaView）が自分で敷く
      this.B(c[0], c[1], 'curb').walls(b.poly, 0, 0.25);
    }
  }

  // ── 敷地：建物・駐車場・公園 ──
  buildLots() {
    for (const lot of this.map.lots) {
      if (lot.kind === 'parking') this.buildParking(lot);
      else if (lot.kind === 'park') this.buildPark(lot);
      else {
        // 坂の途中の建物：床を、敷地のいちばん高い所に近い高さにそろえ、低い側は土台の壁でうめる
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < lot.poly.length; i++) { const p = lot.poly[i], q = lot.poly[(i + 1) % lot.poly.length]; for (const k of [0, 0.5]) { const y = this.hy(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k); lo = Math.min(lo, y); hi = Math.max(hi, y); } }
        this.baseY = hi - lo > 1.2 ? lo + (hi - lo) * 0.75 : hi;
        this.buildBuilding(lot);
        if (hi - lo > 0.02) { const [cx, cz] = centroid(lot.poly); this.B(cx, cz, 'plinth').walls(lot.poly, lo - this.baseY - 0.2, 0); this.plinthDetail(lot); }
        this.baseY = null;
      }
    }
  }

  // 坂の低い側の高い土台：何も無い暗い壁だと店が宙に浮いて見えるので、床の高さの張り出しと、地階のシャッター・明かりの窓を付ける
  plinthDetail(lot) {
    const r = mulberry32(hash2(Math.round(lot.poly[0][0]), Math.round(lot.poly[0][1]))), dark = lot.district === 'warehouse' || lot.district === 'harbor';
    const [cx, cz] = centroid(lot.poly), B = (m) => this.B(cx, cz, m);
    for (const e of this.streetEdges(lot.poly)) {
      const at = (s, out) => [e.b[0] + e.tx * s + e.nx * out, e.b[1] + e.tz * s + e.nz * out];
      const gap = (s) => { const p = at(s, 0.3); return this.baseY - this.hy(p[0], p[1]); }; // 床から地面までの深さ
      const n = Math.max(1, Math.floor(e.L / 3.6)), w = e.L / n;
      for (let k = 0; k < n; k++) {
        const ga = gap(k * w), gb = gap((k + 1) * w), g = Math.min(ga, gb), deep = Math.max(ga, gb);
        if (deep < 1.1) continue;
        const [lx, lz] = at((k + 0.5) * w, 0.12);
        B('plain').obox(lx, -0.34, lz, w + 0.02, 0.3, 0.3, e.tx, e.tz, [0.15, 0.14, 0.135]); // 床の高さの張り出し
        if (g < 1.7) continue;
        // 上から順に、高さ 2.6m までの段に分ける（深い所は 2 段）
        for (let top = -0.55, row = 0; g + top > 1.0 && row < 2; row++) {
          const bot = Math.max(top - 2.3, -g + 0.25), h = top - bot, bw = w - 1.0, k0 = r();
          if (h < 0.7) break;
          const p = at(k * w + 0.5, 0.05), q = at((k + 0.5) * w, 0.07);
          const u = [e.tx * bw, 0, e.tz * bw];
          if (k0 < 0.42 && !dark) { // 明かりのついた窓と桟
            const c = pickCol(r); B('glow').face([p[0], bot, p[1]], u, [0, h, 0], [0, 0, 1, 1], c);
            for (const s of [0, 0.33, 0.67, 1]) { const m = at(k * w + 0.5 + bw * s, 0.07); B('metal').obox(m[0], bot, m[1], 0.09, h, 0.08, e.tx, e.tz); }
            for (const y of [bot, bot + h * 0.55, top - 0.08]) B('metal').obox(q[0], y, q[1], bw, 0.08, 0.08, e.tx, e.tz);
          } else if (k0 < 0.85) { // シャッター
            B('plain').face([p[0], bot, p[1]], u, [0, h, 0], [0, 0, 1, 1], [0.13, 0.135, 0.15]);
            for (let y = bot + 0.3; y < top - 0.1; y += 0.32) B('plain').obox(q[0], y, q[1], bw, 0.05, 0.06, e.tx, e.tz, [0.07, 0.072, 0.08]);
            if (k0 > 0.7) { const m = at((k + 0.5) * w, 0.2); B('glow').box(m[0], top + 0.02, m[1], 0.5, 0.1, 0.22, [1.9, 1.3, 0.6]); }
          }
          top = bot - 0.35;
        }
      }
    }
  }

  // 敷地の辺のうち、通り（歩道・路地）に面している辺
  streetEdges(poly) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      if (L < 3) continue;
      const nx = dz / L, nz = -dx / L; // 外向き
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const v = this.map.landAt(mx + nx * 1.6, mz + nz * 1.6);
      if (v === 1 || v === 2) out.push({ a, b, L, nx, nz, tx: (a[0] - b[0]) / L, tz: (a[1] - b[1]) / L, alley: v === 1 });
    }
    return out;
  }

  buildBuilding(lot) {
    const r = mulberry32(lot.seed);
    const D = lot.district;
    const poly = lot.poly;
    const [cx, cz] = centroid(poly);
    const B = (mat) => this.B(cx, cz, mat);
    const dRing = Math.hypot(cx - RING.x, cz - RING.z);
    const edges = this.streetEdges(poly);
    const pick = (arr) => arr[Math.floor(r() * arr.length)];
    const era = lot.era;
    let floors, style;
    if (era === 'new') {
      // 急に建つ新しい高層ビル：ガラスの塔（下の 2 階の上に細い塔）。上の方は LED の光の帯
      floors = 26 + Math.floor(r() * 22);
      style = pick([2, 2, 0, 4]);
    } else if (era === 'old') {
      // 古い低層の街並み：3〜5 階のレンガ・タイル・下町風の建物
      floors = (D === 'downtown' ? 4 : 3) + Math.floor(r() * 3);
      style = pick([3, 5, 1, 3]);
    } else if (D === 'downtown') {
      floors = 13 + Math.floor(r() * 20);
      floors = Math.round(floors * (1 + 0.6 * Math.max(0, 1 - dRing / 260)));
      if (lot.area < 300) floors = Math.min(floors, 14);
      style = pick([2, 0, 4, 6, 6, 2, 6]);
    } else if (D === 'tokyo') {
      floors = 3 + Math.floor(r() * 7) + (Math.hypot(cx + 250, cz + 320) < 160 ? 3 : 0);
      style = pick([5, 1, 4, 0, 5, 1]);
    } else if (D === 'residential') {
      floors = 3 + Math.floor(r() * 4);
      style = pick([3, 3, 3, 3, 1, 5, 6]);
    } else {
      floors = 0;
      style = 7;
    }
    let h = floors ? floors * FLOOR : 8 + r() * (D === 'harbor' ? 8 : 7);
    const uo = Math.floor(r() * 8) * (WIN_U / 8);
    const fac = 'facade' + style;
    // 壁：1 階（店の階）と、その上（最大 80.5m ずつに区切る＝窓の模様の 1 周期を超えないように）
    const facadeWalls = (pp, y0, y1, groundFloor) => {
      let y = y0;
      if (groundFloor && y < FLOOR) { B(fac).walls(pp, 0, Math.min(FLOOR, y1), uo, 1 / WIN_U, 1 / WIN_V, 0); y = FLOOR; }
      while (y < y1 - 0.01) {
        const seg = Math.min(y1 - y, WIN_V - FLOOR - 0.5);
        B(fac).walls(pp, y, y + seg, uo, 1 / WIN_U, 1 / WIN_V, FLOOR / WIN_V); // 上の階は 2 段目の窓から（1 段目の店の模様を繰り返さない）
        y += seg;
      }
    };
    const roofAt = (pp, y) => {
      B('roof').polyTop(pp, y, 8);
      B('cornice').walls(pp, y, y + 0.9);
    };
    let topPoly = poly, topH = h;
    // ── 形 ──
    if (D === 'downtown' && style === 6 && h > 40) {
      // アールデコ：段々に細くなる（ウェディングケーキ型）。段ごとに金色の光の帯
      const h1 = Math.round((h * 0.58) / FLOOR) * FLOOR;
      facadeWalls(poly, 0, h1, true);
      roofAt(poly, h1);
      const p2 = scalePoly(poly, 0.74), h2 = h1 + Math.round((h * 0.24) / FLOOR) * FLOOR;
      facadeWalls(p2, h1, h2, false);
      roofAt(p2, h2);
      const p3 = scalePoly(poly, 0.5), h3 = h2 + Math.round((h * 0.18) / FLOOR) * FLOOR;
      facadeWalls(p3, h2, h3, false);
      roofAt(p3, h3);
      for (const [pp, y] of [[poly, h1], [p2, h2], [p3, h3]]) B('glow').walls(scalePoly(pp, 1.004), y - 0.5, y - 0.2, 0, 1, 1, 0, [2.8, 2.0, 1.0]);
      // 尖った先端
      const s = Math.sqrt(Math.abs(polyAreaXZ(p3))) * 0.18;
      B('metal').prism(squareAt(cx, cz, s), h3, h3 + 6);
      this.prop('antenna', cx, h3 + 6, cz, { s: 1.4, sy: 14 + r() * 12 });
      this.prop('avlight', cx, h3 + 22, cz);
      topPoly = p3; topH = h3;
      h = h3;
    } else if (era === 'new' || (D === 'downtown' && r() < 0.4 && h > 30) || (D === 'tokyo' && h > 24 && r() < 0.25)) {
      // 低層部（2 階）の上に細い塔
      const ph = 2 * FLOOR;
      facadeWalls(poly, 0, ph, true);
      roofAt(poly, ph);
      const p2 = scalePoly(poly, era === 'new' ? 0.62 + r() * 0.1 : 0.68 + r() * 0.15);
      facadeWalls(p2, ph, h, false);
      roofAt(p2, h);
      topPoly = p2;
    } else {
      facadeWalls(poly, 0, h, true);
      roofAt(poly, h);
    }
    if (D !== 'downtown' || style !== 6) {
      // セットバック（上に小さな塔）
      if ((D === 'downtown' || era === 'new') && h > 50 && (era === 'new' || r() < 0.5)) {
        const p3 = scalePoly(topPoly, 0.55 + r() * 0.2), h3 = h + Math.round((8 + r() * 20) / FLOOR) * FLOOR;
        facadeWalls(p3, h, h3, false);
        roofAt(p3, h3);
        if (r() < 0.7) B('glow').walls(scalePoly(p3, 1.006), h3 - 0.6, h3 - 0.3, 0, 1, 1, 0, pick(NEON));
        topPoly = p3; topH = h3;
      }
    }
    // 壁の上端の帯（コーニス）。住宅地のレンガのビルは太めに張り出す
    if (D === 'residential' && style === 3) B('cornice').walls(scalePoly(poly, 1.03), h - 1.0, h - 0.3);
    else if (r() < 0.5) B('cornice').walls(scalePoly(topPoly, 1.012), topH - 1.2, topH - 0.85);

    // 新しい高層ビル：塔の頭と、下の段の屋根に LED の光の帯
    if (era === 'new') {
      const led = pick(NEON);
      B('glow').walls(scalePoly(topPoly, 1.006), topH - 2.4, topH - 1.6, 0, 1, 1, 0, led);
      B('glow').walls(scalePoly(topPoly, 1.006), topH - 6.4, topH - 6.1, 0, 1, 1, 0, led);
      if (topPoly !== poly) B('glow').walls(scalePoly(poly, 1.006), 2 * FLOOR - 0.5, 2 * FLOOR - 0.2, 0, 1, 1, 0, Math.abs(poly[0][1] - ELEV.z) < 60 && poly[0][0] > ELEV.x0 && poly[0][0] < ELEV.x1 + 20 && this.deck ? [0.35, 0.55, 0.75] : [1.4, 2.2, 3]); // 高架の坂道では目の高さに来るので弱める
    }
    // ── 屋上 ──
    const roofPt = (k = 0.6) => randomInPoly(topPoly, r, k);
    const nAC = D === 'warehouse' || D === 'harbor' ? 2 + Math.floor(r() * 4) : Math.floor(r() * 5);
    for (let k = 0; k < nAC; k++) { const p = roofPt(); if (p) this.prop('ac', p[0], topH, p[1], { r: Math.floor(r() * 2) * Math.PI / 2 }); }
    // 給水塔（ニューヨークらしさ）：住宅地とアールデコのビルによく載せる
    if ((D === 'residential' && r() < 0.38) || (D === 'downtown' && topH < 90 && r() < 0.25) || (D === 'tokyo' && r() < 0.08)) {
      const p = roofPt(0.4); if (p) this.prop('tank', p[0], topH, p[1], { s: 1.5 + r() * 0.5 });
    }
    // 赤白のアンテナ塔（東京らしさ）
    if (D === 'tokyo' && r() < 0.07) { const p = roofPt(0.3); if (p) { const mh = 12 + r() * 14; this.prop('mast', p[0], topH, p[1], { s: 1.4, sy: mh }); this.prop('avlight', p[0], topH + mh, p[1]); } }
    if (topH > 40 && r() < 0.7) {
      const ah = 6 + r() * 10;
      this.prop('antenna', cx, topH, cz, { sy: ah });
      this.prop('avlight', cx, topH + ah, cz);
    } else if (r() < 0.3) { const p = topPoly[0]; this.prop('avlight', p[0] * 0.98 + cx * 0.02, topH + 1.2, p[1] * 0.98 + cz * 0.02); }
    // 屋上のネオンの縁取り（繁華街・東京）
    if ((D === 'downtown' && r() < 0.45) || (D === 'tokyo' && r() < 0.3)) B('glow').walls(scalePoly(topPoly, 1.008), topH + 0.95, topH + 1.18, 0, 1, 1, 0, pick(NEON));
    // 瓦の屋根（東京×NY の混ざり）：低めのビルにときどき載せる
    if ((era === 'old' && r() < 0.3 && topH < 24) || (era !== 'new' && D === 'tokyo' && r() < 0.12 && topH < 30) || (D === 'residential' && r() < 0.06) || (D === 'downtown' && topH < 60 && r() < 0.08)) this.pagodaRoof(topPoly, topH, r, D === 'tokyo');
    // 屋上の看板（脚つき）
    if ((D === 'tokyo' || D === 'residential') && edges.length && r() < (D === 'tokyo' ? 0.2 : 0.06) && topH < 40) {
      const e = edges[0];
      const rect = pick(this.hSigns);
      const sw = Math.min(e.L - 1, 6 + r() * 4), sh = sw / 4;
      const mx = (e.a[0] + e.b[0]) / 2 - e.nx * 1.5, mz = (e.a[1] + e.b[1]) / 2 - e.nz * 1.5;
      const ox = mx - e.tx * sw / 2, oz = mz - e.tz * sw / 2;
      B('signs').face([ox, topH + 1.4, oz], [e.tx * sw, 0, e.tz * sw], [0, sh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
      for (const s of [0.15, 0.85]) B('metal').box(ox + e.tx * sw * s - e.nx * 0.2, topH, oz + e.tz * sw * s - e.nz * 0.2, 0.18, 1.5, 0.18);
    }

    // ── 通りに面した側：看板・庇・大型ビジョン・非常階段 ──
    for (const e of edges) this.facadeDetail(lot, e, h, style, r, B);
  }

  // 1 つの壁（通りに面した辺）の飾り
  facadeDetail(lot, e, h, style, r, B) {
    const D = lot.district;
    const pick = (arr) => arr[Math.floor(r() * arr.length)];
    // 辺の上の位置 s（b から a へ）→ 世界座標
    const at = (s, out = 0) => [e.b[0] + e.tx * s + e.nx * out, e.b[1] + e.tz * s + e.nz * out];
    const neon = { downtown: 0.55, tokyo: 1.0, residential: 0.2, warehouse: 0.03, harbor: 0.02 }[D];
    // 1 階の庇と店の看板（約 6.4m ごと）
    const shopChance = { downtown: 0.55, tokyo: 0.7, residential: 0.3, warehouse: 0, harbor: 0 }[D];
    const nShop = Math.floor(e.L / 6.4);
    for (let k = 0; k < nShop; k++) {
      if (r() > shopChance) continue;
      const sw = 5.2, s0 = (e.L - nShop * 6.4) / 2 + k * 6.4 + 0.6;
      const col = pick(AWNING_COLS);
      const [ax, az] = at(s0);
      const ox = ax + e.nx * 1.3, oz = az + e.nz * 1.3;
      if (!e.alley) {
        B('awning').face([ox, 2.85, oz], [e.tx * sw, 0, e.tz * sw], [-e.nx * 1.3, 0.45, -e.nz * 1.3], [0, 0, 1, 1], col);
        B('awning').face([ox, 2.55, oz], [e.tx * sw, 0, e.tz * sw], [0, 0.3, 0], [0, 0.9, 1, 1], col);
      }
      if (r() < 0.8) {
        const rect = pick(this.shopRects);
        const ssw = 4.2, ssh = ssw / 8;
        const [sx, sz] = at(s0 + 0.5, 0.12);
        B('shop').face([sx, 3.42, sz], [e.tx * ssw, 0, e.tz * ssw], [0, ssh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
        const lc = hexToRgb(rect.color).map((v) => v * 0.28);
        const [px, pz] = at(s0 + 2.6, 2.2);
        B('decals').face([px - 2.6, 0.27, pz + 2.6], [5.2, 0, 0], [0, 0, -5.2], [0, 0, 1, 1], lc);
      }
    }
    // 横長の看板（2〜4 階の高さ。東京は縦に重ねる）
    const taken = []; // 壁の看板が使っている範囲 [s0, s1, y0, y1]：突き出す看板と非常階段が、文字の上に重ならないように
    const hCount = D === 'tokyo' ? (r() < 0.6 ? 1 + Math.floor(r() * 3) : 0) : r() < 0.5 * neon + 0.1 ? 1 : 0;
    for (let k = 0; k < hCount && e.L > 8 && h > 8; k++) {
      const rect = D === 'tokyo' && r() < 0.5 ? pick(this.hSigns.slice(0, 8)) : pick(this.hSigns);
      const sw = Math.min(e.L - 2, 6 + r() * 4), sh = sw / 4;
      const s0 = r() * (e.L - sw);
      const sy = 4.4 + k * 3.5 + r() * 0.6;
      if (sy + sh > h - 1) break;
      const [ox, oz] = at(s0, 0.15);
      taken.push([s0, s0 + sw, sy, sy + sh]);
      B('signs').face([ox, sy, oz], [e.tx * sw, 0, e.tz * sw], [0, sh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
      if (k === 0) { const col = hexToRgb(rect.color).map((v) => v * 0.5); const [px, pz] = at(s0 + sw / 2, 3); B('decals').face([px - 4.5, 0.27, pz + 4.5], [9, 0, 0], [0, 0, -9], [0, 0, 1, 1], col); }
    }
    // 縦長のブレード看板（壁から突き出す）。東京は 1 つの壁に何枚も
    const nBlade = D === 'tokyo' ? Math.max(1, Math.floor(e.L / 6)) : 1;
    const bladeChance = { downtown: 0.4, tokyo: 0.75, residential: 0.08, warehouse: 0, harbor: 0 }[D];
    for (let k = 0; k < nBlade; k++) {
      if (r() > bladeChance || h < 10) continue;
      const rect = pick(this.vSigns);
      let bh = Math.min(h - 5, (D === 'tokyo' ? 6 : 8) + r() * 6);
      if (this.deck && Math.abs(e.b[1] - ELEV.z) < 14 && Math.abs(e.nz) > 0.9 && e.b[0] > ELEV.x0 && e.a[0] < ELEV.x1) bh = Math.min(bh, 7); // 高架に面した壁：突き出す看板が高架に届かないように
      const bw = bh / 4;
      if (bh < 4) continue;
      const s = (e.L / nBlade) * (k + 0.2 + r() * 0.6);
      const [bx, bz] = at(s);
      let by = 4.2 + r() * Math.max(0.5, h - bh - 5.5);
      if (D !== 'tokyo') { // 東京は看板が重なり合うのが味なので、そのまま
        for (const t of taken) if (s > t[0] - 0.4 && s < t[1] + 0.4 && by < t[3] + 0.3 && by + bh > t[2]) by = t[3] + 0.4;
        if (by + bh > h - 0.5) continue;
      }
      B('blade').face([bx + e.nx * 0.2, by, bz + e.nz * 0.2], [e.nx * bw, 0, e.nz * bw], [0, bh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
      // 裏面（反対側から読める向き）。表と 5cm ずらし、どちらの側から見ても文字が正しく読める
      B('blade').face([bx + e.nx * (bw + 0.2) + e.tx * 0.05, by, bz + e.nz * (bw + 0.2) + e.tz * 0.05], [-e.nx * bw, 0, -e.nz * bw], [0, bh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
      B('glow').box(bx + e.nx * (bw / 2 + 0.2), by - 0.15, bz + e.nz * (bw / 2 + 0.2), Math.abs(e.nx) > 0.5 ? bw : 0.12, 0.12, Math.abs(e.nz) > 0.5 ? bw : 0.12, hexToRgb(rect.color), null, true);
    }
    // 繁華街の大型ビジョン
    if (D === 'downtown' && h > 35 && e.L > 14 && !e.alley && r() < 0.35) {
      const rect = pick(this.adRects);
      const sw = Math.min(e.L - 4, 12 + r() * 8), sh = sw / 2;
      const s0 = (e.L - sw) / 2;
      const sy = 10 + r() * Math.min(20, h - sh - 14);
      const [ox, oz] = at(s0, 0.3);
      B('screen').face([ox, sy, oz], [e.tx * sw, 0, e.tz * sw], [0, sh, 0], [rect.u0, rect.v0, rect.u1, rect.v1]);
      B('metal').face([ox + e.nx * 0.02 - e.tx * 0.3, sy - 0.3, oz + e.nz * 0.02 - e.tz * 0.3], [e.tx * (sw + 0.6), 0, e.tz * (sw + 0.6)], [0, sh + 0.6, 0]);
      const [px, pz] = at(s0 + sw / 2, 8);
      B('decals').face([px - 10, 0.27, pz + 10], [20, 0, 0], [0, 0, -20], [0, 0, 1, 1], [0.35, 0.15, 0.4]);
    }
    // 縦のネオンの帯（ビルの角）
    if (r() < neon * 0.35 && h > 16) {
      const [gx, gz] = at(r() < 0.5 ? 0.1 : e.L - 0.1, 0.05);
      B('glow').box(gx, 4, gz, 0.25, h - 6, 0.25, pick(NEON), null, false);
    }
    // 非常階段（ニューヨークのレンガのビル）
    if ((style === 3 || (style === 5 && D !== 'tokyo')) && h > 9 && e.L > 7 && r() < 0.6) {
      const fw = Math.min(6, e.L - 2.5), s0 = 1 + r() * (e.L - fw - 2);
      let y0 = FLOOR + 0.3; const y1 = h - 1.2;
      for (const t of taken) if (s0 < t[1] + 0.3 && s0 + fw > t[0] - 0.3) while (y0 < t[3] + 0.3) y0 += FLOOR; // 看板のある階より上から始める
      if (y1 - y0 < FLOOR) return;
      const [fx, fz] = at(s0, 1.0);
      B('fire').face([fx, y0, fz], [e.tx * fw, 0, e.tz * fw], [0, y1 - y0, 0], [0, 0, fw / 5, (y1 - y0) / FLOOR]);
      for (let y = y0; y < y1 - 1; y += FLOOR) {
        const [cxp, czp] = at(s0 + fw / 2, 0.5);
        B('metal').obox(cxp, y - 0.08, czp, fw, 0.08, 1.0, e.tx, e.tz);
      }
    }
  }

  // 瓦の屋根：多角形の重心へ向かうピラミッド型。軒を少し張り出す
  pagodaRoof(poly, y, r, lanterns) {
    const [cx, cz] = centroid(poly);
    const B = (m) => this.B(cx, cz, m);
    const eave = scalePoly(poly, 1.12);
    const span = Math.sqrt(Math.abs(polyAreaXZ(poly)));
    const apex = [cx, y + 0.3 + span * 0.32, cz];
    const C1 = [0.13, 0.15, 0.2], C2 = [0.55, 0.08, 0.06];
    for (let i = 0; i < eave.length; i++) {
      const a = eave[i], b = eave[(i + 1) % eave.length];
      // 外から見て表になる向き（a → b は反時計回りなので b, a, 頂点の順）
      B('tile').tri([b[0], y + 0.3, b[1]], [a[0], y + 0.3, a[1]], apex, [0, 0], [1, 0], [0.5, 1], C1);
    }
    B('tile').walls(eave, y + 0.05, y + 0.3, 0, 1, 1, 0, C2); // 朱色の軒
    if (lanterns) for (const p of eave) this.prop('lantern', p[0], y - 0.4, p[1]);
  }

  buildPark(lot) {
    const [cx, cz] = centroid(lot.poly);
    const r = mulberry32(lot.seed);
    this.B(cx, cz, 'grass').polyTop(lot.poly, 0.32, 6);
    this.B(cx, cz, 'hedge').walls(lot.poly, 0.25, 1.0);
    this.B(cx, cz, 'hedge').walls(scalePoly(lot.poly, 0.985).reverse(), 0.25, 1.0);
    const n = Math.min(14, Math.floor(lot.area / 70));
    for (let k = 0; k < n; k++) { const p = randomInPoly(lot.poly, r, 0.8); if (p) this.prop('tree', p[0], 0.3, p[1], { r: r() * 6.28, s: 0.9 + r() * 0.4 }); }
    this.B(cx, cz, 'metal').box(cx, 0.3, cz, 0.25, 6, 0.25);
    this.B(cx, cz, 'glow').box(cx, 6.2, cz, 0.6, 0.3, 0.6, [3, 2.6, 2], null, true);
  }

  // 駐車場：区画線のある路面、止まっている車、ガードレール、照明
  buildParking(lot) {
    const poly = lot.poly;
    const r = mulberry32(lot.seed);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    if (poly.length !== 4 || Math.abs((x1 - x0) * (z1 - z0) - lot.area) > 2) { this.buildPark(lot); return; }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const B = (m) => this.B(cx, cz, m);
    const w = x1 - x0, d = z1 - z0;
    const alongX = w >= d;
    const L = alongX ? w : d, Dd = alongX ? d : w;
    if (alongX) B('parking').face([x0, 0.27, z1], [w, 0, 0], [0, 0, -d], [0, 0, w / 13, d / 13]);
    else B('parking').face([x1, 0.27, z1], [0, 0, -d], [-w, 0, 0], [0, 0, d / 13, w / 13]);
    const n = Math.floor((L - 1) / 2.6);
    const start = (L - n * 2.6) / 2;
    for (const row of Dd >= 12 ? [0, 1] : [0]) {
      const dz = row === 0 ? 2.7 : Dd - 2.7;
      for (let i = 0; i < n; i++) {
        if (r() < 0.3) continue;
        const a = start + 1.3 + i * 2.6;
        const x = alongX ? x0 + a : x0 + dz, z = alongX ? z0 + dz : z0 + a;
        const rot = (alongX ? 0 : Math.PI / 2) + (row ? Math.PI : 0) + (r() - 0.5) * 0.06;
        this.prop('car', x, 0.27, z, { r: rot, c: Math.floor(r() * 8) });
      }
    }
    // まわりにガードレール（道路側の真ん中は入口として空ける）
    for (let i = 0; i < 4; i++) {
      const a = poly[i], b = poly[(i + 1) % 4];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      const segs = Math.floor(len / 4);
      for (let k = 0; k < segs; k++) {
        const t = (k + 0.5) / segs;
        if (Math.abs(t - 0.5) * len < 3) continue;
        this.prop('rail', a[0] + dx * t, 0.25, a[1] + dz * t, { r: Math.abs(dx) > Math.abs(dz) ? Math.PI / 2 : 0 });
      }
    }
    B('metal').box(cx, 0.25, cz, 0.25, 8, 0.25);
    B('glow').box(cx, 8.1, cz, 1.4, 0.15, 0.5, [3, 2.6, 2], null, false);
    this.prop('cone', cx, 0.05, cz, { s: 1.3, sy: 1.15 });
    B('decals').face([cx - 9, 0.3, cz + 9], [18, 0, 0], [0, 0, -18], [0, 0, 1, 1], [0.3, 0.27, 0.22]);
  }

  // ── 道路：路面の線・横断歩道・マンホール・街灯・街路樹・信号・電柱と電線・自動販売機 ──
  buildStreets() {
    const map = this.map;
    const { nodes, edges } = map;
    const WHITE = [0.2, 0.205, 0.22], YELLOW = [0.3, 0.2, 0.04];
    // 帯：A から d の向きに s0〜s1、右へ off ずれた位置に幅 w
    const strip = (B, A, d, s0, s1, off, w, col) => {
      const Rx = -d[1], Rz = d[0];
      const ox = A.x + d[0] * s0 + Rx * (off + w / 2), oz = A.z + d[1] * s0 + Rz * (off + w / 2);
      B.face([ox, 0.02, oz], [d[0] * (s1 - s0), 0, d[1] * (s1 - s0)], [d[1] * w, 0, -d[0] * w], [0, 0, 1, 1], col);
    };
    const endTrim = (n) => (n.ring ? RING.outer - RING.mid + 2 : n.radius + (n.degree >= 3 ? 6.5 : 1));
    const rngE = mulberry32(777);
    for (const e of edges) {
      const A = nodes[e.a], Bn = nodes[e.b];
      const d = [e.dx, e.dz];
      const mx = (A.x + Bn.x) / 2, mz = (A.z + Bn.z) / 2;
      if (e.kind === 'ring' || e.lv) continue; // 高架とトンネルの線・灯りは heightView.js
      const s0 = endTrim(A), s1 = e.len - endTrim(Bn);
      if (s1 - s0 < 2) continue;
      // 長い辺はチャンクをまたぐので、40m ごとに分けて入れる
      for (let a = s0; a < s1; a += 40) {
        const b = Math.min(s1, a + 40);
        const px = A.x + d[0] * (a + b) / 2, pz = A.z + d[1] * (a + b) / 2;
        const M = this.B(px, pz, 'mark');
        const w2 = e.width / 2;
        strip(M, A, d, a, b, -0.2, 0.13, YELLOW); strip(M, A, d, a, b, 0.2, 0.13, YELLOW); // 中央の二重の黄線
        strip(M, A, d, a, b, w2 - 0.45, 0.15, WHITE); strip(M, A, d, a, b, -w2 + 0.45, 0.15, WHITE); // 外側の白線
        for (let s = a + ((9 - (a % 9)) % 9); s < b - 3; s += 9) { strip(M, A, d, s, s + 3.5, w2 / 2, 0.14, WHITE); strip(M, A, d, s, s + 3.5, -w2 / 2, 0.14, WHITE); }
      }
      // 横断歩道と停止線
      for (const [N, sgn] of [[A, 1], [Bn, -1]]) {
        if (N.degree < 3 || N.ring) continue;
        const base = sgn > 0 ? N.radius + 1.5 : e.len - N.radius - 1.5;
        const dd = [d[0] * sgn, d[1] * sgn];
        const P0 = { x: A.x + d[0] * base, z: A.z + d[1] * base };
        const M = this.B(P0.x, P0.z, 'mark');
        if (this.T.inRiver(P0.x + dd[0] * 2.5, P0.z + dd[1] * 2.5)) {
          // 橋の手前：横断歩道は川岸の歩道の幅に合わせて交差点の側へ寄せ、停止線は橋の上に引く
          const k = Math.max(0, (Math.abs(P0.z - N.z) - 8.2) / Math.abs(dd[1])), P1 = { x: P0.x - dd[0] * k, z: P0.z - dd[1] * k };
          for (let off = -e.width / 2 + 0.8; off < e.width / 2 - 0.8; off += 1.4) strip(M, P1, dd, 0, 2.5, off, 0.7, WHITE);
          strip(M, P1, dd, 3.6, 4.0, -e.width / 4, e.width / 2 - 0.8, WHITE);
          continue;
        }
        for (let off = -e.width / 2 + 0.8; off < e.width / 2 - 0.8; off += 1.4) strip(M, P0, dd, 0, 3, off, 0.7, WHITE);
        // 停止線（来る側の車線＝dd と逆向きに走る車の右側 → dd から見て左半分）
        strip(M, P0, dd, 4.2, 4.6, -e.width / 4, e.width / 2 - 0.8, WHITE);
      }
      // マンホール（50m に 1 つほど）
      for (let s = s0 + 10 + rngE() * 30; s < s1 - 5; s += 35 + rngE() * 40) {
        const off = (rngE() < 0.5 ? -1 : 1) * e.width * (0.15 + rngE() * 0.2);
        const x = A.x + d[0] * s - d[1] * off, z = A.z + d[1] * s + d[0] * off;
        this.B(x, z, 'manhole').face([x - 0.55, 0.018, z + 0.55], [1.1, 0, 0], [0, 0, -1.1]);
        this.manholes.push({ x, y: this.hy(x, z), z, d: districtAt(x, z) });
      }
      if (!e.under) this.streetFurniture(e, A, d, mx, mz); // 高架の下の通りには、街灯・木・電柱を置かない（橋げたにぶつかる）
    }
    // ロータリーの路面の線：車線の間の破線、島のまわりと外側の白線（入口はあける）
    const entries = nodes.filter((n) => n.ring && n.degree >= 3).map((n) => Math.atan2(n.z - RING.z, n.x - RING.x));
    const nearEntry = (a, half) => entries.some((ea) => Math.abs(Math.atan2(Math.sin(a - ea), Math.cos(a - ea))) < half);
    const arc = (rad, w, a0, a1, col) => {
      const x0 = RING.x + Math.cos(a0) * rad, z0 = RING.z + Math.sin(a0) * rad, x1 = RING.x + Math.cos(a1) * rad, z1 = RING.z + Math.sin(a1) * rad;
      const len = Math.hypot(x1 - x0, z1 - z0);
      const d = [(x1 - x0) / len, (z1 - z0) / len];
      strip(this.B((x0 + x1) / 2, (z0 + z1) / 2, 'mark'), { x: x0, z: z0 }, d, 0, len, -w / 2, w, col);
    };
    const N = 120;
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2, am = (a0 + a1) / 2;
      if (k % 3 === 0) arc(RING.mid, 0.15, a0, a1 + 0.02, WHITE);
      arc(RING.inner + 0.9, 0.15, a0, a1 + 0.005, YELLOW);
      if (!nearEntry(am, 0.33)) arc(RING.outer - 0.7, 0.15, a0, a1 + 0.005, WHITE);
    }
    // 信号機（碁盤の目の交差点）
    for (const n of nodes) {
      if (n.degree < 3 || n.ring || n.lv) continue;
      if (this.deck && n.z === ELEV.z && n.x > ELEV.deck0 - 1 && n.x < ELEV.deck1 + 1) continue; // 高架の下：信号の腕が橋げたに当たる
      const dist = districtAt(n.x, n.z);
      if (dist === 'harbor') continue;
      let wz = 0, wx = 0, diag = false;
      for (const id of n.edges) { const e = edges[id]; if (Math.abs(e.dz) > 0.99) wz = Math.max(wz, e.width); else if (Math.abs(e.dx) > 0.99) wx = Math.max(wx, e.width); else diag = true; }
      if (!wz || !wx || diag) continue;
      const phase = ((hash2(Math.round(n.x), Math.round(n.z)) % 1000) / 1000) * 10;
      const c1 = [n.x + wz / 2 + 1.2, n.z + wx / 2 + 1.2], c2 = [n.x - wz / 2 - 1.2, n.z - wx / 2 - 1.2];
      if (map.landAt(c1[0], c1[1]) === 2) this.prop('signal', c1[0], 0.25, c1[1], { r: -Math.PI / 2, axis: 1, phase });
      if (map.landAt(c2[0], c2[1]) === 2) this.prop('signal', c2[0], 0.25, c2[1], { r: 0, axis: 0, phase });
    }
    // 路地：提灯の列と、頭上を横切る電線（東京らしさ）
    const rA = mulberry32(4242);
    for (const al of map.alleys) {
      const alongZ = al.axis === 'z';
      const len = alongZ ? al.z1 - al.z0 : al.x1 - al.x0;
      const cxA = (al.x0 + al.x1) / 2, czA = (al.z0 + al.z1) / 2;
      for (let s = 4; s < len - 4; s += 6 + rA() * 4) {
        const x = alongZ ? cxA : al.x0 + s, z = alongZ ? al.z0 + s : czA;
        // 路地を横切る電線（斜めにばらつかせる）
        const half = (alongZ ? al.x1 - al.x0 : al.z1 - al.z0) / 2 + 0.4;
        const j = (rA() - 0.5) * 6;
        const p0 = alongZ ? [x - half, 7.5 + rA(), z - j] : [x - j, 7.5 + rA(), z - half];
        const p1 = alongZ ? [x + half, 7.2 + rA(), z + j] : [x + j, 7.2 + rA(), z + half];
        this.wire(p0, p1, 0.3);
        if (rA() < 0.55) {
          // 提灯を電線にぶら下げる
          for (let k = 1; k <= 3; k++) { const t = k / 4; this.prop('lantern', p0[0] + (p1[0] - p0[0]) * t, (p0[1] + p1[1]) / 2 - 0.9 - Math.sin(t * Math.PI) * 0.3, p0[2] + (p1[2] - p0[2]) * t); }
        }
      }
      // 路地の入口の自動販売機
      if (rA() < 0.7) {
        const side = rA() < 0.5 ? 0 : 1;
        const x = alongZ ? (side ? al.x1 + 0.3 : al.x0 - 0.3) : al.x0 + 1.2;
        const z = alongZ ? al.z0 + 1.2 : (side ? al.z1 + 0.3 : al.z0 - 0.3);
        const rot = alongZ ? (side ? -Math.PI / 2 : Math.PI / 2) : (side ? Math.PI : 0);
        this.prop('vending', x, 0.25, z, { r: rot, c: Math.floor(rA() * 4) });
        this.B(x, z, 'decals').face([x - 2, 0.04, z + 2], [4, 0, 0], [0, 0, -4], [0, 0, 1, 1], [0.25, 0.28, 0.33]);
      }
    }
  }

  // 1 本の道路に沿った街灯・木・電柱など
  streetFurniture(e, A, d, mx, mz) {
    const map = this.map;
    const r = mulberry32(e.id * 7919 + 13);
    const Rx = -d[1], Rz = d[0];
    const nodes = map.nodes;
    const trimA = nodes[e.a].radius + 7, trimB = e.len - nodes[e.b].radius - 7;
    for (const side of [1, -1]) {
      const off = side * (e.width / 2 + 1.0);
      const phase = r() * 12;
      let poleLast = null;
      for (let s = trimA + phase; s < trimB; s += 15) {
        const x = A.x + d[0] * s + Rx * off, z = A.z + d[1] * s + Rz * off;
        if (map.landAt(x, z) !== 2 || map.clearanceAt(x, z) < 1.3 || map.areaAt(x, z) >= 0) { poleLast = null; continue; }
        const D = districtAt(x, z);
        const k = Math.round((s - trimA - phase) / 15);
        const ax = -Rx * side, az = -Rz * side; // 道路の方
        if (k % 2 === 0) {
          // 街灯
          const B = (m) => this.B(x, z, m);
          const lc = LAMP_COL[D];
          B('metal').box(x, 0.25, z, 0.22, 7.2, 0.22);
          B('metal').box(x + ax * 1, 7.3, z + az * 1, Math.abs(ax) > 0.5 ? 2.2 : 0.18, 0.16, Math.abs(az) > 0.5 ? 2.2 : 0.18);
          B('glow').box(x + ax * 1.9, 7.1, z + az * 1.9, Math.abs(ax) > 0.5 ? 0.9 : 0.4, 0.14, Math.abs(az) > 0.5 ? 0.9 : 0.4, lc, null, false);
          this.prop('cone', x + ax * 1.9, 0.05, z + az * 1.9, { col: lc.map((v) => v / 3) });
          const qx = x + ax * 3.5, qz = z + az * 3.5;
          B('decals').face([qx - 7, 0.03, qz + 7], [14, 0, 0], [0, 0, -14], [0, 0, 1, 1], lc.map((v) => v * 0.13));
          if (r() < 0.35 && D !== 'warehouse' && D !== 'harbor') this.prop('bin', x + d[0] * 1.3 - ax * 0.3, 0.25, z + d[1] * 1.3 - az * 0.3);
          if (r() < 0.1 && D === 'residential') this.prop('hydrant', x - d[0] * 3, 0.25, z - d[1] * 3);
        } else {
          // 木（繁華街・住宅地）、電柱と電線（東京・住宅地の一部）、自動販売機（東京）
          if ((D === 'residential' || D === 'downtown') && map.clearanceAt(x, z) > 1.1 && r() < 0.85) {
            const tx = x - ax * 0.6, tz = z - az * 0.6;
            this.prop('tree', tx, 0.25, tz, { r: r() * 6.28, s: 0.8 + r() * 0.3 });
          }
          if (D === 'tokyo' || (D === 'residential' && (e.id % 3 === 0))) {
            const px = x - ax * 0.4, pz = z - az * 0.4;
            this.prop('pole', px, 0.25, pz, { r: Math.atan2(d[0], d[1]) });
            if (poleLast) {
              for (const [ox, oy] of [[0.85, 8.95], [-0.85, 8.95], [0.6, 8.25]]) {
                const p0 = [poleLast[0] + d[0] * 0 + Rx * ox, oy + 0.25, poleLast[1] + Rz * ox];
                const p1 = [px + Rx * ox, oy + 0.25, pz + Rz * ox];
                this.wire(p0, p1, 0.55);
              }
            }
            poleLast = [px, pz];
          }
          if (D === 'tokyo' && r() < 0.3) {
            const vx = x - ax * 0.2 + d[0] * 2, vz = z - az * 0.2 + d[1] * 2;
            if (map.clearanceAt(vx, vz) > 0.6) {
              this.prop('vending', vx, 0.25, vz, { r: Math.atan2(ax, az), c: Math.floor(r() * 4) });
              if (r() < 0.6) this.prop('vending', vx + d[0] * 1.05, 0.25, vz + d[1] * 1.05, { r: Math.atan2(ax, az), c: Math.floor(r() * 4) });
              this.B(vx, vz, 'decals').face([vx + ax * 1.5 - 2.2, 0.27, vz + az * 1.5 + 2.2], [4.4, 0, 0], [0, 0, -4.4], [0, 0, 1, 1], [0.22, 0.26, 0.32]);
            }
          }
        }
      }
    }
  }

  // 電線：たるんだ線を、十字に交わる 2 枚の細い板で作る（どの方向から見ても見える）
  wire(p0, p1, sag) {
    if (this.hill) { p0 = [p0[0], p0[1] + this.hy(p0[0], p0[2]), p0[2]]; p1 = [p1[0], p1[1] + this.hy(p1[0], p1[2]), p1[2]]; }
    const B = this.B((p0[0] + p1[0]) / 2, (p0[2] + p1[2]) / 2, 'wire');
    B.dy = 0; // 両端の高さはもう足してある
    const n = 6, w = 0.065;
    const dx = p1[0] - p0[0], dz = p1[2] - p0[2], L = Math.hypot(dx, dz) || 1;
    const lx = (-dz / L) * w, lz = (dx / L) * w;
    let prev = p0;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const p = [p0[0] + dx * t, p0[1] + (p1[1] - p0[1]) * t - 4 * sag * t * (1 - t), p0[2] + dz * t];
      const u = [p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]];
      B.face([prev[0] - lx / 2, prev[1], prev[2] - lz / 2], u, [lx, 0, lz]);
      B.face([prev[0], prev[1] - w / 2, prev[2]], u, [0, w, 0]);
      prev = p;
    }
  }

  // ── 埠頭：コンテナ・クレーン・投光器・係船柱 ──
  buildHarbor() {
    const map = this.map;
    const r = mulberry32(99);
    for (const c of map.containers) for (const st of c.stacks) for (let t = 0; t < st.tiers; t++) this.prop('container', st.x, t * 2.59, st.z, { c: (st.color + t * 3) % 8, r: (r() - 0.5) * 0.01 });
    // 投光器の柱（コンテナ置き場の角）
    for (const y of map.yards) {
      for (const [x, z] of [[y.x0 + 1, y.z0 + 1], [y.x1 - 1, y.z1 - 1]]) {
        const B = (m) => this.B(x, z, m);
        B('metal').box(x, 0, z, 0.5, 22, 0.5);
        B('glow').box(x, 22, z, 2.4, 0.5, 2.4, [3.2, 2.0, 0.9], null, false);
        this.prop('cone', x, 0.05, z, { s: 3.2, sy: 3.1, col: [0.7, 0.45, 0.2] });
        B('decals').face([x - 14, 0.03, z + 14], [28, 0, 0], [0, 0, -28], [0, 0, 1, 1], [0.13, 0.085, 0.035]);
        this.prop('avlight', x, 22.6, z);
      }
    }
    // クレーン：脚 4 本・横桁・海へ張り出すブーム（赤白）
    for (const cr of map.cranes) {
      const B = (m) => this.B(cr.x, cr.z, m);
      const RED = [0.7, 0.1, 0.07], WH = [0.8, 0.8, 0.78];
      const zN = map.cranes[0].legs[0][1], zS = map.cranes[0].legs[1][1];
      for (const [lx, lz] of cr.legs) B('paint').box(lx, 0, lz, 1.6, 34, 1.6, (lz === zN) ? RED : WH);
      for (const sx of [-8, 8]) B('paint').box(cr.x + sx, 30, (zN + zS) / 2, 1.4, 2.2, zS - zN + 1.6, RED);
      B('paint').box(cr.x, 34, (zN + zS) / 2 + 12, 4, 2.4, 80, WH); // ブーム
      B('paint').box(cr.x, 36.4, zN + 6, 6, 5, 7, RED); // 機械室
      B('glow').box(cr.x, 33.9, (zN + zS) / 2 + 12, 4.1, 0.15, 80, [0.3, 0.3, 0.32], null, false);
      this.prop('avlight', cr.x, 42, zN + 6);
      this.prop('avlight', cr.x, 37, (zN + zS) / 2 + 51);
      // ブームから吊るした小さなライト
      this.prop('cone', cr.x, 0.05, zS + 10, { s: 2.2, sy: 4.8, col: [0.9, 0.9, 1.0] });
    }
  }

  // ── 岸：海へ下りる岸壁の面・手すり・係船柱 ──
  buildShore() {
    const map = this.map;
    const depth = this.T.f.river ? -WATER_Y + 0.5 : 1.4;
    const edgeRun = (x0, z0, x1, z1, rail) => {
      // 川が海へ出る所は岸壁も手すりも無い
      if (this.T.f.river && x0 === x1 && Math.min(z0, z1) < RIVER.z0 && Math.max(z0, z1) > RIVER.z1) {
        const [a, b] = z1 > z0 ? [RIVER.z0, RIVER.z1] : [RIVER.z1, RIVER.z0];
        edgeRun(x0, z0, x1, a, rail); edgeRun(x0, b, x1, z1, rail);
        return;
      }
      const len = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / len, dz = (z1 - z0) / len;
      for (let s = 0; s < len; s += 40) {
        const b = Math.min(len, s + 40);
        const ax = x0 + dx * s, az = z0 + dz * s;
        // 外（海）へ向いた面：a→b の右が海になるように呼ぶ
        this.B(ax, az, 'seawall').face([ax + dx * (b - s), 0, az + dz * (b - s)], [-dx * (b - s), 0, -dz * (b - s)], [0, -depth, 0]);
      }
      for (let s = 2; s < len; s += rail ? 4 : 11) {
        const x = x0 + dx * s - dz * -0.6, z = z0 + dz * s + dx * -0.6;
        if (map.landAt(x, z) === 3) continue;
        if (rail) this.prop('rail', x, 0.25, z, { r: Math.atan2(dx, dz) });
        else this.prop('bollard', x, 0, z);
      }
    };
    const L = LAND;
    // 反時計回り（右手が海）になる向きで呼ぶ
    edgeRun(L.x1, L.z0, L.x0, L.z0, true); // 北
    edgeRun(L.x0, L.z0, L.x0, L.z1, true); // 西
    edgeRun(L.x1, L.z1, L.x1, L.z0, true); // 東
    // 南（岸壁）：桟橋の間
    let x = L.x0;
    for (const p of PIERS) {
      edgeRun(x, L.z1, p.x0, L.z1, false);
      edgeRun(p.x0, L.z1, p.x0, p.z1, false); edgeRun(p.x0, p.z1, p.x1, p.z1, false); edgeRun(p.x1, p.z1, p.x1, L.z1, false);
      x = p.x1;
    }
    edgeRun(x, L.z1, L.x1, L.z1, false);
  }

  // GeoBuilder → メッシュ
  finishChunks() {
    for (const ch of this.chunks.values()) {
      for (const [k, b] of Object.entries(ch.b)) {
        if (b.empty) continue;
        const o = MAT_OPTS[k] || {};
        const m = new THREE.Mesh(b.build(), this.mats[k]);
        m.castShadow = !!o.cast; m.receiveShadow = !!o.receive;
        if (o.glow) m.layers.enable(LAYER_GLOW);
        if (o.order) m.renderOrder = o.order;
        m.userData.noLow = !!o.noLow;
        m.userData.highOnly = !!o.highOnly;
        m.matrixAutoUpdate = false; m.updateMatrix();
        this.scene.add(m);
        ch.meshes.push(m);
      }
      ch.b = null;
    }
  }

  setQuality(level) {
    this.quality = level;
    this.props.setDetail(level);
    this.landmark.userData.setQuality(level);
    this.steam.enabled = STEAM_N[level] > 0;
    this.steam.setMax(STEAM_N[level] || 1);
    this.lastProps.x = 1e9;
    this.visT = 99;
  }

  update(px, pz, dt) {
    this.blinkTime += dt;
    this.time += dt;
    const bl = Math.sin(this.blinkTime * 3) > 0.2 ? 4 : 0.15;
    this.blinkMat.color.setRGB(bl, bl * 0.03, bl * 0.03);
    this.props.update(dt, this.time);
    this.landmark.userData.update(this.time);
    this.steam.update(this.time);
    // チャンクの表示（遠いものは描かない）
    this.visT += dt;
    if (this.visT > 0.25) {
      this.visT = 0;
      const V = VIEW[this.quality] || 430, low = this.quality === 'low' || this.quality === 'min';
      for (const ch of this.chunks.values()) {
        const dx = Math.max(0, Math.abs(px - ch.x) - CHUNK / 2), dz = Math.max(0, Math.abs(pz - ch.z) - CHUNK / 2);
        const vis = dx * dx + dz * dz < V * V;
        const hi = this.quality === 'high';
        for (const m of ch.meshes) m.visible = vis && !(low && m.userData.noLow) && !(m.userData.highOnly && !hi);
      }
    }
    // 小物と蒸気：30m 動くたびに、近くのものを選び直す
    if (Math.hypot(px - this.lastProps.x, pz - this.lastProps.z) > 30) {
      this.lastProps.x = px; this.lastProps.z = pz;
      const R = PROP_R[this.quality] || 220;
      const list = [];
      const ci = Math.floor(px / 64), cj = Math.floor(pz / 64), n = Math.ceil(R / 64);
      for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) {
        const l = this.propGrid.get(i * 4096 + j);
        if (!l) continue;
        for (const p of l) if ((p.x - px) ** 2 + (p.z - pz) ** 2 < R * R) list.push(p);
      }
      this.props.rebuild(list);
      if (this.steam.enabled) {
        const src = this.manholes.filter((m) => (m.d === 'residential' || m.d === 'downtown') && (m.x - px) ** 2 + (m.z - pz) ** 2 < 160 * 160);
        src.sort((a, b) => ((a.x - px) ** 2 + (a.z - pz) ** 2) - ((b.x - px) ** 2 + (b.z - pz) ** 2));
        // 全部ではなく、決まったマンホールだけ（同じ場所からいつも出る）
        this.steam.setSources(src.filter((m) => (hash2(Math.round(m.x), Math.round(m.z)) % 3) === 0));
      }
    }
  }
}

// ── 多角形の道具 ──
function centroid(p) {
  let a = 0, x = 0, z = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; const c = q[0] * r[1] - r[0] * q[1]; a += c; x += (q[0] + r[0]) * c; z += (q[1] + r[1]) * c; }
  if (Math.abs(a) < 1e-6) { let sx = 0, sz = 0; for (const q of p) { sx += q[0]; sz += q[1]; } return [sx / p.length, sz / p.length]; }
  return [x / (3 * a), z / (3 * a)];
}
function polyAreaXZ(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; } return a / 2; }
function scalePoly(p, k) { const [cx, cz] = centroid(p); return p.map(([x, z]) => [cx + (x - cx) * k, cz + (z - cz) * k]); }
function squareAt(x, z, s) { return [[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]]; }
function randomInPoly(p, r, k = 1) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const [cx, cz] = centroid(p);
  for (let i = 0; i < 12; i++) {
    const x = cx + (x0 + r() * (x1 - x0) - cx) * k, z = cz + (z0 + r() * (z1 - z0) - cz) * k;
    if (pointInPoly(p, x, z)) return [x, z];
  }
  return null;
}
export { ALLEY_WIDTH, SIDEWALK };
