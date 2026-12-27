import { LimitsConfig } from '@concord/contracts';
import { generateText } from 'ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asBudgetError, BatchBudgetError, d1RequestGate } from '../src/llm/budget';
import { googleModel } from '../src/llm/google';
import { openDb } from './helpers/d1';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});
beforeEach(async () => {
  await t.d1.prepare('DELETE FROM request_counters').run();
});

describe('d1RequestGate', () => {
  it('lets exactly `cap` requests through per batch, then refuses', async () => {
    const g = d1RequestGate(t.d1, 'b1', 3);
    for (let i = 0; i < 3; i++) await g.reserve();
    await expect(g.reserve()).rejects.toBeInstanceOf(BatchBudgetError);
    await d1RequestGate(t.d1, 'b2', 3).reserve();
  });

  it('refund gives one back, and never goes below zero', async () => {
    const g = d1RequestGate(t.d1, 'b1', 1);
    await g.reserve();
    await expect(g.reserve()).rejects.toBeInstanceOf(BatchBudgetError);
    await g.refund();
    await g.reserve();
    await g.refund();
    await g.refund();
    await g.refund();
    await g.reserve();
    await expect(g.reserve()).rejects.toBeInstanceOf(BatchBudgetError);
  });

  it('is found through a cause chain', () => {
    const e = new Error('wrapped', { cause: new BatchBudgetError(80) });
    expect(asBudgetError(e)?.cap).toBe(80);
    expect(asBudgetError(new Error('other'))).toBeNull();
  });
});

describe('googleModel gate', () => {
  const run = async (status: string | null, gate: ReturnType<typeof d1RequestGate>) => {
    const calls: string[] = [];
    const m = googleModel({
      apiKey: 'k',
      modelId: 'gemini-x',
      gate,
      fetchImpl: (async () => {
        calls.push('fetch');
        return new Response('{}', {
          status: 400,
          headers: status ? { 'cf-aig-cache-status': status } : {},
        });
      }) as never,
    });
    // Any generate call goes through the wrapped fetch; the 400 body is irrelevant here.
    await generateText({ model: m.model, prompt: 'hi', maxRetries: 0 }).catch(() => {});
    return calls.length;
  };

  it('does not send a request once the budget is spent', async () => {
    const gate = d1RequestGate(t.d1, 'b1', 1);
    expect(await run(null, gate)).toBe(1);
    expect(await run(null, gate)).toBe(0);
  });

  it('refunds a gateway cache hit', async () => {
    const gate = d1RequestGate(t.d1, 'b1', 1);
    expect(await run('HIT', gate)).toBe(1);
    expect(await run('HIT', gate)).toBe(1);
  });
});

describe('limits config', () => {
  it('defaults the per-batch Gemini budget to 80', () => {
    expect(
      LimitsConfig.parse({ version: 1, sample: { perIpPerMinute: 1, batchesPerDay: 1 } }).batch
        .geminiRequests,
    ).toBe(80);
  });
});
