import type { ParsedDocument, RawPage } from '@concord/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeDb } from '../src/db/client';
import { PdfReadError, type PdfTextExtractor } from '../src/parse/extractor';
import { MAX_PAGES, parseBytes, parseDocument, spansKey } from '../src/parse/parse-document';
import { D1BlobStore } from '../src/storage';
import { openDb } from './helpers/d1';

const line = (text: string, top: number) => ({
  str: text,
  transform: [10, 0, 0, 10, 20, 600 - top],
  width: text.length * 5,
  height: 10,
});
const goodPage = (): RawPage => ({
  width: 595,
  height: 600,
  items: [line('Invoice No.: INV81 and some more text', 100), line('GSTIN: 19MUZCD3602I1ZR', 120)],
});
const fake = (pages: RawPage[] | Error, name = 'fake'): PdfTextExtractor => ({
  name,
  extract: async () => {
    if (pages instanceof Error) throw pages;
    return pages;
  },
});
const bytes = new TextEncoder().encode('%PDF-1.4 stand-in');

describe('parseBytes', () => {
  it('returns spans for a page with a text layer', async () => {
    const r = await parseBytes('doc_1', bytes, fake([goodPage()]));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.doc.spans.map((s) => s.text)).toEqual([
        'Invoice No.: INV81 and some more text',
        'GSTIN: 19MUZCD3602I1ZR',
      ]);
    }
  });

  it('fails NO_TEXT_LAYER and names the page when one page has under 20 characters', async () => {
    const empty: RawPage = { width: 595, height: 600, items: [line('scan', 100)] };
    const r = await parseBytes('doc_1', bytes, fake([goodPage(), empty]));
    expect(r).toEqual({
      ok: false,
      reason: 'NO_TEXT_LAYER',
      detail: 'Page 2 has under 20 characters of text.',
      extractor: 'fake',
    });
  });

  it('allows exactly 10 pages and refuses 11 with TOO_MANY_PAGES', async () => {
    const pages = (n: number) => Array.from({ length: n }, goodPage);
    expect((await parseBytes('d', bytes, fake(pages(MAX_PAGES)))).ok).toBe(true);
    const r = await parseBytes('d', bytes, fake(pages(MAX_PAGES + 1)));
    expect(r).toMatchObject({ ok: false, reason: 'TOO_MANY_PAGES' });
  });

  it('turns a PdfReadError into PDF_UNREADABLE and lets any other error through', async () => {
    const r = await parseBytes('d', bytes, fake(new PdfReadError('InvalidPDFException')));
    expect(r).toEqual({
      ok: false,
      reason: 'PDF_UNREADABLE',
      detail: 'InvalidPDFException',
      extractor: 'fake',
    });
    await expect(parseBytes('d', bytes, fake(new Error('boom')))).rejects.toThrow('boom');
  });
});

describe('parseDocument', () => {
  type Opened = Awaited<ReturnType<typeof openDb>>;
  let t: Opened;
  beforeAll(async () => {
    t = await openDb();
  });
  afterAll(async () => {
    await t?.dispose();
  });
  beforeEach(async () => {
    for (const table of ['documents', 'batches', 'blobs']) {
      await t.d1.prepare(`DELETE FROM ${table}`).run();
    }
    await t.d1
      .prepare(
        "INSERT INTO batches (id, source, status, doc_count, created_at) VALUES ('b1','upload','processing',1,1)",
      )
      .run();
    await t.d1
      .prepare(
        "INSERT INTO documents (id, batch_id, filename, sha256, blob_key, created_at) VALUES ('doc_1','b1','a.pdf','h','pdf/doc_1',1)",
      )
      .run();
  });
  const deps = (extractor: PdfTextExtractor, blobs = new D1BlobStore(t.d1)) => ({
    db: makeDb(t.d1),
    blobs,
    extractor,
  });
  const store = async () => {
    const blobs = new D1BlobStore(t.d1);
    await blobs.put('pdf/doc_1', bytes, { kind: 'pdf' });
    return blobs;
  };
  const count = async (table: string) =>
    (await t.d1.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n;

  it('writes spans/{docId}, the page count and returns only keys and counts', async () => {
    const blobs = await store();
    const r = await parseDocument(deps(fake([goodPage(), goodPage()], 'x'), blobs), 'doc_1');
    expect(r).toEqual({
      ok: true,
      docId: 'doc_1',
      spansKey: 'spans/doc_1',
      pages: 2,
      spans: 4,
      tiny: 0,
      extractor: 'x',
    });
    expect(JSON.stringify(r).length).toBeLessThan(300); // a step result, never the spans
    const stored = JSON.parse(
      new TextDecoder().decode((await blobs.get(spansKey('doc_1'))) ?? new Uint8Array()),
    );
    const doc = stored as ParsedDocument;
    expect(doc.docId).toBe('doc_1');
    expect(doc.pages).toHaveLength(2);
    expect(doc.spans.map((s) => s.id)).toEqual([1, 2, 3, 4]);
    expect(Object.keys(doc.spans[0] ?? {}).sort()).toEqual([
      'h',
      'id',
      'page',
      'text',
      'tiny',
      'w',
      'x',
      'y',
    ]);
    const row = await t.d1
      .prepare("SELECT page_count FROM documents WHERE id = 'doc_1'")
      .first<{ page_count: number }>();
    expect(row?.page_count).toBe(2);
  });

  it('is idempotent: a retried step rewrites the same rows', async () => {
    const blobs = await store();
    const a = await parseDocument(deps(fake([goodPage()]), blobs), 'doc_1');
    const blobsAfterFirst = await count('blobs');
    const b = await parseDocument(deps(fake([goodPage()]), blobs), 'doc_1');
    expect(b).toEqual(a);
    expect(await count('blobs')).toBe(blobsAfterFirst);
    expect(await count('documents')).toBe(1);
  });

  it('writes nothing for a document that fails', async () => {
    const blobs = await store();
    const before = await count('blobs');
    const r = await parseDocument(deps(fake([{ width: 1, height: 1, items: [] }]), blobs), 'doc_1');
    expect(r).toMatchObject({ ok: false, reason: 'NO_TEXT_LAYER', docId: 'doc_1' });
    expect(await count('blobs')).toBe(before);
    const row = await t.d1
      .prepare("SELECT page_count FROM documents WHERE id = 'doc_1'")
      .first<{ page_count: number | null }>();
    expect(row?.page_count).toBeNull();
  });

  it('throws (so the step retries) when the document or its file is missing', async () => {
    await expect(parseDocument(deps(fake([goodPage()])), 'doc_nope')).rejects.toThrow(
      /no document/,
    );
    await expect(parseDocument(deps(fake([goodPage()])), 'doc_1')).rejects.toThrow(
      /no file stored/,
    );
  });

  it('logs ids, counts and the extractor, never document text', async () => {
    const blobs = await store();
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => logs.push(a.join(' '));
    try {
      await parseDocument(deps(fake([goodPage()], 'unpdf'), blobs), 'doc_1');
    } finally {
      console.log = orig;
    }
    expect(logs.join('\n')).toContain('extractor unpdf');
    expect(logs.join('\n')).not.toContain('INV81');
    expect(logs.join('\n')).not.toContain('19MUZCD3602I1ZR');
  });
});
