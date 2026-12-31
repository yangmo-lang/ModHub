import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import i18n from './scripts/i18n-babel.cjs';

/** 翻譯核心和主程序共用同一個檔案（CommonJS）：給介面用時改成 ES 模組 */
const sharedCore = {
  name: 'modhub-i18n-core',
  enforce: 'pre',
  transform: (code, id) => (/electron[\\/]i18n[\\/]core\.cjs$/.test(id) ? { code: code.replace('module.exports =', 'export default'), map: null } : null),
};

export default defineConfig({
  plugins: [sharedCore, react({ babel: { plugins: [i18n] } })],
  base: './',
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true },
  // 前端單元測試（npm run test:ui）：純函式與元件，用 jsdom 模擬瀏覽器；window.modhub 在測試裡自己塞假的
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['src/test-setup.js'],
    testTimeout: 15000, // 要比 test-setup.js 的等待時間長
    // npm run coverage：覆蓋率報告（文字摘要 + coverage/ui/index.html）
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/__tests__/**', 'src/test-setup.js', 'src/main.jsx'],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: 'coverage/ui',
    },
  },
});
