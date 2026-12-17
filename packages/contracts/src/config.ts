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
    usage: z.object({
      store: z.literal('kv'),
      /** Daily usage counter key; the date is the Pacific-time date. */
      keyPattern: z.string().includes('{model}').includes('{pacificDate}'),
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

const Rate = z.object({
  inputPer1MTokMicroInr: z.number().int().nonnegative(),
  outputPer1MTokMicroInr: z.number().int().nonnegative(),
});

/**
 * KV key `config:prices`. `billed` is what we actually pay (0 on free tiers).
 * `paidEquivalent` is a reference price so reports can show what a run would cost on a paid plan.
 */
export const PricesConfig = z.object({
  version: z.literal(1),
  currency: z.literal('INR'),
  /** Exchange rate used to convert reference USD prices; null until set. */
  usdToInr: z.number().positive().nullable(),
  models: z.record(z.string(), z.object({ billed: Rate, paidEquivalent: Rate.nullable() })),
});
export type PricesConfig = z.infer<typeof PricesConfig>;
