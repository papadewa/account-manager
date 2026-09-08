# ID/EN Public Website Localization Report

Date: 2026-09-07  
Scope: `web/public/` plus one presentation-only endpoint in `web/server/`

## Architecture audited

The public website is a React 19/Vite client-rendered SPA with a small History API router. Public marketing routes and the authenticated Portal share the application shell, but have separate layouts. The required marketing scope is Home, Features, Pricing, Download, public navigation/footer, shared visual labels, release labels, states, and Login. Authenticated `/account/*` workflows remain outside this phase.

The Express server serves the shared SPA shell with route-specific canonical/robots metadata. Hashed static assets are immutable; public HTML is `no-cache`; sensitive HTML is `no-store`.

## Translation architecture

- Canonical resolver/provider: `web/public/src/i18n/PublicLanguage.tsx`
- Initial-language bootstrap: `web/public/src/i18n/bootstrap.ts`
- Indonesian authority: existing `web/public/src/content/*.ts` resources, composed in `PublicLanguage.tsx`
- Maintained English translation: `web/public/src/i18n/en.ts`
- Supported values are closed to `id | en`; no arbitrary value is used as a resource path.
- Resource-shape parity is covered by an automated recursive key test.

The current Indonesian wording remains authoritative. English content is a faithful translation and keeps the established GROUP, ACCOUNT, BROWSER TAB, and PRESET concepts. There is no runtime translation service.

## Country source and trust boundary

Country source: Cloudflare `CF-IPCountry` request metadata. Cloudflare documents that this header contains the visitor's two-character country code when IP Geolocation/visitor-location headers are enabled: <https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-ipcountry>

Production boundary: Internet → Cloudflare → Render ingress → Account Manager Express. Render documents that all inbound web-service requests pass through Cloudflare and that `CF-Ray` is forwarded to the application: <https://render.com/docs/uptime-best-practices#log-the-cf-ray-id-of-each-request>

The server accepts `CF-IPCountry` only when:

1. the immediate socket peer matches Express's explicit `TRUST_PROXY` boundary;
2. a syntactically valid Cloudflare `CF-Ray` is present; and
3. the country is a normal two-letter code, excluding Cloudflare unknown/Tor sentinels `XX` and `T1`.

Missing, malformed, or untrusted metadata resolves to English. Country is presentation-only and is never used by authentication, authorization, pricing, licensing, device, entitlement, admin, or download decisions. No country or IP value is logged or persisted by this feature.

Operational dependency: production Cloudflare IP Geolocation (or the Add visitor location headers Managed Transform) must remain enabled. If the header is absent, the documented and tested result is English—not an error.

## Resolution, persistence, and rendering

Priority is exactly: valid explicit saved preference → trusted country result → English. The compact `ID | EN` control changes the language immediately, exposes `aria-pressed`, has visible keyboard focus, and uses text rather than flags.

Only an explicit selection writes `account-manager.public-language` to `localStorage`, and the stored value is only `id` or `en`. Automatic country results are not persisted. Invalid or inaccessible storage fails safely.

Before React mounts, the client checks the valid manual preference, otherwise requests `/api/v1/public/language` with `cache: no-store` and an 1.8-second bound. The root contains no rendered marketing text while this short bootstrap runs, preventing a wrong-language content flash. Network failure renders English. `<html lang>` is set before initial React rendering and updated on manual changes.

## Cache strategy

The shared HTML shell and hashed application resources remain country-neutral. The country response contains only `id` or `en` and sends `Cache-Control: no-store`. No country-varying HTML, country cookie, `Vary: Cookie`, or user-specific cache object was introduced.

## Pages and UI localized

- Home, including FAQ, capability copy, privacy copy, visuals, alt text, and CTAs
- Features, including feature descriptions and visual alt text
- Pricing, including labels, Founder copy, periods, benefits, CTA text, errors, and purchase guide
- Download, including states, release labels, direct fallback copy, and system requirements
- Header navigation, footer, language switch, Login, and 404

Prices, currency, billing cycles, activation limits, Founder state, purchase URLs, release availability, release version, artifact URL, SHA-256, and download authorization remain outside translation resources and retain their existing authorities.

## Responsive and accessibility results

Both languages were rendered and checked at 1440, 1024, 768, and 390 CSS pixels. No horizontal document or navigation overflow was detected. The language control remains available inside the mobile menu. Existing Obsidian Gold styling, Calm Precision reveal attributes, and reduced-motion CSS remain unchanged except for minimal switch styling using the established design tokens.

The selector uses native buttons, an accessible group label, language names, `aria-pressed`, keyboard focus styles, and a 32px compact control. Document language semantics follow the selected locale.

## Verification

- Public build and public TypeScript: PASS
- Server TypeScript: PASS
- Localization tests: 17/17 PASS
- Relevant public, pricing, production integration, and Phase 14B boundary suite: 188 tests passed; one test run selected a Fetch-forbidden random port and was rerun successfully (the production-integration file then passed 51/51)
- One unrelated pre-existing regression remains: the two generated Admin HTML copies differ because of working-tree changes that predated this phase; localization did not modify either Admin file.
- Live browser layout checks: PASS at 1440/1024/768/390 for ID and EN
- Impeccable detector: completed; findings were advisory and predominantly pre-existing. New switch styling was aligned to documented Obsidian Gold tokens.

## Files changed by this phase

- `tests/phase12_5_public.test.ts`
- `tests/public_localization.test.tsx`
- `web/public/src/components/Brand.tsx`
- `web/public/src/components/MarketingVisual.tsx`
- `web/public/src/components/ReleaseView.tsx`
- `web/public/src/components/States.tsx`
- `web/public/src/components/SystemRequirements.tsx`
- `web/public/src/hooks/usePageMeta.ts`
- `web/public/src/i18n/PublicLanguage.tsx`
- `web/public/src/i18n/bootstrap.ts`
- `web/public/src/i18n/en.ts`
- `web/public/src/layouts/PublicLayout.tsx`
- `web/public/src/main.tsx`
- `web/public/src/pages/public/DownloadPage.tsx`
- `web/public/src/pages/public/FeaturesPage.tsx`
- `web/public/src/pages/public/HomePage.tsx`
- `web/public/src/pages/public/LoginPage.tsx`
- `web/public/src/pages/public/NotFoundPage.tsx`
- `web/public/src/pages/public/PricingPage.tsx`
- `web/public/src/styles.css`
- `web/public/src/utils/format.ts`
- `web/server/src/app.ts`
- `web/server/src/localization/publicLanguage.ts`

## Known limitations

1. Authenticated `/account/*` workflows remain Indonesian and should receive a separate localization phase.
2. Routes remain locale-neutral, so `hreflang` and locale-specific indexable URLs were not introduced.
3. Server-rendered crawler metadata remains the existing Indonesian canonical metadata. Browser-visible metadata is localized after the SPA mounts. Proper bilingual crawler metadata requires a future locale-URL/SSR SEO design.
4. A live production smoke test after deployment should confirm Cloudflare IP Geolocation is enabled by observing Indonesia → `id` and a non-Indonesia probe → `en`; header absence already fails safely to English.

## Safety

No desktop, Admin, database schema, Supabase configuration, production data, R2 objects, updater metadata, release artifact, `Data/`, or `web/server/database/platform.db` was modified by this phase. All server tests added here use an in-memory SQLite database.
