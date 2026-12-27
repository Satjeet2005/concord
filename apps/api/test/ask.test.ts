import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { askTools, rupees } from '../src/ask/tools';
import { makeDb } from '../src/db/client';
import { memorySink } from '../src/llm/sinks';
import { setAskDeps } from '../src/routes/ask';
import { openDb } from './helpers/d1';
import { type Fakes, makeEnv, TOKENS } from './helpers/env';
import { noPacing } from './helpers/models';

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
const NOW = Date.now();
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const toolCall = (input: unknown, toolName = 'find_invoices') => ({
  content: [
    {
      type: 'tool-call' as const,
      toolCallId: `t${Math.random()}`,
      toolName,
      input: JSON.stringify(input),
    },
  ],
  finishReason: { unified: 'tool-calls' as const, raw: undefined },
  usage,
  warnings: [],
});
const answer = (body: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(body) }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage,
  warnings: [],
});

beforeEach(async () => {
  for (const tb of [
    'llm_calls',
    'exceptions',
    'decisions',
    'invoices',
    'vendors',
    'batches',
    'request_counters',
  ]) {
    await run(`DELETE FROM ${tb}`);
  }
  await run(
    "INSERT INTO batches (id, source, status, created_at) VALUES ('b1','upload','done',?1), ('b2','upload','done',?1)",
    NOW,
  );
  await run(
    "INSERT INTO vendors (id, name, gstin) VALUES ('v1','Acme_Traders','29AAAAA0000A1Z5'), ('v2','Beta Co','29BBBBB0000B1Z5')",
  );
  const inv = (
    id: string,
    batch: string,
    vendor: string,
    status: string,
    total: number,
    risk: number,
    date: string,
  ) =>
    run(
      'INSERT INTO invoices (id, batch_id, doc_id, vendor_id, invoice_number, invoice_date, status, total_paise, amount_at_risk_paise, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10)',
      id,
      batch,
      `doc_${id}`,
      vendor,
      `N-${id}`,
      date,
      status,
      total,
      risk,
      NOW,
    );
  await inv('i1', 'b1', 'v1', 'exception', 118_000, 5_000, '2026-12-01');
  await inv('i2', 'b1', 'v2', 'exception', 236_000, 9_000, '2026-12-02');
  await inv('i3', 'b1', 'v2', 'ready', 50_000, 0, '2026-12-03');
  await inv('i4', 'b2', 'v1', 'exception', 77_700, 1_000, '2026-12-04');
  await run(
    "INSERT INTO exceptions (id, invoice_id, code, severity, status, subject) VALUES ('e1','i1','PRICE_VARIANCE','review','open','s1'), ('e2','i2','PRICE_VARIANCE','review','open','s2'), ('e3','i2','NO_RECEIPT','review','waived','s3')",
  );
  f = await makeEnv(t.d1);
});

function useModel(answers: Array<() => unknown>) {
  const prompts: string[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (o) => {
      prompts.push(JSON.stringify(o.prompt));
      return answers[Math.min(n++, answers.length - 1)]?.() as never;
    },
  });
  setAskDeps(async () => ({
    db: makeDb(t.d1),
    llm: {
      models: noPacing(),
      prices: null,
      resolve: () => ({ model }),
      sink: memorySink(),
      sleep: async () => {},
    },
  }));
  return { prompts, calls: () => n };
}
const ask = (body: unknown, who: keyof typeof TOKENS | null = 'clerk') =>
  app.request(
    '/v1/ask',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(who ? { authorization: `Bearer ${TOKENS[who]}` } : {}),
      },
      body: JSON.stringify(body),
    },
    f.env,
  );
/** The parts of an AI SDK UI message stream, in order. */
async function parts(r: Response) {
  return (await r.text())
    .split('\n')
    .filter((l) => l.startsWith('data: ') && !l.includes('[DONE]'))
    .map((l) => JSON.parse(l.slice(6)) as { type: string; delta?: string; data?: unknown });
}
const text = (ps: Awaited<ReturnType<typeof parts>>) =>
  ps
    .filter((p) => p.type === 'text-delta')
    .map((p) => p.delta)
    .join('');

const GOOD = {
  answer: '2 invoices are in exception, worth ₹3,540.00 in total.',
  citations: [{ resultId: 'r1', kind: 'result', id: 'r1' }],
};

describe('POST /v1/ask', () => {
  it('streams a verified answer with a link for every citation', async () => {
    const m = useModel([
      () => toolCall({ status: 'exception', batchId: 'b1' }),
      () =>
        answer({
          ...GOOD,
          citations: [
            ...GOOD.citations,
            { resultId: 'r1', kind: 'invoice', id: 'i1' },
            { resultId: 'r1', kind: 'document', id: 'doc_i2' },
          ],
        }),
    ]);
    const r = await ask({ question: 'How many invoices are in exception?' });
    expect(r.status).toBe(200);
    const ps = await parts(r);
    expect(ps[0]?.type).toBe('text-start');
    expect(text(ps)).toBe(GOOD.answer);
    const cit = ps.find((p) => p.type === 'data-citations')?.data as {
      verified: boolean;
      links: Array<{ kind: string; href: string | null }>;
    };
    expect(cit.verified).toBe(true);
    expect(cit.links).toEqual([
      { resultId: 'r1', kind: 'result', id: 'r1', href: null },
      { resultId: 'r1', kind: 'invoice', id: 'i1', href: '/v1/invoices/i1' },
      { resultId: 'r1', kind: 'document', id: 'doc_i2', href: '/v1/documents/doc_i2/pdf' },
    ]);
    expect(m.calls()).toBe(2); // one tool step, one answer
    expect(m.prompts[0]).toContain('<question>');
  });

  it('retries once with the failed checks, and accepts the corrected answer', async () => {
    const bad = { ...GOOD, answer: '2 invoices are in exception, worth ₹3,500.00 in total.' };
    const m = useModel([
      () => toolCall({ status: 'exception', batchId: 'b1' }),
      () => answer(bad),
      () => toolCall({ status: 'exception', batchId: 'b1' }),
      () => answer(GOOD),
    ]);
    const ps = await parts(await ask({ question: 'Total in exception?' }));
    expect(text(ps)).toBe(GOOD.answer);
    expect(m.prompts[2]).toContain('failed these checks');
    expect(m.prompts[2]).toContain('3500');
  });

  it('withholds an answer it cannot verify instead of showing it', async () => {
    const bad = { ...GOOD, answer: 'Worth ₹9,999.00 in total.' };
    useModel([() => toolCall({ status: 'exception', batchId: 'b1' }), () => answer(bad)]);
    const ps = await parts(await ask({ question: 'Total in exception?' }));
    expect(text(ps)).toMatch(/could not verify/);
    expect(text(ps)).not.toContain('9,999');
    const cit = ps.find((p) => p.type === 'data-citations')?.data as {
      verified: boolean;
      links: unknown[];
    };
    expect(cit).toEqual({ verified: false, links: [] });
  });

  it('a figure with no citation is withheld too', async () => {
    useModel([
      () => toolCall({ status: 'exception', batchId: 'b1' }),
      () => answer({ answer: '2 invoices.', citations: [] }),
    ]);
    expect(text(await parts(await ask({ question: 'How many?' })))).toMatch(/could not verify/);
  });

  it('validates the body, needs a token, and is limited per IP', async () => {
    useModel([() => answer({ answer: 'Nothing.', citations: [] })]);
    expect((await ask({ question: '' })).status).toBe(400);
    expect((await ask({ question: 'x'.repeat(501) })).status).toBe(400);
    expect((await ask({ nope: 1 })).status).toBe(400);
    expect((await ask({ question: 'hi' }, null)).status).toBe(401);
    await run('DELETE FROM request_counters');
    f = await makeEnv(t.d1, {
      limits: {
        version: 1,
        sample: { perIpPerMinute: 10, batchesPerDay: 10 },
        ask: { perIpPerMinute: 2 },
      },
    });
    expect((await ask({ question: 'a' })).status).toBe(200);
    expect((await ask({ question: 'b' })).status).toBe(200);
    const limited = await ask({ question: 'c' });
    expect(limited.status).toBe(429);
  });
});

describe('ask tools', () => {
  const find = async (input: Record<string, unknown>, scope: { batchId?: string } = {}) => {
    const { tools, results } = askTools(makeDb(t.d1), scope);
    // biome-ignore lint/suspicious/noExplicitAny: calling the tool directly
    const out = await (tools.find_invoices as any).execute(input, {
      toolCallId: 'x',
      messages: [],
    });
    return { out, results };
  };

  it('sums totals itself and returns rupee strings', async () => {
    const { out, results } = await find({ status: 'exception', batchId: 'b1' });
    expect(out).toMatchObject({
      resultId: 'r1',
      count: 2,
      totalRupees: '3540.00',
      amountAtRiskRupees: '140.00',
    });
    expect(out.rows.map((r: { invoiceId: string }) => r.invoiceId)).toEqual(['i2', 'i1']);
    expect(results[0]?.id).toBe('r1');
  });

  it('filters by vendor, date range and open exception code, and ignores waived exceptions', async () => {
    expect((await find({ vendorName: 'beta' })).out.count).toBe(2);
    expect((await find({ from: '2026-12-02', to: '2026-12-03' })).out.count).toBe(2);
    expect((await find({ code: 'PRICE_VARIANCE' })).out.count).toBe(2);
    expect((await find({ code: 'NO_RECEIPT' })).out.count).toBe(0); // waived, not open
  });

  it('a LIKE wildcard in the vendor name matches nothing extra', async () => {
    expect((await find({ vendorName: '%' })).out.count).toBe(0);
    expect((await find({ vendorName: 'Acme_T' })).out.count).toBe(2); // the underscore is literal
    expect((await find({ vendorName: 'Acme-T' })).out.count).toBe(0);
  });

  it('a batch scope overrides whatever batch the model asks for', async () => {
    const { out } = await find({ batchId: 'b2' }, { batchId: 'b1' });
    expect(out.rows.map((r: { invoiceId: string }) => r.invoiceId).sort()).toEqual([
      'i1',
      'i2',
      'i3',
    ]);
    const { tools } = askTools(makeDb(t.d1), { batchId: 'b1' });
    // biome-ignore lint/suspicious/noExplicitAny: calling the tool directly
    const other = await (tools.get_invoice as any).execute(
      { invoiceId: 'i4' },
      { toolCallId: 'x', messages: [] },
    );
    expect(other.found).toBe(false);
  });

  it('counts exceptions per code, and summarises per vendor', async () => {
    const { tools } = askTools(makeDb(t.d1), {});
    // biome-ignore lint/suspicious/noExplicitAny: calling the tool directly
    const c = await (tools.count_exceptions as any).execute({}, { toolCallId: 'x', messages: [] });
    expect(c).toMatchObject({ total: 2, byCode: { PRICE_VARIANCE: 2 } });
    // biome-ignore lint/suspicious/noExplicitAny: calling the tool directly
    const v = await (tools.summarize_by_vendor as any).execute(
      { status: 'exception' },
      { toolCallId: 'x', messages: [] },
    );
    expect(v.vendors[0]).toEqual({
      vendor: 'Beta Co',
      invoices: 1,
      totalRupees: '2360.00',
      amountAtRiskRupees: '90.00',
    });
  });

  it('formats rupees from integer paise', () => {
    expect([rupees(0), rupees(5), rupees(118_050), rupees(100), rupees(-250)]).toEqual([
      '0.00',
      '0.05',
      '1180.50',
      '1.00',
      '-2.50',
    ]);
  });
});
