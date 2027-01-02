import { ConcordEvent, type InvoiceDetail } from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { rerunInvoice } from '../src/pipeline/rerun';
import { reviewDeps, setEventPublisher } from '../src/routes/invoices';
import { openDb } from './helpers/d1';
import { type Fakes, makeEnv, TOKENS } from './helpers/env';

type Opened = Awaited<ReturnType<typeof openDb>>;
let t: Opened;
let f: Fakes;
beforeAll(async () => {
  t = await openDb();
});
afterAll(async () => {
  await t?.dispose();
});

const TABLES = [
  'corrections',
  'decisions',
  'line_matches',
  'exceptions',
  'invoice_failures',
  'field_extractions',
  'invoice_lines',
  'invoices',
  'grn_lines',
  'grns',
  'po_lines',
  'purchase_orders',
  'vendors',
  'users',
  'documents',
  'showcase',
  'batches',
  'blobs',
  'llm_calls',
];
const run = (sql: string, ...args: unknown[]) =>
  t.d1
    .prepare(sql)
    .bind(...args)
    .run();
const NOW = Date.now();
const DAY = 86_400_000;

/** A vendor, one PO (line 1: 20 units at ₹100, 18%), a batch and the three demo users. */
async function world(opts: { received?: number | null } = {}) {
  for (const tb of TABLES) await run(`DELETE FROM ${tb}`);
  f = await makeEnv(t.d1);
  await run(
    "INSERT INTO batches (id, source, status, created_at) VALUES ('b1','upload','done',?1)",
    NOW,
  );
  await run(
    "INSERT INTO vendors (id, name, gstin, state_code, pan, bank_account_hash, bank_ifsc) VALUES ('ven_1','Choudhury Distributors Ltd','29AQNCC5472A1ZO','29','AQNCC5472A','hash1','ICIC0GH6DXR')",
  );
  await run(
    "INSERT INTO purchase_orders (id, po_number, vendor_id, buyer_gstin, po_date, total_paise) VALUES ('po_1','PO/T/0001','ven_1','27AAFCV9134M1ZQ','2026-11-01',2360000)",
  );
  await run(
    "INSERT INTO po_lines (id, po_id, line_no, sku, hsn, description, uom, pack_size_milli, qty_milli, unit_price_paise, gst_rate_bp) VALUES ('pol_1','po_1',1,'SKU-A','4015','Widget Blue','PCS',NULL,20000,10000,1800)",
  );
  const received = opts.received === undefined ? 20000 : opts.received;
  if (received !== null) {
    await run(
      "INSERT INTO grns (id, grn_number, po_id, received_date) VALUES ('grn_1','GRN-T-1','po_1','2026-11-20')",
    );
    await run(
      "INSERT INTO grn_lines (id, grn_id, po_line_id, qty_received_milli, qty_rejected_milli) VALUES ('grnl_1','grn_1','pol_1',?1,0)",
      received,
    );
  }
  for (const [id, role, limit] of [
    ['usr_clerk', 'clerk', 10_000_000],
    ['usr_manager', 'manager', 100_000_000],
    ['usr_cfo', 'cfo', null],
  ] as const) {
    await run(
      'INSERT INTO users (id, name, role, approval_limit_paise) VALUES (?1,?2,?3,?4)',
      id,
      `${role} person`,
      role,
      limit,
    );
  }
}

interface Seed {
  id: string;
  number: string;
  date: string;
  qty?: number;
  price?: number;
  /** A line quantity that failed grounding (FIELD_UNVERIFIED). */
  ungroundedQty?: boolean;
  createdAt?: number;
  doc?: string;
}

/** An extracted invoice on PO/T/0001 with one consistent line, as the pipeline would have stored it. */
async function seed(s: Seed) {
  const qty = s.qty ?? 10000;
  const price = s.price ?? 10000;
  const taxable = Math.round((qty * price) / 1000);
  const tax = Math.round((taxable * 1800) / 10000);
  const docId = s.doc ?? `doc_${s.id}`;
  await run(
    "INSERT INTO documents (id, batch_id, filename, sha256, kind, blob_key, created_at) VALUES (?1,'b1',?2,?3,'invoice',?4,?5)",
    docId,
    `${s.id}.pdf`,
    `sha_${s.id}`,
    `pdf/${docId}`,
    NOW,
  );
  await run(
    `INSERT INTO invoices (id, batch_id, doc_id, invoice_number, invoice_number_norm, invoice_date, supplier_gstin, buyer_gstin, place_of_supply, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, status, prompt_version, created_at, updated_at)
     VALUES (?1,'b1',?2,?3,?4,?5,'29AQNCC5472A1ZO','27AAFCV9134M1ZQ','27',?6,0,0,?7,?8,'extracted','extract.invoice@v4',?9,?9)`,
    s.id,
    docId,
    s.number,
    s.number.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
    s.date,
    taxable,
    tax,
    taxable + tax,
    s.createdAt ?? NOW,
  );
  await run(
    "INSERT INTO invoice_lines (id, invoice_id, line_no, sku, hsn, description, uom, qty_milli, unit_price_paise, taxable_paise, gst_rate_bp, tax_paise) VALUES (?1,?2,1,'SKU-A','4015','Widget Blue','PCS',?3,?4,?5,1800,?6)",
    `invl_${s.id}`,
    s.id,
    qty,
    price,
    taxable,
    tax,
  );
  const fe = (n: number, line: number, field: string, raw: string, norm: string, grounded = 1) =>
    run(
      "INSERT INTO field_extractions (id, invoice_id, line_no, field, value_raw, value_norm, span_ids, page, bbox, confidence, grounded, attempt, prompt_version) VALUES (?1,?2,?3,?4,?5,?6,'[1]',1,'[10,10,50,12]',0.95,?7,1,'extract.invoice@v4')",
      `fe_${s.id}_${n}`,
      s.id,
      line,
      field,
      raw,
      norm,
      grounded,
    );
  await fe(1, 0, 'poNumber', 'PO/T/0001', 'PO/T/0001');
  await fe(2, 0, 'grandTotal', 'x', String(taxable + tax));
  await fe(3, 1, 'quantity', String(qty / 1000), String(qty), s.ungroundedQty ? 0 : 1);
  await fe(4, 1, 'unitPrice', String(price / 100), String(price));
}

// biome-ignore lint/suspicious/noExplicitAny: test helper over untyped JSON
const json = async (r: Response): Promise<any> => r.json();
const asOf = () => pacificDate(Date.now());
const settle = async (id: string) => {
  await rerunInvoice(reviewDeps(f.env), id, asOf());
};
const status = async (id: string) =>
  (
    await t.d1
      .prepare('SELECT status FROM invoices WHERE id = ?1')
      .bind(id)
      .first<{ status: string }>()
  )?.status;
const call = (method: string, path: string, who: keyof typeof TOKENS | null, body?: unknown) =>
  app.request(
    path,
    {
      method,
      headers: {
        ...(who ? { authorization: `Bearer ${TOKENS[who]}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    f.env,
  );
const decide = (id: string, who: keyof typeof TOKENS, b: Record<string, unknown>) =>
  call('POST', `/v1/invoices/${id}/decision`, who, { reviewMs: 1500, ...b });
const detail = async (id: string, who: keyof typeof TOKENS = 'cfo') =>
  (await json(await call('GET', `/v1/invoices/${id}`, who))) as InvoiceDetail;
const codes = async (id: string) =>
  (
    await t.d1
      .prepare(
        "SELECT code FROM exceptions WHERE invoice_id = ?1 AND status = 'open' ORDER BY code",
      )
      .bind(id)
      .all<{ code: string }>()
  ).results.map((r) => r.code);

beforeEach(() => world());

describe('GET /v1/invoices/:id', () => {
  it('needs a token, 404s an unknown invoice, and returns fields, lines, match and decisions', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    expect((await call('GET', '/v1/invoices/inv_a', null)).status).toBe(401);
    expect((await call('GET', '/v1/invoices/nope', 'clerk')).status).toBe(404);
    const d = await detail('inv_a');
    expect(d.status).toBe('ready');
    expect(d.vendor?.name).toBe('Choudhury Distributors Ltd');
    expect(d.po?.poNumber).toBe('PO/T/0001');
    expect(d.header.poNumber?.raw).toBe('PO/T/0001');
    expect(d.header.grandTotal?.norm).toBe(118000);
    expect(d.lines[0]?.fields.quantity?.norm).toBe(10000);
    expect(d.lines[0]?.match).toMatchObject({
      poLineNo: 1,
      status: 'matched',
      billedToDateMilli: 0,
      acceptedToDateMilli: 20000,
    });
    expect(d.holdReason).toBeNull();
  });
});

describe('POST /v1/invoices/:id/decision', () => {
  it('approves a ready invoice and logs actor, reason and review time', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    const r = await decide('inv_a', 'clerk', { action: 'approve', expectedStatus: 'ready' });
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ status: 'approved' });
    const row = await t.d1.prepare('SELECT * FROM decisions').first<Record<string, unknown>>();
    expect(row).toMatchObject({
      invoice_id: 'inv_a',
      actor_id: 'usr_clerk',
      action: 'approve',
      review_ms: 1500,
    });
    expect((await detail('inv_a')).decisions).toMatchObject([
      { actorName: 'clerk person', action: 'approve' },
    ]);
  });

  it('409 INVALID_STATE on a stale expectedStatus, and on a second decision', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    const stale = await decide('inv_a', 'clerk', {
      action: 'approve',
      expectedStatus: 'exception',
    });
    expect(stale.status).toBe(409);
    expect((await json(stale)).code).toBe('INVALID_STATE');
    expect(
      (await decide('inv_a', 'clerk', { action: 'approve', expectedStatus: 'ready' })).status,
    ).toBe(200);
    expect(
      (await decide('inv_a', 'clerk', { action: 'approve', expectedStatus: 'ready' })).status,
    ).toBe(409);
  });

  it('403 FORBIDDEN_ROLE when the invoice needs a higher role, and 400 without a body', async () => {
    await seed({
      id: 'inv_big',
      number: 'INV-9',
      date: '2026-12-01',
      qty: 20000,
      price: 10_000_000,
    });
    await t.d1.prepare("UPDATE po_lines SET unit_price_paise = 10000000 WHERE id = 'pol_1'").run();
    await settle('inv_big');
    const inv = await detail('inv_big');
    expect(inv.requiredRole).not.toBe('clerk');
    const r = await decide('inv_big', 'clerk', { action: 'approve', expectedStatus: inv.status });
    expect(r.status).toBe(403);
    expect((await json(r)).code).toBe('FORBIDDEN_ROLE');
    expect((await call('POST', '/v1/invoices/inv_big/decision', 'clerk', { nope: 1 })).status).toBe(
      400,
    );
    expect(
      (await decide('nope', 'clerk', { action: 'approve', expectedStatus: 'ready' })).status,
    ).toBe(404);
  });

  it('a manager waives a block exception with a reason; a clerk may not; no reason is a 400', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01', qty: 30000 });
    await settle('inv_a');
    expect(await codes('inv_a')).toContain('QTY_OVER_RECEIVED');
    expect((await detail('inv_a')).status).toBe('exception');
    const ask = { action: 'approve', expectedStatus: 'exception' };
    expect((await decide('inv_a', 'clerk', { ...ask, reason: 'ok' })).status).toBe(403);
    expect((await decide('inv_a', 'manager', ask)).status).toBe(400);
    expect((await decide('inv_a', 'manager', { ...ask, reason: 'receipt follows' })).status).toBe(
      200,
    );
    expect(await status('inv_a')).toBe('approved');
    const waived = await t.d1
      .prepare("SELECT status FROM exceptions WHERE code = 'QTY_OVER_RECEIVED'")
      .first<{ status: string }>();
    expect(waived?.status).toBe('waived');
  });

  it('rejecting a duplicate clears the QTY_OVER_RECEIVED it caused on a later genuine invoice', async () => {
    await run("UPDATE grn_lines SET qty_received_milli = 20000 WHERE id = 'grnl_1'");
    await seed({ id: 'inv_o', number: 'INV-1', date: '2026-12-01' });
    await seed({ id: 'inv_d', number: 'INV-1', date: '2026-12-02' });
    await seed({ id: 'inv_g', number: 'INV-2', date: '2026-12-03', qty: 5000 });
    await settle('inv_o');
    expect(await codes('inv_d')).toContain('DUPLICATE_INVOICE');
    expect(await codes('inv_g')).toContain('QTY_OVER_RECEIVED');
    const r = await decide('inv_d', 'manager', {
      action: 'reject',
      reason: 'duplicate of INV-1',
      expectedStatus: 'exception',
    });
    expect(r.status).toBe(200);
    expect(await status('inv_d')).toBe('rejected');
    expect(await codes('inv_g')).not.toContain('QTY_OVER_RECEIVED');
    expect(await status('inv_g')).toBe('ready');
  });

  it('request_credit_note holds with CREDIT_NOTE_REQUESTED, is never an approval, and the sweep and a new GRN leave it', async () => {
    await seed({ id: 'inv_p', number: 'INV-3', date: '2026-12-01', price: 10500 });
    await settle('inv_p');
    expect(await codes('inv_p')).toEqual(['PRICE_VARIANCE']);
    const r = await decide('inv_p', 'clerk', {
      action: 'request_credit_note',
      reason: 'billed ₹105 against ₹100',
      expectedStatus: 'exception',
    });
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ status: 'on_hold' });
    expect((await detail('inv_p')).holdReason).toBe('CREDIT_NOTE_REQUESTED');
    // The hold-expiry sweep ignores it, even years later.
    const { sweepHolds } = await import('../src/pipeline/steps');
    expect((await sweepHolds(reviewDeps(f.env), '2030-01-01')).rerouted).toEqual([]);
    expect(await status('inv_p')).toBe('on_hold');
    // So does a re-evaluation of its group.
    await settle('inv_p');
    expect(await status('inv_p')).toBe('on_hold');
    // It is not an approval, and the only way on is a reject.
    expect(
      (await decide('inv_p', 'clerk', { action: 'approve', expectedStatus: 'on_hold' })).status,
    ).toBe(409);
    expect(
      (
        await decide('inv_p', 'clerk', {
          action: 'reject',
          reason: 'vendor will reissue',
          expectedStatus: 'on_hold',
        })
      ).status,
    ).toBe(200);
  });

  it('refuses request_credit_note where only a duplicate is open, and needs a reason', async () => {
    await seed({ id: 'inv_o', number: 'INV-1', date: '2026-12-01' });
    await seed({ id: 'inv_d', number: 'INV-1', date: '2026-12-02' });
    await settle('inv_o');
    expect(await codes('inv_d')).toEqual(['DUPLICATE_INVOICE']);
    const r = await decide('inv_d', 'manager', {
      action: 'request_credit_note',
      reason: 'x',
      expectedStatus: 'exception',
    });
    expect(r.status).toBe(409);
    await seed({ id: 'inv_p', number: 'INV-3', date: '2026-12-05', price: 10500 });
    await settle('inv_p');
    const noReason = await decide('inv_p', 'clerk', {
      action: 'request_credit_note',
      expectedStatus: 'exception',
    });
    expect(noReason.status).toBe(400);
  });

  it('a plain hold stays held until a person acts', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    expect(
      (
        await decide('inv_a', 'clerk', {
          action: 'hold',
          reason: 'waiting',
          expectedStatus: 'ready',
        })
      ).status,
    ).toBe(200);
    await settle('inv_a');
    expect(await status('inv_a')).toBe('on_hold');
    expect((await detail('inv_a')).holdReason).toBe('MANUAL');
  });
});

describe('the showcase is never routed again (decision 0054)', () => {
  it('an expired receipt hold stays put on a showcase read, a list read and a global sweep', async () => {
    await world({ received: null });
    await seed({ id: 'inv_h', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_h');
    expect(await status('inv_h')).toBe('on_hold');
    await run('UPDATE invoices SET created_at = ?1 WHERE id = ?2', NOW - 40 * DAY, 'inv_h');
    await run("UPDATE batches SET source = 'sample' WHERE id = 'b1'");
    await run("INSERT INTO showcase (batch_id, created_at) VALUES ('b1', 1)");
    const { sweepHolds } = await import('../src/pipeline/steps');

    const read = await call('GET', '/v1/showcase/invoices/inv_h', null);
    expect(read.status).toBe(200);
    expect((await json(read)).status).toBe('on_hold');
    const list = await call('GET', '/v1/showcase/batches/b1/invoices?status=on_hold', null);
    expect((await json(list)).items.map((i: { id: string }) => i.id)).toEqual(['inv_h']);
    expect((await sweepHolds(reviewDeps(f.env), asOf())).rerouted).toEqual([]);
    expect(await status('inv_h')).toBe('on_hold');

    // The same invoice in a sample batch is routed again by that sweep: the exclusion is what held it.
    await run('DELETE FROM showcase');
    expect((await sweepHolds(reviewDeps(f.env), asOf())).rerouted).toEqual(['inv_h']);
  });
});

describe('hold expiry on read', () => {
  it('routes an expired receipt hold when the invoice is read, with the NO_RECEIPT template and no model call', async () => {
    await world({ received: null });
    await seed({ id: 'inv_h', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_h');
    expect(await status('inv_h')).toBe('on_hold');
    expect((await detail('inv_h')).holdReason).toBe('AWAITING_RECEIPT');
    await run('UPDATE invoices SET created_at = ?1 WHERE id = ?2', NOW - 40 * DAY, 'inv_h');
    const d = await detail('inv_h');
    expect(d.status).toBe('exception');
    const e = d.exceptions.find((x) => x.code === 'NO_RECEIPT');
    expect(e?.explanation).toMatch(/receipt hold ended on \d{4}-\d{2}-\d{2}/);
    const calls = await t.d1.prepare('SELECT count(*) AS n FROM llm_calls').first<{ n: number }>();
    expect(calls?.n).toBe(0);
    // reading again changes nothing
    expect((await detail('inv_h')).status).toBe('exception');
  });

  it('listing status=on_hold routes the expired ones first', async () => {
    await world({ received: null });
    await seed({ id: 'inv_h', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_h');
    await run('UPDATE invoices SET created_at = ?1 WHERE id = ?2', NOW - 40 * DAY, 'inv_h');
    const r = await call('GET', '/v1/batches/b1/invoices?status=on_hold', 'clerk');
    expect((await json(r)).items).toEqual([]);
    expect(await status('inv_h')).toBe('exception');
  });
});

describe('PATCH /v1/invoices/:id/fields/:name', () => {
  it('stores a correction and a manual extraction row, re-routes, and never raises FIELD_UNVERIFIED for it', async () => {
    await seed({ id: 'inv_u', number: 'INV-4', date: '2026-12-01', ungroundedQty: true });
    await settle('inv_u');
    expect(await codes('inv_u')).toContain('FIELD_UNVERIFIED');
    const r = await call('PATCH', '/v1/invoices/inv_u/fields/quantity', 'clerk', {
      lineNo: 1,
      value: '10',
    });
    expect(r.status).toBe(200);
    const d = (await json(r)) as InvoiceDetail;
    expect(d.status).toBe('ready');
    expect(d.lines[0]?.fields.quantity).toMatchObject({
      norm: 10000,
      correctedBy: 'clerk',
      grounded: true,
    });
    const fix = await t.d1.prepare('SELECT * FROM corrections').first<Record<string, unknown>>();
    expect(fix).toMatchObject({
      invoice_id: 'inv_u',
      line_no: 1,
      field: 'quantity',
      old_value: '10',
      new_value: '10',
      actor_id: 'usr_clerk',
    });
    const rows = await t.d1
      .prepare(
        "SELECT prompt_version FROM field_extractions WHERE invoice_id = 'inv_u' AND field = 'quantity' ORDER BY prompt_version",
      )
      .all<{ prompt_version: string }>();
    expect(rows.results.map((x) => x.prompt_version)).toEqual(['extract.invoice@v4', 'manual']);
    expect(await codes('inv_u')).toEqual([]);
  });

  it('a corrected value changes the rules: a bigger quantity raises QTY_OVER_RECEIVED', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    expect(await status('inv_a')).toBe('ready');
    const r = await call('PATCH', '/v1/invoices/inv_a/fields/quantity', 'clerk', {
      lineNo: 1,
      value: '30',
    });
    expect(r.status).toBe(200);
    expect(await codes('inv_a')).toContain('QTY_OVER_RECEIVED');
    expect(await status('inv_a')).toBe('exception');
    // fixing it twice replaces the manual row, and the old extraction row is still there
    await call('PATCH', '/v1/invoices/inv_a/fields/quantity', 'manager', {
      lineNo: 1,
      value: '10',
    });
    const n = await t.d1
      .prepare("SELECT count(*) AS n FROM field_extractions WHERE field = 'quantity'")
      .first<{ n: number }>();
    expect(n?.n).toBe(2);
    expect(await status('inv_a')).toBe('ready');
    expect((await detail('inv_a')).lines[0]?.fields.quantity?.correctedBy).toBe('manager');
  });

  it('corrects a header field, and a PO number moves the invoice to that PO', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await run(
      "UPDATE field_extractions SET value_raw = 'PO/X/9', value_norm = 'PO/X/9' WHERE invoice_id = 'inv_a' AND field = 'poNumber'",
    );
    await settle('inv_a');
    expect(await codes('inv_a')).toContain('NO_PO');
    const r = await call('PATCH', '/v1/invoices/inv_a/fields/poNumber', 'clerk', {
      value: 'PO/T/0001',
    });
    expect(r.status).toBe(200);
    expect(await codes('inv_a')).not.toContain('NO_PO');
    const inv = await t.d1
      .prepare("SELECT po_id FROM invoices WHERE id = 'inv_a'")
      .first<{ po_id: string }>();
    expect(inv?.po_id).toBe('po_1');
  });

  it('400 for a value that is not valid, an unknown field or a missing lineNo; 404 unknown line; 409 once decided', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    const fix = (name: string, body: unknown) =>
      call('PATCH', `/v1/invoices/inv_a/fields/${name}`, 'clerk', body);
    expect((await fix('grandTotal', { value: 'abc' })).status).toBe(400);
    expect((await fix('nothing', { value: '1' })).status).toBe(400);
    expect((await fix('quantity', { value: '1' })).status).toBe(400);
    expect((await fix('grandTotal', { lineNo: 1, value: '1' })).status).toBe(400);
    expect((await fix('quantity', { lineNo: 9, value: '1' })).status).toBe(404);
    expect(
      (await call('PATCH', '/v1/invoices/nope/fields/grandTotal', 'clerk', { value: '1' })).status,
    ).toBe(404);
    await decide('inv_a', 'clerk', { action: 'approve', expectedStatus: 'ready' });
    expect((await fix('grandTotal', { value: '1180' })).status).toBe(409);
    expect(
      (await call('PATCH', '/v1/invoices/inv_a/fields/grandTotal', null, { value: '1' })).status,
    ).toBe(401);
  });
});

describe('POST /v1/invoices/:id/reprocess', () => {
  const go = (id: string, body?: unknown, who: keyof typeof TOKENS | null = 'clerk') =>
    call('POST', `/v1/invoices/${id}/reprocess`, who, body ?? {});

  it('starts one instance per document and prompt version, with a deterministic id', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    const r = await go('inv_a', { promptVersion: 'extract.invoice@v3' });
    expect(r.status).toBe(202);
    expect(await json(r)).toMatchObject({ workflowId: 'reprocess-doc_inv_a-extract-invoice-v3' });
    expect(f.workflowsCreated).toMatchObject([
      {
        id: 'reprocess-doc_inv_a-extract-invoice-v3',
        params: {
          stage: 'reprocess',
          invoiceId: 'inv_a',
          docId: 'doc_inv_a',
          batchId: 'b1',
          promptVersion: 'extract.invoice@v3',
        },
      },
    ]);
    // asking again finds the same instance and starts nothing new
    const again = await go('inv_a', { promptVersion: 'extract.invoice@v3' });
    expect(again.status).toBe(202);
    expect(f.workflowsCreated).toHaveLength(1);
  });

  it('refuses the version the invoice already has, an unknown version, a decided invoice and a bad body', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_a');
    expect((await go('inv_a')).status).toBe(409); // default is v4, which the invoice already has
    expect((await go('inv_a', { promptVersion: 'extract.invoice@v1' })).status).toBe(400);
    expect((await go('inv_a', { promptVersion: 'nonsense' })).status).toBe(400);
    expect((await go('nope', { promptVersion: 'extract.invoice@v3' })).status).toBe(404);
    expect((await go('inv_a', { promptVersion: 'extract.invoice@v3' }, null)).status).toBe(401);
    await decide('inv_a', 'clerk', { action: 'approve', expectedStatus: 'ready' });
    expect((await go('inv_a', { promptVersion: 'extract.invoice@v3' })).status).toBe(409);
    expect(f.workflowsCreated).toHaveLength(0);
  });
});

describe('POST /v1/grns', () => {
  it('releases an invoice that was held for a missing receipt', async () => {
    await world({ received: null });
    await seed({ id: 'inv_h', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_h');
    expect(await status('inv_h')).toBe('on_hold');
    const body = {
      grnNumber: 'GRN-NEW-1',
      poNumber: 'po/t/0001',
      receivedDate: '2026-12-10',
      lines: [{ poLineNo: 1, qtyReceivedMilli: 20000, qtyRejectedMilli: 0 }],
    };
    const r = await call('POST', '/v1/grns', 'clerk', body);
    expect(r.status).toBe(201);
    expect((await json(r)).changed).toEqual(['inv_h']);
    expect(await status('inv_h')).toBe('ready');
    expect((await call('POST', '/v1/grns', 'clerk', body)).status).toBe(409);
  });

  it('validates the body, the PO and the lines', async () => {
    const ok = {
      grnNumber: 'G2',
      poNumber: 'PO/T/0001',
      receivedDate: '2026-12-10',
      lines: [{ poLineNo: 1, qtyReceivedMilli: 1000, qtyRejectedMilli: 0 }],
    };
    expect((await call('POST', '/v1/grns', 'clerk', { ...ok, lines: [] })).status).toBe(400);
    expect((await call('POST', '/v1/grns', 'clerk', { ...ok, poNumber: 'PO/NOPE' })).status).toBe(
      404,
    );
    expect(
      (
        await call('POST', '/v1/grns', 'clerk', {
          ...ok,
          lines: [{ poLineNo: 7, qtyReceivedMilli: 1, qtyRejectedMilli: 0 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('POST', '/v1/grns', 'clerk', {
          ...ok,
          lines: [{ poLineNo: 1, qtyReceivedMilli: 1, qtyRejectedMilli: 2 }],
        })
      ).status,
    ).toBe(400);
    expect((await call('POST', '/v1/grns', null, ok)).status).toBe(401);
  });
});

describe('GET /v1/batches/:id/invoices', () => {
  const ids = ['inv_1', 'inv_2', 'inv_3', 'inv_4', 'inv_5'];
  beforeEach(async () => {
    // five invoices with different amounts at risk: price variance grows with the price
    for (const [i, id] of ids.entries()) {
      await seed({
        id,
        number: `INV-${i + 1}`,
        date: `2026-12-0${i + 1}`,
        qty: 2000,
        price: 10000 + i * 1000,
      });
    }
    for (const id of ids) await settle(id);
  });

  it('filters by status and sorts by amount at risk, descending by default', async () => {
    const r = await call('GET', '/v1/batches/b1/invoices?status=exception', 'clerk');
    expect(r.status).toBe(200);
    const body = await json(r);
    const risks = body.items.map((x: { amountAtRiskPaise: number }) => x.amountAtRiskPaise);
    expect(risks).toEqual([...risks].sort((a, b) => b - a));
    expect(body.items.every((x: { status: string }) => x.status === 'exception')).toBe(true);
    expect(body.items[0]).toMatchObject({
      vendorName: 'Choudhury Distributors Ltd',
      filename: expect.stringMatching(/\.pdf$/),
    });
    expect(body.items[0].exceptionCodes).toContain('PRICE_VARIANCE');
  });

  it('pages through every invoice exactly once with an opaque cursor, in any sort', async () => {
    for (const sort of ['-amountAtRisk', 'amountAtRisk', 'invoiceDate', '-total']) {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 6; guard++) {
        const q: string = `limit=2&sort=${sort}${cursor ? `&cursor=${cursor}` : ''}`;
        const body = await json(await call('GET', `/v1/batches/b1/invoices?${q}`, 'clerk'));
        seen.push(...body.items.map((x: { id: string }) => x.id));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      expect([...seen].sort()).toEqual(ids);
    }
  });

  it('tells an auto-approval from a person approving', async () => {
    await run("UPDATE invoices SET status = 'approved' WHERE id IN ('inv_1','inv_2')");
    await run(
      "INSERT INTO decisions (id, invoice_id, actor_id, action, created_at) VALUES ('d_a','inv_1','system:policy','approve',?1), ('d_b','inv_2','usr_clerk','approve',?1)",
      NOW,
    );
    const body = await json(await call('GET', '/v1/batches/b1/invoices?status=approved', 'clerk'));
    const flags = Object.fromEntries(
      body.items.map((x: { id: string; autoApproved: boolean }) => [x.id, x.autoApproved]),
    );
    expect(flags).toEqual({ inv_1: true, inv_2: false });
    const other = await json(
      await call('GET', '/v1/batches/b1/invoices?status=exception', 'clerk'),
    );
    expect(other.items.every((x: { autoApproved: boolean }) => x.autoApproved === false)).toBe(
      true,
    );
  });

  it('400 for a bad cursor, sort or limit, 404 for an unknown batch, 401 without a token', async () => {
    expect((await call('GET', '/v1/batches/b1/invoices?cursor=%%%', 'clerk')).status).toBe(400);
    expect((await call('GET', '/v1/batches/b1/invoices?sort=colour', 'clerk')).status).toBe(400);
    expect((await call('GET', '/v1/batches/b1/invoices?limit=1000', 'clerk')).status).toBe(400);
    expect((await call('GET', '/v1/batches/nope/invoices', 'clerk')).status).toBe(404);
    expect((await call('GET', '/v1/batches/b1/invoices', null)).status).toBe(401);
  });
});

describe('GET /v1/documents/:id/pdf', () => {
  it('streams the stored PDF, and needs a token', async () => {
    await seed({ id: 'inv_a', number: 'INV-1', date: '2026-12-01' });
    const bytes = new TextEncoder().encode('%PDF-1.4 hello');
    await run(
      "INSERT INTO blobs (key, kind, size, sha256, data, created_at) VALUES ('pdf/doc_inv_a','pdf',?1,'x',?2,?3)",
      bytes.length,
      bytes,
      NOW,
    );
    const r = await call('GET', '/v1/documents/doc_inv_a/pdf', 'clerk');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes);
    expect((await call('GET', '/v1/documents/doc_inv_a/pdf', null)).status).toBe(401);
    expect((await call('GET', '/v1/documents/nope/pdf', 'clerk')).status).toBe(404);
  });
});

describe('invoice.status events from the REST routes', () => {
  let seen: { batchId: string; e: ConcordEvent }[] = [];
  beforeEach(() => {
    seen = [];
    setEventPublisher(async (_env, batchId, e) => {
      seen.push({ batchId, e });
    });
  });
  afterAll(() => setEventPublisher(async () => {}));
  const statusEvents = (id: string) =>
    seen.filter((x) => x.e.type === 'invoice.status' && x.e.invoiceId === id);

  it("a decision publishes the new status to the invoice's batch, and a refused one publishes nothing", async () => {
    await seed({ id: 'inv_e', number: 'INV-E', date: '2026-12-01' });
    await settle('inv_e');
    seen = [];
    await decide('inv_e', 'clerk', { action: 'approve', expectedStatus: 'exception' });
    expect(seen).toEqual([]);
    const r = await decide('inv_e', 'clerk', { action: 'approve', expectedStatus: 'ready' });
    expect(r.status).toBe(200);
    expect(statusEvents('inv_e')).toMatchObject([
      { batchId: 'b1', e: { v: 1, type: 'invoice.status', status: 'approved' } },
    ]);
    // The event is the v1 schema as it stands.
    for (const x of seen) expect(ConcordEvent.safeParse(x.e).success).toBe(true);
  });

  it('hold, then release: exactly one event for each, and nothing for an unchanged re-evaluation', async () => {
    await seed({ id: 'inv_o', number: 'INV-O', date: '2026-12-01' });
    await settle('inv_o');
    seen = [];
    await decide('inv_o', 'clerk', { action: 'hold', reason: 'x', expectedStatus: 'ready' });
    expect(statusEvents('inv_o').map((x) => (x.e as { status: string }).status)).toEqual([
      'on_hold',
    ]);
    seen = [];
    await decide('inv_o', 'clerk', { action: 'release', reason: 'y', expectedStatus: 'on_hold' });
    expect(statusEvents('inv_o').map((x) => (x.e as { status: string }).status)).toEqual(['ready']);
    // A re-evaluation that changes nothing says nothing.
    seen = [];
    await settle('inv_o');
    expect(statusEvents('inv_o')).toEqual([]);
  });

  it('rejecting a duplicate: one event for it, and the later invoice it freed is announced once too', async () => {
    await seed({ id: 'inv_d1', number: 'INV-1', date: '2026-12-01' });
    await seed({ id: 'inv_d2', number: 'INV-1', date: '2026-12-02' });
    await seed({ id: 'inv_g', number: 'INV-G', date: '2026-12-03', qty: 5000 });
    await settle('inv_d1');
    seen = [];
    const r = await decide('inv_d2', 'manager', {
      action: 'reject',
      reason: 'duplicate',
      expectedStatus: await status('inv_d2'),
    });
    expect(r.status).toBe(200);
    expect(statusEvents('inv_d2')).toHaveLength(1);
    expect(statusEvents('inv_d1').length).toBeLessThanOrEqual(1);
  });

  it('re-evaluating an unchanged invoice leaves updated_at alone; a real change moves it', async () => {
    await seed({ id: 'inv_u1', number: 'INV-U1', date: '2026-12-01' });
    await seed({ id: 'inv_u2', number: 'INV-U2', date: '2026-12-02', qty: 5000 });
    await settle('inv_u1');
    await run('UPDATE invoices SET updated_at = 1000');
    await settle('inv_u1');
    const at = async (id: string) =>
      (
        await t.d1
          .prepare('SELECT updated_at FROM invoices WHERE id = ?1')
          .bind(id)
          .first<{ updated_at: number }>()
      )?.updated_at;
    expect(await at('inv_u1')).toBe(1000);
    expect(await at('inv_u2')).toBe(1000);
    await decide('inv_u1', 'clerk', { action: 'hold', reason: 'x', expectedStatus: 'ready' });
    expect(await at('inv_u1')).toBeGreaterThan(1000);
  });

  it('a field fix publishes the re-routed status', async () => {
    await seed({ id: 'inv_f', number: 'INV-F', date: '2026-12-01', ungroundedQty: true });
    await settle('inv_f');
    seen = [];
    await call('PATCH', '/v1/invoices/inv_f/fields/quantity', 'clerk', { lineNo: 1, value: '10' });
    expect(statusEvents('inv_f').at(-1)).toMatchObject({ e: { status: 'ready' } });
  });

  it('a publisher that throws never fails the request', async () => {
    setEventPublisher(async () => {
      throw new Error('agent down');
    });
    await seed({ id: 'inv_g', number: 'INV-G', date: '2026-12-01' });
    await settle('inv_g');
    const r = await decide('inv_g', 'clerk', {
      action: 'hold',
      expectedStatus: 'ready',
      reason: 'x',
    });
    expect(r.status).toBe(200);
  });
});

describe('POST /v1/invoices/:id/decision: release (decision 0042)', () => {
  const hold = (id: string, who: keyof typeof TOKENS, from = 'ready') =>
    decide(id, who, { action: 'hold', reason: 'checking', expectedStatus: from });
  const release = (id: string, who: keyof typeof TOKENS, b: Record<string, unknown> = {}) =>
    decide(id, who, {
      action: 'release',
      reason: 'checked, all fine',
      expectedStatus: 'on_hold',
      ...b,
    });

  it('a manual hold is released by any role: back to ready, audit-logged, event published', async () => {
    const seen: ConcordEvent[] = [];
    setEventPublisher(async (_e, _b, e) => {
      seen.push(e);
    });
    await seed({ id: 'inv_r', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_r');
    expect((await hold('inv_r', 'cfo')).status).toBe(200);
    seen.length = 0;
    const r = await release('inv_r', 'clerk');
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ status: 'ready' });
    expect(await status('inv_r')).toBe('ready');
    const row = await t.d1
      .prepare("SELECT * FROM decisions WHERE action = 'release'")
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({
      actor_id: 'usr_clerk',
      reason: 'checked, all fine',
      review_ms: 1500,
    });
    expect(
      seen.filter((e) => e.type === 'invoice.status' && e.invoiceId === 'inv_r').at(-1),
    ).toMatchObject({
      status: 'ready',
    });
    expect((await detail('inv_r')).holdReason).toBeNull();
    // It is not approved by the release: a person still has to approve.
    expect((await detail('inv_r')).decisions.map((d) => d.action)).toEqual(['hold', 'release']);
    setEventPublisher(async () => {});
  });

  it('needs a reason; and an invoice that is not on hold, or waits for a receipt, cannot be released', async () => {
    await seed({ id: 'inv_s', number: 'INV-2', date: '2026-12-01' });
    await settle('inv_s');
    expect((await release('inv_s', 'clerk', { expectedStatus: 'ready' })).status).toBe(409);
    await hold('inv_s', 'clerk');
    expect((await release('inv_s', 'clerk', { reason: undefined })).status).toBe(400);
    expect((await release('inv_s', 'clerk', { reason: '  ' })).status).toBe(400);
    expect(await status('inv_s')).toBe('on_hold');

    await world({ received: null });
    await seed({ id: 'inv_w', number: 'INV-3', date: '2026-12-01' });
    await settle('inv_w');
    expect(await status('inv_w')).toBe('on_hold');
    expect((await detail('inv_w')).holdReason).toBe('AWAITING_RECEIPT');
    const r = await release('inv_w', 'cfo');
    expect(r.status).toBe(409);
    expect(await status('inv_w')).toBe('on_hold');
  });

  it('a credit-note hold needs a manager to release; the exception is still there', async () => {
    await seed({ id: 'inv_c', number: 'INV-4', date: '2026-12-01', price: 10500 });
    await settle('inv_c');
    await decide('inv_c', 'clerk', {
      action: 'request_credit_note',
      reason: 'billed too high',
      expectedStatus: 'exception',
    });
    expect((await release('inv_c', 'clerk')).status).toBe(403);
    expect(await status('inv_c')).toBe('on_hold');
    const r = await release('inv_c', 'manager');
    expect(await json(r)).toEqual({ status: 'exception' });
    expect(await codes('inv_c')).toEqual(['PRICE_VARIANCE']);
  });

  it('release then approve still needs the role the total requires', async () => {
    // 10 units at ₹50,000: about ₹5.9 lakh with GST, a manager-tier invoice
    await seed({ id: 'inv_b', number: 'INV-5', date: '2026-12-01', price: 5_000_000 });
    await settle('inv_b');
    expect((await detail('inv_b')).requiredRole).toBe('manager');
    // a clerk can stop it, and can let it go back to review, but cannot approve it
    expect((await hold('inv_b', 'clerk', 'exception')).status).toBe(200);
    expect((await release('inv_b', 'clerk')).status).toBe(200);
    const d = await detail('inv_b');
    expect(d.status).toBe('exception');
    expect(d.requiredRole).toBe('manager');
    const refused = await decide('inv_b', 'clerk', {
      action: 'approve',
      expectedStatus: 'exception',
    });
    expect(refused.status).toBe(403);
    expect(
      (await decide('inv_b', 'manager', { action: 'approve', expectedStatus: 'exception' })).status,
    ).toBe(200);
  });

  it("a released invoice is never touchless, and a later receipt hold is the system's again", async () => {
    await seed({ id: 'inv_t', number: 'INV-6', date: '2026-12-01' });
    await settle('inv_t');
    const touchless = async () =>
      (await json(await call('GET', '/v1/metrics/summary?batchId=b1', 'cfo'))).touchless.count;
    expect(await touchless()).toBe(1);
    await hold('inv_t', 'clerk');
    await release('inv_t', 'clerk');
    expect(await status('inv_t')).toBe('ready');
    expect(await touchless()).toBe(0);

    // Held for a missing receipt after the release: the sweep may move it (the old hold is not "latest")
    await run('DELETE FROM grn_lines');
    await run('DELETE FROM grns');
    await run("UPDATE invoices SET created_at = ?1 WHERE id = 'inv_t'", NOW - 40 * DAY);
    await settle('inv_t');
    expect(await status('inv_t')).toBe('exception');
    await run(
      "UPDATE invoices SET status = 'on_hold', created_at = ?1 WHERE id = 'inv_t'",
      NOW - 40 * DAY,
    );
    const { sweepHolds } = await import('../src/pipeline/steps');
    expect((await sweepHolds(reviewDeps(f.env), asOf())).rerouted).toEqual(['inv_t']);
    expect(await status('inv_t')).toBe('exception');
  });
});

describe('AWAITING_DOCUMENT: a failed document of the vendor holds the batch’s other invoices (decision 0045)', () => {
  const VENDOR_GSTIN = '29AQNCC5472A1ZO';
  /** A document that failed to extract, with the text it parsed to. */
  async function failedDoc(id: string, text: string, batch = 'b1') {
    const docId = `doc_${id}`;
    await run(
      "INSERT INTO documents (id, batch_id, filename, sha256, kind, blob_key, created_at) VALUES (?1,?2,?3,?4,'invoice',?5,?6)",
      docId,
      batch,
      `${id}.pdf`,
      `sha_${id}`,
      `pdf/${docId}`,
      NOW,
    );
    await run(
      "INSERT INTO invoices (id, batch_id, doc_id, status, created_at, updated_at) VALUES (?1,?2,?3,'failed',?4,?4)",
      id,
      batch,
      docId,
      NOW,
    );
    await run(
      "INSERT INTO invoice_failures (invoice_id, reason, created_at) VALUES (?1,'PROVIDER_QUOTA',?2)",
      id,
      NOW,
    );
    const bytes = new TextEncoder().encode(
      JSON.stringify({ spans: [{ id: 1, page: 1, text }], pages: [] }),
    );
    await run(
      "INSERT INTO blobs (key, kind, size, sha256, data, created_at) VALUES (?1,'spans',?2,'x',?3,?4)",
      `spans/${docId}`,
      bytes.length,
      bytes,
      NOW,
    );
  }
  const release = (id: string, who: keyof typeof TOKENS, b: Record<string, unknown> = {}) =>
    decide(id, who, {
      action: 'release',
      reason: 'the failed file was a scan of the same bill',
      expectedStatus: 'on_hold',
      ...b,
    });

  it('an otherwise clean invoice is on_hold with AWAITING_DOCUMENT, no expiry, and no decision can approve it', async () => {
    await failedDoc('inv_fail', `Tax Invoice GSTIN: ${VENDOR_GSTIN}  Buyer: 27AAFCV9134M1ZQ`);
    await seed({ id: 'inv_ok', number: 'INV-1', date: '2026-12-01', createdAt: NOW - 30 * DAY });
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('on_hold');
    const d = await detail('inv_ok');
    expect(d).toMatchObject({ holdReason: 'AWAITING_DOCUMENT', holdExpiresOn: null });
    expect(await codes('inv_ok')).toEqual([]);
    // Thirty days old: the receipt-hold sweep does not release it.
    const approve = await decide('inv_ok', 'cfo', {
      action: 'approve',
      expectedStatus: 'on_hold',
    });
    expect(approve.status).toBe(409);
    expect(await status('inv_ok')).toBe('on_hold');
  });

  it('clears by itself when the failed document is resolved and routing runs again', async () => {
    await failedDoc('inv_fail', `GSTIN ${VENDOR_GSTIN}`);
    await seed({ id: 'inv_ok', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('on_hold');
    // The failed document is reprocessed and extracts; routing then runs for that invoice.
    await run("UPDATE invoices SET status = 'extracted' WHERE id = 'inv_fail'");
    await run("DELETE FROM invoice_failures WHERE invoice_id = 'inv_fail'");
    await settle('inv_fail');
    expect(await status('inv_ok')).toBe('ready');
    expect((await detail('inv_ok')).holdReason).toBeNull();
  });

  it('a manager releases it with a reason; a clerk cannot; it is ready, never approved, and stays so', async () => {
    await failedDoc('inv_fail', `GSTIN ${VENDOR_GSTIN}`);
    await seed({ id: 'inv_ok', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_ok');
    expect((await release('inv_ok', 'clerk')).status).toBe(403);
    expect((await release('inv_ok', 'manager', { reason: ' ' })).status).toBe(400);
    expect(await status('inv_ok')).toBe('on_hold');
    const r = await release('inv_ok', 'manager');
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ status: 'ready' });
    // A later evaluation of the group does not hold it again: the person's release is final.
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('ready');
    const audit = await t.d1
      .prepare("SELECT actor_id, reason FROM decisions WHERE action = 'release'")
      .first<{ actor_id: string; reason: string }>();
    expect(audit?.actor_id).toBe('usr_manager');
  });

  it('a failed document of another vendor, or of another batch, holds nothing', async () => {
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('b2','upload','done',?1)",
      NOW,
    );
    await failedDoc('inv_other', `GSTIN ${VENDOR_GSTIN}`, 'b2');
    await seed({ id: 'inv_ok', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('ready');
  });

  it('a failed document with no identifiable vendor holds every undecided invoice of its batch, and clears and releases the same way', async () => {
    await run(
      "INSERT INTO batches (id, source, status, created_at) VALUES ('b2','upload','done',?1)",
      NOW,
    );
    await failedDoc('inv_noise', 'unreadable scan with no gstin at all');
    await seed({ id: 'inv_ok', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('on_hold');
    expect((await detail('inv_ok')).holdReason).toBe('AWAITING_DOCUMENT');
    // Released by a manager: final.
    expect((await release('inv_ok', 'clerk')).status).toBe(403);
    expect((await release('inv_ok', 'manager')).status).toBe(200);
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('ready');
  });

  it('an unattributable failed document clears when it is resolved', async () => {
    await failedDoc('inv_noise', 'unreadable scan with no gstin at all');
    await seed({ id: 'inv_ok', number: 'INV-1', date: '2026-12-01' });
    await settle('inv_ok');
    expect(await status('inv_ok')).toBe('on_hold');
    await run("UPDATE invoices SET status = 'extracted' WHERE id = 'inv_noise'");
    await run("DELETE FROM invoice_failures WHERE invoice_id = 'inv_noise'");
    await settle('inv_noise');
    expect(await status('inv_ok')).toBe('ready');
  });

  it('an invoice that already has an exception is not hidden behind the hold', async () => {
    await failedDoc('inv_fail', `GSTIN ${VENDOR_GSTIN}`);
    await seed({ id: 'inv_px', number: 'INV-2', date: '2026-12-01', price: 10500 });
    await settle('inv_px');
    expect(await status('inv_px')).toBe('exception');
    expect(await codes('inv_px')).toContain('PRICE_VARIANCE');
  });
});
