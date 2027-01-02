import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { Connect, Plugin } from 'vite';
import canopy from './api/canopy';
import landcover from './api/landcover';

// The address the site is published at, for the link preview in index.html.
process.env.VITE_SITE_URL ??= 'https://worldcloner.app';

/** On the published site /api/landcover and /api/canopy are hosted functions; this answers the same addresses during development. */
function landcoverRelay(): Plugin {
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    const relay = req.url?.startsWith('/api/landcover') ? landcover : req.url?.startsWith('/api/canopy') ? canopy : null;
    if (!relay) return next();
    relay(new Request(`http://localhost${req.url}`, { method: req.method })).then(async (answer) => {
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
