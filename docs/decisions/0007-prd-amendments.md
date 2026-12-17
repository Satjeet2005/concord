# 0007. PRD amendments accepted before M0

Date: 2026-12-17 · Status: accepted

Fixes found while reading the PRD, accepted as proposed. "PRD" means the text of `docs/PRD.md` was edited; "tracked"
means the change is a work item for the ticket named.

| # | Problem | Resolution | Where |
| --- | --- | --- | --- |
| 1 | IDs are ULIDs, but idempotency needs deterministic ids | ULIDs for user-created rows; hashed deterministic ids for pipeline rows | PRD |
| 2 | `UNIQUE` keys with NULL columns do not stop duplicates in SQLite | `field_extractions.line_no` is `NOT NULL DEFAULT 0` (0 = header); `exceptions.subject` is `NOT NULL DEFAULT 'invoice'` | PRD, T-08 |
| 3 | Grounded rate 1.00 on `ready` fails if a non-critical field is ungrounded | A non-critical field that fails grounding is stored as null | PRD |
| 4 | Six codes have no injection type | Added `unknown_vendor`, `missing_po`, `unmatched_line`, `over_ordered`. `FIELD_UNVERIFIED` and `AGENT_UNVERIFIED` are model-dependent: integration-tested, excluded from the per-code recall gate | PRD, T-06 |
| 5 | T-03 wants an AI_REVIEW entry; CLAUDE.md says entries record real mistakes | T-03 ships the template; the first entry is written when a check first catches wrong code | PRD |
| 6 | T-02 needs Cloudflare resources, which Claude may not create | T-02 stays open until the user runs `docs/setup-cloudflare.md` | tracked |
| 7 | `NO_RECEIPT` has no severity | `review` | PRD |
| 8 | Approval limits live in two places | The policy approval matrix is the source; user limits derive from it at seed time | PRD |
| 9 | Eval command named three ways | `uv run evals`; `pnpm eval` is an alias | PRD |
| 10 | `s_desc` needs embeddings but core is pure | Core takes an injected similarity function | tracked T-12 |
| 11 | Bank hash needs a pepper the generator does not have | `vendors.json` carries the synthetic plain account; the API hashes on import | tracked T-04, T-08 |
| 12 | Cross-language GSTIN test needs a TS checker in M1 | Small `packages/core/src/gstin.ts` is built in T-04, before M2 | tracked T-04 |
| 13 | Worker needs the Workflow and DO classes to start; PRD wants remote dev bindings | Placeholder classes in `apps/api/src/index.ts` until T-18; remote bindings need user approval each time | done, tracked |
| 14 | WeasyPrint PDFs are not byte-identical | T-05 asserts identical labels only | tracked T-05 |
| 15 | `datagen/out/` is git-ignored | CI regenerates it; WeasyPrint needs pango on the runner | tracked T-25 |
| 16 | `unit_mismatch` must convert the price as well as the quantity | Unit conversion converts price per unit too | tracked T-12 |

The 16 items include free-tier changes from decisions 0001 to 0006: PRD cost metric, `config:models`, `config:prices`,
`llm_calls` columns (`provider`, `paid_equiv_micro_inr`) and the provider open question.
