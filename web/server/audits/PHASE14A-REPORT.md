# PHASE 14A — PRODUCTION INFRASTRUCTURE & SECURITY AUDIT REPORT

Date: 2026-09-05 (Asia/Jakarta). Status: **PARTIAL audit / BLOCKED for public release**.

## 1. Executive summary

Do not open public access yet. Confirmed source/config findings include an exposed cloud DB credential, cloud-backed development authentication, disabled TLS certificate validation, stale-SQLite fallback, Admin stored-XSS sinks, broken PostgreSQL OAuth/CSRF integration, and license-hash responses.

This audit did NOT connect to Supabase, use the exposed credential, open customer databases, run production smoke writes, rotate secrets, restart a backend, change deployment env, or touch Desktop Data/. Production authority is Supabase according to the operator; available local .env files select postgres but NODE_ENV=development. Running host/process configuration and actual internet exposure are NOT independently verified.

Only immediate containment: removed the hardcoded DB credential from tests/phase13_5d2_post_switch.test.ts and quarantined that entire unsafe suite with describe.skip. Rotation remains mandatory; deleting source text does not revoke the credential or remove copies from history/tool logs. No claim is made that the secret was never committed: this workspace has no .git.

## 2. Current production topology

Expected/currently configured: Desktop → Backend API; Public/Portal/Admin → same Backend API → Supabase Session Pooler (5432). External dependencies: Google OAuth, TokoTelegram storefront, release artifact origin. Public domain/proxy/production OAuth are not configured in the inspected env files. Local development remains Vite 4173 with /api proxy to 4000; Desktop renderer uses its own Vite server. Isolated local PostgreSQL tests use 55432. Do not confuse any of these with verified public hosting.

## 3. Environment inventory

Static inventory (direct property references; computed env names may need manual follow-up). Values intentionally omitted. API_PREFIX exists in both env files but server routing is hardcoded /api/v1; classify legacy/config-drift review. DATABASE_SSL_REJECT_UNAUTHORIZED is security-sensitive configuration, not a secret. Production secrets must live only in protected deployment env; browser OAuth client IDs are public identifiers.

| Variable | Classification | Source locations |
| --- | --- | --- |
| ACCOUNT_MANAGER_DISABLE_GPU | BUILD-TIME / local runtime | desktop/electron/main.ts |
| ACCOUNT_MANAGER_UPDATER_TEST_FAIL | TEST-ONLY | desktop/scripts/portable-updater-helper.cjs, release/win-unpacked/resources/scripts/portable-updater-helper.cjs |
| ACCOUNT_PORTAL_URL | PUBLIC-SAFE (not a credential) | desktop/electron/main.ts |
| COMMERCE_STOREFRONT_URL | PUBLIC-SAFE (not a credential) | web/server/src/config/productCatalog.ts |
| CORS_ORIGIN | PUBLIC-SAFE (not a credential) | tests/phase12_5b_web_auth.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, web/server/src/app.ts, web/server/src/config/security.ts |
| DATABASE_POOL_MAX | SERVER-CONFIG | web/server/src/db/postgres.ts |
| DATABASE_SSL | SERVER-CONFIG | tests/phase13_5d2_post_switch.test.ts, web/server/scripts/cutover-to-postgres.ts, web/server/scripts/migrate-sqlite-to-postgres.ts, web/server/src/db/postgres.ts |
| DATABASE_SSL_REJECT_UNAUTHORIZED | SERVER-CONFIG | tests/phase13_5d2_post_switch.test.ts, web/server/src/db/postgres.ts |
| DATABASE_URL | SERVER-SECRET | tests/phase13_5d1_supabase_cloud.test.ts, tests/phase13_5d2_post_switch.test.ts, tests/phase13_5d2_pre_switch.test.ts, web/server/audits/PHASE13_5A-INVENTORY.json, web/server/audits/PHASE13_5A-USAGE.md, web/server/scripts/cutover-to-postgres.ts, web/server/scripts/migrate-sqlite-to-postgres.ts, web/server/src/database/db.ts, web/server/src/db/postgres.ts |
| DB_ENGINE | SERVER-CONFIG | web/server/src/app.ts, web/server/src/server.ts |
| DEV | BUILD-TIME / local runtime | desktop/src/App.tsx |
| ELECTRON_DISABLE_SECURITY_WARNINGS | BUILD-TIME / local runtime | desktop/electron/main.ts |
| ENABLE_LEGACY_LICENSE_GENERATION | SERVER-CONFIG | tests/phase13b_inventory.test.ts, web/server/src/routes/licenses.routes.ts |
| GOOGLE_CLIENT_ID | PUBLIC-SAFE (not a credential) | web/server/src/db/routes/postgresRoutes.ts, web/server/src/routes/auth.routes.ts |
| GOOGLE_CLIENT_SECRET | SERVER-SECRET | web/server/src/routes/auth.routes.ts |
| GOOGLE_WEB_CLIENT_ID | PUBLIC-SAFE (not a credential) | tests/phase12_5b_web_auth.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, web/server/src/config/security.ts, web/server/src/services/googleWebAuthService.ts |
| GOOGLE_WEB_CLIENT_SECRET | SERVER-SECRET | tests/phase12_5b_web_auth.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, web/server/src/config/security.ts, web/server/src/services/googleWebAuthService.ts |
| GOOGLE_WEB_REDIRECT_URI | SERVER-CONFIG | tests/phase12_5b_web_auth.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, web/server/src/services/googleWebAuthService.ts |
| JWT_EXPIRES_IN | SERVER-CONFIG | tests/phase12_5b_web_auth.test.ts, web/server/src/config/security.ts |
| JWT_SECRET | SERVER-SECRET | tests/license.test.ts, tests/phase12_5b_web_auth.test.ts, tests/phase12_5c_portal_api.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, tests/phase13a2_device_enforcement.test.ts, tests/phase13b_inventory.test.ts, tests/phase13c_portal_claim.test.ts, tests/phase9.test.ts, web/server/src/config/security.ts |
| NODE_ENV | SERVER-CONFIG | desktop/electron/main.ts, tests/phase12_5b_web_auth.test.ts, tests/phase12_5c_portal_api.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, tests/phase13b_inventory.test.ts, tests/phase13c_portal_claim.test.ts, tests/preview-phase13e1.ts, web/server/audits/PHASE13_5A-INVENTORY.json, web/server/audits/PHASE13_5A-USAGE.md, web/server/src/app.ts, web/server/src/config/security.ts, web/server/src/database/db.ts, web/server/src/db/routes/postgresRoutes.ts, web/server/src/middleware/errorHandler.ts, web/server/src/middleware/webSessionAuth.ts, web/server/src/routes/auth.routes.ts, web/server/src/routes/licenses.routes.ts |
| ONLINE_API_URL | PUBLIC-SAFE (not a credential) | desktop/electron/main.ts, desktop/electron/services/apiClient.ts, desktop/electron/services/updaterService.ts |
| PORT | PUBLIC-SAFE (not a credential) | web/server/src/app.ts, web/server/src/server.ts |
| PORTABLE_EXECUTABLE_DIR | BUILD-TIME / local runtime | desktop/electron/portable.ts, desktop/electron/services/updaterService.ts |
| PORTABLE_EXECUTABLE_FILE | BUILD-TIME / local runtime | desktop/electron/services/updaterService.ts |
| PORTAL_LICENSE_CLAIM_RATE_LIMIT_MAX_REQUESTS | SERVER-CONFIG | tests/phase13c_portal_claim.test.ts, web/server/src/routes/portal.routes.ts |
| PORTAL_LICENSE_CLAIM_RATE_LIMIT_WINDOW_MS | SERVER-CONFIG | web/server/src/routes/portal.routes.ts |
| PORTAL_MUTATION_RATE_LIMIT_MAX_REQUESTS | SERVER-CONFIG | web/server/src/routes/portal.routes.ts |
| PORTAL_MUTATION_RATE_LIMIT_WINDOW_MS | SERVER-CONFIG | web/server/src/routes/portal.routes.ts |
| PUBLIC_ORIGIN | PUBLIC-SAFE (not a credential) | tests/phase12_5b_web_auth.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, web/server/src/app.ts |
| RATE_LIMIT_MAX_REQUESTS | SERVER-CONFIG | web/server/src/app.ts |
| RATE_LIMIT_WINDOW_MS | SERVER-CONFIG | web/server/src/app.ts |
| RELEASE_DOWNLOAD_ORIGIN | PUBLIC-SAFE (not a credential) | tests/phase12_5e_production_integration.test.ts, web/server/src/services/releaseUrlPolicy.ts |
| RUN_LOCAL_POSTGRES_TESTS | TEST-ONLY | tests/phase13_5b_business_parity.test.ts, tests/phase13_5b_postgres_baseline.test.ts, tests/phase13_5b_postgres_concurrency.test.ts, tests/phase13_5b_postgres_e2e.test.ts, tests/phase13_5b_postgres_live.test.ts, tests/phase13_5c_data_migration.test.ts, tests/phase13_5d_cutover.test.ts |
| RUN_SUPABASE_CLOUD_TESTS | TEST-ONLY | tests/phase13_5d1_supabase_cloud.test.ts |
| TRUST_PROXY | SERVER-CONFIG | tests/phase12_5b_web_auth.test.ts, tests/phase12_5e_production_integration.test.ts, web/server/src/app.ts |
| VITE_DEV_SERVER_URL | BUILD-TIME / local runtime | desktop/electron/main.ts, desktop/scripts/start-electron-dev.cjs, release/win-unpacked/resources/scripts/start-electron-dev.cjs |
| WEB_AUTH_RATE_LIMIT_MAX_REQUESTS | SERVER-CONFIG | web/server/src/routes/webAuth.routes.ts |
| WEB_AUTH_RATE_LIMIT_WINDOW_MS | SERVER-CONFIG | web/server/src/routes/webAuth.routes.ts |
| WEB_SESSION_SECRET | SERVER-SECRET | tests/phase12_5b_web_auth.test.ts, tests/phase12_5c_portal_api.test.ts, tests/phase12_5d_static_hosting.test.ts, tests/phase12_5e_production_integration.test.ts, tests/phase13c_portal_claim.test.ts, web/server/src/config/security.ts |

## Risk register (sections 78–80)

Counts are findings, not advisory totals: **2 CRITICAL, 8 HIGH, 6 MEDIUM, 1 LOW**. **10 release blockers** (C1–C2/H1–H8), plus unresolved release gates for domain, distribution and operations. No risk has been accepted by the operator in this audit.

| ID | Severity / release decision | Evidence, impact and remediation | Owner |
| --- | --- | --- | --- |
| C1 | CRITICAL / BLOCKER | DB URI with password matched actual env in tests/phase13_5d2_post_switch.test.ts:6. Literal removed; credential remains compromised. Operator must rotate/revoke it, update protected env, review access logs/history/artifacts. No values in this report. | 14A immediate |
| C2 | CRITICAL / BLOCKER | Both .env files use development against cloud authority. postgresRoutes.ts:257 dev-session permits caller role ADMIN; mock exchange also available unless NODE_ENV=production. Default development JWT fallback is known source text. Remote exploitability depends on exposure, not verified. Restrict ingress immediately; deploy fail-closed production configuration and test unauthenticated bypass denial. | 14A + 14B |
| H1 | HIGH / BLOCKER | postgres.ts accepts DATABASE_SSL=false even in production and rejectUnauthorized=false. Both env files disable certificate verification. Encryption is operator-reported, not re-probed. Restore CA/hostname validation; do not accept MITM risk as final. | 14B |
| H2 | HIGH / BLOCKER | server.ts defaults missing DB_ENGINE to sqlite; every non-postgres value takes getDb(). If other production checks pass, stale SQLite can become authoritative. Require explicit supported engine, and require postgres for post-cutover production; test missing/typo/sqlite rejection. | 14A immediate |
| H3 | HIGH / BLOCKER | web/admin/index.html:1044 and :1278 interpolate display_name/email/device_name/identifier directly into innerHTML and inline handlers. Attacker-controlled device/profile text can execute in Admin; bearer token is in sessionStorage. Use textContent/DOM event listeners, context-safe rendering; add hostile-data DOM tests and Admin CSP. | 14A immediate / 14B CSP |
| H4 | HIGH / BLOCKER | postgresRoutes.ts:110 casts async OAuth repo as any into synchronous GoogleWebAuthStateService; service consumeState reads Promise.status and always rejects valid async state as used. Start also does not await persistence. Callback session issuance uses pool outside user-upsert tx (new user not yet visible). Implement true awaited flow and same-client session transaction; test real route with fake Google provider and PG. | 14A immediate / 14B real OAuth |
| H5 | HIGH / BLOCKER | postgresRoutes.ts:348 hashes rotated CSRF UUID with license normalization, while PostgresWebSessionService validates exact opaque hash. Valid returned token fails mutations. Logout catch compares CSRF_VALIDATION_FAILED but service throws CSRF_TOKEN_INVALID; invalid CSRF error is swallowed and cookie cleared without revocation. Fix shared hash/error contract, test session→claim/release/logout and invalid tokens. | 14A immediate |
| H6 | HIGH / BLOCKER | postgresRoutes.ts:697 returns ...license, :720 returns updated entity; PostgresLicenseRepository entity includes license_key_hash. Admin-only is still client-visible. Apply explicit safe DTO to every license response, cover both legacy and admin aliases. | 14A immediate |
| H7 | HIGH / BLOCKER | Post-switch suite ran without opt-in against default customer schema and booted development server. Now quarantined. Pre-switch suite still gated solely by DATABASE_URL, compares stale fixed counts against real customer data. Separate operator diagnostics from default tests; require explicit flag and read-only role or isolated generated schema. | 14A immediate |
| H8 | HIGH / BLOCKER pending triage | npm audit: 12 affected packages (11 high, 1 critical tar), chiefly electron-builder/rebuild/archive toolchain. Tar path/hardlink extraction affects hostile archives at build/install; AppImage-specific issue does not directly describe Windows artifact. No proof of public API exploitation. Pin/test remediated build dependencies before shipping, no audit fix --force. | 14C / 14F |
| M1 | MEDIUM / MUST FIX | auditRepository sanitizer is shallow: nested details.token survives. Startup prints raw error objects; URL-bearing Desktop logs exist. Add recursive bounded redaction and safe error logging. | 14A / 14D |
| M2 | MEDIUM / MUST FIX | Public CSP exists, Admin/API excluded; no-store applied to Portal/web-auth but not consistently all bearer/admin/license responses. Add Admin CSP and private API cache policy without breaking UI. | 14B |
| M3 | MEDIUM / CAN DEFER only single-instance | Global 300/15m IP limit and selected mutation limits; PG login/activation rely primarily on global limit. NAT impact and multi-instance bypass/restart reset remain. Establish per-user plus IP policy, bounded storage; no Redis automatically. | 14B / 14D |
| M4 | MEDIUM / MUST FIX | Health unconditionally reports database connected; idle pool error listener discards errors. Runtime initializes DDL, implicitly needs excessive privileges; default search_path unpinned. Verify role/schema, separate migration/runtime, readiness SELECT 1, bounded shutdown. | 14B / 14D |
| M5 | MEDIUM / DEFERRED HARDENING | Local device identity is copyable per established design; offline cache regression tests pass but do not prove tamper-proof local identity. Do not inspect user Data/. | 14E |
| M6 | MEDIUM / MUST FIX | Actual cloud backup/PITR/restore entitlement and alerting unknown; runbook mentions PITR without proving subscription. Old SQLite is not a current rollback after writes. Establish RPO/RTO, offsite export and restore drill. | 14D |
| L1 | LOW / MUST FIX documentation | PHASE13_5B-PROGRESS still says partial; cutover runbook says DATABASE_SSL=true enforces certificate verification, now false if override configured. Update canonical records after verified fixes. | 14F |

## Audit detail (sections 4–77)

“Source checked” is not a live production PASS. Unknowns are intentional rather than inventing success.

| # | Area | Evidence / result / required follow-up |
| --- | --- | --- |
| 4 | Secret storage | Actual credential in .env and web/server/.env; duplicate config drift risk. Values withheld. C1 source copy removed, rotation outstanding. |
| 5 | Source/Git | No .git available, so tracked files/history cannot be verified. .gitignore ignores .env but not every .env.production variant. Adopt comprehensive env policy with explicit example exceptions. |
| 6 | Client secrets | Redacted scanner covered 325 text source/artifact files. No configured-secret matches in scanned client text after rebuild. No private-key marker found. Binary EXE/ASAR, encoded or split secrets, images and external logs NOT fully audited. |
| 7 | PostgreSQL TLS | H1. Cause of original chain error is NOT established: issuer chain, Node trust store, hostname and network interception need verified diagnostic. Preferred: official CA from project Connect/settings, pg ssl.ca PEM + rejectUnauthorized:true, or vetted NODE_EXTRA_CA_CERTS set before process launch; verify hostname and fail closed. No blanket TLS override. |
| 8 | Connection mode | Config URL categorizes as Session Pooler port 5432; no credential/host printed. Suitable candidate for persistent Express pg Pool; real cloud behavior not retested. |
| 9 | DB privileges | Runtime capabilities UNKNOWN; no CREATE/DROP privilege experiments run. Require catalog-only role/ownership/grant review after credential rotation. Runtime DML only on app schema, migrator DDL separately. |
| 10 | Schema isolation | Production pool config has no explicit search_path. Cloud test schema is generated, but deployment role/schema grants unknown. No provider schemas modified. |
| 11 | Pool | One pool per app path, max default5 bounded1–20, connection timeout5s, idle30s, statement30s; finally releases tx client. App factory may own hidden pool if injected connection omitted. Error visibility/shutdown readiness gap M4. |
| 12 | DB errors | pg query wrapper sanitizes common errors; shared errorHandler exposes err.code and development err.message, raw transaction non-driver error can escape. Configured development mode worsens exposure. No exhaustive endpoint fuzz PASS claimed. |
| 13 | Logging | No centralized recursive sanitizer; M1. npm/node tool logs external to workspace not fully scanned. Never log full env or connection URLs. |
| 14 | Debug | C2. Release package file filters do not prevent development-mode server running against production DB. |
| 15 | Dev session | Registered in PG router; 403 only when NODE_ENV exactly production. Enabled under inspected config; no live malicious request sent. |
| 16 | Authentication | JWT middleware reloads user role/status from repository; admin guard server-side. Google OAuth authority preserved conceptually but PG integration broken (H4). |
| 17 | Cookies | __Host-am_session, HttpOnly, SameSite=Lax, Path=/, no Domain; Secure only production. Inspected development env fails production cookie target. |
| 18 | Sessions | Source uses 30-day absolute, 7-day idle; touch does not extend expires_at. Regression covers legacy session path, not real PG Google login. |
| 19 | CSRF | Claim/release use session-bound middleware; session restore hash mismatch H5; bearer Admin routes require Authorization, not cookie CSRF. Logout mismatch is distinct. |
| 20 | CORS | Explicit origin list, credentials true, wildcard rejected. Development includes localhost origins; same-origin production is preferred. |
| 21 | Headers | nosniff, Referrer-Policy same-origin, X-Frame-Options DENY; HSTS max-age31536000 only NODE_ENV production. |
| 22 | CSP | Public: default/script/connect self, style fonts.googleapis.com, font fonts.gstatic.com, img self data https, object none, base self, frame-ancestors none. Admin excluded. |
| 23 | HTTPS/HSTS | No deployment HTTPS proof. Secure cookies, Google callbacks, Admin/Portal and artifacts require HTTPS. No preload/subdomain expansion until ownership verified. |
| 24 | Limits | Global IP300/15m configurable; PG claim20/15m per user, release20/min per user; shared admin mutation30/min IP for Founder/inventory. Old env knobs for legacy routes not all honored on PG. |
| 25 | Brute force | New license generator four random4-byte segments =128-bit entropy; SHA256 lookup, legacy format supported. Limit uniformity/response oracle per-route review pending. |
| 26 | Admin auth | admin router authenticateToken then requireAdmin; extra licenses/versions mutations guarded. Effective protection collapses if dev-session reachable (C2). |
| 27 | IDOR | Reviewed release uses authenticated user ID; users/:id enforces self/admin. Full route/service matrix and hostile-ID live tests outstanding; no universal PASS. |
| 28 | License exposure | H6. Raw key immediate generation allowed; hash in entity spreads not allowed. |
| 29 | Device identity | M5; no changes to device limits or storage. |
| 30 | Offline cache | 11 Phase13A2 cache tests PASS, 8 device enforcement PASS. Duration/policy review remains14E. |
| 31 | IPC | Existing validation/entitlement gates present; complete sender-origin audit outstanding. No blanket IPC PASS. |
| 32 | Electron | main shell contextIsolation true/nodeIntegration false/sandbox false; remote views sandbox true/nodeIntegration false. Existing architecture, not universal sandbox claim. |
| 33 | Popups | setWindowOpenHandler/will-navigate restrictions exist; real OAuth/payment redirect isolation not exercised. |
| 34 | Extensions | No new features; path/tamper/permission deep audit not completed in this pass. |
| 35 | Downloads | Production origin unset in inspected env. Phase14C: HTTPS artifact host, provenance and signature verification against shipped key. |
| 36 | Updater | Source checks HTTPS, SHA256 and signature; public key absence/signature failure denies install. Helper contains root containment checks. Full archive/reparse-point review pending14C. |
| 37 | Update key | Public PEM exists. Production ownership/fingerprint approval UNKNOWN; public key existence is not proof of final signing pipeline. |
| 38 | Artifact hosting | RELEASE_DOWNLOAD_ORIGIN not configured in inspected env; production-ready host not verified. |
| 39 | Code signing | Build config previously unsigned; this pass did not sign or verify Authenticode of release binaries. Gate14C pending. |
| 40 | Public web | React build passes; complete stored/reflected-XSS and visual asset private-data review remains. Admin XSS source sinks confirmed H3. |
| 41 | TokoTelegram | No live purchase performed; production CTA configuration absent from inspected env. HTTPS URL policy source exists; full destination/redirect allowlist review pending. |
| 42 | Google OAuth | Required web OAuth config absent in inspected env. Correct production startup should reject; current development skips checks. Real domain/provider consent testing14B pending. |
| 43 | Redirect/state/PKCE | Internal return_to rejects absolute/protocol-relative/backslash/control forms; 4 offline cases pass. PKCE AES-GCM,10min one-time repo, but PG bridge H4 breaks flow. |
| 44 | Validation | parseActivationLimit and key/device checks exist; pagination often parseInt without bounded route validation. Exhaustive malformed input test pending. |
| 45 | SQL injection | Reviewed repos parameterize values and assemble fixed filter fragments. Migration CLI schema identifiers need explicit allowlist review; no endpoint exploit established. Cannot claim exhaustive PASS. |
| 46 | Commands | Updater spawn uses argument array; no new user-input shell route found in sampled code. Broader child_process interpolation review incomplete. |
| 47 | Paths | Updater path.resolve + descendant boundary guards exist. ZIP entry/symlink and extension extraction review outstanding. |
| 48 | Uploads | No multipart upload found in inspected routes; local extension/backup imports are separate filesystem attack surface. |
| 49 | Cache | Web-auth and Portal no-store; Admin and license bearer routes not consistently no-store (M2). |
| 50 | Data minimization | H6 plus raw user entities include provider metadata on auth/me; explicit DTO review required. |
| 51 | Health | PG endpoint static healthy/connected without query. No credential exposure in static fields, but misleading readiness (M4). |
| 52 | Error pages | Production generic message exists; currently development can expose message. No reverse-proxy error-page verification. |
| 53 | Fail-fast | Secret/origin checks exist when production; pg baseline mismatch checked. Invalid/missing engine unsafe (H2). |
| 54 | SQLite fallback | YES in code; must not be used as post-write recovery. No fallback execution tested on real source. |
| 55 | SQLite status | Source/backups retained by operator and file inventory. Not opened/modified; staleness assumed after post-cutover writes, not reconciled. |
| 56 | Backups | Files exist locally; cloud project backup plan, retention, encryption and restore test UNKNOWN. |
| 57 | Recovery | OPERATIONS_POSTGRES_CUTOVER.md correctly warns against blind rollback after writes; PITR availability must not be assumed. |
| 58 | Supabase limits | Actual plan unknown. Official docs: Free projects may pause after low activity over7days; Free should export offsite. Do not claim actual project PITR. |
| 59 | Monitoring | Console logging/health found; external monitoring, on-call, alert delivery and dashboard access not verified. |
| 60 | Audit logs | Top-level secret-key filtering present; nested bypass reproduced M1. Selected admin mutations log actions; full transactional completeness remains. |
| 61 | Dependencies | npm audit succeeded after sandbox network failure/escalation:12 affected,11high/1critical. tar critical; electron-builder dependency chain. No upgrades performed. better-sqlite3 intentionally retained; no supabase-js found in scanned client code/dependencies inventory. |
| 62 | Electron version | Installed43.5.1. Chromium/embedded Node versions not independently launched/read; do not infer exact runtime versions from package number. |
| 63 | Build mode | Public Vite production build PASS; Electron TS/assets build PASS, not a signed release package. |
| 64 | Source maps | public vite sourcemap:false. Binary release/publication contents not fully inventoried. |
| 65 | Env policy | Protected deployment env only; .env examples placeholders; avoid duplicate secrets, strengthen ignore rules, add redacted scanner to CI after review. |
| 66 | Dev/prod separation | FAIL: development config points to cloud authority. Never run preview/mock auth against customer DB. |
| 67 | Test safety | D1 requires explicit flag and random32hex schema; D2 post now quarantined, pre only URL gate. No cloud tests run. |
| 68 | Proxy/IP | trustProxy rejects literal true, allows configured hops/list; actual ingress path unset. Validate spoofed XFF at proxy boundary14B. |
| 69 | Admin exposure | Source serves /admin on app origin. Network access policy unknown. Do not expose until C2/H3 addressed. |
| 70 | Endpoints | See endpoint inventory below, from PG router. Production exposure not probed. |
| 71 | Legacy routes | Duplicate inventory aliases; legacy license creation/status routes return entities. Audit aliases rather than assuming only /admin paths exist. |
| 72 | SQLite legacy | Retained repositories/migrations/tests/recovery intended, but normal startup still selects them on engine typo (H2). |
| 73 | Test gaps | PG real OAuth callback, session-restored CSRF, Admin XSS, engine guard, all DTOs, live role/TLS and failover missing. |
| 74 | Added tests | tests/phase14a_security_audit.test.ts:11 characterization tests. These intentionally reproduce defects and must become desired-behavior regressions when fixed. |
| 75 | Audit results | 11/11 offline characterization PASS; no cloud security pass inferred. Secret scan after containment no source/cloud credential literal outside env; binary/archive coverage limited. |
| 76 | Regression | 4 files/49 PASS:13F15,12.5b15,13A2 cache11,device8. Server TS PASS, public build PASS, Admin inline script1 parse PASS, Desktop renderer TS PASS, Electron build PASS. D1/D2 not run for customer safety; full requested regression incomplete. |
| 77 | Modified files | tests/phase13_5d2_post_switch.test.ts (remove leaked fallback, quarantine); new tests/phase14a_security_audit.test.ts; new web/server/scripts/audit-production-security.cjs; this report and inventories. Generated public/dist and dist-electron assets rebuilt. No production source module, env, DB, Data/ or business rule changed. |

Endpoint evidence: [PHASE14A-ENDPOINTS.md](PHASE14A-ENDPOINTS.md). Redacted machine inventory: [PHASE14A-SCAN.json](PHASE14A-SCAN.json).

## 78–80. Risk and phase ownership

See register above. 14A immediate: credential incident, dev-cloud boundary, engine guard, XSS, OAuth async, CSRF and DTO defects, test safety. 14B: domain/proxy/verified TLS/real Google OAuth/Admin CSP. 14C: code signing, updater key/artifacts and dependency remediation. 14D: privileges/readiness/monitoring/backups/restore. 14E: device identity/offline policy. 14F: full evidence, release acceptance and documentation consistency.

## 81. Phase 14B readiness

Planning: YES. Public deployment/release: NO. Must rotate credential and contain dev authentication before any public endpoint exposure. Audit remains PARTIAL: live TLS chain/roles/backup project settings, full IPC/extension/ZIP/source-map/artifact/image review and complete route regression remain. Do not claim Phase14A fully audited from this report.

## Explicit closure fields

| Field | Result |
| --- | --- |
| PHASE STATUS | PARTIAL audit; release BLOCKED |
| PRODUCTION DATABASE / DB_ENGINE | SUPABASE POSTGRESQL / POSTGRES per operator and local config, live authority not reverified |
| STALE SQLITE CAN AUTO-ACTIVATE | YES (code path) |
| TLS ENCRYPTION | Operator-reported PASS; not re-probed |
| TLS CERTIFICATE VERIFICATION | DISABLED in inspected configuration |
| PRODUCTION TLS HARDENING | PENDING |
| CLIENT DATABASE CREDENTIAL LEAK | NO match in scanned text; binary/encoded coverage incomplete; source-test credential leak YES, removed but rotate |
| DEV AUTH BYPASS IN PRODUCTION | YES if inspected development config serves authoritative DB; external reachability unknown |
| DEV SESSION ROUTE PRODUCTION | ENABLED with inspected config, DISABLED only under production env |
| COOKIE SECURITY | FAIL against intended production config; conditional code test passes |
| CSRF | FAIL (PG restore/hash/logout integration) |
| ADMIN AUTHORIZATION | Guards present; effective boundary FAIL with dev auth |
| IDOR AUDIT | PARTIAL, no exhaustive PASS |
| RAW DB ERROR LEAK | Risk under development error handler; not exhaustively runtime verified |
| LICENSE_KEY_HASH CLIENT LEAK | YES in source response paths |
| DIRECT CLIENT SUPABASE | NO in scanned text |
| SQL / COMMAND INJECTION / PATH TRAVERSAL | PARTIAL review; no universal PASS |
| HEALTH DATA MINIMIZATION | Static fields contain no DB credentials; readiness FAIL |
| PRODUCTION FAIL-FAST CONFIG | FAIL engine fallback |
| BACKUP CAPABILITY | UNKNOWN cloud capability |
| DEVICE IDENTITY / OFFLINE GRACE | PENDING14E |
| UPDATER / WINDOWS SIGNING | PENDING14C |
| GOOGLE OAUTH | PENDING14B plus H4 immediate code fix |
| MONITORING | PENDING14D |
| CRITICAL / HIGH / MEDIUM / LOW | 2 / 8 / 6 / 1 |
| RELEASE BLOCKERS | 10 enumerated findings; other launch gates also pending |
| PHASE14B READY | NO for deployment; planning can proceed |
| ROOT Data/ MODIFIED | NO |
| PLATFORM.DB MODIFIED / CLOUD WRITES | NO / NO |

## Provider evidence (checked 2026-09-05)

- [Supabase SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement): use certificate and hostname validation; encryption alone is not verification.
- [Supabase PSQL TLS setup](https://supabase.com/docs/guides/database/psql): official CA/verify-full guidance for pooler; adapt to pg ssl.ca and rejectUnauthorized, not libpq URL flags.
- [Connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres): direct/session options; real deployment networking still requires validation.
- [Database backups](https://supabase.com/docs/guides/platform/backups): Free export guidance, paid backup capability must be verified for project.
- [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing): low activity on Free can pause project.
- [Critical tar advisory](https://github.com/advisories/GHSA-34x7-hfp2-rc4v): extraction hardlink/path risks from npm audit.

Final verdict: **PHASE14A PARTIAL — confirmed release-blocking findings documented; live infrastructure and remaining deep security audit pending.**
