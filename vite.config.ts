import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    // 监听 0.0.0.0：同时支持本机 localhost 与同一 Wi-Fi 下的手机浏览器真机访问
    host: '0.0.0.0',
    port: 5173,
    open: false,
  },
});
