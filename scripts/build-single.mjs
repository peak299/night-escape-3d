// 1 ファイル版（night-escape-3d-play.html）を作る。
// ふつうのビルドと同じ中身を、JS・CSS・パトカーのモデル（GLB）まで全部 1 つの HTML に埋め込む。
// ダブルクリックで開くだけで遊べる（ネット接続・サーバー不要）。
//   npm run build:single
import { build } from 'vite';
import { readFileSync, writeFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist-single');
const outFile = join(root, 'night-escape-3d-play.html');

await build({
  root,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    assetsInlineLimit: () => true, // GLB なども data: URL にして JS へ埋め込む
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

let html = readFileSync(join(outDir, 'index.html'), 'utf8');
const read = (p) => readFileSync(join(outDir, p.replace(/^\.\//, '')), 'utf8');
// <script> の中に入れても HTML として壊れないようにする
const safe = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

html = html.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => `<script type="module">\n${safe(read(src))}\n</script>`);
html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => `<style>\n${read(href)}\n</style>`);

if (/(src|href)="\.\/assets\//.test(html)) throw new Error('埋め込めなかったファイルが残っています');
const left = readdirSync(join(outDir, 'assets')).filter((f) => !/\.(js|css)$/.test(f));
if (left.length) throw new Error('JS に埋め込まれなかったアセット: ' + left.join(', '));

writeFileSync(outFile, html);
rmSync(outDir, { recursive: true, force: true });
console.log(`OK: ${outFile} (${(statSync(outFile).size / 1048576).toFixed(2)} MB)`);
