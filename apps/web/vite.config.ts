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

export default defineConfig({ plugins: [tailwindcss(), reactRouter(), devPdfs()] });
