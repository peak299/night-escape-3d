// パトカーの GLB（Fairheaven LT '80 Cop Cruiser / Daniel Zhabotinsky / CC BY 4.0）を、ゲーム用に軽く・無地にする。
// 元ファイル: assets-src/models/fairheaven_lt_80_cop_cruiser_-_low_poly_model.glb（約 16MB）
// 出力:       src/assets/models/cop.glb
//
// 改変内容：
//   - 車のエンブレム（バッジ）の部品を削除
//   - ナンバープレートを無地に（実在の州名が入っていたため）
//   - 車体テクスチャの「POLICE」表記・番号・標語・国旗・「911」表記を塗りつぶし（白黒ツートンは残す）
//   - タイヤ側面の銘柄の文字をぼかす
//   - テクスチャを縮小して JPEG 化（車体 1024px、その他 512px）、スペキュラー/クリアコートの拡張を削除
//
// 使い方（このツールだけ追加のパッケージが要る。package.json は変えない）:
//   npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 sharp
//   node scripts/tools/optimize-cop-model.mjs
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup } from '@gltf-transform/functions';
import sharp from 'sharp';
import { statSync } from 'node:fs';

const SRC = 'assets-src/models/fairheaven_lt_80_cop_cruiser_-_low_poly_model.glb';
const OUT = 'src/assets/models/cop.glb';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'sharp': sharp });
const doc = await io.read(SRC);
const root = doc.getRoot();

// 1) エンブレムの部品を削除
for (const n of root.listNodes()) {
  if (/Badges/i.test(n.getName())) { console.log('remove', n.getName()); n.dispose(); }
}

// 2) テクスチャの書き換え（ピクセル単位）
async function editImage(tex, fn) {
  const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  await fn(data, info.width, info.height);
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  tex.setImage(new Uint8Array(png)).setMimeType('image/png');
}
const fillRect = (d, w, x0, y0, x1, y1, c) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; }
};
const sample = (d, w, x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };

for (const m of root.listMaterials()) {
  const name = m.getName();
  const tex = m.getBaseColorTexture();
  if (!tex) continue;
  if (name === 'Fairheaven_LT80_Bodymat') {
    tex.setName('body');
    await editImage(tex, (d, w, h) => {
      const k = w / 2048; // 座標は 2048px 基準で書いてある
      const R = (a) => a.map((v) => Math.round(v * k));
      const white = sample(d, w, Math.round(700 * k), Math.round(1100 * k));
      const black = sample(d, w, Math.round(200 * k), Math.round(600 * k));
      // 白い面の上の文字（POLICE・番号・標語）
      for (const r of [[770, 690, 1040, 840], [770, 1790, 1040, 1965]]) fillRect(d, w, ...R(r), white);
      // 黒い面の上の文字と国旗
      for (const r of [[450, 215, 690, 270], [50, 1225, 105, 1425], [580, 805, 675, 865], [585, 1785, 685, 1845], [1695, 785, 1855, 865], [1695, 1775, 1855, 1855]]) fillRect(d, w, ...R(r), black);
    });
  } else if (name === 'Numberplates_Misk_U') {
    // ナンバープレート：無地の明るいグレー
    await editImage(tex, (d, w, h) => fillRect(d, w, 0, 0, w, h, [205, 208, 214]));
  } else if (name === 'RB1c_Tire_1k') {
    // タイヤ側面の文字の輪（中心 ≒ (481,655)、半径 185〜480 px @1024）をぼかす。色と粗さの両方のテクスチャに行う
    for (const t of [tex, m.getMetallicRoughnessTexture()].filter(Boolean)) {
      const { data, info } = await sharp(Buffer.from(t.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const blurred = await sharp(Buffer.from(t.getImage())).ensureAlpha().blur(16).raw().toBuffer();
      const k = info.width / 1024;
      const cx = 481 * k, cy = 655 * k, r0 = 185 * k, r1 = 480 * k;
      for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
        const r = Math.hypot(x - cx, y - cy);
        if (r > r0 && r < r1) { const i = (y * info.width + x) * 4; for (let c = 0; c < 3; c++) data[i + c] = blurred[i + c]; }
      }
      const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
      t.setImage(new Uint8Array(png)).setMimeType('image/png');
    }
  }
}

// 3) 重い拡張（スペキュラー・クリアコート）を外す
for (const ext of root.listExtensionsUsed()) {
  if (/KHR_materials_(specular|clearcoat)/.test(ext.extensionName)) { console.log('drop', ext.extensionName); ext.dispose(); }
}

// 4) 縮小・JPEG 化・不要データの削除
await doc.transform(prune(), dedup());
// ライト・ガラスの柄は細かいので 1024px、車体も 1024px、その他は 512px
const big = new Set();
for (const m of root.listMaterials()) {
  if (/Bodymat|Lights_and_Glass/.test(m.getName()) && m.getBaseColorTexture()) big.add(m.getBaseColorTexture());
}
for (const tex of root.listTextures()) {
  const size = big.has(tex) ? 1024 : 512;
  const jpg = await sharp(Buffer.from(tex.getImage())).resize(size, size, { fit: 'fill' }).flatten({ background: '#000000' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  tex.setImage(new Uint8Array(jpg)).setMimeType('image/jpeg').setURI('');
}
await doc.transform(prune());
await io.write(OUT, doc);
console.log(OUT, (statSync(OUT).size / 1024 / 1024).toFixed(2), 'MB', '/ textures', root.listTextures().length);
