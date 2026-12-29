# Fidelity pass: app against `prototype.html`

Status: **implemented on branch `u-fidelity-pass`.** The KEEP list was approved as written. Web check and
`test:build` both exit 0. Before and after screenshots: `docs/design/screenshots/fidelity/{before,after}/`
(`web/` for the app, `prototype/` for the prototype, before only); regenerate with
`node --import tsx scripts/fidelity-shots.ts --phase before|after`.

Decisions taken after the KEEP review: Issues uses consequence cards (I12 reversed to MATCH); Ask gets three
example questions, each mapped to a backend tool (A3); Live was compared populated by answering its socket from
the script (`page.routeWebSocket`); the old `scripts/screenshots.ts` was fixed, not deleted.

### What changed beyond the table

- Review: the header's own "Status" figure was dropped (it wrapped at 1440); a decided invoice's status shows after the PO in the subtitle. The heading is `h2` under a screen-reader-only `h1` so heading order holds.
- Ask chips: "Which invoices are on hold?" (`find_invoices`), "How much is at risk for each vendor?" (`summarize_by_vendor`), "How many open exceptions are there for each code?" (`count_exceptions`). `test/ask-suggestions.test.ts` checks each tool name against `apps/api/src/ask/tools.ts`.
- Issues cards: one per action `allowedDecisions` offers the role, disabled with core's reason when only a higher role could act; "Concord suggests" only on the card the first open exception's `suggestedAction` names (`fix_field` has no card). Confirm is off until a card is picked. R still opens the reject dialog. Review keeps the footer bar. `test/decision-cards.test.tsx` mirrors the bar's rule tests.
- Queue: the ready group folds after five rows ("Show N more ready invoices"); selection and "Select all ready" still cover every ready invoice.
- Live: a reconnect banner is no longer shown on fixtures without a socket (tests that inject a socket still get it).
- Token added: `badge-idle` (`#AEB3BC`, carries dark ink; in the contrast test).

### Not done, and why

- Per-row hover/motion differences were not separately measured; the screenshots are static.
- The Live comparison uses state built from fixture invoices; the stage timings are illustrative.
- Queue and Issues still show "Unknown vendor" for a null `vendorName` (see §3).

Method: `apps/web/scripts/fidelity-shots.ts` screenshots the prototype and the app (fixtures) at 1440×900 into
`docs/design/screenshots/fidelity/before/{prototype,web}/`. Differences come from reading those pairs and the
prototype's classes against the app's components. Rule order: DESIGN.md over the prototype HTML (UI_BRIEF §2.1),
the PRD/API over both (scope rule).

Verdicts: **MATCH** will fix · **KEEP-S** scope rule (not in the PRD) · **KEEP-A** contrast/accessibility (UI_BRIEF §3)
· **KEEP-D** real data (prototype numbers or GSTINs were invented/invalid).

One correction to an earlier note: `screenshots/README.md` says the prototype has no Review screen. It does
(`renderReviewScreen`, opened from a queue row); this pass compares against it.

## 1. Map: prototype screen → app

| Prototype | App route / component |
| --- | --- |
| Rail + header (`#app`, `renderHeader`) | `components/shell/AppShell`, `IconRail`, `PageHeader` |
| Queue (`renderQueueScreen`): batch card, early-pay card, table, bulk bar | `/queue` · `features/queue/QueuePage`; batch card is the "Batch summary" |
| Review (`renderReviewScreen`) | `/queue/:invoiceId` · `features/review/ReviewPage`, `viewer/DocumentViewer` |
| Issues (`renderIssuesScreen`) | `/issues` · `features/issues/IssuesPage`, `ExceptionCard`, `DecisionBar` |
| Live (`renderLiveScreen`) | `/live` · `features/live/LivePage` |
| Drop (`renderDropScreen`) | `/drop` · `features/drop/DropPage` |
| Ask drawer (`openAskDrawer`) | `AppShell` Drawer · `features/ask/AskPanel` |
| Impact, Evals, ⌘K, Help, Policy modal, bell | `/impact`, `/evals` (out of this pass's seven), `CommandPalette`, `ShortcutsSheet`, none, none |

## 2. Differences

### Shell (every screen)

| # | Difference (prototype → app) | Verdict |
| --- | --- | --- |
| S1 | Page gutters 28px (`px-7`), content capped at 1440 and centred → 32px, uncapped | MATCH |
| S2 | Header top 20px / bottom 16px → 16px, `min-h-16` centring puts the title 3px low | MATCH |
| S3 | Rail top padding 20 (`pt-5`), logo→nav gap 24, nav item gap 8 → 16 / 16 / 6 | MATCH |
| S4 | Rail icon→label gap 6px (`gap-1.5`) → 4px | MATCH |
| S5 | Rail label 11.5px (active semibold) → 11px medium | KEEP: DESIGN.md §6 says 11px (brief §2.1 lists this drift); active weight 600 is MATCH |
| S6 | Issues badge: grey `#AEB3BC` when the item is inactive, amber when active, 18px, hangs off the icon → amber always, inside the tile | MATCH for position and the grey state. White on `#AEB3BC` is 2.2:1, so the grey badge takes dark ink text (KEEP-A on the text colour) |
| S7 | Header pills: 1px `#ECEEF2` border + 2-layer shadow, label weight 600 → borderless `shadow-pill`, weight 500 | KEEP: DESIGN.md §1.7 "borderless floating pills", "never chunky bold" |
| S8 | One combined pill "Ask Concord or search invoices" with an orb and `/` keycap → separate Search and Ask pills; Ask uses a sparkle icon | KEEP-S for the split (two surfaces, ledger drawer vs palette, decided at U-03). MATCH: Ask pill shows the brand orb instead of the sparkle |
| S9 | Avatar "R" → role switcher "Clerk · no token" | KEEP-S (brief §5.5) |
| S10 | Notifications bell and popover | KEEP-S (G9) |
| S11 | Rail has Policy | KEEP-S (G15, no policy read endpoint) |
| S12 | Rail has Help; prototype Help is a modal of the same name | MATCH already; no change |
| S13 | Header is sticky with `bg-canvas/92` blur → not sticky | MATCH |
| S14 | Card radius 20px (`.assay-card`) → 22px | KEEP: DESIGN.md §4 says 22px (brief §2.1) |
| S15 | CTA shadow `0 4px 14px` → `0 6px 18px` | KEEP: token in app.css comes from DESIGN.md §7 |
| S16 | Pale amber banner "Showing generator fixtures, not live data" | KEEP-D (it is true; `isFixture`) |
| S17 | Header subtitle "Thursday, 17 Dec · Accounts payable" → "Everything in the current batch" | KEEP-D (no hard-coded date). Issues subtitle in the prototype carries the held total; MATCH: Issues subtitle "N need your call · ₹X at risk" from the list |

### Queue and Batch summary

| # | Difference | Verdict |
| --- | --- | --- |
| Q1 | Early-pay card, "Save ₹7,919", pay-by column, "% save … due 02 Nov" | KEEP-S (G4) |
| Q2 | Rule strip "auto-approves when ≥ 95% · ≤ ₹2.5L · known vendor", Edit rules | KEEP-S (G1, G15) |
| Q3 | Confidence column and the 95% gate tick | KEEP-S (G2) |
| Q4 | INV/PO/RCV match dots | KEEP-S (declined in U-GAPS) |
| Q5 | Batch card is half width beside the early-pay card → full width; app adds "₹X at risk across open exceptions" at the right | KEEP-D for the at-risk line (real, from the list); card width follows from Q1 |
| Q6 | Batch card eyebrow "TODAY · INVOICES IN" → "BATCH · INVOICES IN" | KEEP-D (no date) |
| Q7 | Waffle: one row of tall narrow blocks (28px, 4px radius, 4px gap) for 48 → blocks are wide squares and wrap to a second row at 45 | MATCH: blocks flex to fill one row up to the 50-file cap (a batch is at most 50 files, so it always fits); wrap only beyond that (G13 stays true) |
| Q8 | Waffle colours mint / grey `#E8EAEE` / amber → same | MATCH already |
| Q9 | Legend: `■ 36 approved by rules ₹42,35,400.00` (bold count, muted amount) → `Approved ₹0.00 0` (amount before count) | MATCH: count first, bold; amount muted |
| Q10 | Legend labels "Approved by rules / Held by rules / Issues" → "Approved / Ready / Issues / Waiting or in progress" | KEEP-D (statuses the API has: `ready`, in-progress) |
| Q11 | Tabs, Sort and Export sit **inside** the white table card's header row → on the canvas above a separate card | MATCH |
| Q12 | Tab label "Needs you 12 / Approved by rules 36 / All 48" → "Needs you 45 / Approved 0 / All 45" (Approved by rules when `autoApproved`) | KEEP-D (Needs you counts ready + issues, both wait for a person) |
| Q13 | Sort "pay-by date" → "Amount at risk" | KEEP-S (G4) |
| Q14 | Columns Vendor / Amount / Pay by / … / Why it waits, chevron at the card's right edge → Vendor / Amount / Invoice date / Why it waits; table stops at ~1200px, leaving a dead strip and a floating chevron | MATCH: columns fill the card, chevron at the right edge |
| Q15 | Issue rows start with an outline amber warning circle → blank gap | MATCH |
| Q16 | Vendor sub-line sans 12.5px "KSS-20481 · 7 lines" → mono 12px invoice number | MATCH: sans, tabular; the "· N lines" part is KEEP-S (list item has no line count) |
| Q17 | Row height ~73px, avatar 36px with per-vendor tint → ~69–82px (names wrap), avatar 36px | MATCH: fixed row rhythm, vendor name truncates to one line with a `title` |
| Q18 | "Why it waits" is a single bordered pill (`variance-border`, 13px, wash fill) → borderless 12px pill plus a second line "₹X at risk · needs a manager" | MATCH for the pill (border, size). The second line is KEEP-D (real `amountAtRiskPaise` and `requiredRole`) |
| Q19 | Pill text `#B36B00` on `#FDF2DF` (3.77:1) → `variance-ink` `#9A5B00` (4.89:1) | KEEP-A |
| Q20 | Group header "ISSUES · 3  Need your call — open each to decide", pure white bar, 56px → colon instead of dash, 44px | MATCH for height; the colon is KEEP (copy rule, no em dashes) |
| Q21 | Group header "HELD BY RULES · 9 Approve in bulk" with "Select all eligible (8)" → "READY · 18 Matched and within policy: approve in bulk", "Select all ready (18)" | KEEP-S (G1) |
| Q22 | "Show 4 more held invoices" collapse link → all rows shown | MATCH: collapse the ready group after 5 rows with the same link (client-side, no data change) |
| Q23 | Bulk bar: 26px total, "3 selected · all 3-way matched, ≥ 95%", Hold [H], cobalt Approve N [A] → same shape; sub-line "18 selected · 10 need a higher role to approve; you can still hold"; Approve is grey when some selected rows need a higher role | KEEP-D (role gating from `requiredRole`); MATCH the bar's vertical rhythm (it overlaps the last row in the full-page shot only; verify) |
| Q24 | Hold-to-confirm over ₹2.5L | KEEP-S (G3, tier unreadable) |
| Q25 | Vendor shown as "Unknown vendor" when it is not in the master | See §3 (item 5) |
| Q26 | Empty and loading states: prototype has none for the queue | KEEP: brief §5.10 requires them; the app's skeleton and empty state stay |

### Review

| # | Difference | Verdict |
| --- | --- | --- |
| R1 | Header row is the screen's identity: round back arrow (44), vendor tile (48, 14px radius, initials), vendor 23px, "Invoice X · Issued … · Due …", stats, Activity / more / search pills → app shows the generic title "Invoice review" plus a separate header card with a "← Queue" text link, 26px vendor, TOTAL and AT RISK | MATCH: back circle, vendor tile, vendor name, "Invoice N · date · PO" in the page header; Invoice total and "Assigned to <requiredRole>" stats (G16) |
| R2 | "Save if paid by 13 Oct" stat, "Due 02 Nov", "Issued Oct 3" | KEEP-S (G4) |
| R3 | Activity pill → none | MATCH: Activity pill scrolls to the Decisions card (G8, data exists) |
| R4 | "More actions" (⋯) pill: audit JSON, re-run extraction, flag vendor | KEEP-S (no endpoint for it; Reprocess lives on failed invoices) |
| R5 | Left tray: `#F7F8FA`, 24px radius, toolbar "file.pdf · 6 proven · 1 needs your call · Open original ↗" over a drawn HTML invoice → app has a page/zoom toolbar over the real pdf.js canvas | KEEP-S for the canvas (brief §5.1 real PDF viewer). MATCH: tray surface and radius, the toolbar's filename and the "N grounded · N need a look" counts (from `header`/`lines` grounding) |
| R6 | Invoice sheet is a fake HTML page with a PROVEN 6/7 rubber stamp and a green provenance rail | KEEP-S (real PDF; `ProvenStamp` stays in the gallery and is not placed on a real document) |
| R7 | Right column starts with the amber **decision halo card**: eyebrow "STEP 1 · LINE 6", 22px verdict, hatched step chart, consequence cards, embedded Ask bar → exception card without the halo (plain card), 20px headline "invoice" | MATCH: halo card (1.5px `variance-border`, `shadow-decision-halo`), eyebrow, 22px verdict. Consequence cards: see I8. Ask bar KEEP-S (G10) |
| R8 | Headline "Keystone Steel raised prices on 01 Sep…" is agent prose → app shows `subject` ("invoice" for some fixture codes) | KEEP-D (fixture placeholder; real `subject`/`explanation` come from the API) |
| R9 | Step chart with dates → no chart for PRICE_VARIANCE in this fixture | KEEP-S (G7: dateless price step; not in this invoice) |
| R10 | "PROVEN · NO ACTION NEEDED" bar chart of per-line confidence with ₹ proven total | KEEP-S (G2 confidence is per field, not per line; the ₹ proven total is not an API figure) |
| R11 | "Invoice checks" list with passes → app "Checks" lists only fired exceptions | KEEP-S (U-GAPS: per-check results declined) |
| R12 | Footer card "₹3,40,800 of ₹3,95,970 proven" + segmented bar | KEEP-S (derived money not in the API) |
| R13 | Fields, Lines, Decisions cards (no prototype twin) | KEEP-S (brief §5, PRD US stories); they get the same card chrome |
| R14 | Decision bar: bottom bar with 46px pills, Approve cobalt → bottom bar, Approve grey because the role cannot approve | KEEP-D; MATCH: pill heights and keycaps follow `Button` tokens (already 46px; verify) |
| R15 | Vendor name "Unknown vendor" | See §3 |

### Issues

| # | Difference | Verdict |
| --- | --- | --- |
| I1 | Left rail is **one white card** "OPEN · 3 / Oldest pay-by first", full-bleed 3-line rows → floating rows with avatars on the canvas, heading "27 NEED A DECISION" | MATCH: single card, "OPEN · 27", sort note "Largest at risk first" (KEEP-S for "Oldest pay-by"), rows with amber outline warning icon instead of avatars |
| I2 | Row lines: vendor + amount, "Price +2.5% · KSS-20481 · line 6", "Pay by 13 Oct · in 5 days" → vendor + amount, code + "+1", no third line | MATCH: line 2 is `code · invoice no.`; line 3 "needs a manager" from `requiredRole` replaces the pay-by line (KEEP-S for pay-by) |
| I3 | Active row `#FDF2DF` wash with `#A66A14` code text → white pill on canvas | MATCH wash; text stays `variance-ink` (KEEP-A) |
| I4 | "RESOLVED THIS WEEK" 14 issues chart, median 6 min | KEEP-S (U-GAPS: no field) |
| I5 | Key-hint footer "↑ ↓ move · ↵ open evidence" | MATCH: keycap footer; the app already binds ↑/↓, so the hint says "↵ open full review" |
| I6 | Right side is **one** halo card: eyebrow "ISSUE 3 OF 3 · POSSIBLE DUPLICATE", grey pill "Open evidence ↗" → two stacked cards (vendor header, then exception), blue text link "Open full review ↗" | MATCH: one halo card, eyebrow "ISSUE n OF N · CODE", grey `muted-pill` "Open full review ↗" |
| I7 | Diff table: FIELD / THIS INVOICE / ✓ or ≠ in a 22px circle / PAID SEP 24, 45px rows, `#F7F8FA` tint on differing rows, no hairlines between same rows → plain ✓ / ✗ glyphs, 41px rows, column header "EARLIER INVOICE" | MATCH: circle icons (grey check, amber ≠), 45px rows, tint. Header stays "EARLIER INVOICE" (KEEP-S: no paid date, U-GAPS) |
| I8 | "6 of 8 fields identical to a paid invoice" hatched 8-segment bar | MATCH, adapted: "2 of 4 fields identical to the earlier invoice", segments from the four compared rows (client-side compare, G6) |
| I9 | Duplicate table rows: PO, GRN, lines, GSTIN & bank | KEEP-S (U-GAPS: diff shows vendor, number, date, total only) |
| I10 | "SAME RECEIPT, BILLED TWICE" timeline | KEEP-S (G6 drops it; needs paid/GRN dates) |
| I11 | Headline sentence "SA-2210 looks like SA-2197, which you paid on 24 Sep." | KEEP-S (paid date not available); the app's code pill + subject + explanation stay |
| I12 | ~~KEEP~~ **MATCH (done)**. Consequence radio cards "Reject as duplicate / Not a duplicate · approve" (16px radius, "Concord suggests" pill) with ₹ consequences → Skip / Hold / Reject / Approve and waive in a bottom bar | KEEP-S for now: G5 turns these into "Request credit note" and "Approve as billed" cards showing `amountAtRiskPaise`; the current footer bar was a decision at U-08 and the tests drive it. Owner decided: switch to cards (done). |
| I13 | Embedded "Draft a note…" Ask bar | KEEP-S (G10) |
| I14 | Triage footer "0 of 3 resolved today" + 3-segment bar | KEEP-S (no per-day resolved figure) |
| I15 | Skip [S] pill white, Reject cobalt CTA → Skip white, Reject grey, Approve grey (role) | KEEP-D (role gating) |

### Live

The app's Live page shows "Connecting…" under fixtures (no socket), so a populated side-by-side needs a driven socket. In the implementation phase the screenshot script will drive the page with `page.routeWebSocket` frames taken from `test/live.test.tsx`; the rows below are from the source and need re-checking against that.

| # | Difference | Verdict |
| --- | --- | --- |
| L1 | Headline "48 of 48 invoices reconciled" 27px + "Batch complete" pill; Replay trace + Open Invoice Queue buttons | MATCH for headline/pill rhythm. Replay trace is KEEP-S (no replay in the PRD) |
| L2 | Eyebrow "CLOUDFLARE WORKFLOWS · BATCH #48" → "BATCH · <id>" plus a source chip "Sample batch · recorded model responses" | KEEP-D (`Batch.source`, U-13); the raw id `_FIXTURE` in fixtures is KEEP-D |
| L3 | Waffle + legend inside the card | MATCH (shared `WaffleBar` change from Q7/Q9) |
| L4 | KPI strip: PARSED, GROUNDED SPANS, GST CHECKED, AUTO-APPROVED, EXCEPTIONS with hairline dividers | MATCH layout; "Grounded spans" and "GST checked" are KEEP-S unless `BatchState.counts` carries them (verify in the driven shot) |
| L5 | Trace card: stage columns PARSE / EXTRACT / GROUND / GST / MATCH, bars with end caps, Inspect pill per row | KEEP-S for the stage names (G14: Parse, Extract, Ground, Validate, Match, Explain); MATCH for bar and Inspect-pill styling |
| L6 | Blue "Live connection lost" banner while connecting under fixtures | MATCH: no reconnect banner when the page is on fixtures (nothing is connecting); banner stays for real sockets (brief §5.9) |
| L7 | "Waiting for the first update…" empty state | KEEP (brief §5.10) |

### Drop

| # | Difference | Verdict |
| --- | --- | --- |
| D1 | Card is ~896px wide (x 313–1208) → 608px | MATCH |
| D2 | Title "Drop a folder of Indian AP PDFs" 27px → "Drop Indian AP PDFs" | KEEP-D (a folder is not what the browser uploads) |
| D3 | Subtitle claims GSTIN "mod-36 check digits", "classifies every PDF into PO, GRN, or Tax Invoice" → app text | KEEP-D (the app's sentence matches the pipeline; the prototype's claim about classification stacks is not a result the UI has before a run) |
| D4 | Tray copy "Supports GST Tax Invoices · Purchase Orders · Goods Receipt Notes" → adds "up to 1.90 MB each · 50 files a batch" | KEEP-D (limits are real, decision 0008, 0022) |
| D5 | Icon squircle 52px → 48px | MATCH |
| D6 | "Load sample batch (48 PDFs)" with a ↵ keycap → "Load sample batch" | KEEP-D for the count (not in the API before the load); MATCH: ↵ keycap if the shortcut is bound (verify, otherwise skip) |
| D7 | Sticky launch bar "0 of 3 stacks ready" with 3-segment progress and a muted "↑ Drop or load a batch to run" pill → no bar until files exist | MATCH, adapted: idle bar "0 files ready" + muted pill; "3 stacks" is KEEP-S (classification result not known before a run) |
| D8 | Tray vertical rhythm and tray radius 20 | MATCH already |

### Ask

| # | Difference | Verdict |
| --- | --- | --- |
| A1 | Header: dark orb tile (36px), "Ask Concord", "Typed D1 ledger queries · cited spans · zero raw SQL" → plain title, "Read-only questions about the ledger" | MATCH: orb tile. Subtitle stays (KEEP-D: the prototype line names D1 and "cited spans" that the answer may not have) |
| A2 | Input at the **top** (pill, sparkle icon, cobalt Ask with ↵ keycap), answer card below → input pinned at the bottom, grey Ask | MATCH: input on top, cobalt Ask with ↵ keycap. Label "Your question" stays (axe) |
| A3 | Three suggestion chips, one "Draft credit-note request…" | KEEP-S for the draft chip (G10). The two ledger chips: **owner call** (static example prompts; no data, but they promise answers the Ask tools must give) |
| A4 | Verified answer card with D1 trace pill and 18px verdict headline → plain text, green "Verified against the ledger" line, invoice chip | MATCH: card with the verified pill; headline size stays body text (KEEP-D: the answer is free text, not a verdict) |
| A5 | Citation chips `#E8F0FE`, cobalt text | MATCH already; text uses `action-ink` (KEEP-A) |
| A6 | Esc keycap + close | MATCH already |

## 3. Item 5: vendor not in the master

- `InvoiceListItem.vendorName` is the **master** vendor's name (`vendors.name` join, `apps/api/src/routes/batches.ts:328`), so it is `null` when the GSTIN fails the master lookup. The list response has **no** extracted supplier name.
- `InvoiceDetail.header.supplierName` is the printed name (a `CitedValue`), and `InvoiceDetail.vendor` is the master match. So **Review** can show the printed name with the marker today.
- **Queue, Issues rail, command palette** read the list item and cannot.
- Fixture adapter (`lib/adapters.ts:18`) already falls back to the printed name, so fixtures hide this; the live list would show "Unknown vendor" for every unmatched supplier.

Plan: Review shows `vendor.name ?? header.supplierName.raw` with a small "not in vendor master" marker now. For the list, **proposal to the backend** (not built by the UI): add `supplierName: string | null` (the extracted name, `raw`) to `InvoiceListItem`, an additive contracts change (**contracts 1.3.0**; 1.2.0 is already taken). Until then the list keeps "Unknown vendor" for a null `vendorName`, with the marker's wording on the avatar's `title`. A fixture-only fallback would make the screenshots look right and the live app wrong, so I will not add one.

**Closed (contracts 1.3.0):** `InvoiceListItem.supplierName` exists. Queue, the Issues rail and halo card, the command palette and the duplicate diff show the printed name with a small "not in vendor master" marker when `vendorName` is null (`components/ui/VendorLabel.tsx`); "Unknown vendor" remains only when neither was read. The hover-title stopgap is gone.
