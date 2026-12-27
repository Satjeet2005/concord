import { createReadStream, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { reactRouter } from '@react-router/dev/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

/**
 * Dev only (`apply: 'serve'`): serves the generator PDFs at /__dev/pdf/<case>/<file> so the viewer can
 * show real documents next to their real citations. Never part of a build. The datagen output
 * folder is CONCORD_DATAGEN_OUT (default ../concord/datagen/out, relative to the repo root).
 */
function devPdfs(): Plugin {
  const root = resolve(
    import.meta.dirname,
    '../..',
    process.env.CONCORD_DATAGEN_OUT ?? '../concord/datagen/out',
  );
  return {
    name: 'concord-dev-pdfs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/pdf', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\/+/, '');
        const file = resolve(root, 'dev/docs', rel);
        if (!/^[\w.-]+\/[\w.-]+\.pdf$/.test(rel) || !file.startsWith(root) || !existsSync(file))
          return next();
        res.setHeader('content-type', 'application/pdf');
        createReadStream(file).pipe(res);
      });
    },
  };
}

/**
 * Dev only (`server` is ignored by `vite build`): forwards the API paths to a deployed API so the
 * browser stays same-origin and there is no CORS. WebSockets are proxied too (the BatchAgent).
 * Set CONCORD_PROXY_TARGET to point somewhere else; `pnpm dev:staging` uses the default.
 */
const proxyTarget =
  process.env.CONCORD_PROXY_TARGET ?? 'https://concord-api-staging.satjeet2005.workers.dev';
const proxied = { target: proxyTarget, changeOrigin: true, secure: true, ws: true };

export default defineConfig({
  plugins: [tailwindcss(), reactRouter(), devPdfs()],
  server: { proxy: { '/v1': proxied, '/agents': proxied } },
});
