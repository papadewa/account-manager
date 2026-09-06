# Public Website Scroll Reveal Motion Report

## Result

**SCROLL REVEAL MOTION PASS: COMPLETE**

The existing Obsidian Gold website now uses one lightweight, reveal-once viewport system across Home, Features, Pricing, and Download. Content, layout, navigation, pricing, CTA destinations, release state, authentication, routing, backend behavior, and business rules were preserved.

## Architecture

- Existing reveal system: none suitable; existing hover transitions and ambient motion were preserved.
- Runtime: native `IntersectionObserver` shared by the public layout.
- Dynamic content: one scoped `MutationObserver` registers API-rendered pricing/release content.
- Fast-scroll fail-safe: an 80 ms debounced check reveals content skipped by anchor jumps, restored scroll positions, or instant scrolling.
- Trigger: threshold `0.18`, root margin `0px 0px -8% 0px`.
- Default motion: opacity `0 → 1`, vertical translation `20px → 0`.
- Default timing: `450ms`, `cubic-bezier(.22, 1, .36, 1)`.
- Default stagger: `65ms`, capped at four steps.
- Mobile timing: `390ms`, `14px` translation, `45ms` stagger.
- Reveal behavior: once only; the observer releases each revealed element and the reveal classes are removed after completion so existing hover transforms remain authoritative.
- Performance: no animation dependency, no per-component observer, no continuous scroll-frame handler, and no layout-affecting animation properties.

## Progressive Enhancement and Accessibility

- Content is visible by default; hidden styling is activated only after observer setup succeeds.
- Browsers without `IntersectionObserver` keep all content visible.
- `prefers-reduced-motion: reduce` prevents enhancement initialization and keeps all content immediately visible.
- No `display: none`, layout insertion, scroll-jacking, or native scrolling override is used for reveal behavior.
- Persistent navigation and above-the-fold page headings remain immediately visible.

## Coverage

- Home: below-hero narrative sections, grouped cards, privacy/proof, FAQ, and closing CTA.
- Features: feature cards in reading order and closing CTA.
- Pricing: Founder banner, API-rendered pricing cards, and purchase guide; plan hierarchy and price-number treatment unchanged.
- Download: release/unavailable state as a group plus system-requirement heading and cards; download availability logic unchanged.

## Files Modified

- `web/public/src/components/ScrollRevealController.tsx`
- `web/public/src/scroll-reveal.css`
- `web/public/src/main.tsx`
- `web/public/src/layouts/PublicLayout.tsx`
- `web/public/src/pages/public/HomePage.tsx`
- `web/public/src/pages/public/FeaturesPage.tsx`
- `web/public/src/pages/public/PricingPage.tsx`
- `web/public/src/pages/public/DownloadPage.tsx`
- `web/public/src/components/SystemRequirements.tsx`
- `tests/public_scroll_reveal.test.tsx`
- `tests/verify-public-scroll-reveal-chrome.mjs`
- `web/public/audits/SCROLL-REVEAL-MOTION-REPORT.md`

## Verification

- Public TypeScript: PASS.
- Public production build: PASS (`1863` modules transformed).
- Relevant regression: PASS (`4` files, `107` tests).
- Reveal unit gate: PASS, including reveal-once, reduced motion, missing observer, and skipped-scroll recovery.
- Chrome responsive gate: PASS (`16` combinations: 4 pages × 1440/1024/768/390).
- Chrome reduced-motion emulation: PASS; enhancement disabled and hidden count `0`.
- Horizontal overflow: none at all tested routes and viewports.
- Hero/navigation visibility: PASS.
- Main links remain clickable: PASS.
- Impeccable detector: PASS, no findings in changed public UI targets.

## Parity

- Content changed: NO.
- Visual design redesigned: NO.
- Pricing or plan hierarchy changed: NO.
- CTA labels or destinations changed: NO.
- Download availability or release logic changed: NO.
- Authentication, routing, backend, database, licensing, device, or commerce logic changed: NO.
- Desktop application changed: NO.
- Root `Data/` changed: NO.
- `platform.db` changed: NO.

## Known Limitations

- The repository's Electron visual harness could not start on this host because its Chromium GPU process exited with Windows status `0xC0000135`. Responsive verification therefore used the installed Chrome headless runtime, which completed all 16 combinations with zero failures. This is an environment/harness limitation and did not affect the website build or active browser verification.
