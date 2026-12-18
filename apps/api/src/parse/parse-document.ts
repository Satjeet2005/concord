import { buildSpans, noTextLayerPages, type ParsedDocument } from '@concord/core';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { documents } from '../db/schema';
import type { BlobStore } from '../storage';
import { PdfReadError, type PdfTextExtractor } from './extractor';

/** PRD "Security": an upload has at most 10 pages. */
export const MAX_PAGES = 10;

export type ParseFailureReason = 'NO_TEXT_LAYER' | 'TOO_MANY_PAGES' | 'PDF_UNREADABLE';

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
  { ok: true; doc: ParsedDocument } | { ok: false; reason: ParseFailureReason; detail: string }
> {
  let pages: Awaited<ReturnType<PdfTextExtractor['extract']>>;
  try {
    pages = await extractor.extract(bytes);
  } catch (e) {
    if (e instanceof PdfReadError) {
      return { ok: false, reason: 'PDF_UNREADABLE', detail: e.message };
    }
    throw e;
  }
  if (pages.length > MAX_PAGES) {
    return {
      ok: false,
      reason: 'TOO_MANY_PAGES',
      detail: `${pages.length} pages; the limit is ${MAX_PAGES}.`,
    };
  }
  const doc = buildSpans(docId, pages);
  const empty = noTextLayerPages(doc);
  if (empty.length > 0) {
    return {
      ok: false,
      reason: 'NO_TEXT_LAYER',
      detail: `Page ${empty.join(', ')} has under 20 characters of text.`,
    };
  }
  return { ok: true, doc };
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
    console.log(`parse ${docId}: failed ${res.reason} (extractor ${extractor.name})`);
    return { ok: false, docId, reason: res.reason, detail: res.detail, extractor: extractor.name };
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
    `parse ${docId}: ${res.doc.spans.length} spans, ${tiny} tiny, ${res.doc.pages.length} pages (extractor ${extractor.name})`,
  );
  return {
    ok: true,
    docId,
    spansKey: spansKey(docId),
    pages: res.doc.pages.length,
    spans: res.doc.spans.length,
    tiny,
    extractor: extractor.name,
  };
}
