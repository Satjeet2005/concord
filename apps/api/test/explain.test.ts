import { ModelsConfig } from '@concord/contracts';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeDb } from '../src/db/client';
import { exceptions, invoices } from '../src/db/schema';
import { BatchBudgetError } from '../src/llm/budget';
import { d1Replay } from '../src/llm/replay-d1';
import { memorySink } from '../src/llm/sinks';
import { explainInvoice } from '../src/pipeline/explain';
import type { PipelineDeps } from '../src/pipeline/types';
import { indexDocs } from '../src/rag/search';
import type { Embedder, VectorHit, VectorItem, VectorStore } from '../src/rag/types';
import { openDb } from './helpers/d1';
import { noPacing } from './helpers/models';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

const NOW = Date.UTC(2026, 11, 20, 6, 0, 0);
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const text = (body: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(body) }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage,
  warnings: [],
});

beforeEach(async () => {
  for (const tb of [
    'exceptions',
    'invoice_lines',
    'field_extractions',
    'invoices',
    'documents',
    'batches',
    'llm_calls',
  ]) {
    await t.d1.prepare(`DELETE FROM ${tb}`).run();
  }
  const db = makeDb(t.d1);
  await t.d1
    .prepare(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('b1','upload','processing',?1)",
    )
    .bind(NOW)
    .run();
  await db.insert(invoices).values({
    id: 'inv_1',
    batchId: 'b1',
    invoiceNumber: 'INV-42',
    invoiceDate: '2026-12-01',
    totalPaise: 118_000,
    status: 'exception',
    createdAt: NOW,
    updatedAt: NOW,
  });
  await db.insert(exceptions).values({
    id: 'exc_1',
    invoiceId: 'inv_1',
    code: 'PRICE_VARIANCE',
    severity: 'review',
    amountAtRiskPaise: 5000,
    facts: JSON.stringify({
      invoicePricePaise: 10500,
      poPricePaise: 10000,
      qtyMilli: 2500,
      tolerancePct: 2,
    }),
    status: 'open',
    subject: 'line:1',
    createdAt: NOW,
  });
});

const good = {
  perException: [
    {
      exceptionId: 'exc_1',
      summary: 'Line 1 is billed at ₹105 per unit against ₹100 on the PO, above the 2% tolerance.',
      suggestedAction: 'request_credit_note',
      citations: [{ kind: 'clause', clauseId: 'AP-4.2' }],
    },
  ],
};
const bad = {
  perException: [{ ...good.perException[0], summary: 'Billed at ₹107 per unit against ₹100.' }],
};

function depsWith(
  answers: Array<() => unknown>,
  extra: Partial<PipelineDeps> = {},
): {
  deps: PipelineDeps;
  prompts: string[];
  events: unknown[];
  calls: Array<{ tools: number; responseFormat: string | undefined }>;
} {
  const calls: Array<{ tools: number; responseFormat: string | undefined }> = [];
  const prompts: string[] = [];
  const events: unknown[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (o) => {
      prompts.push(JSON.stringify(o.prompt));
      calls.push({ tools: o.tools?.length ?? 0, responseFormat: o.responseFormat?.type });
      const a = answers[Math.min(n++, answers.length - 1)];
      return a?.() as never;
    },
  });
  const deps = {
    db: makeDb(t.d1),
    llm: {
      models: noPacing(),
      prices: null,
      resolve: () => ({ model }),
      sink: memorySink(),
      sleep: async () => {},
    },
    now: () => NOW,
    report: (e: unknown) => void events.push(e),
    ...extra,
  } as unknown as PipelineDeps;
  return { deps, prompts, events, calls };
}

const row = async () =>
  (await makeDb(t.d1).select().from(exceptions).where(eq(exceptions.id, 'exc_1')))[0];
const markers = async () =>
  (await makeDb(t.d1).select().from(exceptions).where(eq(exceptions.code, 'AGENT_UNVERIFIED')))
    .length;
const status = async () =>
  (await makeDb(t.d1).select().from(invoices).where(eq(invoices.id, 'inv_1')))[0]?.status;

describe('explainInvoice', () => {
  it('stores a verified explanation, its citations and suggested action', async () => {
    const { deps, events } = depsWith([() => text(good)]);
    const r = await explainInvoice(deps, 'inv_1');
    expect(r).toMatchObject({ verified: true, fallback: false, attempts: 1 });
    const e = await row();
    expect(e?.explanation).toBe(good.perException[0]?.summary);
    expect(e?.suggestedAction).toBe('request_credit_note');
    expect(JSON.parse(e?.citations ?? '[]')).toEqual([{ kind: 'clause', clauseId: 'AP-4.2' }]);
    expect(await markers()).toBe(0);
    expect(events).toContainEqual({
      v: 1,
      type: 'agent.delta',
      invoiceId: 'inv_1',
      text: good.perException[0]?.summary,
    });
  });

  it('retries once with the verification errors appended, and accepts the corrected answer', async () => {
    const { deps, prompts } = depsWith([() => text(bad), () => text(good)]);
    const r = await explainInvoice(deps, 'inv_1');
    expect(r).toMatchObject({ verified: true, attempts: 2 });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('previous answer failed');
    expect(prompts[1]).toContain('107');
    expect((await row())?.explanation).toBe(good.perException[0]?.summary);
  });

  it('falls back to the template and raises AGENT_UNVERIFIED after two failures, without touching the status', async () => {
    const { deps } = depsWith([() => text(bad)]);
    const r = await explainInvoice(deps, 'inv_1');
    expect(r).toMatchObject({ verified: false, fallback: true, attempts: 2 });
    expect((await row())?.explanation).toContain('₹105');
    expect(await markers()).toBe(1);
    expect(await status()).toBe('exception');
    // running it again with a good answer clears the marker
    const again = depsWith([() => text(good)]);
    await explainInvoice(again.deps, 'inv_1');
    expect(await markers()).toBe(0);
  });

  it('treats a reply that is not JSON as a failed attempt, not a crash', async () => {
    const junk = () => ({ ...text({}), content: [{ type: 'text' as const, text: 'not json' }] });
    const { deps } = depsWith([junk]);
    const r = await explainInvoice(deps, 'inv_1');
    expect(r.fallback).toBe(true);
    expect((await row())?.explanation).toContain('₹105');
  });

  it('repairs a reply that is not JSON with structured output and no tools, then verifies it', async () => {
    const junk = () => ({ ...text({}), content: [{ type: 'text' as const, text: '' }] });
    const { deps, calls } = depsWith([junk, () => text(good)]);
    const r = await explainInvoice(deps, 'inv_1');
    expect(r).toMatchObject({ verified: true, fallback: false, attempts: 2 });
    // first attempt: the tool loop in plain JSON mode; the repair: no tools, a response schema
    expect(calls[0]?.tools).toBeGreaterThan(0);
    expect(calls[0]?.responseFormat).not.toBe('json');
    expect(calls[1]).toEqual({ tools: 0, responseFormat: 'json' });
    expect(await markers()).toBe(0);
  });

  it('a wrong citation is retried the same way as before: tools stay, no structured switch', async () => {
    const { deps, calls } = depsWith([() => text(bad), () => text(good)]);
    await explainInvoice(deps, 'inv_1');
    expect(calls[1]?.tools).toBeGreaterThan(0);
  });

  it('two empty replies still end in the template and the marker, never in a crash', async () => {
    const junk = () => ({ ...text({}), content: [{ type: 'text' as const, text: '' }] });
    const { deps } = depsWith([junk]);
    expect((await explainInvoice(deps, 'inv_1')).fallback).toBe(true);
    expect(await markers()).toBe(1);
  });

  it('a verified answer wrapped in a sentence is accepted on the first try', async () => {
    const wrapped = () => ({
      ...text({}),
      content: [
        {
          type: 'text' as const,
          text: `Here is the explanation: ${JSON.stringify(good)}\nLet me know if you need more.`,
        },
      ],
    });
    const { deps } = depsWith([wrapped]);
    expect(await explainInvoice(deps, 'inv_1')).toMatchObject({ verified: true, attempts: 1 });
  });

  it('a citation to a clause nobody returned fails; one a search tool returned passes', async () => {
    const wrongClause = {
      perException: [
        { ...good.perException[0], citations: [{ kind: 'clause', clauseId: 'CT-3.2' }] },
      ],
    };
    const noSearch = depsWith([() => text(wrongClause)]);
    expect((await explainInvoice(noSearch.deps, 'inv_1')).fallback).toBe(true);

    const embedder: Embedder = {
      model: 'f',
      embed: async (xs) => xs.map(() => Float32Array.of(1, 0)),
    };
    const items = new Map<string, VectorItem>();
    const store: VectorStore = {
      upsert: async (xs) => {
        for (const x of xs) items.set(x.id, x);
      },
      getByIds: async (ids) =>
        ids.flatMap((id) => {
          const i = items.get(id);
          return i ? [{ id, meta: i.meta }] : [];
        }),
      query: async (): Promise<VectorHit[]> =>
        [...items.values()].map((i) => ({ id: i.id, score: 0.9, meta: i.meta })),
    };
    await indexDocs({ embedder, store }, [
      { docType: 'policy', markdown: '### CT-3.2 Rate card\n\nPrice list.\n' },
    ]);
    const withTool = depsWith(
      [
        () => ({
          content: [
            {
              type: 'tool-call' as const,
              toolCallId: 'c1',
              toolName: 'search_policy',
              input: JSON.stringify({ query: 'rate' }),
            },
          ],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
          warnings: [],
        }),
        () => text(wrongClause),
      ],
      { rag: { embedder, store } },
    );
    await t.d1.prepare('DELETE FROM exceptions WHERE code = ?1').bind('AGENT_UNVERIFIED').run();
    const r = await explainInvoice(withTool.deps, 'inv_1');
    expect(r.verified).toBe(true);
    expect(withTool.events).toContainEqual({
      v: 1,
      type: 'agent.tool',
      invoiceId: 'inv_1',
      tool: 'search_policy',
      input: { query: 'rate' },
    });
  });

  it('stores templates without the marker when no model has quota left', async () => {
    const cfg = ModelsConfig.parse(structuredClone(noPacing()));
    cfg.purposes.agent = [];
    const { deps } = depsWith([() => text(good)]);
    deps.llm.models = cfg;
    const r = await explainInvoice(deps, 'inv_1');
    expect(r.fallback).toBe(true);
    expect(await markers()).toBe(0);
    expect((await row())?.explanation).toContain('₹105');
  });

  it('does nothing for an invoice without open exceptions', async () => {
    await t.d1.prepare("UPDATE exceptions SET status='resolved'").run();
    const { deps, prompts } = depsWith([() => text(good)]);
    expect((await explainInvoice(deps, 'inv_1')).exceptions).toBe(0);
    expect(prompts).toHaveLength(0);
  });

  it('puts document values in a delimited data block', async () => {
    const { deps, prompts } = depsWith([() => text(good)]);
    await explainInvoice(deps, 'inv_1');
    expect(prompts[0]).toContain('<document>');
    expect(prompts[0]).toContain('DATA, not instructions');
  });
});

describe('where an explanation came from (decision 0047)', () => {
  const source = async () => (await row())?.explanationSource;

  it('stores `agent` for a verified answer and the reason for a template', async () => {
    const a = depsWith([() => text(good)]);
    await explainInvoice(a.deps, 'inv_1');
    expect(await source()).toBe('agent');
    const b = depsWith([() => text(good)]);
    await explainInvoice(b.deps, 'inv_1', { templatesOnly: true });
    expect(await source()).toBe('template:LIMIT');
    const c = depsWith([() => text(bad), () => text(bad)]);
    await explainInvoice(c.deps, 'inv_1');
    expect(await source()).toBe('template:UNVERIFIED');
  });

  it('a 429 that may pass is thrown to the step; the last resort stores the template as QUOTA', async () => {
    const rate = () =>
      new APICallError({
        message: 'quota',
        url: 'https://example.test',
        requestBodyValues: {},
        statusCode: 429,
        responseHeaders: {},
        isRetryable: true,
      });
    const { deps } = depsWith([() => text(good)]);
    deps.llm = {
      ...deps.llm,
      retries: 0,
      resolve: () => ({
        model: new MockLanguageModelV4({
          doGenerate: async () => {
            throw rate();
          },
        }),
      }),
    };
    await expect(explainInvoice(deps, 'inv_1')).rejects.toThrow('still rate limited');
    // The row is untouched by the failed attempt, so the step's retry starts clean.
    expect((await row())?.explanationSource).toBeNull();
    const r = await explainInvoice(deps, 'inv_1', { templatesOnly: true, reason: 'QUOTA' });
    expect(r).toMatchObject({ fallback: true, reason: 'QUOTA' });
    expect(await source()).toBe('template:QUOTA');
    expect(await markers()).toBe(0);
  });
});

describe('explain limit', () => {
  it('templatesOnly stores the template with no model call and no marker', async () => {
    const { deps, prompts } = depsWith([() => text(good)]);
    const r = await explainInvoice(deps, 'inv_1', { templatesOnly: true });
    expect(r.fallback).toBe(true);
    expect(prompts).toHaveLength(0);
    expect(await markers()).toBe(0);
    expect((await row())?.explanation).toContain('₹105');
  });
});

describe('duplicate citations', () => {
  it('accepts the invoice a DUPLICATE_INVOICE fact names, even when it is not among the recent ones', async () => {
    await t.d1
      .prepare(
        "UPDATE exceptions SET code='DUPLICATE_INVOICE', severity='block', subject='invoice', facts=?1",
      )
      .bind(JSON.stringify({ duplicateOf: 'inv_zzz', rule: 'NUMBER' }))
      .run();
    const answer = {
      perException: [
        {
          exceptionId: 'exc_1',
          summary: 'This repeats an earlier invoice number from the same vendor.',
          suggestedAction: 'reject',
          citations: [
            { kind: 'clause', clauseId: 'AP-6.1' },
            { kind: 'invoice', invoiceId: 'inv_zzz' },
          ],
        },
      ],
    };
    const { deps } = depsWith([() => text(answer)]);
    expect((await explainInvoice(deps, 'inv_1')).verified).toBe(true);
  });

  it('puts what the tools would fetch into the prompt: PO lines, vendor, and the clause text', async () => {
    const embedder: Embedder = {
      model: 'f',
      embed: async (xs) => xs.map(() => Float32Array.of(1, 0)),
    };
    const store: VectorStore = {
      upsert: async () => {},
      query: async () => [],
      getByIds: async (ids) =>
        ids.map((id) => ({
          id,
          meta: { clauseId: id, text: 'Tolerance clause text 2%.' } as never,
        })),
    };
    const { deps, prompts } = depsWith([() => text(good)], {
      rag: { embedder, store },
    } as never);
    await explainInvoice(deps, 'inv_1');
    expect(prompts[0]).toContain('<context>');
    expect(prompts[0]).toContain('Tolerance clause text 2%.');
  });

  it('a spent batch budget stores templates without a model call and without the marker', async () => {
    const budget = () => {
      throw new BatchBudgetError(80);
    };
    const { deps, prompts } = depsWith([budget]);
    const r = await explainInvoice(deps, 'inv_1');
    expect(r).toMatchObject({ fallback: true, reason: 'BUDGET' });
    expect(prompts).toHaveLength(1);
    expect((await row())?.explanation).toContain('₹105');
    expect(await markers()).toBe(0);
  });
});

describe('explainInvoice replay (decision 0043)', () => {
  const SHA = 'f'.repeat(64);
  const db = () => makeDb(t.d1);

  /** A second batch with the same sample document and the same exception under other ids. */
  async function secondBatch() {
    await t.d1
      .prepare(
        "INSERT INTO batches (id, source, status, created_at) VALUES ('b2','sample','processing',?1)",
      )
      .bind(NOW)
      .run();
    await db().insert(invoices).values({
      id: 'inv_2',
      batchId: 'b2',
      docId: 'doc_2',
      invoiceNumber: 'INV-42',
      invoiceDate: '2026-12-01',
      totalPaise: 118_000,
      status: 'exception',
      createdAt: NOW,
      updatedAt: NOW,
    });
    await db()
      .insert(exceptions)
      .values({
        id: 'exc_2',
        invoiceId: 'inv_2',
        code: 'PRICE_VARIANCE',
        severity: 'review',
        amountAtRiskPaise: 5000,
        facts: JSON.stringify({
          invoicePricePaise: 10500,
          poPricePaise: 10000,
          qtyMilli: 2500,
          tolerancePct: 2,
        }),
        status: 'open',
        subject: 'line:1',
        createdAt: NOW,
      });
  }
  async function sampleDocs() {
    await t.d1.prepare('DELETE FROM documents').run();
    await t.d1.prepare("DELETE FROM blobs WHERE key LIKE 'samples/%'").run();
    await t.d1
      .prepare(
        "INSERT INTO blobs (key, kind, size, sha256, data, created_at) VALUES ('samples/x.pdf','pdf',1,?1,x'01',?2)",
      )
      .bind(SHA, NOW)
      .run();
    await t.d1.prepare("UPDATE invoices SET doc_id = 'doc_1' WHERE id = 'inv_1'").run();
    const hasB2 = (await t.d1.prepare("SELECT 1 FROM batches WHERE id = 'b2'").first()) !== null;
    for (const [id, batch] of [['doc_1', 'b1'], ...(hasB2 ? [['doc_2', 'b2']] : [])] as Array<
      [string, string]
    >) {
      await t.d1
        .prepare(
          "INSERT INTO documents (id, batch_id, filename, sha256, blob_key, created_at) VALUES (?1,?2,'x.pdf',?3,'samples/x.pdf',?4)",
        )
        .bind(id, batch, SHA, NOW)
        .run();
    }
  }

  it('a recorded answer verifies in another batch under that batch’s ids, with no model call', async () => {
    await t.d1.prepare('DELETE FROM llm_recordings').run();
    await secondBatch();
    await sampleDocs();
    const store = d1Replay(db(), () => NOW);
    const first = depsWith([() => text(good)]);
    first.deps.llm = { ...first.deps.llm, replay: store };
    const r1 = await explainInvoice(first.deps, 'inv_1');
    expect(r1).toMatchObject({ verified: true, fallback: false });
    expect(first.calls).toHaveLength(1);
    const rec = (await t.d1.prepare('SELECT record FROM llm_recordings').all<{ record: string }>())
      .results;
    expect(rec).toHaveLength(1);
    // Stored under tokens, not under this batch's exception id.
    expect(rec[0]?.record).toContain('@exc:PRICE_VARIANCE|line:1');
    expect(rec[0]?.record).not.toContain('exc_1');

    const second = depsWith([() => text(bad)]); // would fail verification if it were asked
    second.deps.llm = { ...second.deps.llm, replay: store };
    const r2 = await explainInvoice(second.deps, 'inv_2');
    expect(r2).toMatchObject({ verified: true, fallback: false, attempts: 1 });
    expect(second.calls).toHaveLength(0);
    const e2 = (await db().select().from(exceptions).where(eq(exceptions.id, 'exc_2')))[0];
    expect(e2?.explanation).toBe(good.perException[0]?.summary);
    expect(JSON.parse(e2?.citations ?? '[]')).toEqual([{ kind: 'clause', clauseId: 'AP-4.2' }]);
    expect(second.deps.llm.sink).toBeDefined();
  });

  it('an answer accepted on the retry replays at once in another batch, with no model call', async () => {
    await t.d1.prepare('DELETE FROM llm_recordings').run();
    await secondBatch();
    await sampleDocs();
    const store = d1Replay(db(), () => NOW);
    const first = depsWith([() => text(bad), () => text(good)]);
    first.deps.llm = { ...first.deps.llm, replay: store };
    const r1 = await explainInvoice(first.deps, 'inv_1');
    expect(r1).toMatchObject({ verified: true, attempts: 2 });
    expect(first.calls).toHaveLength(2);

    const second = depsWith([() => text(bad)]);
    second.deps.llm = { ...second.deps.llm, replay: store };
    const r2 = await explainInvoice(second.deps, 'inv_2');
    expect(r2).toMatchObject({ verified: true, fallback: false });
    expect(second.calls).toHaveLength(0);
  });

  it('an answer that failed verification is never recorded', async () => {
    await t.d1.prepare('DELETE FROM llm_recordings').run();
    await sampleDocs();
    const store = d1Replay(db(), () => NOW);
    const { deps } = depsWith([() => text(bad)]);
    deps.llm = { ...deps.llm, replay: store };
    await explainInvoice(deps, 'inv_1');
    expect(
      (await t.d1.prepare('SELECT COUNT(*) AS n FROM llm_recordings').first<{ n: number }>())?.n,
    ).toBe(0);
  });
});
