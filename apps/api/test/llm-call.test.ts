import { ModelsConfig, PricesConfig } from '@concord/contracts';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import models from '../config/models.default.json';
import prices from '../config/prices.default.json';
import { makeDb } from '../src/db/client';
import {
  callLlm,
  isFatalProviderError,
  isTransientQuota,
  type LlmDeps,
  ModelOutputError,
  QuotaExhaustedError,
} from '../src/llm/call';
import { MAX_REPLAY_WAIT_MS, mapReplay } from '../src/llm/replay';
import { d1Sink, memorySink } from '../src/llm/sinks';
import { Throttle } from '../src/llm/throttle';
import { openDb } from './helpers/d1';

const Out = z.object({ answer: z.string() });
const T0 = Date.UTC(2026, 11, 18, 12, 0, 0); // 04:00 Pacific on 2026-12-18

const reply = (text: string, input = 1000, output = 200) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage: {
    inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: output, text: output, reasoning: undefined },
  },
  warnings: [],
});
const rateLimited = (retryAfter?: string) =>
  new APICallError({
    message: 'quota',
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode: 429,
    responseHeaders: retryAfter ? { 'retry-after': retryAfter } : {},
    isRetryable: true,
  });

function setup(opts: {
  chain?: string[];
  handles?: Record<string, { model: MockLanguageModelV4; hit?: () => boolean } | null>;
  used?: Record<string, number>;
}) {
  let t = T0;
  const sleeps: number[] = [];
  const cfg = ModelsConfig.parse({
    ...models,
    purposes: { ...models.purposes, extract: opts.chain ?? ['gemini-3.5-flash-lite'] },
  });
  const sink = memorySink(opts.used);
  const handles = opts.handles ?? {};
  const deps: LlmDeps = {
    models: cfg,
    prices: PricesConfig.parse(prices),
    resolve: (k) => {
      const h = handles[k];
      return h ? { model: h.model, ...(h.hit ? { cacheHit: h.hit } : {}) } : null;
    },
    sink,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    random: () => 0,
  };
  return { deps, sink, sleeps, advance: (ms: number) => (t += ms), clock: () => t };
}
const request = (over: Partial<Parameters<typeof callLlm<z.infer<typeof Out>>>[1]> = {}) => ({
  purpose: 'extract' as const,
  promptVersion: 'extract.invoice@v1',
  system: 'SYSTEM',
  prompt: 'PROMPT',
  schema: Out,
  stepKey: 'extract:doc_1',
  ...over,
});
const mock = (...replies: Array<ReturnType<typeof reply> | Error>) => {
  let n = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => {
      const r = replies[Math.min(n++, replies.length - 1)];
      if (r instanceof Error) throw r;
      if (!r) throw new Error('no reply');
      return r;
    },
  });
};

describe('callLlm', () => {
  it('returns the parsed output and logs model, prompt version, tokens, cost and latency', async () => {
    const m = mock(reply('{"answer":"42"}', 1000, 200));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    const r = await callLlm(s.deps, request({ batchId: 'bat_1', invoiceId: 'inv_1' }));
    expect(r).toMatchObject({
      output: { answer: '42' },
      model: 'gemini-3.5-flash-lite',
      cacheHit: false,
      inputTokens: 1000,
      outputTokens: 200,
    });
    expect(s.sink.rows).toHaveLength(1);
    expect(s.sink.rows[0]).toMatchObject({
      batchId: 'bat_1',
      invoiceId: 'inv_1',
      purpose: 'extract',
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'extract.invoice@v1',
      provider: 'google',
      inputTokens: 1000,
      outputTokens: 200,
      costMicroUsd: 0, // free tier
      paidEquivMicroUsd: 300 + 500, // 1000 in at $0.30/M plus 200 out at $2.50/M
      cacheHit: false,
      createdAt: T0,
    });
    expect(s.sink.rows[0]?.id).toMatch(/^llm_[0-9a-f]{26}$/);
    expect(s.sink.counts.get('gemini-3.5-flash-lite|2026-12-18')).toBe(1);
    const sent = m.doGenerateCalls[0];
    expect(sent?.temperature).toBe(0);
    expect(JSON.stringify(sent?.prompt)).toContain('SYSTEM');
    expect(JSON.stringify(sent?.prompt)).toContain('PROMPT');
  });

  it('does not count a gateway cache hit as a request and gives its throttle slot back', async () => {
    let hit = true;
    const m = mock(reply('{"answer":"a"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m, hit: () => hit } } });
    // 12 calls a minute is the Flash-Lite throttle; 30 cached calls must not wait at all
    for (let i = 0; i < 30; i++) await callLlm(s.deps, request({ stepKey: `extract:doc_${i}` }));
    expect(s.sleeps).toEqual([]);
    expect(s.sink.counts.size).toBe(0);
    expect(s.sink.rows.every((r) => r.cacheHit)).toBe(true);
    hit = false;
    await callLlm(s.deps, request({ stepKey: 'extract:doc_x' }));
    expect(s.sink.counts.get('gemini-3.5-flash-lite|2026-12-18')).toBe(1);
  });

  it('waits for an RPM slot: the 13th call in a minute waits until the first one is 60 seconds old', async () => {
    const m = mock(reply('{"answer":"a"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    for (let i = 0; i < 12; i++) await callLlm(s.deps, request({ stepKey: `extract:doc_${i}` }));
    expect(s.sleeps).toEqual([]);
    await callLlm(s.deps, request({ stepKey: 'extract:doc_13' }));
    expect(s.sleeps).toEqual([60_000]);
  });

  it('moves to the next model when the first is at 80% of its daily limit', async () => {
    const a = mock(reply('{"answer":"from a"}'));
    const b = mock(reply('{"answer":"from b"}'));
    const s = setup({
      chain: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
      handles: { 'gemini-3.5-flash-lite': { model: a }, 'gemini-3.8-flash': { model: b } },
      used: { 'gemini-3.5-flash-lite|2026-12-18': 400 }, // 500 x 80% = 400
    });
    const r = await callLlm(s.deps, request());
    expect(r.model).toBe('gemini-3.8-flash');
    expect(a.doGenerateCalls).toHaveLength(0);
    // 399 is still under the cap
    const s2 = setup({
      chain: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
      handles: {
        'gemini-3.5-flash-lite': { model: mock(reply('{"answer":"a"}')) },
        'gemini-3.8-flash': { model: b },
      },
      used: { 'gemini-3.5-flash-lite|2026-12-18': 399 },
    });
    expect((await callLlm(s2.deps, request())).model).toBe('gemini-3.5-flash-lite');
  });

  it('counts the day in Pacific time', async () => {
    const s = setup({
      handles: { 'gemini-3.5-flash-lite': { model: mock(reply('{"answer":"a"}')) } },
      used: { 'gemini-3.5-flash-lite|2026-12-17': 500 }, // yesterday's usage does not count
    });
    expect((await callLlm(s.deps, request())).model).toBe('gemini-3.5-flash-lite');
  });

  it('retries a 429 after the retry-after seconds, then succeeds', async () => {
    const m = mock(rateLimited('7'), reply('{"answer":"ok"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    const r = await callLlm(s.deps, request());
    expect(r.output.answer).toBe('ok');
    expect(s.sleeps).toEqual([7000]);
    expect(s.sink.rows).toHaveLength(1); // only the success is logged
    // the 429 reached the provider and counts, and so does the success
    expect(s.sink.counts.get('gemini-3.5-flash-lite|2026-12-18')).toBe(2);
  });

  it('backs off exponentially with jitter when there is no retry-after', async () => {
    const m = mock(rateLimited(), rateLimited(), reply('{"answer":"ok"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    s.deps.random = () => 0.5;
    await callLlm(s.deps, request());
    expect(s.sleeps).toEqual([1250, 2250]); // 1 s + 250 ms, then 2 s + 250 ms
  });

  it('fails over to the next model after the retries run out, and reports when every model did', async () => {
    const a = mock(rateLimited('1'));
    const b = mock(reply('{"answer":"from b"}'));
    const s = setup({
      chain: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
      handles: { 'gemini-3.5-flash-lite': { model: a }, 'gemini-3.8-flash': { model: b } },
    });
    expect((await callLlm(s.deps, request())).model).toBe('gemini-3.8-flash');
    expect(a.doGenerateCalls).toHaveLength(3); // the first try and two retries

    const dead = setup({
      chain: ['gemini-3.5-flash-lite'],
      handles: { 'gemini-3.5-flash-lite': { model: mock(rateLimited('1')) } },
    });
    const err = await callLlm(dead.deps, request()).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExhaustedError);
    expect(err.detail).toContain('still rate limited');
    // A 429 may pass; a spent daily quota or a model this runtime lacks will not.
    expect(err.transient).toBe(true);
    expect(isTransientQuota(err)).toBe(true);
    // A Workflow step rethrows the error without its class: the text still says what it was.
    expect(isTransientQuota(new Error(err.message))).toBe(true);
    expect(isTransientQuota(new QuotaExhaustedError('m: 400 of 400 requests used today'))).toBe(
      false,
    );
    expect(isTransientQuota(new Error('boom'))).toBe(false);
  });

  it('skips a model this runtime cannot build, and fails clearly when none is left', async () => {
    const s = setup({
      chain: ['workers-ai/gpt-oss-20b', 'gemini-3.5-flash-lite'],
      handles: { 'gemini-3.5-flash-lite': { model: mock(reply('{"answer":"a"}')) } },
    });
    expect((await callLlm(s.deps, request())).model).toBe('gemini-3.5-flash-lite');
    const none = setup({ chain: ['workers-ai/gpt-oss-20b'], handles: {} });
    const err = await callLlm(none.deps, request()).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExhaustedError);
    expect(err.detail).toBe('workers-ai/gpt-oss-20b: not available in this runtime');
  });

  it('does not retry or hide other errors', async () => {
    const m = mock(apiError(404));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    await expect(callLlm(s.deps, request())).rejects.toMatchObject({ statusCode: 404 });
    expect(m.doGenerateCalls).toHaveLength(1);
    expect(s.sink.rows).toHaveLength(0);
    const bad = setup({
      handles: { 'gemini-3.5-flash-lite': { model: mock(reply('{"wrong":1}')) } },
    });
    await expect(callLlm(bad.deps, request())).rejects.toThrow();
    expect(bad.sink.rows).toHaveLength(0);
  });

  const apiError = (status: number) =>
    new APICallError({
      message: `status ${status}`,
      url: 'x',
      requestBodyValues: {},
      statusCode: status,
      isRetryable: false,
    });
  const COUNT = 'gemini-3.5-flash-lite|2026-12-18';

  it('retries a 5xx with backoff: 503, 503, 200 succeeds and counts 3 requests, each through the throttle', async () => {
    const m = mock(apiError(503), apiError(503), reply('{"answer":"ok"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    s.deps.random = () => 0.5;
    const r = await callLlm(s.deps, request());
    expect(r.output.answer).toBe('ok');
    expect(m.doGenerateCalls).toHaveLength(3);
    expect(s.sink.counts.get(COUNT)).toBe(3);
    expect(s.sleeps).toEqual([1250, 2250]);
    expect(s.sink.rows).toHaveLength(1);
  });

  it('honours retry-after on a 5xx', async () => {
    const withHeader = new APICallError({
      message: 'busy',
      url: 'x',
      requestBodyValues: {},
      statusCode: 503,
      responseHeaders: { 'retry-after': '4' },
      isRetryable: true,
    });
    const s = setup({
      handles: { 'gemini-3.5-flash-lite': { model: mock(withHeader, reply('{"answer":"ok"}')) } },
    });
    await callLlm(s.deps, request());
    expect(s.sleeps).toEqual([4000]);
  });

  it('gives up on a 5xx after 3 attempts with the error, all 3 counted, no failover', async () => {
    const m = mock(apiError(503), apiError(503), apiError(503), reply('{"answer":"ok"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    await expect(callLlm(s.deps, request())).rejects.toMatchObject({ statusCode: 503 });
    expect(m.doGenerateCalls).toHaveLength(3);
    expect(s.sink.counts.get(COUNT)).toBe(3);
  });

  it('counts a request that fails, whatever the status: 400, 429, 500 and a body that does not fit the schema', async () => {
    for (const failure of [apiError(400), apiError(500), rateLimited('0'), reply('{"wrong":1}')]) {
      const m = mock(failure);
      const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
      s.deps.retries = 0;
      await callLlm(s.deps, request()).catch(() => undefined);
      expect(m.doGenerateCalls).toHaveLength(1);
      expect(s.sink.counts.get(COUNT)).toBe(1);
    }
  });

  it('counts a failed request in model_usage too (the d1 sink)', async () => {
    const m = mock(apiError(400));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    const o = await openDb();
    try {
      s.deps.sink = d1Sink(makeDb(o.d1));
      await expect(callLlm(s.deps, request())).rejects.toThrow();
      expect(await s.deps.sink.requestsOn('gemini-3.5-flash-lite', '2026-12-18')).toBe(1);
    } finally {
      await o.dispose();
    }
  });

  it('never retries a 4xx other than 429: one request, then the error', async () => {
    for (const status of [400, 401, 403, 404]) {
      const m = mock(apiError(status), reply('{"answer":"ok"}'));
      const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
      const err = await callLlm(s.deps, request()).catch((e) => e);
      expect(isFatalProviderError(err)).toBe(true);
      expect(m.doGenerateCalls).toHaveLength(1);
      expect(s.sleeps).toEqual([]);
    }
    expect(isFatalProviderError(apiError(429))).toBe(false);
    expect(isFatalProviderError(apiError(500))).toBe(false);
    expect(isFatalProviderError(new Error('x'))).toBe(false);
  });

  it('sends a retry through the same RPM throttle: a 429 and its retry take two slots', async () => {
    const s = setup({
      handles: {
        'gemini-3.5-flash-lite': { model: mock(rateLimited('0'), reply('{"answer":"a"}')) },
      },
    });
    await callLlm(s.deps, request());
    for (let i = 0; i < 9; i++) await callLlm(s.deps, request());
    expect(s.sleeps).toEqual([0]); // the retry-after of 0, no wait yet: 11 slots used
    await callLlm(s.deps, request()); // 12th slot
    expect(s.sleeps).toEqual([0]);
    await callLlm(s.deps, request()); // 13th: only waits because the 429 took a slot
    expect(s.sleeps).toEqual([0, 60000]);
  });

  it('does not give a failed request its slot back', async () => {
    const m = mock(apiError(400));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    for (let i = 0; i < 12; i++) await callLlm(s.deps, request()).catch(() => undefined);
    expect(s.sleeps).toEqual([]);
    await callLlm(s.deps, request()).catch(() => undefined); // the 13th waits for the first to age out
    expect(s.sleeps).toEqual([60000]);
  });

  it('calls beforeRequest right before each send and lets it stop the run', async () => {
    const m = mock(reply('{"answer":"a"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    let budget = 1;
    s.deps.beforeRequest = () => {
      if (budget-- <= 0) throw new QuotaExhaustedError('budget reached');
    };
    await callLlm(s.deps, request());
    await expect(callLlm(s.deps, request())).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(m.doGenerateCalls).toHaveLength(1);
  });

  it('in plain JSON mode sends no schema, parses fenced JSON and validates it', async () => {
    const m = mock(reply('```json\n{"answer":"fenced"}\n```'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    s.deps.outputMode = 'json';
    expect((await callLlm(s.deps, request())).output).toEqual({ answer: 'fenced' });
    expect(m.doGenerateCalls[0]?.responseFormat).toBeUndefined();
    const sent = new MockLanguageModelV4({ doGenerate: async () => reply('{"answer":"x"}') });
    const enforced = setup({ handles: { 'gemini-3.5-flash-lite': { model: sent } } });
    await callLlm(enforced.deps, request());
    expect(sent.doGenerateCalls[0]?.responseFormat).toMatchObject({ type: 'json' });
  });

  it('in plain JSON mode a reply that is not JSON, or does not fit the schema, is a ModelOutputError after one counted request', async () => {
    for (const text of ['not json at all', '{"wrong":1}']) {
      const m = mock(reply(text));
      const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
      s.deps.outputMode = 'json';
      await expect(callLlm(s.deps, request())).rejects.toBeInstanceOf(ModelOutputError);
      expect(s.sink.counts.get(COUNT)).toBe(1);
      expect(m.doGenerateCalls).toHaveLength(1);
    }
  });

  it('gives each call of a step its own deterministic id', async () => {
    const m = mock(rateLimited('1'), reply('{"answer":"a"}'));
    const s = setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } });
    await callLlm(s.deps, request({ stepKey: 'extract:doc_9' }));
    const again = setup({
      handles: {
        'gemini-3.5-flash-lite': { model: mock(rateLimited('1'), reply('{"answer":"a"}')) },
      },
    });
    await callLlm(again.deps, request({ stepKey: 'extract:doc_9' }));
    expect(again.sink.rows[0]?.id).toBe(s.sink.rows[0]?.id);
    await callLlm(s.deps, request({ stepKey: 'extract:doc_10' }));
    expect(s.sink.rows[1]?.id).not.toBe(s.sink.rows[0]?.id);
  });
});

describe('Throttle', () => {
  it('rejects an rpm that is not a number of at least 1, instead of waiting forever', async () => {
    const th = new Throttle(
      () => 0,
      async () => {},
    );
    for (const bad of [Number.NaN, 0, -3, Number.POSITIVE_INFINITY]) {
      await expect(th.acquire('m', bad)).rejects.toThrow(RangeError);
    }
  });

  it('refund returns a slot, and slots free up as the window moves', async () => {
    let t = 0;
    const slept: number[] = [];
    const th = new Throttle(
      () => t,
      async (ms) => {
        slept.push(ms);
        t += ms;
      },
    );
    const a = await th.acquire('k', 2);
    await th.acquire('k', 2);
    th.refund(a);
    await th.acquire('k', 2); // a slot is free again, no wait
    expect(slept).toEqual([]);
    t += 10;
    await th.acquire('k', 2); // full now: waits for the oldest (t=0) to be 60 s old
    expect(slept).toEqual([59_990]);
    await th.acquire('other', 1); // keys are independent
    expect(slept).toEqual([59_990]);
  });
});

describe('d1Sink', () => {
  type Opened = Awaited<ReturnType<typeof openDb>>;
  let t: Opened;
  beforeAll(async () => {
    t = await openDb();
  });
  afterAll(async () => {
    await t?.dispose();
  });

  it('upserts llm_calls on the deterministic id and counts model_usage once per provider request', async () => {
    const sink = d1Sink(makeDb(t.d1));
    const row = {
      id: 'llm_abc',
      batchId: null,
      invoiceId: null,
      purpose: 'extract' as const,
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'extract.invoice@v1',
      provider: 'google',
      inputTokens: 10,
      outputTokens: 5,
      costMicroUsd: 0,
      paidEquivMicroUsd: 4,
      latencyMs: 120,
      cacheHit: false,
      source: 'live' as const,
      attempts: 2,
      steps: 3,
      createdAt: T0,
    };
    await sink.log(row);
    await sink.log({ ...row, latencyMs: 130 }); // a retried step rewrites the same row
    const n = await t.d1
      .prepare('SELECT COUNT(*) AS n, MAX(latency_ms) AS l, MAX(cache_hit) AS c FROM llm_calls')
      .first<{ n: number; l: number; c: number }>();
    expect(n).toEqual({ n: 1, l: 130, c: 0 });
    const counts = await t.d1
      .prepare('SELECT source, attempts, steps FROM llm_calls')
      .first<{ source: string; attempts: number; steps: number }>();
    expect(counts).toEqual({ source: 'live', attempts: 2, steps: 3 });
    expect(await sink.requestsOn('gemini-3.5-flash-lite', '2026-12-18')).toBe(0);
    await sink.recordRequest('gemini-3.5-flash-lite', T0, { input: 10, output: 5 });
    await sink.recordRequest('gemini-3.5-flash-lite', T0, { input: 10, output: 5 });
    expect(await sink.requestsOn('gemini-3.5-flash-lite', '2026-12-18')).toBe(2);
    await sink.log({ ...row, id: 'llm_hit', cacheHit: true });
    const hit = await t.d1
      .prepare("SELECT cache_hit FROM llm_calls WHERE id = 'llm_hit'")
      .first<{ cache_hit: number }>();
    expect(hit?.cache_hit).toBe(1);
  });
});

describe('callLlm: tool loop and plain JSON replies', () => {
  const toolCall = {
    content: [{ type: 'tool-call' as const, toolCallId: 'c1', toolName: 'lookup', input: '{}' }],
    finishReason: { unified: 'tool-calls' as const, raw: undefined },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 5, text: 5, reasoning: undefined },
    },
    warnings: [],
  };
  const lookup = {
    lookup: {
      description: 'x',
      inputSchema: z.object({}),
      execute: async () => ({ ok: true }),
    },
  } as never;

  it('forbids a tool on the last step, so the answer is always written', async () => {
    const seen: unknown[] = [];
    const replies = [toolCall, reply('{"answer":"done"}')];
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async (o) => {
        seen.push(o.toolChoice);
        return replies[n++] as never;
      },
    });
    const { deps } = setup({ handles: { 'gemini-3.5-flash-lite': { model } } });
    const r = await callLlm(deps, request({ tools: lookup, maxSteps: 2, outputMode: 'json' }));
    expect(r.output).toEqual({ answer: 'done' });
    expect(seen[0]).not.toEqual({ type: 'none' });
    expect(seen[1]).toEqual({ type: 'none' });
  });

  it.each([
    ['a sentence around the object', 'Sure! {"answer":"x"} Hope that helps.'],
    ['a code fence', '```json\n{"answer":"x"}\n```'],
    ['a fence and a note', '```json\n{"answer":"x"}\n``` (checked)'],
  ])('reads JSON out of %s', async (_n, text) => {
    const { deps } = setup({
      handles: { 'gemini-3.5-flash-lite': { model: mock(reply(text)) } },
    });
    const r = await callLlm(deps, request({ outputMode: 'json' }));
    expect(r.output).toEqual({ answer: 'x' });
  });

  it('an empty reply and a reply with no object are ModelOutputErrors that say which', async () => {
    for (const [text, why] of [
      ['', 'the reply is empty'],
      ['I cannot do that.', 'the reply is not JSON'],
      ['{ broken', 'the reply is not JSON'],
    ] as const) {
      const { deps } = setup({
        handles: { 'gemini-3.5-flash-lite': { model: mock(reply(text)) } },
      });
      await expect(callLlm(deps, request({ outputMode: 'json' }))).rejects.toThrow(why);
    }
  });
});

describe('callLlm replay (decision 0043)', () => {
  const SHA = 'a'.repeat(64);
  const KEY = `${SHA}|extract.invoice@v1|gemini-3.5-flash-lite|extract`;
  const rec = (answer = 'recorded') => ({
    output: { answer },
    inputTokens: 900,
    outputTokens: 150,
    latencyMs: 2500,
    toolCalls: [{ toolName: 'search_policy', input: { q: 'x' } }],
  });
  const withReplay = (s: ReturnType<typeof setup>, store: ReturnType<typeof mapReplay>) => {
    s.deps.replay = store;
    return s;
  };

  it('answers a sample document from its recording: no provider request, no quota, logged as replay', async () => {
    const m = mock(reply('{"answer":"live"}'));
    const s = withReplay(
      setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } }),
      mapReplay({ [KEY]: rec() }, [SHA]),
    );
    const steps: string[] = [];
    const r = await callLlm(
      s.deps,
      request({
        replay: { docHash: SHA, kind: 'extract' },
        onStep: (st) => steps.push(...st.toolCalls.map((c) => c.toolName)),
      }),
    );
    expect(r).toMatchObject({ output: { answer: 'recorded' }, replayed: true });
    expect(m.doGenerateCalls).toHaveLength(0);
    expect(s.sink.rows).toHaveLength(1);
    expect(s.sink.rows[0]).toMatchObject({
      source: 'replay',
      attempts: 0,
      steps: 0,
      costMicroUsd: 0,
      inputTokens: 900,
    });
    // Nothing counted against the day's provider quota.
    expect([...s.sink.counts.values()].reduce((a, b) => a + b, 0)).toBe(0);
    // Natural timing, capped; the agent's tool calls appear as progress.
    expect(s.sleeps).toEqual([2500]);
    expect(steps).toEqual(['search_policy']);
  });

  it('caps the wait of a slow recording', async () => {
    const slow = { ...rec(), latencyMs: 40_000 };
    const s = withReplay(setup({}), mapReplay({ [KEY]: slow }, [SHA]));
    await callLlm(s.deps, request({ replay: { docHash: SHA, kind: 'extract' } }));
    expect(s.sleeps).toEqual([MAX_REPLAY_WAIT_MS]);
  });

  it('a prompt version with no recording goes to the model, warns, and records the answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const m = mock(reply('{"answer":"live"}'));
    const store = mapReplay({ [KEY]: rec() }, [SHA]);
    const s = withReplay(setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } }), store);
    const r = await callLlm(
      s.deps,
      request({ promptVersion: 'extract.invoice@v2', replay: { docHash: SHA, kind: 'extract' } }),
    );
    expect(r.output).toEqual({ answer: 'live' });
    expect(r.replayed).toBeUndefined();
    expect(m.doGenerateCalls).toHaveLength(1);
    expect(s.sink.rows[0]?.source).toBe('live');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('replay_miss'));
    // The live answer is now the recording for the new version.
    expect(store.records.has(`${SHA}|extract.invoice@v2|gemini-3.5-flash-lite|extract`)).toBe(true);
    warn.mockRestore();
  });

  it('a document that is not a sample always goes to the model and is never recorded', async () => {
    const m = mock(reply('{"answer":"live"}'));
    const store = mapReplay({ [KEY]: rec() }, []); // the hash is not a sample
    const s = withReplay(setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } }), store);
    const r = await callLlm(s.deps, request({ replay: { docHash: SHA, kind: 'extract' } }));
    expect(r.output).toEqual({ answer: 'live' });
    expect(store.records.size).toBe(1); // only the one we put there
  });

  it('a recording the schema no longer accepts is as good as none', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const m = mock(reply('{"answer":"live"}'));
    const bad = { ...rec(), output: { wrong: 1 } };
    const s = withReplay(
      setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } }),
      mapReplay({ [KEY]: bad }, [SHA]),
    );
    expect(
      (await callLlm(s.deps, request({ replay: { docHash: SHA, kind: 'extract' } }))).output,
    ).toEqual({ answer: 'live' });
    vi.restoreAllMocks();
  });

  it('with deferRecord the caller records after its own checks', async () => {
    const m = mock(reply('{"answer":"live"}'));
    const store = mapReplay({}, [SHA]);
    const s = withReplay(setup({ handles: { 'gemini-3.5-flash-lite': { model: m } } }), store);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await callLlm(
      s.deps,
      request({ replay: { docHash: SHA, kind: 'extract', deferRecord: true } }),
    );
    expect(store.records.size).toBe(0);
    await r.record?.({ answer: 'stable' });
    expect(store.records.get(KEY)?.output).toEqual({ answer: 'stable' });
    vi.restoreAllMocks();
  });
});
