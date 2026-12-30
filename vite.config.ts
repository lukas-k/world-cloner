import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { Connect, Plugin } from 'vite';
import landcover from './api/landcover';

// The address the site is published at, for the link preview in index.html.
process.env.VITE_SITE_URL ??= 'https://worldcloner.app';

/** On the published site /api/landcover is a hosted function; this answers the same address during development. */
function landcoverRelay(): Plugin {
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url?.startsWith('/api/landcover')) return next();
    landcover(new Request(`http://localhost${req.url}`, { method: req.method })).then(async (answer) => {
      res.statusCode = answer.status;
      answer.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(Buffer.from(await answer.arrayBuffer()));
    }, next);
  };
  return { name: 'landcover-relay', configureServer: (server) => void server.middlewares.use(serve), configurePreviewServer: (server) => void server.middlewares.use(serve) };
}

export default defineConfig({
  plugins: [react(), landcoverRelay()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30000 },
});
