import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModelsConfig } from '@concord/contracts';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import models from '../config/models.default.json';
import type { InvoiceLabel } from '../src/extract/accuracy';
import { type BatchItem, runExtractBatch } from '../src/extract/run-batch';
import type { LlmDeps } from '../src/llm/call';
import { memorySink } from '../src/llm/sinks';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import labels from './fixtures/parse/labels.json';

const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures/parse/classic.pdf')));
const label = (labels as unknown as Record<string, InvoiceLabel>).classic as InvoiceLabel;
const item = (n: number, b = bytes): BatchItem => ({
  caseId: `c_${n}`,
  docFile: 'invoice_1.pdf',
  layout: 'classic',
  injections: [],
  label,
  bytes: b,
  contentId: `sha256:${n}`,
});

const reply = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: 1, reasoning: undefined },
  },
  warnings: [],
});
const status = (code: number, body = '{"error":{"message":"too many states for serving"}}') =>
  new APICallError({
    message: `HTTP ${code}`,
    url: 'https://example.test/secret-account',
    requestBodyValues: { secret: 'x' },
    statusCode: code,
    responseBody: body,
    isRetryable: false,
  });

function run(items: BatchItem[], ...replies: Array<ReturnType<typeof reply> | Error>) {
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const r = replies[Math.min(n++, replies.length - 1)];
      if (!r) throw new Error('no reply');
      if (r instanceof Error) throw r;
      return r;
    },
  });
  const sink = memorySink();
  const deps: LlmDeps = {
    models: ModelsConfig.parse(models),
    prices: null,
    resolve: (k) => (k === 'gemini-3.5-flash-lite' ? { model } : null),
    sink,
    now: () => Date.UTC(2026, 11, 18, 12),
    sleep: async () => {},
  };
  return {
    sink,
    model,
    promise: runExtractBatch({
      items,
      deps,
      extractor: new UnpdfExtractor(),
      policy: { taxRoundingPaise: 100 },
    }),
  };
}

describe('runExtractBatch', () => {
  it('aborts the whole run after ONE request when the provider rejects the schema (HTTP 400), and says why', async () => {
    const r = run([item(1), item(2), item(3)], status(400));
    const out = await r.promise;
    expect(r.model.doGenerateCalls).toHaveLength(1);
    expect(r.sink.counts.get('gemini-3.5-flash-lite|2026-12-18')).toBe(1);
    expect(out.results).toEqual([]);
    expect(out.fatal).toMatchObject({ id: 'c_1/invoice_1.pdf', status: 400 });
    expect(out.fatal?.body).toContain('too many states for serving');
    expect(out.failures).toEqual([]);
  });

  it('does not put the request url or body in what it reports', async () => {
    const out = await run([item(1)], status(400)).promise;
    const text = JSON.stringify(out.fatal);
    expect(text).not.toContain('secret-account');
    expect(text).not.toContain('"secret"');
  });

  it('aborts on 401 and 404 as well, but a 500 only fails that invoice and the run goes on', async () => {
    for (const code of [401, 404]) {
      const r = run([item(1), item(2)], status(code));
      expect((await r.promise).fatal?.status).toBe(code);
      expect(r.model.doGenerateCalls).toHaveLength(1);
    }
    // a 500 is retried up to 3 attempts; still failing, that invoice fails and the next one runs
    const r = run(
      [item(1), item(2)],
      status(500),
      status(500),
      status(500),
      reply('{"entries":[]}'),
    );
    const out = await r.promise;
    expect(out.fatal).toBeNull();
    expect(out.failures).toHaveLength(1);
    expect(out.results).toHaveLength(1);
    expect(r.model.doGenerateCalls).toHaveLength(4);
  });

  it('fails one invoice, not the run, when a reply is not valid output', async () => {
    const r = run([item(1), item(2)], reply('{"wrong":1}'), reply('{"entries":[]}'));
    const out = await r.promise;
    expect(out.fatal).toBeNull();
    expect(out.failures).toHaveLength(1);
    expect(out.results).toHaveLength(1);
  });

  it('records a parse failure without calling the model', async () => {
    const r = run(
      [item(1, new TextEncoder().encode('%PDF-1.4 not a pdf'))],
      reply('{"entries":[]}'),
    );
    const out = await r.promise;
    expect(r.model.doGenerateCalls).toHaveLength(0);
    expect(out.failures).toEqual([
      { id: 'c_1/invoice_1.pdf', why: expect.stringContaining('parse') },
    ]);
  });
});
