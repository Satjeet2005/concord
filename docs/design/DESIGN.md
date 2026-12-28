# Concord design system (`DESIGN.md`), inspired by Assay

**Visual direction inspired by** Assay (Puji Ari / North for Dipa Inhouse, Oct 2026) — *Modern Paper Ledger*  
**Reference shots (inspiration only):**
- Matching / Evidence View: `https://dribbble.com/shots/27806261-Assay-AI-Invoice-Matching-Dashboard-UI-Animation` (`1600×1200`)
- Issues / Duplicate Diff: `https://dribbble.com/shots/27808889-Assay-AI-Invoice-Issues-Dashboard-Animation` (`3200×2400`)
- Invoice Queue: `https://dribbble.com/shots/27813228-Assay-AI-Invoice-Queue-Dashboard-Animation` (`3200×2400`)
- Close Timeline & Mobile Approval: `https://dribbble.com/shots/27825097-Assay-AI-Accounting-Dashboard-Mobile-Approval` (`3200×2400`)
- Contextual Notifications Popover: `https://dribbble.com/shots/27846062-Assay-AI-Invoice-Review-Notification-UI-Animation` (`3200×2400`)

**Target Production Stack:** React Router 7 (Framework Mode) · TypeScript · Tailwind CSS v4 · Motion (`motion/react`) · TanStack Table · `pdf.js` · Lucide Icons (`1.5px–1.75px` strokes)  
**Domain:** Concord — AI Three-Way-Match Agent for Indian Accounts Payable (PO · GRN · GST Tax Invoice · GSTIN mod-36 · CGST/SGST/IGST)

---

## 1. Design Philosophy & Visual Rules

Concord is a **calm, light-first precision financial ledger** with a visual direction inspired by Assay.

1. **Calm slate canvas, elevated pure-white cards.** The workspace rests on `#F2F3F6` with `#FFFFFF` `rounded-[22px]` cards separated by crisp hairlines (`#ECEDF1` / `#F0F1F5`) and whisper-soft ambient elevation. Secondary inset trays (PDF document viewer, drop tray) use `#F7F8FA` (`rounded-[24px]` / `rounded-[20px]`).
2. **One color per semantic meaning.** Never use color decoratively:
   - **Emerald / Mint (`#218E62` / `#ACE0C3` / `#E6F7EE`)** — Proven, matched, passed deterministic check, CI gate passing, or rupees saved.
   - **Warm Ledger Amber (`#9A5B00` / `#B36B00` / `#E9A73F` / `#FDF6E7` / `#FDF2DF`)** — Needs human judgment, price/quantity variance over tolerance, duplicate billing, or paused workflow row (`#FDF8EE`).
   - **Cobalt Blue (`#447DE9` / `#356CD6` / `#E8F0FE`)** — Human action (primary CTA pills, bulk checkboxes, AI suggestion badge, unread notification dots, `/PO-7731` citation chips, live workflow playhead).
3. **Geist Medium (`500`) display hierarchy — never chunky bold.** Assay achieves its calm editorial precision by using `Geist` `font-medium` (`500`) with tight negative tracking (`-0.025em`) for large metrics (`27px`, `26px`, `25px`, `24px`, `20px`) rather than heavy `700` bold.
4. **Strict Mono Discipline.** Reserve `Geist Mono` strictly for: uppercase micro-eyebrows (`10.5px–11px`), table column headers, confidence/recall `%`, clock timestamps (`10:12`, `9:58`), keycaps (`A`, `H`, `R`, `S`, `↵`, `Esc`), PDF invoice table values, GSTINs, and `/PO-7731` / `/SA-2197` citation chips. All other numbers (₹ amounts, line counts, vendor sub-labels, dates, KPIs, precision %) use **`Geist` sans with `tabular-nums`**.
5. **Verdict first, proof immediately below.** Every exception opens with a single plain-English sentence stating the exact discrepancy, followed immediately by one visual proof (45° hatched price-step chart, 8-row field diff table, or PDF provenance rail) and side-by-side consequence radio cards.
6. **Architectural 45° diagonal hatching.** Price-variance step charts, proven confidence bar charts, and value-weighted progress bars use `-45deg` hatched fills with crisp `2px` solid top caps—snapping to solid emerald gradient on hover.
7. **Borderless floating pills everywhere.** Toolbar controls, segmented switchers, sort/export buttons, header utility pills, `Open original ↗` / `Inspect ↗` / `↗ Review` buttons, and bottom action pills use borderless white floating pills (`shadow-[0_2px_10px_rgba(14,17,22,0.06),0_0_0_1px_rgba(14,17,22,0.035)]`) instead of heavy grey outlines.

---

## 2. Exact Color Tokens (Pixel-Verified from Assay Retina Stills)

### Surfaces, Trays & Borders

| Token | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Canvas | `#F2F3F6` | `--color-canvas` | Main workspace background behind cards, Ask Concord drawer body |
| Surface | `#FFFFFF` | `--color-surface` | Primary `22px` cards, pure-white `<thead>`, left rail, popovers, floating pills |
| Tray Surface | `#F7F8FA` | `--color-tray` | Left PDF viewer tray (`rounded-[24px]`), Drop Zone dashed tray, diff-row wash |
| Subtle Hover / Inset | `#FAFBFD` | `--color-surface-subtle` | Table row hover wash, selected eval case inspector, vendor draft inset |
| Footer / Utility Wash | `#F5F6F8` | `--color-footer-wash` | Notifications popover footer, `⌘K` Command Palette footer, `Esc` keycap |
| Selected Row | `#F4F7FE` | `--color-surface-selected` | Bulk-checked Queue rows, active `⌘K` Command Palette row |
| Hairline Divider | `#ECEDF1` | `--color-border` | Card section headers, `<thead>` bottom rule, KPI vertical dividers |
| Row Divider | `#F0F1F5` | `--color-row-border` | Subtle table row separators (omitted on first row), chart baselines |
| Dashed Check Divider | `#E4E6EC` | `--color-check-divider` | Dashed dividers inside `Invoice checks (4 / 4 proven)` |
| Track Neutral | `#ECEEF2` | `--color-track` | Unfilled `96px` confidence bars, pending waffle blocks, hollow progress segments |
| Held Waffle Block | `#E8EAEE` / `#D8DCE3` | `--color-waffle-held` | Held-by-rules waffle blocks (`#E8EAEE` on Queue, `#D8DCE3` on Live Run) |
| Gate / Threshold Tick | `#8E95A0` | `--color-gate-tick` | `1.5px × 12px` vertical 95% confidence / CI recall gate tick mark |

### Ink & Typography

| Token | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Ink Primary | `#0E1116` | `--color-ink` | Headings, vendor names, primary ₹ totals, active nav squircle, active segmented pill |
| Brand Squircle | `#16191F` | `--color-brand-dark` | `48×48px` left-rail logo squircle, Ask Concord & `⌘K` mini-orb badges |
| Ink Body / Secondary | `#52565E` | `--color-ink-secondary` | Explanatory prose, subtitles, table secondary numbers, inactive pill labels |
| Ink Muted | `#6B6F76` | `--color-ink-muted` | Mono micro-eyebrows, `<thead>` labels, vendor sub-lines, helper labels |
| Ink Faint | `#8E95A0` / `#9AA0A8` | `--color-ink-faint` | Info `(i)` icons, placeholders, `gate 95%` labels, keycap hints |
| Ink Inverse | `#FFFFFF` | `--color-ink-inverse` | Text/icons inside `#0E1116` active pills and `#447DE9` cobalt CTAs |

### Semantic: Emerald / Mint (Proven & Matched)

| Token | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Proven Solid / Ink | `#218E62` | `--color-proven` | Matched `INV·PO·RCV` dots, `≥ 95%` confidence fill, passing status pills, savings text, Gantt check caps |
| Checkmark Green | `#4CA87B` | `--color-check-green` | Bare checkmarks in `Invoice checks (4 / 4 proven)` and Drop Zone sorted stacks |
| Proven Mint Block | `#ACE0C3` | `--color-proven-block` | Approved-by-rules waffle blocks, Close & Live Run Gantt bars |
| Proven Pill Wash | `#E6F7EE` / `#E3F6EC` | `--color-proven-wash` | `CI gate passing`, `Passing`, `Batch complete`, `48 PDFs classified`, `✓ PROVEN 6/7` stamp |
| Proven Hatch Base | `#EFF8F3` | `--color-proven-hatch-bg` | Base fill under `-45deg` `#8DD4B0` emerald hatching |

### Semantic: Warm Ledger Amber (Needs Call / Variance / Duplicate)

| Token | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Variance Ink | `#9A5B00` / `#A66A14` / `#B36B00` | `--color-variance-ink` | Warning pill text, active Issue rail item, `Below gate` pill, amber accents |
| Variance Solid | `#E9A73F` / `#D99B38` | `--color-variance` | Issue waffle blocks, trailing progress bar segment, amber Gantt pause cap, `Needs you` dot |
| Variance Bar Fill | `#F3C87E` | `--color-variance-bar` | Paused/flagged exception Gantt bar in Live Run |
| Variance Halo Border | `#EAD3A5` | `--color-variance-border` | `1.5px` border on `STEP 1 · LINE 6` Decision Halo Card |
| Variance Wash | `#FDF6E7` / `#FDF2DF` | `--color-variance-wash` | Active Issue rail highlight, `Below gate` pill, PDF Line 6 wash, `/PO-7731` & `/SA-2197` chips |
| Pending Row Wash | `#FDF8EE` | `--color-pending-row` | Subtle warm row wash on pending December Close & paused Live Run Gantt rows |

### Semantic: Cobalt Blue (Action, Selection & AI Assist)

| Token | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Action Primary | `#447DE9` | `--color-action` | Primary `46px`/`44px` CTA pills, checked checkboxes, unread notification dots, live playhead |
| Action Hover | `#356CD6` | `--color-action-hover` | Hover state for primary CTAs, citation chip text, `Running live…` text |
| Action Soft Border | `#B7CFF9` | `--color-action-border` | `1.5px` border on AI-suggested / selected consequence radio cards |
| Action Wash | `#E8F0FE` | `--color-action-wash` | `✦ Concord suggests` badge, `/KSS-20481` citation chips, `Running live…` pill |

### Semantic: Hard Fraud / Blocked (Concord Indian AP Extension)

| Token | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Blocked Ink | `#B42318` | `--color-blocked-ink` | Critical GSTIN check-digit failure, bank-account fraud, prompt-injection alert |
| Blocked Wash | `#FEF3F2` | `--color-blocked-wash` | Critical fraud pill background |
| Blocked Border | `#FECDCA` | `--color-blocked-border` | `1px` fraud pill border |

---

## 3. Typography & Indian AP Formatting

### Font Loading (Google Fonts)
Load **`Geist`** (`400;500;600;700`) and **`Geist Mono`** (`400;500;600`) in `<head>`:
- **Primary UI Sans:** `'Geist', -apple-system, BlinkMacSystemFont, sans-serif`
- **Monospace:** `'Geist Mono', ui-monospace, SFMono-Regular, monospace`

### Verified Type Scale

| Role | Font | Size | Weight | Tracking | Example |
| --- | --- | --- | --- | --- | --- |
| Top Page Title | Geist | `25px` | `500` | `-0.025em` | `Invoice queue` · `Issues` · `Eval scoreboard` |
| Hero Card Metric | Geist (`tabular-nums`) | `27px–28px` | `500` | `-0.025em` | `48 invoices` · `0 false approvals` · `75.0%` |
| Sticky Bar / Proven Total | Geist (`tabular-nums`) | `26px` | `500` | `-0.025em` | `₹72,065.00` · `₹3,40,470.00` |
| KPI Strip Numeral | Geist (`tabular-nums`) | `24px` | `500` | `-0.02em` | `96.4%` · `91.2%` · `672` |
| Decision Card Verdict | Geist | `22px` | `500` | `-0.02em` | `Keystone raised prices on 01 Sep, after PO-7731.` |
| Footer Progress Count | Geist (`tabular-nums`) | `20px` | `500` | `-0.02em` | `0 of 3` · `48 documents ready` |
| Ask Verdict Headline | Geist | `18px` | `500` | `-0.02em` | `3 vendors have active exceptions totalling ₹62,250.00` |
| Primary CTA / Pill Text | Geist | `13.5px–14px` | `500` | `0` | `Approve 3 invoices` · `Start Live Reconciliation` |
| Table Primary / Legend | Geist (`tabular-nums`) | `13.5px` | `500` / `400` | `0` | `Keystone Steel Supply` · `Approved by rules 36` |
| Body / Subtitles | Geist | `13px–14px` | `400` | `0` | `+2.5% is over your 2% price tolerance` |
| Secondary Row Meta | Geist (`tabular-nums`) | `12px–12.5px` | `400` | `0` | `KSS-20481 · 7 lines` · `gate 95%` |
| Eyebrow / `<thead>` | Geist Mono | `10.5px–11px` | `400–500` | `+0.06em–0.07em` | `TODAY · INVOICES IN` · `RECALL VS GATE` |
| Confidence / Clock / Chip | Geist Mono (`tabular-nums`) | `11px–12px` | `500` | `0` | `94.1%` · `10:12` · `/PO-7731` |
| Left Rail Label | Geist | `11px` | `500` | `0` | `Queue`, `Issues`, `Live`, `Impact`, `Evals` |

### Indian Formatting Rules
- **Currency (`en-IN`):** Always format with Indian lakh/crore grouping via `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 })` (e.g., `₹3,94,620.00`, `₹4,56,870.00`).
- **Tabular Alignment:** `tabular-nums` on every currency figure, percentage, date, line count, and live counter.
- **GSTINs & Refs:** Always `Geist Mono` (`27AABCU9603R1ZM`, `PO-7731`, `GR-548`, `KSS-20481`).

---

## 4. Radii, Elevation & Shadows

| Element | Radius | Border / Ring | Shadow |
| --- | --- | --- | --- |
| Primary Ledger Cards | `22px` | `1px solid rgba(14,17,22,0.05)` | `0 1px 2px rgba(14,17,22,0.03), 0 6px 20px rgba(14,17,22,0.03)` |
| PDF Tray (`#F7F8FA`) | `24px` | None | Inset tray surface |
| Decision Halo Card (Amber) | `22px` | `1.5px solid #EAD3A5` | `0 1px 3px rgba(179,107,0,0.05), 0 12px 32px rgba(233,167,63,0.14)` |
| Sticky Bottom Action Bar | `22px` | `0 0 0 1px rgba(14,17,22,0.05)` | `0 8px 28px rgba(14,17,22,0.08)` |
| Popovers / Modals / Drawer | `22px` | `0 0 0 1px rgba(14,17,22,0.06)` | `0 24px 64px rgba(14,17,22,0.18)` |
| Consequence Radio Card | `16px` | `1px solid #E6E8EE` (`1.5px solid #B7CFF9` suggested/active) | None |
| Left Rail Active Pill (`62×60px`) | `16px` | None | `0 4px 12px rgba(14,17,22,0.16)` |
| Brand Logo Squircle (`48×48px`) | `14px` | `1px solid rgba(255,255,255,0.10)` | `0 4px 12px rgba(14,17,22,0.20)` |
| Floating White Pills (`44px`/`46px`) | `9999px` | `0 0 0 1px rgba(14,17,22,0.035)` | `0 2px 10px rgba(14,17,22,0.06)` |
| Primary Cobalt CTA (`44px`/`46px`) | `9999px` | None | `0 6px 18px rgba(68,125,233,0.28)` |
| Waffle Blocks (`28px` tall) | `4px` | None | None |
| Keycaps (`22×22px`) | `6px` | `1px solid currentColor/25%` | None |

---

## 5. Persistent App Chrome & Overlays (Pixel-Exact Specs)

### A. Left Icon Rail (`82px` fixed, `#FFFFFF`, `border-r border-[#ECEDF1]`)
- **Brand Mark:** `48×48px` `#16191F` squircle (`rounded-[14px]`) with luminous cobalt `.concord-orb` centered inside.
- **Nav Items:** `62×60px` clickable targets, `1.5px` stroke Lucide icons (`20px`), `11px font-medium` labels. Active route fills `#0E1116` (`rounded-[16px]`) with white icon/label.
- **Routes:** `Drop` (Upload), `Live` (Activity), `Queue` (Layers — default), `Issues` (AlertTriangle + circular count badge `3`), `Impact` (TrendingUp), `Evals` (ShieldCheck).
- **Bottom Pinned:** `Policy` (Sliders) and `Help` (HelpCircle).

### B. Top Utility Header (`64px+`, transparent on `#F2F3F6` canvas)
- **Left:** `25px font-medium` page title + `13.5px text-[#6B6F76]` subtitle.
  - On **Issues**, subtitle shows `3 need your call · ₹4,56,870.00 on hold` and the `Upload invoices` pill is hidden.
  - On **Split-View Evidence Review (`route === 'review'`)**, the header transforms directly into Assay's single-row detail bar: `44px` circular Back `←` pill, `48×48px` tinted vendor squircle, vendor name + invoice meta, inline canvas KPIs (`Save if paid by`, `Invoice total`, `Assigned to You`), plus `Activity`, `···`, and `🔍` floating pills.
- **Right:** `44px` floating white pills: `Upload invoices` (hidden on Issues), `Ask Concord or search invoices /` (`⌘K`/drawer trigger), circular bell icon button with neutral dot (opens Notifications Popover), and `44px` user avatar.

### C. Contextual Notifications Popover (`420px`, `rounded-[22px]`)
- **Filter Pill:** Compact left-aligned segmented pill (`All 7 | • Needs you 2 | Updates 5`) with `#E9A73F` amber dot on `Needs you`.
- **Rows:** Section sub-header, `#447DE9` cobalt unread indicator dots, `36px` tinted circular icons, `10:12` / `9:58` `Geist Mono` clock timestamps, and floating white `↗ Review` action pills.
- **Footer:** `#F5F6F8` bar with `Notification settings` on the left and `Also sent to your phone` on the right.

### D. Ask Concord Slide-Over Drawer (`580px`, `#F2F3F6` canvas)
- **Header:** Pure white (`px-6 py-4`, `border-b border-[#ECEDF1]`), `34×34px` dark squircle + orb, `16px font-medium` `Ask Concord`, `12px` subtitle, `#F7F8FA` `Esc ×` close pill.
- **Input Bar:** `50px` floating white pill (`rounded-full`) with sparkle lead icon and `36px` cobalt `Ask ↵` pill button.
- **Starter Prompts:** Borderless floating white pills (`px-3.5 py-1.5 rounded-full`, `12.5px`).
- **Response Card (`rounded-[22px]`):** `#E6F7EE` / `#218E62` verified D1 trace pill + `18px font-medium` verdict headline. Supports two live modes:
  - **Ledger Query Mode:** Full-bleed pure-white `<thead>` table with `#E8F0FE` / `#356CD6` clickable `/KSS-20481` citation chips and tabular Geist sans exposure amounts.
  - **Vendor Draft Mode:** `#FAFBFD` inset draft card (`Subject` + body) with `Open /KSS-20481 evidence ↗` jump link and `Copy note` floating pill.

### E. `⌘K` Command Palette (`560px`, `rounded-[22px]`)
- **Scrim & Card:** `#0E1116/25 backdrop-blur-[3px]`, `rounded-[22px]` white card with `shadow-[0_24px_64px_rgba(14,17,22,0.18)]`.
- **Header:** `26×26px` dark squircle + orb, `14.5px` Geist input, `#F5F6F8` `Esc` keycap.
- **Grouped Results:** Labeled `SCREENS` and `INVOICES` sections (`10.5px` uppercase mono eyebrows), `30px` tinted icon circles, inline mono invoice ID badges (`KSS-20481`), `#F4F7FE` active keyboard row wash + cobalt `↵` badge. Full `↑` / `↓` / `↵` / `Esc` keyboard support.
- **Footer:** `#F5F6F8` bar with white `↑` `↓` `↵` keycaps.

---

## 6. Screen-by-Screen & Component-by-Component Specifications

### Screen 1 — Drop Zone (2 Components)
1. **Upload & Auto-Sort Drop Zone Card (`rounded-[22px]`, `px-8 py-7`):**
   - Eyebrow `INGEST · THREE-WAY MATCH PIPELINE` (`11px` mono), `27px font-medium` headline (`Drop a folder of Indian AP PDFs`), `14px` `#52565E` subtitle.
   - Inset `#F7F8FA` dashed tray (`rounded-[20px]`, `1.5px` dashed `#D5D9E2`, cobalt hover wash) with `52×52px` floating white icon squircle (`rounded-[16px]`).
   - Idle CTAs: `46px` cobalt `Load sample batch (48 PDFs)` pill (`22×22px` `↵` keycap) + `46px` floating white `Browse PDFs` pill wired to real `<input type="file" multiple accept=".pdf">` and `dragover`/`drop` handlers.
   - Fanning state: Cobalt `#E8F0FE` status pill + fanned `rounded-[14px]` elevated white document slips with per-card spinners.
   - Sorted state: `#E6F7EE` / `#218E62` verified banner + floating `Reset` pill + 3 elevated `rounded-[16px]` white stack cards (`PURCHASE ORDERS`, `GOODS RECEIPTS (GRN)`, `TAX INVOICES`) with `#F0F1F5` row dividers and bare `#4CA87B` checkmarks.
2. **Sticky Launch Action Bar (`rounded-[22px]`, `px-6 py-4`):**
   - Persistent two-state floating footer bar. Left: `20px font-medium` tabular readout (`0 of 3 stacks ready` → `Classifying 48 PDFs…` → `48 documents ready`), stack breakdown sub-line, and 3-segment `#ECEEF2`/`#447DE9`/`#218E62` progress bar.
   - Right: Muted `#EFF0F3` `46px` `↑ Drop or load a batch to run` pill while idle/fanning → floating white `Clear` pill + `46px` cobalt `Start Live Reconciliation` CTA (`22×22px` `R` keycap) once sorted.

### Screen 2 — Live Run (2 Components)
1. **Cloudflare Workflows Batch Progress & Waffle Card (`rounded-[22px]`, `px-6 py-5`):**
   - Eyebrow `CLOUDFLARE WORKFLOWS · BATCH #48`, `27px font-medium` tabular headline (`48 of 48 invoices reconciled`), inline live status pill (`Running live…` cobalt pulse → `✓ Batch complete` emerald), and `44px` floating `Replay trace` + cobalt `Open Invoice Queue` pills.
   - Live-filling 48-block waffle (`28px` tall, `4px` radius, `4px` gap, `#ACE0C3` / `#D8DCE3` / `#E9A73F`) + `13.5px` legend (`Approved by rules · Held by rules · Issues`).
   - 5-KPI telemetry strip (`PARSED`, `GROUNDED SPANS`, `GST CHECKED`, `AUTO-APPROVED`, `EXCEPTIONS`) in `24px font-medium` tabular Geist with `#ECEDF1` vertical hairlines.
2. **Pipeline Trace Gantt Timeline Card (`rounded-[22px]`, overflow-hidden):**
   - Pure-white 12-column aligned stage header (`INVOICE` · `PARSE | EXTRACT | GROUND | GST | MATCH` · `EVIDENCE`).
   - Full-bleed `#F0F1F5`-divided rows (`px-6 py-3.5`) with `#FDF8EE` warm amber wash on paused/flagged exceptions and `30px` circular `#E6F7EE`/`#FDF2DF` status badges.
   - 5-column vertical dashed `#ECEEF2` gridlines, live cobalt playhead needle during replay, `#ACE0C3` mint bars with `#218E62` check caps, `#F3C87E` amber bars with `#D99B38` pause caps, and floating white `Inspect ↗` pills.

### Screen 3 — Invoice Queue (7 Components — Default Landing Route)
1. **Left Icon Rail & Brand Mark** *(see §5A)*.
2. **Top Utility Header** *(see §5B)*.
3. **`TODAY · INVOICES IN` Waffle Card (`rounded-[22px]`):** `27px font-medium` `48 invoices`, two-line right-aligned rule strip with interactive `≥ 95%` button + cobalt `Edit rules` link, `28px` `4px`-radius 48-block waffle (`#ACE0C3` approved, `#E8EAEE` held, `#E9A73F` issues), and `13.5px` legend.
4. **`EARLY-PAY · THIS WEEK` Timeline Card (`rounded-[22px]`):** `27px font-medium` savings headline + `3 discounts expire`, open proportional horizontal timeline with `Today` tick, clickable `9px`/`15px`/`12px` mint dots, and baseline-aligned date & vendor rows.
5. **Queue Toolbar & Segmented Pill Switcher:** Borderless floating `Needs you 12 | Approved by rules 36 | All 48` pill (tabular Geist sans counts), `44px` floating `Sort: pay-by date ⌄` pill + custom popover, `44px` floating `Export` pill downloading `concord-invoice-queue.csv`, zero bottom toolbar border.
6. **Grouped Queue Table & Rows (`rounded-[22px]`):** Pure-white `<thead>` with `(i)` tooltips on `INV PO RCV` and `CONFIDENCE`; pure-white `ISSUES · 3` and `HELD BY RULES · 9` group headers with dynamic `Select all eligible (8)` checkbox; no phantom focus ring on load (`focusedRowIndex: -1`); no first-row top borders; `36px` tinted vendor circles; outline amber warning icons; `96px × 5px` confidence bars with `95%` vertical gate tick; tabular Geist sans sub-labels.
7. **Sticky Bottom Action Bar (`rounded-[22px]`):** `26px font-medium` tabular selected total, `46px` floating white `Hold [H]` pill, and `46px` cobalt `Approve N invoices [A]` pill (`22×22px` keycaps) with `600ms` hold-to-approve safety sweep for batches `> ₹2,50,000`.

### Screen 4 — Split-View Evidence Review (6 Components)
1. **Invoice Detail Top Bar:** Single-row transformed header (`44px` Back `←`, `48px` vendor squircle, vendor name, inline canvas KPIs `Save if paid by` / `Invoice total` / `Assigned to You`, `Activity`, `···`, `🔍` pills).
2. **Left PDF Document Sheet & Toolbar:** `#F7F8FA` `rounded-[24px]` tray, borderless `invoice_KSS-20481.pdf · 6 proven · 1 needs your call · Open original ↗` toolbar, elevated pure-white paper sheet, `BILL TO` header, connected vertical green provenance rail, amber left-bar Line 6 wash, tilted `-5°` `✓ PROVEN 6/7` green rubber stamp, and 4-row ledger totals.
3. **Left Bottom `Invoice checks (4 / 4 proven)` List:** Integrated inside the `#F7F8FA` tray, sparkle header, bare `#4CA87B` checkmarks, dashed `#E4E6EC` dividers, `13px` tabular Geist sans details.
4. **Right Top `STEP 1 · LINE 6` Decision Halo Card (`rounded-[22px]`, `#EAD3A5` halo):** `22px font-medium` verdict headline, 45° amber-hatched step chart with inline `Invoice ₹613.00`, `#F0F1F5` axis + discreet `3-way lines →` toggle, `16px`-radius consequence radio cards with `#E8F0FE` sparkle `Concord suggests` pill, and `50px` embedded `Ask Concord` bar with `/PO-7731` chip + blinking caret.
5. **Right Middle `PROVEN · NO ACTION NEEDED` Confidence Bar Chart Card (`rounded-[22px]`):** `26px font-medium` proven total, top hairline + `#D8DCE3` baseline, floating white emerald `%` pills above 45° emerald-hatched bars, solid emerald gradient hover fill + floating `+X.X pts` tooltip card, clean Geist x-axis labels.
6. **Right Bottom Proven Progress & Action Footer Bar (`rounded-[22px]`):** Opens with `reviewChoice: null`; value-weighted borderless emerald-hatched segments + trailing `#E9A73F` amber segment; two-state `46px` CTA (`↑ Decide line 6 to approve` → cobalt `✓ Approve ₹3,94,620 [A]` once a consequence card is selected).

### Screen 5 — Issues / Duplicate Diff (4 Components)
1. **Unified Left Master Rail & Issues Header:** `3 need your call · ₹4,56,870.00 on hold` subtitle (`Upload invoices` hidden); single tall `rounded-[22px]` card with `OPEN · 3` / `Oldest pay-by first`, full-bleed 3-line rows with `#FDF2DF`/`#A66A14` active state, 4-bar `RESOLVED THIS WEEK` chart (`median 6 min to decide`), and `↑ ↓ move · ↵ open evidence` keycap footer.
2. **Right Duplicate Diff Header, `6 of 8` Hatched Bar & 8-Row Diff Table (`rounded-[22px]`):** `#EFF0F3` `Open evidence ↗` pill, 8-segment amber-hatched/hollow micro-bar, open borderless `FIELD | THIS INVOICE | ✓/≠ | PAID SEP 24` table with `#F7F8FA` diff-row tint.
3. **`SAME RECEIPT, BILLED TWICE` Timeline & Decision Card (`rounded-[22px]`):** Open 4-point horizontal timeline (`GR-548 received` → `SA-2197 paid` → `12 days later` amber span → `SA-2210 billed` → `Today`), Screen-4-matching `16px` consequence radio cards, and `50px` `Ask Concord` bar with `/SA-2197` chip.
4. **Right Bottom Triage Progress Footer Bar (`rounded-[22px]`):** `20px font-medium` `0 of 3` + `resolved today`, 3-segment emerald/amber/grey step bar, `46px` floating white `Skip [S]` pill + cobalt `Reject as duplicate [R]` CTA.

### Screen 6 — Impact Ledger (2 Components)
1. **Top 4 KPI Cards & December Close · 7 Business Days Gantt (`rounded-[22px]`):** Four `28px font-medium` KPI cards (`TOUCHLESS RATE`, `OVERBILLING CAUGHT`, `TIME PER INVOICE`, `AI COST PER INVOICE`) + Assay-exact **December Close · 7 Business Days** Gantt (`11 of 12 tasks`, orb/owner icons, `#ACE0C3` mint bars + `#218E62` check endpoints, Day 6 vertical needle, `#FDF8EE` pending row).
2. **`SIGN-OFF · BOOKS LOCK WHEN ALL THREE HOLD` Gate Card & Study Cards (`rounded-[22px]`):** 3-row sign-off gate checklist + upgraded `22px` Human Baseline Study and AI Gateway Unit Economics cards.

### Screen 7 — Eval Scoreboard (2 Components)
1. **Top Hard Gate & 50-Case Held-Out Waffle Card (`rounded-[22px]`):** `EVAL SUITE · CI REGRESSION GATE` eyebrow, `27px font-medium` `0 false approvals` + `#E6F7EE` `CI gate passing` pill, borderless floating white `Prompt v2.4 | Prompt v2.3` switcher, `24px font-medium` 5-KPI strip with vertical hairlines, `28px` `4px`-radius 50-case interactive waffle bar + `13.5px` legend, and `#FAFBFD` selected-case inspector with floating `Open in Review ↗` pill.
2. **Discrepancy Recall & Precision Ledger Table (`rounded-[22px]`):** Pure-white header (`10 of 10 gates passing` + `#F7F8FA` `p50 · p95 · ₹1.85/inv` telemetry pill), pure-white `<thead>` with `(i)` tooltip on `RECALL VS GATE`, no first-row top border, `#FAFBFD` hover wash, `96px × 5px` recall bars with `1.5px` `#8E95A0` vertical CI gate tick + `gate 95%` label, tabular Geist sans counts/precision, and rounded-full icon status pills (`✓ Passing` / `⚠ Below gate`).

---

## 7. Ready-to-Paste Tailwind v4 Theme & Utilities (`app.css`)

```css
@import "tailwindcss";

@theme {
  --font-sans: "Geist", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, SFMono-Regular, monospace;

  /* Surfaces & Dividers */
  --color-canvas: #F2F3F6;
  --color-surface: #FFFFFF;
  --color-tray: #F7F8FA;
  --color-surface-subtle: #FAFBFD;
  --color-footer-wash: #F5F6F8;
  --color-surface-selected: #F4F7FE;
  --color-border: #ECEDF1;
  --color-row-border: #F0F1F5;
  --color-track: #ECEEF2;
  --color-waffle-held: #E8EAEE;

  /* Ink */
  --color-ink: #0E1116;
  --color-ink-secondary: #52565E;
  --color-ink-muted: #6B6F76;
  --color-ink-faint: #8E95A0;

  /* Proven (Emerald / Mint) */
  --color-proven: #218E62;
  --color-check-green: #4CA87B;
  --color-proven-block: #ACE0C3;
  --color-proven-wash: #E6F7EE;

  /* Variance (Warm Ledger Amber) */
  --color-variance-ink: #9A5B00;
  --color-variance: #E9A73F;
  --color-variance-bar: #F3C87E;
  --color-variance-border: #EAD3A5;
  --color-variance-wash: #FDF2DF;
  --color-pending-row: #FDF8EE;

  /* Action (Cobalt Blue) */
  --color-action: #447DE9;
  --color-action-hover: #356CD6;
  --color-action-border: #B7CFF9;
  --color-action-wash: #E8F0FE;

  /* Blocked / Fraud */
  --color-blocked-ink: #B42318;
  --color-blocked-wash: #FEF3F2;
  --color-blocked-border: #FECDCA;

  /* Elevation */
  --shadow-card: 0 1px 2px rgba(14, 17, 22, 0.03), 0 6px 20px rgba(14, 17, 22, 0.03);
  --shadow-decision-halo: 0 1px 3px rgba(179, 107, 0, 0.05), 0 12px 32px rgba(233, 167, 63, 0.14);
  --shadow-sticky: 0 8px 28px rgba(14, 17, 22, 0.08), 0 0 0 1px rgba(14, 17, 22, 0.05);
  --shadow-popover: 0 24px 64px rgba(14, 17, 22, 0.18), 0 0 0 1px rgba(14, 17, 22, 0.06);
  --shadow-pill: 0 2px 10px rgba(14, 17, 22, 0.06), 0 0 0 1px rgba(14, 17, 22, 0.035);
  --shadow-cta: 0 6px 18px rgba(68, 125, 233, 0.28);

  --ease-assay: cubic-bezier(0.16, 1, 0.3, 1);
}

.bg-hatch-emerald {
  background-color: #EFF8F3;
  background-image: repeating-linear-gradient(
    -45deg,
    #8DD4B0 0px,
    #8DD4B0 2px,
    transparent 2px,
    transparent 6px
  );
}

.bg-hatch-amber {
  background-color: #FDF7EC;
  background-image: repeating-linear-gradient(
    -45deg,
    #E6C485 0px,
    #E6C485 2px,
    transparent 2px,
    transparent 6px
  );
}

.concord-orb {
  background: radial-gradient(
    circle at 35% 32%,
    #C7DFFF 0%,
    #5A92F6 38%,
    #2451C7 76%,
    #112466 100%
  );
  box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.65),
              0 0 10px rgba(68, 125, 233, 0.45);
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 120ms !important;
  }
}
```

---

## 8. Motion, Keyboard Shortcuts & Accessibility

### Motion Tokens
- **Tactile (`120ms`, `cubic-bezier(0.16, 1, 0.3, 1)`):** Pill hover, keycap press, checkbox fill, hatched bar hover snap.
- **Popover / Drawer (`200ms`, `cubic-bezier(0.16, 1, 0.3, 1)`):** Notifications popover, Ask Concord slide-over, `⌘K` Command Palette, toasts.
- **Layout / Route (`320ms`, `cubic-bezier(0.16, 1, 0.3, 1)`):** Row removal fold, split-view entry, Gantt bar fill.
- **Hold-to-Approve (`600ms` linear sweep):** Required for high-value approvals exceeding policy threshold (`> ₹2,50,000`).

### Global & Contextual Keyboard Map
- `⌘K` / `/` — Open Command Palette or focus Ask Concord
- `Esc` — Close active modal, popover, or slide-over drawer
- `↑` / `↓` + `↵` — Navigate & open rows in Queue, Issues left rail, and `⌘K` Command Palette
- `A` — Approve selected invoice(s) (Queue & Split-View Evidence Review)
- `H` — Hold selected invoice(s) (Queue)
- `R` — Reject as duplicate (Issues) or Start Live Reconciliation (Drop Zone)
- `S` — Skip to next issue (Issues)

### Accessibility Guardrails
- **Never rely on color alone:** Every semantic pill pairs an explicit Lucide icon (`check`, `alert-triangle`, `pause`, `shield-alert`) with text.
- **WCAG AA contrast:** `#0E1116` on `#FFFFFF` (`18.9:1`), `#52565E` on `#FFFFFF` (`7.3:1`), `#218E62` on `#E6F7EE` (`4.2:1` medium/large), `#9A5B00` on `#FDF6E7` (`5.4:1`), `#356CD6` on `#E8F0FE` (`4.9:1`).
- **Reduced motion:** All animations and shimmers collapse to `120ms` opacity/color transitions under `prefers-reduced-motion: reduce`.

---

## 9. Contrast fixes in `apps/web/app/styles/app.css` (U-01)

`app.css` is the source for colour values; where it differs from the tables above, it wins. Each change is asserted by `apps/web/test/contrast.test.ts` (every text pair at least 4.5:1).

| Token | Change | Reason |
| --- | --- | --- |
| `proven-ink` `#1B7A53` (new) | Green text on mint wash and white | `#218E62` is 3.70:1 on `#E6F7EE` and 4.11:1 on white. `proven` stays for fills, dots and icons |
| `action-ink` `#2D5FC4` (new) | Cobalt text on `action-wash` and white | `#356CD6` is 4.29:1 on `#E8F0FE` |
| `action-cta` `#356CD6`, `action-cta-hover` `#2D5FC4` (new) | Fill behind white CTA text | White on `#447DE9` is 3.92:1. `action` stays for fills that carry no text |
| `ink-faint` | Icons, ticks and decoration only | 3.02:1 on white. Text uses `ink-muted` |
| `variance-ink` `#9A5B00` | Used on `variance-wash` `#FDF2DF` (4.89:1) | Lighter variance inks from the old table are dropped |
| `check-divider`, `card-border`, `dashed`, `muted-pill` (new) | Named tokens for values the prototype hard-coded | Border is `#ECEDF1`, the card-border `#E6E8EE` only on consequence cards |
