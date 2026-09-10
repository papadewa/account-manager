# PHASE C — ADMIN ROUTE /admin → /atur + AUTH AUDIT-LOG HARDENING
## Implementation report

- **Date:** 2026-09-09 (UTC) · **Phase:** C (implementation) · **Status:** COMPLETE
- **No production deployment performed.** No secrets rotated, no production data touched.
- No tokens, sessions, OAuth codes, or secret values appear in this report.

---

## 1. Executive summary

- Public admin console moved from `/admin` to **`/atur`**; legacy `/admin`, `/admin/`, `/admin/<path>` return **404 JSON** with no redirect and no reference to `/atur`.
- `/api/v1/admin/*` namespace **unchanged**; Google OAuth, PKCE, session, JWT, and authorization architecture **unchanged**.
- New audit events **`ADMIN_LOGIN_SUCCESS` / `ADMIN_LOGIN_DENIED` / `ADMIN_LOGOUT`** implemented on **both** sqlite and postgres engines, best-effort (never block auth), secret-free metadata, using the existing `audit_logs` architecture.
- Dev-login form now renders only when the server reports `dev_login_enabled` (non-production); backend gates untouched.
- Targeted suites: **8 files, 140/140 PASS**; full suite: **820 passed**, 6 failed — all 6 proven **pre-existing on clean HEAD** (verified via `git stash`) in untouched `web/public` areas. Secret scan: no new findings in changed files.

---

## 2. Files changed

| File | Change |
|---|---|
| `web/server/src/app.ts` | Static mount + SPA fallback + redirect moved to `/atur`; `/admin*` → 404 via standard `AppError` handler; header regexes (`X-Robots-Tag`, admin CSP block) and SPA-exclusion lookahead updated; robots `Disallow: /atur/` |
| `web/admin/index.html` | Google `return_to=%2Fatur%2F`; dev-login shown only if `dev_login_enabled===true`; audit filter gains 3 new event options |
| `web/server/src/public/admin/index.html` | Synced copy (manual copy per established workflow; hashes match) |
| `web/server/src/routes/webAuth.routes.ts` | Optional `auditRepo` param; login-success (ADMIN only), login-denied (identifiable actor), logout audit; best-effort wrapper |
| `web/server/src/routes/auth.routes.ts` | `/google/config` adds `dev_login_enabled` (non-secret env signal) |
| `web/server/src/db/routes/postgresRoutes.ts` | Same `dev_login_enabled`; pg login/denied/logout audit; blocked-login restructured to return (not throw) inside tx so the callback can audit with actor id |
| `web/public/PRODUCTION.md`, `web/public/README.md` | Route references updated |
| `tests/` (7 files) | Route assertions moved to `/atur`; retired-path 404 tests added; sitemap/robots assertions updated; 5 new auth-audit tests |

NOT changed (per scope): `desktop/`, OAuth provider, MFA, licensing/pricing/entitlements, User Management UI, API namespace, secrets, deployment config.

---

## 3. Authoritative Admin source verification

- **Authoritative:** `web/admin/index.html`. **Served copy:** `web/server/src/public/admin/index.html`.
- **Sync mechanism:** manual copy (no build script; prior phase convention "synchronized compatibility copy"), enforced by `phase13b_admin_ui.test.ts` (`served === source`) and `phase13e2_editable_pricing.test.ts`.
- After implementation both copies share SHA256 `BD4BBA13…91D7` — **SYNC: PASS**. Documented rationale: do not hand-edit independently; edit source → copy → test verifies.

## 4. /admin dependency inventory (classification)

- PUBLIC_ADMIN_ROUTE: `app.ts` static mount/redirect/fallback (moved); admin HTML `return_to` (moved).
- ADMIN_API_NAMESPACE: `/api/v1/admin/*` mounts + all console `apiFetch("/admin/...")` calls — **kept, verified functional**.
- REGEX/ROUTING: 4 header/CSP/SPA regexes (updated); OAuth `returnTo` validator untouched (any internal path).
- ROBOTS/SITEMAP: `Disallow` line (updated); sitemap already excludes non-indexable paths (extended test).
- DOCUMENTATION: `PRODUCTION.md`, `README.md` (updated).
- TEST: 7 files (updated/extended).
- UNRELATED TEXT: audit/report markdowns mentioning `/admin` historically (left as history).

## 5–7. /atur implementation · old /admin 404 · redirects

- `GET /atur` → 301 canonical `/atur/` → 200 console (identical to previous `/admin` behavior); sub-paths served by SPA fallback; static assets load; headers identical (nonce CSP, `no-store`, `noindex`).
- `/admin`, `/admin/`, `/admin/<path>` → **404 JSON** `{success:false,error:{code:"ROUTE_NOT_FOUND"}}`, no `Location` header, body contains no `/atur` and no admin HTML (verified 19/19 live checks).
- Login `return_to=%2Fatur%2F`; logout has no fixed redirect (client-side); OAuth callback URLs untouched (API paths).

## 8. API namespace preservation — PASS

`/api/v1/admin/*` mounts, console `apiFetch` paths, and all 8 directly-affected suites (users, licenses, inventory, devices, commerce, audit, releases, settings flows via phase11/13b/13f-adjacent coverage) pass unchanged.

## 9. Header/regex changes — PASS

`/atur` receives the exact previous `/admin` treatment (CSP nonce, `no-store`, `X-Robots-Tag`, `Permissions-Policy`); `/api/v1/admin` rules untouched; public SPA lookahead excludes `atur`; unrelated routes unaffected (full public test files pass except pre-existing failures).

## 10. Robots/sitemap — PASS

`Disallow: /atur/` live; sitemap contains neither `/admin` nor `/atur` locs (test-extended).

## 11–13. Login audit logging (semantic boundary documented)

- **Boundary:** one OAuth-callback session issuance = one login. `ADMIN_LOGIN_SUCCESS` recorded **only for `role==="ADMIN"`** (portal/user logins stay quiet; also satisfies `admin_user_id NOT NULL` without anonymous rows).
- **Denied (identifiable actors only, anti-spam):** suspended/disabled callback block → `ADMIN_LOGIN_DENIED{reason}`; non-admin `/admin-token` bootstrap → `ADMIN_LOGIN_DENIED{reason:NON_ADMIN_ROLE}`. Anonymous OAuth failures (bad state/code) are NOT logged.
- **Logout:** `ADMIN_LOGOUT{target_type:WEB_SESSION}` at the revoke boundary; anonymous/no-token calls skipped.
- Metadata allowlist: `method`, `is_new_user`, `desktop_bridge`, `reason`, `role` — verified secret-free by tests asserting absence of token/code/cookie/verifier/secret substrings.

## 14. Audit-log secret safety — PASS

Existing `redactSensitiveMetadata` applies (both `AuditRepository` implementations sanitize); new metadata contains no credential material by construction; tests enforce it.

## 12 (failure safety). Best-effort convention, documented

Auth-event logs are wrapped in try/catch (sqlite) / per-call try/catch (pg): login/logout **never fail or weaken** due to audit persistence failure — consistent with the license-revoke pattern (mutate first, log after, outside the critical tx). Note: pg blocked-login path now **returns** instead of throwing inside the tx, which additionally lets the session-revocation commit (previously rolled back; fail-closed either way via authenticate-time revocation).

## 15. Dev-login hygiene — PASS

Form hidden unless `GET /api/v1/auth/google/config → data.dev_login_enabled === true` (server-derived `NODE_ENV !== "production"`). Backend `dev-session`/`mock_user` gates untouched and still fail-closed (covered by existing production-gating test).

## 16. Duplicate console sync — PASS (hashes match, sync tests green)

## 17–20. Tests

- **Targeted route tests:** `/atur` 200+shell+headers; `/admin`, `/admin/`, `/admin/random|users` 404 JSON, no `Location`, no `/atur` leak (static-hosting + integration files).
- **Authentication tests (5 new):** admin success (once, secret-free, role preserved), user-login silence, suspended denied, admin-token denied, logout logged + anonymous skipped.
- **Security negative tests:** non-admin API still 403 (existing phase11), unauth 401 (live check), dev-login hidden without flag, `/atur` headers, API namespace functional, regexes not broadened (public suites unaffected).
- **Admin page regression:** all 10 views served from `/atur` (shell-level; page-logic suites pass).

## 21–23. Global / public regression

- Full suite: **820 passed / 6 failed / 106 skipped**; all 6 failures reproduced on pristine HEAD via `git stash` (pricing-content + portal-render assertions in files/areas this phase never touched) → **pre-existing, unrelated**.
- `npm run server:typecheck`: clean. `npm run public:build`: clean (1869 modules).
- `npm run public:dev` live-curl: **not runnable in this sandbox** (loopback unreachable from tool shell for background jobs); substituted with in-process equivalent (19/19 live route checks via `tsx`, same loopback pattern the vitest suites use) + successful production build + unchanged public sources. No new console-breaking errors introduced (no public JS touched).
- Secret scan (`audit-production-security.cjs`, 450 files): findings limited to pre-existing local `.env` credential literals and `DB_URI_REVIEW` placeholders; **zero findings in any Phase C file**, zero `CONFIGURED_SECRET_MATCH`, zero private-key markers.

## 24. Protected data verification

- `git diff --name-only` contains no `Data/` or `platform.db` entries; no test in this phase writes outside `:memory:`/isolated harnesses (test-isolation guard suite passes within the full run).
- `Data/ WRITE/CONTENT: NO · FILE/PATH SET: NO · LAST-WRITE: NO · platform.db OPENED FOR WRITE: NO`.
- Note: working tree contains pre-existing modifications under `desktop/` and `web/public/src/` from earlier phases — not touched by Phase C.

## 25. Known limitations

1. Public `npm run public:dev` browser-level check substituted as described above.
2. Postgres audit paths verified statically + typecheck (no live pg in this environment); sqlite paths verified live.
3. Full-suite parallel flakiness observed (`fetch failed` in 2 files on full runs; both pass isolated and are unrelated to this phase).
4. Route obscurity remains defense-in-depth only (per audit).

## 26. Readiness for Phase D — YES

User-Management refactor is unblocked: auth baseline unchanged, audit events available for future mutation logging, no schema change made or needed.
