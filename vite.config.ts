import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // PRIVEX_API_URL (from the environment or a .env file) overrides where /api is forwarded.
  const api = loadEnv(mode, '.', 'PRIVEX_').PRIVEX_API_URL || 'http://127.0.0.1:8000';
  return {
    plugins: [react()],
    // The API is served under /api; in development Vite forwards it so cookies stay same-origin.
    server: { port: 5173, proxy: { '/api': { target: api, changeOrigin: false } } },
    preview: { port: 4173, proxy: { '/api': { target: api, changeOrigin: false } } },
    build: {
      rollupOptions: {
        output: {
          // Keep large third-party libraries in their own cacheable chunks.
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            charts: ['recharts'],
            icons: ['lucide-react'],
            motion: ['motion/react'],
          },
        },
      },
      chunkSizeWarningLimit: 600,
    },
  };
});
