import { buildSpans, noTextLayerPages, type ParsedDocument } from '@concord/core';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { documents } from '../db/schema';
import type { BlobStore } from '../storage';
import { PdfReadError, type PdfTextExtractor } from './extractor';

/** PRD "Security": an upload has at most 10 pages. */
export const MAX_PAGES = 10;

export type ParseFailureReason =
  'NO_TEXT_LAYER' | 'TOO_MANY_PAGES' | 'PDF_UNREADABLE' | 'PARSE_CPU_LIMIT';

/**
 * workerd reports "Worker exceeded CPU time limit." when a request or Workflow step runs over. The
 * isolate is normally cut off before any catch runs; the Workflow's step-failure handler (T-18) uses
 * the same test on the step error, so both paths give the invoice the same reason.
 */
export const isCpuLimitError = (e: unknown): boolean =>
  e instanceof Error && /exceeded.{0,20}CPU|CPU time limit/i.test(e.message);

/** What a Workflow step returns: keys and counts only, never the spans (a step result is capped at 1 MiB). */
export type ParseResult =
  | {
      ok: true;
      docId: string;
      spansKey: string;
      pages: number;
      spans: number;
      tiny: number;
      extractor: string;
    }
  | { ok: false; docId: string; reason: ParseFailureReason; detail: string; extractor: string };

export const spansKey = (docId: string): string => `spans/${docId}`;

/** Pure: bytes to spans, or the reason this document cannot be read. No storage, no logging. */
export async function parseBytes(
  docId: string,
  bytes: Uint8Array,
  extractor: PdfTextExtractor,
): Promise<
  | { ok: true; doc: ParsedDocument; extractor: string }
  | { ok: false; reason: ParseFailureReason; detail: string; extractor: string }
> {
  let pages: Awaited<ReturnType<PdfTextExtractor['extract']>>;
  let served = extractor.name;
  try {
    if (extractor.extractNamed) {
      const r = await extractor.extractNamed(bytes);
      pages = r.pages;
      served = r.extractor;
    } else pages = await extractor.extract(bytes);
  } catch (e) {
    // a chain says which of its extractors the file ended on
    const by = (e as { servedBy?: unknown } | null)?.servedBy;
    if (typeof by === 'string') served = by;
    if (e instanceof PdfReadError) {
      return { ok: false, reason: 'PDF_UNREADABLE', detail: e.message, extractor: served };
    }
    if (isCpuLimitError(e)) {
      return {
        ok: false,
        reason: 'PARSE_CPU_LIMIT',
        detail: 'The parse step ran over the CPU limit.',
        extractor: served,
      };
    }
    throw e;
  }
  if (pages.length > MAX_PAGES) {
    return {
      ok: false,
      reason: 'TOO_MANY_PAGES',
      detail: `${pages.length} pages; the limit is ${MAX_PAGES}.`,
      extractor: served,
    };
  }
  const doc = buildSpans(docId, pages);
  const empty = noTextLayerPages(doc);
  if (empty.length > 0) {
    return {
      ok: false,
      reason: 'NO_TEXT_LAYER',
      detail: `Page ${empty.join(', ')} has under 20 characters of text.`,
      extractor: served,
    };
  }
  return { ok: true, doc, extractor: served };
}

/**
 * The `parse:{docId}` step. Reads `pdf/{docId}`, writes `spans/{docId}` and the page count. Both
 * writes are upserts on a fixed key, so a retried step rewrites the same rows (decision: every
 * pipeline write is idempotent). Logs ids, counts and the extractor's name, never text.
 */
export async function parseDocument(
  deps: { db: Db; blobs: BlobStore; extractor: PdfTextExtractor },
  docId: string,
): Promise<ParseResult> {
  const { db, blobs, extractor } = deps;
  const [row] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!row) throw new Error(`parse: no document ${docId}`);
  const bytes = await blobs.get(row.blobKey);
  if (!bytes) throw new Error(`parse: no file stored under ${row.blobKey}`);

  const res = await parseBytes(docId, bytes, extractor);
  if (!res.ok) {
    console.log(`parse ${docId}: failed ${res.reason} (extractor ${res.extractor})`);
    return { ok: false, docId, reason: res.reason, detail: res.detail, extractor: res.extractor };
  }
  await blobs.put(spansKey(docId), new TextEncoder().encode(JSON.stringify(res.doc)), {
    kind: 'spans',
  });
  await db
    .update(documents)
    .set({ pageCount: res.doc.pages.length })
    .where(eq(documents.id, docId));
  const tiny = res.doc.spans.filter((s) => s.tiny).length;
  console.log(
    `parse ${docId}: ${res.doc.spans.length} spans, ${tiny} tiny, ${res.doc.pages.length} pages (extractor ${res.extractor})`,
  );
  return {
    ok: true,
    docId,
    spansKey: spansKey(docId),
    pages: res.doc.pages.length,
    spans: res.doc.spans.length,
    tiny,
    extractor: res.extractor,
  };
}
