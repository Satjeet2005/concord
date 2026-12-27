import { describe, expect, it } from 'vitest';
import { type AskResult, verifyAsk } from '../src/index';

const results: AskResult[] = [
  {
    id: 'r1',
    tool: 'find_invoices',
    data: {
      resultId: 'r1',
      count: 2,
      rows: [
        { invoiceId: 'inv_A', vendor: 'Acme Ltd', totalRupees: '1180.50', date: '2026-12-01' },
        { invoiceId: 'inv_B', vendor: 'Beta Co', totalRupees: '2,000.00', date: '2026-12-02' },
      ],
    },
  },
  { id: 'r2', tool: 'count_exceptions', data: { resultId: 'r2', byCode: { PRICE_VARIANCE: 4 } } },
];
const cite = (resultId: string, id: string, kind = 'invoice') => ({ resultId, kind, id });

describe('verifyAsk', () => {
  it('accepts an answer whose every number is in a cited result and whose citations resolve', () => {
    const answer = 'Two invoices match: Acme Ltd for ₹1,180.50 and Beta Co for ₹2,000.';
    expect(
      verifyAsk({ answer, citations: [cite('r1', 'inv_A'), cite('r1', 'inv_B')] }, results),
    ).toEqual([]);
  });

  it('accepts an answer with no figures and no citations', () => {
    expect(verifyAsk({ answer: 'Nothing matches that question.', citations: [] }, results)).toEqual(
      [],
    );
  });

  it('rejects a number that no cited result contains', () => {
    const errs = verifyAsk(
      { answer: 'Acme billed ₹1,200.', citations: [cite('r1', 'inv_A')] },
      results,
    );
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain('1200');
  });

  it('rejects arithmetic: a sum is not in any result', () => {
    const errs = verifyAsk(
      { answer: 'Together they come to ₹3,180.50.', citations: [cite('r1', 'inv_A')] },
      results,
    );
    expect(errs.join()).toContain('3180.5');
  });

  it('a number must come from a result the answer cites, not just any result', () => {
    const errs = verifyAsk(
      { answer: 'There are 4 price variances.', citations: [cite('r1', 'inv_A')] },
      results,
    );
    expect(errs.join()).toContain('4');
    expect(
      verifyAsk(
        { answer: 'There are 4 price variances.', citations: [cite('r2', 'r2', 'result')] },
        results,
      ),
    ).toEqual([]);
  });

  it('a figure with no citation at all is rejected', () => {
    expect(verifyAsk({ answer: 'There are 2 invoices.', citations: [] }, results)[0]).toMatch(
      /cite/i,
    );
  });

  it('rejects a citation to a result that does not exist, or to a row that is not in it', () => {
    expect(
      verifyAsk({ answer: 'See Acme.', citations: [cite('r9', 'inv_A')] }, results)[0],
    ).toContain('r9');
    expect(
      verifyAsk({ answer: 'See Acme.', citations: [cite('r1', 'inv_Z')] }, results)[0],
    ).toContain('inv_Z');
  });

  it('ignores dates, ids and clause ids, as the agent check does', () => {
    const answer = 'inv_A, dated 2026-12-01, breaks AP-4.2.';
    expect(verifyAsk({ answer, citations: [cite('r1', 'inv_A')] }, results)).toEqual([]);
  });

  it('reads numbers from nested objects, arrays and numeric strings in the result', () => {
    const r: AskResult[] = [
      { id: 'r1', tool: 't', data: { deep: [{ x: { n: 7, s: 'about 12.5 kg' } }] } },
    ];
    expect(
      verifyAsk(
        { answer: '7 and 12.5', citations: [{ resultId: 'r1', kind: 'result', id: 'r1' }] },
        r,
      ),
    ).toEqual([]);
  });
});
