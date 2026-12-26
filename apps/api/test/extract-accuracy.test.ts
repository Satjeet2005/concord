import type { GroundedField } from '@concord/core';
import { describe, expect, it } from 'vitest';
import {
  buildReport,
  gatePassed,
  type InvoiceLabel,
  type InvoiceResult,
  scoreInvoice,
  ungroundedWithoutException,
} from '../src/extract/accuracy';

const label = (over: Partial<InvoiceLabel['fields']> = {}): InvoiceLabel => ({
  fields: {
    invoice_number: 'INV/81',
    invoice_date: '2026-09-05',
    po_number: null,
    supplier_name: 'Dash Associates Ltd',
    supplier_gstin: '19MUZCD3602I1ZR',
    buyer_gstin: '27AAFCV9134M1ZQ',
    place_of_supply: '27',
    bank_account: '39898718565',
    ifsc: 'PUNB0UF6JTM',
    taxable_paise: 1000,
    cgst_paise: 0,
    sgst_paise: 0,
    igst_paise: 180,
    total_paise: 1180,
    ...over,
  },
  lines: [
    {
      sku: null,
      hsn: '4015',
      description: 'Nitrile Gloves',
      uom: 'PCS',
      qtyMilli: 2000,
      unitPricePaise: 500,
      taxablePaise: 1000,
      gstRateBp: 1800,
      taxPaise: 180,
    },
  ],
});

const f = (key: string, norm: string | number | null, extra: Partial<GroundedField> = {}) => {
  const [scope, a, b] = key.split('.');
  return {
    key,
    scope: scope as 'header' | 'line',
    index: scope === 'header' ? 0 : Number(a),
    field: (scope === 'header' ? a : b) as string,
    raw: norm === null ? null : String(norm),
    norm,
    spanIds: [],
    confidence: 0.99,
    grounded: true,
    citation: [],
    derived: false,
    dropped: false,
    critical: false,
    ...extra,
  } as GroundedField;
};

const perfect = (): GroundedField[] => [
  f('header.invoiceNumber', 'INV81'),
  f('header.invoiceDate', '2026-09-05'),
  f('header.poNumber', null),
  f('header.supplierName', 'Dash Associates Ltd'),
  f('header.supplierGstin', '19MUZCD3602I1ZR'),
  f('header.buyerGstin', '27AAFCV9134M1ZQ'),
  f('header.placeOfSupply', '27'),
  f('header.bankAccount', '39898718565'),
  f('header.ifsc', 'PUNB0UF6JTM'),
  f('header.taxableTotal', 1000),
  f('header.cgstTotal', null),
  f('header.sgstTotal', null),
  f('header.igstTotal', 180),
  f('header.grandTotal', 1180),
  f('line.1.description', 'Nitrile Gloves'),
  f('line.1.sku', null),
  f('line.1.hsn', '4015'),
  f('line.1.quantity', 2000),
  f('line.1.uom', 'PCS'),
  f('line.1.unitPrice', 500),
  f('line.1.gstRate', 1800),
  f('line.1.lineTaxable', 1000),
  f('line.1.taxAmount', 180),
];

describe('scoreInvoice', () => {
  it('scores 14 header fields and 9 per line, all right on a perfect extraction', () => {
    const s = scoreInvoice(perfect(), label());
    expect(s).toHaveLength(14 + 9);
    expect(s.filter((x) => !x.ok && !x.excluded)).toEqual([]);
  });

  it('accepts a zero tax total that the invoice does not print, but not a missing non-zero one', () => {
    const fields = perfect().map((x) => (x.key === 'header.igstTotal' ? f(x.key, null) : x));
    const bad = scoreInvoice(fields, label()).filter((x) => !x.ok && !x.excluded);
    expect(bad.map((x) => x.key)).toEqual(['header.igstTotal']);
  });

  it('counts a wrong value, a nulled value and a missing line as wrong', () => {
    const fields = perfect()
      .filter((x) => !x.key.startsWith('line.'))
      .map((x) => (x.key === 'header.grandTotal' ? f(x.key, 1181) : x));
    const bad = scoreInvoice(fields, label()).filter((x) => !x.ok && !x.excluded);
    expect(bad).toHaveLength(1 + 7); // grand total, plus the seven labelled line fields that are not null (a null sku stays right)
    expect(bad.some((x) => x.key === 'header.grandTotal')).toBe(true);
  });

  it('compares text without case or spacing noise but numbers exactly', () => {
    const fields = perfect().map((x) =>
      x.key === 'header.supplierName' ? f(x.key, 'dash  associates ltd') : x,
    );
    expect(scoreInvoice(fields, label()).every((x) => x.ok || x.excluded)).toBe(true);
    const off = perfect().map((x) => (x.key === 'line.1.quantity' ? f(x.key, 2001) : x));
    expect(
      scoreInvoice(off, label())
        .filter((x) => !x.ok && !x.excluded)
        .map((x) => x.key),
    ).toEqual(['line.1.quantity']);
  });

  it('scores line.taxAmount only when a value is given: wrong counts, null is left out', () => {
    const wrong = perfect().map((x) => (x.key === 'line.1.taxAmount' ? f(x.key, 181) : x));
    const w = scoreInvoice(wrong, label()).find((x) => x.key === 'line.1.taxAmount');
    expect(w).toMatchObject({ ok: false });
    expect(w?.excluded).toBeUndefined();
    const none = perfect().map((x) => (x.key === 'line.1.taxAmount' ? f(x.key, null) : x));
    expect(scoreInvoice(none, label()).find((x) => x.key === 'line.1.taxAmount')).toMatchObject({
      excluded: true,
    });
  });

  it('expects a null sku to stay null', () => {
    const fields = perfect().map((x) => (x.key === 'line.1.sku' ? f(x.key, 'GLV') : x));
    expect(
      scoreInvoice(fields, label())
        .filter((x) => !x.ok && !x.excluded)
        .map((x) => x.key),
    ).toEqual(['line.1.sku']);
  });
});

describe('ungroundedWithoutException', () => {
  it('lets an ungrounded critical field through (it raises FIELD_UNVERIFIED) and flags any other', () => {
    const fields = [
      f('header.invoiceNumber', 'X', { grounded: false, critical: true }),
      f('header.supplierName', 'Y', { grounded: false, critical: false }),
      f('line.1.quantity', 5, { grounded: false, critical: false }),
      f('header.ifsc', 'Z'),
    ];
    expect(ungroundedWithoutException(fields).map((x) => x.key)).toEqual([
      'header.supplierName',
      'line.1.quantity',
    ]);
  });

  it('treats a nulled (dropped) field as grounded', () => {
    expect(ungroundedWithoutException([f('header.ifsc', null, { dropped: true })])).toEqual([]);
  });
});

const stats = (o: Partial<InvoiceResult['stats']> = {}): InvoiceResult['stats'] => ({
  returned: 10,
  groundedFirstPass: 10,
  failedBeforeRepair: [],
  entryIssues: [],
  repaired: 0,
  stillFailed: [],
  calls: 1,
  inputTokens: 100,
  outputTokens: 10,
  cacheHits: 0,
  ...o,
});
const result = (layout: string, oks: boolean[], o: Partial<InvoiceResult> = {}): InvoiceResult => ({
  caseId: 'c_1',
  docFile: 'invoice_1.pdf',
  layout,
  injections: [],
  scores: oks.map((ok, i) => ({
    key: `header.f${i}`,
    name: `header.f${i}`,
    expected: 1,
    actual: ok ? 1 : 2,
    ok,
  })),
  stats: stats(),
  unverified: [],
  ungrounded: [],
  invariantViolations: [],
  raw: { first: [], repair: null },
  extracted: [],
  ...o,
});

describe('buildReport and the gate', () => {
  it('aggregates overall, per layout, per field, repair and requests', () => {
    const r = buildReport([
      result('classic', [true, true, true, true]),
      result('tally', [true, false, true, true], {
        stats: stats({
          failedBeforeRepair: ['a', 'b'],
          repaired: 1,
          stillFailed: ['b'],
          calls: 2,
          cacheHits: 1,
        }),
        unverified: ['header.invoiceNumber'],
      }),
    ]);
    expect(r.overall).toMatchObject({ correct: 7, total: 8, accuracy: 7 / 8 });
    expect(r.perLayout.map((l) => [l.layout, l.accuracy])).toEqual([
      ['classic', 1],
      ['tally', 0.75],
    ]);
    expect(r.perField[0]).toMatchObject({ name: 'header.f1', accuracy: 0.5 });
    expect(r.repair).toEqual({
      invoicesRepaired: 1,
      fieldsFailed: 2,
      fieldsRepaired: 1,
      fieldsStillFailed: 1,
    });
    expect(r.requests).toMatchObject({ calls: 3, cacheHits: 1, inputTokens: 200 });
    expect(r.unverifiedInvoices).toBe(1);
    expect(r.groundedRate).toEqual({ returned: 20, grounded: 20, rate: 1 });
    expect(r.topFailing[0]).toMatchObject({ name: 'header.f1', wrong: 1 });
  });

  it('passes the gate at 0.95 exactly and fails just under it', () => {
    const ok = (n: number, bad: number) =>
      result(
        'classic',
        Array.from({ length: n }, (_, i) => i >= bad),
      );
    expect(gatePassed(buildReport([ok(100, 5)]))).toBe(true);
    expect(gatePassed(buildReport([ok(100, 6)]))).toBe(false);
  });

  it('fails the gate on any ungrounded non-critical field even at 100% accuracy', () => {
    const r = buildReport([
      result('classic', [true, true], { invariantViolations: ['header.ifsc'] }),
    ]);
    expect(r.overall.accuracy).toBe(1);
    expect(gatePassed(r)).toBe(false);
  });

  it('fails the gate when an invoice with no FIELD_UNVERIFIED still has an ungrounded field', () => {
    const r = buildReport([result('classic', [true, true], { ungrounded: ['header.ifsc'] })]);
    expect(r.readyInvoices).toEqual({ count: 1, ungroundedFields: 1 });
    expect(gatePassed(r)).toBe(false);
  });

  it('does not count an ungrounded critical field on an invoice that raises FIELD_UNVERIFIED', () => {
    const r = buildReport([
      result('classic', [true, true], {
        unverified: ['header.invoiceNumber'],
        ungrounded: ['header.invoiceNumber'],
      }),
    ]);
    expect(r.readyInvoices).toEqual({ count: 0, ungroundedFields: 0 });
    expect(gatePassed(r)).toBe(true);
  });

  it('leaves a field the layout never prints out of every figure and lists it', () => {
    const tally = result('tally', [true], {
      scores: [
        { key: 'header.a', name: 'header.a', expected: 1, actual: 1, ok: true },
        {
          key: 'line.1.gstRate',
          name: 'line.gstRate',
          expected: 1800,
          actual: null,
          ok: false,
          excluded: true,
        },
      ],
    });
    const r = buildReport([tally]);
    expect(r.overall).toMatchObject({ correct: 1, total: 1, accuracy: 1 });
    expect(r.perField.map((x) => x.name)).toEqual(['header.a']);
    expect(r.excluded).toEqual([
      expect.objectContaining({ layout: 'tally', name: 'line.gstRate', count: 1 }),
    ]);
  });

  it('scores a value the extraction derived on a not-printed field, so a wrong derived rate counts', () => {
    const l = label();
    const derived = (bp: number) =>
      perfect().map((x) => (x.key === 'line.1.gstRate' ? f(x.key, bp, { derived: true }) : x));
    const right = scoreInvoice(derived(1800), l, 'tally').find((x) => x.key === 'line.1.gstRate');
    expect(right).toMatchObject({ ok: true });
    expect(right?.excluded).toBeUndefined();
    const wrong = scoreInvoice(derived(4000), l, 'tally').find((x) => x.key === 'line.1.gstRate');
    expect(wrong).toMatchObject({ ok: false });
    expect(wrong?.excluded).toBeUndefined();
  });

  it('marks only the listed layout and field as not printed', () => {
    const l = label();
    const miss = perfect().filter((x) => x.key !== 'line.1.gstRate');
    const tally = scoreInvoice(miss, l, 'tally').find((x) => x.key === 'line.1.gstRate');
    const classic = scoreInvoice(miss, l, 'classic').find((x) => x.key === 'line.1.gstRate');
    expect(tally).toMatchObject({ ok: false, excluded: true });
    expect(classic?.excluded).toBeUndefined();
    expect(scoreInvoice(miss, l, 'tally').filter((x) => x.excluded)).toHaveLength(1);
  });

  it('reports an empty run as accuracy 1 with no invoices, not NaN', () => {
    expect(buildReport([]).overall.accuracy).toBe(1);
  });
});
