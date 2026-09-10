# ADMIN AUTHENTICATION & ROUTE EXPOSURE SECURITY AUDIT

- **Date:** 2026-09-09 (UTC)
- **Scope:** `web/admin/index.html`, `web/server/src` (app, routes, middleware, services, config), `web/server/deployment`, `web/public` (login/SEO/robots), `shared/api-types.ts`, `tests/` (read-only)
- **Mode:** AUDIT ONLY — no source, database, secrets, deployment, or production data modified. Secret values observed during inspection are NOT reproduced in this report.
- **Boundary respected:** `Data/`, `web/server/database/platform.db` untouched; no live logins, no brute-force, no secret rotation.

---

## 1. Executive summary

- **Admin login is Google-OAuth-only (no passwords) + short-lived Bearer JWT + HttpOnly web session.** The chain is sound: PKCE-S256, single-use encrypted OAuth state (10 min), `email_verified` enforcement, role re-read from DB per request, suspend/disable enforced at every layer.
- **Knowing `/admin` grants nothing**: all `/api/v1/admin/*` require `authenticateToken` + `requireAdmin`; unauthenticated → 401, non-admin → 403 (test-covered).
- **No dev/test bypass reaches production**: `dev-session` and `mock_user` are `NODE_ENV`/vitest gated; the visible dev-login form posts to an endpoint that refuses in production.
- **`/admin` is a shallow presentation path.** API lives under `/api/v1/admin/*` and is unaffected by an HTML-path rename. Rename `/admin` → `/atur` is **SAFE_WITH_CHANGES** (regex/robots/tests/docs touchpoints), old path should return **404** (Owner preference — agreed), security value is **DEFENSE_IN_DEPTH** (noise reduction only).
- **No security blocker for the User Management refactor.** Recommended pre-refactor hardening is small: admin-user mutation limiter, audit-filter option, DTO narrowing (already listed in the prior audit); nothing auth-related blocks it.
- Findings: 0 critical, 1 high (R1), 2 medium, 6 low.

---

## 2. Current Admin authentication architecture

**Model: mixed — Google OAuth (identity) → server web session cookie (browser) → Bearer JWT (admin console API).**

```
Admin browser → GET /admin/ (static HTML, no-store + nonce CSP)
  → "Sign In with Google" → /api/v1/web-auth/google/start?return_to=%2Fadmin%2F
  → Google OAuth (PKCE S256, state, 10-min single-use) → /google/callback
  → server upserts user (role NEVER taken from OAuth; existing role preserved)
  → HttpOnly __Host-am_session cookie + 303 redirect to return_to
  → bootstrap GET /web-auth/admin-token (DB role re-check, ADMIN only)
  → Bearer JWT in sessionStorage (am_admin_token, 7d) → /api/v1/admin/* (requireAdmin)
Logout: POST /web-auth/logout (CSRF-checked) revokes server session + clears cookie;
  admin console clears sessionStorage.
```

- No passwords exist anywhere in the system (NOT_APPLICABLE for §5 password controls).
- Desktop bridge (`/desktop/start`, loopback port + state validation) reuses the same flow; out of admin-scope but shares the hardened state service.

## 3. Login flow (traced)

1. `web/admin/index.html:2380` Google button → `google/start?return_to=%2Fadmin%2F`.
2. `webAuth.routes.ts:69` rate-limited; `GoogleWebAuthStateService.createAuthorizationRequest` validates `return_to` as internal-only (`validateInternalReturnTo`, `googleWebAuthService.ts:36-56` — blocks `//`, `\`, control chars, absolute URLs).
3. Callback `:90`: consume single-use state → exchange code+PKCE verifier → require `sub` + `email` + `email_verified===true` (`:214`).
4. Suspended/disabled users: sessions revoked + 403 (`:106-121`). New users get welcome email (non-blocking).
5. `setWebSessionCookie` (`__Host-` prefix, HttpOnly, `SameSite=lax`, `Secure` in prod, 30d absolute) + 303 to `return_to`.
6. `checkAuthSession` (`index.html:1311`): bootstrap `admin-token` via cookie → `GET /auth/me` role check → render or "Access Denied".

## 4. Session/JWT model

| Aspect | Implementation | Assessment |
|---|---|---|
| Admin API credential | JWT HS256, 7d (`JWT_EXPIRES_IN`), Bearer header | OK; secret 32+-char enforced in prod (`security.ts:10-19`) |
| Browser web session | Opaque 256-bit token, sha256-hashed at rest, 30d absolute / 7d idle, single-use CSRF rotation per `/session` call | Strong |
| Role trust | Re-read from DB on **every** request (`auth.ts:49-53`); JWT role claim ignored when DB differs | Stale-privilege-proof for demote/suspend |
| Audience/issuer | None (single-issuer internal JWT) | Acceptable; not a multi-tenant token |
| Refresh | None (web session re-issues via `/session`; admin JWT re-bootstrapped per page load via cookie) | No refresh-token surface to steal |
| Fixation | Fresh random token + CSRF secret per `issue()`; OAuth state single-use + hashed | PASS |
| Logout | Server revoke + cookie clear + `sessionStorage` clear (`logout()`, `:1303`) | PASS |

Suspend/demote invalidation: **PASS** — JWT blocked via DB status check, web sessions revoked in-transaction on suspend, future logins refused at three layers (callback, issue, desktop exchange).

## 5. Credential security — NOT_APPLICABLE (no passwords)

Password hashing/policy/reset sections do not apply: the only identity proof is Google (`email_verified` enforced). No credential logging found; error logs emit status codes/booleans only (`googleWebAuthService.ts:194-216`). The actual credential mechanisms audited instead: OAuth code+PKCE, `client_secret` server-side only, opaque session tokens.

## 6. Rate-limit / brute-force — PARTIAL

- `google/start`, `google/callback`, `desktop/start`, `logout`: shared `authRateLimit` 30 req / 15 min (default; env-tunable) — `webAuth.routes.ts:63-67`.
- Global API limiter 300 / 15 min per IP (`app.ts:338-343`).
- No account-based throttling, no lockout, no captcha. Residual risk is LOW in practice: there is **no password to guess** — the only "guessable" is the 256-bit OAuth `state` (10-min single-use) and Google-side credentials (Google's own throttling/MFA applies).
- Verdict: **PARTIAL** (adequate for OAuth-only login; add account-aware throttle only if a password factor is ever introduced).

## 7. Enumeration — POTENTIAL (LOW, post-OAuth only)

- `callbackFailureCode` allowlists failure codes into `?auth_error=` (`webAuth.routes.ts:31-47`); the public login page renders **distinct** messages for `user_suspended` ("Akun ini sedang ditangguhkan") vs generic failure (`LoginPage.tsx:13`, `PublicLanguage.tsx`).
- Impact is minimal: distinct status is revealed **only after the visitor completes Google OAuth as that identity** (self-enumeration, not third-party enumeration). No email-existence oracle, no admin-vs-user distinguisher pre-auth. No change required; noted for completeness.

## 8. Browser token storage

- Web session: `__Host-am_session` HttpOnly cookie — not JS-readable. Admin JWT: `sessionStorage` (`am_admin_token`), cleared on logout + `beforeunload` clears revealed license keys only.
- Assessment: `sessionStorage` over `localStorage` is the right call (per-tab, cleared on close). XSS-theft risk hinges on admin-console XSS posture, which is good (`textContent` rendering, nonce CSP, `script-src-attr 'none'` — see §10). Cross-tab: each tab bootstraps its own JWT via cookie — no shared-token race.

## 9. CSRF — NOT_APPLICABLE for admin API; PASS on cookie surfaces

- Admin mutations use `Authorization: Bearer` (never ambient) → CSRF N/A.
- Cookie surfaces: web-session cookie `SameSite=lax`; `POST /logout`, portal claim/device-release require `X-CSRF-Token` validated with `timingSafeEqual` (`webSessionService.ts:99-103`); `GET /web-auth/admin-token` is cookie-authenticated but read-only (mints a token, no state mutation; SOP prevents cross-site read). CSRF protection is correctly placed.

## 10. XSS impact on Admin auth — NOT_FOUND (CSP meaningfully limits)

- Users view renders via `textContent`; other views use `escapeHtml`; one LOW hygiene note carried from prior audit (`index.html:2209` releases `innerHTML` with `err.message`).
- Admin HTML headers: `no-store`, nonce-CSP (`script-src 'self' 'nonce-…'`, `script-src-attr 'none'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy` locked down (`app.ts:286-303`).
- A stored-XSS payload would still be constrained: no inline handlers (`script-src-attr 'none'`), no framing, Bearer token in `sessionStorage` readable only via script execution — which CSP + textContent rendering jointly frustrate. Verdict: current posture is proportionate; keep `textContent`-only rendering in the new sections.

## 11. Backend authorization — PASS

- Every `/api/v1/admin/*` route sits behind `authenticateToken` + `requireAdmin` (sqlite `:58-59`; postgres `postgresRoutes.ts:1263-1264`). Negative tests exist (`phase11.test.ts:153-168`: 401 unauthenticated, 403 USER).
- **Answer: NO** — knowing `/admin` (or future `/atur`) grants zero data access without an authenticated ADMIN session.

## 12. Dev/test bypass paths — NOT_FOUND in production (priority area cleared)

| Path | Gate | Production-reachable? |
|---|---|---|
| `POST /auth/dev-session` | refuses when `NODE_ENV=production` (`auth.routes.ts:191`) | NO |
| `mock_user` in `google/exchange` | requires `VITEST=true` + non-production (`:70-75`) | NO |
| Dev-login form in admin UI | **always rendered** (`checkDevAuthAvailability` shows unconditionally) but posts to the gated endpoint | UI cosmetic only (prior audit R8) |
| Seed/default admin | none found (schema has no seed; no `INSERT INTO users`, no email allowlist) | N/A |
| `mock_user`/bypass strings elsewhere | no `bypass`/`fake admin`/`debug auth` handlers found | NO |
- Misconfigured-`NODE_ENV` scenario: if production ran with `NODE_ENV=development`, `dev-session` and dev secrets activate — but `assertProductionSecurityConfig`/`validateRuntimeDatabaseConfig` fail-closed on secrets, origins, proxy, and DB engine, and weak dev secrets are refused in production. Residual: ensure Render sets `NODE_ENV=production` (already in `render.env.example:11` and Dockerfile `ENV`).

## 13. Default/seeded admin — NOT_FOUND

No default account, seeded credential, hard-coded admin email, or email-based auto-promotion exists. First admin must be created/promoted via direct DB write (consistent with the "demote only via DB" rule). No predictable-credential risk.

## 14. MFA assessment — ABSENT / RECOMMENDED (not required)

- **MFA: ABSENT** in-app. Effective second factor today: Google's own authentication (password + optional Google 2SV, device risk checks) — the app delegates credential strength to Google, which is a sound posture for a Google-only login.
- **Recommendation: OPTIONAL** — not a blocker. Consider TOTP/WebAuthn step-up later only if admin sessions become long-lived on shared machines or compliance demands it; current 7d JWT + 7d-idle web session + suspend-kill-switch is proportionate.

## 15. Login audit logging — PARTIAL

- No login/logout records: successful/failed admin logins, `admin-token` issuance, and logout are **not** written to `audit_logs` (only commerce/license/user-mutation actions are). Suspensions that block login are logged as `SUSPEND_USER` (actor + target), which partially covers the "why can't X log in" trail.
- Metadata redaction is in place for when login events are added. Recommend adding `ADMIN_LOGIN`/`ADMIN_LOGOUT`/`ADMIN_LOGIN_DENIED` (no tokens/emails beyond actor id) — DURING or POST refactor.

## 16. Auth error handling — PASS (with §7 note)

- `errorHandler` normalizes unknown errors; OAuth callback maps failures to the allowlisted `auth_error` set (no stack/SQL/secret leakage). Distinct suspended message is intentional UX, visible only to the affected identity.

## 17. Current `/admin` routing architecture (dependency map)

Serving chain: `app.ts:366-385` — candidates `[<dist>/../../admin, <cwd>/web/admin, <src>/public/admin]`, first existing wins; `/admin/index.html` 308 → `/admin/`; static with `index:false`; SPA fallback serves `index.html` with nonce injection + `no-store`.

| Dependency | Type | Detail |
|---|---|---|
| Static mount + redirect + SPA fallback | DIRECT | `app.ts:375-385` — path literal `/admin` ×3 (+regex `/^\/admin(?:\/\|$)/`) |
| Security headers (CSP nonce, no-store, robots tag) | DIRECT | regexes at `app.ts:281,286,304,319-321` match `^/admin` |
| Login/logout `return_to=%2Fadmin%2F` | INDIRECT | `index.html:2381`; any internal path valid — works unchanged under `/atur` |
| Public SPA fallback exclusion | DIRECT | `app.ts:433` negative lookahead `(?!api\|admin)` |
| robots.txt `Disallow: /admin/`, sitemap exclusion | DIRECT | `app.ts:356`; tests assert both (`phase12_5e:105-115`) |
| API prefix `/api/v1/admin/*` | NONE | independent of HTML path; no change needed or wanted |
| Google OAuth redirect URI | NONE | callback is API path, unaffected |
| Tests asserting `/admin` HTTP serving | DIRECT | `server.test.ts:303`, `phase12_5d_static_hosting:46`, `phase14b:128`, `phase12_5e:249` — must be updated |
| Docs/runbooks mentioning `/admin` | INDIRECT | `web/public/PRODUCTION.md:11,47`, `README.md:25` — update |
| Reverse proxy (Caddy example / Render) | NONE | path-agnostic reverse proxy; no `/admin` rule present |

## 18. Served-file truth

- **Authoritative: `web/admin/index.html`.** Resolution order puts `<dist>/../../admin` (= `web/admin` in any build layout) first; `web/server/src/public/admin/index.html` is a byte-identical synced copy (SHA256 match verified read-only: `80D21442…CEEB`, 126700 B both).
- A test enforces sync (`phase13e2_editable_pricing.test.ts:49-50`). **Route-change risk: the rename must update both copies** (or the sync process that produces the second) or the fallback candidate could serve stale `/admin` content.

## 19. `/admin` → `/atur` feasibility — SAFE_WITH_CHANGES

Required changes (mechanical, no auth logic touched): static mount + redirect + SPA fallback literals/regexes; the four header regexes; SPA exclusion lookahead; robots + sitemap handling; Google button `return_to` (optional — `/admin/` would 404 post-change, so update to `%2Fatur%2F`); the duplicate admin copy; the 5+ serving tests; docs. API paths, OAuth, CSP semantics, cookies (path `/`, no route coupling — §8 unaffected), and `X-CSRF-Token` flows need zero changes.

## 20. Security value of rename — DEFENSE_IN_DEPTH

- Reduces commodity `/admin` probing, scanner noise, and log clutter. Does not stop targeted discovery (HTML/JS, sitemap, headers, docs all reveal paths by design).
- Must never be presented as access control. Real controls (OAuth, requireAdmin, session security, rate limits, audit) are unchanged and remain the entire security story.

## 21. Old `/admin` behavior — 404 (Option B, per Owner preference — agreed)

- **Recommend B (`/admin` → 404/Not Found).** A redirect (A) advertises `/atur` to every scanner that tries the old path, negating the noise-reduction benefit; a generic page (C) adds maintenance surface.
- Safety: no legitimate client depends on `/admin` except the renamed console itself (single `return_to` updated in the same change) and tests (updated in the same change). Operational note: keep a short-lived internal note of the change for support; bookmarks to `/admin` will 404 with the standard JSON `ROUTE_NOT_FOUND`.

## 22. Route discoverability (honest assessment)

Hidable: scanner noise (404 on the cliché path), robots-listed path (update `Disallow`), casual guessing.
Not hidable (and should not be): route in served HTML/JS bundle, `return_to` parameter, response headers/CSP, sitemap shape, docs/runbooks, support runbooks, browser history. Treat `/atur` as **unlisted, not secret**.

## 23. Source maps / bundles — PASS

- Public bundle: `sourcemap: false` (`web/public/vite.config.ts:21`). Admin console is dependency-free inline script (no build, no map to leak). No bundle exposes secrets; only route strings (unavoidable, non-sensitive).

## 24. Cache/security headers — PASS (route-agnostic after regex update)

Admin HTML + API: `no-store`; HSTS in production; `X-Frame-Options: DENY`; `nosniff`; `Referrer-Policy: same-origin`; admin nonce-CSP. Changing the path requires moving the same header rules to the new regex — no new header design needed.

## 25. Threat model (admin auth)

1. **Credential guessing** — no password exists; OAuth state 256-bit/10-min/single-use. Residual: negligible.
2. **Stolen Google account** — Google 2SV/device checks (external) + `email_verified` + suspend kill-switch. Residual: support-process misuse; document recovery runbook.
3. **Stolen JWT/web session** — 7d JWT, 30d/7d-idle session, HttpOnly+Lax+Secure cookie, Bearer never in URL. Residual: XSS-theft (mitigated §10) — keep textContent-only rendering.
4. **XSS** — controls §10. Residual: LOW hygiene item R7-prior.
5. **CSRF** — N/A admin API; cookie surfaces CSRF-checked. Residual: none.
6. **Direct API access** — requireAdmin + DB role re-read; tests cover 401/403. Residual: none.
7. **Privilege escalation** — demote blocked uniformly; promote admin-only + audited (sqlite). Residual: pg audit gap (prior R2).
8. **Dev-login exposure** — gated endpoints; misconfig guarded by fail-closed asserts. Residual: cosmetic form display.
9. **Secret compromise** — 32+-char prod enforcement, redacted audit metadata. Residual: rotate out-of-band if suspected (no in-app rotation — fine).
10. **Route discovery** — rename reduces noise only. Residual: accept.
11. **Session reuse after suspend/demote** — killed immediately at 3+ layers. Residual: none.
12. **Social engineering** — welcome emails + support flows could be abused; `SEND_TEST_EMAIL`/reveal actions are audited. Residual: runbook + audit review.

## 26. Risk register

### R-A1 — No login/logout audit events
- **Severity:** LOW · **Status:** CONFIRMED · **Location:** `webAuth.routes.ts` (callback/session/logout/admin-token — no `auditRepo.log`)
- **Impact:** cannot answer "who logged in / failed when" from audit trail.
- **Scenario:** compromised admin session investigated — no login event to anchor timeline.
- **Current mitigation:** suspend/promote actions logged; server access logs exist outside app.
- **Recommended:** add `ADMIN_LOGIN`, `ADMIN_LOGOUT`, `ADMIN_LOGIN_DENIED` (actor id only, no tokens). **Priority:** POST-IMPLEMENTATION.

### R-A2 — Dev-login form rendered in production UI (cosmetic)
- **Severity:** LOW · **Status:** CONFIRMED · **Location:** `web/admin/index.html:1350-1357` (prior R8)
- **Recommended:** gate display on non-production config signal. **Priority:** DURING route change (touching the same file region anyway — no, file not touched; do opportunistically with any future admin HTML edit).

### R-A3 — Login rate limit is shared, not account-aware
- **Severity:** LOW · **Status:** CONFIRMED · **Location:** `webAuth.routes.ts:63-67`, `app.ts:338-343`
- **Impact:** 30/15min per IP on OAuth start/callback; no per-account throttle. Acceptable without passwords.
- **Recommended:** no change unless password factor added. **Priority:** NONE (document).

### R-A4 — Suspended-status oracle via distinct login message
- **Severity:** LOW · **Status:** POTENTIAL · **Location:** `webAuth callbackFailureCode` + `LoginPage`
- **Impact:** self-enumeration only (requires completing Google OAuth as the identity). **Priority:** NONE.

### R-A5 — Duplicate admin console copies can desync on rename
- **Severity:** MEDIUM · **Status:** POTENTIAL · **Location:** `web/admin/index.html` vs `web/server/src/public/admin/index.html` (currently identical, sync test-guarded)
- **Impact:** stale `/admin` console served from fallback candidate after rename.
- **Recommended:** update both in the same change; consider single-sourcing. **Priority:** DURING route change.

### R-A6 — Serving/tests/docs hardcoded to `/admin`
- **Severity:** LOW · **Status:** CONFIRMED · **Location:** §17 table
- **Impact:** rename without updating = broken console, failing tests, stale docs — availability/integrity, not auth.
- **Recommended:** checklist-driven rename (§19). **Priority:** DURING route change.

## 27. Recommended security baseline (minimum, justified)

1. Keep Google-OAuth-only + DB role re-read + suspend kill-switch (already present — the core).
2. Keep Bearer-only admin API + cookie+CSRF on web surfaces (present).
3. Keep `no-store` + nonce CSP on admin HTML (present; carry to new path).
4. Add login/logout audit events (R-A1, cheap, high forensic value).
5. Add dedicated admin-user mutation limiter (prior R4).
6. Gate dev-login display (R-A2) whenever admin HTML is next touched.
7. `/atur` as defense-in-depth only (this audit's route decision).
8. MFA: OPTIONAL — revisit if threat model changes (shared machines, compliance).

## 28. Regression surface

- **Auth:** admin Google login → `/admin/` landing, logout (+cookie clear), JWT bootstrap, session expiry/idle, user + portal login, desktop bridge, suspend-blocks-login, restore-allows-login.
- **Admin pages:** all 10 views incl. user management, audit log, releases, settings.
- **Routing:** new `/atur` serving + headers, old `/admin` 404 JSON, static assets, API unchanged, login/logout redirects, robots/sitemap updates.
- **Security:** requireAdmin 401/403 matrix, rate limits, CSP nonce present, no-store everywhere admin, CSRF on cookie POSTs, XSS-safe rendering, audit rows.
- **Public:** home/features/pricing/download/login/account + ID/EN strings + SEO tags intact.

---

## DECISION OUTPUT

- **ADMIN ROUTE:** CHANGE_TO_/atur (SAFE_WITH_CHANGES; API untouched)
- **OLD /admin:** 404 (Option B — no redirect, per Owner preference; agreed)
- **ROUTE SECURITY VALUE:** DEFENSE_IN_DEPTH
- **ADMIN LOGIN SECURITY:** ACCEPTABLE_WITH_HARDENING (hardening = login audit events only; core is strong)
- **MFA:** ABSENT / OPTIONAL
- **HARDENING BEFORE USER-MANAGEMENT REFACTOR:** NO (no auth blocker; proceed with R1/R2 from prior audit)
