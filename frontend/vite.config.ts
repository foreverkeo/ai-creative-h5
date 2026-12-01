import { resolve } from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // 多入口配置：打包后可分别作为独立 H5 应用与管理后台部署
      input: {
        portal: resolve(__dirname, 'index.html'),
        model3d: resolve(__dirname, '3d.html'),
        music: resolve(__dirname, 'music.html'),
        admin: resolve(__dirname, 'admin.html'),
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
