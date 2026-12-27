import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The address the site is published at, for the link preview in index.html.
process.env.VITE_SITE_URL ??= 'https://minecraft-world-cloner.vercel.app';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30000 },
});
