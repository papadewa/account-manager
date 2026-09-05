# TokoTelegram operations — Phase 13E

## Authority and product catalog

TokoTelegram is the storefront, payment/QRIS, coupon, and digital-key delivery channel. Account Manager remains the sole authority for users, licenses, ownership, devices, and entitlements. There is **no payment API, webhook, order history, coupon synchronization, or automatic sales counter** between these systems.

The locked catalog lives in `web/server/src/config/productCatalog.ts`. Prices are integer Rupiah (IDR); public/admin clients read server values. No arbitrary inline price edits are provided.

| Listing / product code | Founder | Standard | Technical variant | Devices |
| --- | ---: | ---: | --- | ---: |
| PRO Monthly / PRO_MONTHLY | Rp15.900 | Rp19.900 | PRO + SUBSCRIPTION + MONTHLY | 2 |
| PRO Yearly / PRO_YEARLY | Rp79.900 | Rp89.900 | PRO + SUBSCRIPTION + YEARLY | 2 |
| PRO Lifetime / PRO_LIFETIME | Rp129.900 | Rp149.900 | PRO + LIFETIME, billing cycle null | 2 |

Yearly is Best Value. Savings compare one yearly purchase to 12 monthly purchases at the currently configured price: Founder Rp110.900 (~58.12%, displayed 58%); Standard Rp148.900 (~62.35%, displayed 62%). Lifetime is a one-time license purchase, not a promise of lifetime support or all future products. Lifetime expiry remains null after first Desktop activation.

## Launch setup

1. Create the three listings above in TokoTelegram. Use provider-neutral product codes internally, not storefront listing IDs.
2. Check Founder prices and **2-device** product copy on all listings. FREE remains free with 5 groups, 10 accounts, 1 preset, 1 tab per account, 1 device.
3. Configure HTTPS listing links in the server environment, following `web/server/COMMERCE.env.example`. Use `COMMERCE_STOREFRONT_URL` as a shared fallback, or `COMMERCE_PRO_MONTHLY_PURCHASE_URL`, `COMMERCE_PRO_YEARLY_PURCHASE_URL`, `COMMERCE_PRO_LIFETIME_PURCHASE_URL` per listing. Omit per-product variables to inherit the fallback; an explicitly empty/invalid product value disables that product CTA. Restart the server after environment changes.
4. Never place seller tokens, passwords, payment credentials, or private customer links in purchase URLs. HTTPS only, no embedded credentials. Missing or invalid links keep the price visible but disable the purchase button. No destination is invented.
5. Verify the existing TOKOTELEGRAM sales channel is ACTIVE in Admin inventory. Disabling it disables public purchase links and new batch allocation, but does not revoke issued keys or close the external storefront.
6. Confirm actual completed Founder purchases before launch. A fresh database starts open at zero; **existing sales must be reconciled before displaying launch pricing**. Do not treat an inventory/activation count as a sales count.
7. Review the pricing page and all three external listing destinations. Structured data remains conservative without Offer records.

## Inventory replenishment

1. Admin → License Inventory → generate the matching Monthly/Yearly/Lifetime batch for TOKOTELEGRAM.
2. Device limit defaults to **2**; leave it at 2 for standard storefront inventory. Overrides 1..999 remain available only for special/internal licenses. Never upload a custom-limit key to a 2-device listing accidentally.
3. Copy the one-time plaintext keys securely and manually place them into the corresponding listing's digital delivery inventory. Do not upload the same key twice. Account Manager stores only hashes/masked prefixes.
4. Generation/allocation does not mean purchase. Do not increment the Founder counter on generation, upload, allocation, claim, activation, or device check-in.
5. Separately reconcile actual successful paid purchases as below. Founder and Standard use exactly the same license variants. No Founder license type or paid price is stored on a license. ALLOCATED/ACTIVATED/RELEASED remain unchanged.

## Manual reconciliation

The single global program is limited to **100 successful paid purchases total across all three products**, not 100 per product. Source is MANUAL_RECONCILIATION. Count is operator-maintained and may lag; public pages never show exact remaining slots or a countdown.

1. Open TokoTelegram and inspect completed/successful **paid** purchases.
2. Count each completed paid purchase once, including coupon purchases. Exclude failed, cancelled, unpaid, and zero-payment events. Account Manager does not calculate coupon discounts or verify payments.
3. Admin → Commerce → Pricing & Founder Reconciliation. Review OPEN/CLOSED, count, limit, last reconciliation, and channel status.
4. Set the exact total (0..100), confirm, and save. Audit records previous count, new count, delta, operator, timestamp, source, and optional operational reason. Use non-sensitive reasons only: never customer, order, payment, token, or key data.
5. A decrease requires an operational reason and explicit confirmation. Conflicting operator updates or retried stale submissions are rejected using a revision; reload before trying again. A network-uncertain result requires reloading the authoritative count, not blind resubmission.
6. Reaching 100 requires permanent-close confirmation. A later correction downward **never reopens** the program. There is no reset/reopen button or API in Phase 13E.

Legacy Phase 11 order-session and promotion settings do not control TokoTelegram checkout, coupons, or pricing. Keep them separate from this manual operational process.

## Founder → Standard cutover

1. Confirm the actual successful paid-purchase total has reached 100.
2. Reconcile Account Manager count to 100 and confirm permanent closure.
3. Check the next public pricing API/page request shows Standard. The pricing endpoint uses `Cache-Control: no-store`; an already-open page updates on reload/navigation. Account Manager does not live-push prices into existing pages.
4. **Manually** change all TokoTelegram listing prices to Standard: Monthly Rp19.900, Yearly Rp89.900, Lifetime Rp149.900.
5. Verify all three prices and destinations, including any external coupon behavior. Account Manager never changes them automatically.
6. Record operational confirmation in the existing Founder reconciliation audit by saving count 100 with a non-sensitive note such as “All three listings verified at Standard prices.” This records operator confirmation, not independently verified payment/storefront state.

This cutover is **not atomic across the two systems**. Around purchase #100/#101, a buyer may complete payment at Founder pricing before the external listing is changed. Honor every purchase completed at the displayed Founder price before cutover. Do not revoke its license, request extra payment, or invent a backend restriction. Clamp the reconciled program count to 100; it is not a sales ledger and does not record overflow transactions.

Before launch, the operator should rehearse the cutover and assign a responsible operator/backup for timely reconciliation. No real-time guarantee is possible without a future separately authorized integration.

## Customer handoff

Pricing → choose PRO package → external TokoTelegram listing → pay → receive key → sign in to Account Manager Portal → claim key → sign in to Desktop on an allowed device → PRO.

Portal claim only binds ownership. It does not start the license, grant PRO, or consume a device. The first successful Desktop check-in starts Monthly/Yearly from server time and checks the device slot atomically. Desktop never needs to know whether the customer paid Founder or Standard pricing.

## Deployment and remaining operator decisions

Migration 008 adds Founder columns to the existing commerce_settings singleton. No new tables, payment ledger, or license schema changes. Back up the authoritative database before normal release migration; existing license/device/allocation records are unaffected.

Supply and verify the real TokoTelegram destination URLs, reconcile any pre-launch purchases, confirm listing stock/2-device mapping, and assign cutover ownership. Prices/quota/device defaults need no further decision. Hosting this Express/better-sqlite3 backend on Sites would require an architectural migration and is not part of this phase.
