import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { RequestGate } from './budget';
import type { ModelHandle } from './call';

/** How long the AI Gateway may serve an identical request from cache (minimum 60, maximum one month). */
export const CACHE_TTL_SECONDS = 3600;

export interface GatewayOptions {
  apiKey: string;
  modelId: string;
  /** Cloudflare AI Gateway: leave out to call Google directly. */
  gateway?: { accountId: string; gatewayId: string; token: string };
  fetchImpl?: typeof fetch;
  /** A per-batch request budget: reserved before each request, refunded on a cache hit. */
  gate?: RequestGate;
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
    await o.gate?.reserve();
    const res = await base(input, init);
    hit = (res.headers.get('cf-aig-cache-status') ?? '').toUpperCase() === 'HIT';
    if (hit) await o.gate?.refund();
    return res;
  };
  const provider = createGoogleGenerativeAI({
    apiKey: o.apiKey,
    ...(o.gateway
      ? {
          baseURL: `https://gateway.ai.cloudflare.com/v1/${o.gateway.accountId}/${o.gateway.gatewayId}/google-ai-studio/v1beta`,
          headers: {
            'cf-aig-authorization': `Bearer ${o.gateway.token}`,
            // Without a TTL the gateway keeps an entry for 5 minutes; an hour covers a repeated demo run.
            'cf-aig-cache-ttl': String(CACHE_TTL_SECONDS),
          },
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
