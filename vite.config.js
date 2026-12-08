import { defineConfig } from 'vite';

// base './' để chạy được ở GitHub Pages (thư mục con) lẫn máy cục bộ.
export default defineConfig({
  base: './',
  // Giờ build (giờ VN), hiện ở màn hình chính để biết máy đang chạy bản nào
  define: {
    __BUILD__: JSON.stringify(new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })),
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  worker: { format: 'es' },
});
