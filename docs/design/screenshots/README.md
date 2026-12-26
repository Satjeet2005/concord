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
