import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { ModelHandle } from './call';

export interface GatewayOptions {
  apiKey: string;
  modelId: string;
  /** Cloudflare AI Gateway: leave out to call Google directly. */
  gateway?: { accountId: string; gatewayId: string; token: string };
  fetchImpl?: typeof fetch;
}

/**
 * A Gemini model, through the Cloudflare AI Gateway when configured (caching, logs). The gateway's
 * `cf-aig-cache-status` response header says whether a call was served from cache, so a cache hit
 * is not counted against the Gemini quota (decision 0023).
 */
export function googleModel(o: GatewayOptions): ModelHandle {
  let hit = false;
  const base = o.fetchImpl ?? fetch;
  const wrapped: typeof fetch = async (input, init) => {
    const res = await base(input, init);
    hit = (res.headers.get('cf-aig-cache-status') ?? '').toUpperCase() === 'HIT';
    return res;
  };
  const provider = createGoogleGenerativeAI({
    apiKey: o.apiKey,
    ...(o.gateway
      ? {
          baseURL: `https://gateway.ai.cloudflare.com/v1/${o.gateway.accountId}/${o.gateway.gatewayId}/google-ai-studio/v1beta`,
          headers: { 'cf-aig-authorization': `Bearer ${o.gateway.token}` },
        }
      : {}),
    fetch: wrapped,
  });
  return {
    model: provider(o.modelId),
    cacheHit: () => {
      const v = hit;
      hit = false;
      return v;
    },
  };
}
