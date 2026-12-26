import type { Config } from '@react-router/dev/config';

// SPA mode: the API is a separate Worker, so the web app is static assets plus a client router.
// The Cloudflare Vite plugin is added when the deploy ticket needs it (it is not needed to build).
export default { ssr: false, appDirectory: 'app' } satisfies Config;
