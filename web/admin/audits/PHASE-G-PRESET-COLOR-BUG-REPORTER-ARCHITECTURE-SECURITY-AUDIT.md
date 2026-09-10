# PHASE G — COLOR-CODED PRESET TABS + BUG REPORTER
## Architecture & Security Audit (AUDIT ONLY — no implementation)

- **Date:** 2026-09-09 (UTC) · **Mode:** READ/INSPECT/REPORT ONLY
- **No source, test, database, or production modification performed.**
- Baseline preserved: 837 passed / 106 skipped / 0 failed. No commit/push/deploy. No version bump.

---

## 1. Executive summary

- **Feature A (preset color) is low-risk and migration-free.** Presets live in the portable JSON store (`Data/database/workspace-db.json`), whose parser is tolerant of missing/extra fields. An optional `color` token field is backward/forward compatible. Runtime tabs are main-process memory (`Map<tabId, {view, state}>`) rebuilt per `preset:open`; snapshot metadata (`presetId/presetName/presetColor`) fits `TabState` naturally. Recommended: **token enum (8 tokens), snapshot semantics (Option B), close-by-`presetId` IPC, thin accent stripe + tooltip.**
- **Feature B (bug reporter) has a direct in-repo precedent: the feedback system** (`POST /api/v1/feedback`, `feedbacks` table 009, admin moderation UI, 5/hour/IP limiter). Bug reports should follow the same layering with stricter hardening: **authenticated-preferred + restricted anonymous fallback**, server-derived identity, whitelisted sanitized diagnostics (≤8 KB), fixed category/status enums, `013_bug_reports` (sqlite) + `005_bug_reports.sql` (postgres), TEXT diagnostics on both engines, admin UI in textContent-only rendering, audited status mutations.
- **Migration correction:** the task brief guessed `005` for the new migration — `005` is taken on sqlite (`005_web_auth_security`). Correct numbers: sqlite **`013_bug_reports`**, postgres **`005_bug_reports.sql`**. `platform.db` stays frozen; tests use isolated `:memory:` DBs.
- Findings: 0 critical, 1 high (H1: stored-XSS risk if admin renders bug content with innerHTML — prevented by mandated textContent pattern), 3 medium, 6 low. **IMPLEMENTATION READY: YES** (as phased roadmap H–L).

---

## 2. Current Preset architecture

- **Types (duplicated, both must be extended):** `desktop/electron/store.ts:44` (`Preset {id,name,items,createdAt,updatedAt}`, `PresetItem {id?,preset_id,group_id,account_id,url?}`) and `desktop/src/types/index.ts:36` (same shape). Any `color` addition touches both.
- **Persistence:** `store.createPreset(name, items, {maxPresets})` (`store.ts:528`) validates membership integrity (group exists, account exists, account∈group), dedupes by tuple key, writes whole JSON atomically. `updatePreset(id, {name?, items?})` (`:588`) same validation. `deletePreset` is metadata-only (profiles untouched). `validateAndParseDb` (`:102`) coerces missing `presets` → `[]` and backfills item ids — **tolerant reader: unknown `color` field passes through untouched; missing `color` needs no repair.**
- **Backup/restore** (`backup/index.ts:17-256`) serializes `presets` wholesale with skip/replace/new strategies — a `color` field rides along with zero backup changes.
- **Entitlement:** FREE `max_presets: 1`, PRO unlimited (`store.ts:610`, `App.tsx:269-278`); `preset:open` blocks locked presets (`main.ts:2193`). Color is representation of an existing preset → §9 recommendation: no separate gate.
- **Renderer:** `App.tsx:86-93` store wrappers over `window.api.preset*`; preset list view (`:2675+`), create/edit modal (`:4754+`), `launchPreset` (`:1201`) → `presetOpen(id, bounds)` with locked/empty guards.

## 3. Current Tab architecture

- **State:** `TabState` (`main.ts:164`: id/accountId/profileId/groupId/url/title/favicon/isLoading/canGoBack/canGoForward/zoomPercent/lastActiveAt/isSleeping?) in `tabs: Map<tabId,{view,state}>` (`:179`). **Runtime-only: nothing persists across restart** (rebuilt via `preset:open`/manual open). Renderer mirror type `Tab` (`App.tsx:141`, lacks zoom/sleep fields — already lossy, precedent for runtime-only extras).
- **Flow:** `preset:open` (`main.ts:2183`) → entitlement check → per-item `createTab(account, group, bounds, url?, activate)` (`:774`) → `tabs.set` (`:896`) → `wireTabEvents` (`:898`) → `showTab` → `tabs:updated` → renderer `setTabs` → tab bar (`App.tsx:2835`) + context menu (`:2885`: Reload/Duplicate/Pin/Sleep/Open-externally/Close/Close-others).
- **Close:** `closeTab` (`:1215`) mute/stop/detach/`about:blank`/destroy + active-tab replacement. `closeOthers` (`:1264`) same loop. IPC: `tabs:close`, `tabs:closeOthers` with `tab_`-prefix validation (`:1710-1717`); preload exposes minimal invoke wrappers (`preload.ts:53-67`, mirrored in `preload.cjs`).
- **Restart:** tabs vanish; presets persist. Snapshot metadata therefore never needs migration or persistence — it dies with the tab, which is exactly the desired semantics.

## 4. Preset color storage options

- **No migration required (either option).** JSON store has no schema enforcement; old records omit `color` (reader-tolerant), new records with `color` are ignored by old code paths. `Data/` untouched.
- Recommended: `color?: PresetColorToken` (optional, omitted = default). `createPreset(name, items)` signature should gain an optional trailing param or accept it via `updatePreset` patch (patch path already exists — prefer extending `updatePreset` patch type + create options, no signature break for existing callers).

## 5. Tab snapshot behavior — recommend Option B (SNAPSHOT)

- Tabs are created once per `preset:open` with copied account/group data; there is **no live link** back to the preset today (renaming a preset does not retitle open tabs — same staleness class). Snapshot is consistent with existing architecture.
- Stale-metadata risk is bounded and self-healing: snapshot lives only in main-process memory; app restart clears it. Deleted preset → tabs keep last-known `presetName` for display; close-by-id still works via `presetId`.
- Recommend `TabState` gains optional `presetId?: string; presetName?: string; presetColor?: PresetColorToken` set **only** on the `preset:open` path (manual `tabs:create` leaves them undefined).

## 6. Color-token recommendation — OPTION B (token enum)

- `type PresetColorToken = "violet"|"emerald"|"cyan"|"amber"|"rose"|"blue"|"pink"|"gold"` in `desktop/src/types/index.ts` + main-side duplicate (mirror existing duplication) or a shared desktop-only constants module.
- Why not hex: validation becomes an allowlist check (one line, both IPC handler and store), rendering is a fixed token→CSS map (theme-safe, no contrast surprises), malformed data collapses to default instead of injecting arbitrary CSS, future palette changes stay centralized. Hex strings would need regex validation, sanitization at render, and theme testing per value.
- Validation point: `preset:create`/`preset:update` handlers (`main.ts:2155-2170`) reject unknown tokens (consistent with existing `typeof` guards); store coerces unknown persisted values to default on read.

## 7. Context-menu design — close by `presetId`

- New IPC `tabs:closeByPreset(presetId)` validating `pst_` prefix (matches `tab_` convention), implemented as a `closeTab` loop over `t.state.presetId === presetId`, then renderer menu item "Tutup Semua Tab dari Preset Ini" (translations ID/EN/ZH in `lib/translations.ts`, mirroring `duplicateTab` entries at `:68,226,384`).
- Placement: after "Close other tabs" with a divider; disabled/hidden when the source tab has no `presetId` (manual tabs). Current tab included (it matches by id too). Active-tab replacement reuses `closeTab` semantics (last remaining tab → first of the rest). Multiple openings of the same preset share `presetId` → all close (correct per spec). Tabs from deleted presets still match (snapshot survives deletion). Manual tabs to the same site/account never match (no `presetId`).

## 8. Preset entitlement impact

Color is **representation, not capacity** → same availability as the preset itself (FREE users color their 1 preset; PRO unlimited). No new `limits` field, no `evaluateResourceEntitlement` change, no paywall UX. Creating a separate color entitlement would contradict the existing capacity-only model.

## 9. Tab visual design (minimal)

- Insertion point: tab pill (`App.tsx:2842`), which already composes Pin/favicon/title/group/spinner/sleep-badge. Add either (a) 3px left inner stripe (`borderLeft: 3px solid <tokenCss>`) or (b) 8px dot before favicon. Recommend **(b) dot + `title` tooltip** as lowest-risk (zero layout shift; stripe changes pill metrics at narrow widths).
- Token→CSS map lives in renderer (e.g. `presetColorStyles: Record<Token,{dot,stripe}>`); unknown/missing token → no indicator (graceful). Dark-theme safe: reuse muted jewel tones consistent with gold-luxury theme. Sleeping tabs keep indicator (dimmed with `opacity-70` like favicon).

## 10. Tooltip safety

Source: runtime `state.presetName` snapshot, rendered via React text (`title={...}` — attribute, auto-escaped). Long names truncate via existing `max-w/truncate` pill CSS; duplicates harmless (display-only; identity is `presetId`); deleted preset → last-known name shown (acceptable, documented).

## 11. Current Desktop auth/API model

- `ApiClient` (`services/apiClient.ts`): `Bearer ${token}` JWT (in-memory + persisted via `authService.saveSessionToDisk`), `X-Device-Id` (DPAPI-derived installation-scoped ID, `deviceIdentityService.ts`: Electron `safeStorage` encrypt/decrypt), `X-App-Version` from `app.getVersion()`, 8s `AbortController` timeout, typed `ApiClientError` (http/transport/protocol).
- Login: system-browser loopback OAuth bridge (`authService.ts:220+`, state anti-CSRF check at `:231`, 2-min timeout) → `apiClient.setToken` → `fetchCurrentUser` → disk persist; dev-login helper exists (`loginDevSession`).
- **Backend CAN derive `user_id` from authenticated requests: YES** (`authenticateToken` + DB role re-read, Phase B verified). **Device association: PARTIAL** — `X-Device-Id` is client-asserted; server trusts it for rate-limit keys and feedback attribution but authoritative device checks go through the `devices` table (licensed flows). Bug reports must treat the header as a hint, validated against registered devices where the user is authenticated.

## 12. Bug submission auth model — recommend C (auth-preferred + restricted anonymous)

- **A (auth-only)** loses crash-before-login/startup-failure/login-failure reports — the most valuable diagnostics.
- **B (anonymous-only)** discards the JWT identity the app already holds and invites spam.
- **C (recommended):** attach Bearer when a session exists (server derives `user_id`, ignores any client-sent id); accept anonymous otherwise under strict safeguards (§18 + §13 + §16). This mirrors the existing `feedback.routes.ts` precedent (optional `(req as any).user`, per-IP/device 5/hour limiter).

## 13. Identity authority

- `user_id`: server-derived from JWT only; request-body `user_id` ignored (reject unknown fields or strip). Anonymous → NULL (FK `ON DELETE SET NULL`, like `feedbacks.user_id`).
- `device_id` column: populated **only** when the header matches a device registered to the authenticated user; otherwise NULL. Raw header value may be echoed back in the response for client correlation but never trusted for identity.
- Contact email: anonymous-only optional field, validated format, max 254 chars, explicitly unverified (never used for auth/notifications without verification flow, which is out of scope).

## 14. Diagnostic threat model

| Data | Verdict |
|---|---|
| app_version, platform (`win32`), arch (`x64`), os release (e.g. `10.0.19045`), total/free RAM **bucketed** (e.g. 8/16/32 GB bands), tab/group/account/preset **counts**, error code (`last_error_code` from allowlist), timestamp, main/renderer context flag, feature context (view name, e.g. `browser`) | ALLOWED |
| Sanitized stack (rules §15), executable-relative log tail (last 20 lines, sanitized) | SANITIZE (allow post-sanitizer) |
| Cookies, session/JWT/OAuth tokens+codes, PKCE verifier, license keys/ciphertexts, passwords, localStorage/sessionStorage values, history, full URLs + query strings, form/clipboard content, profile contents, absolute paths, Windows username, env vars, raw stacks | FORBIDDEN |

Rationale: counts/versions reproduce environment; buckets avoid fingerprinting precision; everything credential- or content-bearing is excludable with zero diagnostic loss for triage.

## 15. Sanitization/redaction

Sanitize at **capture time in main** (never trust renderer to redact): replace `C:\Users\<name>` → `<user>`, drop query strings/fragment from URLs (keep hostname+path allowlist: `accountmanager.my.id` only), redact `/Bearer\s+\S+/`, `/token["']?\s*[:=]\s*["']?[\w.-]+/`, license-key pattern `AM-[A-Z]+(-[A-Z0-9]+)+`, truncate stack to 40 frames / 4 KB, collapse repeats. Reuse the backend `redactSensitiveMetadata` philosophy (key-pattern based) in a new desktop `diagnosticsSanitizer` module; unit-test with fixtures containing planted secrets.

## 16. Error-buffer recommendation — BOUNDED (both processes)

Main: ring buffer 50 entries `{t, code, ctx, msg}` (sanitized at push); renderer: 30 entries, forwarded to main via a single `diagnostics:pushError` IPC on report assembly (not streamed). Retention: process lifetime only (no disk persistence — avoids protected-`Data/` writes and stale PII). Memory: <100 KB worst case. No unbounded logging anywhere.

## 17. User transparency — REQUIRED

Modal shows: category/title/description/contact fields + **expandable "Diagnostik yang disertakan" preview** (rendered key/value list, non-editable) + checkbox "Sertakan ringkasan diagnostik" (default ON; unchecking sends counts/version only — still useful). Copy must state credentials/tokens/license keys are never included (short disclosure, not a legal policy).

## 18. Payload limits

Keep global `express.json({limit:"1mb"})` (app.ts:335). Route-level contract: title ≤200, description ≤3000 (as proposed — appropriate: matches feedback's 1000-comment pattern scaled for bug detail), contact ≤254, `diagnostics` object ≤8 KB serialized (reject larger with `DIAGNOSTICS_TOO_LARGE`), `admin_notes` ≤2000 (mirrors `release_note ≤500` precedent, scaled), unknown top-level fields rejected, `status`/`admin_notes`/`user_id` in POST body rejected (create forces `status='NEW'` server-side, like `FeedbackRepository.create` forces `'NEW'`).

## 19. Rate limiting

Reuse `createRateLimiter` (not the feedback-local ad-hoc limiter): authenticated `10/hour` keyed by user id; anonymous `5/hour` keyed by IP (feedback precedent); both under the global 300/15min. Rationale: legitimate reporters rarely file >2/hour; tighter anonymous budget bounds spam cost; per-user (not IP) keys survive NAT. Env-tunable window/max like `WEB_AUTH_*`/`PORTAL_*` limiters.

## 20. Category/status model

- Category CHECK `('BUG','CRASH','AUTH','PERFORMANCE','OTHER')` — sufficient; no explosion (anything finer belongs in title/tags later).
- Status CHECK `('NEW','IN_PROGRESS','RESOLVED','CLOSED')`: NEW = triage queue; IN_PROGRESS = acknowledged/working; RESOLVED = fix shipped or wont-fix-with-note; CLOSED = verified/archived. Desktop can never set status (create forces NEW; PATCH is admin-only). No delete endpoint initially (§28).

## 21. Database schema recommendation

- SQLite next number is **013** (`013_bug_reports`; 001–012 taken). Postgres SQL-file next is **005** (`005_bug_reports.sql`, hash-versioned loader).
- Table `bug_reports`: `id TEXT PRIMARY KEY` (`bug_` + uuid16, feedback convention), `user_id TEXT REFERENCES users(id) ON DELETE SET NULL`, `device_id TEXT` (validated-or-null, no FK — device rows churn), `category TEXT CHECK`, `title TEXT ≤200`, `description TEXT ≤3000`, `contact_email TEXT ≤254`, `app_version TEXT ≤50`, `platform TEXT ≤50`, `os_info TEXT ≤200`, `diagnostic_data TEXT` (JSON string, ≤8KB enforced in route), `status TEXT DEFAULT 'NEW' CHECK(...)`, `admin_notes TEXT ≤2000`, `created_at/updated_at INTEGER`. Indexes: `(status, created_at DESC)`, `(user_id)`, `(created_at DESC)`.
- No FK to devices (avoids coupling to device lifecycle); no `ON DELETE CASCADE` on user (reports outlive accounts, admin value).

## 22. PostgreSQL JSONB/TEXT decision — B (both TEXT)

Repo precedent is TEXT JSON strings on both engines (`audit_logs.metadata TEXT`; no JSONB column anywhere in the codebase). Diagnostics are write-once/read-whole (no server-side JSON querying needed). TEXT keeps one repository implementation shape, zero PG/sqlite divergence, trivial parity tests. Revisit JSONB only if admin-side JSON filtering becomes a proven need.

## 23. SQLite/test strategy

`platform.db` frozen — never migrated/written. Tests use `:memory:` + `runMigrations` (established harness, isolation guard enforced). New `BugReportRepository` tests follow `phase13b_inventory`-style repo tests; route tests follow `phase11` app-level pattern; PG paths typechecked + mirrored (NOT_RUN live, same as Phase D convention).

## 24. Backend repository/API design

Mirror feedback layering exactly: `BugReportRepository` (create/list/get/updateStatus+notes in one explicit `updateAdminFields(id, {status?, admin_notes?})` — preferred over bare `updateStatus` so status+notes change atomically with one audit event), `bug.routes.ts` (public POST, mounted like `/feedback` without auth middleware but reading `(req as any).user` when a valid Bearer is present — requires route to run `authenticateToken` in **optional** mode: new `optionalAuthenticateToken` middleware that populates `req.user` on valid token and continues anonymously otherwise), admin routes inside existing admin routers (sqlite `admin.routes.ts` + pg `postgresRoutes.ts` admin section, inheriting `requireAdmin`).

## 25. Public endpoint validation (`POST /api/v1/bugs`)

Category allowlist; title 1–200; description 1–3000; contact optional email-regex ≤254; diagnostics optional object ≤8KB with **allowlisted keys only** (unknown keys → 400); `app_version`/`platform` string ≤50 (informational; authoritative version cross-check is desktop-side); reject `status`, `admin_notes`, `user_id`, `device_id` if present (400 `FORBIDDEN_FIELD`); force `status='NEW'`; response `201 {id, message}` only (no echo of stored payload, feedback convention).

## 26. Admin API authorization

`GET /api/v1/admin/bugs` (search/status/category/pagination like `listAll` conventions, limit clamp 1–100), `GET /:id`, `PATCH /:id` (status allowlist + notes ≤2000) — all inside existing admin routers (authorization inherited, no new auth). Apply `userMutationLimiter`-class limiter (30/min/admin). Audit `BUG_REPORT_STATUS_CHANGED` / `BUG_REPORT_ADMIN_NOTES_UPDATED` with actor/target/old/new (no diagnostic payload, no description).

## 27. Admin XSS analysis — PASS (conditional on pattern)

Current console renders user content via `textContent`/`appendTextCell` with `escapeHtml` for interpolated HTML (Phase A/D findings). Bug fields (title/description/email/os/diagnostics/stack/notes) are attacker-controlled → new Bugs UI **must** use the same textContent-only construction; any `innerHTML` template for these fields recreates H1. Add a source-assertion test (`not.toMatch(innerHTML)` scoped to the bugs view) mirroring `phase13b_admin_ui` style.

## 28. Bug status/notes audit logging — REQUIRED

Events `BUG_REPORT_STATUS_CHANGED`, `BUG_REPORT_ADMIN_NOTES_UPDATED` (consistent with `UPDATE_FEEDBACK`, `SUSPEND_USER` naming); metadata `{bug_id, old_status, new_status, actor}` / `{bug_id, notes_updated: true}`; secret-free by construction; visible via existing audit filter (add the two options — same one-line change as Phase D R6).

## 29. App-version source

Canonical: root `package.json` `version` (`1.0.0`) read at runtime via `app.getVersion()` (already plumbed as `apiClient.defaultAppVersion` and `X-App-Version` header, `apiClient.ts:89-98`). Bug payload must use `app.getVersion()` at submit time — never a hardcoded string, never renderer-provided version. Future bump flows automatically.

## 30. Offline behavior — Option A (fail + retry)

No new persistent queue (minimal complexity; no protected-`Data/` writes; no differential-sync semantics to maintain). Submit button fails with `NETWORK_UNAVAILABLE` message + retry affordance. Rationale: bug reports are non-critical, user-initiated, and reproducible; queueing creates retention/privacy liabilities (stale diagnostics on disk).

## 31. Retention recommendation

Retain closed/resolved reports indefinitely initially (support + audit value; tiny rows), closable but not deletable (no DELETE endpoint). Revisit time-boxed retention only if volume or privacy review demands it. No auto-purge to design now.

## 32. Privacy copy (product, not legal)

"Report ini menyertakan: versi aplikasi, platform, jumlah tab/akun, dan kode error terakhir. Tidak disertakan: password, token login, kunci lisensi, isi browser, atau riwayat Anda. Email bersifat opsional dan hanya dipakai untuk tindak lanjut." (EN mirror in translations.)

## 33. IPC security — PASS (with prescribed surface)

Three new invokes, all validated main-side: `presetColor:set(id, token)` (token allowlist, `pst_` id check), `tabs:closeByPreset(presetId)`, `bugReport:submit(payload)` (main assembles diagnostics — renderer sends only user fields; renderer can never request paths/env/memory), `diagnostics:getSummary()` (returns pre-sanitized summary for preview). Preload additions mirror existing one-line wrappers; no `nodeIntegration` change; `contextIsolation` intact. Renderer-supplied color/presetId re-validated in handler (never trust the bridge).

## 34. API client security — PASS (with rules)

New `submitBugReport(fields, diagnostics)` method on `ApiClient` reusing `fetchWithTimeout` (8s abort, Bearer auto-attach, typed errors). Rules: never log `Authorization` header or full payload (log status code + report id only); timeout error surfaces as retryable; offline maps to `NETWORK_UNAVAILABLE` (no queue).

## 35. Admin source-sync impact

New Bugs view goes into authoritative `web/admin/index.html` (new `view-bugs` section + nav item + audit-filter options), then manual copy to the synced copy (established workflow, hash-verified, sync tests extended with a bugs-view assertion). No architecture change.

## 36. Migration/deploy order

**Migration first, then backend** (or atomically in one deploy): code must never boot against a missing `bug_reports` table. SQLite migrations run at startup (`runMigrations`) so shipping code+migration together is safe; PG SQL-file migrations must be applied before the new backend serves traffic (verify via existing migration-version check pattern). Rollback-safe: new table is additive, old code ignores it.

## 37. Versioning — MINOR → 1.1.0 candidate

New backward-compatible functionality (user-facing features, no breaking API change) = MINOR per semver and the checkpoint's own rule. Candidate **1.1.0** (consistent with owner expectation). **No files modified** (deferred to final integration: root `package.json` + `health.routes.ts:17` literal + admin footer label + desktop version literals, then health-output + regression verification).

## 38. Release/build impact

Desktop portable rebuild (preset color + reporter UI + IPC), backend deploy (+migrations), admin console (ships inside backend static), public website unaffected, `application_versions` row only if a desktop binary ships (release-publisher flow), updater metadata only if distribution scope includes it.

## 39. Regression surface

Desktop: groups/accounts/tabs/popup-auth/presets/open/close/sessions/entitlement/API-auth/crash-overlay. Admin: `/atur`, 404, auth, users, licenses, inventory, devices, commerce, audit, reviews, releases, settings (+new bugs view). Public: home/features/pricing/download/ID/EN. Backend: auth/licensing/claim/activation/devices/commerce/backup/migrations/users. Security: secrets/XSS/IDOR/auth/IPC/Data-isolation.

## 40. Risk register

- **G-H1 — Stored XSS via bug-report content in admin console.** MEDIUM, POTENTIAL (`web/admin/index.html` future bugs view). Scenario: attacker files report with `<img onerror>` title; admin opens Bugs view; script runs in `/atur` origin with admin session. Mitigation: textContent-only rendering + source-assertion test + CSP `script-src-attr 'none'` (already present). Priority: during K.
- **G-M1 — Spam/abuse of anonymous reports.** MEDIUM, POTENTIAL. Mitigation: 5/hour/IP + 10/hour/user limiters, 8KB cap, no auto-response emails. Priority: during I.
- **G-M2 — Diagnostic over-collection (PII/secret leak).** MEDIUM, POTENTIAL. Mitigation: whitelist + capture-time sanitizer + unit fixtures with planted secrets + non-editable preview. Priority: during J.
- **G-M3 — user_id/device_id spoofing.** MEDIUM, POTENTIAL. Mitigation: server-derived identity, ignore client ids, validate device. Priority: during I.
- **G-L1 — Preset color arbitrary-CSS injection.** LOW, POTENTIAL. Mitigation: token allowlist (kill class entirely).
- **G-L2 — Close-all-by-preset closes wrong tabs.** LOW, POTENTIAL. Mitigation: `presetId` identity only + tests (deleted preset, manual tabs, multi-open).
- **G-L3 — Snapshot confusion after color change.** LOW, POTENTIAL. Mitigation: documented snapshot semantics + tooltip shows snapshot name.
- **G-L4 — Migration-number collision (sqlite 013 / pg 005).** LOW, POTENTIAL. Mitigation: verify numbering at implementation time; additive-only table.
- **G-L5 — Anonymous reports lose triage context.** LOW, POTENTIAL. Mitigation: contact-optional + validated-device hint column.
- **G-L6 — Offline report loss.** LOW, POTENTIAL (accepted trade-off). Mitigation: explicit retry affordance, no silent drop.

## 41. Recommended implementation roadmap

- **PHASE H — Preset color (desktop-only, no migration).** Goal: token field, snapshot metadata, stripe/dot, tooltip, close-by-preset, preset modal color picker. Files: `desktop/electron/store.ts`, `desktop/src/types/index.ts`, `desktop/electron/main.ts` (createTab signature + `preset:open` + new IPC), `preload.ts`+`preload.cjs`, `App.tsx` (bar/menu/modal/translations). Tests: store unit (old records colorless-safe), IPC validation (bad token/id), grouping/close semantics, entitlement unchanged. Gate: full desktop suites green, no `Data/` migration.
- **PHASE I — Bug backend + migrations.** Goal: `013_bug_reports` + `005_bug_reports.sql`, repository, public POST, admin GET/PATCH, limiters, audit events, filter options. Tests: validation matrix, auth matrix, audit rows, secret-free metadata, pg typecheck. Gate: sqlite live green, no schema drift.
- **PHASE J — Desktop reporter.** Goal: sidebar entry, crash-overlay button, modal with preview+consent, main-side sanitizer + ring buffer, `submitBugReport`. Tests: sanitizer fixtures, IPC validation, offline path, no secret logging. Gate: unit + IPC tests, Data/ untouched.
- **PHASE K — Admin bugs UI.** Goal: Bugs view (list/detail/status/notes), textContent-only, sync copy, audit-filter options. Tests: source assertions, XSS-pattern test, sync test. Gate: admin suites green.
- **PHASE L — Integrated security + regression.** Full suite 0-fail, secret scan, live route/matrix checks, Data/platform.db verification.
- **FINAL INTEGRATION:** version bump (1.1.0 candidate) per checkpoint rules, builds, regression, single commit, push, migration-aware deploy.

## 42. Owner decisions required

1. Confirm submission model C (auth-preferred + rate-limited anonymous fallback) vs auth-only (loses pre-login crash reports).
2. Confirm diagnostics opt-out checkbox (default ON) vs mandatory inclusion.
3. Confirm no-delete retention (retain closed reports) vs time-boxed purge.
4. Confirm deterministic default color (hash-of-id → palette) vs fixed default for all new presets.

## 43. Known limitations

- No live runtime exercised (audit-only by rule); all behavior claims are code-traced.
- PG paths assessed statically (standing project constraint).
- Palette/UX wording (stripe vs dot, Indonesian copy) needs owner eyeball in Phase H.

## 44. Final audit status

Preset model/tab flow/open-flow traced · persistence compatibility assessed (no migration) · snapshot recommended · token recommended · close-by-id defined · auth/device traced (YES/PARTIAL) · submission model recommended (C) · identity authority defined · threat model + whitelist + sanitizer + buffer defined · limits/rate-limits/categories/status defined · schema + 013/005 + TEXT+TEXT recommended · repo/API design mapped · validation matrix defined · admin auth/XSS/audit addressed · version source + 1.1.0 candidate · offline/retention/IPC/deploy-order defined · surface + risks + roadmap complete · **zero modifications made**.
