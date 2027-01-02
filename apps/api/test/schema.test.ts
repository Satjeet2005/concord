import { getTableName, sql } from 'drizzle-orm';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  exceptionId,
  fieldExtractionId,
  invoiceId,
  invoiceLineId,
  lineMatchId,
  llmCallId,
} from '../src/db/ids';
import * as schema from '../src/db/schema';
import { openDb } from './helpers/d1';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

const allTables = (): SQLiteTable[] =>
  (Object.values(schema) as unknown[]).filter((v): v is SQLiteTable => {
    try {
      return typeof getTableName(v as SQLiteTable) === 'string';
    } catch {
      return false;
    }
  });

const EXPECTED_TABLES = [
  'batches',
  'blobs',
  'corrections',
  'decisions',
  'documents',
  'embedding_cache',
  'eval_case_results',
  'eval_runs',
  'exceptions',
  'field_extractions',
  'grn_lines',
  'grns',
  'invoice_failures',
  'invoice_lines',
  'invoices',
  'line_matches',
  'llm_calls',
  'llm_recordings',
  'model_usage',
  'po_lines',
  'purchase_orders',
  'request_counters',
  'showcase',
  'users',
  'vendors',
];

async function tableNames(): Promise<string[]> {
  const r = await t.d1
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`,
    )
    .all<{ name: string }>();
  return r.results.map((x) => x.name);
}

describe('migrations match the Drizzle schema', () => {
  it('create exactly the 25 tables: the PRD’s 19 plus model_usage, embedding_cache, request_counters, invoice_failures, llm_recordings and showcase', async () => {
    expect(await tableNames()).toEqual(EXPECTED_TABLES);
    expect(
      allTables()
        .map((x) => getTableName(x))
        .sort(),
    ).toEqual(EXPECTED_TABLES);
  });

  it('give every table the same columns, in the same NOT NULL state, as the schema', async () => {
    for (const table of allTables()) {
      const name = getTableName(table);
      const info = await t.d1.prepare(`PRAGMA table_info('${name}')`).all<{
        name: string;
        notnull: number;
        dflt_value: string | null;
      }>();
      const real = new Map(info.results.map((c) => [c.name, c]));
      const cols = getTableConfig(table).columns;
      expect([...real.keys()].sort(), name).toEqual(cols.map((c) => c.name).sort());
      for (const c of cols) {
        const notNull = real.get(c.name)?.notnull === 1 || c.primary;
        expect(notNull, `${name}.${c.name} NOT NULL`).toBe(c.notNull || c.primary);
      }
    }
  });
});

describe('the NOT NULL fixes', () => {
  const invId = 'inv_nn';

  it('field_extractions.line_no defaults to 0 (a header field) and refuses NULL', async () => {
    await t.db.insert(schema.fieldExtractions).values({
      id: 'fe_default',
      invoiceId: invId,
      field: 'invoice_number',
      promptVersion: 'v1',
    });
    const row = await t.db.select().from(schema.fieldExtractions).limit(1);
    expect(row[0]?.lineNo).toBe(0);
    await expect(
      t.d1
        .prepare(
          `INSERT INTO field_extractions (id, invoice_id, line_no, field, prompt_version) VALUES ('fe_null', 'inv_nn', NULL, 'x', 'v1')`,
        )
        .run(),
    ).rejects.toThrow();
  });

  it('a second header extraction of the same field and prompt version conflicts', async () => {
    await expect(
      t.db.insert(schema.fieldExtractions).values({
        id: 'fe_dupe',
        invoiceId: invId,
        field: 'invoice_number',
        promptVersion: 'v1',
      }),
    ).rejects.toThrow();
    // A different prompt version, line or field is a different row.
    await t.db.insert(schema.fieldExtractions).values([
      { id: 'fe_v2', invoiceId: invId, field: 'invoice_number', promptVersion: 'v2' },
      { id: 'fe_l1', invoiceId: invId, lineNo: 1, field: 'invoice_number', promptVersion: 'v1' },
    ]);
  });

  it("exceptions.subject defaults to 'invoice', refuses NULL, and is part of the unique key", async () => {
    await t.db.insert(schema.exceptions).values({
      id: 'exc_a',
      invoiceId: invId,
      code: 'NO_PO',
      severity: 'block',
    });
    expect((await t.db.select().from(schema.exceptions))[0]?.subject).toBe('invoice');
    await expect(
      t.db.insert(schema.exceptions).values({
        id: 'exc_b',
        invoiceId: invId,
        code: 'NO_PO',
        severity: 'block',
      }),
    ).rejects.toThrow();
    await t.db.insert(schema.exceptions).values({
      id: 'exc_c',
      invoiceId: invId,
      code: 'NO_PO',
      severity: 'block',
      subject: 'line:1',
    });
    await expect(
      t.d1
        .prepare(
          `INSERT INTO exceptions (id, invoice_id, code, severity, subject) VALUES ('exc_n', 'inv_nn', 'X', 'block', NULL)`,
        )
        .run(),
    ).rejects.toThrow();
  });
});

describe('constraints', () => {
  const rejects = (sqlText: string) => expect(t.d1.prepare(sqlText).run()).rejects.toThrow();

  it('blobs: size is capped at 1,900,000 and kind is pdf or spans', async () => {
    const ok = `INSERT INTO blobs (key, kind, size, data, created_at) VALUES ('k_ok', 'pdf', 1900000, x'00', 1)`;
    await t.d1.prepare(ok).run();
    await rejects(
      `INSERT INTO blobs (key, kind, size, data, created_at) VALUES ('k_big', 'pdf', 1900001, x'00', 1)`,
    );
    await rejects(
      `INSERT INTO blobs (key, kind, size, data, created_at) VALUES ('k_kind', 'png', 1, x'00', 1)`,
    );
    await rejects(
      `INSERT INTO blobs (key, kind, size, data, created_at) VALUES ('k_nul', 'pdf', 1, NULL, 1)`,
    );
  });

  it('enums reject values outside the PRD lists', async () => {
    await rejects(`INSERT INTO batches (id, source, created_at) VALUES ('b1', 'email', 1)`);
    await rejects(`INSERT INTO batches (id, status, created_at) VALUES ('b2', 'queued', 1)`);
    await rejects(`INSERT INTO users (id, role) VALUES ('u1', 'intern')`);
    await rejects(`INSERT INTO decisions (id, action) VALUES ('d1', 'delete')`);
    await rejects(`INSERT INTO line_matches (id, status) VALUES ('lm1', 'maybe')`);
    await rejects(`INSERT INTO exceptions (id, severity) VALUES ('e1', 'fatal')`);
    await rejects(
      `INSERT INTO documents (id, kind, blob_key, created_at) VALUES ('doc1', 'receipt', 'k', 1)`,
    );
  });

  it('foreign keys are enforced', async () => {
    await rejects(`INSERT INTO po_lines (id, po_id, line_no) VALUES ('pl1', 'po_missing', 1)`);
  });

  it('a duplicate file in one batch is refused (UNIQUE batch_id, sha256)', async () => {
    await t.d1.prepare(`INSERT INTO batches (id, created_at) VALUES ('b_dup', 1)`).run();
    const doc = (id: string) =>
      `INSERT INTO documents (id, batch_id, sha256, blob_key, created_at) VALUES ('${id}', 'b_dup', 'abc', 'k', 1)`;
    await t.d1.prepare(doc('doc_a')).run();
    await rejects(doc('doc_b'));
  });
});

describe('pipeline writes are upserts on deterministic ids', () => {
  const count = async (table: string): Promise<number> =>
    (await t.d1.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

  it('writing the same pipeline rows twice leaves one row each, with the latest values', async () => {
    const inv = await invoiceId('doc_up');
    const line = await invoiceLineId(inv, 1);
    const fe = await fieldExtractionId(inv, 0, 'total', 'v1');
    const lm = await lineMatchId(line);
    const exc = await exceptionId(inv, 'PRICE_VARIANCE', 'line:1');
    const llm = await llmCallId('extract:doc_up', 1);

    for (const pass of [1, 2]) {
      await t.db
        .insert(schema.invoices)
        .values({
          id: inv,
          status: pass === 1 ? 'received' : 'extracted',
          createdAt: 1,
          updatedAt: pass,
        })
        .onConflictDoUpdate({
          target: schema.invoices.id,
          set: { status: sql`excluded.status`, updatedAt: sql`excluded.updated_at` },
        });
      await t.db
        .insert(schema.invoiceLines)
        .values({ id: line, invoiceId: inv, lineNo: 1, qtyMilli: 1000 * pass })
        .onConflictDoUpdate({
          target: schema.invoiceLines.id,
          set: { qtyMilli: sql`excluded.qty_milli` },
        });
      await t.db
        .insert(schema.fieldExtractions)
        .values({ id: fe, invoiceId: inv, field: 'total', promptVersion: 'v1', attempt: pass })
        .onConflictDoUpdate({
          target: [
            schema.fieldExtractions.invoiceId,
            schema.fieldExtractions.lineNo,
            schema.fieldExtractions.field,
            schema.fieldExtractions.promptVersion,
          ],
          set: { attempt: sql`excluded.attempt` },
        });
      await t.db
        .insert(schema.lineMatches)
        .values({ id: lm, invoiceLineId: line, status: 'matched', score: pass / 10 })
        .onConflictDoUpdate({ target: schema.lineMatches.id, set: { score: sql`excluded.score` } });
      await t.db
        .insert(schema.exceptions)
        .values({
          id: exc,
          invoiceId: inv,
          code: 'PRICE_VARIANCE',
          severity: 'review',
          subject: 'line:1',
          amountAtRiskPaise: pass,
        })
        .onConflictDoUpdate({
          target: schema.exceptions.id,
          set: { amountAtRiskPaise: sql`excluded.amount_at_risk_paise` },
        });
      await t.db
        .insert(schema.llmCalls)
        .values({ id: llm, purpose: 'extract', model: 'm', inputTokens: pass })
        .onConflictDoUpdate({
          target: schema.llmCalls.id,
          set: { inputTokens: sql`excluded.input_tokens` },
        });
    }

    const only = async (table: string, where: string) =>
      (
        await t.d1
          .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
          .first<{ n: number }>()
      )?.n;
    expect(await only('invoices', `id = '${inv}'`)).toBe(1);
    expect(await only('invoice_lines', `id = '${line}'`)).toBe(1);
    expect(await only('field_extractions', `id = '${fe}'`)).toBe(1);
    expect(await only('line_matches', `id = '${lm}'`)).toBe(1);
    expect(await only('exceptions', `id = '${exc}'`)).toBe(1);
    expect(await only('llm_calls', `id = '${llm}'`)).toBe(1);
    expect((await t.db.select().from(schema.invoices))[0]?.status).toBe('extracted');
    expect(await count('llm_calls')).toBe(1);
  });
});
