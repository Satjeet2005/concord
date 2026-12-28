import { FlatAnswer, type FlatEntry, InvoiceExtraction } from '@concord/contracts';
import {
  applyRepair,
  type ExtractionIn,
  type FinishPolicy,
  failedFields,
  finishExtraction,
  flatName,
  formatSpanLines,
  fromFlat,
  type GroundedField,
  groundExtraction,
  type ParsedDocument,
  repairFromFlat,
} from '@concord/core';
import { callLlm, type LlmDeps, type LlmResult } from '../llm';
import { PROMPTS, promptVersion } from '../prompts';

/** Prompt versions in use (decision 0027: v1's nested schema is rejected by Gemini). */
export const PROMPT_EXTRACT = 'extract.invoice@v4' as const;
/** Extraction prompts a reprocess may replay: v1's nested schema is refused by Gemini, so only the flat ones. */
export type ExtractPrompt = 'extract.invoice@v2' | 'extract.invoice@v3' | 'extract.invoice@v4';
export const REPLAYABLE_EXTRACT_PROMPTS: readonly ExtractPrompt[] = [
  'extract.invoice@v2',
  'extract.invoice@v3',
  'extract.invoice@v4',
];
const PROMPT_REPAIR = 'extract.repair@v2' as const;

/** Document text goes in a delimited block; the prompt says everything inside is data. */
const documentBlock = (id: string, text: string): string =>
  `<document id="${id}">\n${text}\n</document>`;

export interface ExtractStats {
  /** Non-null values the model returned on the first pass, and how many of them grounded. */
  returned: number;
  groundedFirstPass: number;
  /** Keys of the fields that went to repair: failed grounding, or an unusable entry (duplicate, bad confidence). */
  failedBeforeRepair: string[];
  /** Entries of the first answer that could not be used, as `KIND detail`. */
  entryIssues: string[];
  /** Of those, how many grounded after the repair call. */
  repaired: number;
  stillFailed: string[];
  /** Requests the extraction made (1, or 2 with a repair). */
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheHits: number;
}

/** What the model said, before any grounding: stored in the report so a run can be re-scored for free. */
export interface RawAnswers {
  first: FlatEntry[];
  /** The repair answer; null when no repair was asked for (or none is stored). */
  repair: FlatEntry[] | null;
}

export interface ExtractResult {
  fields: GroundedField[];
  stats: ExtractStats;
  raw: RawAnswers;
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
  /** The extraction prompt; default is the current one. Only a reprocess sets it. */
  prompt?: ExtractPrompt;
  /** sha256 of the document: a sample document is answered from its recording (decision 0043). */
  docHash?: string;
}

/** Spans cited by the failed fields, plus every id the model used, so the repair prompt is short. */
const _repairContext = (doc: ParsedDocument, failed: GroundedField[]): string => {
  const ids = failed.flatMap((f) => f.spanIds);
  return formatSpanLines(doc, ids.length > 0 ? { aroundSpanIds: ids, radius: 3 } : {});
};

/** What a repair call is shown: the failed fields (as the model must refer to them) and spans. */
export interface RepairAsk {
  listing: string;
  around: number[];
}

/**
 * Everything after the model's first answer: map, ground, work out which fields need repair, take
 * the repair answer from `askRepair` (a model call, or a stored answer when re-scoring), apply it,
 * then the policy (derive totals, drop or flag failed fields). The model only reads: every value
 * is checked against the cited spans by `packages/core`. `askRepair` returning null means no
 * repair answer exists, so the requested fields stay failed.
 */
export async function groundAnswers(
  doc: ParsedDocument,
  policy: FinishPolicy,
  firstEntries: FlatEntry[],
  askRepair: (ask: RepairAsk) => Promise<FlatEntry[] | null>,
  stats: ExtractStats,
): Promise<{ fields: GroundedField[]; raw: RawAnswers }> {
  const mapped = fromFlat(firstEntries);
  stats.entryIssues = mapped.issues.map((i) => `${i.kind} ${i.detail}`);
  // The nested shape is the contract everything downstream relies on: check it once more.
  let ext: ExtractionIn = InvoiceExtraction.parse(mapped.ext);
  let fields = groundExtraction(ext, doc);
  let repairEntries: FlatEntry[] | null = null;

  const nonNull = fields.filter((f) => f.raw !== null);
  stats.returned = nonNull.length;
  stats.groundedFirstPass = nonNull.filter((f) => f.grounded).length;
  const issueRefs = new Map(
    mapped.issues.flatMap((i) => (i.ref ? [[i.ref, i.kind] as const] : [])),
  );
  const failed = failedFields(fields);
  const requested = [...new Set([...failed.map((f) => f.key), ...issueRefs.keys()])];
  stats.failedBeforeRepair = requested;
  if (requested.length > 0) {
    const byKey = new Map(fields.map((f) => [f.key, f]));
    const listing = requested
      .map((key) => {
        const n = flatName(key);
        const f = byKey.get(key);
        const why = issueRefs.get(key) ?? f?.reason ?? 'failed';
        const had =
          f && f.raw !== null
            ? `you returned ${JSON.stringify(f.raw)} citing ${JSON.stringify(f.spanIds)}`
            : 'your entry was not usable';
        return `- f=${JSON.stringify(n?.f)} l=${n?.l}: ${had} (${why})`;
      })
      .join('\n');
    repairEntries = await askRepair({ listing, around: failed.flatMap((f) => f.spanIds) });
    const answer = repairFromFlat(repairEntries ?? []);
    ext = applyRepair(ext, requested, answer.items);
    fields = groundExtraction(ext, doc);
    const still = new Set(failedFields(fields).map((f) => f.key));
    const answered = new Set(answer.items.map((i) => i.ref));
    stats.stillFailed = requested.filter(
      (k) => still.has(k) || (issueRefs.has(k) && !answered.has(k)),
    );
    stats.repaired = requested.length - stats.stillFailed.length;
  }
  return {
    fields: finishExtraction(fields, doc, policy),
    raw: { first: firstEntries, repair: repairEntries },
  };
}

const newStats = (): ExtractStats => ({
  returned: 0,
  groundedFirstPass: 0,
  failedBeforeRepair: [],
  entryIssues: [],
  repaired: 0,
  stillFailed: [],
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheHits: 0,
});

/** Re-runs grounding, repair accounting and the policy on stored answers: no provider request. */
export async function rescoreInvoice(
  doc: ParsedDocument,
  policy: FinishPolicy,
  raw: RawAnswers,
): Promise<ExtractResult> {
  const stats = newStats();
  const r = await groundAnswers(doc, policy, raw.first, async () => raw.repair, stats);
  return { fields: r.fields, stats, raw: { first: raw.first, repair: raw.repair } };
}

/** One extraction call, grounding, at most one repair call, then the policy. */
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
  const stats = newStats();
  const tally = (r: LlmResult<unknown>) => {
    stats.calls++;
    stats.inputTokens += r.inputTokens;
    stats.outputTokens += r.outputTokens;
    if (r.cacheHit) stats.cacheHits++;
  };

  const first = await callLlm(deps, {
    ...base,
    promptVersion: promptVersion(opts.prompt ?? PROMPT_EXTRACT),
    system: PROMPTS[opts.prompt ?? PROMPT_EXTRACT],
    prompt: documentBlock(opts.contentId, text),
    schema: FlatAnswer,
    stepKey: `${opts.stepKey}:extract`,
    ...(opts.docHash ? { replay: { docHash: opts.docHash, kind: 'extract' } } : {}),
  });
  tally(first);
  const r = await groundAnswers(
    doc,
    opts.policy,
    first.output.entries,
    async ({ listing, around }) => {
      const repair = await callLlm(deps, {
        ...base,
        promptVersion: promptVersion(PROMPT_REPAIR),
        system: PROMPTS[PROMPT_REPAIR],
        prompt: `Fields to correct:\n${listing}\n\n${documentBlock(
          opts.contentId,
          formatSpanLines(doc, around.length > 0 ? { aroundSpanIds: around, radius: 3 } : {}),
        )}`,
        schema: FlatAnswer,
        stepKey: `${opts.stepKey}:repair`,
        ...(opts.docHash ? { replay: { docHash: opts.docHash, kind: 'repair' } } : {}),
      });
      tally(repair);
      return repair.output.entries;
    },
    stats,
  );
  return { ...r, stats };
}
