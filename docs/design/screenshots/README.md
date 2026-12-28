# Visual check: web app against the prototype

`pnpm --filter @concord/web screenshots` writes `web/*.png` (the app, 1440 px) and `prototype/*.png`
(`prototype.html`, same viewport; needs network for its CDNs). Run it before each UI ticket closes and read
the pairs side by side. Every visible difference is listed below with its reason, or was fixed.

## Shell (U-03): `web/shell.png` against `prototype/queue.png`

| Difference | Verdict |
| --- | --- |
| Rail has no Policy item | Justified: G15 removes the policy modal and the PRD has no policy read endpoint |
| Rail has Help; it opens a static shortcuts sheet | Justified: decided with the owner (no API data) |
| No notifications bell | Justified: G9 |
| Avatar replaced by the role switcher (`Clerk`, token state) | Justified: brief section 5.5; the demo role holds the bearer token |
| Search pill reads "Search screens and invoices" and Ask is a separate pill; the prototype has one combined "Ask Concord or search invoices" | Justified: two surfaces (palette and ledger drawer, G10) with two different jobs, so two controls |
| Upload invoices pill shown, hidden on Issues and Drop | Matches the prototype (it hides it on Issues); also hidden on Drop where it would link to itself |
| Header: title, subtitle and pills on one row | Was different (pills sat in a row above the title). **Fixed** |
| Subtitle is static text; the prototype's "Thursday, 17 Dec · Accounts payable" is a hard-coded date | Justified: no hard-coded data (brief 2.4) |
| Page body is a placeholder card | Expected until U-04 to U-11 |

## Command palette: `web/palette.png` against `prototype/palette.png`

| Difference | Verdict |
| --- | --- |
| Header was a titled bar with an outlined Esc button | Was different. **Fixed**: bare layout, orb, input, Esc keycap |
| Order began with Drop; the prototype starts with Queue | Was different. **Fixed** |
| Rows had no icons or subtitles | Was different. **Fixed**: icon circle plus a static one-line description |
| Footer keycaps were invisible on the wash | Was different. **Fixed**: white keycaps |
| Screen descriptions differ ("Cloudflare Workflows step-by-step Gantt", counts such as "3 exceptions") | Justified: those were mock data and stack details; ours are static and data-free |
| Footer has no "Concord Quick Jump" label | Justified: decorative |
| Scrim reads slightly greyer | Same classes as DESIGN.md (`ink/25`, 3 px blur); the prototype's blurred backdrop is busier, so it looks lighter. No change |

## Component gallery: `web/components.png`

No prototype twin; the components are checked against the prototype's equivalents.

| Difference | Verdict |
| --- | --- |
| Waffle blocks were very wide with few invoices | Was different (the prototype shows 48 narrow blocks). **Fixed**: blocks cap at 36 px and wrap (G13) |
| Two confidence bars sat on one line | Bug. **Fixed** |
| Skeleton was invisible on the canvas | Bug. **Fixed**: shown on a white card, as it appears in screens |
| CTA is `#356CD6` where the prototype's is `#447DE9` | Justified: white text on `#447DE9` is 3.92:1 (UI_BRIEF section 3) |
| Green and cobalt text darker than the prototype | Justified: same section, contrast fixes |
| Hatched bars are full-height blocks without the prototype's hover "+X pts" tooltip | Open, deferred to U-11 where the data for the tooltip exists |

## Found by this check, not by tests

The first run of the script showed a blank page: the dev server's first load re-optimises dependencies and reloads,
so the screenshot ran before the app mounted. The script now waits for the app.

## Queue: `web/queue.png`, `web/queue-selected.png` against `prototype/queue.png`

Data is the generator's dev split run through the real `@concord/core` rules (45 invoices, 13 codes). The page says so in a banner.

| Difference | Verdict |
| --- | --- |
| No confidence column | Justified: G2 |
| No rule strip | Justified: G1; each row says why it waits instead |
| No pay-by or early-pay card | Justified: G4, not in the contracts |
| No INV / PO / RCV match dots | Open: the list item has no per-document result and exception codes cannot give one reliably |
| Tab reads "Approved", not "Approved by rules" | Justified: contracts cannot tell auto-approval from a human one |
| Approve asks a plain confirm, no hold-to-confirm | Justified: G3, the policy tier is not readable |
| Banner "Showing generator fixtures" | Justified: `isFixture`; it disappears when the hooks go live |
| Sort is client-side | Justified: the API defines no `sort` values |
| Waffle blocks narrower, wrap to a second row | Justified: G13 |
| Columns were misaligned across stacked groups | Was different. **Fixed**: fixed column widths |

## Issues: `web/issues.png`, `web/issues-duplicate.png` against `prototype/issues.png`

Fixture data, as for Queue. Explanations, suggested actions and citations in the fixtures are placeholders (T-21's agent writes the real ones); the page says so.

| Difference | Verdict |
| --- | --- |
| No pay-by, "in N days", oldest-pay-by sort or paid-on dates | Justified: G4, not in the contracts. The rail sorts by amount at risk |
| No "resolved this week" panel or median decision time | Open: needs `MetricsSummary`, which has no field definition (see U-GAPS) |
| No "6 of 8 fields identical" meter, no GRN or bank rows in the duplicate table | Open: the list item carries vendor, number, date and total only; richer rows need `InvoiceDetail` for the original |
| No same-receipt timeline | Justified: G6 asks for the diff table; the timeline needs paid dates, which the contracts lack |
| Headline sentence ("SA-2210 looks like SA-2197…") is replaced by code pill, subject and amount at risk | Justified: the sentence is agent prose; the API supplies `subject` and `explanation` |
| Decision options are a footer bar, not radio cards | Justified: UI_BRIEF puts Skip [S] and Reject [R] in the footer; Approve is role-gated by `requiredRole` |
| No bell, no avatar, no "Open evidence" button | Justified: G9; evidence needs the PDF viewer (U-07, pdfjs-dist not cleared) |
| Fixture subject reads "invoice" for some codes | Fixture placeholder: the generator labels have no subject text |

## Review: `web/review.png` (no prototype twin: the prototype has no Review screen)

Checked against UI_BRIEF U-07 and G5, G6, G8. Full-page shot, so the fixed decision bar sits mid-page; in use it floats at the bottom.

| Difference | Verdict |
| --- | --- |
| PDF viewer is a placeholder card | Open: pdfjs-dist not cleared. Fields list `page` and `bbox` data is ready for it |
| No field edit | Open: needs `PATCH /v1/invoices/:id/fields/:name` wired at T-24 |
| Confidence (99%), grounding, bank and IFSC "Not found", raw text | Fixture placeholders, listed in `dev.json` `placeholders`; the banner says so |
| Checks list is derived from open exceptions; PO-dependent checks are omitted when there is no PO | Justified: the API has no per-check results; "passed" would be untrue when matching was skipped |
| Decisions list is empty until someone decides (fixture writes append to it) | Justified: G8 |

## Document viewer: `web/viewer-<layout>.png` (landscape_hsn, two_page, classic, minimal, tally)

No prototype twin. Each shot is the real generator PDF with the real citations from the oracle path (parse, oracle answer, grounding), every box outlined, Grand total highlighted. Checked by eye: on all five layouts the boxes sit on the text they cite, including page 2 of `two_page`.

| Note | Verdict |
| --- | --- |
| Not every field has a box (supplier name, buyer name, some tax lines) | Expected: the oracle only cites values it can find in a recognised form; the real model's citations will cover more |
| pdf.js is the build bundled with `unpdf` 3.1.0 (the API's version), loaded on demand | Decision: no new dependency; lockfile adds `unpdf` to the web importer only |
| Boxes are not in the tab order | Justified: the field list is the keyboard route; a box click or hover is a pointer extra |
| PDFs are served by a dev-only Vite plugin from `CONCORD_DATAGEN_OUT` | Dev only: the production-build test proves no PDF, fixture or `/__dev/pdf` string reaches the bundle |

## T-24 screens: `web/drop.png`, `web/live.png`, `web/impact.png`, `web/evals.png`, `web/ask-drawer.png`

Drop, Live, Impact and Evals have no fixture form. The screenshot script answers their API requests itself (Impact, Evals and Ask with illustrative numbers, not from a run); Live shows its connecting state because no socket is open.

| Difference | Verdict |
| --- | --- |
| Impact is four server numbers, exceptions by code and model use; the prototype's "December close" task timeline, sign-off list and before/after manual baseline are absent | Justified: `MetricsSummary` has no tasks, sign-off or manual baseline (PRD metric table only). Nothing is computed in the browser |
| Impact has no "up from 0% manual" or "9.3x" comparisons | Justified: no baseline in the contract |
| Evals is a gates table (value, gate, pass/fail), per-code recall and precision, and failed cases | Matches `EvalRun`; the run picker lists `EvalRunsPage` |
| Live shows documents with the six-stage trace from `step` events, a KPI strip from `BatchState.counts`, and a status feed that flags changes after `batch.done` ("after the run") | Contract: other reviewers' REST decisions arrive as `invoice.status` events |
| Drop shows a per-file `<progress>`, "Over the 1.9 MB limit; not uploaded." for a 413, and the server's sentence for a sample 429 | Contract: `PUT /v1/batches/:id/files`, `POST /v1/batches/sample` |
| Ask shows a "Verified against the ledger" line and invoice chips; when the server sends `verified: false` it shows its fixed sentence, "Not verified", and no chips | Contract: `AskCitationsData`. Only invoice chips link (`/queue/:id`); other kinds have no page |
| Queue's approved pill reads "Approved by rules" for `autoApproved` | Closed: earlier "no way to tell" row |
| Review: E (or the Edit button) corrects a field with `PATCH`; the row shows "Corrected by <role>" | Closed: earlier "No field edit" row |
| Review: Checks lists only the exceptions that fired | Decision 0040: per-check results declined |
