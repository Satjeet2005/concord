import { describe, expect, it } from 'vitest';
import policy from '../../../../apps/api/config/policy/ap_policy.json';
import {
  type EvalInvoice,
  type EvalPolicy,
  evaluateSequence,
  normaliseInvoiceNumber,
  type PoInput,
  route,
} from '../../src/index';
import fixture from '../fixtures/evaluate-dev.json';

type Row = {
  id: string;
  invoiceNumberRaw: string;
  poNumber: string | null;
  hasPo: boolean;
  bankHash: string | null;
  ratesPrinted: boolean;
  invoice: EvalInvoice['invoice'];
  expected: Array<[string, string]>;
  expectedRoute: string;
};
type Case = { caseId: string; injections: string[]; po: PoInput; invoices: Row[] };
const data = fixture as unknown as {
  vendors: Record<string, { bankHash: string }>;
  cases: Case[];
};

// the real policy file, so the dataset check uses the numbers production reads
const evalPolicy: EvalPolicy = {
  priceTolerancePct: policy.priceTolerancePct.value,
  qtyOverReceivedMilli: policy.qtyOverReceivedMilli.value,
  taxRoundingPaise: policy.taxRoundingPaise.value,
  duplicateWindowDays: policy.duplicateWindowDays.value,
};

function toEval(r: Row): EvalInvoice {
  const n = normaliseInvoiceNumber(r.invoiceNumberRaw);
  if (!n.ok) throw new Error(`unreadable invoice number ${r.invoiceNumberRaw}`);
  return {
    id: r.id,
    invoiceNumber: n.value,
    poNumber: r.poNumber,
    bankHash: r.bankHash,
    ratesPrinted: r.ratesPrinted,
    invoice: r.invoice,
  };
}

describe('the evaluator against the 160 generated dev invoices, with real running totals', () => {
  it('raises exactly the labelled exceptions on every invoice: nothing missed, nothing extra', () => {
    const wrong: string[] = [];
    for (const c of data.cases) {
      for (const hasPo of [true, false]) {
        const rows = c.invoices.filter((r) => r.hasPo === hasPo);
        if (rows.length === 0) continue;
        const results = evaluateSequence(
          { po: hasPo ? c.po : null, vendors: data.vendors, policy: evalPolicy },
          rows.map(toEval),
        );
        for (const r of rows) {
          const got = (results.get(r.id)?.exceptions ?? [])
            .map((e) => `${e.code}|${e.subject}`)
            .sort();
          const want = r.expected.map(([code, subject]) => `${code}|${subject}`).sort();
          if (JSON.stringify(got) !== JSON.stringify(want)) {
            wrong.push(`${c.caseId}/${r.id} [${c.injections}]: want ${want} got ${got}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('routes every invoice to its labelled status (ready, exception or on_hold)', () => {
    const routePolicy = {
      approvalMatrix: policy.approvalMatrix,
      bankChangeMinRole: policy.bankChangeMinRole,
      autoApproveBelowPaise: policy.autoApproveBelowPaise,
      receiptHoldDays: policy.receiptHoldDays,
    } as Parameters<typeof route>[2];
    const wrong: string[] = [];
    for (const c of data.cases) {
      for (const hasPo of [true, false]) {
        const rows = c.invoices.filter((r) => r.hasPo === hasPo);
        if (rows.length === 0) continue;
        const results = evaluateSequence(
          { po: hasPo ? c.po : null, vendors: data.vendors, policy: evalPolicy },
          rows.map(toEval),
        );
        for (const r of rows) {
          const exceptions = results.get(r.id)?.exceptions ?? [];
          // a freshly received invoice: the receipt hold has not started to run out
          const date = r.invoice.invoiceDate;
          const got = route(
            { totalPaise: r.invoice.totalPaise, failedReason: null, receivedOn: date },
            exceptions,
            routePolicy,
            date,
          ).status;
          if (got !== r.expectedRoute)
            wrong.push(`${c.caseId}/${r.id}: want ${r.expectedRoute} got ${got}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('is not vacuous: every rule code fires on some invoice and is quiet on others', () => {
    const rows = data.cases.flatMap((c) => c.invoices);
    for (const code of [
      'GSTIN_INVALID',
      'VENDOR_MISMATCH',
      'NO_PO',
      'TAX_TYPE_MISMATCH',
      'GST_RATE_INVALID',
      'TAX_MATH_ERROR',
      'UNMATCHED_LINE',
      'PRICE_VARIANCE',
      'QTY_OVER_RECEIVED',
      'QTY_OVER_ORDERED',
      'NO_RECEIPT',
      'DUPLICATE_INVOICE',
      'BANK_CHANGED',
    ]) {
      const firing = rows.filter((r) => r.expected.some(([c]) => c === code)).length;
      expect(firing, code).toBeGreaterThan(2);
      expect(rows.length - firing, code).toBeGreaterThan(50);
    }
  });
});
