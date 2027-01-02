# 0053: Sample batches share the extraction rows of a document

Date: 2027-01-02. Status: accepted (PRD amendment, approved by the user the same day).

## Context

A sample batch writes about 1,406 D1 rows (decision 0047). On staging, a finished batch of 14 invoices (40 documents) holds 637 `field_extractions` rows: the largest single part, and all of it identical from one sample batch to the next, because the model's answer is replayed from a recording keyed by the document hash and the grounding is code. The write budget is 100,000 rows a day and sample batches may use 60% of it (decision 0052), so every row a batch does not write raises how many batches a day can run.

## Decision

1. The field rows of a document in a sample batch (the showcase is a sample batch) are written once, under the invoice id `@doc:{sha256 of the document}` in the same table (no schema change, no migration). Each batch's invoices read them from there. Invoice-level state stays per batch: `invoices`, `invoice_lines`, `line_matches`, `exceptions`, `decisions`, `corrections`, and a person's manual field rows (`prompt_version = 'manual'`).
2. Writing (`saveExtraction`) compares the new rows with what is stored for that document and prompt version and writes only the rows that are missing or differ. A batch that finds them unchanged writes none. A new model or new code for the same prompt version therefore rewrites the changed rows once, and every sample batch, the showcase included, shows the current evidence; the rows do not go stale and need no purge.
3. Reading goes through one function, `loadFieldRows(db, invoiceIds, only?)`: an invoice's own rows plus, for an invoice of a `sample` batch (the showcase is one), the shared rows of its document stamped with the invoice's id. An own row wins over a shared row with the same line, field and prompt version (rows written before this change, a correction). Real uploads never read or write shared rows, even for a PDF that equals a sample.
4. Cleanup is unchanged: it deletes a sample batch's rows by invoice id, so the shared rows stay. They are bounded (one set per sample document and prompt version, about 640 rows) and are what the next batch, and the showcase, read.
5. `POST /v1/invoices/:id/reprocess` on a sample or showcase invoice is "already done" when the invoice itself stands on that prompt version, not when any row of that version exists, since another batch may have written them.

## Measured

- **Locally**, five fixture invoices, counting `meta.rows_written` of every statement (a table row and each index entry count separately, as Cloudflare counts them): a cold batch (first after a change, writes the shared rows) 725 rows, a warm batch 253 rows, 472 shared rows. A test keeps it true: the warm batch writes at least as many rows fewer as there are shared rows.
- **On staging**, a finished batch of 14 invoices and 40 documents holds 637 `field_extractions` rows, and the shared store after the first batch on the new build holds exactly 637 rows for 14 documents. The field rows are one write each (`WITHOUT ROWID`), so a warm sample batch writes about 637 fewer rows than the 1,406 measured on 2026-12-29 (decision 0047): about 770, or 45% fewer. Per-query totals from `wrangler d1 insights` over the day agree on the split (`field_extractions` inserts 21,805 of 53,501 rows written by the top 112 queries, 41%), but insights lag and roll, so they are not precise per batch. The first batch after the deploy (the deploy E2E) was cold and wrote the 637 shared rows once; the first warm batch on staging is the showcase's creation, and its figure will be added to the report that follows.
- **What it allows** (proposal, not applied): at about 770 rows a batch the 60% rule gives `floor(60000 / 770) = 77` batches a day in place of 42; using 900 rows as a margin for the decisions a visitor makes and the variance insights show, `floor(60000 / 900) = 66`, for example public 60 and internal 6. Raising the cap changes `D1_ROWS_PER_SAMPLE_BATCH` in `sample-budget.ts`, the limits default and `config:limits`; it waits for the user's OK and for one warm batch measured on staging.

## Consequences

A warm sample batch writes about 45% fewer D1 rows. The first batch after a deploy, or after a new prompt version or model, writes the shared rows once (a cold batch costs as before). Tests: the second batch writes no field row (counted with triggers) and reads the same fields; a real batch of the same files keeps its own rows and never sees shared ones; an own row wins; a person's correction on one batch does not reach another; a shared row that no longer matches is rewritten (one write); cleanup keeps the shared rows; a warm batch writes fewer rows than a cold one by at least the shared rows. Seven mutants of the writer and reader were killed.
