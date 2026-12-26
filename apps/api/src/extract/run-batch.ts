import type { ParsedDocument } from '@concord/core';
import type { APICallError } from 'ai';
import { isFatalProviderError, type LlmDeps, QuotaExhaustedError } from '../llm/call';
import type { PdfTextExtractor } from '../parse/extractor';
import { parseBytes } from '../parse/parse-document';
import { type InvoiceLabel, type InvoiceResult, resultOf } from './accuracy';
import { extractInvoice } from './extract-invoice';

export interface BatchItem {
  caseId: string;
  docFile: string;
  layout: string;
  injections: string[];
  label: InvoiceLabel;
  bytes: Uint8Array;
  /** Stable content id shown to the model (a content hash prefix). */
  contentId: string;
  /** The vendor master holds a bank account for this invoice's vendor (payee fields become critical). */
  vendorHasBank?: boolean;
}

export interface BatchOutcome {
  results: InvoiceResult[];
  /** Invoices that could not be scored (parse failure, model output that does not validate). */
  failures: Array<{ id: string; why: string }>;
  /** A quota or budget limit ended the run early. */
  stopped: string | null;
  /** The provider refused a request itself (4xx other than 429): the run stopped at once. */
  fatal: { id: string; status: number; message: string; body: string } | null;
}

/**
 * Parse and extract each item in turn. A quota limit ends the run cleanly. A provider 4xx (a schema
 * it cannot serve, a bad key or model id) would repeat for every document, so it ends the run
 * after that one request, with the error. Anything else fails that invoice and goes on.
 */
export async function runExtractBatch(o: {
  items: readonly BatchItem[];
  deps: LlmDeps;
  extractor: PdfTextExtractor;
  policy: { taxRoundingPaise: number };
  /** Called with the parsed document before its extraction (the oracle needs it). */
  onParsed?: (item: BatchItem, doc: ParsedDocument) => void;
  onProgress?: (done: number, total: number) => void;
}): Promise<BatchOutcome> {
  const out: BatchOutcome = { results: [], failures: [], stopped: null, fatal: null };
  let done = 0;
  for (const it of o.items) {
    const id = `${it.caseId}/${it.docFile}`;
    const parsed = await parseBytes(id, it.bytes, o.extractor);
    if (!parsed.ok) {
      out.failures.push({ id, why: `parse ${parsed.reason}` });
    } else {
      o.onParsed?.(it, parsed.doc);
      try {
        const ex = await extractInvoice(o.deps, parsed.doc, {
          contentId: it.contentId,
          stepKey: `eval:${id}`,
          policy:
            it.vendorHasBank === undefined
              ? o.policy
              : { ...o.policy, vendorHasBank: it.vendorHasBank },
        });
        out.results.push(
          resultOf(
            {
              caseId: it.caseId,
              docFile: it.docFile,
              layout: it.layout,
              injections: it.injections,
            },
            it.label,
            ex,
          ),
        );
      } catch (e) {
        if (e instanceof QuotaExhaustedError) {
          out.stopped = e.detail;
          return out;
        }
        if (isFatalProviderError(e)) {
          const err = e as APICallError;
          out.fatal = {
            id,
            status: err.statusCode ?? 0,
            message: err.message,
            body: String(err.responseBody ?? '').slice(0, 800),
          };
          return out;
        }
        out.failures.push({ id, why: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
    o.onProgress?.(++done, o.items.length);
  }
  return out;
}
