import type { PdfTextExtractor } from '../parse/extractor';
import { parseBytes } from '../parse/parse-document';
import { type InvoiceResult, resultOf } from './accuracy';
import { type RawAnswers, rescoreInvoice } from './extract-invoice';
import type { BatchItem, BatchOutcome } from './run-batch';

/** A result as an earlier report stored it. Reports from before T-17b have no `raw`. */
export type StoredResult = Omit<InvoiceResult, 'raw' | 'extracted'> & { raw?: RawAnswers };

/**
 * Grounding, repair accounting, policy and scoring again, from the answers a report stored. No
 * provider request: the documents are parsed again and the stored model output is replayed. The
 * repair call is replayed only for what it answered; a field that now fails and was never sent to
 * repair stays failed (that is the safe direction: it can only make FIELD_UNVERIFIED more likely).
 */
export async function rescoreBatch(o: {
  prior: readonly StoredResult[];
  items: readonly BatchItem[];
  extractor: PdfTextExtractor;
  policy: { taxRoundingPaise: number };
}): Promise<BatchOutcome> {
  const out: BatchOutcome = { results: [], failures: [], stopped: null, fatal: null };
  const byId = new Map(o.prior.map((r) => [`${r.caseId}/${r.docFile}`, r]));
  for (const it of o.items) {
    const id = `${it.caseId}/${it.docFile}`;
    const prior = byId.get(id);
    if (!prior) {
      out.failures.push({ id, why: 'not in the stored report' });
      continue;
    }
    if (!prior.raw) {
      out.failures.push({ id, why: 'the report stored no model output (run it again once)' });
      continue;
    }
    const parsed = await parseBytes(id, it.bytes, o.extractor);
    if (!parsed.ok) {
      out.failures.push({ id, why: `parse ${parsed.reason}` });
      continue;
    }
    const policy =
      it.vendorHasBank === undefined ? o.policy : { ...o.policy, vendorHasBank: it.vendorHasBank };
    const ex = await rescoreInvoice(parsed.doc, policy, prior.raw);
    out.results.push(
      resultOf(
        { caseId: it.caseId, docFile: it.docFile, layout: it.layout, injections: it.injections },
        it.label,
        ex,
      ),
    );
  }
  return out;
}
