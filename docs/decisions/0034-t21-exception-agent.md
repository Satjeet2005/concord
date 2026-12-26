# 0034: T-21 exception agent, verification and templates

Date: 2026-12-26

## Decisions
- `packages/core/src/agent.ts`: `verifyAgent` (one entry per exception; every number in a summary must equal a fact, an invoice value or the line number after normalising rupees, units and percentages; every citation resolves; the action is allowed for the code), `explainTemplate` for every code and `sourceClause`. Identifiers, dates, clause ids and GSTINs are not read as numbers. Tests first; four mutants killed (number check, block-approve rule, clause check, duplicate-entry check). A property test shows a template always passes verification.
- The model answers in a flat list (`AgentModelOutput` in `packages/contracts/src/agent.ts`): Gemini refuses nested and union schemas (decision 0027). A citation missing the keys of its kind is a verification error.
- `callLlm` gains optional `tools`, `maxSteps` (6), `maxOutputTokens` (1200), `onStep`, `abortSignal` (45 s) and a per-call `outputMode`. The agent uses JSON mode because tools and a response schema do not mix on Gemini. Each tool step is counted as a provider request against the quota.
- Six read-only tools bound to the invoice's vendor and PO. `search_policy` and `search_contract` use `searchPolicy` (T-20), and the clauses they return are the only ones, besides the rule's own, that may be cited.
- Failure path as in the PRD: one retry with the errors appended, then templates plus an `AGENT_UNVERIFIED` review exception. If every model is over quota the templates are stored without the marker, so a later run can try again.
- `AGENT_UNVERIFIED` is added after routing and is not an input to `route()`, so the agent never changes a status. A re-match deletes it as stale and the explain step recreates it if it still applies. The DTO's `verified` flag is derived from its absence on the invoice (no new column).
- The runner adds `plan-explain` and `explain:{invoiceId}` steps (3 at once, LLM retries) after matching, for invoices in `exception` or `on_hold`. An explain failure after retries never fails the batch. Events: `step` explain, `agent.tool` per tool call, `agent.delta` once per verified summary (not token streaming; best-effort).
- Prompt `agent.exception@v1` was re-pinned once before use, to carry the `<document>` data-block marker every prompt must have.

## Not done
- The Done-when needs a real-model run: every stored explanation verified and fewer than 10% template fallbacks on dev. A full run is about 110 exception invoices and up to 6 requests each, far over the 50-request limit, so it needs your approval. Tests use the mock model.
