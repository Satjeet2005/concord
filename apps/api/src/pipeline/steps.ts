import { DocKind } from '@concord/contracts';
import type { ParsedDocument } from '@concord/core';
import { addDays, type ExceptionView, pacificDate, route, unverifiedFields } from '@concord/core';
import { and, eq, inArray, isNull, notInArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { inChunks } from '../db/client';
import {
  batches,
  decisions,
  documents,
  exceptions,
  grns,
  invoiceFailures,
  invoices,
  purchaseOrders,
} from '../db/schema';
import { type ExtractPrompt, extractInvoice } from '../extract/extract-invoice';
import { BatchBudgetError, callLlm, isTransientQuota, QuotaExhaustedError } from '../llm';
import { parseDocument, spansKey } from '../parse/parse-document';
import { PROMPTS, promptVersion } from '../prompts';
import { classifyHeuristic, GRN_NUMBER, PO_NUMBER } from './classify';
import { reapplyManual } from './rerun';
import { ensureInvoice, failInvoice, saveExtraction } from './store';
import type { Failed, PipelineDeps } from './types';

const PROMPT_CLASSIFY = 'classify.doc@v1' as const;
const ClassifyAnswer = z.object({ kind: DocKind });

async function loadSpans(deps: PipelineDeps, docId: string): Promise<ParsedDocument | null> {
  const bytes = await deps.blobs.get(spansKey(docId));
  return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as ParsedDocument) : null;
}

const docRow = async (deps: PipelineDeps, docId: string) => {
  const [row] = await deps.db.select().from(documents).where(eq(documents.id, docId));
  if (!row?.batchId) throw new Error(`no document ${docId}`);
  return { ...row, batchId: row.batchId };
};

/**
 * `parse:{docId}`: bytes to spans (written to `blobs`). A document that cannot be read fails its
 * invoice with the parser's reason. A CPU-limit kill is not caught here: it surfaces as a step
 * failure, and the runner maps it to PARSE_CPU_LIMIT only after the step's retries are used up.
 */
export async function parseStep(
  deps: PipelineDeps,
  docId: string,
): Promise<{ spans: number; pages: number } | Failed> {
  const doc = await docRow(deps, docId);
  const r = await parseDocument(
    { db: deps.db, blobs: deps.blobs, extractor: deps.extractor },
    docId,
  );
  if (r.ok) return { spans: r.spans, pages: r.pages };
  await failInvoice(deps.db, {
    batchId: doc.batchId,
    docId,
    reason: r.reason,
    detail: r.detail,
    step: 'parse',
    now: deps.now(),
  });
  return { failed: r.reason, detail: r.detail };
}

/**
 * `classify:{docId}`: heuristic on page 1, else the cheap model. A PO or GRN is linked to its
 * master record by number and is not extracted. Writes `documents.kind`.
 */
export async function classifyStep(
  deps: PipelineDeps,
  docId: string,
): Promise<{ kind: DocKind; via: 'heuristic' | 'model' | 'fallback'; linked?: boolean }> {
  const doc = await docRow(deps, docId);
  const spans = await loadSpans(deps, docId);
  if (!spans) throw new Error(`classify: no spans for ${docId}`);
  const page1 = spans.spans
    .filter((s) => s.page === 1)
    .map((s) => s.text)
    .join('\n');
  let kind = classifyHeuristic(page1);
  let via: 'heuristic' | 'model' | 'fallback' = 'heuristic';
  let confidence = 1;
  if (kind === null) {
    via = 'model';
    try {
      const r = await callLlm(deps.llm, {
        purpose: 'classify',
        promptVersion: promptVersion(PROMPT_CLASSIFY),
        system: PROMPTS[PROMPT_CLASSIFY],
        prompt: `<document id="${docId}">\n${page1.slice(0, 4000)}\n</document>`,
        schema: ClassifyAnswer,
        stepKey: `classify:${docId}`,
        batchId: doc.batchId,
        ...(doc.sha256 ? { replay: { docHash: doc.sha256, kind: 'classify' } } : {}),
      });
      kind = r.output.kind;
      confidence = 0.8;
    } catch (e) {
      // Out of quota or no model: an upload is treated as an invoice rather than dropped.
      console.log(
        `classify ${docId}: model unavailable (${e instanceof Error ? e.name : 'error'})`,
      );
      kind = 'invoice';
      via = 'fallback';
      confidence = 0.3;
    }
  }
  await deps.db
    .update(documents)
    .set({ kind, kindConfidence: confidence })
    .where(eq(documents.id, docId));

  let linked: boolean | undefined;
  if (kind === 'po') {
    const n = PO_NUMBER.exec(page1)?.[0]?.toUpperCase();
    const [po] = n
      ? await deps.db.select().from(purchaseOrders).where(eq(purchaseOrders.poNumber, n))
      : [];
    linked = po !== undefined;
  } else if (kind === 'grn') {
    const n = GRN_NUMBER.exec(page1)?.[0]?.toUpperCase();
    const [g] = n ? await deps.db.select().from(grns).where(eq(grns.grnNumber, n)) : [];
    if (g) await deps.db.update(grns).set({ docId }).where(eq(grns.id, g.id));
    linked = g !== undefined;
  }
  return { kind, via, ...(linked === undefined ? {} : { linked }) };
}

/** `extract:{docId}`: the model reads, code grounds; the result is stored as upserts. */
export async function extractStep(
  deps: PipelineDeps,
  docId: string,
): Promise<{ invoiceId: string; unverified: number; repaired: number } | Failed> {
  const doc = await docRow(deps, docId);
  const spans = await loadSpans(deps, docId);
  if (!spans) throw new Error(`extract: no spans for ${docId}`);
  const invId = await ensureInvoice(deps.db, { ...doc, docId, now: deps.now() });
  let ex: Awaited<ReturnType<typeof extractInvoice>>;
  try {
    ex = await extractInvoice(deps.llm, spans, {
      contentId: `sha256:${doc.sha256?.slice(0, 16) ?? docId}`,
      stepKey: `extract:${docId}`,
      // Every master vendor has a bank account, so the payee fields are critical (T-17b); a vendor
      // that is not in the master is blocked by VENDOR_MISMATCH whatever they say.
      policy: { ...deps.policy, vendorHasBank: true },
      batchId: doc.batchId,
      invoiceId: invId,
      ...(doc.sha256 ? { docHash: doc.sha256 } : {}),
    });
  } catch (e) {
    // The batch's request budget or every model's daily quota is spent: retrying cannot help, so
    // this document fails with a stored reason and the others go on.
    // A 429 that may pass is thrown instead: the Workflow retries the step with a growing delay, so
    // the document waits a few minutes rather than failing for good (the stage records the failure
    // only when every retry is used up).
    if (isTransientQuota(e)) throw e;
    if (e instanceof BatchBudgetError || e instanceof QuotaExhaustedError) {
      await failInvoice(deps.db, {
        batchId: doc.batchId,
        docId,
        reason: 'PROVIDER_QUOTA',
        detail: e instanceof BatchBudgetError ? 'BATCH_BUDGET' : e.message.slice(0, 400),
        step: 'extract',
        now: deps.now(),
      });
      return { failed: 'PROVIDER_QUOTA', detail: e.message.slice(0, 400) };
    }
    throw e;
  }
  const saved = await saveExtraction(deps.db, {
    batchId: doc.batchId,
    docId,
    fields: ex.fields,
    promptVersion: 'extract.invoice@v4',
    pepper: deps.pepper,
    now: deps.now(),
  });
  return {
    invoiceId: saved.invoiceId,
    unverified: unverifiedFields(ex.fields).length,
    repaired: ex.stats.repaired,
  };
}

/**
 * `reprocess-extract`: extracts a document again with another prompt version and stores the result
 * as new `field_extractions` rows under that version (US-11). The old version's rows are never
 * touched, the invoice's normalised values follow the new extraction, and a person's corrections
 * are applied on top again. Unlike `extractStep`, a refusal (budget, quota) leaves the invoice as it
 * was: a replay must never fail an invoice that already has a result.
 */
export async function reprocessExtractStep(
  deps: PipelineDeps,
  docId: string,
  prompt: ExtractPrompt,
): Promise<{ invoiceId: string; fields: number } | Failed> {
  const doc = await docRow(deps, docId);
  const spans = await loadSpans(deps, docId);
  if (!spans) throw new Error(`reprocess: no spans for ${docId}`);
  const invId = await ensureInvoice(deps.db, { ...doc, docId, now: deps.now() });
  let ex: Awaited<ReturnType<typeof extractInvoice>>;
  try {
    ex = await extractInvoice(deps.llm, spans, {
      contentId: `sha256:${doc.sha256?.slice(0, 16) ?? docId}`,
      stepKey: `reprocess:${docId}:${prompt}`,
      policy: { ...deps.policy, vendorHasBank: true },
      batchId: doc.batchId,
      invoiceId: invId,
      prompt,
    });
  } catch (e) {
    if (e instanceof BatchBudgetError || e instanceof QuotaExhaustedError) {
      return {
        failed: 'PROVIDER_QUOTA',
        detail: e instanceof BatchBudgetError ? 'BATCH_BUDGET' : e.message.slice(0, 400),
      };
    }
    throw e;
  }
  const saved = await saveExtraction(deps.db, {
    batchId: doc.batchId,
    docId,
    fields: ex.fields,
    promptVersion: prompt,
    pepper: deps.pepper,
    now: deps.now(),
  });
  await reapplyManual(deps.db, saved.invoiceId, deps.pepper, deps.now());
  // An invoice that failed earlier (for example PROVIDER_QUOTA) is recovered by a successful replay.
  await deps.db.delete(invoiceFailures).where(eq(invoiceFailures.invoiceId, saved.invoiceId));
  await deps.db
    .update(invoices)
    .set({ status: 'extracted', updatedAt: deps.now() })
    .where(and(eq(invoices.id, saved.invoiceId), eq(invoices.status, 'failed')));
  return { invoiceId: saved.invoiceId, fields: saved.fields };
}

/** Fails an invoice for an unexpected step failure that exhausted its retries. */
export async function failStep(
  deps: PipelineDeps,
  docId: string,
  reason: string,
  stepName: string,
  detail?: string,
): Promise<void> {
  const doc = await docRow(deps, docId);
  await failInvoice(deps.db, {
    batchId: doc.batchId,
    docId,
    reason,
    ...(detail ? { detail } : {}),
    step: stepName,
    now: deps.now(),
  });
}

/**
 * The hold-expiry sweep (decision 0021): every `on_hold` invoice whose hold has run out is routed
 * again with the current exceptions. Nothing runs on a timer; this runs at batch start and at GRN
 * import. Idempotent: an invoice that is not `on_hold` is not touched, so a second run finds nothing.
 * The hold counts from the Pacific date the invoice was created.
 */
export async function sweepHolds(
  deps: Pick<PipelineDeps, 'db' | 'routePolicy' | 'report'>,
  asOf: string,
  scope?: { batchId?: string; invoiceId?: string },
): Promise<{ rerouted: string[] }> {
  // The showcase is never routed again, whatever the clock says (decision 0054).
  const showcases = deps.db
    .select({ id: batches.id })
    .from(batches)
    .where(eq(batches.source, 'showcase'));
  const rows = await deps.db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.status, 'on_hold'),
        or(isNull(invoices.batchId), notInArray(invoices.batchId, showcases)),
        ...(scope?.batchId ? [eq(invoices.batchId, scope.batchId)] : []),
        ...(scope?.invoiceId ? [eq(invoices.id, scope.invoiceId)] : []),
      ),
    );
  const holdDays = deps.routePolicy.receiptHoldDays.value;
  const pastDue = rows.filter((r) => asOf > addDays(pacificDate(r.createdAt), holdDays));
  if (pastDue.length === 0) return { rerouted: [] };
  // A hold a person placed (a plain hold or a credit-note request) is theirs to release: the sweep
  // only moves holds that routing created while waiting for a receipt (decision 0037).
  const latest = new Map<string, string>();
  for (const d of (
    await inChunks(
      pastDue.map((r) => r.id),
      (slice) => deps.db.select().from(decisions).where(inArray(decisions.invoiceId, slice)),
    )
  ).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
    latest.set(d.invoiceId ?? '', d.action ?? '');
  }
  // Only the latest decision counts: a released hold is the system's again.
  const userHeld = new Set(
    [...latest].filter(([, a]) => a === 'hold' || a === 'request_credit_note').map(([id]) => id),
  );
  const expired = pastDue.filter((r) => !userHeld.has(r.id));
  if (expired.length === 0) return { rerouted: [] };
  const excs = await inChunks(
    expired.map((r) => r.id),
    (slice) => deps.db.select().from(exceptions).where(inArray(exceptions.invoiceId, slice)),
  );
  const rerouted: string[] = [];
  for (const inv of expired) {
    const views: ExceptionView[] = excs
      .filter((e) => e.invoiceId === inv.id)
      .map((e) => ({
        code: e.code ?? '',
        severity: e.severity === 'block' ? 'block' : 'review',
        status: (e.status as 'open' | 'resolved' | 'waived' | null) ?? 'open',
        amountAtRiskPaise: e.amountAtRiskPaise ?? 0,
      }));
    // A hold with no open exception is waiting for a failed document, not for a receipt: it has no
    // expiry and only routing clears it (decision 0045).
    if (!views.some((v) => v.status === 'open')) continue;
    const r = route(
      {
        totalPaise: inv.totalPaise ?? 0,
        failedReason: null,
        receivedOn: pacificDate(inv.createdAt),
      },
      views,
      deps.routePolicy,
      asOf,
    );
    if (r.status === 'on_hold') continue;
    if (r.status === 'exception' && r.holdExpiredOn) {
      // The explanation of an expired hold is the NO_RECEIPT template with the date, never a model call.
      for (const e of excs.filter((x) => x.invoiceId === inv.id && x.code === 'NO_RECEIPT')) {
        const facts = {
          ...(JSON.parse(e.facts ?? '{}') as object),
          holdExpiredOn: r.holdExpiredOn,
        };
        await deps.db
          .update(exceptions)
          .set({
            facts: JSON.stringify(facts),
            explanation: null,
            suggestedAction: null,
            citations: null,
          })
          .where(eq(exceptions.id, e.id));
      }
    }
    await deps.db
      .update(invoices)
      .set({ status: r.status, requiredRole: r.requiredRole, updatedAt: Date.now() })
      .where(and(eq(invoices.id, inv.id), eq(invoices.status, 'on_hold')));
    rerouted.push(inv.id);
    await deps.report({
      v: 1,
      type: 'invoice.status',
      invoiceId: inv.id,
      status: r.status,
      amountAtRiskPaise: inv.amountAtRiskPaise ?? 0,
      exceptionCodes: views.map((v) => v.code),
    });
  }
  return { rerouted };
}
