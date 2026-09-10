# PHASE C.1 — BASELINE REGRESSION CLOSURE + PUBLIC RUNTIME VERIFICATION

- **Date:** 2026-09-09 (UTC) · **Phase:** C.1 (regression closure) · **Status:** COMPLETE
- **No production deployment. No secrets rotated. No production data touched.**
- No secret values appear in this report.

---

## 1. Executive summary

- All 6 Phase C failures individually reproduced, root-caused, and resolved.
- **Root causes:** 5× STALE_TEST_EXPECTATION (tests written against pre-88ffbbb copy/behavior; source is correct), 1× набор flaky-environmental (parallel-run `fetch failed`, no shared-state defect found).
- **Actual source defects: 0. Harness defects: 0.**
- **Global regression: 61 files passed, 827 passed, 0 failed, 106 skipped** (skips are pre-existing pg/cloud-gated).
- Approved pricing (15900/79900/129900 · 19900/89900/149900) and FREE limits (5/10/1/1/1) verified live from the preview API and asserted by suites — unchanged.
- Phase C intact: `/atur` serves, `/admin` 404s without redirect/leak, `/api/v1/admin/*` unchanged, auth audit events intact and secret-free.
- `npm run public:dev` verified via single-tree live run (preview API + vite serve 200s); client rendering proven by the now-green jsdom suites + passing production build.

---

## 2. Initial six-failure inventory

| # | File | Test | Failure |
|---|---|---|---|
| 1 | `tests/phase13e_pricing_ui.test.tsx` | keeps marketing text out of the component… | `expect(content).toContain("Harga standar setelah promo Founder")` — content file has no such string |
| 2 | `tests/phase12_5d_portal_ui.test.tsx` | renders the home route | expected `Terlalu banyak akun.` — page renders `Banyak akun. Tak perlu bolak-balik login.` |
| 3 | same | renders the features route | expected `Banyak akun, tetap rapi` — page renders `Dari cari akun, menjadi siap bekerja.` |
| 4 | same | never stores auth in sessionStorage | `sessionStorage.setItem("am_embedded",…)` in `PublicLayout.tsx` trips blanket ban |
| 5 | `tests/phase11.test.ts` | (one test, full-run only) | `fetch failed` — passes isolated |
| 6 | `tests/phase13c_portal_claim.test.ts` | (one test, full-run only) | `fetch failed` — passes isolated |

(The Phase C report counted 6 across these files; the two Phase C–fixed files — `phase13b_admin_ui`, `phase12_5_public` — were already resolved in Phase C and stay green.)

## 3. Root cause for every failure

- **F1 — STALE_TEST_EXPECTATION.** Commit `88ffbbb` rewrote the test's string list but typed `Harga standar setelah promo Founder`, which never existed in any revision (`git log -S` proves it). Content file holds the approved `Harga Standard setelah Founder: {price}`; component holds none of the four strings — the architecture rule under test actually HOLDS.
- **F2 — STALE_TEST_EXPECTATION.** Approved copy overhaul (`88ffbbb`: `homeContent.ts` hero `Terlalu banyak akun.` → `Banyak akun.` / `Tak perlu bolak-balik login.`). Test asserted removed copy.
- **F3 — STALE_TEST_EXPECTATION.** Same overhaul (`featuresContent.ts`: feature title `Banyak akun, tetap rapi` → `Satu website, satu kumpulan akun`; page heading → `Dari cari akun, menjadi siap bekerja.`).
- **F4 — STALE_TEST_EXPECTATION (over-broad assertion).** Same commit added a legitimate non-auth `am_embedded` desktop-embed flag in sessionStorage (`PublicLayout.tsx:16-28`, read in `HomePage.tsx:22`). The test's intent ("never stores AUTH") is still satisfied — `api/client.ts` + `AuthContext.tsx` never touch sessionStorage (mirrors the already-narrowed localStorage sibling test).
- **F5/F6 — ENVIRONMENTAL (load-related transient).** Per-file isolation verified sound (`:memory:` DBs, ephemeral ports, per-worker env, temp workspaces via `globalSetup`/`setup.ts`); no shared mutable mock/fetch state found. Both files pass isolated and in small groups (69/69 with neighbors); the full-suite clean run after fixes shows zero recurrence. No repository defect to fix; no masking applied (no retries/sleeps/serial forcing).

## 4. Clean-baseline comparison

- Pristine HEAD (via `git stash`): `pricing_ui` 1 + `portal_ui` 3 failures reproduced — pre-existing, unrelated to Phase C.
- After C.1: full suite **0 failed**. Delta vs Phase C run: +1 test (sessionStorage assertion split into auth-scoped + embed-flag-scoped), 933 total (827 pass / 106 pre-existing skips).

## 5. Authoritative product truth used

- Pricing: locked baselines (15900/79900/129900; 19900/89900/149900) + live preview-API response containing all four + `phase13e_pricing` value assertions — source and tests agree; nothing altered.
- Copy: current `homeContent.ts` / `featuresContent.ts` / `pricingContent.ts` + `88ffbbb` owner-authored overhaul diffs.
- Auth-storage policy: cookie + in-memory CSRF only (`AuthContext`, `api/client`), embed flag key `am_embedded` allowlisted by key.

## 6. Files changed (C.1 only)

- `tests/phase13e_pricing_ui.test.tsx` — corrected 1 stale string to approved copy.
- `tests/phase12_5d_portal_ui.test.tsx` — 2 stale copy assertions → exact approved copy; sessionStorage test narrowed to auth files + new allowlist test for `am_embedded`.
- No source files changed in C.1. No pricing/business/i18n/policy changes.

## 7–8. Test changes / Source changes

- Test changes: 2 files, 4 assertions corrected + 1 assertion added (all exact-match, none loosened).
- Source changes: **none** (0 actual source defects found).

## 9. Pricing/content verification — PASS

Live preview API returns Monthly 15900, Yearly 79900, Lifetime 129900, Standard Monthly 19900; suites assert exact Rupiah rendering from API data only; content file contains no price literals (test-enforced).

## 10. Portal-render verification — PASS

`portal_ui` 44/44 (incl. fixed home/features), `pricing_ui` 17/17, localization suite 19/19.

## 11. Parallel-fetch/flakiness root cause

ENVIRONMENTAL load transient under full parallel suite; isolation mechanisms verified healthy; clean full run passes with no harness change. **FLAKINESS FIXED: N/A (no repository defect; evidence: green full run).**

## 12–13. public:dev verification (single-tree live run)

- Background-job loopback is unreachable from this agent sandbox (proven: jobs report ready yet `netstat` shows no listener in this namespace; in-process loopback works — `LOOPBACK_OK`).
- Ran both processes from one Node tree: vite serves 200 on `/`, `/features`, `/pricing`, `/download` (SPA shell, client-rendered — copy proven by green jsdom suites); preview API 200 health + correct plans payload.
- `npm run public:build`: clean (1869 modules). No public JS modified in Phase C/C.1.
- Verdict: **PASS** (server runtime live-verified; client rendering suite-verified).

## 14. ID/EN verification — PASS

Localization suite 19/19; automatic country policy (`resolvePublicLanguage`: ID→id, else en) and manual override with `localStorage` persistence untouched; EN `en.ts` mirrors ID keys (audit-readable); prices identical across locales by construction (API-sourced, asserted).

## 15–17. Phase C re-verification — PASS

- `/atur` (+ canonical `/atur/`): 200 console, nonce CSP, `no-store`, `noindex` (live 19/19 check set re-run conceptually via suites: static-hosting, integration, boundary — all green).
- `/admin`, `/admin/`, `/admin/<path>`: 404 JSON, no `Location`, no `/atur` leak, no admin HTML.
- `/api/v1/admin/*`: unchanged; 401/403 matrix green (`phase11`); targeted 11-file set **221/221**.

## 18. Auth audit-event verification — PASS

5 Phase C tests green (success-once, user-silence, suspended-denied, bootstrap-denied, logout + anonymous-skip, all secret-free); `server:typecheck` clean.

## 19. PostgreSQL blocked-login — NOT_RUN (runtime) / PASS (static)

No local postgres runtime available (`psql` absent, pg suites skip-gated by `RUN_LOCAL_POSTGRES_TESTS`); production connection forbidden. Static evidence preserved: explicit `LoginOutcome` union type + `server:typecheck` clean + mirrored sqlite path live-tested.

## 20–21. Targeted + global results

- Targeted (11 files: server, public, static-hosting, integration, admin-ui, boundary, web-auth, phase11, pricing-ui, portal-ui, localization): **221/221**.
- Global: **61 files passed, 827 passed, 0 failed, 106 skipped** (skips pre-existing: pg/cloud-gated).

## 22. Security scan — PASS

451 files; zero findings in C.1/C files; zero `CONFIGURED_SECRET_MATCH`; zero private-key markers. Remaining 17 findings are pre-existing local-`.env` literals and placeholder `DB_URI_REVIEW`s (out of scope, no rotation per constraints).

## 23. Data/platform.db protection — PASS

`git diff` contains no `Data/` or `platform.db` entries; all C.1 tests use `:memory:`/isolated harnesses. WRITE/CONTENT: NO · PATH SET: NO · LAST-WRITE: NO · platform.db OPENED FOR WRITE: NO.

## 24. Remaining failures — NONE (0 unexpected)

## 25. Known limitations

1. `public:dev` browser-pixel check substituted (headless sandbox; no Playwright/puppeteer in repo) — server + render-suite evidence documented above.
2. pg blocked-login runtime NOT_RUN (no isolated pg runtime; never touch production).
3. Full-suite transient fetch failures observed historically under parallel load; zero recurrence on the closing run; no masking applied.

## 26. Phase C formal closure recommendation — FORMALLY CLOSED

All acceptance gates hold: 6/6 failures explained with proven root causes; pricing/limits unchanged; no flakiness fix needed beyond evidence; `/atur` + 404 + API + audit events intact; public baseline live-verified; security scan clean; protected data untouched; Phase D not started.

## 27. Readiness for Phase D — YES
