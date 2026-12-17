import { defineConfig } from 'vite';

export default defineConfig({
  // 相対パスで出力するので、GitHub Pages のサブパス（/night-escape-3d/）でもそのまま動く
  base: './',
  build: {
    target: 'es2022', // モデル読み込みを待つため top-level await を使う
    chunkSizeWarningLimit: 1500,
  },
});
