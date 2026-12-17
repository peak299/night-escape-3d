import { defineConfig } from 'vite';

export default defineConfig({
  // 相対パスで出力するので、GitHub Pages のサブパス（/night-escape-3d/）でもそのまま動く
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1500,
  },
});
