/**
 * D1 schema, written in Drizzle. The PRD's SQL is the contract this must generate (decision 0015
 * lists the differences). Migrations are generated from this file with drizzle-kit and committed.
 *
 * Conventions:
 * - Money is integer paise, quantities integer milli-units, rates basis points.
 * - Pipeline rows (invoices, lines, extractions, matches, exceptions, LLM calls) use deterministic
 *   ids (see ids.ts), so a retried Workflow step upserts the same row.
 * - Columns that sit in a UNIQUE key are NOT NULL with a default, because SQLite treats NULLs as
 *   distinct: `line_no` is 0 for a header field and `subject` is 'invoice' for an invoice-level
 *   exception.
 */
import { sql } from 'drizzle-orm';
import {
  blob,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';

// --- Batches and documents ---------------------------------------------------------------------

export const batches = sqliteTable(
  'batches',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    source: text('source'),
    status: text('status'),
    workflowId: text('workflow_id'),
    docCount: integer('doc_count'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    check('batches_source', sql`${t.source} IN ('upload','sample')`),
    check('batches_status', sql`${t.status} IN ('processing','done','failed')`),
  ],
);

/**
 * The showcase batch (decision 0054): a permanent, pre-reconciled sample batch that anyone can read.
 * It stays an ordinary `sample` batch in `batches`; being listed here is what makes it the showcase
 * (read routes, write and Ask refusals, no cleanup, no hold sweep). At most one row, enforced where it
 * is written (`registerShowcase`).
 */
export const showcase = sqliteTable('showcase', {
  batchId: text('batch_id')
    .primaryKey()
    .references(() => batches.id),
  createdAt: integer('created_at').notNull(),
});

export const documents = sqliteTable(
  'documents',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id').references(() => batches.id),
    filename: text('filename'),
    sha256: text('sha256'),
    kind: text('kind'),
    kindConfidence: real('kind_confidence'),
    pageCount: integer('page_count'),
    /** Key in `blobs`. */
    blobKey: text('blob_key').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    unique('documents_batch_sha').on(t.batchId, t.sha256),
    check('documents_kind', sql`${t.kind} IN ('po','grn','invoice','unknown')`),
  ],
);

/** Files as BLOBs (R2 needs a card; decision 0008). One row is at most 2,000,000 bytes. */
export const blobs = sqliteTable(
  'blobs',
  {
    key: text('key').primaryKey(),
    kind: text('kind'),
    size: integer('size').notNull(),
    sha256: text('sha256'),
    data: blob('data').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    check('blobs_kind', sql`${t.kind} IN ('pdf','spans')`),
    check('blobs_size', sql`${t.size} <= 1900000`),
  ],
);

// --- Masters: trusted system-of-record data, seeded ---------------------------------------------

export const vendors = sqliteTable('vendors', {
  id: text('id').primaryKey(),
  name: text('name'),
  gstin: text('gstin').unique(),
  stateCode: text('state_code'),
  pan: text('pan'),
  /** Peppered SHA-256 of the account number; the number itself is never stored. */
  bankAccountHash: text('bank_account_hash'),
  bankIfsc: text('bank_ifsc'),
});

export const purchaseOrders = sqliteTable('purchase_orders', {
  id: text('id').primaryKey(),
  docId: text('doc_id'),
  poNumber: text('po_number').unique(),
  vendorId: text('vendor_id').references(() => vendors.id),
  buyerGstin: text('buyer_gstin'),
  poDate: text('po_date'),
  totalPaise: integer('total_paise'),
});

export const poLines = sqliteTable(
  'po_lines',
  {
    id: text('id').primaryKey(),
    poId: text('po_id').references(() => purchaseOrders.id),
    lineNo: integer('line_no'),
    sku: text('sku'),
    hsn: text('hsn'),
    description: text('description'),
    uom: text('uom'),
    packSizeMilli: integer('pack_size_milli'),
    qtyMilli: integer('qty_milli'),
    unitPricePaise: integer('unit_price_paise'),
    gstRateBp: integer('gst_rate_bp'),
  },
  (t) => [index('po_lines_po').on(t.poId)],
);

export const grns = sqliteTable(
  'grns',
  {
    id: text('id').primaryKey(),
    docId: text('doc_id'),
    grnNumber: text('grn_number').unique(),
    poId: text('po_id').references(() => purchaseOrders.id),
    receivedDate: text('received_date'),
  },
  (t) => [index('grns_po').on(t.poId)],
);

export const grnLines = sqliteTable(
  'grn_lines',
  {
    id: text('id').primaryKey(),
    grnId: text('grn_id').references(() => grns.id),
    poLineId: text('po_line_id').references(() => poLines.id),
    qtyReceivedMilli: integer('qty_received_milli'),
    qtyRejectedMilli: integer('qty_rejected_milli'),
  },
  (t) => [index('grn_lines_grn').on(t.grnId), index('grn_lines_po_line').on(t.poLineId)],
);

// --- Invoices ----------------------------------------------------------------------------------

export const invoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id'),
    docId: text('doc_id'),
    vendorId: text('vendor_id'),
    poId: text('po_id'),
    invoiceNumber: text('invoice_number'),
    invoiceNumberNorm: text('invoice_number_norm'),
    invoiceDate: text('invoice_date'),
    supplierGstin: text('supplier_gstin'),
    buyerGstin: text('buyer_gstin'),
    placeOfSupply: text('place_of_supply'),
    taxablePaise: integer('taxable_paise'),
    cgstPaise: integer('cgst_paise'),
    sgstPaise: integer('sgst_paise'),
    igstPaise: integer('igst_paise'),
    totalPaise: integer('total_paise'),
    bankAccountHash: text('bank_account_hash'),
    bankAccountLast4: text('bank_account_last4'),
    status: text('status').notNull(),
    amountAtRiskPaise: integer('amount_at_risk_paise').default(0),
    requiredRole: text('required_role'),
    promptVersion: text('prompt_version'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('inv_batch_status').on(t.batchId, t.status),
    index('inv_dupe_number').on(t.vendorId, t.invoiceNumberNorm),
    index('inv_dupe_amount').on(t.vendorId, t.totalPaise, t.invoiceDate),
  ],
);

export const invoiceLines = sqliteTable(
  'invoice_lines',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id').references(() => invoices.id),
    lineNo: integer('line_no'),
    sku: text('sku'),
    hsn: text('hsn'),
    description: text('description'),
    uom: text('uom'),
    qtyMilli: integer('qty_milli'),
    unitPricePaise: integer('unit_price_paise'),
    taxablePaise: integer('taxable_paise'),
    gstRateBp: integer('gst_rate_bp'),
    taxPaise: integer('tax_paise'),
  },
  (t) => [index('invoice_lines_invoice').on(t.invoiceId)],
);

// --- Evidence and results ----------------------------------------------------------------------

/**
 * One row per extracted value. The key is the composite below and the table is WITHOUT ROWID
 * (migration 0005): a row is one B-tree write instead of three (table, primary key and unique
 * key). Field rows are the bulk of a batch's D1 writes (decision 0047). `id` is kept as a plain
 * column (deterministic, nothing looks it up).
 */
export const fieldExtractions = sqliteTable(
  'field_extractions',
  {
    id: text('id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    /** 0 is a header field. */
    lineNo: integer('line_no').notNull().default(0),
    field: text('field').notNull(),
    valueRaw: text('value_raw'),
    valueNorm: text('value_norm'),
    /** JSON int[] */
    spanIds: text('span_ids'),
    page: integer('page'),
    /** JSON [x, y, w, h] in PDF points */
    bbox: text('bbox'),
    confidence: real('confidence'),
    grounded: integer('grounded'),
    attempt: integer('attempt'),
    promptVersion: text('prompt_version').notNull(),
    /** Why grounding failed (UNKNOWN_SPAN, VALUE_NOT_IN_SPANS, NULL_WITH_SPANS, NULL_BUT_PRINTED, LOW_CONFIDENCE, ...); null when grounded. */
    failReason: text('fail_reason'),
  },
  (t) => [primaryKey({ columns: [t.invoiceId, t.lineNo, t.field, t.promptVersion] })],
);

export const lineMatches = sqliteTable(
  'line_matches',
  {
    id: text('id').primaryKey(),
    invoiceLineId: text('invoice_line_id'),
    poLineId: text('po_line_id'),
    score: real('score'),
    /** JSON { code, desc, price, qty } */
    scoreParts: text('score_parts'),
    status: text('status'),
    billedToDateMilli: integer('billed_to_date_milli'),
    receivedToDateMilli: integer('received_to_date_milli'),
  },
  (t) => [check('line_matches_status', sql`${t.status} IN ('matched','variance','unmatched')`)],
);

export const exceptions = sqliteTable(
  'exceptions',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id'),
    code: text('code'),
    severity: text('severity'),
    amountAtRiskPaise: integer('amount_at_risk_paise'),
    /** JSON of computed numbers */
    facts: text('facts'),
    explanation: text('explanation'),
    /** Where the sentence came from: `agent`, or `template:` and why (`QUOTA`, `BUDGET`, `LIMIT`, `UNVERIFIED`). */
    explanationSource: text('explanation_source'),
    suggestedAction: text('suggested_action'),
    approverRole: text('approver_role'),
    /** JSON */
    citations: text('citations'),
    status: text('status').default('open'),
    createdAt: integer('created_at'),
    /** A line id, a field name, or 'invoice'. NOT NULL so (invoice, code, subject) is unique. */
    subject: text('subject').notNull().default('invoice'),
  },
  (t) => [
    unique('exceptions_key').on(t.invoiceId, t.code, t.subject),
    check('exceptions_severity', sql`${t.severity} IN ('block','review')`),
  ],
);

// --- People, decisions, learning loop -----------------------------------------------------------

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    role: text('role'),
    /** From ap_policy.json at seed time. NULL means no limit (the CFO tier). */
    approvalLimitPaise: integer('approval_limit_paise'),
  },
  (t) => [check('users_role', sql`${t.role} IN ('clerk','manager','cfo')`)],
);

export const decisions = sqliteTable(
  'decisions',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id'),
    actorId: text('actor_id'),
    action: text('action'),
    reason: text('reason'),
    reviewMs: integer('review_ms'),
    createdAt: integer('created_at'),
  },
  (t) => [
    check(
      'decisions_action',
      sql`${t.action} IN ('approve','hold','reject','request_credit_note','release')`,
    ),
  ],
);

export const corrections = sqliteTable('corrections', {
  id: text('id').primaryKey(),
  invoiceId: text('invoice_id'),
  lineNo: integer('line_no'),
  field: text('field'),
  oldValue: text('old_value'),
  newValue: text('new_value'),
  actorId: text('actor_id'),
  createdAt: integer('created_at'),
  exported: integer('exported').default(0),
});

// --- Observability and evals --------------------------------------------------------------------

export const llmCalls = sqliteTable('llm_calls', {
  id: text('id').primaryKey(),
  batchId: text('batch_id'),
  invoiceId: text('invoice_id'),
  purpose: text('purpose'),
  model: text('model'),
  promptVersion: text('prompt_version'),
  provider: text('provider'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  /** Billed cost in micro-USD; 0 on free tiers (decision 0011). */
  costMicroUsd: integer('cost_micro_usd'),
  /** Reference price at the call date, micro-USD; null when no price covers the date. */
  paidEquivMicroUsd: integer('paid_equiv_micro_usd'),
  latencyMs: integer('latency_ms'),
  cacheHit: integer('cache_hit'),
  /** `live` (a provider request was made) or `replay` (a recorded response answered; decision 0043). */
  source: text('source').notNull().default('live'),
  /** Provider requests this call made, 429 retries included; 0 for a replay (decision 0044). */
  attempts: integer('attempts').notNull().default(1),
  /** Model steps in the last request: 1 for a plain call, more for the agent's tool loop. */
  steps: integer('steps').notNull().default(1),
  createdAt: integer('created_at'),
});

/**
 * Recorded model responses for the sample documents (decision 0043). `key` is
 * `docSha256|prompt@version|model|kind`; `record` is a JSON `ReplayRecord`.
 */
export const llmRecordings = sqliteTable('llm_recordings', {
  key: text('key').primaryKey(),
  record: text('record').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const evalRuns = sqliteTable('eval_runs', {
  id: text('id').primaryKey(),
  gitSha: text('git_sha'),
  split: text('split'),
  promptVersion: text('prompt_version'),
  models: text('models'),
  metrics: text('metrics'),
  gatesPassed: integer('gates_passed'),
  createdAt: integer('created_at'),
});

export const evalCaseResults = sqliteTable(
  'eval_case_results',
  {
    runId: text('run_id'),
    caseId: text('case_id'),
    invoiceId: text('invoice_id'),
    expected: text('expected'),
    actual: text('actual'),
    passed: integer('passed'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.caseId] })],
);

// --- Added after the PRD (decision 0015) --------------------------------------------------------

/**
 * Daily model usage, one row per model per Pacific-time date (Gemini's daily quota resets at
 * midnight Pacific). In D1 rather than KV because KV allows only 1,000 writes a day.
 */
export const modelUsage = sqliteTable(
  'model_usage',
  {
    model: text('model').notNull(),
    /** YYYY-MM-DD in America/Los_Angeles */
    pacificDate: text('pacific_date').notNull(),
    requests: integer('requests').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.model, t.pacificDate] })],
);

/**
 * Fixed-window request counters for the public routes: one row per (scope, bucket). The scope names
 * what is counted (`sample:ip:{ip}` per minute, `sample:day` per Pacific day) and the bucket is the
 * window. One conditional upsert counts and checks in a single statement (decision 0023). In D1,
 * not KV, because KV allows only 1,000 writes a day.
 */
export const requestCounters = sqliteTable(
  'request_counters',
  {
    scope: text('scope').notNull(),
    bucket: text('bucket').notNull(),
    count: integer('count').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.bucket] })],
);

/** Embeddings cached by text hash, so the same text is never embedded twice. */
export const embeddingCache = sqliteTable(
  'embedding_cache',
  {
    textHash: text('text_hash').notNull(),
    model: text('model').notNull(),
    dims: integer('dims').notNull(),
    /** Float32 values, little-endian */
    vector: blob('vector').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.textHash, t.model] })],
);

// --- Pipeline failures (T-18) -------------------------------------------------------------------

/**
 * Why an invoice is `failed` (NO_TEXT_LAYER, PARSE_CPU_LIMIT, EXTRACTION_FAILED, ...). The PRD's
 * `invoices` table has no column for it, and an additive table keeps the migration additive. One
 * row per invoice, an upsert on the invoice id.
 */
export const invoiceFailures = sqliteTable('invoice_failures', {
  invoiceId: text('invoice_id').primaryKey(),
  reason: text('reason').notNull(),
  detail: text('detail'),
  step: text('step'),
  createdAt: integer('created_at').notNull(),
});
