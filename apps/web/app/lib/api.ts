import { hc } from 'hono/client';
// The emitted declarations, not the sources: `tsc -b ../api` runs first (see the typecheck script).
// Importing sources would pull Worker-only types (D1, KV) into the DOM program and clash.
import type { app } from '../../../api/dist/src/app';

/**
 * The typed client comes from the Hono app type itself, so a route change breaks the build here.
 * FINDING for the API session: apps/api/src/app.ts registers routes with separate `app.route(...)`
 * statements, which leaves the schema type blank, so `hc` resolves to `unknown` today. Chain them
 * (`export const app = new Hono().route(...).route(...)`) and this becomes fully typed. Until then
 * endpoints.ts (zod-parsed fetch over the contracts) is what the screens call.
 */
export type AppType = typeof app;
export type ApiClient = ReturnType<typeof hc<AppType>>;

export function createApi(
  baseUrl: string,
  getToken: () => string | null,
  fetchImpl?: typeof fetch,
): ApiClient {
  return hc<AppType>(baseUrl, {
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
    headers: (): Record<string, string> => {
      const token = getToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
  });
}
