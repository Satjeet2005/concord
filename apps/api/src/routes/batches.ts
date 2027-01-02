import {
  type Batch,
  CreateBatchBody,
  type InvoiceListItem,
  InvoiceListQuery,
  InvoiceStatus,
  MAX_BLOB_BYTES,
  MAX_FILES_PER_BATCH,
} from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { and, count, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  hasCiToken,
  inScope,
  issueVisitorToken,
  requireUser,
  requireUserOrVisitor,
  type UserVars,
} from '../auth';
import { inChunks, makeDb } from '../db/client';
import { detId } from '../db/ids';
import { batches, decisions, documents, exceptions, invoices, vendors } from '../db/schema';
import { sampleIpLimit, takeDailySample } from '../limits';
import { effectiveFields, loadFieldRows } from '../pipeline/fields';
import { sweepHolds } from '../pipeline/steps';
import { problem } from '../problem';
import {
  createSampleDocuments,
  failSampleBatch,
  SAMPLE_PREFIX,
  samplesLoaded,
} from '../sample-batch';
import { sha256HexBytes } from '../security';
import { nextUtcMidnight, SHOWCASE_READ_ONLY, showcaseBatch } from '../showcase';
import { D1BlobStore, readLimited } from '../storage';
import { timing } from '../timing';
import { reviewDeps } from './invoices';

export { SAMPLE_PREFIX };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

const fmt = (n: number) => n.toLocaleString('en-US');

/** A filename from the X-Filename header: no path, no control characters, at most 200 characters. */
export function cleanFilename(raw: string | undefined): string {
  let name = raw ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not percent-encoded: use it as sent.
  }
  // Drop control characters by code point, then keep only the last path segment.
  name = [...name].filter((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f).join('');
  name = name.split(/[\\/]/).pop()?.trim() ?? '';
  return name.slice(0, 200) || 'upload.pdf';
}

/** How a batch's Workflow gets started. Tests use this default; the Worker entry swaps in the BatchAgent. */
export type BatchStarter = (
  env: UserVars['Bindings'],
  batchId: string,
) => Promise<Record<string, number> | undefined>;
let starter: BatchStarter = async (env, batchId) => {
  await env.RECONCILE.create({ id: batchId, params: { batchId, mode: 'full' } });
  return undefined;
};
/** Called once from `src/index.ts`: the batch's BatchAgent starts the Workflow (PRD "Upload flow" step 3). */
export const setBatchStarter = (fn: BatchStarter): void => {
  starter = fn;
};

/**
 * How a sample batch gets its documents and starts, after the request has answered (decision 0050).
 * The default does both inline, which is what the tests see; the Worker entry swaps in the BatchAgent,
 * which does them in the background.
 */
export type SampleStarter = (env: UserVars['Bindings'], batchId: string) => Promise<void>;
/** The inline start, kept so a test can put it back. */
export const defaultSampleStarter: SampleStarter = async (env, batchId) => {
  await createSampleDocuments(env, batchId);
  await startBatch(env, batchId);
};
let sampleStarter: SampleStarter = defaultSampleStarter;
export const setSampleStarter = (fn: SampleStarter): void => {
  sampleStarter = fn;
};

/**
 * Gives a sample (or showcase) batch its documents and starts it after the answer has gone out
 * (decision 0050); a failed start marks the batch `failed`. With no execution context (a test calling
 * the app directly) it finishes before returning.
 */
export async function startInBackground(
  c: { env: UserVars['Bindings']; executionCtx: { waitUntil(p: Promise<unknown>): void } },
  batchId: string,
): Promise<void> {
  const started = sampleStarter(c.env, batchId).catch(async (e) => {
    console.log(
      JSON.stringify({ ev: 'sample_start_failed', batchId, error: String(e).slice(0, 300) }),
    );
    await failSampleBatch(c.env, batchId);
  });
  try {
    c.executionCtx.waitUntil(started);
  } catch {
    await started;
  }
}

/** Moves a batch to `processing` and starts its Workflow. Safe to call twice (decision: idempotent). */
export async function startBatch(
  env: UserVars['Bindings'],
  batchId: string,
): Promise<{ workflowId: string; timings?: Record<string, number> | undefined }> {
  const db = makeDb(env.DB);
  // The Workflow instance id is the batch id, so a second start finds the same instance.
  let timings: Record<string, number> | undefined;
  try {
    timings = await starter(env, batchId);
  } catch (e) {
    if (!/already.*exist|exist.*already|duplicate/i.test(e instanceof Error ? e.message : '')) {
      throw e;
    }
  }
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(documents)
    .where(eq(documents.batchId, batchId));
  await db
    .update(batches)
    .set({ status: 'processing', workflowId: batchId, docCount: n })
    .where(eq(batches.id, batchId));
  return { workflowId: batchId, timings };
}

/** When each sample request reached the Worker, so `Server-Timing` counts the limit middleware too. */
const arrived = new WeakMap<Request, number>();

export const batchRoutes = new Hono<UserVars>()
  .post('/', requireUser, async (c) => {
    const parsed = CreateBatchBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return problem(c, 400, 'VALIDATION_FAILED', 'The batch name must be 1 to 120 characters.');
    }
    const id = await detId('bat', crypto.randomUUID());
    await makeDb(c.env.DB)
      .insert(batches)
      .values({
        id,
        name: parsed.data.name ?? null,
        source: 'upload',
        status: null,
        docCount: 0,
        createdAt: Date.now(),
      });
    return c.json({ batchId: id }, 201);
  })

  .put('/:id/files', requireUser, async (c) => {
    const db = makeDb(c.env.DB);
    const batchId = c.req.param('id');
    const [batch] = await db.select().from(batches).where(eq(batches.id, batchId));
    if (!batch) return problem(c, 404, 'NOT_FOUND', 'No such batch.');
    if (batch.source === 'showcase') return problem(c, 403, 'FORBIDDEN_ROLE', SHOWCASE_READ_ONLY);
    if (batch.status !== null) {
      return problem(
        c,
        409,
        'INVALID_STATE',
        'Files can only be added before the batch is started.',
      );
    }
    const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/pdf') {
      return problem(c, 400, 'VALIDATION_FAILED', 'The Content-Type must be application/pdf.');
    }
    const declared = Number(c.req.header('content-length') ?? Number.NaN);
    const tooLarge = (size: number) =>
      problem(
        c,
        413,
        'PAYLOAD_TOO_LARGE',
        `File is ${fmt(size)} bytes; the limit is ${fmt(MAX_BLOB_BYTES)} bytes.`,
        { size, limit: MAX_BLOB_BYTES },
      );
    if (declared > MAX_BLOB_BYTES) return tooLarge(declared);
    const read = await readLimited(c.req.raw.body, MAX_BLOB_BYTES);
    if ('tooLarge' in read) return tooLarge(read.seen);
    const bytes = read.bytes;
    if (bytes.byteLength < PDF_MAGIC.length || !PDF_MAGIC.every((b, i) => bytes[i] === b)) {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        'The file is not a PDF (it must start with %PDF-).',
      );
    }

    const sha = await sha256HexBytes(bytes);
    const docId = await detId('doc', batchId, sha);
    const [existing] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.batchId, batchId), eq(documents.sha256, sha)));
    if (existing) return c.json({ docId: existing.id, deduped: true }, 201);

    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(documents)
      .where(eq(documents.batchId, batchId));
    if (n >= MAX_FILES_PER_BATCH) {
      return problem(
        c,
        409,
        'INVALID_STATE',
        `A batch holds at most ${MAX_FILES_PER_BATCH} files.`,
      );
    }

    const blobKey = `pdf/${docId}`;
    await new D1BlobStore(c.env.DB).put(blobKey, bytes, { kind: 'pdf' });
    // Upsert on the deterministic id: a retried upload never adds a second row.
    await db
      .insert(documents)
      .values({
        id: docId,
        batchId,
        filename: cleanFilename(c.req.header('x-filename')),
        sha256: sha,
        kind: null,
        blobKey,
        createdAt: Date.now(),
      })
      .onConflictDoNothing();
    return c.json({ docId, deduped: false }, 201);
  })

  .post('/:id/start', requireUser, async (c) => {
    const db = makeDb(c.env.DB);
    const batchId = c.req.param('id');
    const [batch] = await db.select().from(batches).where(eq(batches.id, batchId));
    if (!batch) return problem(c, 404, 'NOT_FOUND', 'No such batch.');
    if (batch.source === 'showcase') return problem(c, 403, 'FORBIDDEN_ROLE', SHOWCASE_READ_ONLY);
    if (batch.status === 'processing') {
      return c.json({ batchId, workflowId: batch.workflowId ?? batchId }, 202);
    }
    if (batch.status !== null) {
      return problem(c, 409, 'INVALID_STATE', `The batch is already ${batch.status}.`);
    }
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(documents)
      .where(eq(documents.batchId, batchId));
    if (n === 0)
      return problem(c, 409, 'INVALID_STATE', 'Upload at least one file before starting.');
    const { workflowId } = await startBatch(c.env, batchId);
    return c.json({ batchId, workflowId }, 202);
  })

  // Public: a demo visitor loads the sample batch with one call (US-01). Limited per IP.
  .post(
    '/sample',
    async (c, next) => {
      arrived.set(c.req.raw, Date.now());
      await next();
    },
    sampleIpLimit,
    async (c) => {
      const t = timing(arrived.get(c.req.raw));
      t.add('limit', Date.now() - (arrived.get(c.req.raw) ?? Date.now()));
      if (!(await t.lap('samples', () => samplesLoaded(c.env)))) {
        return problem(c, 409, 'INVALID_STATE', 'The sample files are not loaded on this server.');
      }
      // The daily cap protects the free-plan write budget from many visitors; only a batch that will
      // start counts. The CI token (the deploy E2E, measurements) draws on its own daily budget and
      // never takes a public slot (decision 0052).
      const internal = await hasCiToken(c);
      const now = Date.now();
      if (!(await t.lap('cap', () => takeDailySample(c.env, { internal, now })))) {
        // The day's cap is used up: say when it resets and where a visitor can look instead.
        const resetsAt = nextUtcMidnight(now);
        const showcase = await showcaseBatch(c.env);
        return problem(
          c,
          429,
          'RATE_LIMITED',
          internal
            ? "Today's internal sample budget is used up; try again after 00:00 UTC."
            : 'The sample batch has reached its daily limit; try again tomorrow.',
          {
            scope: internal ? 'internal-daily' : 'daily',
            resetsAt: new Date(resetsAt).toISOString(),
            ...(showcase ? { showcaseBatchId: showcase.id } : {}),
          },
          { 'retry-after': String(Math.max(1, Math.ceil((resetsAt - now) / 1000))) },
        );
      }
      const batchId = await detId('bat', crypto.randomUUID());
      // The batch row and the token are all the answer needs (decision 0050). The row is already
      // `processing`: its documents and Workflows follow in the background, and Live shows them arrive.
      const [, visitorToken] = await Promise.all([
        t.lap('batch_insert', () =>
          makeDb(c.env.DB).insert(batches).values({
            id: batchId,
            name: 'Sample batch',
            source: 'sample',
            status: 'processing',
            workflowId: batchId,
            docCount: 0,
            createdAt: Date.now(),
          }),
        ),
        t.lap('token', () => issueVisitorToken(c.env, batchId)),
      ]);
      await startInBackground(c, batchId);
      c.header('Server-Timing', t.header());
      return c.json({ batchId, visitorToken }, 202);
    },
  )

  .get('/:id', requireUserOrVisitor, async (c) => {
    const db = makeDb(c.env.DB);
    const id = c.req.param('id');
    if (!inScope(c.get('user'), id)) return problem(c, 404, 'NOT_FOUND', 'No such batch.');
    const [b] = await db.select().from(batches).where(eq(batches.id, id));
    if (!b) return problem(c, 404, 'NOT_FOUND', 'No such batch.');
    const [{ n: docs } = { n: 0 }] = await db
      .select({ n: count() })
      .from(documents)
      .where(eq(documents.batchId, id));
    const perStatus = await db
      .select({ status: invoices.status, n: count() })
      .from(invoices)
      .where(eq(invoices.batchId, id))
      .groupBy(invoices.status);
    const byStatus = Object.fromEntries(
      InvoiceStatus.options.map((s) => [s, 0]),
    ) as Batch['counts']['invoices'];
    for (const r of perStatus) {
      if (InvoiceStatus.safeParse(r.status).success)
        byStatus[r.status as keyof typeof byStatus] = r.n;
    }
    const body: Batch = {
      id: b.id,
      name: b.name,
      // The showcase is a kept sample batch: it reports `sample`, so a client labels it as one (decision 0054).
      source: (b.source === 'showcase' ? 'sample' : b.source) as Batch['source'],
      status: (b.status ?? 'created') as Batch['status'],
      workflowId: b.workflowId,
      createdAt: b.createdAt,
      completedAt: b.completedAt,
      counts: { documents: docs, invoices: byStatus },
    };
    return c.json(body);
  })

  .get('/:id/invoices', requireUserOrVisitor, async (c) => {
    const q = InvoiceListQuery.safeParse(c.req.query());
    if (!q.success)
      return problem(c, 400, 'VALIDATION_FAILED', 'Bad status, sort, cursor or limit.');
    const { status, sort, cursor, limit } = q.data;
    const deps = reviewDeps(c.env);
    const { db } = deps;
    const batchId = c.req.param('id');
    if (!inScope(c.get('user'), batchId)) return problem(c, 404, 'NOT_FOUND', 'No such batch.');
    const [b] = await db.select().from(batches).where(eq(batches.id, batchId));
    if (!b) return problem(c, 404, 'NOT_FOUND', 'No such batch.');
    // Listing the held invoices first routes the ones whose receipt hold has run out (decision 0021).
    if (status === 'on_hold') await sweepHolds(deps, pacificDate(deps.now()), { batchId });

    const desc = sort.startsWith('-');
    const key = sort.replace('-', '') as 'amountAtRisk' | 'updatedAt' | 'total' | 'invoiceDate';
    // Null sort values count as the lowest, so the keyset comparison below is total.
    const expr = {
      amountAtRisk: sql`coalesce(${invoices.amountAtRiskPaise}, 0)`,
      updatedAt: sql`${invoices.updatedAt}`,
      total: sql`coalesce(${invoices.totalPaise}, -1)`,
      invoiceDate: sql`coalesce(${invoices.invoiceDate}, '')`,
    }[key];
    let after: SQL | undefined;
    if (cursor) {
      let parsedCursor = null as [string | number, string] | null;
      try {
        const v = JSON.parse(atob(cursor.replace(/-/g, '+').replace(/_/g, '/')));
        if (Array.isArray(v) && v.length === 2 && typeof v[1] === 'string')
          parsedCursor = v as never;
      } catch {
        // falls through to the 400 below
      }
      if (!parsedCursor) return problem(c, 400, 'VALIDATION_FAILED', 'The cursor is not valid.');
      const [val, id] = parsedCursor;
      after = desc
        ? sql`(${expr} < ${val} OR (${expr} = ${val} AND ${invoices.id} < ${id}))`
        : sql`(${expr} > ${val} OR (${expr} = ${val} AND ${invoices.id} > ${id}))`;
    }
    const rows = await db
      .select({
        inv: invoices,
        filename: documents.filename,
        vendorName: vendors.name,
        sortValue: sql<string | number>`${expr}`,
      })
      .from(invoices)
      .leftJoin(documents, eq(documents.id, invoices.docId))
      .leftJoin(vendors, eq(vendors.id, invoices.vendorId))
      .where(
        and(
          eq(invoices.batchId, batchId),
          ...(status ? [eq(invoices.status, status)] : []),
          ...(after ? [after] : []),
        ),
      )
      .orderBy(desc ? sql`${expr} DESC, ${invoices.id} DESC` : sql`${expr} ASC, ${invoices.id} ASC`)
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const open = page.length
      ? await inChunks(
          page.map((r) => r.inv.id),
          (slice) =>
            db
              .select({ id: exceptions.invoiceId, code: exceptions.code })
              .from(exceptions)
              .where(and(inArray(exceptions.invoiceId, slice), eq(exceptions.status, 'open'))),
        )
      : [];
    const auto = page.length
      ? new Set(
          (
            await inChunks(
              page.map((r) => r.inv.id),
              (slice) =>
                db
                  .select({ id: decisions.invoiceId })
                  .from(decisions)
                  .where(
                    and(
                      inArray(decisions.invoiceId, slice),
                      eq(decisions.actorId, 'system:policy'),
                    ),
                  ),
            )
          ).map((d) => d.id),
        )
      : new Set<string | null>();
    // The printed seller name, as extracted (raw), beside the master vendor name. A person's fix wins.
    const supplier = new Map(
      effectiveFields(
        page.map((r) => r.inv),
        await loadFieldRows(
          db,
          page.map((r) => r.inv.id),
          { field: 'supplierName', lineNo: 0 },
        ),
      ).map((f) => [f.invoiceId, f.valueRaw] as const),
    );
    const items = page.map((r) => ({
      id: r.inv.id,
      docId: r.inv.docId ?? '',
      filename: r.filename ?? '',
      invoiceNumber: r.inv.invoiceNumber,
      vendorName: r.vendorName,
      supplierName: supplier.get(r.inv.id) ?? null,
      invoiceDate: r.inv.invoiceDate,
      totalPaise: r.inv.totalPaise,
      status: r.inv.status as InvoiceListItem['status'],
      amountAtRiskPaise: r.inv.amountAtRiskPaise ?? 0,
      exceptionCodes: [
        ...new Set(open.filter((e) => e.id === r.inv.id).map((e) => e.code ?? '')),
      ].sort(),
      requiredRole: (r.inv.requiredRole as InvoiceListItem['requiredRole']) ?? null,
      autoApproved: r.inv.status === 'approved' && auto.has(r.inv.id),
      updatedAt: r.inv.updatedAt,
    }));
    const last = page.at(-1);
    const nextCursor =
      rows.length > limit && last
        ? btoa(JSON.stringify([last.sortValue, last.inv.id]))
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
        : null;
    return c.json({ items, nextCursor });
  });
