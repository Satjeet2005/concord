import { buildSpans, type RawPage, type Span } from '@concord/core';

export interface Difference {
  at: string;
  custom?: unknown;
  reference?: unknown;
}

/**
 * The T-16b oracle: two extractors' pages give the same spans when every page has the same size,
 * the spans have exactly the same text in the same order on the same pages, and every box edge is
 * within 1 point.
 */
export function compareSpans(custom: RawPage[], reference: RawPage[]): Difference[] {
  const a = buildSpans('d', custom);
  const b = buildSpans('d', reference);
  const diffs: Difference[] = [];
  if (a.pages.length !== b.pages.length) {
    return [{ at: 'page count', custom: a.pages.length, reference: b.pages.length }];
  }
  a.pages.forEach((p, i) => {
    const q = b.pages[i];
    if (!q || Math.abs(p.width - q.width) > 1 || Math.abs(p.height - q.height) > 1)
      diffs.push({ at: `page ${i + 1} size`, custom: p, reference: q });
  });
  if (a.spans.length !== b.spans.length)
    diffs.push({ at: 'span count', custom: a.spans.length, reference: b.spans.length });
  const n = Math.min(a.spans.length, b.spans.length);
  for (let i = 0; i < n; i++) {
    const x = a.spans[i] as Span;
    const y = b.spans[i] as Span;
    const off = (['x', 'y', 'w', 'h'] as const).some((k) => Math.abs(x[k] - y[k]) > 1);
    if (x.text !== y.text || x.page !== y.page || off)
      diffs.push({ at: `span ${i + 1}`, custom: x, reference: y });
    if (diffs.length >= 5) break;
  }
  return diffs;
}
