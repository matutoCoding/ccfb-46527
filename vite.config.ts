import { defineConfig } from 'vite';

// 极光天穹 Aurora Sky Lab
// - 纯前端 TypeScript 应用，无运行时框架依赖
// - Web Worker 由 Vite 原生打包（new Worker(new URL(...), { type: 'module' })）
// - base './' 使构建产物可在任意静态路径下托管
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
});
