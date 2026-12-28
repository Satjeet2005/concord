# Concord UI brief: from prototype to components

Inputs (commit both under `docs/design/`):
- `prototype.html`: the clickable UI prototype (single file, Tailwind CDN v3, mock data)
- `DESIGN.md`: the design system spec

Goal: rebuild the prototype as clean React components on the approved UI stack, wired to the real API. The prototype is the visual reference, not code to port line by line.

**Scope rule: the PRD decides what exists; the prototype only decides how it looks.** A prototype element is built only if the PRD's API already supplies its data. Otherwise it is adapted to data that exists, or removed. The UI never adds endpoints, fields, tables or policy values. If an element seems worth adding, flag it to me as a proposal; don't build it.

## 1. Timing

**Now (during the pre-UI phase): no UI code and no backend changes for the UI.**
1. Commit `docs/design/prototype.html`, `docs/design/DESIGN.md` and this brief.
2. Verify sections 3–5 against the PRD's API contract. For each prototype element, confirm its data source exists, or mark it adapted or removed per section 4.
3. Add the U-tickets (section 7) to the PRD after T-27.

**UI phase (after T-27 and my go):** build U-01 to U-12.

## 2. Source of truth and clean-up rules

1. **`DESIGN.md` wins over the HTML** where they disagree. Known drift (fix toward DESIGN.md):
   - border `#E6E8EE` (HTML) vs `#ECEDF1` (DESIGN.md)
   - ink-secondary `#5D5F60` vs `#52565E`
   - action-wash `#E0E8FA` vs `#E8F0FE`
   - two different `.concord-orb` gradients
   - nav label 11.5px vs 11px
2. **The API and the policy JSON win over any number in the prototype.** The prototype hard-codes rules the backend doesn't have (section 3).
3. **Tokens only.** Tailwind v4 `@theme` from DESIGN.md §7. No arbitrary hex (`text-[#6B6F76]`) in components; add a lint check that fails on `#[0-9a-fA-F]{6}` inside `className` strings outside the theme file.
4. **No mock data in components.** All data comes through the typed `hc` client and the BatchAgent WebSocket. Fixtures for the component gallery and tests come from the generator's dev split, never hand-typed.
5. **Attribution.** DESIGN.md describes itself as a pixel-exact copy of the Assay Dribbble shots. In a public repo for a job application, presenting someone else's design as your own is a credibility risk. Keep the inspiration, credit it once in the README ("Visual direction inspired by Assay by Puji Ari / North"), and reword DESIGN.md as "Concord design system, inspired by Assay" rather than "pixel-exact copy".

## 3. Defects found in the prototype

| Defect | Why it matters | Fix |
| --- | --- | --- |
| All 10 sample GSTINs fail the mod-36 check digit (e.g. `27AABCK4921M1Z4` should end `C`) | Concord would flag every one `GSTIN_INVALID` while the UI says "verified" | Real data replaces them; gallery fixtures come from the generator |
| `IGST 12%` on GLF-90311 | The 12% slab was removed on 22 Sep 2025; this invoice would fire `GST_RATE_INVALID` | Real data replaces it |
| Proven text `#218E62` on `#E6F7EE` is 3.7:1 (DESIGN.md claims 4.2:1); `#218E62` on white is 4.11:1 | Fails WCAG AA for small text (4.5:1) | Use `#1B7A53` (4.78:1 on mint) for green text; keep `#218E62` for fills, dots and icons |
| Cobalt `#356CD6` on `#E8F0FE` is 4.29:1 | Fails AA for the 11.5–12px chips | Darken chip text (e.g. `#2D5FC4`) and re-check |
| Ink faint `#8E95A0` on white is 3.02:1 | Fails for any text | Use only for icons, ticks and decorative marks; text uses `#6B6F76` (5.05:1) |
| Queue rows are clickable `<tr>`s | Not keyboard- or screen-reader-accessible | Row link or button inside the first cell; roving focus for J/K |
| "Cloudflare Workers + D1 + R2" in cost breakdown | R2 was dropped (decision 0008) | Remove; cost comes from `/v1/metrics/summary` |

## 4. Prototype elements the PRD doesn't support: adapt or remove

No backend changes. Each element is either rebuilt from data the API already returns (**adapt**) or deleted (**remove**).

| # | Prototype element | What the PRD has | Decision |
| --- | --- | --- | --- |
| G1 | Auto-approve at ≥ 95% invoice confidence; "held by rules" reasons: below 95%, over ₹2.5L, new vendor | Statuses, `required_role`, approval matrix, exception codes; no invoice confidence, no new-vendor rule | **Adapt.** `approved` by policy = "approved by rules", `ready` = "ready, one click", `exception`/`on_hold`/`failed` = issues. "Why it waits" shows `requiredRole` or the exception codes. The rule strip in the batch card is removed. |
| G2 | Confidence % column with a 95% gate tick in the queue | Per-field confidence in `InvoiceDetail` only; not in `InvoiceListItem` | **Remove** the column from the queue. The review screen shows per-field confidence and grounding from `InvoiceDetail`. |
| G3 | Hold-to-approve above ₹2.5L | Approval matrix tiers in policy | **Adapt.** Hold-to-confirm when the total exceeds the clerk tier, if the frontend can read the tier (see G15); otherwise a plain confirm for `block`-severity waivers only. |
| G4 | Early-pay discounts, pay-by dates, "2/10 Net 30", the Early-pay card | No payment terms or due dates | **Remove.** |
| G5 | "Pay PO price · Invoice → ₹X" vs "Accept ₹613" choice | Decision actions approve / hold / reject / request_credit_note; no adjusted amount | **Adapt.** The consequence cards become the real actions: "Request credit note" (suggested when `suggestedAction` says so) and "Approve as billed", each showing the exception's `amountAtRiskPaise`. No computed new invoice total. |
| G6 | Duplicate diff and "billed twice" timeline | `DUPLICATE_INVOICE` facts carry the original invoice's id; `GET /v1/invoices/:id` exists | **Adapt.** Fetch the original with the existing endpoint and compare fields client-side. The timeline keeps only the two invoice dates; the "GRN received" node is removed. |
| G7 | Price-step chart with a date axis (Aug 18, Sep 1, Oct 3) | Facts carry PO and invoice unit prices, no dates | **Adapt.** The step chart shows PO price → invoice price with no date axis. |
| G8 | Activity log button | `InvoiceDetail.decisions` | **Adapt.** Show the decisions list; no richer log. |
| G9 | Notifications bell, popover, "Also sent to your phone" | Nothing | **Remove.** |
| G10 | Ask drafting vendor emails; the embedded "Draft a note…" bars in Review and Issues | Ask = read-only ledger queries with citations (US-09) | **Remove** draft mode and both embedded bars. Ask stays in the header as a ledger-query drawer. |
| G11 | Impact: December close Gantt, GSTR-2B, GL tie-out, controller sign-off, hard-coded KPIs and cost breakdown | `/v1/metrics/summary` (US-12) | **Remove** all of it. Impact shows only `MetricsSummary` fields. Each panel has an empty state, and no figure is hard-coded. The baseline-study panel appears only if that data is ever added by the PRD. |
| G12 | Eval scoreboard: 50 cases, 10 types, "Prompt v2.4 vs v2.3" | `/v1/eval-runs` list and detail | **Adapt.** Waffle sized to the run; per-code table from the run's metrics; the switcher compares any two runs. |
| G13 | Batch waffle fixed at 48 blocks | Batches of any size up to 50 | **Adapt.** Wrapping grid. |
| G14 | Live trace stages: Parse, Extract, Ground, GST, Match | Step names in `ConcordEvent` | **Adapt.** Show Parse, Extract, Ground, Validate, Match, Explain; classify and route fold into neighbours. |
| G15 | Policy modal and "Edit rules" link | `PUT /v1/config/policy` only; no read endpoint in the PRD | **Remove** the modal and "Edit rules". Tolerances appear only where an exception cites its clause. *Open question for me: a `GET` counterpart to the existing `PUT` is the one addition that would bring the modal back. Don't add it unless I approve.* |
| G16 | "Assigned to You", vendor monogram tints, "Issued Oct 3" hard-coded | `InvoiceDetail` fields; demo role from the role switcher | **Adapt** to real fields; assigned-to shows the `requiredRole`. |

## 5. Components the PRD requires but the prototype lacks

These aren't additions: each one backs a PRD user story or API field the prototype skipped. Flag each when its ticket starts, and design it in the same visual language.

1. **Real PDF viewer**: pdf.js canvas with page navigation, zoom, and a bbox highlight overlay for **field-level** citations. The prototype draws a fake HTML invoice with line-level highlights only. This is the core of the citation story.
2. **Field correction editor**: inline edit of an extracted value (`PATCH /v1/invoices/:id/fields/:name`), showing raw vs normalised and the re-validation result.
3. **Exception card renderer for all 15 codes**: a generic card (verdict, facts, cited clause, suggested action) plus specialised visuals for PRICE_VARIANCE (step chart), DUPLICATE_INVOICE (diff), QTY_* (ordered/received/billed bars), TAX_* (expected vs charged), and GSTIN_INVALID / BANK_CHANGED in the blocked (red) style that DESIGN.md defines but the prototype never uses.
4. **Agent explanation block**: streamed text (`agent.delta`), tool-call trace (`agent.tool`), citation chips, and a "verified" or `AGENT_UNVERIFIED` badge.
5. **Demo role switcher**: clerk / manager / CFO, holding the bearer token. Plus 403 (`FORBIDDEN_ROLE`) and 409 (`INVALID_STATE`, another reviewer acted) handling with clear messages.
6. **Failed invoice state**: NO_TEXT_LAYER, PROVIDER_QUOTA, with a Reprocess button.
7. **Upload progress per file**: including 413 for files over 1.9 MB.
8. **Quota banner**: Gemini free-tier quota used up, processing paused until reset at midnight Pacific. Expect this in demos.
9. **WebSocket reconnecting banner and resync.**
10. **Loading, empty and error states** for every screen (skeletons using the shimmer style).
11. **Keyboard map complete**: the prototype only wires A, J/K, ⌘K, Esc. Add H (hold), R (reject / start), S (skip), E (edit focused field), and ↑/↓ on Issues.

## 6. Component architecture

```text
apps/web/app/
  styles/app.css            Tailwind v4 @theme from DESIGN.md §7 (contrast-fixed)
  components/ui/            primitives: Button (pill, cta, ghost), Keycap, Badge, StatusPill (proven/variance/action/blocked),
                            CitationChip, Eyebrow, Card, TrayCard, DecisionHaloCard, SegmentedControl, RadioCard,
                            HoldToConfirmButton, Drawer, Modal, Popover, Toast, Skeleton, EmptyState
  components/data/          Metric, KpiStrip, WaffleBar, ConfidenceBar (with gate tick), MatchDots, VendorAvatar,
                            SegmentedProgress, ProportionalTimeline, GanttRow, HatchedStepChart, ProvenBarChart,
                            DiffTable, ChecksList, ProvenStamp, DataTable (TanStack)
  components/shell/         AppShell, IconRail, NavItem, BrandOrb, PageHeader, DetailHeader, CommandPalette,
                            NotificationsPopover, RoleSwitcher, QuotaBanner, ConnectionBanner
  features/<screen>/        drop, live, queue, review, issues, ask, impact, evals: screen-specific composition only
  lib/                      api client (hc), useBatch (WebSocket), money (en-IN formatters from packages/core), keyboard map
  routes/                   React Router 7 routes; loaders call the API
  routes/dev.components.tsx component gallery with generator fixtures (dev builds only)
```

Rules:
- Primitives know nothing about invoices. Data components take plain props. Only `features/` touches API types.
- Money formatting comes from one helper over integer paise (`Intl.NumberFormat('en-IN')`); never a float in a prop.
- Motion via `motion/react` with the DESIGN.md tokens (120 / 200 / 320 ms, `cubic-bezier(0.16, 1, 0.3, 1)`, 600 ms hold); every animation respects `prefers-reduced-motion`.
- Status is never colour alone: icon plus word on every pill.

## 7. UI tickets (after T-27)

| Ticket | Scope | Done when |
| --- | --- | --- |
| U-01 | Theme and tokens | `app.css` matches DESIGN.md with the contrast fixes; fonts self-hosted; hex lint check passes; a contrast test asserts every text/background token pair ≥ 4.5:1 |
| U-02 | Primitives and gallery | Every primitive in section 6 renders in `/dev/components` in all states; keyboard and focus work; axe reports no violations |
| U-03 | Shell, routing, data layer | Rail, headers, ⌘K, toasts, role switcher, API client, WebSocket hook with reconnect; 403/409 handled |
| U-04 | Drop zone | Real uploads with per-file progress and 413; sample batch; start run |
| U-05 | Live run | Driven by BatchAgent state; stage mapping from G14; quota and reconnect banners |
| U-06 | Queue | Statuses per G1; no confidence column (G2); bulk approve with confirm per G3; J/K/A/H; CSV export |
| U-07 | Review | pdf.js viewer with field-level bbox citations; field edit; checks list; real decision actions (G5); decisions list (G8) |
| U-08 | Exceptions and Issues | Renderer for all 15 codes; duplicate diff via existing endpoint (G6); dateless price step (G7); agent block with streaming and verification badge |
| U-09 | Ask | Ledger queries with citation chips only (G10) |
| U-10 | Impact | Only `MetricsSummary` panels (G11), with empty states |
| U-11 | Eval scoreboard | Runs from `/v1/eval-runs`; per-code table; run comparison per G12 |
| U-12 | Polish and verification | Keyboard map complete; reduced motion; axe clean on every screen; side-by-side screenshots against the prototype for each screen, each difference traced to a G-item or a defect in section 3; a check that no component calls an endpoint missing from the PRD's API table |

## 8. Dependencies that need my approval before U-01

None are in CLAUDE.md's approved stack yet:
- react, react-dom, react-router (framework mode, Cloudflare adapter)
- tailwindcss v4 and its Vite plugin
- motion
- lucide-react
- @tanstack/react-table
- pdfjs-dist
- Geist fonts, self-hosted (the `geist` package or a font-files package)
- Tests: @testing-library/react, jsdom (or happy-dom), axe-core; Playwright for screenshots (optional)

Ask once, as a single list, at the start of the UI phase.
