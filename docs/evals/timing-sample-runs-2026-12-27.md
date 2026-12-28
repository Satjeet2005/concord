# Time per invoice: the two sample runs of 2026-12-27 (staging)

Read-only SELECTs on `concord-staging-db`: `batches`, `invoices`, `llm_calls`. Each sample batch is 40 documents (POs, receipts, invoices) and 14 invoices. Both ran on `gemini-3.5-flash-lite` (15 requests a minute on the free tier).

| | Run 1 (fresh) | Run 2 (gateway cache) |
| --- | --- | --- |
| Batch wall clock (created to completed) | 81 s | 45 s |
| Last invoice ingested (parse, classify, extract stored) | 22.6 s | 22.6 s |
| Average ingest per invoice, from batch start | 14.1 s | 13.1 s |
| First explanation call starts | 70 s | 38 s |
| Explained invoices done: p50 / p90 / max | 75 / 80 / 80 s (7 invoices) | 40 / 43 / 45 s (12 invoices) |
| Provider requests (batch counter) | 49 | 17 |

Model call latency: extract 4.2 s on average (7.8 s worst), agent 2.0 to 2.2 s, classify 1.0 to 1.4 s, a cached extract 0.25 s.

**What dominates.** Not the model: one extraction is about 4 s and one explanation about 2 s. A fresh batch sends 14 extractions and 2 classifications in the first 20 seconds, which is past Flash-Lite's 15 requests a minute. Run 1 got `429` on two invoices, retried, failed them (`PROVIDER_QUOTA`), and the match stage waits for every ingest instance to end, so the first explanation started at 70 s instead of 38 s. With the extractions cached (run 2) the same batch takes 45 s, and the remaining time is pipeline hand-offs: about 13 s average to ingest an invoice (a Workflow instance start, parse and D1 writes around a 4 s call) and about 15 s between the last ingest and the first explanation (the match stage, then one instance per exception invoice).

**What this means for the headline.** Per invoice, end to end: about 14 s to extract and store, about 40 s to a routed and explained exception when the provider is not throttling. A 14-invoice batch is 45 s warm and 81 s when the free-tier rate limit bites. "In seconds" holds for extraction and routing of one invoice, not for a fresh batch on the free tier; "under a minute for a batch" is what the numbers support.

**A caveat on the data.** `invoices.updated_at` cannot give a clean per-invoice routed time: any re-evaluation of a PO group (the release smoke test on staging, for one) rewrites it for every invoice in the group, even unchanged ones. The ingest times above come from `invoices.created_at` and the explanation times from `llm_calls.created_at`. Fixing the unneeded rewrite is a small change if wanted.
