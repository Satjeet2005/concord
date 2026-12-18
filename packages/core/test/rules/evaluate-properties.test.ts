import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluateSequence } from '../../src/index';
import { invoice, ln, POLICY, po, VENDORS } from '../helpers/eval';

describe('running totals (properties)', () => {
  const poSpec = fc.array(
    fc.record({
      qty: fc.integer({ min: 1, max: 30 }), // ordered, in units
      accepted: fc.integer({ min: 0, max: 30 }),
    }),
    { minLength: 1, maxLength: 4 },
  );
  // each invoice bills some units on some PO lines (0 means the line is absent)
  const billing = (lines: number) =>
    fc.array(fc.array(fc.integer({ min: 0, max: 15 }), { minLength: lines, maxLength: lines }), {
      minLength: 1,
      maxLength: 5,
    });

  it('across any sequence of invoices, matched quantity above accepted always raises an exception, and only then', async () => {
    await fc.assert(
      fc.property(
        poSpec.chain((spec) =>
          fc.tuple(
            fc.constant(spec),
            billing(spec.length),
            fc.array(fc.nat(), { minLength: 8, maxLength: 8 }),
          ),
        ),
        ([spec, bills, keys]) => {
          const poInput = po(
            spec.map((s, k) => ({ lineNo: k + 1, qty: s.qty * 1000, accepted: s.accepted * 1000 })),
          );
          const invoices = bills
            .map((units, n) => ({
              n,
              inv: invoice(
                `I${n}`,
                units
                  .map((u, k) => ({ u, k }))
                  .filter((x) => x.u > 0)
                  .map((x, i) => ({
                    ...ln(i + 1, {
                      sku: `SKU${x.k + 1}`,
                      desc: `item ${x.k + 1} widget`,
                      qty: x.u * 1000,
                    }),
                    lineNo: i + 1,
                  })),
                // 60 days apart: never a content duplicate; distinct numbers: never a number duplicate
                {
                  number: `NUM${n}`,
                  date: new Date(Date.UTC(2026, 0, 1 + n * 60)).toISOString().slice(0, 10),
                },
              ),
              units,
            }))
            .filter((x) => x.inv.invoice.lines.length > 0);
          // arrival order must not matter
          const arrival = invoices
            .map((x, i) => ({ x, k: keys[i % keys.length] as number, i }))
            .sort((a, b) => a.k - b.k || a.i - b.i)
            .map((e) => e.x);
          const results = evaluateSequence(
            { po: poInput, vendors: VENDORS, policy: POLICY },
            arrival.map((x) => x.inv),
          );

          const billed = spec.map(() => 0);
          for (const { inv, units } of invoices) {
            const found = new Set(
              (results.get(inv.id)?.exceptions ?? []).map((e) => `${e.code}|${e.subject}`),
            );
            for (const [i, line] of inv.invoice.lines.entries()) {
              const k = units.findIndex((_, idx) => `SKU${idx + 1}` === line.sku);
              const accepted = (spec[k]?.accepted ?? 0) * 1000;
              const total = (billed[k] ?? 0) + line.qtyMilli;
              const subject = `line:${i + 1}`;
              expect(found.has(`NO_RECEIPT|${subject}`)).toBe(accepted === 0);
              expect(found.has(`QTY_OVER_RECEIVED|${subject}`)).toBe(
                accepted > 0 && total > accepted,
              );
              billed[k] = total;
            }
          }
        },
      ),
      { numRuns: 400 },
    );
  });
});
