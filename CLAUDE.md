# CLAUDE.md: Concord

Concord is an AI three-way-match agent for Indian accounts payable: it reads invoices, matches them to purchase orders and goods receipts, checks GST, and routes only the exceptions to a person. It runs on Cloudflare Workers.

The full spec is `docs/PRD.md`. Read the PRD section a ticket depends on before you start that ticket. This file holds the rules that apply to every session.

## Current phase

Pre-UI: PRD milestones M0 to M5, tickets T-01 to T-27.

- `apps/web` stays an empty placeholder. Do not write UI, styling, design-system or frontend code until T-27 is done **and** I say the UI phase has started.
- Backend-only pieces that the UI will need later (API routes, event schema, metrics endpoints) are in scope.

## How to work

1. One ticket at a time, in PRD order unless I say otherwise. Start each ticket by restating its "Done when" check and listing the files you expect to touch.
2. In `packages/core`, write the tests first, then the code.
3. Before calling a ticket done, run `pnpm check`, plus `uv run pytest` if Python changed, plus the ticket's own check. Report the real results, failures included.
4. End each ticket with a short report: what changed, checks and results, decisions still open, next ticket. Then wait for my go before starting the next ticket.
5. If the PRD is ambiguous or contradicts itself, ask. If you think the PRD is wrong, say so and propose a change; never deviate silently.
6. After 2 failed attempts at the same problem, stop and tell me what you tried and what you suspect.
7. Keep replies short. Don't paste whole files back to me; point to paths and line ranges.

## Speed mode (from 2026-12-26, T-18 to T-24)

1. Work through M3 and M4 (T-18 to T-24) without waiting for a go between tickets.
2. Standing approvals: merge `--no-ff` to `main`, push, and deploy staging whenever `pnpm check` exits 0; additive-only staging migrations (apply them, put the SQL in the report); read-only remote SELECTs.
3. Stop and ask only for: anything on the Ask-first list (new dependency, third-party service, API or contract change beyond the PRD); destructive operations; a gate that fails twice; any real-model run over 50 requests.
4. Reports: at most 15 lines per ticket: the Done-when result, key numbers, decisions needed. Details go in decision records.
5. Mutation checks only for `packages/core` and grounding; skip them for glue code.
6. Evals: tests use the mock model. Re-check changes with `--rescore` (free) and small slices. Full dev runs only at milestone ends.
7. The UI is built in a separate worktree by another session. Do not edit `apps/web` or `docs/design`. If the API contract changes, say so in the report.

## Decisions you must ask me about

Ask before choosing, installing or wiring up any of the following, **even when the PRD names a default**. PRD defaults are proposals until I confirm them.

- AI model provider and model ids (classification, extraction, exception agent, Ask)
- Embedding model, chunking approach or chunking library/provider, and vector store
- Whether to route model calls through an AI gateway, and which one
- Any third-party service, API or SaaS: anything that needs an account, an API key, or may cost money. This includes enabling Cloudflare products not yet in use (Vectorize, Workers AI, AI Gateway, Queues, Browser Rendering, and so on)
- Any runtime or dev dependency that is not in the Approved stack list below
- Auth approach, a different database or ORM, or a different hosting or deploy target
- Any change to the API contract or event schema after T-24
- Anything that changes a PRD gate, metric, scope item or exception code

**How to ask**

- One message, numbered questions. Batch everything you can foresee for the current milestone.
- For each question: 2 or 3 options, each with a one-line trade-off (cost, effort, lock-in, fit with Cloudflare Workers), and your recommendation first with the reason.
- Then wait. Don't pick for me because I'm slow to answer.
- While a decision is pending, keep building the parts that don't depend on it, behind an interface (`ModelProvider`, `Embedder`, `Chunker`, `VectorStore`), and tell me which parts are blocked.
- After I answer, write `docs/decisions/NNNN-short-title.md` (context, options, decision, date) and add a row to the Decisions log at the end of this file.

## Approved stack (no need to ask)

These come from the PRD and are settled. Use the current stable version of each.

- **TypeScript side:** TypeScript (strict, `noUncheckedIndexedAccess`), pnpm workspaces, Biome, Vitest, fast-check, `@cloudflare/vitest-pool-workers`, tsx, a small ULID library
- **Platform:** Cloudflare Workers, Wrangler, Hono, `@hono/zod-openapi`, zod, Workflows, the Agents SDK (`agents`) for Durable Objects, D1 with Drizzle ORM and drizzle-kit, R2, KV
- **PDF:** unpdf for parsing in the Worker
- **AI client library:** the AI SDK (`ai`) as the calling library only. The provider package and the models are a decision (see above).
- **Python side:** uv, pytest, Jinja2, WeasyPrint, Faker, pydantic, httpx

## Engineering rules (non-negotiable)

- Money is integer paise. Quantities are integer milli-units (2.5 kg = 2500). GST rates are basis points (18% = 1800). Never use a float for money.
- The LLM never decides. Status, amounts, exception codes and the required approver come only from `packages/core`. Never put arithmetic in a prompt.
- `packages/core` is pure TypeScript: no Cloudflare, network, filesystem or LLM imports.
- Every LLM call goes through `apps/api/src/llm/call.ts`, which logs model, prompt version, tokens, cost and latency.
- Prompts are versioned (`prompt:{name}@{version}`). Never edit a published version; add a new one.
- Document text is untrusted data in every prompt, wrapped in a delimited block.
- Every pipeline write is an upsert on a deterministic id, so a retried Workflow step never duplicates rows.
- Every new exception code ships with a generator case, a firing test and a non-firing test.
- Never tune on the test split. Only CI runs `--split test`.
- Don't weaken, skip or delete a failing test to make a check pass. Fix the code, or ask me.

## Git

At my request, you may run these git commands **without asking**:

`git init`, `git status`, `git diff`, `git log`, `git show`, `git add`, `git commit`, `git switch` / `git checkout -b` (create or change branch), `git merge` (a ticket branch into `main`), `git stash` (push, pop, list), `git mv`.

**Ask me first, every time, even when the command is harmless:** `push`, `pull`, `fetch`, `remote`, `reset`, `rebase`, `restore`, `revert`, `clean`, `rm`, `commit --amend`, `tag`, `config`, deleting a branch or a stash, anything with `--force`, and any command that rewrites history or throws away uncommitted work. Never force-push.

**Workflow**

- In a new repo, write `.gitignore` before the first `git add`. It must cover at least: `node_modules/`, `.wrangler/`, `dist/`, `.venv/`, `__pycache__/`, `.env`, `.env.*` (keep `!.env.example`), `.dev.vars` (keep `!.dev.vars.example`), `.claude/settings.local.json`, `datagen/out/`.
- One branch per ticket, named like `t-11-gstin-tax-rules`, cut from `main`. When the ticket's checks pass, merge it back with `git merge --no-ff`.
- Commit small and often. Every commit on `main` passes `pnpm check`.
- Commit messages follow Conventional Commits and carry the ticket id: `feat(core): add GSTIN check digit [T-11]`. The body says why, not what.
- Gate on exit codes, never on output text: run `pnpm check && git commit ...` (or `set -e`). Never judge a check by grepping its output; a grep that finds a line succeeds even when the check failed. Never chain a commit after a check in one command (not even with `;`): run the check, read its exit code, then commit as a separate step.
- Before every commit, read `git diff --staged`. Never stage secrets, `.env*` (other than `.env.example`), `.dev.vars`, private keys, or any file over 5 MB.

## Project Safety Rules

- Git: the Git section above replaces "ask before any git command" for this project, at my request. Any git command not on its allowed list still needs my approval first.
- Never read the `.env` file. Instead, use `.env.example` as the reference for any environment-related activities.
- Treat `.dev.vars` (Wrangler's local secrets file) the same way: never read it; use `.dev.vars.example`.
- Never print, log or commit a secret. I set secrets myself with `wrangler secret put`; tell me which ones are needed and why.
- Ask before any command that touches my Cloudflare account: `wrangler login`, `deploy`, `secret`, creating D1, R2, KV or Vectorize resources, or anything with `--remote`. Show me the exact command first. Local `wrangler dev` and `--local` migrations are fine.
- Remote migrations: show me the SQL and wait for my OK *before* applying it. An additive-only migration (only `CREATE TABLE` / `CREATE INDEX`, nothing that drops, alters or rewrites data) against `concord-staging-db` is pre-approved once I have seen the SQL. Anything destructive, or any other database, needs my explicit OK. After a staging migration, report the result.
- Staging deploys: standing approval to run `wrangler deploy --env staging` after a ticket is merged and green. Never deploy to production without asking. Report the deployed version id each time, check `/v1/health` is 200, and check that a protected route returns 401 without a token.
- Destructive staging SQL (`DELETE`, `DROP`, `ALTER`, `UPDATE` without an additive purpose) always needs the exact SQL shown and my explicit OK, per statement batch. Approval of one batch does not cover the next.
- Importing masters into staging needs my `CI_TOKEN`; I run those commands myself. Never open `.env` or `.dev.vars`.

## AI_REVIEW.md

When a test, type check or review shows that code you wrote was wrong, add an entry to `AI_REVIEW.md` with: date, ticket, what the code did, how it was caught, and the test added. Mark each entry `status: draft`. I confirm or edit entries myself; never mark one confirmed.

## Commands

Keep this list accurate as commands become real; mark anything not built yet as `(planned)`.

- `pnpm install`: install workspace dependencies
- `pnpm check`: Biome, `tsc -b`, Vitest
- `pnpm test`: Vitest only
- `pnpm tsx scripts/export-replay.ts`: copies the recordings a real sample run left in staging `llm_recordings` into `apps/api/config/replay/` (read-only SELECT); `pnpm tsx scripts/check-replay.ts`: exit 1 unless every sample invoice has a recording for the current prompt and model (gates `deploy:staging`)
- `pnpm tsx scripts/push-config.ts --target local|staging [--only limits,models] [--dry-run]`: validate limits and models with their zod schemas and write them to KV (decision 0040)
- `pnpm format`: Biome with `--write`
- `uv sync`: install Python workspace dependencies
- `uv run pytest`: Python tests (datagen and evals)
- `uv run ruff check .` and `uv run ruff format --check .`: Python lint and format
- `pnpm --filter @concord/api dev`: run the Worker locally with Wrangler (`wrangler dev --local`; the bindings need setup, see `docs/setup-cloudflare.md`)
- `pnpm --filter @concord/api db:generate`: drizzle-kit writes a new SQL migration into `apps/api/migrations/` (commit it; never edit an applied one)
- `pnpm --filter @concord/api db:migrate:local`: apply migrations to the local D1 (`wrangler d1 migrations apply DB --local`)
- `pnpm tsx scripts/import-masters.ts --split dev`: load a generated split's masters through `POST /v1/masters/import` and check the rows sent against `manifest.json` (dev and test share one vendor master, so database totals are only a lower bound) (needs `CONCORD_BASE_URL` and `CONCORD_CI_TOKEN` in the environment)
- `node --env-file=.env --import tsx scripts/load-samples.ts`: load the sample batch's PDFs into `blobs` through `PUT /v1/samples` (needs rendered dev PDFs, `CONCORD_BASE_URL`, `CONCORD_CI_TOKEN`)
- `node --env-file=.env --import tsx scripts/check-blob-limit.ts`: finding F14 on a deployed API (uploads 1,900,000 and 1,900,001 bytes; needs `CONCORD_TOKEN_CLERK`)
- `node --import tsx scripts/measure-parse-cpu.ts`: parse CPU per layout in Node (finding F1; needs rendered dev PDFs)
- `node --env-file=.env --import tsx scripts/eval-extract.ts --slice 30`: T-17 offline extraction accuracy on the dev split through AI Gateway (needs `GOOGLE_GENERATIVE_AI_API_KEY`, `AI_GATEWAY_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; optional `AI_GATEWAY_ID`); drop `--slice` for the whole split; `--oracle` runs the same path with no network; refuses `--split test`
- `node --import tsx scripts/eval-extract.ts --rescore <report.json>`: grounding, repair accounting and scoring again from the model output a report stored (reports from T-17b on); no provider request, no key
- `node --import tsx scripts/downstream-check.ts --report <report.json> [--simulate-payee]`: runs the extracted values (not the labels) through `evaluateSequence` and `route` on the dev split; route accuracy, per-code precision and recall, false approvals (exit 2 if any)
- `pnpm tsx scripts/seed-auth.ts --target local|staging`: seed the demo users and token hashes (needs `CONCORD_TOKEN_CLERK`, `CONCORD_TOKEN_MANAGER`, `CONCORD_TOKEN_CFO`; never prints them)
- `uv run python -m datagen.masters_fixture --write`: regenerate the masters sample that the API tests read
- `uv run evals --split dev --base-url <url> --slice 30 --baseline evals/baseline/dev.json --comment-file c.md`: T-25 gate: exit 1 when any metric is worse by more than 2 points against the baseline report from main; writes the PR comment
- `node --import tsx scripts/eval-gate.ts [--write-baseline]`: T-25 PR gate: re-scores `evals/baseline/dev-raw.json` with the current code, checks the rules and routing, compares with `evals/baseline/dev.json`; needs the generated dev split; zero requests
- `pnpm e2e`: end-to-end smoke test against a running API (planned)
- `uv run datagen --seed 42`: write vendors, catalogue and 200 cases, 120 of them with injections (masters, PDFs, labels, manifest) to `datagen/out/{dev,test}` (about 6 minutes; add `--no-pdf` or `--limit N` for a quick run)
- `uv run pytest -m full`: render all 200 cases and check every PDF's text layer with `unpdf` (needs `pnpm install`; about 4 minutes; skipped by default)
- `node scripts/check-text-layer.mjs datagen/out/dev`: the text-layer check on its own
- `uv run python -m datagen.evaluate_fixture --write`: regenerate the dev-case fixture that the full rule evaluator tests read
- `uv run python -m datagen.matching_fixture --write`: regenerate the dev-invoice fixture that the line matching tests read
- `uv run python -m datagen.rules_fixture --write`: regenerate the dev-invoice fixture that the GST rule tests read
- `uv run python -m datagen.gstin_fixture --write`: regenerate the cross-language GSTIN fixture
- `uv run python -m datagen.policy --write`: regenerate `apps/api/config/policy/` (policy markdown and JSON)
- `uv run evals --split dev --stub`: score the built-in everything-`ready` stub and write `evals/reports/` (T-09)
- `uv run evals --split dev --base-url <url>`: score a real API (needs `CONCORD_CI_TOKEN`; `--rpm` parses but is not applied until the pipeline makes model calls)
- `node --import tsx scripts/policy-rag.ts index|eval`: T-20 index the policy and dev contracts into the staging Vectorize index, or measure recall@3 on the 30 labelled questions (wrangler login, remote bindings)
- `pnpm export-corrections`: turn reviewer corrections into dev-split cases (planned)

## Repo map

- `apps/api`: Hono Worker: routes, ReconcileWorkflow, BatchAgent, LLM wrapper, RAG, Drizzle schema
- `apps/web`: empty until the UI phase
- `packages/core`: pure rules: normalisers, GSTIN, tax math, matching, Hungarian, duplicates, routing, agent verification
- `packages/contracts`: zod schemas shared by API and UI: DTOs, events, extraction schemas
- `datagen/`: Python synthetic data generator and templates
- `evals/`: Python eval runner and reports
- `scripts/`: e2e and seed scripts
- `docs/`: PRD, decisions, setup notes

## Decisions log

| #    | Date       | Decision                                                                                  | Record                                                      |
| ---- | ---------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 0001 | 2026-12-17 | Gemini free tier (`@ai-sdk/google`) via AI Gateway; Flash-Lite pipeline, Flash for Ask; Workers AI `gpt-oss-20b` fallback; synthetic data only | `docs/decisions/0001-model-provider-free-tier.md`           |
| 0002 | 2026-12-17 | Cloudflare AI Gateway, free plan, caching on                                              | `docs/decisions/0002-ai-gateway-caching.md`                 |
| 0003 | 2026-12-17 | Workers AI bge-base-en-v1.5 embeddings cached in KV; hand-written chunker; Vectorize      | `docs/decisions/0003-embeddings-chunking-vector-store.md`   |
| 0004 | 2026-12-17 | Extra deps (`workers-types`, `ruff`, AI provider packages), stock GitHub Actions, no remote yet | `docs/decisions/0004-dependencies-ci-git.md`                |
| 0005 | 2026-12-17 | Auth: bearer demo tokens in KV                                                            | `docs/decisions/0005-auth-bearer-demo-tokens.md`            |
| 0006 | 2026-12-17 | Throttle to 80%, KV daily usage by Pacific date, fallback chain, eval request budget      | `docs/decisions/0006-free-tier-throttling-and-quota.md`     |
| 0007 | 2026-12-17 | PRD amendments 1 to 16                                                                    | `docs/decisions/0007-prd-amendments.md`                     |
| 0008 | 2026-12-17 | Files stored as BLOBs in D1 behind `BlobStore` (R2 needs a card); max upload 1.9 MB                       | `docs/decisions/0008-files-in-d1-not-r2.md`                 |
| 0009 | 2026-12-17 | T-04 master data: 38 GST state codes, shared GSTIN fixture, vendor and catalogue shape    | `docs/decisions/0009-t04-master-data-choices.md`            |
| 0010 | 2026-12-17 | T-05 case generation: clean cases first, per-vendor look, partial delivery, tax split, text-layer check | `docs/decisions/0010-t05-case-generation-choices.md`        |
| 0011 | 2026-12-17 | Gemini reference prices in micro-USD with effective dates (3.8 Flash doubles 2027-01-01); standard tier | `docs/decisions/0011-gemini-reference-prices.md`             |
| 0012 | 2026-12-17 | T-06 injections: pairing schedule, label rules, and the PRD gaps the labels assume | `docs/decisions/0012-t06-injections-and-labels.md`          |
| 0013 | 2026-12-17 | T-07 policy markdown and JSON from one source, AP-N.M clause ids, per-vendor contracts with dated rate cards | `docs/decisions/0013-t07-policy-and-contracts.md`            |
| 0014 | 2026-12-17 | `receiptHoldDays` in the policy JSON; chunker budget 400 tokens at 3 chars per token, split by row groups | `docs/decisions/0014-receipt-hold-and-chunk-budget.md`       |
| 0015 | 2026-12-17 | T-08 schema: 21 tables, usage counters and embedding cache in D1, micro-USD costs, deterministic ids, masters import | `docs/decisions/0015-t08-d1-schema.md`                       |
| 0016 | 2026-12-17 | T-09 eval runner: polling not WebSocket, per-invoice keys, in-process stub, false-approval definition open | `docs/decisions/0016-t09-eval-runner-choices.md`            |
| 0017 | 2026-12-17 | T-10 normalisers: uppercase UOM, invoice-number rule keeps `-` between adjacent digit runs, staging cleanup rule | `docs/decisions/0017-t10-normaliser-rules.md`               |
| 0018 | 2026-12-17 | T-11 GST rules: exact BigInt mul-div, amount at risk for TAX_MATH_ERROR and slab-only GST_RATE_INVALID, rule inputs, dev fixture | `docs/decisions/0018-t11-gst-rules.md`                      |
| 0019 | 2026-12-17 | T-12 matching: integer scores, exact lexicographic tie-break, injected similarity, dev fixture, second pass not covered by the generator | `docs/decisions/0019-t12-line-matching.md`                  |
| 0020 | 2026-12-17 | T-13 evaluator: s_qty scores on ordered quantity, duplicates suppress receipt codes too, golden invoices, amount-at-risk formulas | `docs/decisions/0020-t13-evaluator.md`                      |
| 0021 | 2026-12-18 | T-14 routing: asOf passed in, hold counts from received date, waived exceptions never make an invoice ready; hold-expiry mechanism proposed, not chosen | `docs/decisions/0021-t14-routing.md`                        |
| 0022 | 2026-12-18 | T-15 batches: public rate-limited sample, `created` status, 50-file cap, idempotent start, sample loader | `docs/decisions/0022-t15-batch-upload-sample.md`              |
| 0023 | 2026-12-18 | F6: D1 request counters replace the rate-limit binding; per-IP limit plus a global daily cap on sample batches, in `config:limits` | `docs/decisions/0023-f6-d1-request-counters.md`                |
| 0024 | 2026-12-18 | T-16 parse on unpdf behind `PdfTextExtractor`; T-16b custom fail-closed extractor (unpdf fallback, 10 ms cold median gate); F1 measured | `docs/decisions/0024-t16-parse-on-unpdf-then-custom-extractor.md` |
| 0025 | 2026-12-18 | T-17: offline accuracy gate via AI Gateway, derived tax totals from HSN rows, `NULL_WITH_SPANS`, critical fields | `docs/decisions/0025-t17-extraction-choices.md` |
| 0026 | 2026-12-18 | Tally line GST rate: derived from the printed tax total when one slab fits; else invoice-level check against PO rates, or against the slabs alone with no PO (10-line cap) | `docs/decisions/0026-tally-implied-gst-rate.md` |
| 0027 | 2026-12-18 | Flat `{f,l,v,s,c}` extraction schema (Gemini refused the nested one), every provider request counted, 4xx never retried, batch aborts on a provider 4xx | `docs/decisions/0027-flat-extraction-schema-and-request-accounting.md` |
| 0028 | 2026-12-26 | T-16b custom text extractor merged; paired CPU gate missed on tally cold (0.37, 54 ms) and minimal warm (0.65); custom beat unpdf on every cell | `docs/decisions/0028-t16b-custom-text-extractor.md` |
| 0029 | 2026-12-26 | T-18: pipeline in `src/pipeline`, parse before classify, `invoice_failures` table, BatchAgent and AgentWorkflow, agent WebSocket auth by `?token=` | `docs/decisions/0029-t18-pipeline-agent-workflow.md` |
| 0030 | 2026-12-26 | T-19: match groups by PO or vendor across batches, token Jaccard only (no embeddings), `FIELD_UNVERIFIED`, TAX_MATH_ERROR on null total open | `docs/decisions/0030-t19-match-route.md` |
| 0031 | 2026-12-26 | WebSocket auth via Sec-WebSocket-Protocol (`concord.v1`, `bearer.<token>`), no query token; chained routes and `AppType` for `hc` | `docs/decisions/0031-ws-auth-and-typed-client.md` |
| 0032 | 2026-12-26 | Unverified totals suppress TAX_MATH_ERROR checks that read them; line matching stays Jaccard-only (embeddings for policy RAG only); account id as a var; two items move to T-26 | `docs/decisions/0032-t19-followups.md` |
| 0033 | 2026-12-26 | T-20: hand chunker, Workers AI + Vectorize behind `Embedder`/`VectorStore`, `searchPolicy`, reindex route; recall@3 0.967 | `docs/decisions/0033-t20-policy-retrieval.md` |
| 0034 | 2026-12-26 | T-21: `verifyAgent` and templates in core, flat agent schema, tool loop in `callLlm`, retry then template plus `AGENT_UNVERIFIED`, explain step after routing | `docs/decisions/0034-t21-exception-agent.md` |
| 0035 | 2026-12-27 | Fan-out: one Workflow instance per document, PO group and exception invoice, ordered by the BatchAgent (Free-plan subrequest limits, finding F15); subrequest meter | `docs/decisions/0035-fan-out-workflow-instances.md` |
| 0036 | 2026-12-27 | Per-batch Gemini request budget (80, D1 gate, cache hits refunded), BUDGET/PROVIDER_QUOTA behaviour, agent context pre-assembled, `agent.exception@v3`, 3 steps | `docs/decisions/0036-batch-request-budget-and-agent-context.md` |
| 0037 | 2026-12-27 | T-22: `decide()` in core, manual holds are the person's, manual field rows, stale explanations cleared, reprocess instance per document and version | `docs/decisions/0037-t22-decisions-corrections-reprocess.md` |
| 0038 | 2026-12-27 | T-23: Ask answers verified before streaming (`verifyAsk`), metrics definitions, eval runs on existing tables, U-GAPS check | `docs/decisions/0038-t23-ask-metrics-evals.md` |
| 0039 | 2026-12-27 | T-24: OpenAPI built from the contracts' schemas (routes stay plain Hono), served at `/v1/openapi.json`, CI drift check; contracts 1.0.0 with a hash freeze test | `docs/decisions/0039-t24-openapi-and-contract-freeze.md` |
| 0040 | 2026-12-27 | Config is pushed by `scripts/push-config.ts`, not API routes (`PUT /v1/config/*` removed from the PRD); REST decisions and corrections publish `invoice.status` through the BatchAgent | `docs/decisions/0040-config-script-and-rest-events.md` |
| 0041 | 2026-12-27 | T-25: free PR gate re-scores committed raw model output (2-point rule, no false-approval rise), PR comment via `gh`; real-model gate manual | `docs/decisions/0041-t25-eval-gate.md` |
| 0042 | 2026-12-27 | `release` decision (manual hold: any role; credit-note hold: manager+), routed again to ready or exception, never touchless; `allowedDecisions` in core; contracts 1.1.0; decisions CHECK migration needs staging OK | `docs/decisions/0042-release-decision.md` |
| 0043 | 2026-12-28 | Sample batches replay recorded model responses (key doc hash, prompt, model, kind), isolated scope, 24 h cleanup cron, daily cap 300; recordings bundled and CI-checked | `docs/decisions/0043-sample-replay-isolation-cleanup.md` |
| 0044 | 2026-12-28 | One per-minute model budget across all Workflow instances (D1 ten-second slots), a 429 that outlasts the in-call retries is retried by the step (15 s to 240 s) before `PROVIDER_QUOTA` | `docs/decisions/0044-global-rpm-budget.md` |
| 0045 | 2026-12-28 | `AWAITING_DOCUMENT` hold: an invoice whose vendor has a failed document in the batch goes `on_hold` (no expiry, auto-clears on reprocess, manager+ release); contracts 1.2.0 | `docs/decisions/0045-awaiting-document-hold.md` |
| 0046 | 2026-12-28 | Batch watchdog: a batch in processing is resumed once after 5 min (samples) or 15 min (uploads), then failed with `WATCHDOG_TIMEOUT` on its documents; explain-only gaps finish as done | `docs/decisions/0046-batch-watchdog.md` |
| 0047 | 2026-12-28 | T-33: DO and D1 write budget per sample batch (state in memory, untracked Workflows, one drain, `WITHOUT ROWID`, indexes), sample cap 50 per UTC day, explanation source recorded | `docs/decisions/0047-write-budget.md` |
| 0048 | 2026-12-29 | Visitor token: `POST /v1/batches/sample` returns a 24 h bearer token bound to that sample batch (read, WebSocket, decisions as the role in `X-Concord-Role`, Ask under a shared daily cap of 10, per-token rate limit); contracts 1.3.0 with `supplierName` | `docs/decisions/0048-visitor-token.md` |
| 0049 | 2026-12-30 | Visitor token reads Impact for its own batch only; eval runs are public (per-IP limit) with `kind`, `heldOut`, `label`, `note`; the four committed headline runs are backfilled, CI PR runs hidden; contracts 1.4.0 | `docs/decisions/0049-impact-evals-public.md` |
| 0050 | 2026-12-30 | The sample POST answers after the batch row and the token (server 0.4 to 0.8 s, was 21 to 23 s); documents and Workflow launches run in the BatchAgent's queue after the answer; a failed start marks the batch `failed`; `Server-Timing` on the response | `docs/decisions/0050-sample-background-start.md` |
| 0051 | 2027-01-02 | Workflow instances start at most 6 at a time (sample and upload batches, every stage); a launch is retried once and a second failure fails only that document | `docs/decisions/0051-bounded-launch-concurrency.md` |
| 0052 | 2027-01-02 | The CI token draws on its own daily sample budget (6), never a public slot; public 36 + internal 6 fit the 60% write rule (42), enforced by `push-config`; the deploy E2E needs `CONCORD_CI_TOKEN`; contracts 1.5.0 | `docs/decisions/0052-internal-sample-budget.md` |
| 0053 | 2027-01-02 | Sample and showcase batches share a document's `field_extractions` (written once under `@doc:{sha256}`, rewritten only when they differ, read through `loadFieldRows`); invoice state stays per batch | `docs/decisions/0053-shared-extraction-rows.md` |
| 0054 | 2027-01-02 | Showcase batch (a `sample` batch listed in the additive `showcase` table, migration 0009, at most one row): public read-only GET routes under `/v1/showcase` (per-IP 120/min), writes and Ask refused, never swept or cleaned up; the daily-cap 429 carries `resetsAt`, `showcaseBatchId` and a real `Retry-After`; contracts 1.6.0 | `docs/decisions/0054-showcase-batch.md` |
