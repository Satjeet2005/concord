import { EXCEPTION_CODES, InvoiceStatus } from '@concord/contracts';
import type { AskResult } from '@concord/core';
import { type ToolSet, tool } from 'ai';
import { and, desc, eq, gte, inArray, like, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { decisions, exceptions, invoices, vendors } from '../db/schema';

/** Integer paise as a rupee string with two decimals, without a float ("118050" -> "1180.50"). */
export const rupees = (paise: number): string =>
  `${paise < 0 ? '-' : ''}${Math.trunc(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, '0')}`;

const MAX_ROWS = 100;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The read-only tools of Ask Concord: a typed query builder with whitelisted filters (vendor,
 * date range, status, code), SELECT only, at most 100 rows. The model never writes SQL. Money is
 * returned as rupee strings and every total is summed here, so the answer never needs arithmetic.
 * Each call gets a result id (`r1`, `r2`, ...) that the answer cites; the results are collected in
 * `results` for the verifier.
 */
export function askTools(
  db: Db,
  scope: { batchId?: string },
): { tools: ToolSet; results: AskResult[] } {
  const results: AskResult[] = [];
  const record = <T extends object>(toolName: string, data: T) => {
    const id = `r${results.length + 1}`;
    const full = { resultId: id, ...data };
    results.push({ id, tool: toolName, data: full });
    return full;
  };
  const batchOf = (given?: string) => scope.batchId ?? given;

  const filters = z.object({
    status: InvoiceStatus.optional(),
    vendorName: z.string().min(1).max(80).optional().describe('part of the vendor name'),
    code: z.enum(EXCEPTION_CODES).optional().describe('an open exception code on the invoice'),
    from: date.optional().describe('earliest invoice date, YYYY-MM-DD'),
    to: date.optional().describe('latest invoice date, YYYY-MM-DD'),
    batchId: z.string().max(80).optional(),
  });
  type Filters = z.infer<typeof filters>;

  async function matching(f: Filters) {
    const conds = [
      ...(f.status ? [eq(invoices.status, f.status)] : []),
      ...(batchOf(f.batchId) ? [eq(invoices.batchId, batchOf(f.batchId) as string)] : []),
      ...(f.from ? [gte(invoices.invoiceDate, f.from)] : []),
      ...(f.to ? [lte(invoices.invoiceDate, f.to)] : []),
      ...(f.vendorName
        ? [sql`${vendors.name} LIKE ${`%${escapeLike(f.vendorName)}%`} ESCAPE '\\'`]
        : []),
      ...(f.code
        ? [
            inArray(
              invoices.id,
              db
                .select({ id: exceptions.invoiceId })
                .from(exceptions)
                .where(and(eq(exceptions.code, f.code), eq(exceptions.status, 'open'))),
            ),
          ]
        : []),
    ];
    const rows = await db
      .select({ inv: invoices, vendor: vendors.name })
      .from(invoices)
      .leftJoin(vendors, eq(vendors.id, invoices.vendorId))
      .where(and(...conds))
      .orderBy(desc(invoices.amountAtRiskPaise), invoices.id)
      .limit(MAX_ROWS + 1);
    return { rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
  }

  const openCodes = async (ids: string[]) => {
    if (ids.length === 0) return new Map<string, string[]>();
    const rows = await db
      .select({ id: exceptions.invoiceId, code: exceptions.code })
      .from(exceptions)
      .where(and(inArray(exceptions.invoiceId, ids), eq(exceptions.status, 'open')));
    const m = new Map<string, string[]>();
    for (const r of rows) m.set(r.id ?? '', [...(m.get(r.id ?? '') ?? []), r.code ?? '']);
    return m;
  };

  const tools = {
    find_invoices: tool({
      description:
        'Invoices matching filters, largest amount at risk first, at most 100. Returns the number found, their total and amount at risk in rupees (already summed), and up to 20 rows.',
      inputSchema: filters,
      execute: async (f) => {
        const { rows, truncated } = await matching(f);
        const codes = await openCodes(rows.map((r) => r.inv.id));
        const total = rows.reduce((n, r) => n + (r.inv.totalPaise ?? 0), 0);
        const risk = rows.reduce((n, r) => n + (r.inv.amountAtRiskPaise ?? 0), 0);
        return record('find_invoices', {
          count: rows.length,
          truncated,
          totalRupees: rupees(total),
          amountAtRiskRupees: rupees(risk),
          rows: rows.slice(0, 20).map((r) => ({
            invoiceId: r.inv.id,
            documentId: r.inv.docId,
            invoiceNumber: r.inv.invoiceNumber,
            vendor: r.vendor,
            invoiceDate: r.inv.invoiceDate,
            status: r.inv.status,
            totalRupees: rupees(r.inv.totalPaise ?? 0),
            amountAtRiskRupees: rupees(r.inv.amountAtRiskPaise ?? 0),
            openExceptionCodes: codes.get(r.inv.id) ?? [],
          })),
        });
      },
    }),

    count_exceptions: tool({
      description:
        'How many exceptions there are per code for the invoices matching the filters (open exceptions only).',
      inputSchema: filters.omit({ code: true }),
      execute: async (f) => {
        const { rows, truncated } = await matching(f);
        const codes = await openCodes(rows.map((r) => r.inv.id));
        const byCode: Record<string, number> = {};
        for (const list of codes.values()) for (const c of list) byCode[c] = (byCode[c] ?? 0) + 1;
        return record('count_exceptions', {
          invoicesConsidered: rows.length,
          truncated,
          total: Object.values(byCode).reduce((a, b) => a + b, 0),
          byCode,
        });
      },
    }),

    summarize_by_vendor: tool({
      description:
        'Per vendor: number of invoices, total and amount at risk in rupees, for the invoices matching the filters. Top 20 vendors by amount at risk.',
      inputSchema: filters.omit({ vendorName: true, code: true }),
      execute: async (f) => {
        const { rows, truncated } = await matching(f);
        const by = new Map<string, { n: number; total: number; risk: number }>();
        for (const r of rows) {
          const k = r.vendor ?? 'Unknown vendor';
          const e = by.get(k) ?? { n: 0, total: 0, risk: 0 };
          e.n++;
          e.total += r.inv.totalPaise ?? 0;
          e.risk += r.inv.amountAtRiskPaise ?? 0;
          by.set(k, e);
        }
        return record('summarize_by_vendor', {
          invoicesConsidered: rows.length,
          truncated,
          vendors: [...by]
            .sort((a, b) => b[1].risk - a[1].risk || a[0].localeCompare(b[0]))
            .slice(0, 20)
            .map(([vendor, e]) => ({
              vendor,
              invoices: e.n,
              totalRupees: rupees(e.total),
              amountAtRiskRupees: rupees(e.risk),
            })),
        });
      },
    }),

    get_invoice: tool({
      description: 'One invoice: header values, its exceptions with ids, and its decisions.',
      inputSchema: z.object({ invoiceId: z.string().min(1).max(80) }),
      execute: async ({ invoiceId }) => {
        const [r] = await db
          .select({ inv: invoices, vendor: vendors.name })
          .from(invoices)
          .leftJoin(vendors, eq(vendors.id, invoices.vendorId))
          .where(eq(invoices.id, invoiceId));
        if (!r || (scope.batchId && r.inv.batchId !== scope.batchId)) {
          return record('get_invoice', { found: false });
        }
        const excs = await db.select().from(exceptions).where(eq(exceptions.invoiceId, invoiceId));
        const decs = await db.select().from(decisions).where(eq(decisions.invoiceId, invoiceId));
        return record('get_invoice', {
          found: true,
          invoiceId: r.inv.id,
          documentId: r.inv.docId,
          invoiceNumber: r.inv.invoiceNumber,
          vendor: r.vendor,
          invoiceDate: r.inv.invoiceDate,
          status: r.inv.status,
          totalRupees: rupees(r.inv.totalPaise ?? 0),
          amountAtRiskRupees: rupees(r.inv.amountAtRiskPaise ?? 0),
          exceptions: excs.map((e) => ({
            exceptionId: e.id,
            code: e.code,
            status: e.status,
            amountAtRiskRupees: rupees(e.amountAtRiskPaise ?? 0),
          })),
          decisions: decs.map((d) => ({ action: d.action, reason: d.reason })),
        });
      },
    }),
  };
  return { tools, results };
}
