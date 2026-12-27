# UI-SPEC.md — DB Cinema Rentals (dbcinemarentals.com)

```yaml
project: "DB Cinema Rentals website (db-cinema-v2)"
platform: "web"
spec_version: 1
```

## 0. Operating rules for the bot (do not edit)
1. Read this file before writing any UI code. If a field is empty, stop and fill it (propose a value, mark it "proposed") before building.
2. Every color, font size, spacing, radius, shadow, blur and duration in code must reference a token defined here. A raw hex/px value inside a component means the system does not exist yet.
3. Build the static layout first, with no animation. Only add motion after the static screens pass the visual QA loop (§10).
4. Never ship anything in §11 (banned AI-slop tells) unless this spec explicitly opts in and says why.
5. Before showing anyone, render screenshots at the required viewports, run the checker in strict mode, inspect the screenshots against §10, fix, and repeat (max 3 rounds, then report what is still open).

## 1. Brand mood
- Mood: dark camera-room, precise, warm, crew-practical, quietly premium.
- Intent: a London filmmaker finds the exact camera, lens or kit, sees the real all-in price for their dates, and books it with confidence in under a minute.
- Deliberate departure from the AI median: warm obsidian neutrals with one tungsten-orange accent and an editorial serif (Instrument Serif) used only for single accent words; real Hero-Amber product photography on a uniform 4:3 dark-studio frame instead of stock imagery.
- Density: comfortable on marketing pages, compact on /gear, /cart and checkout. One oversized moment per screen: the home hero headline, the product photo on /gear/[slug], the basket total on /cart.

## 2. Color: 1 primary + 1 accent + surface ladder
| Token | Value | Role |
|---|---|---|
| `--bg-0` canvas | `--color-charcoal-950` #060608 | page background |
| `--bg-1` surface | `--color-charcoal-900` #0d0d12 | cards, tiles |
| `--bg-2` raised | `--color-charcoal-800` #16161d | popovers, sheets, hovered tiles, image wells |
| `--bg-3` overlay | `--color-charcoal-700` #21212b | modals, menus |
| `--border-hairline` | rgb(255 255 255 / .07–.10) (`border-white/[0.07]`, `border-white/10`) | 1px separators |
| `--text-primary` | #ffffff | headings, key values |
| `--text-secondary` | rgb(255 255 255 / .60–.70) | body/supporting |
| `--text-tertiary` | rgb(255 255 255 / .45–.55) | captions/metadata |
| `--primary` | #ffffff ink on charcoal | primary text, wordmark "DB" |
| `--accent` | `--color-accent-400` #fb923c | prices, key links, focus ring, selected chips |
| `--accent-hover` / `--accent-pressed` / `--accent-disabled` | `--color-accent-300` #fdba74 / `--color-accent-500` #f97316 / white/10 fill + white/40 text | state ramp from the accent |
| semantic `--success / --warning / --danger` | emerald-300 / amber-200 / `--color-rec-500` #f43f5e | stock, notices, live/REC markers only |
Rules: neutrals carry ~90% of the screen; accent only on the primary action (btn-primary), prices, focus ring, selected state and key links. Body text on charcoal passes 4.5:1 (white/60 on #060608 ≈ 7.9:1).

## 3. Typography pairing and type scale
- Display/heading family: Space Grotesk (`--font-display`) — engineered, slightly technical voice that suits camera gear.
- Body/UI family: Inter (`--font-sans`); mono for IDs, prices and HUD labels: JetBrains Mono (`--font-mono`); editorial accent word: Instrument Serif (`--font-serif-it`); poster numerals: Anton (`--font-poster`).
- Font delivery: self-hosted woff2 files in `public/fonts` via `src/app/fonts.css` with `font-display: swap` and metric-matched fallback faces (no layout shift).
| Style | Size / line-height | Weight | Tracking |
|---|---|---|---|
| Display | 40–56 / 1.05 | 700 | -0.02em |
| H1 | 32–36 / 1.15 | 700 | -0.015em |
| H2 | 24 / 1.2 | 600 | -0.01em |
| H3 | 18–20 / 1.3 | 600 | 0 |
| Body | 16 / 1.5 | 400 | 0 |
| Small | 14 / 1.45 | 400 | 0 |
| Caption/label | 11–12 / 1.35 (hud-label mono uppercase) | 500 | +0.15em |

## 4. Spacing, radius, border and elevation scale
- Spacing: 4-pt scale (Tailwind 1 = 4px): 4, 8, 12, 16, 20, 24, 32, 40, 56, 80. Mobile gutters 16, desktop 24.
- Radius: 8 (inputs, thumbnails: rounded-lg), 12 (chips/notices: rounded-xl), 16 (cards, summary card: rounded-2xl), 24 (sheets/dialogs), 999 (pills, header search pill, buttons). Nested radii are concentric (outer = inner + padding).
- Border: 1px hairline white/7–10%; accent border only for the selected/active state.
- Elevation: `--shadow-raised` (floating cards, menus, toasts) and `--shadow-overlay` (sheets, dialogs) defined in `@theme`; content cards use surface contrast, not shadow.

## 5. Material / glass recipe
- Glass is used only on the floating functional layer: sticky header once scrolled, mobile booking dock, cart checkout dock, Gaffer launcher/panel, menus. Never on product cards, never glass on glass.
- Web recipe: `background: rgb(17 19 19 / .95)` or `bg-charcoal-950/95` with `backdrop-filter: blur(12–20px)`, 1px white/10 border, `--shadow-raised`. Fallback: the 95% opaque fill alone is legible when backdrop-filter is unsupported or reduced transparency is requested.
- Legibility: text on glass and photography stays ≥ 4.5:1; hero media carries a charcoal gradient scrim.

## 6. Motion and spring tokens
| Token | Value | Use |
|---|---|---|
| `--dur-press` | 120ms | press feedback (btn-primary scale 0.97) |
| `--dur-fast` | 150–200ms | hover, chip, colour changes, exits |
| `--dur-base` | 200–300ms | dropdowns, accordions, cart drawer |
| `--dur-slow` | 300–500ms | header background on scroll, carousel dots |
| `--ease-out` | `--ease-out-expo` cubic-bezier(0.16, 1, 0.3, 1) | entrances (card-in, page-in) |
| `--ease-in-out` | cubic-bezier(0.4, 0, 0.2, 1) | moves/morphs |
| spring `snappy` | n/a on web (CSS transitions only) | — |
| spring `sheet` | n/a on web (CSS transitions only) | — |
Rules: no bounce; transform/opacity/colour only (no width/height transitions in CSS); never `transition: all`; no unprompted intro animations in the header; every animation has a `prefers-reduced-motion: reduce` fallback.

## 7. Icon set
- Library: the project's own single-family line icons in `src/components/icons.tsx` (24px grid, 1.5px stroke, round caps), sizes 16 / 20 / 24, aligned to text cap height.
- No emoji as UI icons (perk lists use IconStar/IconSend/IconCamera/IconShield/IconLock). No sparkles for AI; Gaffer is represented by its own avatar.

## 8. Benchmark apps / references
- Benchmarks: ShareGrid and Fat Llama (rental booking flow), KitPlus/CVP (gear catalogue density), Apple Store product pages (calm product detail with collapsed specs), Linear (quiet chrome).
- What to borrow: ShareGrid — dates first, real totals; Apple — one product focal point with accordions for specs; Linear — minimal header and alignment discipline.
- Reference screenshots: rendered QA screenshots from the browser suites (`/tmp/dbc-gear-catalogue-mobile`, `/tmp/dbc-mobile-product-detail`, `/tmp/dbcinema-*.png` on daniel-vps) — copied with the scorecards.

## 9. Three core screen blueprints
1. Home: focal = hero headline + product imagery; layout = full-bleed hero, then trust bento (2 cols mobile / 4 desktop), gear search band, ready-to-shoot kits rail, reviews and Trafalgar Square map; states = streaming skeletons / empty catalogue fallback / retry on catalogue error / success.
2. /gear/[slug] product page: focal = Hero-Amber product photo; layout = 2-column desktop (photo + info | sticky booking panel), stacked on mobile with a bottom booking dock; above the fold = title, price/dates, Add to kit, What's in the box, Complete your kit; Key specs, tips and rental terms/ID/security in collapsed accordions; states = loading / unavailable alternatives / retry / added.
3. /cart: focal = basket total in one summary card; layout = line items left, single sticky summary card right (dates, closed-day notice, promo, totals, Checkout, Share basket, PDF quote); membership offer below the items; states = empty slate with Browse gear / stock checking / unavailable replacement / paused checkout / ready.
Layout grammar: max content width 1280px (max-w-7xl) marketing, 1024px (max-w-5xl) basket; 4-column mobile, 12-column desktop; gutters 16 mobile / 24 desktop.

## 10. Visual QA loop
1. Render real screenshots at 320, 390×844, 768 and 1440×900 using the repo browser suites (test-home-hero-layout-browser, test-mobile-landing-browser, test-gear-catalogue-mobile-browser, test-cart-mobile-visual-browser, test-gear-detail-mobile-layout, test-mobile-site-menu-browser, test-checkout-resume-header-browser).
2. Run `python3 /workspace/ui-craft-golden-template/bin/check_ui_craft.py --type web --dir <project> --strict --min-score 85 --out <project>/ui-craft-report`.
3. Inspect: one focal point, header fits at 320px without overflow, tap targets ≥ 44px, no overlap between Gaffer launcher and other floating UI, contrast on photography, concentric radii, single icon family.
4. Fix specific issues, re-render, re-run; record evidence in `ui-manifest.json`.

## 11. Project-specific bans and opt-ins
- Banned: purple/indigo gradients, emoji icons, neon glow on cards, glass on content cards, bounce easing, `transition: all`, fake stats or placeholder names, header intro pop-outs, more than one floating anchor in the bottom-right (Gaffer owns it).
- Opt-ins (pattern + reason): brand wordmark and single serif accent words use the established `.gradient-text` warm tungsten gradient (existing brand identity; replacing it is a brand decision for Daniel, tracked as open debt). Warm amber glow on the Gaffer launcher and FORM/SEVEN coin only (brand marks, not cards).


## Approved simplifications (27 Dec 2026)
- /gear catalogue cards show the 4:3 photo, title, daily rate, and a + control. Category labels, favourites, weekly price, and Choose dates text are omitted on those cards. A muted "Booked these dates" line appears only when the selected dates are unavailable.
- /gear/[slug] uses a slim mobile bottom bar (`md:hidden`) with the daily rate and Add to Cart when dates are selected.
- The homepage no longer includes the How it works band or the search section under the four top tiles. Search stays in the top navigation pill. The standalone /how-it-works route remains.
- The ARRI disassembly scrub uses requestAnimationFrame with exponential delta-time damping, cached track measurements, and reduced-motion fallback.
