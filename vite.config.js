import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    build: { outDir: 'build/web', emptyOutDir: true, chunkSizeWarningLimit: 650 },
    server: { port: 8421, strictPort: true, proxy: { '/api': { target: env.SMART_GLOVE_API_PROXY || 'http://127.0.0.1:8420', changeOrigin: true } } },
  };
});
