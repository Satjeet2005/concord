# 0028. T-16b custom text-layer extractor: merged with the CPU gate missed on two cells

Date: 2026-12-18, closed 2026-12-26 · Status: accepted; the CPU half of the Done-when was NOT fully met (see "Outcome")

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

## Decision (user, 2026-12-18): option 1, amend the gate to measured numbers

The documented free-plan limit is 10 ms of CPU per request and per Workflow step. It is not enforced on this
account today. The gate becomes: cold median at most 25 ms and warm median at most 12 ms on all 5 layouts, from the
25-sample protocol (5 cold deploys, then warm calls, per layout; biggest dev invoice per layout). Mitigations:
(1) parse is its own Workflow step, so a CPU kill retries and likely lands on a warm isolate; T-18 maps a
CPU-limit failure to `PARSE_CPU_LIMIT` only after retries are exhausted; (2) the unpdf fallback is unchanged;
(3) Workers Paid is a config-only switch. No further optimisation is pursued.

## Protocol result (2026-12-18, staging, `wrangler tail` cpuTime in ms): gate NOT confirmed

| layout | cold median (5) | warm median | noop | unpdf warm, same window |
| --- | --- | --- | --- | --- |
| classic | 33 | 23 | 2 | 100 |
| landscape_hsn | 28 | 23 | 0 | 89 |
| minimal | 23 | 14 | 0 | 59 |
| tally | 23 | 15.5 | 0 | 41 |
| two_page | 20 | 13.5 | 0 | 79 |

Cold passes (at most 25) on 3 of 5 layouts; warm passes (at most 12) on none. The same code measured about 10 ms
warm and 19 ms cold earlier the same day, and unpdf measured 41 to 100 ms warm now against 17 to 44 ms in decision
0024, so the staging machine was about 2 times slower in this window: the absolute gate depends on when it is
measured. Relative to unpdf in the same window the custom extractor costs about 1/4 to 1/6. All calls returned
`ok` with 0 CPU-limit errors. Not merged until the gate is re-measured or re-stated (see the report).

## Gate history (kept in order)

1. **Original (PRD, decision 0024): cold median at most 10 ms per layout**, the documented free-plan limit, not enforced on this account.
2. **Measured, session 1:** about 19 ms cold, 10 ms warm (classic, 3 samples). Not met.
3. **Amended to cold median at most 25 ms and warm median at most 12 ms on all 5 layouts.** Full protocol (table above): cold 20 to 33, warm 13.5 to 23. Not met. unpdf in that window cost 41 to 100 ms warm, against 17 to 44 ms in decision 0024: staging was about 2 times slower than in session 1.
4. **Amended to a relative gate:** custom median at most 1/3 of unpdf's, measured in the same window, on every layout, cold and warm, plus absolute ceilings of 35 ms cold and 25 ms warm. The reason: staging speed varied about 2 times between sessions while the ratio to unpdf stayed about 1/4 to 1/6.

### Paired measurement for gate 4 (2026-12-26, 50 cold deploys, 6 interleaved warm rounds per layout)

| layout | cold custom / unpdf (median) | ratio | warm custom / unpdf (median) | ratio |
| --- | --- | --- | --- | --- |
| classic | 25 / 99 | 0.25 | 9.5 / 104.5 | 0.09 |
| landscape_hsn | 21 / 132 | 0.16 | 21.5 / 70.5 | 0.30 |
| minimal | 16 / 109 | 0.15 | 15.5 / 24 | **0.65** |
| tally | **54** / 145 | **0.37** | 16.5 / 50 | 0.33 |
| two_page | 29 / 174 | 0.17 | 12.5 / 50.5 | 0.25 |

By the letter gate 4 fails twice: minimal warm (ratio 0.65; unpdf's warm median was unusually low, 14 to 62 ms) and tally cold (ratio 0.37 and 54 ms, over the 35 ms ceiling; the five custom samples were 14, 20, 54, 58, 60, two clusters). Each cell has 5 or 6 samples and single calls vary 3 to 4 times, so a median moves with one sample. Absolute ceilings otherwise hold (cold at most 29, warm at most 21.5 apart from tally cold).

## Outcome (user, 2026-12-26): merge, no further measuring

Plainly:

- **The gate was missed on two cells.** Tally cold: custom 54 ms against unpdf 145 ms, ratio 0.37 (limit 1/3, and over the 35 ms ceiling). Minimal warm: ratio 0.65 (15.5 against 24 ms).
- **Custom beat unpdf on every one of the ten cells.** The ratios run from 0.09 to 0.65, and the worst absolute gap is minimal warm (8.5 ms faster).
- The original 10 ms target is the documented free-plan limit; it is not enforced on this account today. The measured cold medians are 16 to 54 ms.
- Each cell has 5 or 6 samples, so a median moves with one sample; no more samples were taken, by decision.
- Spans equal unpdf's on all 714 generated PDFs (432 dev, 282 test). The PRD said 694, measured at T-05, before T-06's `duplicate` and `split_over_billing` injections added second invoices.

Mitigations: (1) parse is its own Workflow step (T-18), so a CPU-limit kill retries and probably lands warm; (2) the unpdf fallback is unchanged; (3) Workers Paid is a config-only switch. T-18 maps a CPU-limit step failure to `PARSE_CPU_LIMIT` only after the step retries are exhausted.
