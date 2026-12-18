import {
  effectiveRpm,
  type ModelEntry,
  type ModelsConfig,
  type PricesConfig,
  type Purpose,
  priceOn,
} from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { APICallError, generateText, type LanguageModel, Output } from 'ai';
import type { ZodType } from 'zod';
import { Throttle } from './throttle';

/** One row of `llm_calls`. Ids are deterministic from the step key and attempt (PRD). */
export interface LlmLogRow {
  id: string;
  batchId: string | null;
  invoiceId: string | null;
  purpose: Purpose;
  /** The key in `config:models`, for example `gemini-3.5-flash-lite`. */
  model: string;
  promptVersion: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  /** Billed cost in micro-USD (0 on free tiers). */
  costMicroUsd: number;
  /** What the same tokens cost at the reference price on the call date; null with no price. */
  paidEquivMicroUsd: number | null;
  latencyMs: number;
  cacheHit: boolean;
  createdAt: number;
}

/** Where calls are logged and daily usage is read and counted. */
export interface LlmSink {
  log(row: LlmLogRow): Promise<void>;
  /** Provider requests made today (Pacific date) for this model key. */
  requestsOn(model: string, pacificDay: string): Promise<number>;
  /** One request reached the provider (not counted for a gateway cache hit). */
  recordRequest(
    model: string,
    at: number,
    tokens: { input: number; output: number },
  ): Promise<void>;
}

export interface ModelHandle {
  model: LanguageModel;
  /** True if the most recent response came from the gateway cache. Read once after each call. */
  cacheHit?: () => boolean;
}

export interface LlmDeps {
  models: ModelsConfig;
  prices: PricesConfig | null;
  /** The model for a config key, or null when this runtime cannot build it (the chain skips it). */
  resolve: (key: string) => ModelHandle | null;
  sink: LlmSink;
  throttle?: Throttle;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Retries on a 429 before failing over to the next model. Default 2. */
  retries?: number;
}

export interface LlmRequest<T> {
  purpose: Purpose;
  /** `extract.invoice@v1`: logged as the prompt version. */
  promptVersion: string;
  system: string;
  prompt: string;
  schema: ZodType<T>;
  /** Workflow step name, for the deterministic call id, e.g. `extract:doc_123`. */
  stepKey: string;
  batchId?: string;
  invoiceId?: string;
}

export interface LlmResult<T> {
  output: T;
  model: string;
  cacheHit: boolean;
  inputTokens: number;
  outputTokens: number;
}

/** Every model in the chain is over its daily quota or kept answering 429. Stop and tell the person. */
export class QuotaExhaustedError extends Error {
  readonly code = 'QUOTA_EXHAUSTED';
  constructor(readonly detail: string) {
    super(`No model has quota left: ${detail}`);
    this.name = 'QuotaExhaustedError';
  }
}

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** micro-USD for `tokens` at a price per 1M tokens, rounded half up. */
const cost = (tokens: number, perMillionMicroUsd: number): number =>
  Math.round((tokens * perMillionMicroUsd) / 1_000_000);

async function callId(stepKey: string, attempt: number): Promise<string> {
  const data = new TextEncoder().encode(`${stepKey}|${attempt}`);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return `llm_${[...d.slice(0, 13)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The only way the Worker calls a model (PRD): picks the first model in the purpose's fallback
 * chain that is under its daily quota (80% of the published limit, decision 0006), waits for an
 * RPM slot, asks for structured output at temperature 0, retries a 429 with backoff, fails over on
 * a persistent 429, and logs model, prompt version, tokens, cost and latency. The model is
 * injected, so tests pass the AI SDK's mock and never touch the network.
 */
export async function callLlm<T>(deps: LlmDeps, req: LlmRequest<T>): Promise<LlmResult<T>> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? sleepReal;
  const random = deps.random ?? Math.random;
  // Kept on the deps object so its window survives from one call to the next.
  deps.throttle ??= new Throttle(now, sleep);
  const throttle = deps.throttle;
  const retries = deps.retries ?? 2;
  const chain = deps.models.purposes[req.purpose];
  const skipped: string[] = [];
  let attempt = 0;

  for (const key of chain) {
    const entry: ModelEntry | undefined = deps.models.models[key];
    const handle = deps.resolve(key);
    if (!entry || !handle) {
      skipped.push(`${key}: not available here`);
      continue;
    }
    if (entry.rpd !== undefined) {
      const cap = Math.floor((entry.rpd * entry.throttlePct) / 100);
      const used = await deps.sink.requestsOn(key, pacificDate(now()));
      if (used >= cap) {
        skipped.push(`${key}: ${used} of ${cap} requests used today`);
        continue;
      }
    }

    for (let tryNo = 0; tryNo <= retries; tryNo++) {
      const ticket = await throttle.acquire(key, effectiveRpm(entry));
      const started = now();
      attempt++;
      try {
        const res = await generateText({
          model: handle.model,
          temperature: 0,
          // Retries are ours (below): the SDK's own would sleep for real and hide the 429 from the fallback.
          maxRetries: 0,
          output: Output.object({ schema: req.schema }),
          system: req.system,
          prompt: req.prompt,
        });
        const cacheHit = handle.cacheHit?.() ?? false;
        if (cacheHit) throttle.refund(ticket);
        const input = res.usage.inputTokens ?? 0;
        const output = res.usage.outputTokens ?? 0;
        const at = now();
        const price = deps.prices?.models[key];
        const paid = priceOn(price?.paidEquivalent, new Date(at).toISOString().slice(0, 10));
        await deps.sink.log({
          id: await callId(req.stepKey, attempt),
          batchId: req.batchId ?? null,
          invoiceId: req.invoiceId ?? null,
          purpose: req.purpose,
          model: key,
          promptVersion: req.promptVersion,
          provider: entry.provider,
          inputTokens: input,
          outputTokens: output,
          costMicroUsd: price
            ? cost(input, price.billed.inputPer1MTokMicroUsd) +
              cost(output, price.billed.outputPer1MTokMicroUsd)
            : 0,
          paidEquivMicroUsd: paid
            ? cost(input, paid.inputPer1MTokMicroUsd) + cost(output, paid.outputPer1MTokMicroUsd)
            : null,
          latencyMs: Math.max(0, at - started),
          cacheHit,
          createdAt: at,
        });
        if (!cacheHit) await deps.sink.recordRequest(key, at, { input, output });
        return {
          output: res.output as T,
          model: key,
          cacheHit,
          inputTokens: input,
          outputTokens: output,
        };
      } catch (e) {
        throttle.refund(ticket);
        if (!APICallError.isInstance(e) || e.statusCode !== 429) throw e;
        if (tryNo === retries) {
          skipped.push(`${key}: still rate limited after ${retries + 1} tries`);
          break;
        }
        const retryAfter = Number(e.responseHeaders?.['retry-after']);
        const wait =
          Number.isFinite(retryAfter) && retryAfter >= 0
            ? retryAfter * 1000
            : 1000 * 2 ** tryNo + Math.floor(random() * 500);
        await sleep(wait);
      }
    }
  }
  throw new QuotaExhaustedError(skipped.join('; ') || 'the model chain is empty');
}
