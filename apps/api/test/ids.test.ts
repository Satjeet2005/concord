import { describe, expect, it } from 'vitest';
import {
  detId,
  exceptionId,
  fieldExtractionId,
  invoiceId,
  invoiceLineId,
  lineMatchId,
  llmCallId,
} from '../src/db/ids';

describe('deterministic ids', () => {
  it('match the Python det_id for the same parts (vectors from datagen/ids.py)', async () => {
    expect(await detId('inv', 'doc_1')).toBe('inv_6WXS23MM0WP0CSS191MWP3SKX7');
    expect(await detId('po', 42, 'c_0001')).toBe('po_35MDR9T7D1P31DDZXZDFAZG36E');
    expect(await detId('x', 'a', 'b', 3)).toBe('x_7SM6MJK73QF961HW46RKCJF0SB');
    expect(await fieldExtractionId('inv_1', 0, 'invoice_number', 'v1')).toBe(
      'fe_7VAYDZ0APWMZWQ0QZFYSVNG9MK',
    );
  });

  it('are stable, prefixed, 26 characters, and change with any part', async () => {
    const a = await invoiceId('doc_1');
    expect(a).toBe(await invoiceId('doc_1'));
    expect(a).toMatch(/^inv_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(await invoiceId('doc_2')).not.toBe(a);
    expect(await invoiceLineId(a, 1)).not.toBe(await invoiceLineId(a, 2));
    expect(await exceptionId(a, 'NO_PO', 'invoice')).not.toBe(
      await exceptionId(a, 'NO_PO', 'line:1'),
    );
    expect(await llmCallId('extract:doc_1', 1)).not.toBe(await llmCallId('extract:doc_1', 2));
    expect(await lineMatchId('invl_x')).toMatch(/^lm_/);
  });
});
