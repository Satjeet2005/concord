import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { openDb } from './helpers/d1';
import { type Fakes, makeEnv, TOKENS } from './helpers/env';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let f: Fakes;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

const run = (sql: string, ...a: unknown[]) =>
  t.d1
    .prepare(sql)
    .bind(...a)
    .run();
// 2026-12-20 12:00 UTC is 20 December in Pacific time too.
const T0 = Date.UTC(2026, 11, 20, 12, 0, 0);

const inv = (id: string, batch: string, status: string, risk: number, updated: number, at = T0) =>
  run(
    'INSERT INTO invoices (id, batch_id, status, amount_at_risk_paise, total_paise, created_at, updated_at) VALUES (?1,?2,?3,?4,100000,?5,?6)',
    id,
    batch,
    status,
    risk,
    at,
    updated,
  );
const exc = (id: string, inv: string, code: string) =>
  run(
    "INSERT INTO exceptions (id, invoice_id, code, severity, status, subject) VALUES (?1,?2,?3,'review','open',?1)",
    id,
    inv,
    code,
  );
const call = (id: string, batch: string, cost: number, equiv: number, at = T0) =>
  run(
    "INSERT INTO llm_calls (id, batch_id, purpose, model, input_tokens, output_tokens, cost_micro_usd, paid_equiv_micro_usd, created_at) VALUES (?1,?2,'extract','m',100,10,?3,?4,?5)",
    id,
    batch,
    cost,
    equiv,
    at,
  );
const get = async (q = '', who: keyof typeof TOKENS | null = 'clerk') => {
  const r = await app.request(
    `/v1/metrics/summary${q}`,
    { headers: who ? { authorization: `Bearer ${TOKENS[who]}` } : {} },
    f.env,
  );
  return { status: r.status, body: (await r.json()) as Record<string, any> };
};

beforeEach(async () => {
  for (const tb of ['corrections', 'decisions', 'exceptions', 'llm_calls', 'invoices', 'batches']) {
    await run(`DELETE FROM ${tb}`);
  }
  f = await makeEnv(t.d1);
  await run(
    "INSERT INTO batches (id, source, status, created_at) VALUES ('b1','upload','done',?1)",
    T0,
  );
  await run(
    "INSERT INTO batches (id, source, status, created_at) VALUES ('b2','upload','done',?1)",
    T0 + 86_400_000 * 3,
  );
  // b1: ten invoices
  await inv('i1', 'b1', 'ready', 0, T0 + 1000); // touchless
  await inv('i2', 'b1', 'approved', 0, T0 + 2000); // auto-approved, touchless
  await run(
    "INSERT INTO decisions (id, invoice_id, actor_id, action, created_at) VALUES ('d_auto','i2','system:policy','approve',?1)",
    T0,
  );
  await inv('i3', 'b1', 'ready', 0, T0 + 3000); // corrected: not touchless
  await run(
    "INSERT INTO corrections (id, invoice_id, line_no, field, actor_id, created_at) VALUES ('c1','i3',0,'grandTotal','usr_clerk',?1)",
    T0,
  );
  await inv('i4', 'b1', 'exception', 5000, T0 + 4000);
  await exc('e1', 'i4', 'PRICE_VARIANCE');
  await inv('i5', 'b1', 'rejected', 7000, T0 + 5000);
  await exc('e2', 'i5', 'DUPLICATE_INVOICE');
  await run(
    "INSERT INTO decisions (id, invoice_id, actor_id, action, created_at) VALUES ('d5','i5','usr_manager','reject',?1)",
    T0 + 6000,
  );
  await inv('i6', 'b1', 'on_hold', 3000, T0 + 7000);
  await exc('e3', 'i6', 'PRICE_VARIANCE');
  await run(
    "INSERT INTO decisions (id, invoice_id, actor_id, action, created_at) VALUES ('d6','i6','usr_clerk','request_credit_note',?1)",
    T0 + 8000,
  );
  await inv('i7', 'b1', 'failed', 0, T0 + 9000);
  // b2, three days later
  await inv('j1', 'b2', 'ready', 0, T0 + 86_400_000 * 3 + 500, T0 + 86_400_000 * 3);
  await call('l1', 'b1', 0, 400);
  await call('l2', 'b1', 0, 600);
  await call('l3', 'b2', 5, 100, T0 + 86_400_000 * 3);
});

describe('GET /v1/metrics/summary', () => {
  it('needs a token and validates the window', async () => {
    expect((await get('', null)).status).toBe(401);
    expect((await get('?from=yesterday')).status).toBe(400);
  });

  it('computes the PRD table for one batch', async () => {
    const { status, body } = await get('?batchId=b1');
    expect(status).toBe(200);
    expect(body.window).toEqual({ batchId: 'b1', from: null, to: null, invoices: 7 });
    // i1 and i2 only: i3 has a correction, i4 to i6 have exceptions, i7 failed
    expect(body.touchless).toEqual({ count: 2, rate: 2 / 7 });
    expect(body.exceptionsByCode).toEqual([
      { code: 'PRICE_VARIANCE', count: 2 },
      { code: 'DUPLICATE_INVOICE', count: 1 },
    ]);
    // rejected i5 (7000) and credit-note i6 (3000); i4 is only an exception
    expect(body.amountAtRiskCaughtPaise).toBe(10_000);
    expect(body.cost).toMatchObject({
      llmCalls: 2,
      inputTokens: 200,
      outputTokens: 20,
      billedMicroUsd: 0,
      paidEquivMicroUsd: 1000,
      billedPerInvoiceUsd: 0,
    });
    expect(body.cost.paidEquivPerInvoiceUsd).toBeCloseTo(1000 / 7 / 1e6, 12);
  });

  it('latency is final-status time minus batch start, over invoices no person touched', async () => {
    const { body } = await get('?batchId=b1');
    // i1 1000, i2 2000 (auto), i4 4000; i3, i5, i6 were touched by a person; i7 failed
    expect(body.latencyMs).toEqual({ p50: 2000, p95: 4000, samples: 3 });
  });

  it('a date range selects by Pacific date', async () => {
    const { body } = await get('?from=2026-12-23&to=2026-12-23');
    expect(body.window.invoices).toBe(1);
    expect(body.touchless.count).toBe(1);
    expect(body.cost).toMatchObject({ llmCalls: 1, billedMicroUsd: 5 });
    const all = await get('');
    expect(all.body.window.invoices).toBe(8);
    expect(all.body.cost.llmCalls).toBe(3);
  });

  it('an empty window has null rates, not zeros', async () => {
    const { body } = await get('?from=2030-01-01&to=2030-01-02');
    expect(body.window.invoices).toBe(0);
    expect(body.touchless).toEqual({ count: 0, rate: null });
    expect(body.cost.billedPerInvoiceUsd).toBeNull();
    expect(body.latencyMs).toEqual({ p50: null, p95: null, samples: 0 });
  });
});
