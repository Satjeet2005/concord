import { type EvalPolicy, normaliseInvoiceNumber, type RoutePolicy } from '@concord/core';
import { describe, expect, it } from 'vitest';
import fixtureJson from '../../../packages/core/test/fixtures/evaluate-dev.json';
import policy from '../config/policy/ap_policy.json';
import { analyse, type Extracted, type Fixture, summarise } from '../src/extract/downstream';

type Line = Record<string, string | number | null>;
type Row = {
  id: string;
  invoiceNumberRaw: string;
  poNumber: string | null;
  bankHash: string | null;
  invoice: Record<string, unknown> & { lines: Line[] };
};
const fixture = fixtureJson as unknown as Fixture & {
  cases: Array<{ caseId: string; invoices: Row[] }>;
};
const evalPolicy: EvalPolicy = {
  priceTolerancePct: policy.priceTolerancePct.value,
  qtyOverReceivedMilli: policy.qtyOverReceivedMilli.value,
  taxRoundingPaise: policy.taxRoundingPaise.value,
  duplicateWindowDays: policy.duplicateWindowDays.value,
};
const routePolicy = {
  approvalMatrix: policy.approvalMatrix,
  bankChangeMinRole: policy.bankChangeMinRole,
  autoApproveBelowPaise: policy.autoApproveBelowPaise,
  receiptHoldDays: policy.receiptHoldDays,
} as RoutePolicy;

/** The values a perfect extraction would give, read from the fixture's own invoice. */
function perfect(r: Row): Extracted {
  const i = r.invoice as Record<string, string | number | null> & { lines: Line[] };
  const n = normaliseInvoiceNumber(r.invoiceNumberRaw);
  const m = new Map<string, string | number | null>([
    ['header.invoiceNumber', n.ok ? n.value : null],
    ['header.invoiceDate', i.invoiceDate ?? null],
    ['header.poNumber', r.poNumber],
    ['header.supplierGstin', i.supplierGstin ?? null],
    ['header.buyerGstin', i.buyerGstin ?? null],
    ['header.placeOfSupply', i.placeOfSupply ?? null],
    ['header.bankAccount', r.bankHash],
    ['header.taxableTotal', i.taxablePaise ?? null],
    ['header.cgstTotal', i.cgstPaise ?? null],
    ['header.sgstTotal', i.sgstPaise ?? null],
    ['header.igstTotal', i.igstPaise ?? null],
    ['header.grandTotal', i.totalPaise ?? null],
  ]);
  for (const l of i.lines) {
    const p = `line.${l.lineNo}`;
    m.set(`${p}.description`, l.description ?? null);
    m.set(`${p}.sku`, l.sku ?? null);
    m.set(`${p}.hsn`, l.hsn ?? null);
    m.set(`${p}.uom`, l.uom ?? null);
    m.set(`${p}.quantity`, l.qtyMilli ?? null);
    m.set(`${p}.unitPrice`, l.unitPricePaise ?? null);
    m.set(`${p}.gstRate`, l.gstRateBp ?? null);
    m.set(`${p}.lineTaxable`, l.taxablePaise ?? null);
  }
  return m;
}

const run = (
  tweak?: (key: string, m: Map<string, string | number | null>, unverified: string[]) => void,
) => {
  const extracted = new Map<string, { values: Extracted; unverified: readonly string[] }>();
  for (const c of fixture.cases)
    for (const r of c.invoices) {
      const m = perfect(r) as Map<string, string | number | null>;
      const unverified: string[] = [];
      tweak?.(`${c.caseId}/${r.id}`, m, unverified);
      extracted.set(`${c.caseId}/${r.id}`, { values: m, unverified });
    }
  return summarise(analyse({ fixture, extracted, policy: evalPolicy, routePolicy }).outcomes);
};

describe('downstream check from extracted values', () => {
  it('routes all 160 dev invoices correctly from a perfect extraction, with no false approval', () => {
    const s = run();
    expect(s.invoices).toBe(160);
    expect(s.falseApprovals).toEqual([]);
    expect(s.otherMisroutes.map((o) => `${o.caseId}/${o.id}`)).toEqual([]);
    expect(s.routeCorrect).toBe(160);
  });

  it('shows a wrong extracted value: a blank bank account silences BANK_CHANGED', () => {
    // BANK_CHANGED cannot fire without an account; that is why a null payee field is critical.
    const s = run((_k, m) => m.set('header.bankAccount', null));
    expect(s.perCode.find((c) => c.code === 'BANK_CHANGED')?.recall).toBe(0);
    // Every dev BANK_CHANGED invoice also carries another exception, so none is approved by mistake.
    expect(s.falseApprovals).toEqual([]);
  });

  it('counts a clean invoice that comes out with a wrong total as a false alarm, not an approval', () => {
    const clean = fixture.cases
      .flatMap((c) => c.invoices.map((r) => ({ key: `${c.caseId}/${r.id}`, r })))
      .find((x) => x.r.expectedRoute === 'ready');
    if (!clean) throw new Error('no clean invoice in the fixture');
    const s = run((k, m) => {
      if (k === clean.key) m.set('header.grandTotal', Number(m.get('header.grandTotal')) + 5000);
    });
    expect(s.falseAlarms.map((o) => `${o.caseId}/${o.id}`)).toEqual([clean.key]);
    expect(s.falseApprovals).toEqual([]);
  });

  it('files a clean invoice sent to review only for a null payee field as a payee review', () => {
    const clean = fixture.cases
      .flatMap((c) => c.invoices.map((r) => ({ key: `${c.caseId}/${r.id}`, r })))
      .find((x) => x.r.expectedRoute === 'ready');
    if (!clean) throw new Error('no clean invoice in the fixture');
    const s = run((k, m, unv) => {
      if (k !== clean.key) return;
      m.set('header.bankAccount', null);
      unv.push('header.bankAccount');
    });
    expect(s.payeeReviews.map((o) => `${o.caseId}/${o.id}`)).toEqual([clean.key]);
    expect(s.falseAlarms).toEqual([]);
    expect(s.falseApprovals).toEqual([]);
  });

  it('uses a printed line tax: a wrong one raises TAX_MATH_ERROR, an absent one falls back to the header check', () => {
    const clean = fixture.cases
      .flatMap((c) => c.invoices.map((r) => ({ key: `${c.caseId}/${r.id}`, r })))
      .find((x) => x.r.expectedRoute === 'ready');
    if (!clean) throw new Error('no clean invoice in the fixture');
    const withTax = (value: number | null) =>
      run((k, m) => {
        if (k === clean.key) m.set('line.1.taxAmount', value);
      });
    const line1 = (clean.r.invoice as unknown as { lines: Array<{ taxPaise: number }> }).lines[0];
    if (!line1) throw new Error('no line');
    expect(withTax(line1.taxPaise).routeCorrect).toBe(160);
    expect(withTax(null).routeCorrect).toBe(160);
    const wrong = withTax(line1.taxPaise + 5000);
    expect(wrong.falseAlarms.map((o) => `${o.caseId}/${o.id}`)).toEqual([clean.key]);
  });
});
