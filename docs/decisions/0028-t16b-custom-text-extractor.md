# 0028. T-16b custom text-layer extractor: built, spans match unpdf, CPU gate not yet met

Date: 2026-12-18 · Status: open (the CPU half of the Done-when is not met; see "Open")

## Context

Decision 0024: unpdf costs 17 to 221 ms of CPU per document on staging (cold median about 90 ms) against the
documented 10 ms free-plan limit. T-16b adds a custom extractor in front of unpdf. Done when it returns spans
equal to unpdf's on every page of every generated PDF, and the staging cold median cpuTime is 10 ms or less per
layout.

## What was built (`apps/api/src/parse/`)

- `pdf-syntax.ts`, `pdf-file.ts`, `cmap.ts`, `content.ts`, `custom-extractor.ts`: a reader for the PDFs the
  generator writes. Objects by sequential scan (streams skipped by their direct `/Length`), object streams,
  FlateDecode through `DecompressionStream`, Type0 Identity-H fonts with `/W` widths and a ToUnicode CMap, and a
  content-stream interpreter that ports pdf.js's grouping of glyphs into items (the same joined and dropped
  spaces, the same widths), so that the spans built from it match unpdf's.
- **Fail-closed.** Anything not modelled throws `UnsupportedPdfError` (code `UNSUPPORTED_PDF`) with a reason that
  carries no document text: encryption, `/Prev` updates, repeated object numbers, filters other than Flate, fonts
  other than Type0 Identity-H, no ToUnicode, glyph text pdf.js would normalise or reorder, Td/T*/Tc/Tw/Tz/Ts/Tr/
  quote operators, rotated or mirrored text, form XObjects, inline images, marked content, `cm` after text,
  rotated pages, CropBox other than MediaBox. Every other exception inside it also becomes `UNSUPPORTED_PDF`.
- `chain-extractor.ts`: custom first; only `UNSUPPORTED_PDF` goes to unpdf; the log line and `ParseResult.extractor`
  name the extractor that served the file, also when it failed. A CPU-limit error (`isCpuLimitError`) gives the
  failure reason `PARSE_CPU_LIMIT`. workerd normally cuts the isolate off before any catch runs, so the Workflow
  step-failure handler (T-18) applies the same test to the step error.

## Evidence

- Oracle: all 714 PDFs under `datagen/out/{dev,test}/docs` (invoices, POs, GRNs; the task text said 694) are read
  by the custom extractor with no refusal, and the spans equal unpdf's (text exact, boxes within 1 pt).
  `apps/api/test/custom-extractor-dataset.test.ts` (reads bytes only, no labels); the five committed layout
  PDFs are also compared in `custom-extractor.test.ts` so CI without rendered PDFs still runs the oracle.
- 63 unit tests including 38 refusal cases, a byte-flip fuzz (never a non-`UNSUPPORTED_PDF` error, never changed
  text) and mutation checks on the pdf.js-port constants.
- CPU on staging, `wrangler tail` `cpuTime`, temporary route on a throwaway branch (removed; staging redeployed
  from `main`, version `bcc9bfc6`), classic layout `c_0106/invoice_1.pdf` (17 KB, 85 spans):

| code | cold (fresh deploy, 1 call) | warm |
| --- | --- | --- |
| unpdf (decision 0024) | 86 to 158 per layout, median about 90 | 17 to 44 |
| custom, first version | 31 | 20 to 26 |
| custom, current | 20, 18, 19 | median 10 (5 to 25) |

Three rounds of optimisation (hand-written number lexing, one regex for runs of drawing operators, a glyph table
per font and a pen position without matrices) took Node warm from about 4 ms to 1.7 ms and workerd warm from about
16 to 10 ms, but cold stayed near 19 ms. A cold call is 3 to 12 ms for an empty request, about 6 ms to open the
file, and 24 to 32 ms for opening plus fonts plus the content stream in the two samples taken. The remaining
cost is spread evenly (no hot spot in a Node profile).

## Open

The cold median is about 19 ms, not 10 ms, so the Done-when is **not met**. Measured only for one layout and 3
cold samples; the 25-sample protocol was not run because the result is far from the gate. Options, not chosen:
(a) keep this (4 to 5 times cheaper than unpdf, 19 ms against a limit that is documented but not enforced) and
amend the PRD gate to a measured number; (b) a pure-JS inflate and a text-only fast path for the `BT` blocks (a
guess at 3 to 6 ms, more code to keep identical to pdf.js); (c) Workers Paid, which the free-only rule excludes.
