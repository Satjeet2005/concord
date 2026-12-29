import {
  effectiveRpm,
  type ModelEntry,
  type ModelsConfig,
  type PricesConfig,
  type Purpose,
  priceOn,
} from '@concord/contracts';
import { pacificDate } from '@concord/core';
import {
  APICallError,
  generateText,
  type LanguageModel,
  NoObjectGeneratedError,
  Output,
  stepCountIs,
  type ToolSet,
} from 'ai';
import type { ZodType } from 'zod';
import { asBudgetError } from './budget';
import { MAX_REPLAY_WAIT_MS, type ReplayRequest, type ReplayStore, replayKey } from './replay';
import { type RpmGate, Throttle } from './throttle';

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
  /** `replay`: answered from a recorded response, no provider request (decision 0043). */
  source: 'live' | 'replay';
  /** Provider requests this call made, 429 retries included (0 for a replay). */
  attempts: number;
  /** Model steps of the last request (the agent's tool loop has several; 0 for a replay). */
  steps: number;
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
  throttle?: RpmGate;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Retries on a 429 before failing over to the next model. Default 2. */
  retries?: number;
  /**
   * `schema` (default): the provider enforces the response schema. `json`: plain JSON output that
   * `callLlm` parses and validates with the same zod schema (for a provider that rejects the schema).
   */
  outputMode?: 'schema' | 'json';
  /** Called right before each request is sent (after the RPM slot); throw to stop, e.g. a run budget. */
  beforeRequest?: () => void;
  /** Recorded responses for the sample documents. Absent: every call goes to the provider. */
  replay?: ReplayStore;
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
  /** Read-only tools for a multi-step call (the exception agent). Each step is one provider request. */
  tools?: ToolSet;
  /** Step cap with tools. Default 6. */
  maxSteps?: number;
  /** Cap on output tokens per step. */
  maxOutputTokens?: number;
  /** Overrides `deps.outputMode` for this call. Tools and a response schema do not mix on Gemini, so the agent uses `json`. */
  outputMode?: 'schema' | 'json';
  /** Called after each step with the tool calls it made (best-effort progress, never awaited for the result). */
  onStep?: (step: { toolCalls: Array<{ toolName: string; input: unknown }> }) => void;
  /** Aborts the call (the agent's 45 s budget). */
  abortSignal?: AbortSignal;
  /** Set when the call is about a document that may have a recording. */
  replay?: ReplayRequest;
}

export interface LlmResult<T> {
  output: T;
  model: string;
  cacheHit: boolean;
  inputTokens: number;
  outputTokens: number;
  /** True when a recording answered; nothing was sent to the provider. */
  replayed?: boolean;
  /** The `meta` stored with the recording that answered (see `ReplayRequest.meta`). */
  meta?: unknown;
  /** For a live call about a sample document with `deferRecord`: stores the result once the caller accepts it. */
  record?: (output?: unknown) => Promise<void>;
}

/** The model answered, but not with JSON that fits the schema (plain JSON mode). */
export class ModelOutputError extends Error {
  readonly code = 'MODEL_OUTPUT_INVALID';
  constructor(detail: string) {
    super(`Model output is not valid: ${detail}`);
    this.name = 'ModelOutputError';
  }
}

/**
 * A 4xx other than 429: the provider refused this request itself (a schema it cannot serve, a bad
 * key, a bad model id). Sending it again, or the next document, fails the same way.
 */
export const isFatalProviderError = (e: unknown): e is APICallError =>
  APICallError.isInstance(e) &&
  e.statusCode !== undefined &&
  e.statusCode >= 400 &&
  e.statusCode < 500 &&
  e.statusCode !== 429;

function parseJsonText<T>(text: string, schema: ZodType<T>): T {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  if (body === '') throw new ModelOutputError('the reply is empty');
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    // A model sometimes wraps the object in a sentence. Take the outermost braces; the schema
    // still decides whether what is inside is valid.
    const from = body.indexOf('{');
    const to = body.lastIndexOf('}');
    try {
      raw = from >= 0 && to > from ? JSON.parse(body.slice(from, to + 1)) : undefined;
    } catch {
      raw = undefined;
    }
    if (raw === undefined) throw new ModelOutputError('the reply is not JSON');
  }
  const r = schema.safeParse(raw);
  if (!r.success)
    throw new ModelOutputError(
      r.error.issues
        .map((i) => i.message)
        .slice(0, 3)
        .join('; '),
    );
  return r.data;
}

/** Every model in the chain is over its daily quota or kept answering 429. Stop and tell the person. */
export class QuotaExhaustedError extends Error {
  readonly code = 'QUOTA_EXHAUSTED';
  /**
   * True when the cause is a 429 that may pass in a minute or two (not a spent daily quota, a missing
   * model or a spent batch budget): the caller may try the same document again later.
   */
  readonly transient: boolean;
  constructor(readonly detail: string) {
    super(`No model has quota left: ${detail}`);
    this.name = 'QuotaExhaustedError';
    this.transient = detail.includes('still rate limited');
  }
}

/** A transient quota failure, also after a Workflow step rethrew it (the class may not survive; the text does). */
export const isTransientQuota = (e: unknown): boolean =>
  e instanceof QuotaExhaustedError
    ? e.transient
    : e instanceof Error &&
      e.message.startsWith('No model has quota left') &&
      e.message.includes('still rate limited');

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
  const maxSteps = req.maxSteps ?? 6;
  const chain = deps.models.purposes[req.purpose];
  const skipped: string[] = [];
  let attempt = 0;

  // A sample document with a recording is answered from it: no throttle, no gate, no provider request.
  const sample =
    req.replay && deps.replay && (await deps.replay.isSample(req.replay.docHash))
      ? { store: deps.replay, ...req.replay }
      : null;
  if (sample) {
    for (const key of chain) {
      const rec = await sample.store.get(
        replayKey(sample.docHash, req.promptVersion, key, sample.kind),
      );
      if (!rec) continue;
      const parsed = req.schema.safeParse(rec.output);
      if (!parsed.success) continue; // a recording the schema no longer accepts is as good as none
      const entry = deps.models.models[key];
      const started = now();
      for (const c of rec.toolCalls) req.onStep?.({ toolCalls: [c] });
      await sleep(Math.min(Math.max(rec.latencyMs, 0), MAX_REPLAY_WAIT_MS));
      await deps.sink.log({
        id: await callId(req.stepKey, ++attempt),
        batchId: req.batchId ?? null,
        invoiceId: req.invoiceId ?? null,
        purpose: req.purpose,
        model: key,
        promptVersion: req.promptVersion,
        provider: entry?.provider ?? 'replay',
        inputTokens: rec.inputTokens,
        outputTokens: rec.outputTokens,
        costMicroUsd: 0,
        paidEquivMicroUsd: null,
        latencyMs: Math.max(0, now() - started),
        cacheHit: false,
        source: 'replay',
        attempts: 0,
        steps: 0,
        createdAt: now(),
      });
      return {
        output: parsed.data as T,
        model: key,
        cacheHit: false,
        inputTokens: rec.inputTokens,
        outputTokens: rec.outputTokens,
        replayed: true,
        meta: rec.meta,
      };
    }
    // The sample is known but this version or model has no recording: ask the provider, and say so.
    console.warn(
      JSON.stringify({
        ev: 'replay_miss',
        doc: sample.docHash.slice(0, 12),
        prompt: req.promptVersion,
        kind: sample.kind,
      }),
    );
  }

  for (const key of chain) {
    const entry: ModelEntry | undefined = deps.models.models[key];
    const handle = deps.resolve(key);
    if (!entry || !handle) {
      skipped.push(`${key}: not available in this runtime`);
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
      // Every attempt, first or retry, takes an RPM slot.
      const ticket = await throttle.acquire(key, effectiveRpm(entry));
      deps.beforeRequest?.();
      const started = now();
      attempt++;
      const plain = (req.outputMode ?? deps.outputMode) === 'json';
      let res: Awaited<ReturnType<typeof generateText>>;
      try {
        res = await generateText({
          model: handle.model,
          temperature: 0,
          // Retries are ours (below): the SDK's own would sleep for real and hide the 429 from the fallback.
          maxRetries: 0,
          ...(plain ? {} : { output: Output.object({ schema: req.schema }) }),
          system: req.system,
          prompt: req.prompt,
          ...(req.tools
            ? {
                tools: req.tools,
                stopWhen: stepCountIs(maxSteps),
                // The last step may not call a tool: a model that spends every step on tools
                // never writes the answer, and the reply is empty.
                prepareStep: ({ stepNumber }: { stepNumber: number }) =>
                  stepNumber >= maxSteps - 1 ? { toolChoice: 'none' as const } : undefined,
              }
            : {}),
          ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
          ...(req.abortSignal ? { abortSignal: req.abortSignal } : {}),
          ...(req.onStep
            ? {
                onStepFinish: (st: { toolCalls: Array<{ toolName: string; input: unknown }> }) =>
                  req.onStep?.({
                    toolCalls: st.toolCalls.map((c) => ({ toolName: c.toolName, input: c.input })),
                  }),
              }
            : {}),
        });
      } catch (e) {
        // The batch budget refused before anything was sent: not a provider request, not retried.
        const budget = asBudgetError(e);
        if (budget) throw budget;
        // A request that reached the provider counts against its quota whatever came back (4xx,
        // 5xx, 429, a body that did not parse) and keeps its RPM slot. Only a gateway cache hit is free.
        await deps.sink.recordRequest(key, now(), { input: 0, output: 0 });
        // Structured output the SDK could not parse or validate is a failed answer, like a plain
        // reply that is not JSON: the caller decides whether to repair it.
        if (NoObjectGeneratedError.isInstance(e)) {
          throw new ModelOutputError(
            e.text === undefined || e.text.trim() === ''
              ? 'the reply is empty'
              : 'the reply does not fit the schema',
          );
        }
        // 429 and 5xx are transient (a 503 "high demand" is common on the free tier): back off and retry.
        const status = APICallError.isInstance(e) ? (e.statusCode ?? 0) : 0;
        if (!APICallError.isInstance(e) || !(status === 429 || (status >= 500 && status <= 599)))
          throw e;
        if (tryNo === retries) {
          if (status !== 429) throw e; // still failing: this invoice fails, the run goes on
          skipped.push(`${key}: still rate limited after ${retries + 1} tries`);
          break;
        }
        const retryAfter = Number(e.responseHeaders?.['retry-after']);
        const wait =
          Number.isFinite(retryAfter) && retryAfter >= 0
            ? retryAfter * 1000
            : 1000 * 2 ** tryNo + Math.floor(random() * 500);
        await sleep(wait);
        continue;
      }
      const cacheHit = handle.cacheHit?.() ?? false;
      if (cacheHit) await throttle.refund(ticket);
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
        source: 'live',
        attempts: attempt,
        steps: res.steps?.length ?? 1,
        createdAt: at,
      });
      if (!cacheHit) {
        await deps.sink.recordRequest(key, at, { input, output });
        // A tool loop is one provider request per step: count the extra ones so the quota stays honest.
        for (let extra = 1; extra < (res.steps?.length ?? 1); extra++) {
          await deps.sink.recordRequest(key, at, { input: 0, output: 0 });
        }
      }
      const output_ = (plain ? parseJsonText(res.text, req.schema) : res.output) as T;
      // A live answer about a sample document becomes its recording (the agent's waits for its checks).
      const toolCalls = (res.steps ?? []).flatMap((st) =>
        st.toolCalls.map((c) => ({ toolName: c.toolName, input: c.input })),
      );
      const record = sample
        ? async (stable?: unknown) => {
            await sample.store.put(replayKey(sample.docHash, req.promptVersion, key, sample.kind), {
              output: stable ?? output_,
              inputTokens: input,
              outputTokens: output,
              latencyMs: Math.max(0, at - started),
              toolCalls,
              ...(sample.meta ? { meta: sample.meta() } : {}),
            });
          }
        : undefined;
      if (record && !sample?.deferRecord) await record();
      return {
        output: output_,
        model: key,
        cacheHit,
        inputTokens: input,
        outputTokens: output,
        ...(record && sample?.deferRecord ? { record } : {}),
      };
    }
  }
  throw new QuotaExhaustedError(skipped.join('; ') || 'the model chain is empty');
}
