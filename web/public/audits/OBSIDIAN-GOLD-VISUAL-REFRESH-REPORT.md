# Account Manager — Obsidian Gold Visual Refresh Report

Date: 2026-09-06  
Scope: `web/public/` — Home, Features, Pricing, and Download

## Result

The public website now uses the **Obsidian Gold Interface** visual system: warm obsidian layers, restrained champagne-gold hierarchy, architectural borders, calm motion, real product evidence, and a reusable Golden Connection motif. All visible marketing copy, routes, pricing data sources, plan behavior, authentication, API behavior, and download availability rules remain unchanged.

Independent finish review result: **PASS — no blocker or high-severity issue remains.**

## Files modified

Application-facing changes:

- `web/public/index.html` — durable visual direction contract only.
- `web/public/src/main.tsx` — loads the Obsidian Gold stylesheet.
- `web/public/src/obsidian-gold.css` — visual tokens, component treatments, page composition, motion, and responsive rules.
- `web/public/src/components/ObsidianVisual.tsx` — lightweight Golden Connection, feature glyph, and download product visual.
- `web/public/src/layouts/PublicLayout.tsx` — quiet Golden Connection footer accent.
- `web/public/src/pages/public/HomePage.tsx` — testimonial presentation classes; all copy/data behavior retained.
- `web/public/src/pages/public/FeaturesPage.tsx` — editorial bento composition, native glyphs, and one existing real product screenshot.
- `web/public/src/pages/public/PricingPage.tsx` — visual product identifier used only for card styling.
- `web/public/src/pages/public/DownloadPage.tsx` — release-page composition and product illustration.

Documentation and verification artifacts:

- `PRODUCT.md` — durable product context for future design work.
- `DESIGN.md` and `.impeccable/design.json` — extracted design system documentation.
- `.impeccable/review/*.png` — desktop and mobile visual evidence.
- `web/public/audits/OBSIDIAN-GOLD-VISUAL-REFRESH-REPORT.md` — this report.
- `web/public/dist/` — regenerated production build output.

No application code was changed under `desktop/`, `web/admin/`, or `web/server/`.

## Components visually upgraded

- Sticky public header, active navigation, mobile navigation, and login CTA.
- Primary and secondary buttons, including hover, active, and keyboard focus states.
- Standard cards, premium cards, pricing cards, badges, data states, FAQ rows, and technical metadata panels.
- Page and section backgrounds, footer, product screenshot frames, and section transitions.
- Home product stage, feature bento, plan hierarchy, and Download release destination.

## Design tokens

The implementation introduces reusable variables for:

- Four obsidian surface levels.
- Champagne, bright champagne, and deep champagne accents.
- Warm primary text, secondary text, standard borders, and premium borders.
- Low and high ambient shadows.
- A precise easing curve for restrained interaction motion.

Gold remains selective: primary actions, selected/premium states, active navigation, important numbers, and connection nodes. It is not used as a blanket surface color.

## Page results

### Home

- Converted the hero to a two-column product stage at desktop sizes.
- Retained the real Account Manager screenshot as the hero evidence.
- Improved section rhythm, card hierarchy, transformation comparison, privacy diagram, pricing preview, FAQ, social proof, and closing CTA.
- Removed mobile perspective and constrained all decorative layers.
- Confirmed every lazy-loaded product/developer image completes with a non-zero natural width before final evidence capture.

### Features

- Converted the uniform grid into a varied twelve-column editorial bento at desktop sizes.
- Uses the existing real Account Manager overview in the primary feature and lightweight product-native diagrams for the remaining features.
- Preserves all eight existing feature titles and descriptions.
- Stacks in source order on mobile without horizontal overflow.

### Pricing

- Preserves prices and plan properties from the authoritative commerce API.
- Retains FREE → Monthly → Yearly → Lifetime source order on mobile.
- Gives Yearly the strongest recommended emphasis without changing order or semantics.
- Gives Lifetime a restrained one-time premium treatment.
- Places the existing Best Value badge completely inside its card so it is never clipped.

### Download

- Adds a lightweight Account Manager/Windows release illustration and reorganizes the page into a composed release destination.
- Improves the release card, unavailable state, checksum, and metadata presentation.
- Does not bypass or modify the authoritative unavailable/download gate.

## Motion

- Hero product evidence floats within an approximately ±4px range over eight seconds.
- Download connection orbits over sixteen seconds.
- Button and card interactions use short transform/opacity/color transitions.
- No layout property is animated.
- `prefers-reduced-motion: reduce` disables decorative ambient movement and sheen.

## Responsive verification

All four pages were loaded and measured at **1440px, 1024px, 768px, and 390px**.

| Viewport | Home | Features | Pricing | Download | Horizontal overflow |
| --- | --- | --- | --- | --- | --- |
| 1440px | PASS | PASS | PASS | PASS | None |
| 1024px | PASS | PASS | PASS | PASS | None |
| 768px | PASS | PASS | PASS | PASS | None |
| 390px | PASS | PASS | PASS | PASS | None |

The mobile pricing DOM order was separately confirmed as FREE, PRO_MONTHLY, PRO_YEARLY, PRO_LIFETIME.

## Accessibility and security verification

- Semantic headings, links, buttons, lists, articles, and existing page structure remain intact.
- Product imagery uses existing descriptive alternative text; decorative diagrams are hidden from assistive technology.
- Keyboard focus uses a high-contrast champagne outline with offset.
- Information is not dependent on hover or motion.
- Text remains warm off-white or muted gray on near-black surfaces; gold-on-gold text is avoided.
- No remote script, tracker, unsafe HTML rendering, external font, or new runtime dependency was introduced.
- Existing CSP/security boundaries remain unchanged.

## Content parity

**PASS.** No authoritative content/configuration file was edited. Headings, paragraphs, feature descriptions, badges, plan copy, CTA labels, CTA destinations, navigation labels/destinations, and footer content/links are unchanged. The Features page adds an existing product screenshot as visual evidence but introduces no new visible marketing claim.

Pricing, billing cycles, activation limits, purchase URLs, Founder behavior, and plan availability continue to come from the existing commerce API and pricing content mapping. Download rendering still uses the existing `latestRelease()` response and unavailable-state branch.

## Build and test evidence

- Public TypeScript check: **PASS** (part of `npm run public:build`).
- Public production build: **PASS** — 1,858 modules transformed.
- Relevant regression suite: **PASS** — 10 files, 260 tests.
- Finish review: **PASS** after correction and recapture.
- Concept-seed provenance (`cd5a08cc`) is present in the production HTML direction contract.

## Data and boundary verification

- Root `Data/`: not written by this phase.
- Root `platform.db`: not written by this phase.
- Backend/API: unchanged.
- Desktop application: unchanged.
- Admin application: unchanged.

## Known limitations

- The repository has no approved local font asset. The fast, private system display stack is intentionally retained; a licensed self-hosted display font can be considered later as optional polish.
- The Features page remains intentionally long on mobile because all authoritative feature content is preserved; it stacks without overflow.
- The Download unavailable state remains visible when no production release is published; this is correct product behavior, not a visual fallback.

## Final closure

```text
OBSIDIAN GOLD VISUAL REFRESH:
COMPLETE

HOME:
PASS

FEATURES:
PASS

PRICING:
PASS

DOWNLOAD:
PASS

DARK LUXURY IDENTITY PRESERVED:
YES

OBSIDIAN GOLD SYSTEM:
PASS

GOLDEN CONNECTION MOTIF:
PASS

PRODUCT-BASED ILLUSTRATIONS:
PASS

BORDER SYSTEM:
PASS

BUTTON SYSTEM:
PASS

BACKGROUND SYSTEM:
PASS

CALM PRECISION MOTION:
PASS

PREFERS-REDUCED-MOTION:
PASS

DESKTOP RESPONSIVE:
PASS

TABLET RESPONSIVE:
PASS

MOBILE RESPONSIVE:
PASS

ACCESSIBILITY:
PASS

CONTENT CHANGED:
NO

PRICING CHANGED:
NO

BUSINESS LOGIC CHANGED:
NO

DOWNLOAD LOGIC CHANGED:
NO

ROUTING CHANGED:
NO

BACKEND CHANGED:
NO

DESKTOP APP CHANGED:
NO

ROOT Data/ MODIFIED:
NO

platform.db MODIFIED:
NO

PUBLIC BUILD:
PASS

TYPECHECK:
PASS

RELEVANT TESTS:
PASS

KNOWN LIMITATIONS:
- No approved self-hosted display font is currently present; the private system stack is retained.
- The Download unavailable state remains authoritative when no release is published.
```
