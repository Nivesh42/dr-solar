import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@shared': path.resolve(__dirname, '../../packages/shared/src') } },
  server: {
    port: 5173,
    host: true,
    fs: { allow: [path.resolve(__dirname, '../..')] },
    proxy: { '/api': 'http://localhost:4000', '/files': 'http://localhost:4000' },
  },
});
