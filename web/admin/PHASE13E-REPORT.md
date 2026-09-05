# PHASE 13E — COMMERCE PRICING CONFIGURATION & TOKOTELEGRAM OPERATIONAL FLOW REPORT

Date: 2026-09-04

Implementation and relevant automated gates: PASS. Operational purchase activation: PARTIAL because the real TokoTelegram storefront/listing URLs have not been supplied. No URLs were invented and no external listing prices were changed.

## Implementation record

1. **Product catalog:** one locked server configuration in `web/server/src/config/productCatalog.ts`; inventory resolves the same variants. No duplicate frontend/admin price constants.
2. **Product codes:** PRO_MONTHLY, PRO_YEARLY, PRO_LIFETIME; provider-neutral identity.
3. **Founder prices:** Monthly Rp15.900, Yearly Rp79.900, Lifetime Rp129.900.
4. **Standard prices:** Monthly Rp19.900, Yearly Rp89.900, Lifetime Rp149.900.
5. **Currency representation:** integer Rupiah, currency IDR. Locale formatting uses Intl.NumberFormat with no fractional Rupiah.
6. **Public device limit:** 2 per PRO license. FREE remains Rp0, 5 groups, 10 accounts, 1 preset, 1 tab per account, 1 device. Other PRO capacities unchanged.
7. **Founder configuration:** migration 008 extends existing commerce_settings with enabled, limit, count, started/closed timestamps, last reconciliation and revision. No extra commerce table.
8. **Counter mechanism:** authenticated ADMIN sets exact global count 0..100, source MANUAL_RECONCILIATION. It is never derived from allocation, claim, activation or supposed payment events.
9. **Permanent closure:** count 100 sets closed_at and disables Founder. Downward corrections cannot reopen it. No reset/reopen endpoint or UI.
10. **Admin reconciliation UI:** status, count, limit, last reconciliation, closure, channel and readonly catalog. Confirmation for saves; decreasing requires a reason; reaching 100 requires permanent-close confirmation. Revision rejects stale/replayed updates. Mutations are rate-limited. Existing bearer authentication is preserved; cookie-only identity is rejected.
11. **Audits:** COMMERCE_FOUNDER_COUNT_RECONCILED and COMMERCE_FOUNDER_CLOSED, within the settings transaction. Audit failure rolls back the mutation. Metadata contains old/new count, delta, operator, timestamp, manual source and an optional non-sensitive reason. Common key/contact/credential patterns are rejected. No arbitrary price/URL editing API was added, so no fictional mutation events were introduced. Existing sales-channel audits remain intact.
12. **Public pricing API:** GET /api/v1/public/plans returns FREE and three PRO products with current/standard/founder price, mode, currency, device limit, variant, savings and safe external URL. Exact count, revision and reconciliation timestamps stay admin-only. Cache-Control is no-store; already-open pages need reload/navigation to fetch the new state.
13. **Pricing page:** four cards consume server configuration; no fabricated fallback prices. Missing or invalid URLs display a disabled purchase control, not a fake checkout.
14. **Yearly hero:** only Yearly receives Best Value styling. Existing site design retained under the Sites guidance.
15. **Savings:** computed from current Yearly versus 12 current Monthly prices; 58% Founder, 62% Standard, consistently rounded. No separate hardcoded UI percentages.
16. **Lifetime:** one-time payment, no recurring subscription, same PRO features and 2 devices. No promise of lifetime support/all future products.
17. **Purchase CTA:** implemented and tested, PARTIAL operationally until real URLs are configured. External links use HTTPS and noopener/noreferrer; disabled channel disables CTA.
18. **URL configuration:** shared COMMERCE_STOREFRONT_URL or per-product COMMERCE_PRO_MONTHLY_PURCHASE_URL / COMMERCE_PRO_YEARLY_PURCHASE_URL / COMMERCE_PRO_LIFETIME_PURCHASE_URL. Omitted per-product setting inherits storefront; an explicitly empty/invalid per-product setting fails closed. No seller credentials are needed.
19. **Post-purchase instructions:** receive key → sign in to Portal → claim → sign in to Desktop on an allowed device. Portal claim does not start the subscription. No payment-status claim inside Account Manager.
20. **Exact-slot policy:** no exact public remaining slots and no countdown. Copy states first 100 paid purchases globally and clarifies external listing price at payment.
21. **Inventory alignment:** same catalog variants and TOKOTELEGRAM channel; ALLOCATED/ACTIVATED/RELEASED unaffected by price mode.
22. **Batch default:** TOKOTELEGRAM defaults to 2 server-side and in Admin. Special/internal overrides 1..999 remain supported.
23. **Entitlement neutrality:** no Founder license type, paid-price license field, license schema change, or Founder logic in Desktop.
24. **Portal compatibility:** Phase 13C claim and first-start regression PASS.
25. **Desktop compatibility:** Phase 13A.2 device/cache/auth regression, Phase 9/10 license/resource tests and Desktop TypeScript/Electron build PASS. No Desktop source edits.
26. **Operational documentation:** web/admin/TOKOTELEGRAM-OPERATIONS.md; includes setup, inventory, reconciliation and cutover.
27. **Cutover:** confirm successful purchase count → reconcile 100 → verify Standard API/page → manually update all three listings → verify prices → record operator confirmation. Cross-system cutover is not atomic.
28. **Purchase #100/#101:** honor completed purchases at the displayed Founder price before storefront cutover; no revocation or extra payment. Counter caps at 100 and is not an overflow sales ledger.
29. **Coupons:** completed paid purchases count regardless of external coupon; no discount calculation or sync in Account Manager.
30. **Success definition:** actual completed/successful paid purchases from TokoTelegram, excluding cancelled, failed, unpaid and zero-payment events. Operator verifies; backend does not.
31. **Tests added:** tests/phase13e_pricing.test.ts and tests/phase13e_pricing_ui.test.tsx. Coverage includes prices, state transitions, closure correction, audit rollback, authorization, rate limit, safe URLs, stale revision, schema upgrade, inventory neutrality, rendered UI and admin script syntax.
32. **Exact test results:** Phase 13E 2 files / 64 tests PASS. Full relevant regression 19 files / 363 tests PASS (Phase 9, 10, 11, 12.5, 13A.2, 13B, 13C, 13E). Three existing Phase 12.5 tests were updated for the intentionally changed catalog, cache and external-CTA contracts. Both served Admin copies have identical hashes. Whole-repository unrelated Phase 12 harness tests were not rerun for this phase; no new claim about those historical failures is made.
33. **Types/build:** server TypeScript PASS; public TypeScript and final production build PASS; Desktop renderer TypeScript PASS; build:electron PASS; Admin inline JavaScript syntax PASS. No browser visual/E2E QA or real TokoTelegram purchase was performed.
34. **Production/config files changed:** listed below. Migration tested on isolated databases; applying it to an existing installation follows normal release backup/startup procedure.
35. **Out of scope preserved:** no orders/payments/payment_events/payment_proofs table, API/webhook integration, payment credentials, coupon sync, entitlement relaxation, allocation rewrite, OAuth/security refactor or new hosting architecture. SoftwareApplication JSON-LD remains conservative without Offer records; pricing SEO description was refreshed.
36. **Remaining decisions/actions:** supply and verify real purchase URLs; check existing paid-purchase tally before launch; assign reconciliation/cutover operator and verify three external listings/stock/device mapping. Prices/quota/device defaults are already locked. Sites hosting would require migrating Express/better-sqlite3 and was not attempted because the phase forbids unrelated architectural changes.

## Production/config file inventory

- shared/api-types.ts
- shared/public-seo.ts
- web/server/src/config/productCatalog.ts
- web/server/src/database/migrations.ts
- web/server/src/repositories/commerceRepository.ts
- web/server/src/services/commercePricingService.ts
- web/server/src/services/licenseInventoryService.ts
- web/server/src/services/portalService.ts
- web/server/src/routes/public.routes.ts
- web/server/src/routes/admin.routes.ts
- web/server/src/app.ts
- web/admin/index.html
- web/server/src/public/admin/index.html (synchronized compatibility copy)
- web/public/src/pages/public/PricingPage.tsx
- web/public/src/pages/public/HomePage.tsx
- web/public/src/utils/format.ts
- web/public/src/commerce.css
- .env.example
- web/server/COMMERCE.env.example

Generated portal build output is refreshed under web/public/dist. Electron build output was regenerated for compatibility verification, with no Desktop source modification.

## Explicit closure matrix

| Item | Result |
| --- | --- |
| FOUNDER MONTHLY | Rp15.900 |
| FOUNDER YEARLY | Rp79.900 |
| FOUNDER LIFETIME | Rp129.900 |
| STANDARD MONTHLY | Rp19.900 |
| STANDARD YEARLY | Rp89.900 |
| STANDARD LIFETIME | Rp149.900 |
| FOUNDER LIMIT | 100 PAID PURCHASES |
| FOUNDER COUNT SOURCE | MANUAL RECONCILIATION |
| FOUNDER AUTO PAYMENT SYNC | NO |
| FOUNDER PERMANENT CLOSE AT 100 | YES |
| PUBLIC PRO DEVICE LIMIT | 2 |
| YEARLY HERO | YES |
| EXACT PUBLIC REMAINING SLOT COUNT | NO |
| PURCHASE CTA | PARTIAL — implementation ready; real destination configuration pending |
| TOKOTELEGRAM API | NOT IMPLEMENTED |
| TOKOTELEGRAM WEBHOOK | NOT IMPLEMENTED |
| ORDER TABLE | NOT IMPLEMENTED |
| PAYMENT TABLE | NOT IMPLEMENTED |
| COUPON SYNC | NOT IMPLEMENTED |
| PORTAL CLAIM REGRESSION | PASS |
| INVENTORY REGRESSION | PASS |
| DEVICE ENFORCEMENT REGRESSION | PASS |
| FULL RELEVANT REGRESSION | 19 files / 363 tests PASS |

PHASE 13E:
BLOCKED — implementation is validated, but live purchase readiness requires the real TokoTelegram storefront/listing URLs and operator configuration verification.
