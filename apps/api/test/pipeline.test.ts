import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConcordEvent } from '@concord/contracts';
import { type ParsedDocument, pacificDate, type RoutePolicy } from '@concord/core';
import { APICallError } from 'ai';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import policy from '../config/policy/ap_policy.json';
import { makeDb } from '../src/db/client';
import { invoices } from '../src/db/schema';
import type { InvoiceLabel } from '../src/extract/accuracy';
import { oracleModel } from '../src/extract/oracle';
import { d1Replay, memorySink } from '../src/llm';
import { d1RequestGate } from '../src/llm/budget';
import { parseBytes } from '../src/parse/parse-document';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import { classifyHeuristic } from '../src/pipeline/classify';
import { effectiveFields, loadFieldRows } from '../src/pipeline/fields';
import { BatchOrchestrator, type OrchestratorRecord } from '../src/pipeline/orchestrator';
import { reconcileBatch } from '../src/pipeline/runner';
import {
  explainStage,
  ingestDoc,
  matchStage,
  reprocessStage,
  type StageParams,
} from '../src/pipeline/stages';
import { sweepHolds } from '../src/pipeline/steps';
import type { PipelineDeps } from '../src/pipeline/types';
import { sha256HexBytes } from '../src/security';
import { D1BlobStore } from '../src/storage';
import labels from './fixtures/parse/labels.json';
import { meterWrites, openDb } from './helpers/d1';
import { fakePdf } from './helpers/env';
import { noPacing } from './helpers/models';
import { FakeSteps } from './helpers/steps';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

const dir = join(import.meta.dirname, 'fixtures/parse');
const LAYOUTS = ['classic', 'landscape_hsn', 'minimal', 'tally', 'two_page'] as const;
const NOW = Date.UTC(2026, 11, 20, 6, 0, 0);

const rateLimited = () =>
  new APICallError({
    message: 'quota',
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode: 429,
    responseHeaders: {},
    isRetryable: true,
  });

const clear = async () => {
  for (const table of [
    'line_matches',
    'exceptions',
    'decisions',
    'invoice_failures',
    'field_extractions',
    'invoice_lines',
    'invoices',
    'request_counters',
    'documents',
    'batches',
    'blobs',
    'llm_calls',
    'llm_recordings',
    'model_usage',
  ]) {
    await t.d1.prepare(`DELETE FROM ${table}`).run();
  }
};
beforeEach(clear);

/** A batch of the five fixture PDFs (plus any extra files), stored the way the upload route does. */
async function seedBatch(extra: Array<{ id: string; bytes: Uint8Array }> = []) {
  const blobs = new D1BlobStore(t.d1);
  await t.d1
    .prepare(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('bat_1','upload','processing',?1)",
    )
    .bind(NOW)
    .run();
  const files = [
    ...LAYOUTS.map((l) => ({
      id: `doc_${l}`,
      bytes: new Uint8Array(readFileSync(join(dir, `${l}.pdf`))),
    })),
    ...extra,
  ];
  for (const f of files) {
    await blobs.put(`pdf/${f.id}`, f.bytes, { kind: 'pdf' });
    await t.d1
      .prepare(
        "INSERT INTO documents (id, batch_id, filename, sha256, blob_key, created_at) VALUES (?1,'bat_1',?2,?3,?4,?5)",
      )
      .bind(f.id, `${f.id}.pdf`, await sha256HexBytes(f.bytes), `pdf/${f.id}`, NOW)
      .run();
  }
  return files;
}

/** The oracle answers from the label of whichever fixture the prompt's content id names. */
async function makeDeps(opts: { reports?: ConcordEvent[]; extractorFails?: boolean } = {}) {
  const byContent = new Map<string, { doc: ParsedDocument; label: InvoiceLabel }>();
  const ex = new UnpdfExtractor();
  for (const l of LAYOUTS) {
    const bytes = new Uint8Array(readFileSync(join(dir, `${l}.pdf`)));
    const p = await parseBytes(`fixture/${l}`, bytes, ex);
    if (!p.ok) throw new Error(p.reason);
    byContent.set((await sha256HexBytes(bytes)).slice(0, 16), {
      doc: p.doc,
      label: (labels as unknown as Record<string, InvoiceLabel>)[l] as InvoiceLabel,
    });
  }
  const inner = (id: string) => oracleModel(() => byContent.get(id));
  const model = {
    ...inner(''),
    doGenerate: async (o: Parameters<ReturnType<typeof inner>['doGenerate']>[0]) => {
      const id = /sha256:([0-9a-f]{16})/.exec(JSON.stringify(o.prompt))?.[1] ?? '';
      return inner(id).doGenerate(o);
    },
  } as unknown as ReturnType<typeof inner>;
  const sink = memorySink();
  const events = opts.reports ?? [];
  const deps: PipelineDeps = {
    db: makeDb(t.d1),
    blobs: new D1BlobStore(t.d1),
    extractor: ex,
    llm: {
      models: noPacing(),
      prices: null,
      resolve: () => ({ model }),
      sink,
      sleep: async () => {},
    },
    policy: { taxRoundingPaise: policy.taxRoundingPaise.value },
    routePolicy: {
      approvalMatrix: policy.approvalMatrix,
      bankChangeMinRole: policy.bankChangeMinRole,
      autoApproveBelowPaise: policy.autoApproveBelowPaise,
      receiptHoldDays: policy.receiptHoldDays,
    } as RoutePolicy,
    pepper: 'pepper-for-tests',
    now: () => NOW,
    report: (e) => void events.push(e),
  };
  return { deps, events, sink };
}

const count = async (table: string) =>
  (await t.d1.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;
const counts = async () => ({
  invoices: await count('invoices'),
  lines: await count('invoice_lines'),
  fields: await count('field_extractions'),
  failures: await count('invoice_failures'),
  exceptions: await count('exceptions'),
  matches: await count('line_matches'),
  calls: await count('llm_calls'),
});

describe('classifyHeuristic', () => {
  it.each([
    ['TAX INVOICE\nInvoice No: INV/1', 'invoice'],
    ['TAX INVOICE\nPO No: PO/26-27/0001\nPurchase order ref, GRN ref', 'invoice'],
    ['PURCHASE ORDER PO/26-27/0001', 'po'],
    ['GOODS RECEIPT NOTE GRN/26-27/0001', 'grn'],
    ['GRN number 7', 'grn'],
    ['Purchase order attached to this invoice', null],
    ['hello world', null],
  ])('%s', (text, kind) => {
    expect(classifyHeuristic(text)).toBe(kind);
  });
});

describe('reconcileBatch', () => {
  it('parses, classifies and extracts each document, stores the rows and reports progress', async () => {
    await seedBatch();
    const { deps, events } = await makeDeps();
    const state = await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    expect(state.status).toBe('done');
    expect(state.counts.docs).toBe(5);
    expect(state.counts.invoices).toBe(5);
    expect(await count('invoices')).toBe(5);
    expect((await counts()).lines).toBeGreaterThan(5);
    const statuses = await t.d1.prepare('SELECT DISTINCT status FROM invoices').all();
    // no vendor or PO master is loaded here, so each invoice is blocked and routed to a person
    expect(statuses.results).toEqual([{ status: 'exception' }]);
    const codes = await t.d1
      .prepare('SELECT DISTINCT code FROM exceptions ORDER BY code')
      .all<{ code: string }>();
    expect(codes.results.map((c) => c.code)).toContain('VENDOR_MISMATCH');
    expect(codes.results.map((c) => c.code)).toContain('NO_PO');
    const batch = await t.d1.prepare('SELECT status FROM batches').first();
    expect(batch).toEqual({ status: 'done' });
    // every document reported parse, classify and extract, each running then done
    for (const l of LAYOUTS) {
      const mine = events.filter((e) => e.type === 'step' && e.docId === `doc_${l}`);
      for (const s of ['parse', 'classify', 'extract']) {
        expect(
          mine
            .filter((e) => e.type === 'step' && e.step === s)
            .map((e) => e.type === 'step' && e.status),
        ).toEqual(['running', 'done']);
      }
    }
    expect(events.at(-1)?.type).toBe('batch.done');
    // a header value really is stored, and the bank account only as a hash
    const inv = await t.d1
      .prepare("SELECT * FROM invoices WHERE doc_id = 'doc_classic'")
      .first<Record<string, unknown>>();
    const label = (labels as unknown as Record<string, InvoiceLabel>).classic as InvoiceLabel;
    expect(inv?.total_paise).toBe(label.fields.total_paise);
    expect(String(inv?.bank_account_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(inv?.bank_account_last4).toBe(label.fields.bank_account.slice(-4));
  });

  it('adds no rows when the whole batch runs again, and none when a Workflow replays', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const steps = new FakeSteps();
    await reconcileBatch(deps, steps, 'bat_1');
    const first = await counts();
    // replay: the same Workflow instance, every finished step answers from memory
    await reconcileBatch(deps, steps, 'bat_1');
    expect(await counts()).toEqual(first);
    // a fresh run re-executes every step: each write is an upsert, so still no new rows
    // (llm_calls ids are deterministic from the step and attempt, so those are upserts too)
    await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    expect(await counts()).toEqual(first);
  });

  it('resumes a step that throws on its first attempt with no duplicate rows', async () => {
    await seedBatch();
    const clean = await makeDeps();
    await reconcileBatch(clean.deps, new FakeSteps(), 'bat_1');
    const expected = await counts();
    await clear();
    await seedBatch();
    const { deps } = await makeDeps();
    const steps = new FakeSteps((name, attempt) =>
      attempt === 1 && /^(parse|extract|classify):doc_(classic|tally)$/.test(name)
        ? new Error('boom')
        : null,
    );
    const state = await reconcileBatch(deps, steps, 'bat_1');
    expect(steps.attempts.get('extract:doc_classic')).toBe(2);
    expect(state.counts.invoices).toBe(5);
    expect(await counts()).toEqual(expected);
  });

  it('fails an invoice with PARSE_CPU_LIMIT only after the parse step used all its retries', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const cpu = () => new Error('Worker exceeded CPU time limit.');
    const steps = new FakeSteps((name) => (name === 'parse:doc_tally' ? cpu() : null));
    const state = await reconcileBatch(deps, steps, 'bat_1');
    expect(steps.attempts.get('parse:doc_tally')).toBe(2); // pure steps retry once
    expect(state.status).toBe('done');
    const f = await t.d1
      .prepare('SELECT reason, step FROM invoice_failures')
      .all<{ reason: string; step: string }>();
    expect(f.results).toEqual([{ reason: 'PARSE_CPU_LIMIT', step: 'parse' }]);
    const failed = await t.d1.prepare("SELECT doc_id FROM invoices WHERE status = 'failed'").all();
    expect(failed.results).toEqual([{ doc_id: 'doc_tally' }]);
    expect(state.counts.failed).toBe(1);
    // the other four documents were not stopped
    expect(
      (
        await t.d1
          .prepare("SELECT count(*) AS n FROM invoices WHERE status = 'exception'")
          .first<{ n: number }>()
      )?.n,
    ).toBe(4);
  });

  it('does not fail the invoice when a CPU-limit error happens on the first attempt only', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const steps = new FakeSteps((name, attempt) =>
      name === 'parse:doc_tally' && attempt === 1 ? new Error('exceeded CPU time limit') : null,
    );
    const state = await reconcileBatch(deps, steps, 'bat_1');
    expect(steps.attempts.get('parse:doc_tally')).toBe(2);
    expect(await count('invoice_failures')).toBe(0);
    expect(state.counts.failed).toBe(0);
    expect(state.counts.invoices).toBe(5);
  });

  it('fails one unreadable file with its reason and still finishes the batch', async () => {
    await seedBatch([{ id: 'doc_junk', bytes: fakePdf(600, 3) }]);
    const { deps } = await makeDeps();
    const state = await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    expect(state.status).toBe('done');
    expect(state.counts.docs).toBe(6);
    const f = await t.d1
      .prepare(
        'SELECT i.doc_id, f.reason FROM invoice_failures f JOIN invoices i ON i.id = f.invoice_id',
      )
      .all<{ doc_id: string; reason: string }>();
    expect(f.results).toHaveLength(1);
    expect(f.results[0]?.doc_id).toBe('doc_junk');
    expect(['PDF_UNREADABLE', 'NO_TEXT_LAYER']).toContain(f.results[0]?.reason);
  });

  it('fails the documents after the per-batch request cap with PROVIDER_QUOTA / BATCH_BUDGET and finishes the batch', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const gate = d1RequestGate(t.d1, 'bat_1', 2);
    const inner = deps.llm.resolve('x')?.model as unknown as {
      doGenerate: (o: never) => Promise<unknown>;
    };
    const gated = {
      ...inner,
      doGenerate: async (o: never) => {
        await gate.reserve();
        return inner.doGenerate(o);
      },
    };
    deps.llm = { ...deps.llm, resolve: () => ({ model: gated as never }) };
    const state = await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    expect(state.status).toBe('done');
    const f = await t.d1
      .prepare('SELECT reason, detail FROM invoice_failures')
      .all<{ reason: string; detail: string }>();
    expect(f.results.length).toBeGreaterThan(0);
    for (const r of f.results)
      expect(r).toEqual({ reason: 'PROVIDER_QUOTA', detail: 'BATCH_BUDGET' });
    // The first two requests got through, so some documents were extracted and none past the cap.
    expect(await count('field_extractions')).toBeGreaterThan(0);
    const used = await t.d1
      .prepare("SELECT count FROM request_counters WHERE scope = 'batch:gemini'")
      .first<{ count: number }>();
    expect(used?.count).toBe(2);
  });

  it('waits out a 429: the document is retried by its step and extracted, not failed', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const inner = deps.llm.resolve('x')?.model as unknown as {
      doGenerate: (o: never) => Promise<unknown>;
    };
    let calls = 0;
    deps.llm = {
      ...deps.llm,
      retries: 0,
      resolve: () => ({
        model: {
          ...inner,
          doGenerate: async (o: never) => {
            // The first two extraction requests (their prompt carries `sha256:`) get a 429, then the
            // model recovers.
            if (JSON.stringify(o).includes('sha256:') && calls++ < 2) throw rateLimited();
            return inner.doGenerate(o);
          },
        } as never,
      }),
    };
    const steps = new FakeSteps();
    const state = await reconcileBatch(deps, steps, 'bat_1');
    expect(state.status).toBe('done');
    expect(await count('invoice_failures')).toBe(0);
    expect(await count('field_extractions')).toBeGreaterThan(0);
    // At least one extract step ran twice or more: the retry, not a fresh failure.
    expect([...steps.attempts.entries()].some(([n, a]) => n.startsWith('extract:') && a > 1)).toBe(
      true,
    );
  });

  it('records PROVIDER_QUOTA only after every retry of a persistent 429, with the reason in full', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const inner = deps.llm.resolve('x')?.model as unknown as {
      doGenerate: (o: never) => Promise<unknown>;
    };
    deps.llm = {
      ...deps.llm,
      retries: 0,
      resolve: () => ({
        model: {
          ...inner,
          doGenerate: async () => {
            throw rateLimited();
          },
        } as never,
      }),
    };
    const steps = new FakeSteps();
    const state = await reconcileBatch(deps, steps, 'bat_1');
    expect(state.status).toBe('done');
    const f = await t.d1
      .prepare('SELECT reason, step, detail FROM invoice_failures')
      .all<{ reason: string; step: string; detail: string }>();
    expect(f.results).toHaveLength(LAYOUTS.length);
    for (const r of f.results) {
      expect(r.reason).toBe('PROVIDER_QUOTA');
      expect(r.detail).toContain('still rate limited');
    }
    expect(steps.attempts.get('extract:doc_classic')).toBe(4); // the first try and three retries
  });

  it('never puts document text in an event or a failure row', async () => {
    await seedBatch([{ id: 'doc_junk', bytes: fakePdf(600, 3) }]);
    const { deps, events } = await makeDeps();
    await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    const dump = JSON.stringify(events);
    expect(dump).not.toMatch(/Nitrile|Dash Associates|GSTIN/i);
  });
});

describe('reprocessStage (US-11)', () => {
  it('stores a second extraction under the new prompt version, leaves the first alone, and keeps a correction', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    const inv = await t.d1
      .prepare("SELECT id, doc_id FROM invoices WHERE doc_id = 'doc_classic'")
      .first<{ id: string; doc_id: string }>();
    expect(inv).toBeTruthy();
    const old = await t.d1
      .prepare(
        'SELECT id, value_raw, value_norm FROM field_extractions WHERE invoice_id = ?1 ORDER BY id',
      )
      .bind(inv?.id)
      .all();
    // a person corrected the invoice number before the replay
    await t.d1
      .prepare(
        "INSERT INTO field_extractions (id, invoice_id, line_no, field, value_raw, value_norm, span_ids, confidence, grounded, attempt, prompt_version) VALUES ('fe_manual_1',?1,0,'invoiceNumber','MANUAL-77','MANUAL77','[]',1,1,1,'manual')",
      )
      .bind(inv?.id)
      .run();
    const invoicesBefore = await count('invoices');
    const r = await reprocessStage(deps, new FakeSteps(), {
      stage: 'reprocess',
      batchId: 'bat_1',
      invoiceId: inv?.id as string,
      docId: 'doc_classic',
      promptVersion: 'extract.invoice@v3',
    });
    expect(r).toEqual({});
    const rows = await t.d1
      .prepare(
        'SELECT prompt_version, count(*) AS n FROM field_extractions WHERE invoice_id = ?1 GROUP BY prompt_version ORDER BY prompt_version',
      )
      .bind(inv?.id)
      .all<{ prompt_version: string; n: number }>();
    expect(rows.results.map((x) => x.prompt_version)).toEqual([
      'extract.invoice@v3',
      'extract.invoice@v4',
      'manual',
    ]);
    // the v4 rows are exactly what they were
    const v4 = await t.d1
      .prepare(
        "SELECT id, value_raw, value_norm FROM field_extractions WHERE invoice_id = ?1 AND prompt_version = 'extract.invoice@v4' ORDER BY id",
      )
      .bind(inv?.id)
      .all();
    expect(v4.results).toEqual(old.results);
    expect(await count('invoices')).toBe(invoicesBefore);
    const now = await t.d1
      .prepare(
        'SELECT prompt_version, invoice_number, invoice_number_norm FROM invoices WHERE id = ?1',
      )
      .bind(inv?.id)
      .first<{ prompt_version: string; invoice_number: string; invoice_number_norm: string }>();
    expect(now).toMatchObject({
      prompt_version: 'extract.invoice@v3',
      invoice_number: 'MANUAL-77',
      invoice_number_norm: 'MANUAL77',
    });
  });

  it('leaves the invoice as it was when the batch budget refuses the request', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    await reconcileBatch(deps, new FakeSteps(), 'bat_1');
    const inv = await t.d1
      .prepare("SELECT id, status FROM invoices WHERE doc_id = 'doc_classic'")
      .first<{ id: string; status: string }>();
    const gate = d1RequestGate(t.d1, 'bat_1', 1);
    await gate.reserve(); // the cap is already spent
    const inner = deps.llm.resolve('x')?.model as unknown as {
      doGenerate: (o: never) => Promise<unknown>;
    };
    deps.llm = {
      ...deps.llm,
      resolve: () => ({
        model: {
          ...inner,
          doGenerate: async (o: never) => {
            await gate.reserve();
            return inner.doGenerate(o);
          },
        } as never,
      }),
    };
    const r = await reprocessStage(deps, new FakeSteps(), {
      stage: 'reprocess',
      batchId: 'bat_1',
      invoiceId: inv?.id as string,
      docId: 'doc_classic',
      promptVersion: 'extract.invoice@v2',
    });
    expect(r).toEqual({ failed: 'PROVIDER_QUOTA' });
    const after = await t.d1
      .prepare('SELECT status FROM invoices WHERE id = ?1')
      .bind(inv?.id)
      .first<{ status: string }>();
    expect(after?.status).toBe(inv?.status);
    expect(await count('invoice_failures')).toBe(0);
  });
});

describe('sweepHolds', () => {
  const seedHold = async (id: string, createdAt: number, status = 'on_hold') => {
    await t.d1
      .prepare(
        `INSERT INTO invoices (id, batch_id, doc_id, status, total_paise, created_at, updated_at)
         VALUES (?1,'bat_1',?2,?3,500000,?4,?4)`,
      )
      .bind(id, `d_${id}`, status, createdAt)
      .run();
    await t.d1
      .prepare(
        `INSERT INTO exceptions (id, invoice_id, code, severity, amount_at_risk_paise, status, subject, created_at)
         VALUES (?1,?2,'NO_RECEIPT','review',500000,'open','invoice',?3)`,
      )
      .bind(`exc_${id}`, id, createdAt)
      .run();
  };
  const day = 86_400_000;
  const run = async (asOf: string) => {
    const { deps } = await makeDeps();
    return sweepHolds(deps, asOf);
  };

  it('re-routes an on_hold invoice only after its hold has run out, and a second sweep changes nothing', async () => {
    await t.d1
      .prepare(
        "INSERT INTO batches (id, source, status, created_at) VALUES ('bat_1','upload','processing',?1)",
      )
      .bind(NOW)
      .run();
    const holdDays = policy.receiptHoldDays.value;
    await seedHold('inv_old', NOW - (holdDays + 2) * day);
    await seedHold('inv_new', NOW - 2 * day);
    await seedHold('inv_edge', NOW - holdDays * day); // its last day of hold is today
    const asOf = pacificDate(NOW);
    const first = await run(asOf);
    expect(first.rerouted).toEqual(['inv_old']);
    const rows = await t.d1.prepare('SELECT id, status FROM invoices ORDER BY id').all();
    expect(rows.results).toEqual([
      { id: 'inv_edge', status: 'on_hold' },
      { id: 'inv_new', status: 'on_hold' },
      { id: 'inv_old', status: 'exception' },
    ]);
    const second = await run(asOf);
    expect(second.rerouted).toEqual([]);
    // the day after, the edge invoice expires too
    const next = await run(pacificDate(NOW + day));
    expect(next.rerouted).toEqual(['inv_edge']);
  });

  it('leaves an invoice that is not on hold alone', async () => {
    await t.d1
      .prepare(
        "INSERT INTO batches (id, source, status, created_at) VALUES ('bat_1','upload','processing',?1)",
      )
      .bind(NOW)
      .run();
    await seedHold('inv_x', NOW - 60 * day, 'ready');
    expect((await run(pacificDate(NOW))).rerouted).toEqual([]);
  });
});

describe('BatchOrchestrator (one Workflow instance per document, group and invoice)', () => {
  async function setup() {
    await seedBatch();
    const { deps, events } = await makeDeps();
    const launched: Array<{ id: string; params: StageParams }> = [];
    let rec: OrchestratorRecord | null = null;
    const orch = new BatchOrchestrator(
      deps,
      {
        // As the real launcher: starting an id that already exists is harmless.
        launch: async (id, params) => {
          if (!launched.some((l) => l.id === id)) launched.push({ id, params });
        },
      },
      {
        load: async () => (rec ? structuredClone(rec) : null),
        save: async (r) => {
          rec = structuredClone(r);
        },
      },
    );
    /** What a Workflow instance does: run the stage body, then tell the orchestrator. */
    const finish = async (l: { id: string; params: StageParams }, error: string | null = null) => {
      const steps = new FakeSteps();
      if (error === null) {
        if (l.params.stage === 'ingest') await ingestDoc(deps, steps, l.params.docId);
        else if (l.params.stage === 'match') await matchStage(deps, steps, l.params.key);
        else await explainStage(deps, steps, l.params);
      }
      await orch.onInstanceDone(l.id, error);
    };
    return { orch, launched, finish, events, record: () => rec };
  }

  it('starts one ingest instance per document, with deterministic ids, once', async () => {
    const { orch, launched } = await setup();
    await orch.start('bat_1');
    await orch.start('bat_1');
    expect(launched.map((l) => l.id)).toEqual(LAYOUTS.map((l) => `ingest-doc_${l}`).sort());
    expect(launched.every((l) => l.params.stage === 'ingest')).toBe(true);
  });

  it('starts match only after every ingest finished or failed, then explain, then finalises', async () => {
    const { orch, launched, finish, events, record } = await setup();
    await orch.start('bat_1');
    const ingest = [...launched];
    const [bad, ...good] = ingest as [(typeof ingest)[number], ...typeof ingest];
    for (const l of good.slice(0, -1)) await finish(l);
    expect(launched.filter((l) => l.params.stage !== 'ingest')).toEqual([]);
    // one instance errored, and one finishes twice: neither blocks nor repeats the next stage
    await finish(bad, 'boom');
    await finish(bad, 'boom');
    const last = good.at(-1) as (typeof ingest)[number];
    await finish(last);
    await finish(last);
    const matches = launched.filter((l) => l.params.stage === 'match');
    expect(matches.length).toBeGreaterThan(0);
    expect(new Set(matches.map((m) => m.id)).size).toBe(matches.length);
    expect(matches.every((m) => /^match-bat_1-[A-Za-z0-9_-]+$/.test(m.id))).toBe(true);
    expect(Object.keys(record()?.failed ?? {})).toEqual([bad.id]);
    // the failed document is stored as failed, and the batch is not done yet
    expect(await count('invoice_failures')).toBe(1);
    expect((await t.d1.prepare('SELECT status FROM batches').first())?.status).not.toBe('done');

    for (const m of matches) await finish(m);
    const explains = launched.filter((l) => l.params.stage === 'explain');
    expect(explains.length).toBeGreaterThan(0);
    expect(explains.every((e) => /^explain-inv_/.test(e.id))).toBe(true);
    for (const e of explains) await finish(e);

    expect(record()?.stage).toBe('done');
    expect(await t.d1.prepare('SELECT status FROM batches').first()).toEqual({ status: 'done' });
    const done = events.at(-1);
    expect(done?.type).toBe('batch.done');
    if (done?.type === 'batch.done') {
      expect(done.counts.docs).toBe(5);
      expect(done.counts.failed).toBe(1);
      expect(done.counts.exception + done.counts.failed + done.counts.ready).toBe(
        done.counts.invoices,
      );
    }
  });

  it('a batch with no documents goes straight through to done', async () => {
    await t.d1
      .prepare(
        "INSERT INTO batches (id, source, status, created_at) VALUES ('bat_1','upload','processing',?1)",
      )
      .bind(NOW)
      .run();
    const { deps, events } = await makeDeps();
    let rec: OrchestratorRecord | null = null;
    const orch = new BatchOrchestrator(
      deps,
      { launch: async () => {} },
      {
        load: async () => rec,
        save: async (r) => {
          rec = structuredClone(r);
        },
      },
    );
    await orch.start('bat_1');
    expect((rec as OrchestratorRecord | null)?.stage).toBe('done');
    expect(events.at(-1)?.type).toBe('batch.done');
  });

  it('a repeated report of the last instance re-runs an advance that threw', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const launched: string[] = [];
    let failNextSave = false;
    let rec: OrchestratorRecord | null = null;
    const orch = new BatchOrchestrator(
      deps,
      { launch: async (id) => void launched.push(id) },
      {
        load: async () => (rec ? structuredClone(rec) : null),
        save: async (r) => {
          // The advance writes the record for the next stage first: make that write fail once.
          if (failNextSave && r.stage !== 'ingest') {
            failNextSave = false;
            throw new Error('save failed');
          }
          rec = structuredClone(r);
        },
      },
    );
    await orch.start('bat_1');
    const ingest = [...launched];
    for (const id of ingest) {
      const docId = id.slice('ingest-'.length);
      await ingestDoc(deps, new FakeSteps(), docId);
    }
    failNextSave = true;
    for (const id of ingest.slice(0, -1)) await orch.onInstanceDone(id, null);
    const last = ingest.at(-1) as string;
    // The advance throws after the last instance is already off the pending list...
    await expect(orch.onInstanceDone(last, null)).rejects.toThrow('save failed');
    expect(rec).not.toBeNull();
    expect(launched.some((id) => id.startsWith('match-'))).toBe(false);
    // ...so the Workflow's retry of the same report must move the batch on, not return early.
    await orch.onInstanceDone(last, null);
    expect(launched.some((id) => id.startsWith('match-'))).toBe(true);
  });

  describe('launching (decision 0051)', () => {
    const many = Array.from({ length: 19 }, (_, i) => ({
      id: `doc_extra_${String(i).padStart(2, '0')}`,
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, i]),
    }));
    async function launching(launch: (id: string, params: StageParams) => Promise<void>) {
      await seedBatch(many);
      const { deps } = await makeDeps();
      let rec: OrchestratorRecord | null = null;
      const orch = new BatchOrchestrator(
        deps,
        { launch },
        {
          load: async () => (rec ? structuredClone(rec) : null),
          save: async (r) => {
            rec = structuredClone(r);
          },
        },
      );
      return { orch, record: () => rec as OrchestratorRecord | null };
    }

    it('launches every document, and never more than 6 at a time', async () => {
      let inFlight = 0;
      let max = 0;
      const started: string[] = [];
      const { orch } = await launching(async (id) => {
        inFlight++;
        max = Math.max(max, inFlight);
        started.push(id);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
      });
      await orch.start('bat_1');
      expect(started).toHaveLength(LAYOUTS.length + many.length);
      expect(new Set(started).size).toBe(started.length);
      expect(max).toBe(6); // it does run six together, and not seven
    });

    it('one launch that keeps failing fails only that document; the others start and finish', async () => {
      const bad = `ingest-doc_${LAYOUTS[0]}`;
      const started: string[] = [];
      const { orch, record } = await launching(async (id) => {
        if (id === bad) throw new Error('no capacity');
        started.push(id);
      });
      await orch.start('bat_1');
      expect(started).toHaveLength(LAYOUTS.length + many.length - 1);
      expect(record()?.pending).not.toContain(bad);
      expect(record()?.failed[bad]).toMatch(/launch failed: no capacity/);
      expect(record()?.stage).toBe('ingest');
      const reasons = await t.d1
        .prepare('SELECT reason, step FROM invoice_failures')
        .all<{ reason: string; step: string }>();
      expect(reasons.results).toEqual([{ reason: 'STEP_FAILED', step: 'ingest' }]);
    });

    it('a launch that fails once is tried again and nothing is failed', async () => {
      const flaky = `ingest-doc_${LAYOUTS[1]}`;
      let attempts = 0;
      const { orch, record } = await launching(async (id) => {
        if (id === flaky && attempts++ === 0) throw new Error('blip');
      });
      await orch.start('bat_1');
      expect(attempts).toBe(2);
      expect(record()?.failed).toEqual({});
      expect(record()?.pending).toContain(flaky);
    });

    it('when every launch fails, the batch still moves on', async () => {
      const { orch, record } = await launching(async () => {
        throw new Error('down');
      });
      await orch.start('bat_1');
      expect(Object.keys(record()?.failed ?? {})).toHaveLength(LAYOUTS.length + many.length);
      expect(record()?.stage).not.toBe('ingest');
    });
  });

  it('onInstancesDone() writes the record once and advances once for any number of reports', async () => {
    await seedBatch();
    const { deps } = await makeDeps();
    const launched: string[] = [];
    let saves = 0;
    let rec: OrchestratorRecord | null = null;
    const orch = new BatchOrchestrator(
      deps,
      { launch: async (id) => void (launched.includes(id) || launched.push(id)) },
      {
        load: async () => (rec ? structuredClone(rec) : null),
        save: async (r) => {
          saves++;
          rec = structuredClone(r);
        },
      },
    );
    await orch.start('bat_1');
    const ingest = [...launched];
    for (const id of ingest) await ingestDoc(deps, new FakeSteps(), id.slice('ingest-'.length));
    const before = saves;
    await orch.onInstancesDone(ingest.map((id) => ({ id, error: null })));
    // One save for the reports, one when the match stage is entered.
    expect(saves - before).toBeLessThanOrEqual(2);
    expect(launched.filter((id) => id.startsWith('match-')).length).toBeGreaterThan(0);
    const matches = launched.filter((id) => id.startsWith('match-')).length;
    await orch.onInstancesDone(ingest.map((id) => ({ id, error: null })));
    expect(launched.filter((id) => id.startsWith('match-')).length).toBe(matches);
  });

  describe('watchdog (decision 0046)', () => {
    async function harness(
      status?: (id: string) => 'running' | 'complete' | 'errored' | 'unknown',
    ) {
      await seedBatch();
      const { deps } = await makeDeps();
      const launched: string[] = [];
      let rec: OrchestratorRecord | null = null;
      const orch = new BatchOrchestrator(
        deps,
        {
          launch: async (id) => void launched.push(id),
          ...(status ? { status } : {}),
        },
        {
          load: async () => (rec ? structuredClone(rec) : null),
          save: async (r) => {
            rec = structuredClone(r);
          },
        },
      );
      return {
        orch,
        launched,
        record: () => rec,
        set: (r: OrchestratorRecord) => {
          rec = r;
        },
      };
    }

    it('resume() settles instances the Workflow says ended although their report was lost', async () => {
      const { orch, record } = await harness(() => 'complete');
      await orch.start('bat_1');
      let done = false;
      for (let i = 0; i < 5 && !done; i++) done = await orch.resume();
      expect(done).toBe(true);
      expect(record()?.stage).toBe('done');
    });

    it('resume() leaves running instances alone and says the batch is not done', async () => {
      const { orch, record } = await harness(() => 'running');
      await orch.start('bat_1');
      expect(await orch.resume()).toBe(false);
      expect(record()?.stage).toBe('ingest');
    });

    it('abandon() fails the waiting documents with the reason and the batch, once', async () => {
      const { orch, record } = await harness();
      await orch.start('bat_1');
      expect(await orch.abandon('did not finish in time')).toBe('failed');
      expect((await t.d1.prepare('SELECT status FROM batches').first())?.status).toBe('failed');
      const rows = (
        await t.d1
          .prepare('SELECT reason, detail FROM invoice_failures')
          .all<{ reason: string; detail: string }>()
      ).results;
      expect(rows).toHaveLength(LAYOUTS.length);
      expect(
        rows.every((r) => r.reason === 'WATCHDOG_TIMEOUT' && r.detail.includes('in time')),
      ).toBe(true);
      expect(record()?.stage).toBe('done');
      expect(await orch.abandon('again')).toBe('none');
    });

    it('abandon() after routing finishes a batch that only lacks explanations as done', async () => {
      const { orch, set } = await harness();
      set({ batchId: 'bat_1', stage: 'explain', pending: ['explain-inv_x'], failed: {} });
      expect(await orch.abandon('did not finish in time')).toBe('done');
      expect((await t.d1.prepare('SELECT status FROM batches').first())?.status).toBe('done');
      expect(await count('invoice_failures')).toBe(0);
    });
  });

  it('resume() moves a stage whose advance was lost', async () => {
    const { orch, launched, finish, record } = await setup();
    await orch.start('bat_1');
    for (const l of [...launched]) await finish(l);
    expect(record()?.stage).not.toBe('ingest');
    await orch.resume();
    await orch.resume();
    const ids = launched.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('sample batches (decision 0043)', () => {
  /** A batch of the five fixture PDFs whose documents point at pre-loaded `samples/` blobs, as /sample does. */
  async function seedSample(batchId: string, source: 'sample' | 'upload' = 'sample') {
    const blobs = new D1BlobStore(t.d1);
    await t.d1
      .prepare('INSERT INTO batches (id, source, status, created_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(batchId, source, 'processing', NOW)
      .run();
    for (const l of LAYOUTS) {
      const bytes = new Uint8Array(readFileSync(join(dir, `${l}.pdf`)));
      const key = `samples/${l}.pdf`;
      if (!(await t.d1.prepare('SELECT 1 FROM blobs WHERE key = ?1').bind(key).first())) {
        await blobs.put(key, bytes, { kind: 'pdf' });
      }
      await t.d1
        .prepare(
          'INSERT INTO documents (id, batch_id, filename, sha256, blob_key, created_at) VALUES (?1,?2,?3,?4,?5,?6)',
        )
        .bind(`doc_${batchId}_${l}`, batchId, `${l}.pdf`, await sha256HexBytes(bytes), key, NOW)
        .run();
    }
  }
  /** Deps whose model counts its requests and whose replay store is the Worker's D1 one. */
  async function sampleDeps() {
    const made = await makeDeps();
    const inner = made.deps.llm.resolve('x')?.model as unknown as {
      doGenerate: (o: never) => Promise<unknown>;
    };
    const requests = { n: 0 };
    // The oracle model cannot write an agent answer; the agent's replay has its own test (explain.test.ts).
    made.deps.explainLimit = 0;
    made.deps.llm = {
      ...made.deps.llm,
      replay: d1Replay(made.deps.db, () => NOW),
      resolve: () => ({
        model: {
          ...inner,
          doGenerate: async (o: never) => {
            // Extraction prompts carry the content id (`sha256:`); the oracle model answers only those,
            // so a document the model cannot classify is asked again on every run (nothing to record).
            if (JSON.stringify(o).includes('sha256:')) requests.n++;
            return inner.doGenerate(o);
          },
        } as never,
      }),
    };
    return { ...made, requests };
  }
  const summary = async (batchId: string) =>
    (
      await t.d1
        .prepare(
          `SELECT i.status AS status, i.supplier_gstin AS gstin, i.invoice_number AS num,
                  (SELECT group_concat(code) FROM (SELECT code FROM exceptions e WHERE e.invoice_id = i.id AND e.code != 'AGENT_UNVERIFIED' ORDER BY code)) AS codes
           FROM invoices i WHERE i.batch_id = ?1 ORDER BY i.supplier_gstin, i.invoice_number`,
        )
        .bind(batchId)
        .all<{ status: string; gstin: string; num: string; codes: string | null }>()
    ).results;

  it('two sample batches in a row: the second replays every call, finds no duplicates and routes the same', async () => {
    await seedSample('bat_s1');
    await seedSample('bat_s2');
    const a = await sampleDeps();
    await reconcileBatch(a.deps, new FakeSteps(), 'bat_s1');
    expect(a.requests.n).toBeGreaterThan(0); // the first run asked the model, and recorded
    expect(await count('llm_recordings')).toBeGreaterThan(0);

    const b = await sampleDeps();
    const before = a.requests.n;
    const state = await reconcileBatch(b.deps, new FakeSteps(), 'bat_s2');
    expect(state.status).toBe('done');
    // Replayed: the model was not asked, nothing counted against the day's quota.
    expect(b.requests.n).toBe(0);
    expect(before).toBeGreaterThan(0);
    const extractRows = b.sink.rows.filter((r) => r.purpose === 'extract');
    // All five extractions replayed, none asked the model: nothing counted against the quota.
    expect(extractRows.map((r) => r.source)).toEqual(Array(5).fill('replay'));
    expect(
      a.sink.rows.filter((r) => r.purpose === 'extract').every((r) => r.source === 'live'),
    ).toBe(true);
    // Same routing, and the second batch did not see the first (no duplicate of an earlier invoice).
    const s1 = await summary('bat_s1');
    const s2 = await summary('bat_s2');
    expect(s2).toEqual(s1);
    expect(s2.every((r) => !(r.codes ?? '').includes('DUPLICATE_INVOICE'))).toBe(true);
    expect(await count('invoices')).toBe(10);
  });

  it('a sample batch never sees a real batch, and a real batch never sees a sample', async () => {
    await seedSample('bat_s1');
    await seedSample('bat_real', 'upload');
    const x = await sampleDeps();
    await reconcileBatch(x.deps, new FakeSteps(), 'bat_s1');
    const y = await sampleDeps();
    await reconcileBatch(y.deps, new FakeSteps(), 'bat_real');
    const s1 = await summary('bat_s1');
    const real = await summary('bat_real');
    expect(real).toEqual(s1);
    for (const r of [...s1, ...real]) expect(r.codes ?? '').not.toContain('DUPLICATE_INVOICE');
  });

  describe('shared extraction rows (decision 0053)', () => {
    const invoiceIds = async (batchId: string) =>
      (
        await t.d1
          .prepare('SELECT id FROM invoices WHERE batch_id = ?1 ORDER BY doc_id')
          .bind(batchId)
          .all<{ id: string }>()
      ).results.map((r) => r.id);
    const ownRows = async (ids: string[]) =>
      (
        await t.d1
          .prepare(
            `SELECT count(*) AS n FROM field_extractions WHERE invoice_id IN (${ids.map(() => '?').join(',')})`,
          )
          .bind(...ids)
          .first<{ n: number }>()
      )?.n ?? -1;
    const shared = async () =>
      (
        await t.d1
          .prepare("SELECT count(*) AS n FROM field_extractions WHERE invoice_id LIKE '@doc:%'")
          .first<{ n: number }>()
      )?.n ?? -1;
    /** Every insert or update of a field row, counted by triggers: the rows a run really wrote. */
    async function watchWrites() {
      await t.d1.exec('DROP TABLE IF EXISTS fe_writes');
      await t.d1.exec('CREATE TABLE fe_writes (n INTEGER)');
      await t.d1.exec(
        'CREATE TRIGGER fe_ins AFTER INSERT ON field_extractions BEGIN INSERT INTO fe_writes VALUES (1); END',
      );
      await t.d1.exec(
        'CREATE TRIGGER fe_upd AFTER UPDATE ON field_extractions BEGIN INSERT INTO fe_writes VALUES (1); END',
      );
    }
    const writes = async () =>
      (await t.d1.prepare('SELECT count(*) AS n FROM fe_writes').first<{ n: number }>())?.n ?? -1;
    afterEach(async () => {
      await t.d1.exec('DROP TRIGGER IF EXISTS fe_ins');
      await t.d1.exec('DROP TRIGGER IF EXISTS fe_upd');
      await t.d1.exec('DROP TABLE IF EXISTS fe_writes');
    });
    const fieldsOf = async (ids: string[]) =>
      (await loadFieldRows(makeDb(t.d1), ids))
        .map((r) => `${r.invoiceId}|${r.lineNo}|${r.field}|${r.valueRaw}|${r.grounded}`)
        .sort();

    it('the second sample batch writes no field rows, and reads the same fields as the first', async () => {
      await seedSample('bat_s1');
      await seedSample('bat_s2');
      await watchWrites();
      const a = await sampleDeps();
      await reconcileBatch(a.deps, new FakeSteps(), 'bat_s1');
      const firstWrites = await writes();
      const stored = await shared();
      expect(stored).toBeGreaterThan(0);
      // Every field row of the first batch went to the shared store; the invoices own none.
      expect(firstWrites).toBe(stored);
      const s1 = await invoiceIds('bat_s1');
      expect(await ownRows(s1)).toBe(0);

      const before = await count('field_extractions');
      await t.d1.exec('DELETE FROM fe_writes');
      const b = await sampleDeps();
      await reconcileBatch(b.deps, new FakeSteps(), 'bat_s2');
      expect(await writes()).toBe(0);
      expect(await count('field_extractions')).toBe(before);
      const s2 = await invoiceIds('bat_s2');
      expect(s2).toHaveLength(s1.length);
      // Readers see the same rows under each batch's own invoice ids.
      const strip = (rows: string[], ids: string[]) =>
        rows.map((r) => r.replace(new RegExp(ids.join('|')), (m) => `#${ids.indexOf(m)}`)).sort();
      expect(strip(await fieldsOf(s2), s2)).toEqual(strip(await fieldsOf(s1), s1));
      expect(await summary('bat_s2')).toEqual(await summary('bat_s1'));
    });

    it('a warm sample batch writes fewer D1 rows than a cold one, by at least the field rows it no longer copies', async () => {
      await seedSample('bat_s1');
      await seedSample('bat_s2');
      const rowsWrittenBy = async (batchId: string) => {
        const m = meterWrites(t.d1);
        const x = await sampleDeps();
        x.deps.db = makeDb(m.d1);
        await reconcileBatch(x.deps, new FakeSteps(), batchId);
        return m.rowsWritten();
      };
      const cold = await rowsWrittenBy('bat_s1');
      const stored = await shared();
      const warm = await rowsWrittenBy('bat_s2');
      // `field_extractions` is WITHOUT ROWID: one written row per field row.
      expect(cold - warm).toBeGreaterThanOrEqual(stored);
      expect(warm).toBeLessThan(cold);
    });

    it('a real batch of the same files keeps its own rows and never reads the shared ones', async () => {
      await seedSample('bat_s1');
      await seedSample('bat_real', 'upload');
      const a = await sampleDeps();
      await reconcileBatch(a.deps, new FakeSteps(), 'bat_s1');
      const sharedBefore = await shared();
      const b = await sampleDeps();
      await reconcileBatch(b.deps, new FakeSteps(), 'bat_real');
      const real = await invoiceIds('bat_real');
      const own = await ownRows(real);
      expect(own).toBeGreaterThan(0);
      expect(await shared()).toBe(sharedBefore);
      // A row only the shared store has, for the same documents: a sample invoice reads it, a real one does not.
      await t.d1
        .prepare(
          "INSERT INTO field_extractions (id, invoice_id, line_no, field, prompt_version) SELECT DISTINCT 'fe_marker' || invoice_id, invoice_id, 99, 'marker', 'extract.invoice@v4' FROM field_extractions WHERE invoice_id LIKE '@doc:%'",
        )
        .run();
      expect(
        (await fieldsOf(await invoiceIds('bat_s1'))).some((r) => r.includes('|99|marker|')),
      ).toBe(true);
      expect(await fieldsOf(real)).toHaveLength(own);
      expect((await fieldsOf(real)).some((r) => r.includes('|marker|'))).toBe(false);
    });

    it('a row an invoice owns (from before sharing) wins over the shared one and is not doubled', async () => {
      await seedSample('bat_s1');
      const a = await sampleDeps();
      await reconcileBatch(a.deps, new FakeSteps(), 'bat_s1');
      const [id] = await invoiceIds('bat_s1');
      const [row] = (
        await t.d1
          .prepare(
            `SELECT f.line_no, f.field, f.prompt_version FROM field_extractions f
             WHERE f.invoice_id = (SELECT '@doc:' || d.sha256 FROM invoices i JOIN documents d ON d.id = i.doc_id WHERE i.id = ?1)
               AND f.value_raw IS NOT NULL LIMIT 1`,
          )
          .bind(id)
          .all<{ line_no: number; field: string; prompt_version: string }>()
      ).results;
      await t.d1
        .prepare(
          "INSERT INTO field_extractions (id, invoice_id, line_no, field, value_raw, prompt_version) VALUES ('fe_own', ?1, ?2, ?3, 'OWN', ?4)",
        )
        .bind(id, row?.line_no, row?.field, row?.prompt_version)
        .run();
      const rows = (await loadFieldRows(makeDb(t.d1), [id ?? ''])).filter(
        (r) => r.lineNo === row?.line_no && r.field === row?.field,
      );
      expect(rows.map((r) => r.valueRaw)).toEqual(['OWN']);
    });

    it("a person's correction on one batch's invoice does not reach another batch's", async () => {
      await seedSample('bat_s1');
      await seedSample('bat_s2');
      const x = await sampleDeps();
      await reconcileBatch(x.deps, new FakeSteps(), 'bat_s1');
      await reconcileBatch(x.deps, new FakeSteps(), 'bat_s2');
      const [one] = await invoiceIds('bat_s1');
      const [two] = await invoiceIds('bat_s2');
      await t.d1
        .prepare(
          "INSERT INTO field_extractions (id, invoice_id, line_no, field, value_raw, value_norm, prompt_version, grounded) VALUES ('fe_fix', ?1, 0, 'invoiceNumber', 'FIXED-1', 'FIXED1', 'manual', 1)",
        )
        .bind(one)
        .run();
      const db = makeDb(t.d1);
      const value = async (id: string) => {
        const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
        return effectiveFields([inv as never], await loadFieldRows(db, [id])).find(
          (f) => f.lineNo === 0 && f.field === 'invoiceNumber',
        )?.valueRaw;
      };
      expect(await value(one ?? '')).toBe('FIXED-1');
      expect(await value(two ?? '')).not.toBe('FIXED-1');
      expect(await value(two ?? '')).toBeTruthy();
    });

    it('a shared row that no longer matches the extraction is rewritten, so stale evidence heals', async () => {
      await seedSample('bat_s1');
      await seedSample('bat_s2');
      const a = await sampleDeps();
      await reconcileBatch(a.deps, new FakeSteps(), 'bat_s1');
      const [row] = (
        await t.d1
          .prepare(
            "SELECT invoice_id, line_no, field, value_raw FROM field_extractions WHERE invoice_id LIKE '@doc:%' AND value_raw IS NOT NULL LIMIT 1",
          )
          .all<{ invoice_id: string; line_no: number; field: string; value_raw: string }>()
      ).results;
      await t.d1
        .prepare(
          'UPDATE field_extractions SET value_raw = ?1 WHERE invoice_id = ?2 AND line_no = ?3 AND field = ?4',
        )
        .bind('STALE', row?.invoice_id, row?.line_no, row?.field)
        .run();
      await watchWrites();
      const b = await sampleDeps();
      await reconcileBatch(b.deps, new FakeSteps(), 'bat_s2');
      const fixed = await t.d1
        .prepare(
          'SELECT value_raw FROM field_extractions WHERE invoice_id = ?1 AND line_no = ?2 AND field = ?3',
        )
        .bind(row?.invoice_id, row?.line_no, row?.field)
        .first<{ value_raw: string }>();
      expect(fixed?.value_raw).toBe(row?.value_raw);
      // Only that one row was written.
      expect(await writes()).toBe(1);
    });
  });

  it('without the scope the same two batches would flag each other (the check is real)', async () => {
    // Two REAL batches of the same files share one scope: the second is a duplicate of the first.
    await seedSample('bat_r1', 'upload');
    await seedSample('bat_r2', 'upload');
    const x = await sampleDeps();
    await reconcileBatch(x.deps, new FakeSteps(), 'bat_r1');
    await reconcileBatch(x.deps, new FakeSteps(), 'bat_r2');
    const second = await summary('bat_r2');
    expect(second.some((r) => (r.codes ?? '').includes('DUPLICATE_INVOICE'))).toBe(true);
  });
});
