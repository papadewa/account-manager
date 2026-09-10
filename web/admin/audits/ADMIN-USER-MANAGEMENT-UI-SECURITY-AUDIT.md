# ADMIN USER MANAGEMENT — UI SEPARATION + SECURITY AUDIT

- **Date:** 2026-09-09 (UTC)
- **Scope:** `web/admin/index.html` (User Management view) + `web/server/src` (admin routes, auth, repositories, services) + `shared/api-types.ts` + `tests/phase11.test.ts` (read-only)
- **Mode:** AUDIT ONLY — no source, database, or production data modified
- **Boundary respected:** `Data/`, `web/server/database/platform.db` untouched; no live promote/suspend executed

---

## 1. Executive summary

- Current display is **MIXED**: one table renders ADMIN and USER rows together; `role` is a display column only.
- Backend authorization is **server-enforced and sound**: `authenticateToken` + `requireAdmin` on the whole admin router (sqlite `admin.routes.ts:58-59`, postgres `postgresRoutes.ts:1263-1264`), role re-read from DB per request (`middleware/auth.ts:49-53`).
- No privilege-escalation path for non-admins was found. Demote-via-API is blocked for **everyone** (`ADMIN_ROLE_PROTECTED`).
- The real risks are **operational, not access-control**: any admin can **suspend themselves** and **suspend fellow admins** (backend has no self/other-admin guard); there is **no single "protected admin" identity** in code — "Admin dilindungi" is a uniform label applied to every ADMIN row.
- Secondary findings: postgres `PATCH /users/:id/role` and `PATCH /users/:id/status` skip audit logging (sqlite logs promote/suspend/restore); admin user mutations have no dedicated rate limiter; UI audit-log filter omits `PROMOTE_USER_TO_ADMIN`; one reflected-XSS-adjacent `innerHTML` in the releases error path; `limit`/`offset` lack numeric validation.
- **UI refactor is safe to proceed** (no backend security fix is a hard blocker), provided the mitigations in §20 are applied. Recommended UI model: **TWO_SECTIONS** (two tables, one page, shared search/status) with frontend grouping and zero API changes.

---

## 2. Current architecture (traced end-to-end)

```
web/admin/index.html  loadUsers() (:1427)
  → apiFetch GET /api/v1/admin/users?search=&status=   (Bearer am_admin_token, :1430)
  → sqlite: admin.routes.ts:174  |  postgres: postgresRoutes.ts:1532
  → router.use(authenticateToken) → router.use(requireAdmin)   (:58-59 / :1263-64)
  → UserRepository.listAll({search,status,role,limit,offset})  (sqlite :135-177 / pg :137-181)
  → SELECT * FROM users ... ORDER BY created_at DESC LIMIT ? OFFSET ?
  → { users: UserEntity[], total } → UI table render (:1439-1462)
```

- Mutations: `PATCH /admin/users/:id/role` (:232 sqlite / :1632 pg), `POST /admin/users/:id/suspend` (:259 / :1573), `POST /admin/users/:id/restore` (:294 / :1603). Postgres additionally exposes `PATCH /users/:id/status` (:1555, no sqlite equivalent).
- Suspend runs in a DB transaction: `updateStatus(SUSPENDED)` + `webSessionRepo.revokeAllForUser` + `auditRepo.log(SUSPEND_USER)` (sqlite :266-281; pg :1578-1593).
- JWT role is **not trusted**: `authenticateToken` re-reads `role`/`status` from DB every request (`auth.ts:37-54`); suspended users get 403 even with a live JWT (:42-48), and web sessions self-revoke on suspend (`webSessionService.ts:80-87`).
- Admin bearer itself is minted only from a server-owned web session with DB role re-check (`webAuth.routes.ts:207-218` — "callers can never request or promote their own role").

## 3. Why Admin/User are mixed (root cause)

**Root cause: backend returns all roles by default and the frontend never groups by role.**

Evidence:

1. `userRepo.listAll` applies a `role` filter only if the query param is present (sqlite :149-152; pg :152-155). The UI never sends it: `loadUsers()` builds `?search=&status=` only (`index.html:1430`).
2. `role` is rendered as a plain text cell (`appendTextCell(row, u.role)`, :1445) — display-only, no grouping/sorting/count logic anywhere in the file.
3. Search/status architecture assumes one collection (`user-search` + `user-status-filter`, :1428-1429); there is no pagination UI at all (backend defaults `limit 50`, no offset controls).
4. No deliberate "mixed" design comment exists; it is the default outcome of an unfiltered list endpoint plus a single-table render — not an explicit product decision.

## 4. Current UI/UX findings

- **Hierarchy/density:** 6 columns (User | Role | Status | Registered | Last Login | Actions), adequate spacing (14px/18px padding), sticky header; fine for <50 rows.
- **Scanability:** POOR for the stated goal — admins are interleaved with users by `created_at DESC`; no counts ("3 admins / 120 users"), no visual grouping, role shown as unstyled text (not a badge, unlike status-less feedback badges elsewhere).
- **Action placement:** Suspend/Restore + "Jadikan Admin" sit side-by-side in `.user-actions` (min-width 190px). Promote has a `confirm()` dialog (:1466); Suspend/Restore also use `confirm()` (:1482, :1489). Accidental-click risk is **moderate**: destructive-adjacent buttons share one row with no disabled state except the protected label.
- **Protected Admin visibility:** every ADMIN row shows `Admin dilindungi` badge (:1455-1460) with tooltip "hanya dapat dicabut langsung melalui database" — accurate.
- **Empty state:** plain "No users found." — no per-role empty states (none exist yet).
- **Search/filter:** live `input` event re-fetches on every keystroke (:2345) with no debounce — chatty but harmless at this scale.
- **Responsive:** ≤1100px tables scroll horizontally (`min-width:720px`); ≤760px stacks toolbar. Two-section layout will inherit this safely.
- **Accessibility:** actions are real `<button>`s with click handlers; no focus trap; modals are `confirm()`/`alert()` natives; acceptable, no regression risk from grouping.

### Recommended separation model: **TWO_SECTIONS (Option A)**

One page, one shared toolbar, two tables: **Admin Accounts** then **User Accounts**.

Why A over B/C/D:

- **B (tabs)** hides admins behind a click — worse for "easier-to-scan" and invites stale-tab confusion with live search.
- **C (independent tables/components)** duplicates toolbar/fetch logic in a 2388-line single-file console for no benefit.
- **D (grouped single table)** keeps action-row adjacency between the last admin and first user — preserves the exact accidental-click adjacency the Owner wants gone.
- A keeps one fetch, one search box, one status filter (no API/pagination changes), adds per-section counts + per-section empty states, and lets the Admin section use a visually distinct container (badge + protected label already exist). Minimal diff, maximal clarity.

## 5. Authentication/authorization findings — PASS

- `GET /admin/users`, `GET /users/:id`, role/suspend/restore: all behind `authenticateToken` + `requireAdmin` (both engines). **Non-admin direct API access: BLOCKED** (403 `FORBIDDEN`), verified by middleware code and negative test in `apiFetch` (:1179-1190) plus `checkAuthSession` role gate (:1336-1340).
- Stale-role safety: role/status re-read from DB per request; a demoted/suspended admin's existing JWT fails closed (401/403).
- `dev-session` minting is non-production only (`auth.routes.ts:191`); `mock_user` exchange requires vitest+non-production (`:70-75`). No privilege path there.
- One note: `GET /api/v1/auth/google/config` always renders the dev-login section (`checkDevAuthAvailability` shows it unconditionally, :1350-1357) — cosmetic; the endpoint itself still refuses in production.

## 6. Privilege escalation — NOT_FOUND (backend-enforced)

- Only `role: "ADMIN"` is accepted; anything else (including `"USER"` demote) → 403 `ADMIN_ROLE_PROTECTED` (sqlite :238-240; pg :1637-1639). Covered by test `phase11.test.ts:209-229`.
- `requireAdmin` runs before the handler, so a USER cannot promote self or others even with a crafted body. No `role` mass-assignment elsewhere (updateRole is called only from this handler; `upsertGoogleUser` never touches role for existing users).
- **Severity: no finding.** No change needed.

## 7. Protected Admin / self-lockout — PARTIAL (operational gap, no single protected identity)

- **"Admin dilindungi" is UI label + uniform backend rule, not a per-account guard.** No code identifies a specific protected admin (no seed, no env allowlist, no `is_protected` column — schema has only `role`/`status`). Effect: **no admin can be demoted via API at all** — backend-enforced, but coarse.
- **Self-suspend: POSSIBLE.** `POST /users/:id/suspend` has no `target !== actor` check (sqlite :259-292; pg :1573-1601). An admin can suspend themselves → JWT 403 + web sessions revoked → self-lockout (recoverable only by another admin or direct DB write; single-admin deployment = full lockout).
- **Suspend fellow admin: POSSIBLE.** No role check on suspend/restore targets — only demote is blocked. An admin can suspend every other admin.
- **Self-demote: BLOCKED** (as side effect of the uniform demote block).
- `PATCH /users/:id/status` (postgres only, :1555) additionally allows setting `DISABLED` with **no audit log and no guards at all**.

## 8. Suspend/unsuspend — PASS with notes

- Authz: admin-only. Target validation: 404 `USER_NOT_FOUND` before mutation. Transactions used (sqlite :266; pg :1578).
- Session invalidation: **immediate** — `revokeAllForUser` in-transaction + `authenticateToken` DB status check + `WebSessionService.authenticate` self-revoke on suspend (:80-87). JWTs are short-circuit blocked without waiting for expiry.
- Future login: blocked at `upsertGoogleUser` callback path (`webAuth.routes.ts:112-119` revoke + 403) and at `sessionService.issue` (:39-40) and desktop exchange (`auth.routes.ts:154-162`).
- Un-suspend: status → ACTIVE, no session resurrection (correct — user must log in again). No data/license deletion (test-verified, `phase11.test.ts:231-284`).
- Gap: suspend/resume of an ADMIN target is allowed (see §7); rejected demote attempts are not audit-logged.

## 9. IDOR — NOT_FOUND for non-admins; admin-on-admin gap noted

- `GET /api/v1/users/:id` enforces owner-or-admin (`users.routes.ts:17`). Admin user endpoints (`/admin/users/:id*`) intentionally lack ownership checks — correct, since the caller must be admin.
- Changing another user's ID cannot escalate a non-admin (requireAdmin runs first). **IDOR: NOT_FOUND.**
- Residual: any admin ID is a valid target for suspend/restore/status including other admins and self (§7) — an authorization-policy gap, not an IDOR bug.

## 10. CSRF — NOT_APPLICABLE (admin API); web-session CSRF present where needed

- Admin console calls carry `Authorization: Bearer` (`apiHeaders`, :1167-1172) — not browser-carried credentials → CSRF N/A for promote/suspend/restore. `allowedHeaders` includes `X-CSRF-Token` but admin mutations don't require it — fine, since no cookie auth is used on these routes.
- Cookie-session surfaces (`/web-auth/*`, portal claim/device release) use `SameSite=lax`, `httpOnly`, `secure` in production (`webSessionAuth.ts:22-29`) + `X-CSRF-Token` validation on logout/claim/release. **CSRF: NOT_APPLICABLE to admin user-management; PASS on cookie surfaces.**

## 11. XSS — NOT_FOUND (one LOW hygiene note)

- `loadUsers` renders identity via `textContent` (:1442-1444) and generic cells via `appendTextCell` (`textContent`, :1195-1201). No `innerHTML` with user data in the users view (empty state is a static string).
- Other views consistently use `escapeHtml` (inventory :1616-1640, promotions :1838-1851, commerce :1766, feedback status :2054).
- Note (LOW, POTENTIAL): releases error path interpolates `err.message` into `innerHTML` (`:2209`). `err.message` originates from fetch/network errors, not stored user data; exploitability is negligible but the pattern should not be copied into the new sections.

## 12. DTO/data exposure — POTENTIAL (LOW)

- `GET /admin/users` and `GET /admin/users/:id` return full `UserEntity`: `id, provider, provider_user_id, email, display_name, avatar_url, role, status, created_at, updated_at, last_login_at`.
- Classification: `email/display_name/role/status/timestamps` — NECESSARY (columns the UI renders). `id/avatar_url` — OPTIONAL, harmless. **`provider_user_id` (Google `sub`)** — SHOULD_NOT_BE_EXPOSED to the list view: it is a stable cross-service identifier with no UI use; its presence widens correlation/enumeration value of a leaked admin session. No passwords/hashes/tokens/OAuth secrets exist in this table, so nothing SENSITIVE leaks today.
- License DTO hygiene is good (`safeAdminLicenseDto` strips hash/ciphertext, `licenseCredentialDto.ts:3-17`).

## 13. Cache/HTTP security — PASS

- `Cache-Control: no-store` is set for `/api/v1/...admin...` and related API prefixes (`app.ts:319-321`), for `/admin` pages + CSP (`:286-303`), and for admin HTML serving (`:380`). License generate/reveal also set `no-store` (+`Pragma: no-cache` on reveal). No shared-cache risk for user-management responses under the current same-origin deployment.

## 14. Audit logging — PARTIAL

| Action | sqlite | postgres | UI filter option |
|---|---|---|---|
| PROMOTE_USER_TO_ADMIN | ✅ logged (:244-250) | ❌ **not logged** (:1632-1644) | ❌ missing from `audit-action-filter` (:779-800) |
| SUSPEND_USER | ✅ (:270-280) | ✅ (:1582-1592) | ✅ |
| RESTORE_USER | ✅ (:304-313) | ✅ (:1611-1621) | ✅ (filter value `RESTORE_USER`) |
| Rejected demote (`ADMIN_ROLE_PROTECTED`) | ❌ not logged | ❌ not logged | n/a |
| `PATCH status` (pg only) | n/a | ❌ not logged (:1555-1571) | n/a |
- Metadata is secret-redacted (`redact.ts`) and includes actor/target/emails — format is good.

## 15. Rate limit — PARTIAL

- Global limiter 300 req / 15 min per IP (`app.ts:338-343`) covers all admin user endpoints.
- No dedicated mutation limiter on list/suspend/restore/role (sqlite: none; pg: `mutationLimiter` applied to commerce/inventory/license-generate but **not** to any `/users` route — :1532-1644 bare). Rapid repeated suspend/promote or search-enumeration by a compromised admin token is only throttled by the generous global bucket. Acceptable for v1 scale; add a 30/min admin-user mutation limiter for parity during refactor.

## 16. Search/query safety — PASS (LOW hardening notes)

- Both engines use parameterized queries (sqlite `?`, pg `$n`) — **no SQL injection** (sqlite :145-157; pg :148-160).
- Notes: LIKE wildcards `%`/`_` in search are not escaped (over-matching only, no injection); no max search length server-side (UI sends raw input); `limit`/`offset` via `parseInt` without NaN/range clamp — `?limit=abc` yields `NaN`, which throws inside better-sqlite3 → generic 500 via `errorHandler` (no leak, but noisy). Recommend `Math.min(Math.max(...))` clamp like inventory routes use (`admin.routes.ts:390-391`).

## 17. Error handling — PASS

- `errorHandler` never leaks stacks/SQL paths; unknown errors → generic `INTERNAL_SERVER_ERROR` (`errorHandler.ts:15-38`). Admin user errors use coded `AppError`s (`USER_NOT_FOUND`, `ADMIN_ROLE_PROTECTED`, `USER_SUSPENDED`). User-facing messages are clear (confirm dialogs state consequences, e.g. promote dialog notes DB-only demote).

## 18. Action UX safety classification (for future UI)

- **LOW-RISK:** Restore (reversible, confirm ok as today).
- **SENSITIVE:** Suspend (immediate session kill; keep `confirm()`; add explicit self/other-admin warning text once guards land).
- **HIGH-IMPACT:** Jadikan Admin / Promote (irreversible via UI by design; keep `confirm()` with the DB-only-demote note; place away from Suspend — separation into sections already achieves this).
- Recommendation: direct buttons stay; no stronger (typed) confirmation needed; protected rows show disabled `Admin dilindungi` badge (existing pattern, keep).

## 19. Separation security impact

- **No API separation needed.** One safe list API + frontend grouping is sufficient and preferred: the `role` query param already exists for future use, but client-side grouping of the single response avoids pagination/count skew between sections and keeps the diff minimal.
- UI separation must never be treated as authorization — backend already authoritative; the refactor must not move any role/status decision into the frontend. No new security assumptions introduced by TWO_SECTIONS.

## 20. Risk register

### R1 — Self-suspend / suspend-fellow-admin possible (no backend guard)
- **ID:** R1 · **Severity:** HIGH · **Status:** CONFIRMED · **Location:** `web/server/src/routes/admin.routes.ts:259-292`; `postgresRoutes.ts:1573-1601,1555-1571`
- **Evidence:** no `target.id !== req.user.id` and no target-role check on suspend/restore/status; demote is the only guarded operation.
- **Impact:** admin locks themselves out (JWT 403 + sessions revoked); single-admin deployment requires direct DB recovery. Suspending all fellow admins = full admin lockout.
- **Scenario:** tired admin searches own email, clicks Suspend, confirms — immediately logged out with no in-UI recovery.
- **Mitigation:** backend reject self-suspend (403 `CANNOT_SUSPEND_SELF`) + reject suspending `role=ADMIN` targets except via explicit `?confirm=` or second factor; UI disables Suspend on own row and other-admin rows with tooltip. **Priority:** BEFORE UI REFACTOR.

### R2 — Postgres role/status changes skip audit log
- **ID:** R2 · **Severity:** MEDIUM · **Status:** CONFIRMED · **Location:** `postgresRoutes.ts:1555-1571` (status, no log), `:1632-1644` (role, no log)
- **Impact:** promote actions invisible in audit trail on postgres runtime — the production engine.
- **Mitigation:** mirror sqlite `PROMOTE_USER_TO_ADMIN` log + add `ADMIN_STATUS_CHANGED` log to `PATCH status`; add `PROMOTE_USER_TO_ADMIN` to UI audit filter. **Priority:** BEFORE UI REFACTOR (one-line-class change, test-covered).

### R3 — `provider_user_id` (Google sub) exposed in admin list DTO
- **ID:** R3 · **Severity:** LOW · **Status:** POTENTIAL · **Location:** `userRepository.listAll` `SELECT *` + `admin.routes.ts:174-193`
- **Impact:** stable cross-service identifier shipped to every list call with no UI use.
- **Mitigation:** project list DTO to rendered columns only (drop `provider_user_id`, keep rest). **Priority:** DURING UI REFACTOR.

### R4 — No dedicated rate limit on admin user mutations
- **ID:** R4 · **Severity:** LOW · **Status:** CONFIRMED (as missing control; no exploit observed) · **Location:** admin `/users*` routes both engines
- **Mitigation:** apply existing `createRateLimiter` pattern (30/min/key=admin id) to suspend/restore/role. **Priority:** DURING UI REFACTOR.

### R5 — Unbounded `limit`/`offset`, unescaped LIKE wildcards
- **ID:** R5 · **Severity:** LOW · **Status:** POTENTIAL · **Location:** `userRepository.listAll` both engines; route parsing `admin.routes.ts:181-182`
- **Mitigation:** clamp `limit 1..100`, `offset ≥ 0`, cap search length (e.g. 200, as inventory does `:418`), escape `%_\\` in LIKE. **Priority:** DURING UI REFACTOR.

### R6 — Audit filter omits PROMOTE_USER_TO_ADMIN
- **ID:** R6 · **Severity:** LOW · **Status:** CONFIRMED · **Location:** `web/admin/index.html:779-800`
- **Mitigation:** add option value `PROMOTE_USER_TO_ADMIN`. **Priority:** DURING UI REFACTOR.

### R7 — `innerHTML` with `err.message` in releases error path (hygiene)
- **ID:** R7 · **Severity:** LOW · **Status:** POTENTIAL · **Location:** `index.html:2209`
- **Mitigation:** use `textContent` row like users view; do not copy pattern into new sections. **Priority:** DURING UI REFACTOR.

### R8 — Dev-login section rendered unconditionally
- **ID:** R8 · **Severity:** LOW · **Status:** CONFIRMED (cosmetic) · **Location:** `index.html:1350-1357`
- **Impact:** shows a dead dev-login form in production (endpoint still refuses). Confuses operators; zero auth impact.
- **Mitigation:** gate display on `is_configured===false`/non-production flag. **Priority:** POST-IMPLEMENTATION (or opportunistically).

## 21. Mitigation plan

### IMMEDIATE SECURITY FIXES (pre-refactor, backend-only, small)
1. (R1) Reject self-suspend + suspend of `ADMIN` targets (sqlite + postgres, incl. pg `PATCH status`); add tests in `tests/phase11.test.ts` style.
2. (R2) Add missing audit logs (pg role promote + pg status change) and `PROMOTE_USER_TO_ADMIN` audit-filter option.

### BEFORE UI REFACTOR
3. Decide the single-admin recovery runbook (document DB restore procedure; no code).
4. Freeze contract: `GET /admin/users` shape unchanged; frontend grouping only.

### DURING UI REFACTOR
5. TWO_SECTIONS layout (§22); shared search + status filter; per-section counts + empty states; keep `confirm()` flows and protected badge.
6. (R3) Narrow list DTO (drop `provider_user_id`).
7. (R4) Mutation rate limiter 30/min on user admin mutations.
8. (R5) Clamp `limit/offset`, cap + escape search.
9. (R6) Audit filter option; (R7) `textContent` error rows.

### POST-IMPLEMENTATION VERIFICATION
10. Regression matrix (§23) green on sqlite + postgres paths; re-run `phase11` user-management tests plus new guard tests; verify no-store headers and audit rows for promote/suspend/restore; (R8) dev-login gating.

## 22. Recommended implementation plan (next phase only — NOT executed)

- **Backend (only if R1/R2/R4/R5 accepted):** `admin.routes.ts` (suspend/role guards, audit), `postgresRoutes.ts` (same + status endpoint), `userRepository` (both engines: clamp/escape), no schema change (`role`/`status` columns suffice; no `is_protected` needed unless Owner wants a named protected account).
- **Frontend (`web/admin/index.html` only):** split `#view-users` table into `Admin Accounts` + `User Accounts` sections sharing `#user-search`/`#user-status-filter`; group `json.data.users` by `role` client-side; add counts; disable Suspend on self/admin rows (after backend guards); add audit-filter option. Note: `web/server/src/public/admin/index.html` is a second copy of the console — verify which file is served/deployed and patch consistently (see §24 Q1).
- **Tests:** extend `tests/phase11.test.ts` (self-suspend 403, suspend-admin 403, pg audit rows); add UI-structure test in `tests/phase13b_admin_ui.test.ts` style if that file covers admin HTML.
- **Regression:** §23 matrix; deploy same-origin; confirm CSP nonce injection still applies to the single `<script>` block.

## 23. Regression surface

- **Admin:** login (Google + admin-token bootstrap + dev-session non-prod), Overview, Users, Licenses (+generate/reveal), Inventory, Devices, Commerce (+founder/pricing/promos), Audit Log, Feedbacks, Releases, Settings.
- **User Management:** user list, admin list, search, status filter, refresh, promote, demote-reject (403 `ADMIN_ROLE_PROTECTED`), suspend, restore, protected label, registered/last-login display, audit rows for each mutation.
- **Security:** requireAdmin on all `/admin/*`, Bearer-only mutations, no-store on admin/API, DTO filtering, textContent rendering, rate limits, error-code stability (`USER_NOT_FOUND`, `ADMIN_ROLE_PROTECTED`, `FORBIDDEN`).
- **Backend:** `UserRepository.listAll` param handling both engines, role/status updates, `revokeAllForUser` on suspend, `upsertGoogleUser` role preservation.

## 24. Remaining decisions for Owner

1. **Deploy source of truth:** `web/admin/index.html` vs `web/server/src/public/admin/index.html` (duplicate console found during audit) — which file ships? Refactor must patch the served copy (or both with a sync note).
2. **Admin-suspend-admin policy:** hard-block in backend, or allow with stronger confirmation? (Audit recommends hard-block for suspend-self, explicit confirm for suspend-other-admin.)
3. **Named protected admin:** keep uniform "no demote via API for anyone" or introduce a specific protected account (e.g. `PROTECTED_ADMIN_EMAIL`)? Latter needs schema/config + tests.
4. **Search semantics:** GLOBAL shared search across both sections (recommended) vs per-section boxes? Shared is simpler and matches current single-fetch flow.
5. **DTO narrowing:** approve dropping `provider_user_id` from admin list responses?

## 25. Final audit status

- Flow traced UI→API→auth→service→DB→DTO→render: **YES**
- Root cause of mixed display identified: **YES** (unfiltered list + display-only role column)
- Preferred UI model: **TWO_SECTIONS**
- Backend authorization inspected: **YES — PASS**
- Privilege escalation: **NOT_FOUND** · IDOR: **NOT_FOUND** · CSRF (admin API): **NOT_APPLICABLE** · XSS: **NOT_FOUND** (1 LOW hygiene note) · DTO: **POTENTIAL (LOW)**
- Cache headers: **PASS** · Search safety: **PASS** (LOW hardening) · Error handling: **PASS**
- Rate limit: **PARTIAL** · Audit logging: **PARTIAL** (pg promote/status gaps)
- Protected-admin backend enforcement (demote block): **PASS** (uniform, no named account) · Self-suspend: **FAIL** · Self-demote: **PASS** (via uniform block)
- Refactor safety: **READY (YES)** conditional on R1+R2 before/during; no schema change required.
