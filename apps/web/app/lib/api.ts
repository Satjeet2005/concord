import { hc } from 'hono/client';
// The emitted declarations, not the sources: `tsc -b ../api` runs first (see the typecheck script).
// Importing sources would pull Worker-only types (D1, KV) into the DOM program and clash.
import type { AppType } from '../../../api/dist/src/app';

export type { AppType };
export type ApiClient = ReturnType<typeof hc<AppType>>;

/** Typed from the API's chained routes (decision 0031), so a route change breaks the build here. */
export function createApi(
  baseUrl: string,
  getToken: () => string | null,
  fetchImpl?: typeof fetch,
  getExtraHeaders?: () => Record<string, string>,
): ApiClient {
  return hc<AppType>(baseUrl, {
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
    headers: (): Record<string, string> => {
      const token = getToken();
      return token ? { Authorization: `Bearer ${token}`, ...(getExtraHeaders?.() ?? {}) } : {};
    },
  });
}
