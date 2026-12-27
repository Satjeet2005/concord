import { describe, expect, it } from 'vitest';
import { type EvalState, evaluateInvoice, evaluateSequence } from '../../src/index';
import {
  BANK,
  codes,
  gstin,
  invoice,
  ln,
  OTHER_BANK,
  OTHER_VENDOR,
  POLICY,
  po,
  SUPPLIER,
  UNKNOWN_VENDOR,
  VENDORS,
} from '../helpers/eval';

const env = (over: Partial<Parameters<typeof evaluateInvoice>[0]> = {}) => ({
  po: po([{ lineNo: 1 }]),
  vendors: VENDORS,
  policy: POLICY,
  ...over,
});
const fresh: EvalState = { billed: {}, earlier: [] };
const run = (inv: ReturnType<typeof invoice>, e = env()) => evaluateInvoice(e, inv, fresh);

describe('clean invoice', () => {
  it('raises nothing and reports the matched quantity for the running totals', () => {
    const r = run(invoice('A', [ln(1)]));
    expect(r.exceptions).toEqual([]);
    expect(r.matches.map((m) => [m.invoiceLineNo, m.poLineNo, m.split])).toEqual([[1, 1, false]]);
    expect(r.billedDelta).toEqual({ 1: 10_000 });
  });
  it('reports, per matched line, what was billed before and accepted so far', () => {
    const e = env();
    const r = evaluateInvoice(e, invoice('A', [ln(1)]), { billed: { 1: 3_000 }, earlier: [] });
    expect(r.toDate).toEqual({
      1: { billedMilli: 3_000, acceptedMilli: e.po?.acceptedByLine[1] ?? 0 },
    });
  });
  it('has no entry for an unmatched line', () => {
    const r = evaluateInvoice(env({ po: null }), invoice('A', [ln(1)]), fresh);
    expect(r.toDate).toEqual({});
  });
});

describe('VENDOR_MISMATCH', () => {
  it('fires when the supplier GSTIN is not in the vendor master', () => {
    const r = run(invoice('A', [ln(1)], { supplier: UNKNOWN_VENDOR }));
    expect(codes(r)).toContain('VENDOR_MISMATCH|invoice');
    expect(r.exceptions.find((e) => e.code === 'VENDOR_MISMATCH')).toMatchObject({
      severity: 'block',
    });
  });
  it('fires when the supplier is in the master but is not the PO vendor', () => {
    const r = run(invoice('A', [ln(1)], { supplier: OTHER_VENDOR }));
    expect(codes(r)).toContain('VENDOR_MISMATCH|invoice');
  });
  it('does not fire for the PO vendor', () => {
    expect(codes(run(invoice('A', [ln(1)])))).not.toContain('VENDOR_MISMATCH|invoice');
  });
  it('NO_PO: runs only the master half (unknown supplier fires, a known one that is not "the PO vendor" does not)', () => {
    const e = env({ po: null });
    const unknown = evaluateInvoice(
      e,
      invoice('A', [ln(1)], { poNumber: '', supplier: UNKNOWN_VENDOR }),
      fresh,
    );
    expect(codes(unknown)).toEqual(['NO_PO|invoice', 'VENDOR_MISMATCH|invoice']);
    const known = evaluateInvoice(
      e,
      invoice('A', [ln(1)], { poNumber: '', supplier: OTHER_VENDOR, bankHash: OTHER_BANK }),
      fresh,
    );
    expect(codes(known)).toEqual(['NO_PO|invoice']);
  });
  it('is suppressed by GSTIN_INVALID on the same GSTIN', () => {
    const bad = `${SUPPLIER.slice(0, 14)}W`;
    const r = run(invoice('A', [ln(1)], { supplier: bad }));
    expect(codes(r)).toContain('GSTIN_INVALID|field:supplier_gstin');
    expect(codes(r)).not.toContain('VENDOR_MISMATCH|invoice');
  });
  it('puts the invoice total at risk', () => {
    const inv = invoice('A', [ln(1)], { supplier: UNKNOWN_VENDOR });
    const e = run(inv).exceptions.find((x) => x.code === 'VENDOR_MISMATCH');
    expect(e?.amountAtRiskPaise).toBe(inv.invoice.totalPaise);
  });
});

describe('NO_PO', () => {
  it('fires for a blank or unknown PO number, skips matching, and keeps the arithmetic, slab and bank checks', () => {
    const lines = [ln(1, { rate: 2800 })];
    const inv = invoice('A', lines, { poNumber: null, bankHash: OTHER_BANK });
    const r = evaluateInvoice(env({ po: null }), inv, fresh);
    expect(codes(r)).toEqual(['BANK_CHANGED|invoice', 'GST_RATE_INVALID|line:1', 'NO_PO|invoice']);
    expect(r.matches).toEqual([]);
    expect(r.billedDelta).toEqual({});
  });
  it('does not fire when the PO is found', () => {
    expect(codes(run(invoice('A', [ln(1)])))).not.toContain('NO_PO|invoice');
  });
  it('puts the invoice total at risk and is a block', () => {
    const inv = invoice('A', [ln(1)], { poNumber: '' });
    const e = evaluateInvoice(env({ po: null }), inv, fresh).exceptions[0];
    expect(e).toMatchObject({
      code: 'NO_PO',
      severity: 'block',
      amountAtRiskPaise: inv.invoice.totalPaise,
    });
  });
  it('the PO rate comparison does not run without a PO (the slab check does)', () => {
    const r = evaluateInvoice(
      env({ po: null }),
      invoice('A', [ln(1, { rate: 500 })], { poNumber: '' }),
      fresh,
    );
    expect(codes(r)).toEqual(['NO_PO|invoice']);
  });
});

describe('UNMATCHED_LINE and PRICE_VARIANCE', () => {
  it('UNMATCHED_LINE fires for a line no PO line resembles, with line total incl. tax at risk', () => {
    const odd = ln(2, {
      sku: 'ZZZ',
      hsn: '9999',
      desc: 'unlisted gadget',
      price: 90_000,
      qty: 90_000,
    });
    const r = run(invoice('A', [ln(1), odd]));
    expect(codes(r)).toEqual(['UNMATCHED_LINE|line:2']);
    expect(r.exceptions[0]?.amountAtRiskPaise).toBe(odd.taxablePaise + odd.taxPaise);
    expect(r.exceptions[0]?.severity).toBe('review');
  });
  it('PRICE_VARIANCE fires above +-2% and not at exactly 2%, in both directions', () => {
    const at = (price: number) => codes(run(invoice('A', [ln(1, { price })])));
    expect(at(10_200)).toEqual([]); // exactly +2%
    expect(at(9_800)).toEqual([]); // exactly -2%
    expect(at(10_201)).toEqual(['PRICE_VARIANCE|line:1']);
    expect(at(9_799)).toEqual(['PRICE_VARIANCE|line:1']);
  });
  it('PRICE_VARIANCE puts (invoice - PO price) x qty plus tax at risk', () => {
    const r = run(invoice('A', [ln(1, { price: 10_500 })]));
    const e = r.exceptions[0];
    // 500 paise x 10 units = 5000, plus 18% tax = 5900
    expect(e?.amountAtRiskPaise).toBe(5_900);
    expect(e?.facts).toMatchObject({ invoicePricePaise: 10_500, poPricePaise: 10_000 });
  });
  it('uses the policy tolerance, not a constant', () => {
    const loose = { ...POLICY, priceTolerancePct: 10 };
    const r = evaluateInvoice(
      env({ policy: loose }),
      invoice('A', [ln(1, { price: 10_500 })]),
      fresh,
    );
    expect(r.exceptions).toEqual([]);
  });
  it('compares prices in PO units after conversion (pieces against a box price)', () => {
    const e = env({
      po: po([{ lineNo: 1, uom: 'BOX', pack: 12_000, qty: 2_000, price: 120_000 }]),
    });
    const same = evaluateInvoice(e, invoice('A', [ln(1, { qty: 24_000, price: 10_000 })]), fresh);
    expect(same.exceptions).toEqual([]);
    const dear = evaluateInvoice(e, invoice('A', [ln(1, { qty: 24_000, price: 11_000 })]), fresh);
    expect(codes(dear)).toEqual(['PRICE_VARIANCE|line:1']);
  });
});

describe('receipts and running totals', () => {
  const accepted = (n: number, ordered = 10_000) =>
    env({ po: po([{ lineNo: 1, qty: ordered, accepted: n }]) });

  it('QTY_OVER_RECEIVED fires when billed + this qty passes accepted, and not at equality', () => {
    expect(codes(evaluateInvoice(accepted(10_000), invoice('A', [ln(1)]), fresh))).toEqual([]);
    expect(codes(evaluateInvoice(accepted(9_999), invoice('A', [ln(1)]), fresh))).toEqual([
      'QTY_OVER_RECEIVED|line:1',
    ]);
  });
  it('counts what earlier invoices already billed', () => {
    const e = accepted(10_000);
    const r = evaluateInvoice(e, invoice('B', [ln(1, { qty: 4_000 })]), {
      billed: { 1: 7_000 },
      earlier: [],
    });
    expect(codes(r)).toEqual(['QTY_OVER_RECEIVED|line:1']);
    expect(r.exceptions[0]?.facts).toMatchObject({
      billedToDateMilli: 7_000,
      acceptedMilli: 10_000,
      qtyMilli: 4_000,
    });
  });
  it('caps the excess at this invoice quantity when earlier invoices already overbilled', () => {
    const r = evaluateInvoice(accepted(10_000), invoice('B', [ln(1, { qty: 4_000 })]), {
      billed: { 1: 15_000 },
      earlier: [],
    });
    // 4 units x 100.00 = 40000, plus 18% = 47200 (not the 9 units over the receipts)
    expect(r.exceptions[0]?.amountAtRiskPaise).toBe(47_200);
  });
  it('puts excess qty x invoice price plus tax at risk', () => {
    const r = evaluateInvoice(accepted(8_000), invoice('A', [ln(1)]), fresh);
    // 2 units over x 100.00 = 20000, plus 18% = 23600
    expect(r.exceptions[0]?.amountAtRiskPaise).toBe(23_600);
  });
  it('a line with no SKU and a weak description still pairs on a fully billed PO line, so over-billing is not hidden as UNMATCHED_LINE', () => {
    // scored on the ordered quantity: HSN 0.21 + price 0.20 + qty 0.15 = 0.56, above the floor
    const weak = invoice('B', [
      ln(1, { sku: null, hsn: '1001', desc: 'unrelated words', qty: 10_000 }),
    ]);
    const r = evaluateInvoice(accepted(10_000), weak, { billed: { 1: 10_000 }, earlier: [] });
    expect(codes(r)).toEqual(['QTY_OVER_RECEIVED|line:1']);
  });
  it('QTY_OVER_ORDERED fires when billed + qty passes the ordered quantity but receipts cover it', () => {
    const r = evaluateInvoice(
      accepted(12_000, 10_000),
      invoice('A', [ln(1, { qty: 11_000 })]),
      fresh,
    );
    expect(codes(r)).toEqual(['QTY_OVER_ORDERED|line:1']);
  });
  it('QTY_OVER_RECEIVED suppresses QTY_OVER_ORDERED on the same line', () => {
    const r = evaluateInvoice(
      accepted(5_000, 10_000),
      invoice('A', [ln(1, { qty: 12_000 })]),
      fresh,
    );
    expect(codes(r)).toEqual(['QTY_OVER_RECEIVED|line:1']);
  });
  it('NO_RECEIPT fires when nothing is accepted, is a review, and puts 0 at risk', () => {
    const r = evaluateInvoice(accepted(0), invoice('A', [ln(1)]), fresh);
    expect(r.exceptions).toMatchObject([
      { code: 'NO_RECEIPT', severity: 'review', amountAtRiskPaise: 0 },
    ]);
  });
  it('NO_RECEIPT suppresses QTY_OVER_RECEIVED but not QTY_OVER_ORDERED (confirmed rule)', () => {
    const r = evaluateInvoice(accepted(0, 10_000), invoice('A', [ln(1, { qty: 12_000 })]), fresh);
    expect(codes(r)).toEqual(['NO_RECEIPT|line:1', 'QTY_OVER_ORDERED|line:1']);
  });
  it('a zero tolerance in the policy means any excess raises; a tolerance absorbs it', () => {
    const tol = { ...POLICY, qtyOverReceivedMilli: 500 };
    const e = { ...accepted(9_800), policy: tol };
    expect(evaluateInvoice(e, invoice('A', [ln(1)]), fresh).exceptions).toEqual([]);
  });
  it('FIELD_UNVERIFIED on a line quantity suppresses that line quantity codes and PRICE_VARIANCE, not others', () => {
    const inv = invoice('A', [ln(1, { qty: 12_000, price: 11_000 })], {
      unverified: [{ lineNo: 1, field: 'qty' }],
    });
    const r = evaluateInvoice(accepted(5_000, 10_000), inv, fresh);
    expect(codes(r)).toEqual([]);
    const other = invoice('A', [ln(1, { qty: 12_000, price: 11_000 })], {
      unverified: [{ lineNo: 2, field: 'qty' }],
    });
    expect(codes(evaluateInvoice(accepted(5_000, 10_000), other, fresh))).toEqual([
      'PRICE_VARIANCE|line:1',
      'QTY_OVER_RECEIVED|line:1',
    ]);
  });
  it('reports the quantity in PO units after conversion', () => {
    const e = env({
      po: po([{ lineNo: 1, uom: 'BOX', pack: 12_000, qty: 2_000, price: 120_000 }]),
    });
    const r = evaluateInvoice(e, invoice('A', [ln(1, { qty: 24_000, price: 10_000 })]), fresh);
    expect(r.billedDelta).toEqual({ 1: 2_000 });
  });
});

describe('DUPLICATE_INVOICE', () => {
  const earlier = (over = {}) => ({
    id: 'E',
    invoiceDate: '2026-10-20',
    invoiceNumber: 'INV7',
    totalPaise: 118_000,
    lineKeys: ['SKU1'],
    ...over,
  });
  const dup = (inv: ReturnType<typeof invoice>, e: ReturnType<typeof earlier>[]) =>
    evaluateInvoice(env(), inv, { billed: {}, earlier: e });

  it('fires on the same normalised number from an earlier invoice, whatever the content', () => {
    const r = dup(invoice('B', [ln(1, { qty: 3_000 })], { number: 'INV7', date: '2026-11-30' }), [
      earlier(),
    ]);
    expect(codes(r)).toContain('DUPLICATE_INVOICE|invoice');
    expect(r.exceptions.find((e) => e.code === 'DUPLICATE_INVOICE')).toMatchObject({
      severity: 'block',
    });
  });
  it('fires on same total (+-1%), dates within 30 days and line-set Jaccard >= 0.8', () => {
    const inv = invoice('B', [ln(1)], { number: 'INV8', date: '2026-11-03' });
    expect(codes(dup(inv, [earlier({ totalPaise: inv.invoice.totalPaise + 1_000 })]))).toContain(
      'DUPLICATE_INVOICE|invoice',
    );
  });
  it('does not fire when any content condition fails: total, window or line overlap', () => {
    const inv = invoice('B', [ln(1)], { number: 'INV8', date: '2026-11-03' });
    const t = inv.invoice.totalPaise;
    expect(codes(dup(inv, [earlier({ totalPaise: t + 1_300 })]))).not.toContain(
      'DUPLICATE_INVOICE|invoice',
    ); // 1.1% off
    expect(codes(dup(inv, [earlier({ totalPaise: t, invoiceDate: '2026-09-01' })]))).not.toContain(
      'DUPLICATE_INVOICE|invoice',
    );
    expect(codes(dup(inv, [earlier({ totalPaise: t, lineKeys: ['OTHER'] })]))).not.toContain(
      'DUPLICATE_INVOICE|invoice',
    );
  });
  it('boundary: exactly 1% and exactly 30 days still count', () => {
    const inv = invoice('B', [ln(1)], { number: 'INV8', date: '2026-11-03' });
    const t = inv.invoice.totalPaise;
    expect(codes(dup(inv, [earlier({ totalPaise: t, invoiceDate: '2026-10-04' })]))).toContain(
      'DUPLICATE_INVOICE|invoice',
    );
    expect(codes(dup(inv, [earlier({ totalPaise: t, invoiceDate: '2026-10-03' })]))).not.toContain(
      'DUPLICATE_INVOICE|invoice',
    );
  });
  it('boundary: a total exactly 1% off counts, 1.01% does not', () => {
    // invoice total 101,000 against an earlier 100,000
    const inv = invoice('B', [ln(1)], {
      number: 'INV8',
      date: '2026-11-03',
      totalDelta: 101_000 - 118_000,
    });
    expect(inv.invoice.totalPaise).toBe(101_000);
    expect(codes(dup(inv, [earlier({ totalPaise: 100_000 })]))).toContain(
      'DUPLICATE_INVOICE|invoice',
    );
    expect(codes(dup(inv, [earlier({ totalPaise: 99_900 })]))).not.toContain(
      'DUPLICATE_INVOICE|invoice',
    );
  });
  it('boundary: a line-set Jaccard of exactly 0.8 counts, 0.6 does not', () => {
    const four = [ln(1), ln(2), ln(3), ln(4)];
    const inv = invoice('B', four, { number: 'INV8', date: '2026-11-03' });
    const t = inv.invoice.totalPaise;
    const keys = (k: string[]) => earlier({ totalPaise: t, lineKeys: k });
    const e = env({ po: po([1, 2, 3, 4].map((lineNo) => ({ lineNo }))) });
    const at = (k: string[]) => codes(evaluateInvoice(e, inv, { billed: {}, earlier: [keys(k)] }));
    expect(at(['SKU1', 'SKU2', 'SKU3', 'SKU4', 'SKU5'])).toContain('DUPLICATE_INVOICE|invoice'); // 4 of 5
    expect(at(['SKU1', 'SKU2', 'SKU3', 'SKU5', 'SKU6'])).not.toContain('DUPLICATE_INVOICE|invoice'); // 3 of 6
  });
  it('uses the policy window, and puts the invoice total at risk', () => {
    const inv = invoice('B', [ln(1)], { number: 'INV8', date: '2026-11-03' });
    const wide = evaluateInvoice(
      { ...env(), policy: { ...POLICY, duplicateWindowDays: 60 } },
      inv,
      {
        billed: {},
        earlier: [earlier({ totalPaise: inv.invoice.totalPaise, invoiceDate: '2026-09-20' })],
      },
    );
    const e = wide.exceptions.find((x) => x.code === 'DUPLICATE_INVOICE');
    expect(e?.amountAtRiskPaise).toBe(inv.invoice.totalPaise);
  });
  it('suppresses the quantity codes and NO_RECEIPT on the duplicate (its lines were already billed)', () => {
    const e = env({ po: po([{ lineNo: 1, accepted: 0 }]) });
    const inv = invoice('B', [ln(1, { qty: 30_000 })], { number: 'INV7' });
    expect(codes(evaluateInvoice(e, inv, { billed: {}, earlier: [earlier()] }))).toEqual([
      'DUPLICATE_INVOICE|invoice',
    ]);
  });
  it('still reports price variance on a duplicate', () => {
    const inv = invoice('B', [ln(1, { price: 11_000 })], { number: 'INV7' });
    expect(codes(dup(inv, [earlier()]))).toEqual([
      'DUPLICATE_INVOICE|invoice',
      'PRICE_VARIANCE|line:1',
    ]);
  });
  it('a duplicate still adds its quantity to the running totals', () => {
    const inv = invoice('B', [ln(1)], { number: 'INV7' });
    expect(dup(inv, [earlier()]).billedDelta).toEqual({ 1: 10_000 });
  });
});

describe('BANK_CHANGED', () => {
  it('fires when the invoice bank hash differs from the vendor master, as a block on the invoice total', () => {
    const inv = invoice('A', [ln(1)], { bankHash: OTHER_BANK });
    expect(run(inv).exceptions).toMatchObject([
      {
        code: 'BANK_CHANGED',
        severity: 'block',
        subject: 'invoice',
        amountAtRiskPaise: inv.invoice.totalPaise,
      },
    ]);
  });
  it('does not fire for the same hash, or for a missing bank account (that is FIELD_UNVERIFIED)', () => {
    expect(run(invoice('A', [ln(1)], { bankHash: BANK })).exceptions).toEqual([]);
    expect(run(invoice('A', [ln(1)], { bankHash: null })).exceptions).toEqual([]);
  });
  it('compares with the PO vendor, so a bad GSTIN cannot hide a changed account', () => {
    const bad = `${SUPPLIER.slice(0, 14)}W`;
    const r = run(invoice('A', [ln(1)], { supplier: bad, bankHash: OTHER_BANK }));
    expect(codes(r)).toContain('BANK_CHANGED|invoice');
  });
});

describe('GSTIN_INVALID in context', () => {
  it('a valid-but-unknown GSTIN raises VENDOR_MISMATCH only', () => {
    expect(codes(run(invoice('A', [ln(1)], { supplier: gstin('27YYYYY1111Y1Z') })))).toEqual([
      'VENDOR_MISMATCH|invoice',
    ]);
  });
});

describe('evaluateSequence', () => {
  it('processes invoices in (invoice_date, id) order whatever order they arrive in, carrying running totals', () => {
    const a = invoice('A', [ln(1, { qty: 6_000 })], { date: '2026-01-10' });
    const b = invoice('B', [ln(1, { qty: 6_000 })], { date: '2026-03-10' });
    const e = env({ po: po([{ lineNo: 1, qty: 10_000, accepted: 10_000 }]) });
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      const out = evaluateSequence(e, order);
      expect(codes(out.get('A') ?? { exceptions: [] })).toEqual([]);
      expect(codes(out.get('B') ?? { exceptions: [] })).toEqual(['QTY_OVER_RECEIVED|line:1']);
    }
  });
  it('breaks a same-date tie on the id', () => {
    const a = invoice('A', [ln(1, { qty: 6_000 })], { date: '2026-01-10' });
    const b = invoice('B', [ln(1, { qty: 5_000 })], { date: '2026-01-10' }); // not a duplicate of A
    const out = evaluateSequence(env(), [b, a]);
    expect(codes(out.get('A') ?? { exceptions: [] })).toEqual([]);
    expect(codes(out.get('B') ?? { exceptions: [] })).toEqual(['QTY_OVER_RECEIVED|line:1']);
  });
  it('does not count a rejected earlier invoice', () => {
    const a = invoice('A', [ln(1, { qty: 6_000 })], { date: '2026-01-10', rejected: true });
    const b = invoice('B', [ln(1, { qty: 6_000 })], { date: '2026-03-10' });
    expect(codes(evaluateSequence(env(), [a, b]).get('B') ?? { exceptions: [] })).toEqual([]);
  });
  it('a duplicate counts toward billed-to-date and blocks a later genuine invoice; rejecting the duplicate clears it', () => {
    const e = env({ po: po([{ lineNo: 1, qty: 10_000, accepted: 10_000 }]) });
    const original = invoice('A', [ln(1, { qty: 6_000 })], { number: 'INV7', date: '2026-01-05' });
    const makeDuplicate = (rejected: boolean) =>
      invoice('A2', [ln(1, { qty: 6_000 })], { number: 'INV7', date: '2026-01-10', rejected });
    const genuine = invoice('B', [ln(1, { qty: 4_000 })], { number: 'INV8', date: '2026-03-20' });
    const forB = (dupRejected: boolean) => {
      const out = evaluateSequence(e, [original, makeDuplicate(dupRejected), genuine]);
      return {
        b: codes(out.get('B') ?? { exceptions: [] }),
        dup: codes(out.get('A2') ?? { exceptions: [] }),
      };
    };
    // 6 (A) + 6 (A2, billed again) + 4 (B) = 16 against 10 accepted
    expect(forB(false).b).toEqual(['QTY_OVER_RECEIVED|line:1']);
    expect(forB(false).dup).toEqual(['DUPLICATE_INVOICE|invoice']);
    // once the duplicate is rejected it no longer counts: 6 + 4 = 10, nothing raised
    expect(forB(true).b).toEqual([]);
  });
  it('a rejected earlier invoice is not a duplicate source either', () => {
    const a = invoice('A', [ln(1)], { date: '2026-01-10', rejected: true, number: 'INV7' });
    const b = invoice('B', [ln(1)], { date: '2026-01-12', number: 'INV7' });
    expect(codes(evaluateSequence(env(), [a, b]).get('B') ?? { exceptions: [] })).not.toContain(
      'DUPLICATE_INVOICE|invoice',
    );
  });
});

describe('GST_RATE_INVALID when the invoice prints no rate per line (tally layout)', () => {
  const twoLinePo = () => po([{ lineNo: 1 }, { lineNo: 2 }]);
  const tally = (inv: ReturnType<typeof invoice>) => ({ ...inv, ratesPrinted: false });

  it('stays quiet on a single-rate invoice whose rate matches the PO', () => {
    const inv = tally(invoice('A', [ln(1), ln(2)]));
    expect(codes(run(inv, env({ po: twoLinePo() })))).toEqual([]);
  });

  it('uses the policy rounding tolerance: a tax total 50 paise off is still the one slab', () => {
    const base = invoice('A', [ln(1), ln(2)]);
    const off = { ...base, invoice: { ...base.invoice, cgstPaise: base.invoice.cgstPaise + 50 } };
    expect(codes(run(tally(off), env({ po: twoLinePo() })))).toEqual([]);
  });

  it('reports a stale rate on one line at invoice level, with expected and printed tax', () => {
    const inv = tally(invoice('A', [ln(1, { rate: 2800 }), ln(2)]));
    const r = run(inv, env({ po: twoLinePo() }));
    expect(codes(r)).toEqual(['GST_RATE_INVALID|invoice']);
    const e = r.exceptions[0];
    expect(e?.facts).toMatchObject({ reason: 'TAX_TOTAL' });
    expect(e?.facts.printedTaxPaise).toBeGreaterThan(e?.facts.expectedTaxPaise as number);
    expect(e?.amountAtRiskPaise).toBe(e?.facts.differencePaise);
  });

  it('reports it at invoice level with no PO too, next to NO_PO', () => {
    const inv = tally(invoice('A', [ln(1, { rate: 2800 }), ln(2)], { poNumber: '' }));
    const r = run(inv, env({ po: null }));
    expect(codes(r)).toEqual(['GST_RATE_INVALID|invoice', 'NO_PO|invoice']);
    expect(r.exceptions.find((x) => x.code === 'GST_RATE_INVALID')?.facts.reason).toBe(
      'NO_SLAB_COMBINATION',
    );
  });

  it('with the same invoice printing its rates, the stale line is reported on the line', () => {
    const inv = invoice('A', [ln(1, { rate: 2800 }), ln(2)], { poNumber: '' });
    expect(codes(run(inv, env({ po: null })))).toEqual([
      'GST_RATE_INVALID|line:1',
      'NO_PO|invoice',
    ]);
  });

  it('a genuine two-rate invoice is quiet with a PO that has both rates', () => {
    const inv = tally(invoice('A', [ln(1, { rate: 1800 }), ln(2, { rate: 4000 })]));
    const r = run(inv, env({ po: po([{ lineNo: 1 }, { lineNo: 2, rate: 4000 }]) }));
    expect(codes(r)).toEqual([]);
  });

  it('records "not evaluated" for a no-PO invoice of more than 10 lines and does not fire', () => {
    const lines = Array.from({ length: 11 }, (_, k) =>
      ln(k + 1, { rate: k === 0 ? 2800 : 1800, price: 10_000 + k }),
    );
    const inv = tally(invoice('A', lines, { poNumber: '' }));
    const r = run(inv, env({ po: null }));
    expect(codes(r)).toEqual(['NO_PO|invoice']);
    expect(r.notEvaluated).toBe('rate check not evaluated (too many lines)');
  });

  it('does not set notEvaluated otherwise', () => {
    expect(run(invoice('A', [ln(1)])).notEvaluated).toBeUndefined();
  });
});
