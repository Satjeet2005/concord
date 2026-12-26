import { describe, expect, it } from 'vitest';
import { filterByLayout, filterOnlyFailed, invoiceId, SelectionError } from '../src/extract/select';

const it_ = (caseId: string, layout: string, docFile = 'invoice_1.pdf') => ({
  caseId,
  layout,
  inv: { docFile },
});
const all = [
  it_('c_1', 'tally'),
  it_('c_2', 'classic'),
  it_('c_3', 'tally'),
  it_('c_3', 'tally', 'invoice_2.pdf'),
];

describe('filterByLayout', () => {
  it('keeps only that layout, in order', () => {
    expect(filterByLayout(all, 'tally').map(invoiceId)).toEqual([
      'c_1/invoice_1.pdf',
      'c_3/invoice_1.pdf',
      'c_3/invoice_2.pdf',
    ]);
  });
  it('rejects an unknown layout and lists the known ones', () => {
    expect(() => filterByLayout(all, 'nope')).toThrow(SelectionError);
    expect(() => filterByLayout(all, 'nope')).toThrow(/classic, tally/);
  });
});

describe('filterOnlyFailed', () => {
  it('keeps exactly the invoices the report dropped (case id and file)', () => {
    const out = filterOnlyFailed(all, {
      failures: [{ id: 'c_3/invoice_2.pdf' }, { id: 'c_2/invoice_1.pdf' }],
    });
    expect(out.map(invoiceId)).toEqual(['c_2/invoice_1.pdf', 'c_3/invoice_2.pdf']);
  });
  it('returns nothing for a report with no failures', () => {
    expect(filterOnlyFailed(all, { failures: [] })).toEqual([]);
  });
  it('errors on an id the split does not hold, naming every unknown one', () => {
    expect(() =>
      filterOnlyFailed(all, {
        failures: [{ id: 'c_9/invoice_1.pdf' }, { id: 'c_1/invoice_1.pdf' }, { id: 'x/y' }],
      }),
    ).toThrow(/c_9\/invoice_1\.pdf, x\/y/);
  });
  it('errors on an id outside the already-filtered layout', () => {
    const tally = filterByLayout(all, 'tally');
    expect(() => filterOnlyFailed(tally, { failures: [{ id: 'c_2/invoice_1.pdf' }] })).toThrow(
      SelectionError,
    );
  });
  it('errors when the file is not an extract report', () => {
    expect(() => filterOnlyFailed(all, {})).toThrow(/no `failures` list/);
  });
});
