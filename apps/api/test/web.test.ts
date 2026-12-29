import { describe, expect, it } from 'vitest';
import { serveWeb } from '../src/web';

const files: Record<string, { body: string; type: string }> = {
  '/index.html': { body: '<html>app</html>', type: 'text/html' },
  '/favicon.svg': { body: '<svg/>', type: 'image/svg+xml' },
};
const assets = {
  fetch: async (req: Request | string | URL) => {
    const url = new URL(typeof req === 'string' || req instanceof URL ? req : req.url);
    // Like the real assets service: the file name redirects to the root.
    if (url.pathname === '/index.html') return new Response(null, { status: 307 });
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    const f = files[path];
    return f
      ? new Response(f.body, { headers: { 'content-type': f.type } })
      : new Response('nope', { status: 404 });
  },
} as unknown as Fetcher;

const get = (path: string, accept = 'text/html,application/xhtml+xml') =>
  serveWeb(new Request(`https://x.test${path}`, { headers: { accept } }), assets);

describe('serveWeb', () => {
  it('serves a file that exists as it is', async () => {
    const r = await get('/favicon.svg', '*/*');
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('<svg/>');
  });

  it('answers a deep link with index.html, revalidated every time', async () => {
    for (const p of ['/queue', '/queue/inv_123', '/live?batch=bat_1', '/drop']) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
      expect(await r.text()).toBe('<html>app</html>');
      expect(r.headers.get('cache-control')).toBe('no-cache');
    }
  });

  it('a missing file is a 404, never index.html: an old chunk name after a deploy', async () => {
    const r = await get('/assets/old-chunk-1a2b3c.js', '*/*');
    expect(r.status).toBe(404);
    expect(await r.text()).not.toContain('<html');
    // even a browser that sent a page Accept header for a script is not given the app
    expect((await get('/robots.txt', '*/*')).status).toBe(404);
  });

  it('only GET and HEAD are served, and no assets binding is a 404', async () => {
    const post = await serveWeb(new Request('https://x.test/queue', { method: 'POST' }), assets);
    expect(post.status).toBe(404);
    expect((await serveWeb(new Request('https://x.test/'), undefined)).status).toBe(404);
  });
});
