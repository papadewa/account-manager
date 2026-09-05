# PHASE 13F — COMMERCE END-TO-END VERIFICATION & BUSINESS CLOSURE REPORT

Date: 2026-09-04. Evidence: repository source review, real loopback HTTP against isolated in-memory SQLite, mocked Desktop transport/cache regression, rendered React tests, and local builds. No live customer database, real payment, storefront stock, or interactive Electron session was used. This is internal verification, not a claim of production/storefront certification.

## Verification record

1. **Scope:** commerce verification and one response-data minimization fix only. No pricing, entitlement, device-limit, schema, payment integration, or visual redesign.
2. **Architecture:** Admin batch → hash-only license + allocation → external manual delivery → authenticated Portal ownership claim → authenticated Desktop check-in → device/clock/entitlement transaction. External payment is outside this test boundary.
3. **Inventory generation:** PASS. Three products; quantity 1–100; secure random keys; bounded collision retry and transactional batch rollback (13B). New HTTP tests use default limit 2.
4. **Plaintext keys:** immediate generation response only, no-store. Hashes persisted, masked later. Copy/TXT/CSV remain client-memory operations (13B Admin UI checks). Synthetic keys only.
5. **Sales channel:** TOKOTELEGRAM ACTIVE/DISABLED controls new batches and public CTA availability, not existing license validity or external checkout. History retained; no credentials added.
6. **Allocation:** one immutable allocation per license, created during batch generation; first start transitions ALLOCATED → ACTIVATED once.
7. **Released allocation:** Scenario D passes; RELEASED survives claim/start, remains valid license provenance, cannot be reallocated.
8. **Public product mapping:** Monthly=SUBSCRIPTION/MONTHLY, Yearly=SUBSCRIPTION/YEARLY, Lifetime=LIFETIME/null; public PRO limit 2. License-specific activation_limit remains authoritative.
9. **Pricing:** Founder 15900/79900/129900; Standard 19900/89900/149900 IDR; FREE 0. Backend product catalog/API owns numbers. Marketing remains separate.
10. **Portal claim:** owner binding only; INACTIVE, activated_at=null, expires_at=null, zero device rows in new E2E chains; no PRO granted by claim.
11. **Idempotency:** same-user repeated/concurrent claim succeeds without duplicate ownership/start; existing 13C audit assertion also passes.
12. **Ownership:** competing users yield one success/one 409; cross-owner key and device operations denied. One unstarted claim per user; revoked/expired history permits later eligible claim (13C).
13. **First Desktop activation:** HTTP verify auto-starts claimed license; successful start commits owner/status/clock/device/allocation and returns PRO. Activation still requires Desktop authentication.
14. **Atomic rollback:** new injected device-write failure leaves entire license row, allocation and devices unchanged; no start audit. Existing 13C full-capacity first-start rollback passes.
15. **Monthly clock:** real start requests verify Jan 31 → Feb 28/29, Mar 31 → Apr 30, Aug 31 → Sep 30, preserving UTC time of day.
16. **Yearly clock:** real start verifies Feb 29 2028 → Feb 28 2029; scenario B also verifies Jan 31 → next Jan 31.
17. **Lifetime:** expires_at remains null, including verification in 2040; no subscription timer applied.
18. **Legacy activation:** existing 13B/13C/Phase9 tests pass for direct unclaimed activation. Existing null-billing legacy fallback remains 30 days; no legacy rows migrated by this phase.
19. **Device #1:** consumes one slot and starts clock once.
20. **Device #2:** consumes the second slot without restarting clock.
21. **Device #3:** verify, activate, and register each reject with ACTIVATION_LIMIT_REACHED.
22. **Same device:** repeat check-in keeps one slot; simultaneous same-device start produces one clock/audit.
23. **Release:** DEACTIVATED, license_id=null, deactivated_at recorded; owner-scoped Portal release.
24. **Replacement:** A+B → release A → C succeeds → A blocked → release C → A succeeds, across all three products.
25. **Cache:** 13A.2 transport/cache regression passes: only genuine transport outage permits same-user cached PRO within 14 days; HTTP denials/5xx do not. Server FREE replaces PRO. Account switch/logout clears cache. Unauthenticated effective entitlement is FREE. No grace-duration changes.
26. **Expiry/downgrade:** Monthly becomes FREE after expiry. Phase10 confirms 5 groups/10 accounts/1 preset/1 tab per account/1 device; excess data retained and locked, deletable, group cascade and re-upgrade behavior preserved.
27. **Revoke/restore:** Yearly PRO denied after revoke; restore preserves original activated_at/expires_at. Response hash disclosure fixed on both admin actions; no business-state change.
28. **Founder 0–99:** OPEN, Founder prices; global across products, not per-product stock/claim/device count.
29. **Founder 100:** explicit confirmed reconciliation closes program and next public request shows Standard.
30. **Permanent closure:** correction 100 → 99 retains closed_at and Standard prices. No reopen path introduced.
31. **Reconciliation security:** admin-only, bounded integer count, revision conflict, decrease confirmation/reason and close confirmation tests pass.
32. **Founder audit:** operator/count delta/time/source/reason persisted; concurrent same revision yields one 200/one 409 and one closure audit.
33. **#100/#101:** documented: honor completed displayed Founder price; no top-up or revocation. Counter clamps at 100, is not a ledger.
34. **Cutover:** existing operations guide explicitly covers non-atomic manual update of all three external prices, verification and operator audit confirmation.
35. **Purchase CTA:** unsafe protocol/credentials invalid; absent config disables CTA safely. Product-specific mapping and API-only prices covered by 13E UI/server tests.
36. **Real storefront:** no local .env at root/server and no COMMERCE environment variables present; example URLs blank. REAL TOKOTELEGRAM CTA: NOT RUN — URL NOT CONFIGURED. No inference about an independently deployed server.
37. **Post-purchase:** internal synthetic delivered key → claim → first start verified. REAL PURCHASE: NOT RUN — STOREFRONT NOT AVAILABLE. No real payment authorized or attempted.
38. **Portal display:** rendered 12.5D and 13C UI tests pass for claimed/not-started, plan/license/device states and error handling. No fresh live-browser walkthrough claimed.
39. **Desktop display:** authentication/activation/device-portal UI source gates, cache tests, Phase10 behavior and renderer compilation pass. Current guest FREE fallback retained; actual Electron window not launched.
40. **Entitlement neutrality:** Founder/Standard pricing does not enter license policy or Desktop start logic; 13E product/inventory alignment tests pass. Types/cycles/devices are unchanged by reconciliation.
41. **Website regression:** 13E/13E.1/13E.2 pass, Yearly featured and social proof hidden. Known old Phase12.5 foundation slogan assertion remains failing; no redesign to satisfy stale wording.
42. **Visual/performance:** 29 asset regression tests pass; no assets/CSS/layout modified. Public build JS ~277.25 kB, CSS ~33.52 kB (gzip ~83.93/7.81 kB). No new manual responsive/performance measurement; Phase13E.2 report retains prior visual evidence.
43. **Security:** web auth/session/CSRF, claim/release ownership, cache-denial, admin authorization and relevant security suites pass. No secrets/payment endpoints added.
44. **Database invariants:** new SQL checks pass: no active license without start; no active subscription without expiry; no lifetime expiry; no premature ACTIVATED allocation; no duplicate allocation; no over-capacity active devices; no device/license owner mismatch. FK and integrity checks pass. Fixture databases only; production not queried.
45. **Concurrency:** competing claims, same/different-device simultaneous first starts, last slot, Founder revision races and duplicate allocation constraint covered. Existing batch collision/rollback and competing ownership tests pass. These are same-process HTTP races serialized by SQLite, not distributed multi-server load testing.
46. **Legacy compatibility:** Phase9/10/11, license, legacy inventory migration and activation tests pass; existing clocks unchanged. No payment/order tables created.
47. **User errors:** malformed/unknown/foreign/claimed keys, unavailable entitlement/device capacity, auth/CSRF/rate-limit and API UI states covered in 13C/12.5/13A.2.
48. **Admin errors:** quantity/activation limit, disabled channel, duplicate allocation/release acknowledgement, count overflow/downward confirmation and stale revision covered in 13B/13E.
49. **Leakage:** found stored license_key_hash exposed in revoke/restore admin responses. Removed from those two responses; focused test failed before fix and passes after. Raw key absent from persisted license/audit records. No critical/high commerce defect found in tested scope.
50. **Scenario A:** PASS — Monthly full chain through capacity, replacement and expiry.
51. **Scenario B:** PASS — Yearly full chain, revoke/restore clock preservation; leap-year calendar separately verified.
52. **Scenario C:** PASS — Lifetime full chain, two-device replacement, null expiry after time advance.
53. **Scenario D:** PASS — released allocation provenance remains RELEASED after claim/start.
54. **Scenario E:** PASS — 99 → 100 → 99 correction remains Standard, closure once.
55. **Operator walkthrough:** generate matching 2-device batch; securely copy keys once into matching listing; count actual successful paid purchases only; buyer claims then starts Desktop. At 100 reconcile/close, check public Standard, manually change three listings, verify, record operator confirmation. Do not use test stock for real sale.
56. **Documentation:** existing TOKOTELEGRAM-OPERATIONS.md already covers paid/coupon/failed/unpaid counting, operator lag, cutover and buyer handoff; unchanged to avoid duplicate operational instructions. This report is verification evidence only.
57. **Tests added:** tests/phase13f_commerce_e2e.test.ts, 15 cases. Updated two stale UI assertions and added unauthenticated FREE fallback assertion to existing cache test; no product copy edited.
58. **Focused result:** Phase13F 15/15 PASS.
59. **Full relevant regression:** 27 files selected; 26 passed, 1 failed; 497/498 tests passed. Sole failure: historical Phase12.5 foundation test expects removed slogan `Banyak akun.`. All Phase13F/E/E.1/E.2/C/B/A.2 tests in the run pass. Older unrelated Phase12 Electron suites were not run or changed. No claim that all repository tests pass.
60. **TypeScript/build:** server typecheck PASS; public typecheck+production build PASS; Desktop renderer typecheck PASS; Electron build PASS. Admin is static HTML, no separate TS/build target; one inline JavaScript block parses successfully, Admin UI tests pass. Generated build outputs refreshed, not deployed.
61. **Production source modified:** only web/server/src/routes/admin.routes.ts (omit hash from revoke/restore response). Tests modified: phase13a2_desktop_auth_ui.test.ts, phase13a2_desktop_cache.test.ts, phase13e1_home_ui.test.tsx. Added: phase13f_commerce_e2e.test.ts and this report.
62. **Untouched scope:** no business config, schema, price/Founder rule, device rule, marketing asset/copy/layout, Desktop implementation, external integration, production data or real stock modified. Temporary test roots used for older local-store/cache tests.
63. **External dependencies:** configure real listing URLs/stock, verify each price and 2-device mapping, assign cutover operator; then separately authorize/perform real purchase smoke test. No automated payment/order/coupon/webhook integration.
64. **Assessment:** COMPLETE — INTERNAL COMMERCE VERIFIED, LIVE TOKOTELEGRAM SMOKE TEST PENDING EXTERNAL CONFIGURATION. Known historical wording regression is disclosed, not counted as a commerce blocker or represented as a green full suite.

## Explicit closure flags

```text
INTERNAL COMMERCE END-TO-END: PASS
INVENTORY: PASS
ALLOCATION: PASS
PORTAL CLAIM: PASS
CLAIM STARTS SUBSCRIPTION CLOCK: NO
DESKTOP FIRST START STARTS CLOCK: YES
MONTHLY CALENDAR EXPIRY: PASS
YEARLY CALENDAR EXPIRY: PASS
LIFETIME expires_at: NULL
PUBLIC PRO DEVICE LIMIT: 2
DEVICE CAPACITY ENFORCEMENT: PASS
DEVICE REPLACEMENT: PASS
AUTHORITATIVE DENIAL OVERRIDES CACHE: YES
FOUNDER PRICING 0–99: PASS
FOUNDER CLOSE AT 100: PASS
FOUNDER PERMANENT CLOSURE: PASS
FOUNDER SOURCE: MANUAL_RECONCILIATION
FOUNDER AUTO PAYMENT SYNC: NO
PURCHASE #100/#101 POLICY: DOCUMENTED
PUBLIC PRICING: PASS
YEARLY HERO: YES
SOCIAL PROOF: HIDDEN
TOKOTELEGRAM API: NOT IMPLEMENTED
TOKOTELEGRAM WEBHOOK: NOT IMPLEMENTED
ORDER TABLE: NOT IMPLEMENTED
PAYMENT TABLE: NOT IMPLEMENTED
COUPON SYNC: NOT IMPLEMENTED
REAL TOKOTELEGRAM CTA: NOT RUN — URL NOT CONFIGURED
REAL PURCHASE SMOKE TEST: NOT RUN
DATABASE INVARIANTS: PASS (isolated test fixtures)
CRITICAL COMMERCE DEFECTS: 0 found
HIGH COMMERCE DEFECTS: 0 found
PHASE 13E REGRESSION: PASS
PHASE 13E.1 REGRESSION: PASS
PHASE 13E.2 REGRESSION: PASS
PHASE 13C REGRESSION: PASS
PHASE 13B REGRESSION: PASS
PHASE 13A.2 REGRESSION: PASS
FULL RELEVANT REGRESSION: 26/27 files; 497/498 tests PASS; 1 known Phase12.5 wording failure
PRODUCTION CUSTOMER DATA USED: NO
REAL SELLABLE LICENSE STOCK CONSUMED: NO
OUT-OF-SCOPE ARCHITECTURE MODIFIED: NO
```

## Final verdict

```text
PHASE 13F:
COMPLETE — INTERNAL COMMERCE VERIFIED,
LIVE TOKOTELEGRAM SMOKE TEST PENDING EXTERNAL CONFIGURATION
```
