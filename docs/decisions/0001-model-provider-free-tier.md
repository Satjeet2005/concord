# 0001. Model provider, models and fallback (free tier only)

Date: 2026-12-17 · Status: accepted

## Context

PRD default was Anthropic through AI Gateway. The project must run on free tiers only: no paid plans, no
card-required services. PRD fixes the pipeline at a few hundred model calls per eval run.

Gemini free-tier limits from the project's AI Studio page (per project; RPD resets at midnight Pacific):

| Model | RPM | TPM | RPD |
| --- | --- | --- | --- |
| `gemini-3.5-flash-lite` | 15 | 250K | 500 |
| `gemini-3.8-flash` | 5 | 250K | 20 |

Google's public docs do not print free-tier numbers for text models, so these come from the project's own page.

## Options considered

1. Anthropic through AI Gateway: best fit with the PRD, needs a paid key. Rejected (free tier only).
2. Gemini free tier through AI Gateway, Workers AI fallback: free, quotas are tight. **Chosen.**
3. Workers AI only: free but shares a 10,000 Neurons/day pool and has no stated structured-output support.

## Decision

- Provider: Google Gemini API, free tier, through the AI SDK (`@ai-sdk/google`), routed via Cloudflare AI Gateway.
- `ModelProvider` stays provider-agnostic. Switching provider or model is a `config:models` change, not a code change.
- Models: `classify`, `extract`, `agent` use `gemini-3.5-flash-lite`. `ask` uses `gemini-3.8-flash`.
  Flash is too scarce (20 RPD) for the pipeline.
- Fallback chain: `ask` goes Flash, then Flash-Lite, then Workers AI. The other purposes go Flash-Lite, then Workers AI.
- Workers AI fallback model: `@cf/openai/gpt-oss-20b`. It was picked as the cheapest free-plan text model in Neurons
  (10,000 Neurons/day, shared with embeddings). The pricing page lists ten paid-only models; this is not one of them.
  The page does not state structured-output support, so a **contract test** must pass before the fallback is
  trusted for extraction: given a recorded schema prompt, it must return valid `InvoiceExtraction` output. It is a
  T-17 task. Until it passes, a fallback extraction failure routes the invoice to `failed` with a clear reason;
  the fallback never weakens grounding.
- Dependencies approved: `@ai-sdk/google` and `workers-ai-provider`.
- **Data rule: synthetic data only, ever.** Free-tier Gemini content may be used by Google to improve its
  products. Google's docs pages I read did not state this either way, so we assume the worst. This is stated in the README.
- Costs: `config:prices` is 0 for free-tier models. Tokens are still logged, plus a paid-equivalent column, so
  reports can say what a run would cost on a paid plan. Reference prices start as `null` until you supply them.
- Each `llm_calls` row records which provider served it.

## Consequences

- Flash-Lite quality on extraction is unproven. If it misses the 0.97 field-accuracy gate on dev, I will not change
  models on my own. I report the failure breakdown (fields, layouts) and ask. Prompt and grounding fixes come first.
- One experiment is planned: compare agent explanations from Flash vs Flash-Lite on a 15-case slice, record the
  result in its own decision record.
