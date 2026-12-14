/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: './',
  test: { include: ['tests/**/*.test.ts'] },
  build: {
    target: mode === 'android' ? 'chrome80' : 'es2022',
    // three.js 한 덩어리가 약 650KB(gzip 165KB) — 경고 한도를 그 위로
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three')) return 'three';
        },
      },
    },
  },
}));
