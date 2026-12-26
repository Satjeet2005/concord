# 0027: Flat extraction schema, request accounting, retry rules

Date: 2026-12-18

## Context

The first real 30-invoice slice scored 0 of 30. Gemini refused the response schema ("too many states for serving"): the nested `InvoiceExtraction` (14 header fields and two arrays of objects, each field a nullable value, a span array bounded to 6 and a bounded confidence) is too large a state machine for constrained decoding. The script reported 0 provider requests while AI Studio showed 15, because only successful requests were counted. A failed request also returned its RPM slot.

## Decisions

1. **Flat provider schema** (`extract.invoice@v2`, `extract.repair@v2`; v1 untouched, hashes pinned). The model answers `{"entries":[{f,l,v,s,c}]}`: `f` field name (`invoiceNumber`, `line.sku`, `hsn.cgst`), `l` line or HSN row number (0 for the header), `v` the value or `""` when absent, `s` span ids, `c` confidence. No bounds, no nullable unions, no nesting, one-letter keys. `packages/core/src/flat.ts` maps the list back to the nested extraction and enforces what the schema no longer states (at most 6 span ids, confidence from 0 to 1, line numbers 1 to 50 and HSN rows 1 to 20), and `InvoiceExtraction` validates the result. A duplicated entry (both copies dropped), or an entry with a bad confidence or span list, sends that field to the one repair call. An unknown field name or a bad line number has no field to repair: it is ignored and counted in the report.
2. **Fallback**, if Gemini had still refused: `--schema plain` (and `LlmDeps.outputMode = 'json'`) sends no schema, parses the text as JSON and validates with the same zod schema, with the same repair path. Built and tested, not needed: **the enforced flat schema was accepted** on the first real request (1 request, 1 invoice, 30 of 30 fields right).
3. **Every request sent to the provider counts**, in the local counter and in `model_usage`, whatever came back (2xx with an unusable body, 4xx, 5xx, 429). Only a gateway cache hit is free. A failed request keeps its RPM slot.
4. **Retries.** Only a 429 is retried. A 4xx other than 429 is never retried (`isFatalProviderError`), and a retry takes an RPM slot like any first attempt. In a batch run a provider 4xx ends the whole run after that one request, with the status and the provider's message (never the request url or body); a 5xx or an invalid reply only fails that invoice.
5. `--max-requests` is checked right before each send (`LlmDeps.beforeRequest`), so it is a hard limit that never discards an answer. `--already-used N` seeds today's local counter for requests made before it counted failures.
6. The Workers AI fallback is skipped in the local script; the script says so once instead of a failure-looking message ("not available in this runtime").
