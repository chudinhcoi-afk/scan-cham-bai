import { defineConfig } from 'vite';

// base './' để chạy được ở GitHub Pages (thư mục con) lẫn máy cục bộ.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
