import { LimitsConfig } from '@concord/contracts';
import type { MiddlewareHandler } from 'hono';
import limitsDefault from '../config/limits.default.json';
import type { Env } from './env';
import { problem } from './problem';

/** Limits from KV `config:limits`, else the committed default. A damaged KV value is ignored. */
export async function loadLimits(kv: KVNamespace): Promise<LimitsConfig> {
  const raw = await kv.get('config:limits');
  if (raw) {
    try {
      const parsed = LimitsConfig.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // fall through to the default
    }
  }
  return LimitsConfig.parse(limitsDefault);
}

/**
 * Counts one request in (scope, bucket) and says whether it fits under `cap`. One atomic upsert,
 * so parallel callers never both take the last slot, and a refused call does not raise the count.
 * F6: the Workers rate-limiting binding never refused a call on staging, so limits live in D1.
 */
export async function consume(
  d1: D1Database,
  scope: string,
  bucket: string,
  cap: number,
  now: number,
): Promise<boolean> {
  const row = await d1
    .prepare(
      `INSERT INTO request_counters (scope, bucket, count, updated_at) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (scope, bucket) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at
       WHERE request_counters.count < ?4
       RETURNING count`,
    )
    .bind(scope, bucket, now, cap)
    .first<{ count: number }>();
  return row !== null;
}

/** First in the chain on the public sample route: a per-IP, per-minute limit. */
export const sampleIpLimit: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const limits = await loadLimits(c.env.CONFIG);
  const now = Date.now();
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const ok = await consume(
    c.env.DB,
    `sample:ip:${ip}`,
    new Date(now).toISOString().slice(0, 16),
    limits.sample.perIpPerMinute,
    now,
  );
  if (!ok) {
    return problem(
      c,
      429,
      'RATE_LIMITED',
      'Too many requests; try again in a minute.',
      { scope: 'ip' },
      { 'retry-after': '60' },
    );
  }
  await next();
};

/** `/v1/ask`: a per-IP, per-minute limit (the answer costs model requests). */
export const askIpLimit: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const limits = await loadLimits(c.env.CONFIG);
  const now = Date.now();
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const ok = await consume(
    c.env.DB,
    `ask:ip:${ip}`,
    new Date(now).toISOString().slice(0, 16),
    limits.ask.perIpPerMinute,
    now,
  );
  if (!ok) {
    return problem(
      c,
      429,
      'RATE_LIMITED',
      'Too many questions; try again in a minute.',
      { scope: 'ip' },
      { 'retry-after': '60' },
    );
  }
  await next();
};

/** The public read routes (eval runs): a per-IP, per-minute limit, the same size as a visitor token's. */
export const publicIpLimit: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const limits = await loadLimits(c.env.CONFIG);
  const now = Date.now();
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const ok = await consume(
    c.env.DB,
    `public:ip:${ip}`,
    new Date(now).toISOString().slice(0, 16),
    limits.visitor.perTokenPerMinute,
    now,
  );
  if (!ok) {
    return problem(
      c,
      429,
      'RATE_LIMITED',
      'Too many requests; try again in a minute.',
      { scope: 'ip' },
      { 'retry-after': '60' },
    );
  }
  await next();
};

/**
 * Takes one of today's sample batches (UTC day, when Cloudflare's free-plan D1 and Durable Object
 * limits reset). The public and the internal caller (the CI token) have separate counters and caps.
 * False when none is left.
 */
export async function takeDailySample(
  env: Env,
  opts: { internal?: boolean; now?: number } = {},
): Promise<boolean> {
  const limits = await loadLimits(env.CONFIG);
  const now = opts.now ?? Date.now();
  return consume(
    env.DB,
    opts.internal ? 'sample:internal:day' : 'sample:day',
    new Date(now).toISOString().slice(0, 10),
    opts.internal ? limits.sample.internalBatchesPerDay : limits.sample.batchesPerDay,
    now,
  );
}

/** Takes one of today's Ask questions for visitor tokens (UTC day, shared by every visitor). */
export async function takeVisitorAsk(env: Env, now = Date.now()): Promise<boolean> {
  const limits = await loadLimits(env.CONFIG);
  return consume(
    env.DB,
    'ask:visitor:day',
    new Date(now).toISOString().slice(0, 10),
    limits.visitor.askPerDay,
    now,
  );
}
