import {
  type EvalInvoice,
  type EvalLine,
  type EvalPolicy,
  evaluateSequence,
  mulDivRoundHalfUp,
  type PoInput,
  type Route,
  type RoutePolicy,
  route,
} from '@concord/core';

/**
 * Offline downstream check: what the rules and routing would do with the values an extraction run
 * produced, against the labelled outcome. Uses the extracted values only, never the labels, so a
 * wrong extraction shows up as a wrong exception or route. The normalised-invoice builder here is
 * a stand-in for T-19's: the line tax is the extracted `taxAmount` when the row prints one figure;
 * otherwise it is derived from the line taxable amount and rate, which makes the line-level tax
 * check blind (the header check still works).
 */

export type Extracted = ReadonlyMap<string, string | number | null>;

export interface FixtureRow {
  id: string;
  poNumber: string | null;
  hasPo: boolean;
  ratesPrinted: boolean;
  expected: Array<[string, string]>;
  expectedRoute: string;
  invoice: { invoiceDate: string; totalPaise: number };
}
export interface FixtureCase {
  caseId: string;
  injections: string[];
  po: PoInput;
  invoices: FixtureRow[];
}
export interface Fixture {
  vendors: Record<string, { bankHash: string }>;
  cases: FixtureCase[];
}

export interface Unverified {
  /** Keys such as `header.grandTotal`, `line.2.quantity`: each raises FIELD_UNVERIFIED. */
  keys: readonly string[];
}

const str = (v: string | number | null | undefined): string => (typeof v === 'string' ? v : '');
const num = (v: string | number | null | undefined): number => (typeof v === 'number' ? v : 0);
const compact = (s: string | null): string => (s ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

export interface Outcome {
  caseId: string;
  id: string;
  expectedRoute: string;
  gotRoute: string;
  expected: string[];
  got: string[];
  /** Raised from unverified fields: not a labelled code, reported on its own. */
  flagged: string[];
}

export function buildEvalInvoice(
  row: FixtureRow,
  x: Extracted,
  unverified: readonly string[],
): EvalInvoice {
  const h = (k: string) => x.get(`header.${k}`) ?? null;
  const lineNos = [
    ...new Set(
      [...x.keys()].flatMap((k) => {
        const m = /^line\.(\d+)\./.exec(k);
        return m?.[1] ? [Number(m[1])] : [];
      }),
    ),
  ].sort((a, b) => a - b);
  const igst = num(h('igstTotal'));
  const lines: EvalLine[] = lineNos.map((n) => {
    const g = (f: string) => x.get(`line.${n}.${f}`) ?? null;
    const taxable = num(g('lineTaxable'));
    const rate = num(g('gstRate'));
    // The printed line tax when the row has one figure (`taxAmount`); else computed from taxable and
    // rate, which leaves the line-level tax check blind and only the header check live.
    const printed = g('taxAmount');
    const tax = typeof printed === 'number' ? printed : mulDivRoundHalfUp(taxable, rate, 10_000);
    const half = Math.floor(tax / 2);
    return {
      lineNo: n,
      qtyMilli: num(g('quantity')),
      unitPricePaise: num(g('unitPrice')),
      taxablePaise: taxable,
      gstRateBp: rate,
      taxPaise: tax,
      cgstPaise: igst > 0 ? 0 : half,
      sgstPaise: igst > 0 ? 0 : tax - half,
      igstPaise: igst > 0 ? tax : 0,
      sku: typeof g('sku') === 'string' ? str(g('sku')) : null,
      hsn: typeof g('hsn') === 'string' ? str(g('hsn')) : null,
      description: str(g('description')),
      uom: typeof g('uom') === 'string' ? str(g('uom')) : null,
    };
  });
  const lineField = (k: string) => {
    const m = /^line\.(\d+)\.(quantity|unitPrice)$/.exec(k);
    return m?.[1] && m[2]
      ? [
          {
            lineNo: Number(m[1]),
            field: m[2] === 'quantity' ? ('qty' as const) : ('price' as const),
          },
        ]
      : [];
  };
  return {
    id: row.id,
    invoiceNumber: str(h('invoiceNumber')),
    poNumber: typeof h('poNumber') === 'string' ? str(h('poNumber')) : null,
    bankHash: typeof h('bankAccount') === 'string' ? str(h('bankAccount')) : null,
    ratesPrinted: row.ratesPrinted,
    unverified: unverified.flatMap(lineField),
    unverifiedTotals: (
      ['taxableTotal', 'cgstTotal', 'sgstTotal', 'igstTotal', 'grandTotal'] as const
    ).filter((n) => unverified.includes(`header.${n}`)),
    invoice: {
      invoiceDate: str(h('invoiceDate')),
      supplierGstin: str(h('supplierGstin')),
      buyerGstin: typeof h('buyerGstin') === 'string' ? str(h('buyerGstin')) : null,
      placeOfSupply: str(h('placeOfSupply')),
      taxablePaise: num(h('taxableTotal')),
      cgstPaise: num(h('cgstTotal')),
      sgstPaise: num(h('sgstTotal')),
      igstPaise: igst,
      totalPaise: num(h('grandTotal')),
      lines,
    },
  };
}

export function analyse(o: {
  fixture: Fixture;
  /** `${caseId}/${docFile}` to the extracted values and the keys that raise FIELD_UNVERIFIED. */
  extracted: ReadonlyMap<string, { values: Extracted; unverified: readonly string[] }>;
  policy: EvalPolicy;
  routePolicy: RoutePolicy;
}): { outcomes: Outcome[]; missing: string[] } {
  const outcomes: Outcome[] = [];
  const missing: string[] = [];
  for (const c of o.fixture.cases) {
    const built = new Map<string, { inv: EvalInvoice; row: FixtureRow; flagged: string[] }>();
    for (const row of c.invoices) {
      const e = o.extracted.get(`${c.caseId}/${row.id}`);
      if (!e) {
        missing.push(`${c.caseId}/${row.id}`);
        continue;
      }
      built.set(row.id, {
        inv: buildEvalInvoice(row, e.values, e.unverified),
        row,
        flagged: [...e.unverified],
      });
    }
    // The PO is found from the extracted PO number, as the pipeline will: a misread number is NO_PO.
    const groups = new Map<
      boolean,
      Array<{ inv: EvalInvoice; row: FixtureRow; flagged: string[] }>
    >();
    for (const b of built.values()) {
      const found =
        compact(b.inv.poNumber) !== '' && compact(b.inv.poNumber) === compact(c.po.poNumber);
      groups.set(found, [...(groups.get(found) ?? []), b]);
    }
    for (const [found, rows] of groups) {
      const results = evaluateSequence(
        { po: found ? c.po : null, vendors: o.fixture.vendors, policy: o.policy },
        rows.map((r) => r.inv),
      );
      for (const r of rows) {
        const ex = results.get(r.row.id)?.exceptions ?? [];
        const views = [
          ...ex,
          ...(r.flagged.length > 0
            ? [
                {
                  code: 'FIELD_UNVERIFIED',
                  subject: 'invoice',
                  severity: 'review' as const,
                  amountAtRiskPaise: 0,
                },
              ]
            : []),
        ];
        const date = r.inv.invoice.invoiceDate || r.row.invoice.invoiceDate;
        const got: Route = route(
          { totalPaise: r.inv.invoice.totalPaise, failedReason: null, receivedOn: date },
          views,
          o.routePolicy,
          date,
        );
        outcomes.push({
          caseId: c.caseId,
          id: r.row.id,
          expectedRoute: r.row.expectedRoute,
          gotRoute: got.status,
          expected: r.row.expected.map(([code, subject]) => `${code}|${subject}`),
          got: ex.map((e) => `${e.code}|${e.subject}`),
          flagged: r.flagged,
        });
      }
    }
  }
  return { outcomes, missing };
}

export interface Summary {
  invoices: number;
  routeCorrect: number;
  /** Expected an exception or hold, got ready or approved. Must be 0. */
  falseApprovals: Outcome[];
  /** Expected ready or approved, got an exception or hold (extra work for a person, not a loss). */
  falseAlarms: Outcome[];
  /** Clean invoice sent to review only because the payee fields were null: correct behaviour, not a false alarm. */
  payeeReviews: Outcome[];
  /** Wrong route but neither of the above (for example exception vs on_hold). */
  otherMisroutes: Outcome[];
  perCode: Array<{
    code: string;
    tp: number;
    fp: number;
    fn: number;
    precision: number;
    recall: number;
  }>;
  withFieldUnverified: number;
}

const PASS = new Set(['ready', 'approved']);

export function summarise(outcomes: readonly Outcome[]): Summary {
  const falseApprovals: Outcome[] = [];
  const falseAlarms: Outcome[] = [];
  const payeeReviews: Outcome[] = [];
  const otherMisroutes: Outcome[] = [];
  let routeCorrect = 0;
  const tally = new Map<string, { tp: number; fp: number; fn: number }>();
  const bump = (code: string, k: 'tp' | 'fp' | 'fn') => {
    const t = tally.get(code) ?? { tp: 0, fp: 0, fn: 0 };
    t[k]++;
    tally.set(code, t);
  };
  for (const o of outcomes) {
    if (o.expectedRoute === o.gotRoute) routeCorrect++;
    else if (PASS.has(o.gotRoute) && !PASS.has(o.expectedRoute)) falseApprovals.push(o);
    else if (!PASS.has(o.gotRoute) && PASS.has(o.expectedRoute)) {
      const payeeOnly =
        o.got.length === 0 &&
        o.flagged.length > 0 &&
        o.flagged.every((k) => k === 'header.bankAccount' || k === 'header.ifsc');
      (payeeOnly ? payeeReviews : falseAlarms).push(o);
    } else otherMisroutes.push(o);
    const want = new Set(o.expected);
    const have = new Set(o.got);
    for (const k of want) bump(k.split('|')[0] ?? k, have.has(k) ? 'tp' : 'fn');
    for (const k of have) if (!want.has(k)) bump(k.split('|')[0] ?? k, 'fp');
  }
  const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);
  return {
    invoices: outcomes.length,
    routeCorrect,
    falseApprovals,
    falseAlarms,
    payeeReviews,
    otherMisroutes,
    perCode: [...tally.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, t]) => ({
        code,
        ...t,
        precision: ratio(t.tp, t.tp + t.fp),
        recall: ratio(t.tp, t.tp + t.fn),
      })),
    withFieldUnverified: outcomes.filter((o) => o.flagged.length > 0).length,
  };
}
