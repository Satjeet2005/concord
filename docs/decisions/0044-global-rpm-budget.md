# 0044: one per-minute model budget across all Workflow instances (2026-12-28)

## Context

The throttle was a sliding window held in memory, one per isolate. The fan-out (decision 0035) runs one
Workflow instance per document, so a fresh batch started its extractions together: 14 requests in 20
seconds against a 15 a minute limit, and every 429 was itself counted as a request. In T-26, 8 of 107
invoices failed with `PROVIDER_QUOTA` after three 429s, one of them the original of a planted duplicate
(`docs/evals/t26-test-split.md`).

## Options

1. The BatchAgent hands out start times. One owner, but every call site (extract, classify, agent
   steps, a reprocess) would have to ask it, and a request outside a batch would not.
2. A D1 counter shared by all instances (chosen). It is the mechanism already used for the per-IP and
   per-batch limits (decisions 0023, 0036), needs no new product and sits in `callLlm`, so every call
   goes through it.
3. A Durable Object queue. Exact, but a new moving part for the same effect.

## Decision

`D1Throttle` replaces the in-memory throttle in the Worker (the in-memory `Throttle` stays for tests and
scripts). The minute is cut into six ten-second slots; a slot holds `floor(rpm / 6)` requests, counted by one
atomic upsert in `request_counters` (scope `rpm:{model}`). A caller whose slot is full sleeps to the next one
with up to 1.5 s of jitter. Any 60 seconds touch at most seven slots, so the provider sees at most 14 at 12 a
minute. A gateway cache hit refunds its slot. Cost: one D1 write per model request.

A 429 that outlasts the in-call retries is now a transient `QuotaExhaustedError` (`transient`, also
recognised by its text after a Workflow step rethrows it). `extractStep` rethrows it, so the step retries
after 15, 30, 60, 120 and 240 seconds (five retries, timeout 10 minutes because a step may wait for a slot).
Only when all of that fails does the document get `PROVIDER_QUOTA`, and the stored detail is 400 characters
instead of 200 (the old cut hid why the fallback model was skipped). A daily quota already spent, a model
this runtime cannot build and a spent batch budget are not transient and fail at once as before.

## Consequences

A 40-document batch needs about 3.5 minutes of slots at 12 a minute instead of failing documents; the wait
is visible as a slow `extract` step. The slot rows are never read again after a minute: the daily cleanup
(decision 0043) deletes `rpm:` rows older than a day. Real-model throughput is bounded by the free tier, as
before; only the failure mode changes.
