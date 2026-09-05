# PHASE 14A.1R — SECURITY REMEDIATION REGRESSION CLOSURE REPORT

Date: 2026-09-05 (Asia/Jakarta)

## 1–2. Original four failures and classification

| ID | Original failure | Classification | Resolution |
| --- | --- | --- | --- |
| FAIL-1 | phase12_5b_web_auth: encrypted/hashed single-use OAuth state — Invalid URL because createAuthorizationRequest returned Promise | CONTRACT MIGRATION REQUIRED in test | Test now awaits async start and consume; all PKCE/hash/lifetime/replay assertions retained. |
| FAIL-2 | phase12_5b_web_auth: expired state/redirect test expected synchronous throw | CONTRACT MIGRATION REQUIRED in test | Uses await expect(...).rejects for expired state; redirect assertions unchanged. |
| FAIL-3 | phase13c_portal_claim revoke/restore — fetch failed | TRANSIENT TEST ENVIRONMENT | Passed on exact rerun with isolated PORTABLE_EXECUTABLE_DIR; no production change made for it. |
| FAIL-4 | phase14a1 safe DTO assertion matched unrelated data:updated responses beyond license route | STALE/OVERBROAD TEST | Replaced with targeted assertions: no license spread, user detail maps through serializer, serializer coverage count. |

Original: 98 PASS / 4 FAIL. Final exact combined regression: **7 files / 102 tests PASS / 0 FAIL**.

## 3–6. OAuth contract resolution and parity

OAuth state service is canonically Promise-based. There is no T | Promise return contract and no as-any persistence bridge. Production callers updated:

- web/server/src/routes/webAuth.routes.ts: SQLite start and callback await createAuthorizationRequest/consumeState.
- web/server/src/db/routes/postgresRoutes.ts: PostgreSQL start/callback await the same contract.
- tests/phase12_5b_web_auth.test.ts: old synchronous expectations migrated.
- tests/phase14a1_security_remediation.test.ts: async fake-store behavior and replay verified.

Repository search found **0 old synchronous production callers**. SQLite repositories may complete internally synchronously, but the service boundary and callers remain Promise-based. PostgreSQL user upsert, user read, cleanup, and session insert share the transaction client; a session cannot refer to an uncommitted user through a separate pool path.

## 7–9. DTO root cause, correction and field inventory

The product defect was repository LicenseEntity spreading in PG route responses. safeLicenseDto explicitly removes license_key_hash. Corrected paths:

- POST /api/v1/licenses — one-time generation response
- PATCH /api/v1/licenses/:id/status
- GET /api/v1/admin/users/:id nested licenses
- POST /api/v1/admin/licenses — one-time generation response
- PATCH /api/v1/admin/licenses/:id/status
- Existing listAll paths select safe projections and do not select hash.
- Portal/Desktop entitlement payloads use entitlement/portal DTOs rather than raw LicenseEntity.

Safe raw license DTO fields: id, key_prefix, user_id, plan_id, license_type, billing_cycle, status, activation_limit, activated_devices, activated_at, starts_at, expires_at, created_at, updated_at. One-time generation additionally returns raw_key. license_key_hash is never intentional API output.

## 10. Skip audit

- tests/phase13_5d2_post_switch.test.ts describe.skip: SAFETY-REQUIRED; legacy suite writes default customer schema and remains quarantined.
- RUN_SUPABASE_CLOUD_TESTS guarded D1 suite: SAFETY-REQUIRED; explicit opt-in plus am_cloud_compat_<32hex> cleanup guard.
- RUN_PRODUCTION_READ_DIAGNOSTICS guarded pre-switch suite: SAFETY-REQUIRED operator diagnostic, not normal regression.
- RUN_LOCAL_POSTGRES_TESTS skipIf suites: environment-conditional, not hidden local regressions; they were explicitly enabled and passed.
- No normal Phase14A.1 security test was skipped.

## 11–16. Test results

- Focused OAuth: phase12_5b_web_auth **15/15 PASS**; async OAuth security cases included in Phase14A.1 suite.
- Focused DTO/security: phase14a1_security_remediation **14/14 PASS**.
- Local PostgreSQL: baseline10 + HTTP E2E12 + concurrency8 = **30/30 PASS**.
- Combined required regression: phase14a1 14, phase12.5b15, phase12.5c20, phase13C19, phase13A2 cache11, phase13A2 device8, phase13F15 = **102/102 PASS**.
- Phase13C transient fetch failure did not recur.
- No Supabase cloud suite enabled.

## 17–20. Build validation

- npm run server:typecheck: PASS.
- npm run public:build: PASS, 1,856 modules; no source map enabled by public Vite config.
- Admin inline JavaScript syntax validation: PASS.
- npx tsc -p desktop/tsconfig.json --noEmit: PASS.
- npm run build:electron: PASS, including Electron TypeScript and asset copy.

## 21–22. Files changed

Production/source:
- web/server/src/config/security.ts
- web/server/src/server.ts
- web/server/src/services/googleWebAuthService.ts
- web/server/src/routes/webAuth.routes.ts
- web/server/src/db/routes/postgresRoutes.ts
- web/server/src/db/repositories/webSessionRepository.ts
- web/server/src/db/services/postgresWebSessionService.ts
- web/server/src/db/repositories/auditRepository.ts
- web/server/src/repositories/auditRepository.ts
- web/server/src/security/redact.ts
- web/server/src/middleware/errorHandler.ts
- web/admin/index.html
- web/server/scripts/audit-production-security.cjs
- .gitignore

Tests:
- tests/phase12_5b_web_auth.test.ts
- tests/phase13_5d1_supabase_cloud.test.ts
- tests/phase13_5d2_pre_switch.test.ts
- tests/phase13_5d2_post_switch.test.ts
- tests/phase14a1_security_remediation.test.ts
- tests/phase14a_security_audit.test.ts removed/replaced by desired-behavior suite.

Reports:
- web/server/audits/PHASE14A-REPORT.md
- web/server/audits/PHASE14A-SCAN.json
- web/server/audits/PHASE14A-ENDPOINTS.md
- this file.

Build commands regenerated web/public/dist and dist-electron artifacts. No pricing, Founder, license/device business rules, Desktop data implementation, SQLite migration/recovery tooling, or Supabase feature architecture changed.

## 23. Production-data safety

SUPABASE PRODUCTION ACCESSED: NO  
SUPABASE PRODUCTION WRITES: NO  
PLATFORM.DB MODIFIED: NO  
ROOT Data/ MODIFIED: NO  

Regression uses temporary Desktop storage and generated local PostgreSQL test schemas. The credential was not used for testing.

## 24. Remaining release blockers

1. Exposed Supabase DB credential rotation/invalidation and access-log review: **PENDING OPERATOR**.
2. TLS certificate identity verification: Phase14B.
3. Production domain/HTTPS/reverse proxy/trust-proxy/CORS/Admin CSP and real Google OAuth: Phase14B.
4. electron-builder/tar chain, Windows code signing, updater key/artifact pipeline: Phase14C.
5. Backup/restore/monitoring: Phase14D.
6. Device identity/offline licensing: Phase14E.

The scoped C2/H2/H3/H4/H5/H6/H7/M1 source blockers are closed by implementation and tests. C1 source literal is removed but the incident cannot close operationally until rotation.

## 25. Closure assessment

ORIGINAL REGRESSION: 98 PASS / 4 FAIL  
FINAL REGRESSION: 102 PASS / 0 FAIL  
OAUTH ASYNC CONTRACT: PASS  
OLD SYNC OAUTH CALLERS: 0  
SQLITE OAUTH PARITY: PASS  
POSTGRES OAUTH PARITY: PASS  
LICENSE DTO: PASS  
LICENSE_KEY_HASH API EXPOSURE: NO in audited PG response routes  
SECURITY TESTS: 14/14 PASS  
LOCAL POSTGRES: 30/30 PASS  
SUPABASE PRODUCTION ACCESSED: NO  
PLATFORM.DB MODIFIED: NO  
ROOT Data/ MODIFIED: NO  
EXPOSED DB CREDENTIAL SOURCE LITERAL: REMOVED  
EXPOSED DB CREDENTIAL ROTATED: PENDING OPERATOR  
CRITICAL SOURCE BLOCKERS: 0 in scoped implementation; credential incident remains operational  
HIGH SOURCE BLOCKERS: 0 in scoped 14A.1 set; TLS and dependency findings intentionally assigned 14B/14C  
PHASE 14A.1: **COMPLETE — IMMEDIATE SOURCE/RUNTIME SECURITY BLOCKERS REMEDIATED**  
PHASE 14B IMPLEMENTATION READY: YES  
PUBLIC RELEASE READY: NO

