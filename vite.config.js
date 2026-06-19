import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const clientPort = Number(process.env.PLAYGROUND_CLIENT_PORT || 3000);
const apiPort = Number(process.env.PLAYGROUND_API_PORT || 3001);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: clientPort,
    strictPort: true,
    proxy: {
      '/api': `http://127.0.0.1:${apiPort}`,
      '/checkout': `http://127.0.0.1:${apiPort}`,
      '/callback': `http://127.0.0.1:${apiPort}`,
      '/payments': `http://127.0.0.1:${apiPort}`,
    },
  },
});
