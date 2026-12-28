import { AgentModelOutput } from '@concord/contracts';
import {
  type AgentCitation,
  type AgentExceptionCtx,
  type AgentResultT,
  explainTemplate,
  sourceClause,
  type VerifyContext,
  verifyAgent,
} from '@concord/core';
import { tool } from 'ai';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { exceptionId } from '../db/ids';
import {
  documents,
  exceptions,
  fieldExtractions,
  grnLines,
  grns,
  invoiceLines,
  invoices,
  poLines,
  purchaseOrders,
  vendors,
} from '../db/schema';
import { BatchBudgetError, callLlm, isTransientQuota, QuotaExhaustedError } from '../llm';
import { PROMPTS } from '../prompts';
import { searchPolicy } from '../rag';
import { isSampleBatch, sameScope } from './scope';
import type { PipelineDeps } from './types';

export const PROMPT_AGENT = 'agent.exception@v4';
export const AGENT_TIMEOUT_MS = 45_000;
/** One answer step plus at most two tool steps. The context below makes tools rarely needed. */
export const AGENT_MAX_STEPS = 3;
export const AGENT_MAX_OUTPUT_TOKENS = 1200;

export interface ExplainOutcome {
  exceptions: number;
  /** The model's answer passed verification (possibly on the retry). */
  verified: boolean;
  /** The stored sentences are the deterministic templates. */
  fallback: boolean;
  /** Why no model was used: the batch request budget (`BUDGET`) or the daily quota (`QUOTA`). */
  reason?: 'BUDGET' | 'QUOTA' | 'LIMIT';
  attempts: number;
}

const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** One fact per line, with the rupee, unit or percent form beside the stored integer. */
function renderFact(k: string, v: number | string): string {
  if (typeof v !== 'number') return `${k} = ${v}`;
  if (/Paise$/.test(k)) return `${k} = ${v} (${rupees(v)})`;
  if (/Milli$/.test(k)) return `${k} = ${v} (${v / 1000} units)`;
  if (/Bp$/.test(k)) return `${k} = ${v} (${v / 100}%)`;
  return `${k} = ${v}`;
}

type Loaded = Awaited<ReturnType<typeof load>>;

async function load(deps: PipelineDeps, invoiceId: string) {
  const { db } = deps;
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!inv) return null;
  const excRows = await db
    .select()
    .from(exceptions)
    .where(
      and(
        eq(exceptions.invoiceId, invoiceId),
        eq(exceptions.status, 'open'),
        ne(exceptions.code, 'AGENT_UNVERIFIED'),
      ),
    );
  const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId));
  const fields = await db
    .select()
    .from(fieldExtractions)
    .where(eq(fieldExtractions.invoiceId, invoiceId));
  const [po] = inv.poId
    ? await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, inv.poId))
    : [];
  const poLineRows = po ? await db.select().from(poLines).where(eq(poLines.poId, po.id)) : [];
  const grnRows = po ? await db.select().from(grns).where(eq(grns.poId, po.id)) : [];
  const grnLineRows = [];
  for (const g of grnRows) {
    grnLineRows.push(...(await db.select().from(grnLines).where(eq(grnLines.grnId, g.id))));
  }
  const [vendor] = inv.vendorId
    ? await db.select().from(vendors).where(eq(vendors.id, inv.vendorId))
    : [];
  // A sample batch sees only itself, and a real batch no sample (decision 0043).
  const sampleBatchId = (await isSampleBatch(db, inv.batchId)) ? inv.batchId : null;
  const earlier = inv.vendorId
    ? await db
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.vendorId, inv.vendorId),
            ne(invoices.id, invoiceId),
            sameScope(db, sampleBatchId),
          ),
        )
        .orderBy(desc(invoices.createdAt))
        .limit(5)
    : [];
  return { inv, excRows, lines, fields, po, poLineRows, grnRows, grnLineRows, vendor, earlier };
}

function toCtx(d: NonNullable<Loaded>): AgentExceptionCtx[] {
  return d.excRows.map((e) => ({
    id: e.id,
    code: e.code ?? '',
    severity: e.severity === 'block' ? 'block' : 'review',
    subject: e.subject,
    facts: JSON.parse(e.facts ?? '{}') as Record<string, number | string>,
  }));
}

function verifyContext(
  d: NonNullable<Loaded>,
  ctxEx: AgentExceptionCtx[],
  seen: Set<string>,
): VerifyContext {
  const { inv } = d;
  const nums = [
    inv.taxablePaise,
    inv.cgstPaise,
    inv.sgstPaise,
    inv.igstPaise,
    inv.totalPaise,
    ...d.lines.flatMap((l) => [
      l.qtyMilli,
      l.unitPricePaise,
      l.taxablePaise,
      l.taxPaise,
      l.gstRateBp,
    ]),
  ].filter((n): n is number => typeof n === 'number');
  return {
    exceptions: ctxEx,
    invoiceNumbers: nums,
    fields: new Set(
      d.fields.map((f) => ((f.lineNo ?? 0) > 0 ? `${f.field}@${f.lineNo}` : (f.field ?? ''))),
    ),
    clausesSeen: seen,
    poLines: new Set(d.poLineRows.map((l) => `${d.po?.poNumber ?? ''}#${l.lineNo}`)),
    grns: new Set(d.grnRows.map((g) => g.grnNumber ?? '')),
    // Earlier invoices of the vendor, plus any invoice id a rule named in its facts (`duplicateOf`).
    invoices: new Set([
      inv.id,
      ...d.earlier.map((e) => e.id),
      ...ctxEx.flatMap((e) =>
        Object.values(e.facts).filter(
          (v): v is string => typeof v === 'string' && v.startsWith('inv_'),
        ),
      ),
    ]),
  };
}

const units = (milli: number | null) => (milli === null ? '' : String(milli / 1000));

/**
 * What the agent would otherwise fetch with tools, assembled by code (decision 0036): the PO lines,
 * what was received, the vendor with the bank account masked, the text of each rule's source clause
 * and, for a duplicate, a summary of the original invoice. One block, shown to the model as data.
 */
async function buildContext(
  deps: PipelineDeps,
  d: NonNullable<Loaded>,
  ctxEx: AgentExceptionCtx[],
): Promise<string> {
  const parts: string[] = [];
  if (d.po) {
    const lineNo = new Map(d.poLineRows.map((l) => [l.id, l.lineNo]));
    parts.push(
      `PO ${d.po.poNumber} (${d.po.poDate ?? ''}) lines:\n${d.poLineRows
        .map(
          (l) =>
            `  line ${l.lineNo}: ${l.description}; ordered ${units(l.qtyMilli)} ${l.uom ?? ''}; price ${rupees(l.unitPricePaise ?? 0)}; GST ${(l.gstRateBp ?? 0) / 100}%`,
        )
        .join('\n')}`,
    );
    parts.push(
      d.grnRows.length === 0
        ? 'Receipts: none yet.'
        : `Receipts:\n${d.grnRows
            .map(
              (g) =>
                `  ${g.grnNumber} (${g.receivedDate ?? ''}): ${d.grnLineRows
                  .filter((l) => l.grnId === g.id)
                  .map(
                    (l) =>
                      `line ${lineNo.get(l.poLineId ?? '') ?? '?'} received ${units(l.qtyReceivedMilli)}, rejected ${units(l.qtyRejectedMilli)}`,
                  )
                  .join('; ')}`,
            )
            .join('\n')}`,
    );
  } else {
    parts.push('No purchase order is linked to this invoice.');
  }
  if (d.vendor) {
    parts.push(
      `Vendor: ${d.vendor.name} (GSTIN ${d.vendor.gstin}, state ${d.vendor.stateCode}); the bank account on file is masked. ${
        d.inv.bankAccountLast4 ? `The invoice's account ends in ${d.inv.bankAccountLast4}.` : ''
      }`,
    );
  }
  const clauseIds = [...new Set(ctxEx.map((e) => sourceClause(e.code)))];
  if (deps.rag) {
    try {
      const found = await deps.rag.store.getByIds(clauseIds);
      for (const c of found) parts.push(`Clause ${c.meta.clauseId}:\n${c.meta.text}`);
    } catch {
      // A missing clause text only means the model sees the clause id; nothing else depends on it.
    }
  }
  for (const e of ctxEx) {
    const dup = e.code === 'DUPLICATE_INVOICE' ? String(e.facts.duplicateOf ?? '') : '';
    if (!dup) continue;
    const [orig] = await deps.db.select().from(invoices).where(eq(invoices.id, dup));
    if (orig) {
      parts.push(
        `Original invoice ${orig.id}: number ${orig.invoiceNumber ?? ''}, dated ${orig.invoiceDate ?? ''}, total ${rupees(orig.totalPaise ?? 0)}, status ${orig.status}.`,
      );
    }
  }
  return parts.join('\n');
}

function buildPrompt(
  d: NonNullable<Loaded>,
  ctxEx: AgentExceptionCtx[],
  errors: string[],
  context: string,
): string {
  const { inv } = d;
  const exc = ctxEx
    .map(
      (e) =>
        `exceptionId: ${e.id}\ncode: ${e.code} (${e.severity})\nsubject: ${e.subject}\nrule clause: ${sourceClause(e.code)}\n${Object.entries(
          e.facts,
        )
          .map(([k, v]) => `  ${renderFact(k, v)}`)
          .join('\n')}`,
    )
    .join('\n\n');
  const fieldNames = [
    ...new Set(
      d.fields.map((f) => ((f.lineNo ?? 0) > 0 ? `${f.field} (lineNo ${f.lineNo})` : f.field)),
    ),
  ].join(', ');
  const values = [
    `invoiceId: ${inv.id}`,
    `invoiceNumber: ${inv.invoiceNumber ?? ''}`,
    `invoiceDate: ${inv.invoiceDate ?? ''}`,
    `total: ${rupees(inv.totalPaise ?? 0)}`,
    `PO: ${d.po?.poNumber ?? 'none'}`,
  ].join('\n');
  return [
    '<facts>',
    exc,
    '</facts>',
    '<context>',
    context,
    '</context>',
    '<document>',
    values,
    `citable fields: ${fieldNames}`,
    '</document>',
    ...(errors.length > 0
      ? [
          'Your previous answer failed these checks. Fix every one and answer again:',
          ...errors.map((e) => `- ${e}`),
        ]
      : []),
  ].join('\n');
}

function bindTools(deps: PipelineDeps, d: NonNullable<Loaded>, seen: Set<string>) {
  const none = z.object({});
  const search =
    (docType: 'policy' | 'contract') =>
    async ({ query }: { query: string }) => {
      if (!deps.rag) return [];
      const hits = await searchPolicy(deps.rag, query, {
        docType,
        ...(docType === 'contract' && d.inv.vendorId ? { vendorId: d.inv.vendorId } : {}),
      });
      for (const h of hits) seen.add(h.clauseId);
      return hits.map((h) => ({ clauseId: h.clauseId, title: h.title, text: h.text }));
    };
  const q = z.object({ query: z.string().max(300) });
  return {
    get_po: tool({
      description: 'The purchase order of this invoice, with its lines.',
      inputSchema: z.object({ poNumber: z.string() }),
      execute: async () =>
        d.po
          ? {
              poNumber: d.po.poNumber,
              date: d.po.poDate,
              lines: d.poLineRows.map((l) => ({
                lineNo: l.lineNo,
                description: l.description,
                qtyMilli: l.qtyMilli,
                unitPricePaise: l.unitPricePaise,
                gstRateBp: l.gstRateBp,
              })),
            }
          : null,
    }),
    get_grns: tool({
      description: 'Goods receipts on this invoice’s PO with received and rejected quantities.',
      inputSchema: z.object({ poNumber: z.string() }),
      execute: async () =>
        d.grnRows.map((g) => ({
          grnNumber: g.grnNumber,
          receivedDate: g.receivedDate,
          lines: d.grnLineRows
            .filter((l) => l.grnId === g.id)
            .map((l) => ({
              poLineId: l.poLineId,
              receivedMilli: l.qtyReceivedMilli,
              rejectedMilli: l.qtyRejectedMilli,
            })),
        })),
    }),
    get_vendor: tool({
      description:
        'The vendor master entry for this invoice’s vendor. The bank account is not shown.',
      inputSchema: none,
      execute: async () =>
        d.vendor
          ? { name: d.vendor.name, gstin: d.vendor.gstin, stateCode: d.vendor.stateCode }
          : null,
    }),
    search_policy: tool({
      description: 'Up to 3 clauses of the accounts-payable policy.',
      inputSchema: q,
      execute: search('policy'),
    }),
    search_contract: tool({
      description: 'Up to 3 clauses of this vendor’s contract.',
      inputSchema: q,
      execute: search('contract'),
    }),
    find_similar_invoices: tool({
      description: 'Up to 5 earlier invoices from this vendor.',
      inputSchema: none,
      execute: async () =>
        d.earlier.map((e) => ({
          invoiceId: e.id,
          invoiceNumber: e.invoiceNumber,
          date: e.invoiceDate,
          totalPaise: e.totalPaise,
          status: e.status,
        })),
    }),
  };
}

/**
 * Ids that differ from batch to batch (an invoice's, an exception's) are swapped for tokens that do
 * not: a recording made in one sample batch must replay in another (decision 0043). An exception is
 * `code|subject`, an invoice is the sha256 of its document.
 */
async function idTokens(
  deps: PipelineDeps,
  d: NonNullable<Loaded>,
  ctxEx: AgentExceptionCtx[],
): Promise<{ enc: (v: unknown) => unknown; dec: (v: unknown) => unknown }> {
  const pairs: Array<[string, string]> = ctxEx.map((e) => [e.id, `@exc:${e.code}|${e.subject}`]);
  const named = ctxEx.flatMap((e) =>
    Object.values(e.facts).filter(
      (v): v is string => typeof v === 'string' && v.startsWith('inv_'),
    ),
  );
  const ids = [...new Set([d.inv.id, ...d.earlier.map((e) => e.id), ...named])];
  const rows = ids.length
    ? await deps.db
        .select({ id: invoices.id, sha: documents.sha256 })
        .from(invoices)
        .innerJoin(documents, eq(invoices.docId, documents.id))
        .where(inArray(invoices.id, ids))
    : [];
  for (const r of rows) if (r.sha) pairs.push([r.id, `@inv:${r.sha}`]);
  const swap = (v: unknown, from: 0 | 1) => {
    let text = JSON.stringify(v);
    for (const p of pairs) text = text.split(p[from]).join(p[1 - from] as string);
    return JSON.parse(text) as unknown;
  };
  return { enc: (v) => swap(v, 0), dec: (v) => swap(v, 1) };
}

function toCore(out: AgentModelOutput): { result: AgentResultT; errors: string[] } {
  const errors: string[] = [];
  const result: AgentResultT = {
    perException: out.perException.map((e) => ({
      exceptionId: e.exceptionId,
      summary: e.summary,
      suggestedAction: e.suggestedAction,
      citations: e.citations.flatMap((c): AgentCitation[] => {
        const miss = (k: string) => {
          errors.push(`${e.exceptionId}: a ${c.kind} citation needs ${k}.`);
          return [];
        };
        if (c.kind === 'field') {
          return c.field ? [{ kind: 'field', field: c.field, lineNo: c.lineNo }] : miss('field');
        }
        if (c.kind === 'clause')
          return c.clauseId ? [{ kind: 'clause', clauseId: c.clauseId }] : miss('clauseId');
        if (c.kind === 'po_line') {
          return c.poNumber && c.lineNo !== undefined
            ? [{ kind: 'po_line', poNumber: c.poNumber, lineNo: c.lineNo }]
            : miss('poNumber and lineNo');
        }
        if (c.kind === 'grn')
          return c.grnNumber ? [{ kind: 'grn', grnNumber: c.grnNumber }] : miss('grnNumber');
        return c.invoiceId ? [{ kind: 'invoice', invoiceId: c.invoiceId }] : miss('invoiceId');
      }),
    })),
  };
  return { result, errors };
}

/**
 * Explains the open exceptions of one routed invoice (PRD "Exception agent"). The model explains,
 * cites and suggests; `verifyAgent` checks every number, citation and action. One retry with the
 * errors appended, then the deterministic templates plus an `AGENT_UNVERIFIED` review exception.
 * It never changes a status, amount or code. If no model has quota left the templates are stored
 * without the marker, so a later run can try again.
 */
export async function explainInvoice(
  deps: PipelineDeps,
  invoiceId: string,
  opts: { templatesOnly?: boolean; reason?: 'BUDGET' | 'QUOTA' | 'LIMIT' } = {},
): Promise<ExplainOutcome> {
  const d = await load(deps, invoiceId);
  if (!d || d.excRows.length === 0)
    return { exceptions: 0, verified: true, fallback: false, attempts: 0 };
  const ctxEx = toCtx(d);
  const seen = new Set<string>();
  const vctx = verifyContext(d, ctxEx, seen);
  const context = await buildContext(deps, d, ctxEx);
  let errors: string[] = [];
  let accepted: AgentResultT | null = null;
  let attempts = 0;
  // A reply that is not the JSON we asked for is repaired differently from a wrong citation: the
  // retry drops the tools (the context is already in the prompt) and asks for structured output,
  // because the same request would fail the same way at temperature 0.
  let structured = false;
  let quota = opts.templatesOnly === true;
  let reason: 'BUDGET' | 'QUOTA' | 'LIMIT' | undefined =
    opts.templatesOnly === true ? (opts.reason ?? 'LIMIT') : undefined;
  // A sample document replays a recorded answer; anything else asks the model.
  const [docRow] = d.inv.docId
    ? await deps.db
        .select({ sha: documents.sha256 })
        .from(documents)
        .where(eq(documents.id, d.inv.docId))
    : [];
  const ids = docRow?.sha ? await idTokens(deps, d, ctxEx) : null;

  for (let n = 1; n <= 2 && accepted === null && !quota; n++) {
    attempts = n;
    try {
      const res = await callLlm(deps.llm, {
        purpose: 'agent',
        promptVersion: PROMPT_AGENT,
        system: PROMPTS[PROMPT_AGENT],
        prompt: buildPrompt(d, ctxEx, errors, context),
        schema: AgentModelOutput,
        stepKey: `explain:${invoiceId}:${n}`,
        invoiceId,
        ...(d.inv.batchId ? { batchId: d.inv.batchId } : {}),
        ...(structured
          ? { outputMode: 'schema' as const }
          : {
              tools: bindTools(deps, d, seen),
              maxSteps: AGENT_MAX_STEPS,
              outputMode: 'json' as const,
            }),
        maxOutputTokens: AGENT_MAX_OUTPUT_TOKENS,
        abortSignal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
        ...(docRow?.sha && ids
          ? {
              replay: {
                docHash: docRow.sha,
                // Not the attempt: only an accepted answer is recorded, so a replay asks for it first.
                kind: 'agent',
                meta: () => ids.enc([...seen]),
                deferRecord: true,
              },
            }
          : {}),
        onStep: (st) => {
          for (const c of st.toolCalls) {
            void deps.report({
              v: 1,
              type: 'agent.tool',
              invoiceId,
              tool: c.toolName,
              input: c.input,
            });
          }
        },
      });
      // A replayed answer carries the tokens of the batch it was recorded in, and the ids its
      // tools returned: put this batch's ids back before it is checked like any other answer.
      const output = res.replayed && ids ? (ids.dec(res.output) as AgentModelOutput) : res.output;
      if (res.replayed && ids && Array.isArray(res.meta)) {
        for (const x of ids.dec(res.meta) as string[]) seen.add(x);
      }
      const { result, errors: shape } = toCore(output);
      errors = [...shape, ...verifyAgent(result, vctx)];
      if (errors.length === 0) {
        accepted = result;
        // A live answer about a sample document is recorded only now that it has passed the checks.
        if (res.record && ids) await res.record(ids.enc(res.output));
      }
    } catch (e) {
      // A 429 that may pass is thrown: the Workflow retries the step with a growing delay, as it does
      // for extraction (decision 0044), and only the last resort stores the template.
      if (isTransientQuota(e)) throw e;
      if (e instanceof QuotaExhaustedError || e instanceof BatchBudgetError) {
        quota = true;
        reason = e instanceof BatchBudgetError ? 'BUDGET' : 'QUOTA';
        break;
      }
      // A schema or JSON failure is a failed attempt; anything else (network, 5xx) fails the step so the Workflow retries it.
      if (!(e instanceof Error && e.name === 'ModelOutputError')) throw e;
      errors = [e.message];
      structured = true;
    }
  }

  if (!accepted && !quota) {
    // Only the failed checks: they carry ids, codes and numbers, never document text.
    console.log(JSON.stringify({ ev: 'agent_unverified', invoiceId, errors: errors.slice(0, 6) }));
  }
  const rows = accepted
    ? accepted.perException.map((e) => ({
        id: e.exceptionId,
        summary: e.summary,
        action: e.suggestedAction,
        citations: e.citations as AgentCitation[],
      }))
    : ctxEx.map((e) => {
        const t = explainTemplate(e);
        return { id: e.id, summary: t.summary, action: t.suggestedAction, citations: t.citations };
      });

  const markerId = await exceptionId(invoiceId, 'AGENT_UNVERIFIED', 'invoice');
  const stmts = [
    ...rows.map((r) =>
      deps.db
        .update(exceptions)
        .set({
          explanation: r.summary,
          explanationSource: accepted ? 'agent' : `template:${reason ?? 'UNVERIFIED'}`,
          suggestedAction: r.action,
          citations: JSON.stringify(r.citations),
        })
        .where(eq(exceptions.id, r.id)),
    ),
    ...(accepted !== null || quota
      ? [deps.db.delete(exceptions).where(eq(exceptions.id, markerId))]
      : [
          deps.db
            .insert(exceptions)
            .values({
              id: markerId,
              invoiceId,
              code: 'AGENT_UNVERIFIED',
              severity: 'review',
              amountAtRiskPaise: 0,
              facts: JSON.stringify({}),
              explanation:
                'The assistant’s explanation could not be verified, so the standard wording is shown.',
              suggestedAction: 'hold',
              citations: JSON.stringify([{ kind: 'clause', clauseId: 'AP-7.2' }]),
              status: 'open',
              subject: 'invoice',
              createdAt: deps.now(),
            })
            .onConflictDoNothing(),
        ]),
  ];
  const [first, ...rest] = stmts;
  if (first) await deps.db.batch([first, ...rest]);
  if (accepted) {
    for (const r of rows) {
      await deps.report({ v: 1, type: 'agent.delta', invoiceId, text: r.summary });
    }
  }
  return {
    exceptions: rows.length,
    verified: accepted !== null,
    fallback: accepted === null,
    ...(reason ? { reason } : {}),
    attempts,
  };
}
