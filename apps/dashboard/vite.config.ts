import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 仪表盘本地端口 5174；/api 代理到 cloudflare-worker 本地 dev（8787）
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      "/api": "http://localhost:8787",
    },
  },
});
