import type { MastersCounts, MastersImport } from '@concord/contracts';
import { getTableColumns, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { type Db, MAX_PARAMS } from '../db/client';
import { grnLines, grns, poLines, purchaseOrders, vendors } from '../db/schema';
import { hashBankAccount } from '../security';

/**
 * Statements one import may run. Workers Free allows 50 D1 queries per invocation (flag F3), so
 * leave headroom. Bigger loads are split across requests by `scripts/import-masters.ts`.
 */
export const MAX_IMPORT_STATEMENTS = 40;

export class ImportTooLargeError extends Error {
  readonly code = 'PAYLOAD_TOO_LARGE';
  constructor(readonly statements: number) {
    super(
      `This import needs ${statements} database statements; the limit is ${MAX_IMPORT_STATEMENTS}. ` +
        'Send fewer rows per request.',
    );
    this.name = 'ImportTooLargeError';
  }
}

/** `excluded.<column>` for every column but the id, so a repeat import overwrites with the new values. */
function overwrite(table: SQLiteTable): Record<string, ReturnType<typeof sql>> {
  const set: Record<string, ReturnType<typeof sql>> = {};
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    if (key !== 'id') set[key] = sql`excluded.${sql.identifier(col.name)}`;
  }
  return set;
}

function chunks<T>(rows: T[], columns: number): T[][] {
  const size = Math.max(1, Math.floor(MAX_PARAMS / columns));
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Upsert vendors, POs and GRNs in one atomic batch, parents first. Bank accounts are hashed with
 * the pepper and the plain number is dropped here. Re-running the same import changes nothing.
 */
export async function importMasters(
  db: Db,
  input: MastersImport,
  pepper: string,
): Promise<MastersCounts> {
  const vendorRows = await Promise.all(
    input.vendors.map(async (v) => ({
      id: v.id,
      name: v.name,
      gstin: v.gstin,
      stateCode: v.state_code,
      pan: v.pan,
      bankAccountHash: await hashBankAccount(pepper, v.bank_account),
      bankIfsc: v.bank_ifsc,
    })),
  );
  const poRows = input.purchase_orders.map((p) => ({
    id: p.id,
    poNumber: p.po_number,
    vendorId: p.vendor_id,
    buyerGstin: p.buyer_gstin,
    poDate: p.po_date,
    totalPaise: p.total_paise,
  }));
  const poLineRows = input.purchase_orders.flatMap((p) =>
    p.lines.map((l) => ({
      id: l.id,
      poId: p.id,
      lineNo: l.line_no,
      sku: l.sku,
      hsn: l.hsn,
      description: l.description,
      uom: l.uom,
      packSizeMilli: l.pack_size_milli,
      qtyMilli: l.qty_milli,
      unitPricePaise: l.unit_price_paise,
      gstRateBp: l.gst_rate_bp,
    })),
  );
  const grnRows = input.grns.map((g) => ({
    id: g.id,
    grnNumber: g.grn_number,
    poId: g.po_id,
    receivedDate: g.received_date,
  }));
  const grnLineRows = input.grns.flatMap((g) =>
    g.lines.map((l) => ({
      id: l.id,
      grnId: g.id,
      poLineId: l.po_line_id,
      qtyReceivedMilli: l.qty_received_milli,
      qtyRejectedMilli: l.qty_rejected_milli,
    })),
  );

  const statements = [
    ...chunks(vendorRows, 7).map((c) =>
      db
        .insert(vendors)
        .values(c)
        .onConflictDoUpdate({ target: vendors.id, set: overwrite(vendors) }),
    ),
    ...chunks(poRows, 6).map((c) =>
      db
        .insert(purchaseOrders)
        .values(c)
        .onConflictDoUpdate({ target: purchaseOrders.id, set: overwrite(purchaseOrders) }),
    ),
    ...chunks(poLineRows, 11).map((c) =>
      db
        .insert(poLines)
        .values(c)
        .onConflictDoUpdate({ target: poLines.id, set: overwrite(poLines) }),
    ),
    ...chunks(grnRows, 4).map((c) =>
      db
        .insert(grns)
        .values(c)
        .onConflictDoUpdate({ target: grns.id, set: overwrite(grns) }),
    ),
    ...chunks(grnLineRows, 5).map((c) =>
      db
        .insert(grnLines)
        .values(c)
        .onConflictDoUpdate({ target: grnLines.id, set: overwrite(grnLines) }),
    ),
  ];
  if (statements.length > MAX_IMPORT_STATEMENTS) throw new ImportTooLargeError(statements.length);
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);

  return {
    vendors: vendorRows.length,
    purchaseOrders: poRows.length,
    poLines: poLineRows.length,
    grns: grnRows.length,
    grnLines: grnLineRows.length,
  };
}

/** Rows now in the master tables, in one query. */
export async function masterCounts(db: Db): Promise<MastersCounts> {
  const row = await db.get<{
    vendors: number;
    purchaseOrders: number;
    poLines: number;
    grns: number;
    grnLines: number;
  }>(sql`SELECT
    (SELECT COUNT(*) FROM vendors) AS vendors,
    (SELECT COUNT(*) FROM purchase_orders) AS purchaseOrders,
    (SELECT COUNT(*) FROM po_lines) AS poLines,
    (SELECT COUNT(*) FROM grns) AS grns,
    (SELECT COUNT(*) FROM grn_lines) AS grnLines`);
  return row ?? { vendors: 0, purchaseOrders: 0, poLines: 0, grns: 0, grnLines: 0 };
}
