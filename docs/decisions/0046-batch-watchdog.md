# 0046: Batch watchdog

Date: 2026-12-28. Status: decided (requested by the user).

## Context
Replayed sample batches exposed batches that stayed in `processing` for good (lost or failed Workflow reports; the runtime's subrequest-depth limit, decision 0035 follow-up). Reports are now queued in the BatchAgent, but a batch must never depend on every report arriving.

## Decision
- `BatchAgent.start` schedules `watchdog` (Agents `schedule`): 5 minutes for a sample batch, 15 for an upload.
- First look: `resume()` asks the Workflow for the state of each pending instance, settles those that ended (report lost), starts pending ones again (harmless for existing ids) and runs an advance that never happened. If the batch is done, nothing more. Otherwise a second look is scheduled after the same wait.
- Second look: if still not done, `abandon(reason)`. Documents still waiting at ingest, and invoices still `extracted` at match, fail with reason `WATCHDOG_TIMEOUT` and the explanation in `invoice_failures.detail` (the UI already shows a document's failure reason). The batch becomes `failed` and `batch.done` is published with the counts as they stand.
- Exception: a batch that is only missing explanations (explain stage) is finished as `done`; the template sentence reads in their place (decision 0037), and its routing is complete.
- No contract or schema change: the reason travels on the document failures.

## Cleanup
`cleanupSamples` selects sample batches by age only, so stuck and failed sample batches go with the rest after 24 hours (tested).
