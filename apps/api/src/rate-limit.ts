import type { MiddlewareHandler } from 'hono';
import type { Env } from './env';
import { problem } from './problem';

/**
 * Per-IP limit through the Workers rate-limiting binding. The client address comes from
 * `cf-connecting-ip`, which Cloudflare sets; with no header (local runs) all callers share one key.
 */
export const rateLimit: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const key = c.req.header('cf-connecting-ip') ?? 'local';
  const { success } = await c.env.RATE_LIMITER.limit({ key });
  if (!success) {
    c.header('Retry-After', '60');
    return problem(c, 429, 'RATE_LIMITED', 'Too many requests; try again in a minute.');
  }
  await next();
};
