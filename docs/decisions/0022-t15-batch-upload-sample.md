# 0022. T-15 batch, upload and sample endpoints

Date: 2026-12-18 · Status: accepted (assumptions below await the user's confirmation)

## Decisions

- **Routes:** `POST /v1/batches`, `PUT /v1/batches/:id/files`, `POST /v1/batches/:id/start`, `GET /v1/batches/:id`, `POST /v1/batches/sample`, and `PUT /v1/samples` (CI token, loads sample PDFs). Contracts in `packages/contracts/src/batches.ts`.
- **Auth:** every batch route needs a user bearer token (KV `auth:token:{sha256}`, decision 0005), except `POST /v1/batches/sample`, which is public and limited to 10 per minute per IP (`cf-connecting-ip`). *Assumption:* the PRD says "demo visitor, one call" and rate-limits by IP, so it reads as public.
- **Batch status:** `created` (stored as NULL) until `/start` sets `processing`. The table has no `created` value, so the API maps NULL to `created`.
- **Upload:** `application/pdf` only; the body is read with a cap so an oversized or length-less upload is never buffered whole; `%PDF-` magic; SHA-256; dedupe within the batch answers 201 with `deduped: true` (the PRD table says 201); `docId = det_id('doc', batchId, sha256)` and the insert is `ON CONFLICT DO NOTHING`, so a retried upload adds nothing. The 51st distinct file gets 409 `INVALID_STATE`. Files cannot be added after start.
- **Start:** creates one Workflow instance whose id is the batch id (a second start finds the same instance), then sets `processing`, `workflow_id` and `doc_count`. Starting twice is idempotent; starting an empty batch is 409. *Until T-18* the call goes straight to the `RECONCILE` binding; T-18 puts the BatchAgent in front of it. The Workflow class is still the T-02 placeholder, so on staging a started batch stays `processing`.
- **Sample:** documents point at `blobs` rows keyed `samples/{caseId}/{file}` (no copy; identical files collapse on SHA-256). The loader is `scripts/load-samples.ts` (dev split only: the first clean case plus the first case for each injection type).
- **Not in T-15:** `GET /v1/batches/:id/invoices` (US-04) and `GET /v1/documents/:id/pdf` stay with their tickets.

## Tests

Integration tests run the real Hono app on a local D1 with a fake KV, rate limiter and Workflow (`apps/api/test/batches.test.ts`, `helpers/env.ts`). 9 hand mutations: 8 caught, 1 equivalent.
