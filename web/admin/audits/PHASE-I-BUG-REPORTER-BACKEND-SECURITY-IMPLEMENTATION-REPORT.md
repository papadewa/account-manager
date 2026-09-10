# Phase I — Bug Reporter backend and security foundation

Date: 2026-09-09. Repository: `C:\laragon\www\account-manager`.

## 1. Executive summary

**PHASE I: COMPLETE.** Final isolated global regression: **918 passed / 106 skipped / 0 failed**. No Desktop reporter UI, Admin Bugs UI, production migration, deployment, version bump, commit, push, or Phase J work was performed.

The shared backend service validates the same contract on SQLite and PostgreSQL. Reports use authenticated Desktop Bearer identity where supplied, or explicitly restricted anonymous failure reports. Admin changes are transactional with their audit events.

## 2. Files changed in this phase

Added:

- `web/server/src/database/013_bug_reports.ts`
- `web/server/src/db/migrations/005_bug_reports.sql`
- `web/server/src/services/bugReportValidation.ts`
- `web/server/src/services/bugReportService.ts`
- `web/server/src/repositories/bugReportRepository.ts`
- `web/server/src/db/repositories/bugReportRepository.ts`
- `web/server/src/routes/bugs.routes.ts`
- `tests/phase_i_bug_reports.test.ts`
- This report.

Modified, with narrow integration changes:

- `web/server/src/database/migrations.ts`: register 013; include the additive table in isolated rollback.
- `web/server/src/db/migrations.ts`: register and fingerprint 005 on fresh/upgrade paths; reject mismatched history.
- `web/server/src/db/licenseCredentialSchema.ts`: recognize the exact applied 005 fingerprint while preserving narrow credential/convergence migration behavior and pending-unrelated migration reporting.
- `web/server/src/app.ts`: smaller parser for Bugs paths, SQLite submission routing.
- `web/server/src/routes/admin.routes.ts`: mount authorized SQLite Admin Bugs endpoints using the existing mutation limiter.
- `web/server/src/db/routes/postgresRoutes.ts`: mount PostgreSQL submission and Admin Bugs endpoints using the existing mutation limiter.

The working tree already contained Phase C/D/H and other changes. Those are not Phase I changes. No Desktop, public site, Admin HTML, auth middleware, pricing, license policy, device policy, or historical SQL migration source was edited in this phase. Existing Desktop whitespace findings were left untouched.

## 3. Migration numbering verification

Before implementation, PostgreSQL ended at `004_schema_convergence.sql`; SQLite ended at `012_license_credential_encryption`. The audit's next numbers were correct: PG 005 and SQLite 013. There was no numbering discrepancy or overwritten migration.

## 4. PostgreSQL migration

`005_bug_reports.sql` creates only `bug_reports` and two indexes. TEXT identifiers and timezone timestamps follow the current PG schema. The initializer records `postgres_005_bug_reports_<SHA256>` under its existing advisory-lock transaction. Fresh initialization applies 001–005; an exact 004 history applies only 005; repeated initialization is a no-op; an incorrect 005 hash is rejected. Historical 001–004 were not edited.

PostgreSQL runtime: **NOT_RUN**. The local private test connection file could not be accessed in the execution sandbox; no production configuration was used as a substitute. SQL shape, generated fingerprint/history, query construction, transaction-client propagation, and narrow migration-tool compatibility were verified statically and with synthetic clients. These checks are not a real PostgreSQL execution claim.

## 5. SQLite/test migration

`013_bug_reports` uses a dedicated SQL source module and the existing `runMigrations` transaction. Fresh in-memory databases, reruns, an isolated through-012 upgrade, historical schema/data preservation, FK behavior, enum constraints, and rollback removal are tested. No migration was run against the frozen platform database.

## 6. Table schema

| Field | Storage / authority |
|---|---|
| id | TEXT primary key; server generated |
| user_id | nullable TEXT FK users(id), ON DELETE SET NULL |
| device_id | nullable TEXT association; no FK |
| category | constrained TEXT enum |
| title | required trimmed TEXT, 1–200 |
| description | required trimmed TEXT, 1–3000 |
| contact_email | nullable TEXT, at most 254 |
| app_version | nullable TEXT, at most 50 |
| platform | nullable TEXT, validated OS enum |
| os_info | nullable TEXT, at most 200 |
| diagnostic_data | nullable TEXT on both engines; canonical JSON |
| status | constrained TEXT, server create default NEW |
| admin_notes | nullable TEXT, at most 2000 |
| created_at / updated_at | server time; INTEGER epoch-ms on SQLite, TIMESTAMPTZ(3) on PG |

Indexes: `(status, created_at DESC, id DESC)` for filtered lists; `(created_at DESC, id DESC)` for default lists. No speculative user-query index. Reports remain after a user is deleted. No report deletion or automatic purge is implemented.

## 7. ID/user/device authority

IDs follow the existing short UUID convention: `bug_` plus 16 hexadecimal UUID characters. Client IDs and timestamps are rejected. `user_id` comes solely from `authenticateToken`, which resolves current user status/role through the current repository.

An `X-Device-Id` hint is never stored directly. With authenticated identity, the service looks up the existing `(user_id, device_identifier)` registration and stores its server record ID only when ownership matches and status is ACTIVE. Missing, malformed, foreign, deactivated, blocked, or anonymous hints yield NULL. This proves association to an owned active registration, not physical-device attestation. No FK is added because device registrations can be removed/released independently of report retention.

## 8. Category/status validation

Categories: BUG, CRASH, AUTH, PERFORMANCE, OTHER. Statuses: NEW, IN_PROGRESS, RESOLVED, CLOSED. POST rejects client status and forces NEW in both the service and INSERT. PATCH accepts only valid status/admin_notes. No additional state machine is invented: reopening a report is allowed.

## 9. Field limits and request contract

POST accepts only `category`, `title`, `description`, `contact_email`, `app_version`, `platform`, `os_info`, `diagnostics`, and `anonymous_reason`. Unknown/protected fields return a generic 400 without echoing their values. Title and description are required; strings are bounded before trimming. Optional fields are omitted to opt out; null is not a substitute for a structured object. Empty notes are trimmed to NULL to clear them.

Contact email is optional, unverified, syntax-checked, and bounded to 254 characters. App version accepts a bounded version string; the body takes precedence over `X-App-Version`, and neither is auth/entitlement authority. Platform accepts win32/darwin/linux. OS info accepts only bounded plain version/name characters and rejects obvious credential/path/URL patterns.

Only Bugs route namespaces receive a 32 KB JSON parser ahead of the existing global 1 MB parser. Malformed or oversized Bugs JSON produces safe 400/413 errors. No global parser or rate-limit threshold was increased.

## 10. Diagnostic schema

Diagnostics are optional; omission persists NULL. An object is required when supplied. Exact case-sensitive keys only; canonical JSON uses sorted keys, serialized server-side, and at most 8192 UTF-8 bytes.

| Allowed key | Bound / allowed values |
|---|---|
| tabCount, groupCount, accountCount, presetCount | safe integers 0–1,000,000 |
| architecture | x64, arm64, ia32 |
| memoryTotalGB, memoryFreeGB | coarse buckets 0,1,2,4,8,16,32,64,128 |
| lastErrorCode | UNKNOWN, NETWORK_UNAVAILABLE, AUTH_FAILED, OAUTH_FAILED, TOKEN_EXPIRED, STARTUP_FAILED, CRASH, TIMEOUT, INTERNAL_SERVER_ERROR |
| processContext | main, renderer, startup |
| featureContext | startup, auth, browser, groups, accounts, presets, extensions, updates, other |
| timestamp | valid canonical UTC ISO timestamp with milliseconds |
| sanitizedStack | at most 4096 UTF-8 bytes and 40 sanitized frame lines |

App version/platform/OS metadata live in their top-level fields; duplicated arbitrary nested metadata and log-tail dumps are not accepted. A valid stack line is such as `at launch (main.js:12:3)`, or `at main.js:12:3`. Only code basenames, bounded symbol names, and line/column numbers are accepted. No raw Error header/message, full URL, local absolute path, query string, function arguments, or arbitrary log line is accepted. The strict per-field caps are already tighter than the outer 8 KB ceiling; the byte ceiling is still enforced after canonical serialization.

## 11. Forbidden diagnostic keys

All keys outside the exact allowlist are rejected, including token/accessToken/refreshToken/jwt/cookie/session/password/licenseKey/authorization/oauthCode/pkceVerifier, rawStack, prototype keys, case variants, and spelling/separator variants. JSON escapes decode before this check. Allowed numeric/string fields reject nested objects and arrays. Diagnostic strings additionally reject recognizable Bearer/JWT/license/credential assignments and paths/URLs. This is defense in depth, not perfect data-loss prevention. Ordinary descriptions remain user-authored text; they are not broadly rejected for discussing passwords or tokens.

## 12. Authenticated submission

Existing Desktop Bearer middleware is used without architectural changes. User identity comes from the verified token/current DB user. Invalid, expired, suspended, or disabled identities do not silently downgrade to anonymous. Valid users get the authenticated budget even if they attach an anonymous reason. Web session cookies are not used as Desktop Bearer identity on this endpoint.

## 13. Restricted anonymous fallback

No Authorization header means anonymous processing. `anonymous_reason` is then required:

| Reason | Allowed category |
|---|---|
| LOGIN_FAILURE | AUTH |
| OAUTH_FAILURE | AUTH |
| STARTUP_FAILURE | BUG or CRASH |
| CRASH_BEFORE_AUTH | CRASH |

Anonymous owner/device are NULL. Contact email is optional and unverified. A client with unusable auth must explicitly retry without Authorization; sending a bad token never obtains trusted identity. These reason labels restrict the contract but cannot independently prove that a client actually experienced that failure. The IP limiter and global limiter remain the abuse controls. No account creation or outbound email is required.

## 14. Rate limits

Authenticated: 10 requests per 60 minutes per server-authenticated user ID. Anonymous: 5 per 60 minutes per `req.ip`. Both reuse `createRateLimiter`, count submission attempts before field validation, and return 429 with Retry-After. Rotating device headers cannot reset a budget. Forwarded addresses are honored only through the existing configured proxy trust. The global API limiter remains additive. Existing in-memory limiter storage is process-local and resets on restart; no distributed limiter was introduced.

## 15. Create endpoint

`POST /api/v1/bugs` returns 201 `{success:true,data:{id,status,created_at}}` with no-store. No diagnostic, contact, owner, device, notes, or audit payload is echoed. There is no user/public report lookup, delete endpoint, or mutation of licensing, devices, sessions, commerce, or profiles.

## 16. Repository/service architecture

One server-local validation/service contract is shared by the two storage implementations. Routes perform HTTP/auth/limiter orchestration; the service validates, resolves device association, and constructs DTOs. Repositories handle SQL, timestamp conversion, and transactional Admin mutation/audit. No new cross-application shared types or Desktop code was necessary.

## 17. Admin list endpoint

`GET /api/v1/admin/bugs`: Admin-only, default newest-first by created_at then id descending; `status` filter; limit defaults to 25 and permits 1–100; offset defaults to 0 and permits 0–1,000,000. Malformed, repeated, negative, or unknown query parameters are rejected. Returns `{reports,total}` with no-store; no arbitrary sort expression is interpolated.

## 18. Admin detail endpoint

`GET /api/v1/admin/bugs/:id`: Admin-only; missing or invalid report IDs produce safe 404. Returns report text, contact, server association IDs, app/OS metadata, parsed validated diagnostics, status/notes, and timestamps. No user/auth joins or secret credential fields are included. No HTML is generated.

## 19. Admin update endpoint

`PATCH /api/v1/admin/bugs/:id`: Admin-only; only `status` and `admin_notes`. Empty patch and unknown/protected fields are rejected. Title, description, identity, diagnostics, and create time cannot be changed. No-op updates emit no audit event and preserve update time.

## 20. Status audit logging

Actual status changes emit BUG_REPORT_STATUS_CHANGED with Admin actor, target type BUG_REPORT, report ID, old/new status, and canonical audit timestamp. Description, contact, notes, diagnostics, and tokens are not copied.

## 21. Admin-notes audit logging

Actual notes changes emit BUG_REPORT_ADMIN_NOTES_UPDATED with actor/report identity and `{changed:true}` only. Notes text and hashes are excluded from generic audit metadata.

## 22. Audit atomicity

SQLite uses one immediate transaction for read/update/audit, reusing the audit repository on the same connection. PostgreSQL locks the report row with FOR UPDATE, updates it, and passes the same transaction client to every audit insert. Errors propagate to the established transaction wrapper and roll back. SQLite rollback is verified with an audit-abort trigger. PG lock/client/error propagation is verified with a synthetic client; live PG concurrency is not claimed.

## 23. Authorization / IDOR review

All Admin Bugs routes explicitly require authenticateToken plus requireAdmin and are also mounted under the existing protected Admin router. Unauthenticated access returns 401; authenticated non-Admin access returns 403. Knowing an ID or `/atur` grants no authority. No public GET report route exists. Client owner/status/notes injection is rejected before mutation.

## 24. DTO privacy

Create: id/status/create time only. List: id/category/title/status/app_version/platform/create time/update time only, selected as explicit SQL columns. Detail: authorized report content only, without unrelated user/device objects. Diagnostics are not included in every list row. All DTO values are untrusted text/data for future UI rendering.

## 25. Error handling

Safe 400 validation, 401/403 auth, 404 missing report, 413 body size, 429 limiter, and generic 500 internal errors. Existing central error handling hides SQL, driver messages, stacks, and filesystem paths. New code does not log report bodies or Authorization values. Parser-specific errors are mapped to a fixed safe message.

## 26. XSS storage / rendering contract

Title/description/notes remain text. A synthetic script-tag report is preserved as data and returned as application/json, not server HTML. Phase K must render through textContent/React escaping and must not insert raw report content into innerHTML. No Admin UI was built or changed here.

## 27. Migration tests

PASS: SQLite fresh/through-012/rerun, table TEXT type, constraint enforcement, user FK SET NULL, historical schema/user-row preservation, rollback removal; static PG additive SQL shape, fresh/004/repeat initialization calls, exact new fingerprint, and mismatched-history rejection.

## 28. Auth create tests

PASS: server owner derivation, NEW status, UUID-style server ID, protected field rejection, trimmed content, canonical diagnostics, opt-out, version header metadata, owned-active device mapping, foreign/unregistered/deactivated/anonymous device NULL handling, invalid/expired/suspended identity rejection.

## 29. Anonymous create tests

PASS: all four restricted reasons and their category mapping; NULL owner/device; optional contact; unrestricted/mismatched fallback rejection; no silent bad-token downgrade.

## 30. Rate-limit tests

PASS: 10/hour/user, independent users, 5/hour/IP, rotating device/forwarded-header resistance with untrusted proxy, separate trusted-test IP budgets, Retry-After, additive global limiter, and reused Admin mutation budget without throttling reads.

## 31. Payload-bound tests

PASS: title 200/201, description 3000/3001, OS info 200/201, notes 2000/2001, email/version/platform validation, malformed diagnostics, unknown/forbidden keys, nested objects, invalid counts/memory/date values, raw/path/URL stack rejection, 40-frame/4 KB stack bounds, oversized diagnostic rejection, canonical payload below 8 KB, 32 KB body rejection, malformed JSON, and safe errors. Valid allowed fields cannot reach the outer 8 KB boundary because the inner caps are stricter; no claim of accepting arbitrary 8192-byte raw diagnostics is made.

## 32. Admin API tests

PASS: auth matrix, no public lookup/delete, missing ID, status-filtered newest-first pagination, limit/offset rejection, minimal list DTO, authorized detail, four status transitions including reopen, notes update/clear, unknown patch rejection, and no-store JSON contract.

## 33. Audit tests

PASS: exact actions, actor/report identity, safe old/new status, notes omission, no-op suppression, SQLite mutation rollback on audit failure, and PG transaction client propagation/failure path. New targeted suite: **62 passed**.

## 34. Phase H regression

Desktop source was not edited. Preset color, metadata, close-by-preset, and existing workspace behavior: PASS in the final global run, including the real Electron isolation gate. Desktop renderer/Electron typechecks and `npm run build`: PASS. No portable release was built.

## 35. Admin / User Management regression

Phase C/D regression: PASS in the final global run. `/atur` remains the Admin UI, `/admin` returns 404, and `/api/v1/admin/*` remains the API namespace. No `/api/v1/atur/*` route was introduced. Admin HTML, User Management TWO_SECTIONS, user mutation logic, and audit UI remain unchanged.

Admin bug PATCH reuses existing mutation limiters: SQLite inventory budget 30/minute per Admin; PostgreSQL generic mutation budget 30/minute per trusted request IP. Existing user mutation limiters are not changed. This engine-specific keying is inherited, not a newly introduced auth mechanism.

## 36. Licensing regression

Claim/activation/entitlement/device limits/offline/reveal/encryption code was not changed. Relevant regression tests: PASS in the final global run. The only credential-related source edit recognizes the new additive migration fingerprint; the narrow 003/004 tooling still does not apply 005.

## 37. Public regression

Home/Features/Pricing/Download/ID/EN source unchanged. Public production build and final global public regression: PASS. An initial parallel-run loopback fetch failure passed on targeted retry; no application code was changed to hide it.

## 38. Backup / migration tooling regression

Backup already discovers all public base tables and excludes only transient web_oauth_states, so bug_reports needs no export refactor. Synthetic restore verifies the new table's count/hash manifest. Credential inspection recognizes applied 005, reports unapplied 005 as unrelated pending work, rejects an incorrect 005 fingerprint, and preserves narrow convergence no-op behavior. Existing non-live backup/tooling tests pass; live PG tooling tests retain their existing skip gate.

## 39. Global regression

Final isolated regression: **918 passed / 106 skipped / 0 failed**. Baseline before Phase I: 856 passed / 106 skipped / 0 failed. Phase I adds 62 tests. No tests were removed or newly skipped. Server typecheck, Desktop build/typechecks, and public build also pass.

Initial sandbox run: 914 passed / 106 skipped / 2 failed. One HTTP-loopback fetch failed transiently and one real Electron GPU child failed to load. Electron's unchanged gate passed outside the sandbox using its temporary profile. A subsequent two-worker run had one different transient loopback fetch failure. The final run uses one worker outside the sandbox, with all production/live database flags disabled and DATABASE_URL cleared. No auth/Desktop assertions or source were weakened.

## 40. Security scan

Established hardened scanner `web/server/scripts/audit-production-security.cjs`: **0 new findings**. Baseline and post-implementation scans both report 17 existing review findings, including configured credential locations; no new credential match/key finding. Raw configuration values are never included in this report. PASS means no new findings, not that the pre-existing inventory is empty.

## 41. Protected Data / platform.db verification

No write, path creation/removal, database connection, migration, or test path targeted root Data or the frozen platform database. Test fixtures use explicit `:memory:` databases or the existing temporary test roots. No recursive Data enumeration was performed.

Root Data directory LastWriteTimeUtc ticks before/after: `639245244603646344` (unchanged). Frozen platform.db LastWriteTimeUtc ticks: `639241758604200787` (unchanged). Its SHA256 before/after: `324B1152207022F457F0A7C5F70344F851E2C820E9BEA57E5305E2C458FDDDC0` (unchanged). It was read for hashing only, never opened for write.

Data content/path-set NO-change statements are based on isolated write paths and operation review, corroborated by root directory metadata; no recursive child-content or LastAccessTime inventory is claimed. Production PostgreSQL, Supabase, Render, Cloudflare, DNS, R2, updater metadata, and real business records were not modified.

## 42. Version status

Version files unchanged. Package manifest SHA256 before/after: `749601E0FA1B5F5D39112986D100CB7B5D4819C90F2234F1F9E03029CB82B211`. Combined future release candidate remains 1.1.0. No git add/commit/push/stash/tag, deploy, production migration, final portable build, or artifact upload.

## 43. Known limitations

- PostgreSQL runtime and live concurrency were not executed. Migration source/static checks and synthetic clients do not replace a future isolated PG runtime gate.
- Device association is an owned active registration, not hardware attestation.
- Anonymous reasons are client assertions; rate limits restrict abuse but do not prove the reported failure.
- Existing limiters are process-local, reset on restart, and are not shared across replicas. PG/SQLite Admin limiter keying differs as documented above.
- Strict diagnostics deliberately omit raw stacks, free-form error messages, log tails, paths, and arbitrary nesting. Phase J must adapt to this bounded contract rather than forward Error objects or dumps.
- User-authored description/notes may contain sensitive text users type themselves; the endpoint does not promise perfect DLP. Future UI should explain what not to include and render safely.
- Existing Desktop whitespace and the 17 pre-existing scanner review findings were not refactored away.

## 44. Readiness for Phase J

**READY FOR PHASE J: YES.** Phase J has not started. Its future Desktop submission implementation must use the strict contract above, source version in main, sanitize diagnostics before submission, offer diagnostics opt-out, and explicitly omit a failed token only for a restricted anonymous retry. A future deployment must apply PostgreSQL 005 before serving the new endpoints; no production step is authorized or executed by this report. Live PG runtime validation remains a documented pre-deployment limitation, permitted by the Phase I static-verification gate.
