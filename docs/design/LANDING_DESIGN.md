# Concord — Landing Page Design System Specification (`LANDING_DESIGN.md`)

**Visual Direction:** Assay *Modern Paper Ledger* × Single-Viewport Tactile Studio Space  
**Companion App Spec:** `DESIGN.md` (7-Screen Assay Workspace & 5 Persistent Overlays)  
**Target Production Stack:** React Router 7 (Framework Mode) · TypeScript · Tailwind CSS v4 · Motion (`motion/react`) · Lucide Icons (`1.5px–1.75px` strokes) · HTML5 2D Canvas  
**Domain & Positioning:** Concord — AI Three-Way-Match Agent for Indian Accounts Payable (PO · GRN · GST Tax Invoice · GSTIN mod-36 · CGST/SGST/IGST)

## 1. Design Philosophy & Narrative Bridge

The Concord landing page acts as a **single-viewport, zero-scroll architectural threshold** into the 7-screen Assay workspace. Instead of a generic multi-section SaaS scroll page, it uses spatial calm, physicalized Indian AP objects, and live Assay micro-components to communicate three proofs within five seconds:

1. **Domain authenticity on first glance.** No generic buildings, arches, or abstract neon meshes. The infinite sunlit pale-slate studio space (`#EEF0F4`) floats tangible accounting artifacts along the outer edges—cotton-paper ledger sheets, a frosted emerald-edged verification sheet, a brushed-gold Indian Rupee (`₹`) disc, a physicalized emerald/amber glass eval waffle bar, and a sapphire optical crystal—leaving the center wide open for typography.
2. **100% Assay visual continuity.** Every interactive element on the landing page uses the exact same design grammar as the live app (`Geist` + `Geist Mono`, `#16191F` brand squircle with luminous sapphire orb, `#447DE9` cobalt `46px` primary CTA with `22×22px` `↵` keycap, `#FFFFFF` `rounded-[22px]` cards, and `-45deg` emerald/amber architectural hatching). Clicking **Load sample batch** transitions seamlessly into the workspace with zero visual whiplash.
3. **Engineering proof above the fold.** Built specifically for technical reviewers and Indian finance-ops buyers:
   - **Core architectural split:** *"The LLM reads and explains; deterministic code checks GSTIN, runs 3-way math, and cites every PDF span."*
   - **Zero-signup entry:** Primary CTA explicitly reads **Load sample batch** (`↵`) with a `No sign-up · 2-min walkthrough` cue.
   - **Measured outcome & eval safety:** Surfaces both the before/after baseline (`14m → 18s / inv`) and the CI hard gate (`0 false approvals · 50-case eval`) directly in the first viewport.

## 2. Studio Space Backdrop & Asset Specification

### Art Direction & Composition Zones

| Viewport Zone | Physicalized Objects | Purpose |
| --- | --- | --- |
| **Outer Left (`0%–28%`)** | Stacked cotton-paper invoice sheets + translucent frosted glass verification sheet with subtle emerald edge refraction | Visual metaphor for PO + GRN + Tax Invoice parsing & grounded span lineage |
| **Center (`28%–72%`)** | Clean, unobstructed sunlit pale-slate studio atmosphere (`#EEF0F4` → `#E4E7EE`) | Guarantees ≥ 7:1 contrast for the hero headline, subhead, CTAs, and mini waffle strip |
| **Outer Top-Right (`74%–100%`, `y: 18%–52%`)** | Brushed warm-gold Indian Rupee (`₹`) disc | Anchors Indian AP / INR (`₹`) domain identity |
| **Outer Bottom-Right (`70%–100%`, `y: 55%–92%`)** | Physicalized frosted emerald & amber glass eval waffle bar + luminous sapphire optical crystal | Echoes Assay's 48-block waffle visualization & Concord's sapphire orb |

### Production Delivery Rules

- **Format & Size Budget:** Export the Studio Space backdrop as responsive `AVIF` (`<= 120 KB`) with `WebP` (`<= 180 KB`) fallback at `2560×1440` (`16:9`) and `1440×900` breakpoints. Never ship raw unoptimized PNGs in production.
- **Loading Priority:** Apply `fetchpriority="high"` and `decoding="async"` on the hero `<img>`, backed by a matching `#E8EBF0` radial CSS gradient so there is zero layout shift or white flash before decode.
- **Legibility Veil & Film Grain:** Layer a subtle radial center veil (`rgba(246,245,242,0.24)` center, `rgba(28,30,36,0.14)` bottom edge) and a `0.055` opacity animated SVG `feTurbulence` 35mm grain overlay (`6s steps(8) infinite`) for editorial warmth.

## 3. Color Tokens & Typography Scale

### Shared Assay + Landing Tokens (Tailwind CSS v4)

```css
@import "tailwindcss";

@theme {
  --font-sans: "Geist", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, SFMono-Regular, monospace;

  --color-canvas: #F2F3F6;
  --color-stage: #E8E6E1;
  --color-surface: #FFFFFF;
  --color-tray: #F7F8FA;
  --color-subtle: #FAFBFD;
  --color-selected: #F4F7FE;

  --color-ink: #0E1116;
  --color-ink-dark: #17191E;
  --color-brand-dark: #16191F;
  --color-ink-secondary: #52565E;
  --color-ink-body: #4A4E57;
  --color-ink-muted: #6B6F76;
  --color-ink-faint: #9AA0A8;

  --color-border: #ECEDF1;
  --color-row-border: #F0F1F5;
  --color-card-border: #E2E5EC;

  --color-proven: #218E62;
  --color-proven-block: #ACE0C3;
  --color-proven-wash: #E6F7EE;
  --color-proven-hatch-bg: #EFF8F3;
  --color-proven-hatch-line: #8DD4B0;

  --color-variance: #E9A73F;
  --color-variance-ink: #9A5B00;
  --color-variance-wash: #FDF6E7;
  --color-variance-border: #EAD3A5;
  --color-variance-hatch-bg: #FDF7EC;
  --color-variance-hatch-line: #E6C485;

  --color-cobalt: #447DE9;
  --color-cobalt-hover: #356CD6;
  --color-cobalt-wash: #E8F0FE;
}
```

### Typography Hierarchy & Strict Mono Discipline

| Element | Font Family | Size | Weight | Tracking | Color |
| --- | --- | --- | --- | --- | --- |
| Hero Eyebrow | `Geist Mono` | `10.5px–11px` uppercase | `400` | `+0.14em` | `#17191E` at 75% |
| Hero Display Line 1 (*Proving every*) | `Geist` | `clamp(2.65rem, 5.8vw, 5.1rem)` | `400` | `-0.038em` | `#52565E` |
| Hero Display Line 2 (**rupee in seconds.**) | `Geist` | `clamp(2.65rem, 5.8vw, 5.1rem)` | `500` | `-0.042em` | `#0E1116` |
| Hero Architectural Subhead | `Geist` | `14px–15px` (`max-w-[530px]`) | `400` | `0` | `#4A4E57` |
| Primary & Secondary CTAs | `Geist` | `13.5px–14px` | `500` | `-0.01em` | `#FFFFFF` / `#0E1116` |
| Brand Wordmark (`Concord`) | `Geist` | `18px` | `500` | `-0.03em` | `#0E1116` |
| Index Screen Titles (`01–07`) | `Geist` | `14.5px` | `500` | `-0.015em` | `#0E1116` |
| Micro-Labels, Keycaps, GSTINs, Doc IDs | `Geist Mono` | `9.5px–11.5px` | `400–500` | `+0.06em`–`+0.08em` | `#6B6F76` / `#0E1116` |

All non-mono numeric figures (`48 invoices`, `36 approved`, `₹1,84,250`, `₹598.00`, `96.4%`) use `Geist` with `tabular-nums` (`font-variant-numeric: tabular-nums`) and Indian `en-IN` lakh/crore grouping.

### Reusable Assay Utilities

- **45° Emerald Hatching (`.bg-hatch-emerald`):** `background-color: #EFF8F3; background-image: repeating-linear-gradient(-45deg, #8DD4B0 0px, #8DD4B0 2px, transparent 2px, transparent 6px);`
- **45° Amber Hatching (`.bg-hatch-amber`):** `background-color: #FDF7EC; background-image: repeating-linear-gradient(-45deg, #E6C485 0px, #E6C485 2px, transparent 2px, transparent 6px);`
- **Concord Sapphire Orb (`.concord-orb`):** `radial-gradient(circle at 35% 32%, #C7DFFF 0%, #5A92F6 38%, #2451C7 76%, #112466 100%)` with `box-shadow: inset 0 1px 2px rgba(255,255,255,0.7), 0 0 12px rgba(68,125,233,0.45)`.

## 4. Viewport Architecture & Z-Index Stacking Order

The landing page is strictly `100vw × 100vh` (`overflow: hidden`) on desktop, with deliberate z-index separation so spatial hotspots, 3-way trace cards, and overlays never collide with hero typography.

| Z-Index | Layer ID / Role | Pointer Events | Notes |
| --- | --- | --- | --- |
| `z-[1]` | `#stage-wrap` + `#stage-bg` | `none` | `perspective: 1400px`; inner image oversized (`inset: -4.5%`, `109% × 109%`) so 3D tilt never reveals edges |
| `z-[3]` | `#atmosphere-canvas` | `none` | Full-viewport 2D canvas for orb caustic glow, pointer light veil, and cursor-repelling sunlit particles |
| `z-[4]` | `.stage-veil` | `none` | Radial center legibility veil + subtle top/bottom edge vignette |
| `z-[18]` | `#panes-layer` | `none` | Interactive 3-Way Trace cards (`PO-7731`, `GRN-552`, `KSS-20481`); active only in `3-Way Trace` mode |
| `z-20` | Edge HUD (`<header>`, `#hero-center`, `<footer>`) | `none` container / `auto` interactive children | `#hero-center` switches to `opacity: 0; visibility: hidden` during `3-Way Trace` mode |
| `z-[30]` | `#spatial-hotspots` | `none` container / `auto` hotspot groups | Sits above hero text so hovered Assay callout cards are never clipped by headline text |
| `z-[35]` | `.film-grain` | `none` | Subtle `0.055` opacity animated 35mm SVG noise texture |
| `z-40` | `#index-overlay` | `auto` when open | Full-screen `bg-[#F2F3F6]/[0.96] backdrop-blur-md` Assay 7-screen directory overlay |
| `z-50` | `#info-modal` | `auto` when open | Scrim `bg-[#0E1116]/25 backdrop-blur-sm` + `560px` Assay preview modal |
| `z-60` | `#custom-cursor` | `none` | Morphing optical-lens / pill cursor (hidden on touch/coarse-pointer devices) |

## 5. Hero & Edge HUD Component Specifications

### Top Bar (`px-6 sm:px-10 py-6 sm:py-8`)

- **Left Brand Mark (`#brand-btn`):** Assay `36×36px` `#16191F` squircle (`rounded-[11px]`, `shadow-[0_4px_12px_rgba(14,17,22,0.18)]`) housing a `16px` `.concord-orb`, paired with `Concord` (`18px` `Geist` `500`) and a floating white `v2.4` pill (`font-mono text-[10px] text-[#218E62]`). Clicking resets to `Overview` mode.
- **Right Navigation:** Minimal text triggers (`Live Demo`, `Eval Gate`, `Architecture` at `13.5px`, hidden below `sm`) plus the signature `42×42px` circular white `••` Index trigger (`#menu-open-btn`, two `3.5px` `#17191E` dots, magnetic hover).

### Center Hero Stack (`#hero-center`)

1. **Eyebrow:** `AI THREE-WAY MATCH FOR INDIAN ACCOUNTS PAYABLE` (`Geist Mono`, `10.5px–11px`, uppercase, `0.14em` tracking).
2. **Tonal 2-Line Headline (`#hero-title`):** Line 1 `Proving every` (`#52565E`, weight `400`), Line 2 `rupee in seconds.` (`#0E1116`, weight `500`), `leading-[1.01]`, gentle `6px`/`4px` counter-parallax on cursor movement.
3. **Architectural Subhead:** `The LLM reads and explains; deterministic code checks GSTIN, runs 3-way math, and cites every PDF span.` (`max-w-[530px]`, `14px–15px`, `#4A4E57`).
4. **Action Row (`mt-6 gap-3`):**
   - **Primary CTA (`#hero-cta-btn`):** `h-[46px] px-6 rounded-full bg-[#447DE9] hover:bg-[#356CD6] text-white`, label `Load sample batch` + `22×22px` `rounded-[6px]` `↵` mono keycap (`bg-white/15 border-white/25`). Bound to keyboard `Enter`.
   - **Secondary CTA (`#hero-trace-btn`):** `h-[46px] px-5 rounded-full bg-white/95 hover:bg-white text-[#0E1116]` borderless floating pill, label `Inspect 3-way trace` + `arrow-up-right` Lucide icon (`16px`). Toggles `3-Way Trace` mode.
5. **Embedded Micro-Assay Waffle Card (`#micro-waffle-card`, `mt-6 max-w-[412px]`):**
   - Surface: `rounded-[18px] bg-white/92 hover:bg-white backdrop-blur-md shadow-[0_8px_28px_rgba(14,17,22,0.07),0_0_0_1px_rgba(14,17,22,0.045)] px-4 py-3`.
   - Top row: `SAMPLE BATCH · 48 INVOICES` (`font-mono text-[10px]`) left, `36 approved · 12 need you` (`#218E62 font-medium tabular-nums`) right.
   - Middle bar: 48 inline `h-[14px] rounded-[2.5px]` flex blocks (`gap-[2.5px]`): 36 emerald `#ACE0C3`, 9 held neutral `#E2E5EC`, 3 amber `#E9A73F`.
   - Bottom baseline row (`mt-2.5 pt-2 border-t border-[#ECEDF1]`): `No sign-up · 2-min walkthrough` left; `14m` (strikethrough `#6B6F76`) `→ 18s / inv` (`#218E62 font-medium`) in `Geist Mono` right.

### Bottom Utility Bar (`<footer>`)

- **Bottom Left:** `40×40px` white circular motion toggle (`#grain-toggle-btn`, live emerald dot `#218E62` when active / `#9AA0A8` when paused) + frosted glass pill `0 false approvals · 50-case eval` (`h-[40px] px-4 rounded-full bg-white/35 backdrop-blur-md border-white/60`) opening the Eval Gate modal.
- **Bottom Center:** Clean 2-tab production pill switcher (`bg-white/90 backdrop-blur-md p-1 rounded-full`): `Overview` (active `#17191E` text `#FFFFFF`) | `3-Way Trace` (idle `#4A4E57`).
- **Bottom Right:** `PO · GRN · GST / ©2026` (`font-mono text-[11px] tracking-[0.06em] text-[#4A4E57]`).

## 6. Spatial Object Hotspots & Anti-Overlap Rules

Three interactive dots sit over the outer Studio Space objects (`hidden md:block`, visible only in `Overview` mode, mounted at `z-[30]`):

| Hotspot | Position | Dot Color | Callout Direction | Accent Strip | Status Pill & Headline | Click Action |
| --- | --- | --- | --- | --- | --- | --- |
| **3-Way Invoices** | `left-[16%] top-[54%]` | `#218E62` | Opens **above** (`bottom-12 left-0`) | `.bg-hatch-emerald` | `INV · PO · RCV` / `6/7 proven` · `Deterministic 3-way match` | Opens Demo preview / Queue |
| **Indian Rupee Disc** | `left-[84%] top-[36%]` | `#E9A73F` | Opens **below** (`top-12 right-0`) | `.bg-hatch-amber` | `GSTIN mod-36` / `VARIANCE` · `₹1,84,250 overbilling caught` | Opens Architecture modal |
| **Eval Waffle & Crystal** | `left-[82%] top-[72%]` | `#447DE9` | Opens **above** (`bottom-12 right-0`) | `.bg-hatch-emerald` | `CI passing` / `50 CASES` · `0 false approvals · 96.4% recall` | Opens Eval Gate modal |

**Strict Anti-Overlap Constraints:**
1. Callout cards always open **vertically** (`bottom-12` or `top-12`) anchored to the outer edge—never inward toward the center hero headline.
2. Hotspot buttons intentionally omit `data-cursor` pill labels so the custom cursor remains a transparent hairline/lens ring instead of morphing into a `92px` opaque white pill that could cover the callout card text.

## 7. Interactive 3-Way Trace Mode (`Overview | 3-Way Trace`)

Triggered via **Inspect 3-way trace** or the bottom **3-Way Trace** pill:

- **Clean Stage Takeover:** `#hero-center` transitions to `opacity: 0; visibility: hidden` (never left at partial opacity behind the cards) and `#spatial-hotspots` hides (`opacity: 0; pointer-events: none`), eliminating all background collision.
- **Stage Caption:** Top floating pill (`bg-white/95 border-[#E2E5EC]`) reading `3-WAY EVIDENCE TRACE · MOVE CURSOR TO CENTER TO ALIGN`.
- **Three Crisp Assay Cards (`rounded-[20px] bg-white/[0.96] border-[#E2E5EC] shadow-[0_20px_48px_rgba(14,17,22,0.10)]`):**
  1. **Left (`#pane-po`):** `.bg-hatch-emerald` top strip, `PURCHASE ORDER` + `Matched` emerald pill, `PO-7731`, `Keystone Steel Supply`, `Line 6 · 90 pcs` / `₹598.00`.
  2. **Center-Bottom (`#pane-grn`, `z-[2]`):** `.bg-hatch-emerald` top strip, `GOODS RECEIPT` + `7/7 lines` emerald pill, `GRN-552`, `Warehouse Dock B · Verified`, `Received qty` / `90 / 90 ✓`.
  3. **Right (`#pane-inv`):** `.bg-hatch-amber` top strip, `TAX INVOICE` + `+2.5% diff` amber pill, `KSS-20481`, `GSTIN 27AABCU9603R1ZM`, `Line 6 variance` / `₹613.00`.
- **Cursor Alignment Lock:** Each card translates smoothly on cursor movement (`panePo`: `-nx*24, -ny*16, rotateY(-nx*5deg)`; `paneGrn`: `nx*14, ny*12`; `paneInv`: `-nx*28, ny*18, rotateY(-nx*6deg)`). When normalized pointer distance from center satisfies `Math.hypot(nx, ny) < 0.32`:
  - All three cards receive `.is-aligned` (`border-color: #218E62` + emerald ambient ring).
  - `#align-beam` (`2px` horizontal emerald gradient line) fades to `opacity: 0.85`.
  - `#align-badge` fades in below: `✓ 3-way match locked · Line 6 paused for review (+₹1,350.00)`.
- **Exit:** Click **Overview** in the bottom pill, click the top-left `Concord` logo, or press `Esc`.

## 8. Overlays & Preview Modals

### `••` Assay Workspace Index Overlay (`#index-overlay`, `z-40`)

- **Anti-Bleed Backdrop:** Uses `bg-[#F2F3F6]/[0.96] backdrop-blur-md` (explicit Tailwind arbitrary opacity syntax `/[0.96]`, preventing blurred hero blobs from bleeding through).
- **Top Bar (`max-w-[920px]`):** Assay `Concord v2.4` squircle mark left; live status pill (`48 invoices · 0 false approvals`) + white `Esc ×` pill button right.
- **Centered Directory Card (`rounded-[22px] bg-white shadow-[0_20px_56px_rgba(14,17,22,0.08)]`):**
  - `6px` `.bg-hatch-emerald` top bar + header (`SEVEN-SCREEN ASSAY WORKSPACE`, `Jump to any stage of the Indian AP reconciliation ledger`, `CI gate passing` emerald pill).
  - **7 Interactive Screen Rows (`divide-y divide-[#F0F1F5]`, hover `bg-[#F4F7FE]`):**
    - `01` **Drop Zone & Auto-Sort** — `48 Indian AP PDFs` (neutral pill)
    - `02` **Live Run Pipeline Trace** — `5 stages · 2.1s p50` (cobalt pill)
    - `03` **Invoice Queue** — `36 proven · 12 need you` (emerald pill)
    - `04` **Split-View Evidence Review** — `6/7 proven · +2.5%` (amber pill)
    - `05` **Issues & Duplicate Diff** — `3 flagged · GSTIN check` (amber pill)
    - `06` **Impact Ledger** — `₹1,84,250 saved` (emerald pill)
    - `07` **Public Eval Scoreboard** — `0 false approvals · 96.4%` (emerald pill)
  - **Card Footer Tray (`bg-[#FAFBFD] border-t border-[#ECEDF1]`):** Architecture stack button (`Cloudflare Workflows · React Router 7 · D1 · AI Gateway`) left + `36px` cobalt **Load sample batch** (`↵`) pill right.
- **Bottom Hint Row:** `Press 1–7 to jump directly to a screen` left, `PO · GRN · GSTIN mod-36` right.

### Assay Preview Modal (`#info-modal`, `z-50`)

- Centered `max-w-[560px] rounded-[22px] bg-white` card over `bg-[#0E1116]/25 backdrop-blur-sm`.
- Header includes a `30×30px` `#16191F` mini-orb badge, mono eyebrow, `16px` title, and `Esc ×` pill button.
- Supports three lightweight pre-workspace views (`demo`, `evals`, `arch`) with `rounded-[14px] bg-[#FAFBFD] border-[#ECEDF1]` metric tiles (in production, `demo` routes straight to `/queue?sample=48` instead of opening a placeholder modal).

## 9. Motion, Cursor Physics & Atmospheric Canvas

| System | Parameters & Formula | Accessibility / Fallback |
| --- | --- | --- |
| **Stage 3D Parallax** | Pointer lerp `0.055`; normalized `nx, ny ∈ [-1, 1]`; `tx = -nx * 18px`, `ty = -ny * 12px`, `rx = ny * 1.4deg`, `ry = -nx * 1.8deg` | Frozen when motion toggle is off or `prefers-reduced-motion: reduce` |
| **Hero Counter-Parallax** | `translate3d(nx * 6px, ny * 4px, 0)` | Frozen when motion toggle is off |
| **Sunlit Dust Repulsion** | `22–46` particles scaled by viewport area; inverse-distance repulsion within `135px` (`force = (1 - d/135) * 0.55`), `0.96` velocity damping, gentle upward drift (`-0.008`), colors `#FFFFFF`, `#447DE9`, `#218E62` | Paused when motion toggle is off |
| **Orb Caustic Glow** | Radial gradient anchored at `(0.83w - nx*16, 0.61h - ny*10)` boosting cobalt/emerald alpha as pointer approaches | Always subtle (`0.08–0.22` alpha) |
| **Magnetic Buttons** | Pointer delta `× 0.22` translation on `.magnetic-btn`, snapping back with `280ms cubic-bezier(0.16, 1, 0.3, 1)` | Disabled when motion toggle is off |
| **Morphing Custom Cursor** | Lerp `0.16`; `74×74px` `.is-lens` glass ring on Studio Space backdrop; `28×28px` hairline ring in `3-Way Trace`; `92×32px` white `.is-pill` on `[data-cursor]` buttons | `display: none !important` on `@media (hover: none), (pointer: coarse)` |

## 10. Keyboard Map & Production React Router 7 Implementation

### Keyboard Shortcuts

| Key | Context | Action |
| --- | --- | --- |
| `Enter` (`↵`) | Overview (no modal/overlay open, body focus) | Triggers **Load sample batch** (routes to `/queue?sample=48`) |
| `1` – `7` | `••` Workspace Index Overlay open | Jumps directly to Screens `01` through `07` |
| `Esc` | Preview Modal open | Closes modal |
| `Esc` | `••` Index Overlay open | Closes overlay |
| `Esc` | `3-Way Trace` mode active | Returns to `Overview` mode |

### Recommended Production Component Tree (React Router 7)

```text
app/
├── routes/
│   └── _index.tsx                    # Single-viewport landing route (loader pre-fetches live eval gate summary from D1)
└── components/landing/
    ├── StudioStage.tsx               # Parallax AVIF/WebP backdrop + 2D atmospheric repulsion canvas + veil/grain
    ├── SpatialHotspots.tsx           # 3 z-30 Assay-hatched outer-edge callouts
    ├── ThreeWayTraceLayer.tsx        # Interactive PO / GRN / Tax Invoice alignment cards
    ├── HeroStack.tsx                 # Tonal Geist headline, subhead, Load sample batch CTA, live 48-block micro-waffle
    ├── WorkspaceIndexOverlay.tsx     # Full-screen #F2F3F6/[0.96] Assay 7-screen directory card with 1–7 shortcuts
    └── OpticalCursor.tsx             # Desktop-only pointer-tracked optical lens & pill cursor
```

### Live Data Wiring (Zero Mocked Numbers in Production)

- **Micro-waffle & Eval Pill:** Hydrate `totalInvoices`, `approvedCount`, `reviewCount`, `falseApprovals`, and `medianSecondsPerInvoice` directly from the D1 `eval_runs` and sample-batch summary loader in `_index.tsx`, falling back gracefully to the golden 48-invoice sample snapshot if the database is cold.
- **Primary CTA Route:** Wire **Load sample batch** (`↵`) to `navigate('/queue?sample=48')` (which seeds or opens the pre-reconciled 48-document Indian AP workspace with zero sign-up).
