import {
  type InvoiceExtraction,
  InvoiceExtraction as InvoiceExtractionSchema,
  RepairOutput,
} from '@concord/contracts';
import {
  applyRepair,
  type ExtractionIn,
  type FinishPolicy,
  failedFields,
  finishExtraction,
  formatSpanLines,
  type GroundedField,
  groundExtraction,
  type ParsedDocument,
} from '@concord/core';
import { callLlm, type LlmDeps, type LlmResult } from '../llm';
import { PROMPTS, promptVersion } from '../prompts';

/** Document text goes in a delimited block; the prompt says everything inside is data. */
const documentBlock = (id: string, text: string): string =>
  `<document id="${id}">\n${text}\n</document>`;

export interface ExtractStats {
  /** Non-null values the model returned on the first pass, and how many of them grounded. */
  returned: number;
  groundedFirstPass: number;
  /** Keys of the fields that failed grounding on the first pass. */
  failedBeforeRepair: string[];
  /** Of those, how many grounded after the repair call. */
  repaired: number;
  stillFailed: string[];
  /** Requests the extraction made (1, or 2 with a repair). */
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheHits: number;
}

export interface ExtractResult {
  fields: GroundedField[];
  stats: ExtractStats;
}

export interface ExtractOptions {
  /** `taxRoundingPaise` from the AP policy (the implied-rate tolerance). */
  policy: FinishPolicy;
  /**
   * Stable id shown to the model: the content sha256 prefix, so the same file in two batches gives
   * the same prompt and hits the gateway cache (T-18).
   */
  contentId: string;
  /** Workflow step key prefix, e.g. `extract:{docId}`; the call id is deterministic from it. */
  stepKey: string;
  batchId?: string;
  invoiceId?: string;
}

/** Spans cited by the failed fields, plus every id the model used, so the repair prompt is short. */
const repairContext = (doc: ParsedDocument, failed: GroundedField[]): string => {
  const ids = failed.flatMap((f) => f.spanIds);
  return formatSpanLines(doc, ids.length > 0 ? { aroundSpanIds: ids, radius: 3 } : {});
};

/**
 * One extraction call, grounding, at most one repair call, then the policy (derive totals, drop or
 * flag failed fields). The model only reads: every value is checked against the cited spans by
 * `packages/core`.
 */
export async function extractInvoice(
  deps: LlmDeps,
  doc: ParsedDocument,
  opts: ExtractOptions,
): Promise<ExtractResult> {
  const text = formatSpanLines(doc);
  const base = {
    purpose: 'extract' as const,
    ...(opts.batchId ? { batchId: opts.batchId } : {}),
    ...(opts.invoiceId ? { invoiceId: opts.invoiceId } : {}),
  };
  const stats: ExtractStats = {
    returned: 0,
    groundedFirstPass: 0,
    failedBeforeRepair: [],
    repaired: 0,
    stillFailed: [],
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheHits: 0,
  };
  const tally = (r: LlmResult<unknown>) => {
    stats.calls++;
    stats.inputTokens += r.inputTokens;
    stats.outputTokens += r.outputTokens;
    if (r.cacheHit) stats.cacheHits++;
  };

  const first = await callLlm(deps, {
    ...base,
    promptVersion: promptVersion('extract.invoice@v1'),
    system: PROMPTS['extract.invoice@v1'],
    prompt: documentBlock(opts.contentId, text),
    schema: InvoiceExtractionSchema,
    stepKey: `${opts.stepKey}:extract`,
  });
  tally(first);
  let ext: ExtractionIn = first.output as InvoiceExtraction;
  let fields = groundExtraction(ext, doc);

  const nonNull = fields.filter((f) => f.raw !== null);
  stats.returned = nonNull.length;
  stats.groundedFirstPass = nonNull.filter((f) => f.grounded).length;
  const failed = failedFields(fields);
  stats.failedBeforeRepair = failed.map((f) => f.key);
  if (failed.length > 0) {
    const listing = failed
      .map(
        (f) =>
          `- ${f.key}: you returned ${JSON.stringify(f.raw)} citing ${JSON.stringify(f.spanIds)} (${f.reason})`,
      )
      .join('\n');
    const repair = await callLlm(deps, {
      ...base,
      promptVersion: promptVersion('extract.repair@v1'),
      system: PROMPTS['extract.repair@v1'],
      prompt: `Fields to correct:\n${listing}\n\n${documentBlock(opts.contentId, repairContext(doc, failed))}`,
      schema: RepairOutput,
      stepKey: `${opts.stepKey}:repair`,
    });
    tally(repair);
    const requested = failed.map((f) => f.key);
    ext = applyRepair(ext, requested, repair.output.fields);
    fields = groundExtraction(ext, doc);
    const still = new Set(failedFields(fields).map((f) => f.key));
    stats.stillFailed = requested.filter((k) => still.has(k));
    stats.repaired = requested.length - stats.stillFailed.length;
  }
  return { fields: finishExtraction(fields, doc, opts.policy), stats };
}
