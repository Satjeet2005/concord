# 0051: Workflow instances start six at a time, and a failed launch fails only its document

Date: 2027-01-02. Status: accepted (the user's decision, after the sample POST measurement in 0050).

## Context

The orchestrator started a stage's instances one after another, each a `RECONCILE.create` of about 0.5 s on staging: about 20 s for the 40 documents of a sample batch, half of its 40 s wall clock. A launch that threw also threw out of the whole stage change, so one bad launch stopped the rest from starting until the queue retried everything.

## Decision

1. `BatchOrchestrator` starts instances through a small pool, at most `LAUNCH_CONCURRENCY` (6, the number of simultaneous connections a Worker keeps open) at a time, in the same order as before. This applies to every stage and to every batch, sample or upload, and to the repeat start in `redrive`. Order does not matter: the next stage waits for every instance of the current one, and model calls share the one per-minute limiter (decision 0044).
2. A launch that throws is tried once more (starting an existing id is harmless). If it throws again, that instance is failed as if it had errored (`onInstancesDone` with a `launch failed: ...` reason), which fails its document at ingest and counts it finished; the others go on. The stage change no longer throws because of a launch.

## Consequences

One existing test changed: "a repeated report of the last instance re-runs an advance that threw" made the advance fail with a throwing launch, which no longer throws; it now makes the record write for the next stage fail once, which keeps what the test is for (an advance that threw is re-run by the repeated report). New tests: every document launches, never more than 6 at once (and 6 do run together), one failing launch fails only that document, a launch that fails once is retried, and a batch where every launch fails still moves on. A transient launch failure that repeats now costs a document (before, the queue retried the whole start); the retry inside the launch is the only protection against that.
