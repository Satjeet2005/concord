import { ModelsConfig, PricesConfig } from '@concord/contracts';
import { buildSpans, type ParsedDocument, type RawPage } from '@concord/core';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import models from '../config/models.default.json';
import prices from '../config/prices.default.json';
import { extractInvoice } from '../src/extract/extract-invoice';
import type { LlmDeps } from '../src/llm/call';
import { memorySink } from '../src/llm/sinks';

const H = 600;
const item = (str: string, x: number, top: number) => ({
  str,
  transform: [10, 0, 0, 10, x, H - top],
  width: str.length * 5,
  height: 10,
});
const grid = (rows: string[][]): ParsedDocument => {
  const page: RawPage = {
    width: 800,
    height: H,
    items: rows.flatMap((cells, r) => cells.map((c, i) => item(c, 20 + i * 200, 50 + r * 20))),
  };
  return buildSpans('doc_1', [page]);
};

// Span ids by reading order: 1 INVOICE No, 2 INV-77, 3 Date, 4 05/09/2026, 5 Total, 6 1,180.00,
// 7 CGST, 8 90.00 (header row), then an HSN table: 9 1234, 10 500.00, 11 18%, 12 45.00, 13 45.00, 14 0.00
const doc = grid([
  ['Invoice No', 'INV-77'],
  ['Date', '05/09/2026'],
  ['Total', '1,180.00'],
  ['HSN', 'Taxable', 'Rate', 'CGST', 'SGST', 'IGST'],
  ['1234', '500.00', '18%', '45.00', '45.00', '0.00'],
]);
const idOf = (text: string) => {
  const s = doc.spans.find((x) => x.text === text);
  if (!s) throw new Error(`no span ${text}`);
  return s.id;
};

/** A flat entry (decision 0027): f field, l line (0 header), v value, s span ids, c confidence. */
const en = (f: string, l: number, v: string, s: number[] = [], c = 0.99) => ({ f, l, v, s, c });
const answer = (...entries: ReturnType<typeof en>[]) => ({ entries });
const reply = (obj: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(obj) }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage: {
    inputTokens: { total: 800, noCache: 800, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 300, text: 300, reasoning: undefined },
  },
  warnings: [],
});

function harness(...replies: unknown[]) {
  const prompts: string[] = [];
  const formats: unknown[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      formats.push(options.responseFormat);
      return reply(replies[Math.min(n++, replies.length - 1)]);
    },
  });
  const sink = memorySink();
  const deps: LlmDeps = {
    models: ModelsConfig.parse(models),
    prices: PricesConfig.parse(prices),
    resolve: (k) => (k === 'gemini-3.5-flash-lite' ? { model } : null),
    sink,
    now: () => Date.UTC(2026, 11, 18, 12),
    sleep: async () => {},
    random: () => 0,
  };
  return { deps, sink, prompts, formats };
}
const opts = {
  contentId: 'sha256:abc',
  stepKey: 'extract:doc_1',
  policy: { taxRoundingPaise: 100 },
};
const field = (r: Awaited<ReturnType<typeof extractInvoice>>, key: string) => {
  const f = r.fields.find((x) => x.key === key);
  if (!f) throw new Error(`no field ${key}`);
  return f;
};

describe('extractInvoice', () => {
  it('grounds a correct extraction with one call and no repair', async () => {
    const h = harness(
      answer(
        en('invoiceNumber', 0, 'INV-77', [idOf('INV-77')]),
        en('invoiceDate', 0, '05/09/2026', [idOf('05/09/2026')]),
        en('grandTotal', 0, '1,180.00', [idOf('1,180.00')]),
      ),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats).toMatchObject({
      calls: 1,
      failedBeforeRepair: [],
      repaired: 0,
      entryIssues: [],
    });
    expect(field(r, 'header.invoiceNumber')).toMatchObject({ norm: 'INV77', grounded: true });
    expect(field(r, 'header.invoiceDate').norm).toBe('2026-09-05');
    expect(field(r, 'header.grandTotal').norm).toBe(118000);
    expect(field(r, 'header.poNumber')).toMatchObject({ norm: null, grounded: true });
    expect(h.sink.rows).toHaveLength(1);
    expect(h.sink.rows[0]?.promptVersion).toBe('extract.invoice@v2');
  });

  it('sends the provider a flat schema: no nesting, bounds, nullable unions or long names', async () => {
    const h = harness(answer());
    await extractInvoice(h.deps, doc, opts);
    const text = JSON.stringify(h.formats[0]);
    expect(text).not.toMatch(/"(maxItems|minItems|minimum|maximum|anyOf|nullable)"/);
    expect(text).not.toContain('invoiceNumber');
    expect(JSON.stringify(h.formats[0]).length).toBeLessThan(900);
  });

  it('wraps the document in a delimited data block with the content id, not the batch doc id', async () => {
    const h = harness(answer());
    await extractInvoice(h.deps, doc, opts);
    const p = h.prompts[0] ?? '';
    expect(p).toContain('<document id=\\"sha256:abc\\">');
    expect(p).toContain('</document>');
    expect(p).not.toContain('doc_1');
    expect(p).toContain('#2 INV-77');
  });

  it('repairs a field whose value is not in its cited span, with a second call', async () => {
    const h = harness(
      answer(
        en('invoiceNumber', 0, 'INV-99', [idOf('INV-77')]),
        en('grandTotal', 0, '1,180.00', [idOf('1,180.00')]),
      ),
      answer(en('invoiceNumber', 0, 'INV-77', [idOf('INV-77')], 0.95)),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats).toMatchObject({
      calls: 2,
      returned: 2,
      groundedFirstPass: 1,
      failedBeforeRepair: ['header.invoiceNumber'],
      repaired: 1,
      stillFailed: [],
    });
    expect(field(r, 'header.invoiceNumber')).toMatchObject({ norm: 'INV77', grounded: true });
    expect(h.sink.rows.map((x) => x.promptVersion)).toEqual([
      'extract.invoice@v2',
      'extract.repair@v2',
    ]);
    expect(h.prompts[1]).toContain('invoiceNumber');
  });

  it('makes at most one repair call; a field still wrong stays a critical failure', async () => {
    const h = harness(
      answer(en('invoiceNumber', 0, 'INV-99', [idOf('INV-77')])),
      answer(en('invoiceNumber', 0, 'INV-98', [idOf('INV-77')], 0.9)),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats.calls).toBe(2);
    expect(r.stats.stillFailed).toEqual(['header.invoiceNumber']);
    expect(r.stats.repaired).toBe(0);
    expect(field(r, 'header.invoiceNumber')).toMatchObject({ grounded: false, critical: true });
  });

  it('ignores a repair entry for a field that was not asked for', async () => {
    const h = harness(
      answer(
        en('invoiceNumber', 0, 'INV-99', [idOf('INV-77')]),
        en('grandTotal', 0, '1,180.00', [idOf('1,180.00')]),
      ),
      answer(
        en('invoiceNumber', 0, 'INV-77', [idOf('INV-77')], 0.9),
        en('grandTotal', 0, '9,999.00', [idOf('1,180.00')], 0.9),
      ),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(field(r, 'header.grandTotal').norm).toBe(118000);
  });

  it('nulls a failed non-critical field after repair', async () => {
    const h = harness(
      answer(en('supplierName', 0, 'Acme Traders', [idOf('INV-77')])),
      answer(en('supplierName', 0, 'Acme Traders', [idOf('INV-77')], 0.9)),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(field(r, 'header.supplierName')).toMatchObject({
      norm: null,
      dropped: true,
      grounded: true,
    });
  });

  it('derives absent tax totals from grounded HSN rows and marks them derived', async () => {
    const h = harness(
      answer(
        en('hsn.hsn', 1, '1234', [idOf('1234')]),
        en('hsn.taxable', 1, '500.00', [idOf('500.00')]),
        en('hsn.rate', 1, '18%', [idOf('18%')]),
        en('hsn.cgst', 1, '45.00', [idOf('45.00')]),
      ),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats.calls).toBe(1);
    expect(field(r, 'header.cgstTotal')).toMatchObject({
      norm: 4500,
      derived: true,
      grounded: true,
    });
  });

  it('sends a duplicated entry to repair, drops both copies, and uses the repaired value', async () => {
    const h = harness(
      answer(
        en('invoiceNumber', 0, 'INV-77', [idOf('INV-77')]),
        en('invoiceNumber', 0, 'INV-78', [idOf('INV-77')]),
        en('grandTotal', 0, '1,180.00', [idOf('1,180.00')]),
      ),
      answer(en('invoiceNumber', 0, 'INV-77', [idOf('INV-77')], 0.97)),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats.entryIssues).toHaveLength(1);
    expect(r.stats.entryIssues[0]).toContain('DUPLICATE');
    expect(r.stats).toMatchObject({
      calls: 2,
      failedBeforeRepair: ['header.invoiceNumber'],
      repaired: 1,
    });
    expect(field(r, 'header.invoiceNumber')).toMatchObject({ norm: 'INV77', grounded: true });
    expect(h.prompts[1]).toContain('DUPLICATE');
  });

  it('counts a duplicated field the repair does not answer as still failed', async () => {
    const h = harness(
      answer(en('invoiceNumber', 0, 'A', [1]), en('invoiceNumber', 0, 'B', [1])),
      answer(),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats.stillFailed).toEqual(['header.invoiceNumber']);
    expect(r.stats.repaired).toBe(0);
  });

  it('ignores an unknown field name without a repair call, and reports it', async () => {
    const h = harness(
      answer(
        en('invoiceNo', 0, 'INV-77', [idOf('INV-77')]),
        en('invoiceNumber', 0, 'INV-77', [idOf('INV-77')]),
      ),
    );
    const r = await extractInvoice(h.deps, doc, opts);
    expect(r.stats.calls).toBe(1);
    expect(r.stats.entryIssues).toEqual([expect.stringContaining('UNKNOWN_FIELD')]);
    expect(field(r, 'header.invoiceNumber').grounded).toBe(true);
  });

  it('does not accept an answer that is not a list of entries', async () => {
    const h = harness({ invoiceNumber: 'INV-77' });
    await expect(extractInvoice(h.deps, doc, opts)).rejects.toThrow();
  });
});
