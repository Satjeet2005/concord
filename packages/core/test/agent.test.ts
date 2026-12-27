import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type AgentExceptionCtx,
  type AgentResultT,
  allowedActions,
  explainTemplate,
  sourceClause,
  type VerifyContext,
  verifyAgent,
} from '../src/agent';

const ex = (
  over: Partial<AgentExceptionCtx> & { id: string; code: string },
): AgentExceptionCtx => ({
  severity: 'review',
  subject: 'invoice',
  facts: {},
  ...over,
});

const ctxFor = (
  exceptions: AgentExceptionCtx[],
  more: Partial<VerifyContext> = {},
): VerifyContext => ({
  exceptions,
  invoiceNumbers: [],
  fields: new Set(['grandTotal', 'quantity@1']),
  clausesSeen: new Set(),
  poLines: new Set(['PO-1#1']),
  grns: new Set(['GRN-1']),
  invoices: new Set(['inv_1', 'inv_0']),
  ...more,
});

const SAMPLES: AgentExceptionCtx[] = [
  ex({
    id: 'e1',
    code: 'GSTIN_INVALID',
    severity: 'block',
    facts: { gstin: '27AAPFU0939F1ZX', reason: 'CHECK_DIGIT' },
  }),
  ex({
    id: 'e2',
    code: 'VENDOR_MISMATCH',
    severity: 'block',
    facts: { supplierGstin: '27AAPFU0939F1ZV', reason: 'NOT_PO_VENDOR' },
  }),
  ex({ id: 'e3', code: 'NO_PO', severity: 'block', facts: { poNumber: 'PO-77' } }),
  ex({ id: 'e4', code: 'BANK_CHANGED', severity: 'block' }),
  ex({
    id: 'e5',
    code: 'TAX_MATH_ERROR',
    severity: 'block',
    facts: { failedChecks: 'total', maxGapPaise: 123456 },
  }),
  ex({
    id: 'e6',
    code: 'TAX_TYPE_MISMATCH',
    severity: 'block',
    facts: {
      supplierState: '27',
      placeOfSupply: '29',
      cgstPaise: 900,
      sgstPaise: 900,
      igstPaise: 0,
    },
  }),
  ex({
    id: 'e7',
    code: 'DUPLICATE_INVOICE',
    severity: 'block',
    facts: { duplicateOf: 'inv_0', rule: 'NUMBER' },
  }),
  ex({
    id: 'e8',
    code: 'UNMATCHED_LINE',
    subject: 'line:2',
    facts: { bestScorePpm: 400000, reason: 'BELOW_FLOOR' },
  }),
  ex({
    id: 'e9',
    code: 'PRICE_VARIANCE',
    subject: 'line:1',
    facts: { invoicePricePaise: 10500, poPricePaise: 10000, qtyMilli: 2500, tolerancePct: 2 },
  }),
  ex({ id: 'e10', code: 'NO_RECEIPT', subject: 'line:1', facts: { poLineNo: 1 } }),
  ex({
    id: 'e11',
    code: 'QTY_OVER_RECEIVED',
    severity: 'block',
    subject: 'line:1',
    facts: { poLineNo: 1, billedToDateMilli: 0, qtyMilli: 12000, acceptedMilli: 10000 },
  }),
  ex({
    id: 'e12',
    code: 'QTY_OVER_ORDERED',
    severity: 'block',
    subject: 'line:1',
    facts: { poLineNo: 1, billedToDateMilli: 5000, qtyMilli: 12000, orderedMilli: 15000 },
  }),
  ex({
    id: 'e13',
    code: 'GST_RATE_INVALID',
    subject: 'line:1',
    facts: { rateBp: 1200, reason: 'PO_RATE', invoiceDate: '2026-11-03', poRateBp: 1800 },
  }),
  ex({
    id: 'e14',
    code: 'GST_RATE_INVALID',
    subject: 'line:1',
    facts: { rateBp: 1200, reason: 'SLAB', invoiceDate: '2026-11-03' },
  }),
  ex({
    id: 'e15',
    code: 'FIELD_UNVERIFIED',
    subject: 'field:grandTotal',
    facts: { field: 'grandTotal' },
  }),
  ex({
    id: 'e16',
    code: 'FIELD_UNVERIFIED',
    subject: 'line:1',
    facts: { fields: 'quantity,unitPrice' },
  }),
];

describe('NO_RECEIPT after the receipt hold ran out (decision 0021)', () => {
  const e = ex({
    id: 'e10x',
    code: 'NO_RECEIPT',
    subject: 'line:1',
    facts: { poLineNo: 1, holdExpiredOn: '2026-12-20' },
  });
  it('says the hold ended, on that date, and still verifies', () => {
    const t = explainTemplate(e);
    expect(t.summary).toContain('2026-12-20');
    expect(t.summary).toMatch(/hold/i);
    const res: AgentResultT = { perException: [{ exceptionId: e.id, ...t }] };
    expect(verifyAgent(res, ctxFor([e]))).toEqual([]);
  });
  it('without the fact it keeps the plain wording', () => {
    expect(
      explainTemplate(
        ex({ id: 'e10', code: 'NO_RECEIPT', subject: 'line:1', facts: { poLineNo: 1 } }),
      ).summary,
    ).not.toMatch(/hold/i);
  });
});

describe('templates', () => {
  it('every code has a template that passes verification, uses its source clause and an allowed action', () => {
    for (const e of SAMPLES) {
      const t = explainTemplate(e);
      expect(t.summary.length).toBeGreaterThan(10);
      expect(t.summary.length).toBeLessThanOrEqual(280);
      expect(allowedActions(e.code, e.severity)).toContain(t.suggestedAction);
      expect(t.citations).toContainEqual({ kind: 'clause', clauseId: sourceClause(e.code) });
      const res: AgentResultT = { perException: [{ exceptionId: e.id, ...t }] };
      expect(verifyAgent(res, ctxFor([e]))).toEqual([]);
    }
  });

  it('property: a template never breaks verification, whatever the facts are', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SAMPLES),
        fc.array(fc.integer({ min: 0, max: 10_000_000_000 }), { minLength: 8, maxLength: 8 }),
        (base, nums) => {
          const facts = Object.fromEntries(
            Object.entries(base.facts).map(([k, v], i) => [
              k,
              typeof v === 'number' ? (nums[i] ?? 0) : v,
            ]),
          );
          const e = { ...base, facts };
          const res = { perException: [{ exceptionId: e.id, ...explainTemplate(e) }] };
          return verifyAgent(res, ctxFor([e])).length === 0;
        },
      ),
    );
  });

  it('shows money in rupees and quantities in units', () => {
    const t = explainTemplate(SAMPLES.find((e) => e.id === 'e11') as AgentExceptionCtx);
    expect(t.summary).toContain('12');
    expect(t.summary).toContain('10');
    const p = explainTemplate(SAMPLES.find((e) => e.id === 'e9') as AgentExceptionCtx);
    expect(p.summary).toContain('₹105');
    expect(p.summary).toContain('₹100');
  });
});

describe('verifyAgent', () => {
  const e = SAMPLES.find((x) => x.id === 'e9') as AgentExceptionCtx;
  const entry = (over: Record<string, unknown> = {}) => ({
    exceptionId: 'e9',
    summary: 'Billed at ₹105 against ₹100 on the PO.',
    suggestedAction: 'request_credit_note' as const,
    citations: [{ kind: 'clause' as const, clauseId: 'AP-4.2' }],
    ...over,
  });
  const run = (en: unknown, ctx = ctxFor([e])) => verifyAgent({ perException: [en as never] }, ctx);

  it('accepts a correct entry', () => expect(run(entry())).toEqual([]));

  it('requires exactly one entry per exception and known ids', () => {
    expect(verifyAgent({ perException: [] }, ctxFor([e])).join()).toMatch(/no entry/i);
    expect(run(entry({ exceptionId: 'zzz' })).join()).toMatch(/unknown exception/i);
    expect(verifyAgent({ perException: [entry(), entry()] as never }, ctxFor([e])).join()).toMatch(
      /more than one/i,
    );
  });

  it('fails a number that is in no fact (firing) and passes the same text when the fact exists (non-firing)', () => {
    expect(run(entry({ summary: 'The price is ₹107 against ₹100.' })).join()).toMatch(/107/);
    expect(run(entry({ summary: 'Quantity 2.5 at 2%.' }))).toEqual([]);
    expect(run(entry({ summary: 'Quantity 3 at 2%.' })).join()).toMatch(/\b3\b/);
  });

  it('normalises commas, currency marks and trailing zeros', () => {
    const big = ex({
      id: 'e9',
      code: 'PRICE_VARIANCE',
      facts: { invoicePricePaise: 12_345_600, poPricePaise: 100, qtyMilli: 1000, tolerancePct: 2 },
    });
    expect(run(entry({ summary: 'Billed ₹1,23,456.00 per unit.' }), ctxFor([big]))).toEqual([]);
    expect(run(entry({ summary: 'Billed Rs 123456 per unit.' }), ctxFor([big]))).toEqual([]);
  });

  it('ignores digits inside identifiers, dates and clause ids', () => {
    expect(
      run(
        entry({ summary: 'Invoice INV-0042 dated 2026-12-01 breaks AP-4.2 on 27AAPFU0939F1ZV.' }),
      ),
    ).toEqual([]);
  });

  it('accepts an invoice field number supplied by the caller', () => {
    expect(
      run(entry({ summary: 'Total is ₹1,180.' }), ctxFor([e], { invoiceNumbers: [118_000] })),
    ).toEqual([]);
  });

  it('citations must resolve', () => {
    const bad = (c: unknown) => run(entry({ citations: [c] })).join();
    expect(bad({ kind: 'field', field: 'nope' })).toMatch(/field/);
    expect(run(entry({ citations: [{ kind: 'field', field: 'quantity', lineNo: 1 }] }))).toEqual(
      [],
    );
    expect(bad({ kind: 'clause', clauseId: 'AP-9.9' })).toMatch(/clause/);
    expect(
      run(
        entry({ citations: [{ kind: 'clause', clauseId: 'CT-3.2' }] }),
        ctxFor([e], { clausesSeen: new Set(['CT-3.2']) }),
      ),
    ).toEqual([]);
    expect(bad({ kind: 'po_line', poNumber: 'PO-1', lineNo: 9 })).toMatch(/PO line/);
    expect(run(entry({ citations: [{ kind: 'po_line', poNumber: 'PO-1', lineNo: 1 }] }))).toEqual(
      [],
    );
    expect(bad({ kind: 'grn', grnNumber: 'GRN-9' })).toMatch(/GRN/);
    expect(bad({ kind: 'invoice', invoiceId: 'inv_9' })).toMatch(/invoice/);
    expect(run(entry({ citations: [] })).join()).toMatch(/citation/);
  });

  it('suggested action must be allowed for the code', () => {
    const block = ex({ id: 'e9', code: 'QTY_OVER_RECEIVED', severity: 'block' });
    expect(
      run(entry({ suggestedAction: 'approve', summary: 'Over.' }), ctxFor([block])).join(),
    ).toMatch(/action/);
    const dup = ex({ id: 'e9', code: 'DUPLICATE_INVOICE', severity: 'block' });
    expect(
      run(
        entry({
          suggestedAction: 'hold',
          summary: 'Dup.',
          citations: [{ kind: 'clause', clauseId: 'AP-6.1' }],
        }),
        ctxFor([dup]),
      ),
    ).toEqual([]);
    expect(
      run(entry({ suggestedAction: 'request_credit_note', summary: 'Dup.' }), ctxFor([dup])).join(),
    ).toMatch(/action/);
    const bank = ex({ id: 'e9', code: 'BANK_CHANGED', severity: 'block' });
    expect(
      run(entry({ suggestedAction: 'reject', summary: 'Bank.' }), ctxFor([bank])).join(),
    ).toMatch(/action/);
    expect(
      run(
        entry({
          suggestedAction: 'hold',
          summary: 'Bank.',
          citations: [{ kind: 'clause', clauseId: 'AP-8.2' }],
        }),
        ctxFor([bank]),
      ),
    ).toEqual([]);
  });

  it('review codes may be approved', () => {
    expect(run(entry({ suggestedAction: 'approve' }))).toEqual([]);
  });
});
