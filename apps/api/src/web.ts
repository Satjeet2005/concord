/**
 * The web app, served from the Worker's static assets (T-27). The Worker runs first for every path
 * except `/assets/*` (wrangler `run_worker_first`), which the assets service answers itself, so a
 * hashed file that does not exist is a plain 404. A deploy replaces the hashed chunks; a browser
 * holding the old page asks for old names, and an HTML page answered under a JavaScript URL with a
 * year-long immutable header would keep that failure alive. Navigations fall back to index.html
 * here, with no-cache; anything else unknown is a 404.
 */
export async function serveWeb(
  request: Request,
  assets: Pick<Fetcher, 'fetch'> | undefined,
): Promise<Response> {
  const notFound = () => new Response('Not found', { status: 404 });
  if (!assets || (request.method !== 'GET' && request.method !== 'HEAD')) return notFound();
  const res = await assets.fetch(request);
  if (res.status !== 404) return res;
  // Only a page navigation falls back to the app: the client router knows the route.
  const wantsPage = (request.headers.get('accept') ?? '').includes('text/html');
  if (!wantsPage) return res;
  const url = new URL(request.url);
  // `/`, not `/index.html`: the assets service redirects the file name to the root.
  const index = await assets.fetch(new Request(new URL('/', url), request));
  if (index.status !== 200) return notFound();
  const headers = new Headers(index.headers);
  headers.set('cache-control', 'no-cache');
  return new Response(index.body, { status: 200, headers });
}
