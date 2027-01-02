import { z } from 'zod';

/** Pipeline purposes that call a model. Embeddings are configured separately. */
export const Purpose = z.enum(['classify', 'extract', 'agent', 'ask']);
export type Purpose = z.infer<typeof Purpose>;

const PosInt = z.number().int().positive();

export const ModelEntry = z.object({
  provider: z.enum(['google', 'workers-ai']),
  /** Id sent to the provider. */
  modelId: z.string().min(1),
  /** Published free-tier limits, per project. Throttling is derived from these. */
  rpm: PosInt,
  tpm: PosInt.optional(),
  /** Requests per day. Resets at midnight Pacific for Gemini. */
  rpd: PosInt.optional(),
  /** Workers AI is metered in Neurons per day (resets 00:00 UTC), not requests. */
  dailyNeurons: PosInt.optional(),
  /** Stay under this percentage of each limit. */
  throttlePct: z.number().int().min(1).max(100),
});
export type ModelEntry = z.infer<typeof ModelEntry>;

/** KV key `config:models`. Each purpose has a fallback chain of model keys, tried in order. */
export const ModelsConfig = z
  .object({
    version: z.literal(1),
    models: z.record(z.string(), ModelEntry),
    purposes: z.object({
      classify: z.array(z.string()).min(1),
      extract: z.array(z.string()).min(1),
      agent: z.array(z.string()).min(1),
      ask: z.array(z.string()).min(1),
    }),
    embed: z.string().min(1),
    /** Daily usage is one row per model per Pacific date in this D1 table (decision 0015). */
    usage: z.object({
      store: z.literal('d1'),
      table: z.literal('model_usage'),
      resetTimeZone: z.literal('America/Los_Angeles'),
    }),
  })
  .superRefine((cfg, ctx) => {
    for (const [purpose, chain] of Object.entries(cfg.purposes)) {
      for (const key of chain) {
        if (!(key in cfg.models)) {
          ctx.addIssue({
            code: 'custom',
            path: ['purposes', purpose],
            message: `unknown model key "${key}"`,
          });
        }
      }
    }
  });
export type ModelsConfig = z.infer<typeof ModelsConfig>;

/** Requests per minute we allow ourselves: throttlePct of the limit, rounded down, at least 1. */
export function effectiveRpm(m: Pick<ModelEntry, 'rpm' | 'throttlePct'>): number {
  return Math.max(1, Math.floor((m.rpm * m.throttlePct) / 100));
}

const MicroUsd = z.number().int().nonnegative();
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

/** USD per 1M tokens, in micro-USD ($0.30 is 300_000). */
const Rate = z.object({
  inputPer1MTokMicroUsd: MicroUsd,
  outputPer1MTokMicroUsd: MicroUsd,
});

/** A reference price with an inclusive effective window. A null bound is open-ended. */
export const PriceEntry = Rate.extend({
  validFrom: IsoDate.nullable(),
  validTo: IsoDate.nullable(),
});
export type PriceEntry = z.infer<typeof PriceEntry>;

/** True if `date` (YYYY-MM-DD, compared as text) falls inside the entry's window. */
function covers(e: PriceEntry, date: string): boolean {
  return (e.validFrom === null || e.validFrom <= date) && (e.validTo === null || date <= e.validTo);
}

/** The reference price in force on `date`, or undefined if none covers it. Pick by each call's date. */
export function priceOn(
  entries: readonly PriceEntry[] | null | undefined,
  date: string,
): PriceEntry | undefined {
  return entries?.find((e) => covers(e, date));
}

/**
 * KV key `config:prices`. `billed` is what we actually pay (0 on free tiers). `paidEquivalent` is a
 * reference price, with effective dates, so reports can show what a run would cost on a paid plan.
 * `source` records where the numbers came from; the page prints no last-updated date, so `readOn`
 * is the date we read it. Standard tier only (no batch, flex or caching discounts).
 */
export const PricesConfig = z.object({
  version: z.literal(1),
  currency: z.literal('USD'),
  /** Exchange rate for INR reports; null until set. */
  usdToInr: z.number().positive().nullable(),
  source: z.object({ url: z.url(), readOn: IsoDate, tier: z.literal('standard') }),
  models: z.record(
    z.string(),
    z
      .object({ billed: Rate, paidEquivalent: z.array(PriceEntry).min(1).nullable() })
      .superRefine((m, ctx) => {
        const entries = m.paidEquivalent ?? [];
        for (const [i, e] of entries.entries()) {
          if (e.validFrom !== null && e.validTo !== null && e.validFrom > e.validTo) {
            ctx.addIssue({
              code: 'custom',
              path: ['paidEquivalent', i],
              message: 'validFrom is after validTo',
            });
          }
        }
        // Order by start (open start first); each window must end before the next one starts.
        const sorted = [...entries].sort((a, b) =>
          (a.validFrom ?? '').localeCompare(b.validFrom ?? ''),
        );
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1];
          const next = sorted[i];
          if (!prev || !next) continue;
          if (prev.validTo === null || next.validFrom === null || prev.validTo >= next.validFrom) {
            ctx.addIssue({
              code: 'custom',
              path: ['paidEquivalent'],
              message: 'price windows overlap',
            });
          }
        }
      }),
  ),
});
export type PricesConfig = z.infer<typeof PricesConfig>;

/**
 * KV key `config:limits`. Caps on the public sample route. The per-IP limit protects against one
 * caller; the daily cap protects the Gemini free-tier quota (500 requests a day) from many callers.
 */
export const LimitsConfig = z.object({
  version: z.literal(1),
  sample: z.object({
    /** Calls to POST /v1/batches/sample per IP per UTC minute. */
    perIpPerMinute: PosInt,
    /** Sample batches created per UTC day by the public, across every caller. */
    batchesPerDay: PosInt,
    /**
     * Sample batches per UTC day for the CI token (the deploy E2E and measurements), counted apart so
     * they never take a public slot. Public and internal together stay within the write budget
     * (decision 0052).
     */
    internalBatchesPerDay: PosInt.default(10),
  }),
  /** A hard cap on provider requests one batch may make across all its Workflow instances (a cache hit is refunded). */
  batch: z.object({ geminiRequests: PosInt }).default({ geminiRequests: 80 }),
  /** Calls to POST /v1/ask per IP per UTC minute. */
  ask: z.object({ perIpPerMinute: PosInt }).default({ perIpPerMinute: 6 }),
  /** Visitor tokens (decision 0048): requests per token per UTC minute, and Ask questions per UTC day across all visitors. */
  visitor: z
    .object({ perTokenPerMinute: PosInt, askPerDay: PosInt })
    .default({ perTokenPerMinute: 120, askPerDay: 10 }),
});
export type LimitsConfig = z.infer<typeof LimitsConfig>;
