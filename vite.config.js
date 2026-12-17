import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true },
  // 前端單元測試（npm run test:ui）：純函式與元件，用 jsdom 模擬瀏覽器；window.modhub 在測試裡自己塞假的
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['src/test-setup.js'],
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
