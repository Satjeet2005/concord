import type { GroundedField } from '@concord/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { fieldExtractions } from '../src/db/schema';
import { unverifiedExceptions } from '../src/pipeline/match';
import { saveExtraction } from '../src/pipeline/store';
import { openDb } from './helpers/d1';

type Row = typeof fieldExtractions.$inferSelect;
const row = (o: Partial<Row>): Row => ({
  id: 'x',
  invoiceId: 'inv',
  lineNo: 0,
  field: 'grandTotal',
  valueRaw: null,
  valueNorm: null,
  spanIds: null,
  page: null,
  bbox: null,
  confidence: 1,
  grounded: 0,
  attempt: 1,
  promptVersion: 'v',
  failReason: null,
  ...o,
});

describe('FIELD_UNVERIFIED carries the grounding failure reason (T-36)', () => {
  it('puts the reason of a failed header field into the exception facts', () => {
    const [e] = unverifiedExceptions([row({ failReason: 'VALUE_NOT_IN_SPANS' })]);
    expect(e).toMatchObject({
      code: 'FIELD_UNVERIFIED',
      subject: 'field:grandTotal',
      facts: { field: 'grandTotal', reason: 'VALUE_NOT_IN_SPANS' },
    });
  });

  it('lists the reasons of a failed line quantity and price on the line exception', () => {
    const out = unverifiedExceptions([
      row({ lineNo: 2, field: 'quantity', failReason: 'UNKNOWN_SPAN' }),
      row({ lineNo: 2, field: 'unitPrice', failReason: 'LOW_CONFIDENCE' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.facts).toEqual({
      fields: 'quantity,unitPrice',
      reasons: 'quantity:UNKNOWN_SPAN,unitPrice:LOW_CONFIDENCE',
    });
  });

  it('leaves the facts as before when no reason was stored (rows from before this change)', () => {
    expect(unverifiedExceptions([row({})])[0]?.facts).toEqual({ field: 'grandTotal' });
  });

  it('never raises for a grounded row, whatever reason it holds', () => {
    expect(unverifiedExceptions([row({ grounded: 1, failReason: 'X' })])).toEqual([]);
  });
});

describe('field_extractions.fail_reason (migration 0008)', () => {
  let t: Awaited<ReturnType<typeof openDb>>;
  beforeAll(async () => {
    t = await openDb();
  });
  afterAll(async () => {
    await t?.dispose();
  });

  it('is a nullable text column that stores and returns the reason', async () => {
    const cols = await t.d1
      .prepare('SELECT name, "notnull" AS nn FROM pragma_table_info(\'field_extractions\')')
      .all<{ name: string; nn: number }>();
    expect(cols.results.find((c) => c.name === 'fail_reason')).toMatchObject({ nn: 0 });
    await t.d1
      .prepare(
        "INSERT INTO field_extractions (id, invoice_id, line_no, field, prompt_version, grounded, fail_reason) VALUES ('f1','i1',0,'grandTotal','v',0,'VALUE_NOT_IN_SPANS')",
      )
      .run();
    const got = await t.d1
      .prepare("SELECT fail_reason FROM field_extractions WHERE id='f1'")
      .first<{ fail_reason: string }>();
    expect(got?.fail_reason).toBe('VALUE_NOT_IN_SPANS');
  });

  it('saveExtraction stores why a field failed grounding, and null for a grounded one', async () => {
    const f = (field: string, grounded: boolean, reason?: GroundedField['reason']) =>
      ({
        key: `header.${field}`,
        scope: 'header',
        index: 0,
        field,
        raw: '1',
        norm: 1,
        spanIds: [1],
        confidence: 1,
        grounded,
        ...(reason ? { reason } : {}),
        citation: [],
        derived: false,
        dropped: false,
        critical: true,
      }) as GroundedField;
    await t.d1
      .prepare("INSERT INTO batches (id, name, source, created_at) VALUES ('b1','b','upload',1)")
      .run();
    await t.d1
      .prepare(
        "INSERT INTO documents (id, batch_id, blob_key, created_at) VALUES ('d1','b1','k',1)",
      )
      .run();
    const r = await saveExtraction(t.db, {
      batchId: 'b1',
      docId: 'd1',
      fields: [f('grandTotal', false, 'VALUE_NOT_IN_SPANS'), f('invoiceNumber', true)],
      promptVersion: 'v',
      pepper: 'p',
      now: 1,
    });
    const rows = await t.d1
      .prepare(
        'SELECT field, fail_reason FROM field_extractions WHERE invoice_id = ?1 ORDER BY field',
      )
      .bind(r.invoiceId)
      .all<{ field: string; fail_reason: string | null }>();
    expect(rows.results).toEqual([
      { field: 'grandTotal', fail_reason: 'VALUE_NOT_IN_SPANS' },
      { field: 'invoiceNumber', fail_reason: null },
    ]);
  });
});
