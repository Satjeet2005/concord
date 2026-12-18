import { describe, expect, it } from 'vitest';
import { type EvalState, evaluateInvoice, evaluateSequence } from '../../src/index';
import {
  BANK,
  codes,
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

/**
 * Twenty-two hand-written invoices. Each states, in plain terms, exactly which exceptions it must
 * raise; the test fails on a missing one and on an extra one. Written from the PRD catalogue, not
 * from the generator.
 */
type Golden = { name: string; got: () => string[]; expected: string[] };

const base = { vendors: VENDORS, policy: POLICY };
const fresh: EvalState = { billed: {}, earlier: [] };
const one = (
  e: Parameters<typeof evaluateInvoice>[0],
  inv: Parameters<typeof evaluateInvoice>[1],
  state = fresh,
) => codes(evaluateInvoice(e, inv, state));
const seq = (
  e: Parameters<typeof evaluateInvoice>[0],
  invs: Array<Parameters<typeof evaluateInvoice>[1]>,
  id: string,
) => codes(evaluateSequence(e, invs).get(id) ?? { exceptions: [] });

const earlierInvoice = (over = {}) => ({
  id: 'E',
  invoiceDate: '2026-10-20',
  invoiceNumber: 'INV7',
  totalPaise: 118_000,
  lineKeys: ['SKU1'],
  ...over,
});

const goldens: Golden[] = [
  {
    name: '01 clean single line',
    got: () => one({ ...base, po: po([{ lineNo: 1 }]) }, invoice('A', [ln(1)])),
    expected: [],
  },
  {
    name: '02 clean two lines',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1 }, { lineNo: 2, qty: 5_000, price: 20_000 }]) },
        invoice('A', [ln(1), ln(2, { qty: 5_000, price: 20_000 })]),
      ),
    expected: [],
  },
  {
    name: '03 price 3% above the PO',
    got: () => one({ ...base, po: po([{ lineNo: 1 }]) }, invoice('A', [ln(1, { price: 10_300 })])),
    expected: ['PRICE_VARIANCE|line:1'],
  },
  {
    name: '04 price exactly 2% above the PO is inside the tolerance',
    got: () => one({ ...base, po: po([{ lineNo: 1 }]) }, invoice('A', [ln(1, { price: 10_200 })])),
    expected: [],
  },
  {
    name: '05 billed above what was received',
    got: () => one({ ...base, po: po([{ lineNo: 1, accepted: 6_000 }]) }, invoice('A', [ln(1)])),
    expected: ['QTY_OVER_RECEIVED|line:1'],
  },
  {
    name: '06 billed above ordered but covered by receipts',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, qty: 10_000, accepted: 12_000 }]) },
        invoice('A', [ln(1, { qty: 11_000 })]),
      ),
    expected: ['QTY_OVER_ORDERED|line:1'],
  },
  {
    name: '07 nothing received yet',
    got: () => one({ ...base, po: po([{ lineNo: 1, accepted: 0 }]) }, invoice('A', [ln(1)])),
    expected: ['NO_RECEIPT|line:1'],
  },
  {
    name: '08 nothing received and billed above ordered: exception, not just a hold',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, accepted: 0 }]) },
        invoice('A', [ln(1, { qty: 12_000 })]),
      ),
    expected: ['NO_RECEIPT|line:1', 'QTY_OVER_ORDERED|line:1'],
  },
  {
    name: '09 over received and over ordered: only the first is reported',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, accepted: 5_000 }]) },
        invoice('A', [ln(1, { qty: 12_000 })]),
      ),
    expected: ['QTY_OVER_RECEIVED|line:1'],
  },
  {
    name: '10 second invoice overbills what the first left',
    got: () =>
      seq(
        { ...base, po: po([{ lineNo: 1 }]) },
        [
          invoice('A', [ln(1, { qty: 7_000 })], { date: '2026-01-05' }),
          invoice('B', [ln(1, { qty: 7_000 })], { date: '2026-03-05' }),
        ],
        'B',
      ),
    expected: ['QTY_OVER_RECEIVED|line:1'],
  },
  {
    name: '11 duplicate by invoice number, reformatted',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1 }]) },
        invoice('B', [ln(1)], { number: 'INV7', date: '2026-10-25' }),
        {
          billed: {},
          earlier: [earlierInvoice({ totalPaise: 1 })],
        },
      ),
    expected: ['DUPLICATE_INVOICE|invoice'],
  },
  {
    name: '12 duplicate by content: same total, 5 days apart, same lines',
    got: () => {
      const inv = invoice('B', [ln(1)], { number: 'INV99', date: '2026-10-25' });
      return one({ ...base, po: po([{ lineNo: 1 }]) }, inv, {
        billed: {},
        earlier: [earlierInvoice({ totalPaise: inv.invoice.totalPaise })],
      });
    },
    expected: ['DUPLICATE_INVOICE|invoice'],
  },
  {
    name: '13 duplicate that also overbills: only the duplicate is reported',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, accepted: 0 }]) },
        invoice('B', [ln(1, { qty: 40_000 })], { number: 'INV7' }),
        {
          billed: {},
          earlier: [earlierInvoice()],
        },
      ),
    expected: ['DUPLICATE_INVOICE|invoice'],
  },
  {
    name: '14 bank account changed',
    got: () =>
      one({ ...base, po: po([{ lineNo: 1 }]) }, invoice('A', [ln(1)], { bankHash: OTHER_BANK })),
    expected: ['BANK_CHANGED|invoice'],
  },
  {
    name: '15 supplier not in the vendor master',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1 }]) },
        invoice('A', [ln(1)], { supplier: UNKNOWN_VENDOR }),
      ),
    expected: ['VENDOR_MISMATCH|invoice'],
  },
  {
    name: '16 supplier is a known vendor but not the PO vendor',
    got: () =>
      one({ ...base, po: po([{ lineNo: 1 }]) }, invoice('A', [ln(1)], { supplier: OTHER_VENDOR })),
    expected: ['VENDOR_MISMATCH|invoice'],
  },
  {
    name: '17 GSTIN with a wrong check digit: invalid only, no vendor mismatch',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1 }]) },
        invoice('A', [ln(1)], { supplier: `${SUPPLIER.slice(0, 14)}W` }),
      ),
    expected: ['GSTIN_INVALID|field:supplier_gstin'],
  },
  {
    name: '18 no PO number, unknown supplier: NO_PO plus the vendor-master half only',
    got: () =>
      one({ ...base, po: null }, invoice('A', [ln(1)], { poNumber: '', supplier: UNKNOWN_VENDOR })),
    expected: ['NO_PO|invoice', 'VENDOR_MISMATCH|invoice'],
  },
  {
    name: '19 no PO, stale 28% slab: the slab check still runs',
    got: () =>
      one({ ...base, po: null }, invoice('A', [ln(1, { rate: 2800 })], { poNumber: null })),
    expected: ['GST_RATE_INVALID|line:1', 'NO_PO|invoice'],
  },
  {
    name: '20 split: one PO line billed on two lines, same description repeated',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, desc: 'copper wire 2.5mm roll', qty: 10_000 }]) },
        invoice('A', [
          ln(1, { sku: 'SKU1', desc: 'copper wire 2.5mm roll', qty: 6_000 }),
          ln(2, { sku: 'SKU1', desc: 'copper wire 2.5mm roll', qty: 4_000 }),
        ]),
      ),
    expected: [],
  },
  {
    name: '21 split: same SKU, a different description on the second line',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, desc: 'copper wire 2.5mm roll', qty: 10_000 }]) },
        invoice('A', [
          ln(1, { sku: 'SKU1', desc: 'copper wire 2.5mm roll', qty: 6_000 }),
          ln(2, { sku: 'SKU1', desc: 'cu cable twin core', qty: 4_000 }),
        ]),
      ),
    expected: [],
  },
  {
    name: '22 split lines are summed for the running totals: the second line pushes past accepted',
    got: () =>
      one(
        {
          ...base,
          po: po([{ lineNo: 1, desc: 'copper wire 2.5mm roll', qty: 10_000, accepted: 10_000 }]),
        },
        invoice('A', [
          ln(1, { sku: 'SKU1', desc: 'copper wire 2.5mm roll', qty: 6_000 }),
          ln(2, { sku: 'SKU1', desc: 'copper wire 2.5mm roll', qty: 6_000 }),
        ]),
      ),
    expected: ['QTY_OVER_RECEIVED|line:2'],
  },
  {
    name: '23 an unmatched extra line',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1 }]) },
        invoice('A', [
          ln(1),
          ln(2, { sku: 'ZZZ', hsn: '9999', desc: 'unlisted gadget', price: 90_000, qty: 90_000 }),
        ]),
      ),
    expected: ['UNMATCHED_LINE|line:2'],
  },
  {
    name: '24 pieces billed against a box PO, whole boxes, price converts: clean',
    got: () =>
      one(
        { ...base, po: po([{ lineNo: 1, uom: 'BOX', pack: 12_000, qty: 2_000, price: 120_000 }]) },
        invoice('A', [ln(1, { qty: 24_000, price: 10_000 })]),
      ),
    expected: [],
  },
];

describe('golden invoices', () => {
  it('has at least 20 goldens, and at least 2 that bill one PO line across two invoice lines', () => {
    expect(goldens.length).toBeGreaterThanOrEqual(20);
    expect(
      goldens.filter((g) => g.name.startsWith('2') && g.name.includes('split')).length,
    ).toBeGreaterThanOrEqual(2);
  });
  for (const g of goldens) {
    it(g.name, () => {
      expect(g.got()).toEqual([...g.expected].sort());
    });
  }
  it('the two split goldens match both lines to the same PO line through the second pass, flagged as a split, with quantities summed', () => {
    for (const second of ['copper wire 2.5mm roll', 'cu cable twin core']) {
      const e = { ...base, po: po([{ lineNo: 1, desc: 'copper wire 2.5mm roll', qty: 10_000 }]) };
      const r = evaluateInvoice(
        e,
        invoice('A', [
          ln(1, { sku: 'SKU1', desc: 'copper wire 2.5mm roll', qty: 6_000 }),
          ln(2, { sku: 'SKU1', desc: second, qty: 4_000 }),
        ]),
        fresh,
      );
      expect(r.matches.map((m) => [m.invoiceLineNo, m.poLineNo, m.split])).toEqual([
        [1, 1, false],
        [2, 1, true],
      ]);
      expect(r.billedDelta).toEqual({ 1: 10_000 });
    }
  });
});

// keep unused imports honest
void BANK;
