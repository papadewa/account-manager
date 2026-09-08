# License Credential Encrypted Recovery Implementation Report

**Scope:** secure recoverable license credentials and explicit Admin support reveal  
**Date:** 2026-09-07  
**Status:** PARTIAL — implementation and regression gates pass, but the legacy Electron test suite writes 33 fixture entries into the real `Data/` tree and cleanup could not be completed in this run.

## 1. Executive summary

New licenses now retain SHA-256 as the authoritative verifier and store the
recoverable credential only as AES-256-GCM ciphertext plus IV, authentication tag,
and version. Admin list/detail/inventory responses are metadata-only. A dedicated
Admin reveal endpoint is authenticated, rate-limited, no-store, audit logged, and
does not change license state. Legacy hash-only records remain usable and are
shown as non-recoverable. A controlled, opt-in PostgreSQL migration is provided;
it was not executed against production.

## 2. Files changed for this phase

- `shared/api-types.ts`
- `web/server/src/security/licenseCredentialCrypto.ts`
- `web/server/src/security/licenseCredentialDto.ts`
- `web/server/src/services/licenseCredentialRecoveryService.ts`
- `web/server/src/services/licenseCredentialMigrationService.ts`
- `web/server/src/repositories/licenseRepository.ts`
- `web/server/src/db/repositories/licenseRepository.ts`
- `web/server/src/repositories/licenseInventoryRepository.ts`
- `web/server/src/db/repositories/licenseInventoryRepository.ts`
- `web/server/src/routes/admin.routes.ts`
- `web/server/src/db/routes/postgresRoutes.ts`
- `web/server/src/database/migrations.ts`
- `web/server/src/db/migrations.ts`
- `web/server/src/db/migrations/003_license_credential_encryption.sql`
- `web/server/scripts/migrate-license-credentials.ts`
- `web/admin/index.html`
- `web/server/src/public/admin/index.html`
- `tests/license_credential_recovery.test.ts`
- `tests/setup.ts`, `vitest.config.ts`
- `package.json`, `.env.example`, `web/server/deployment/render.env.example`
- `web/server/deployment/RUNBOOK-LICENSE-CREDENTIAL-ENCRYPTION.md`
- `web/server/deployment/RUNBOOK-BACKUP-AND-RESTORE.md`

The repository also contained pre-existing public/localization and commerce
changes from earlier work; those were preserved.

## 3. Schema changes

Forward migration `003_license_credential_encryption.sql` adds nullable
`license_key_ciphertext`, `license_key_iv`, `license_key_auth_tag`, and
`license_key_encryption_version` with completeness/version checks. SQLite receives
the corresponding isolated forward migration. Legacy hash-only rows remain valid.

## 4. Encryption model

Node's built-in `aes-256-gcm` is used with a random 12-byte IV, 16-byte tag, and
AAD binding the license ID and existing SHA-256 hash. Version metadata is stored
for future rotation. Ciphertext, IV, tag, and version are never returned by
ordinary Admin DTOs.

## 5. Key management model

`LICENSE_ENCRYPTION_KEY` must be a dedicated 32-byte standard-Base64 server secret.
It is not stored in PostgreSQL, browser/Admin code, Desktop configuration, logs,
diagnostics, or backups. Missing/malformed values fail closed. Operational
placement, separation, loss, compromise, and rotation procedures are documented
in `RUNBOOK-LICENSE-CREDENTIAL-ENCRYPTION.md`.

## 6. Generation flow

Generation normalizes the plaintext key, computes the SHA-256 verifier and prefix,
encrypts before insert, persists no plaintext, and returns the raw key only in the
existing one-time authorized generation/batch response. Encryption failure aborts
the insert; there is no plaintext fallback.

## 7. Existing plaintext migration design/status

The SQLite/PostgreSQL migration services process one row at a time, validate the
canonical format and hash, encrypt, decrypt, verify the hash again, then null the
plaintext inside a transaction. Hash mismatches and encryption failures retain
plaintext and return safe record IDs/codes only. The command requires
`--execute`, an explicit `--scope`, and an additional production confirmation.
No production data migration was executed.

## 8. Legacy hash-only behavior

Hash-only records remain claimable and activatable through SHA-256 lookup. Their
full key is not recoverable, no replacement is generated, and Admin shows a clear
disabled/unavailable state.

## 9. Reveal endpoint behavior

`POST /api/v1/admin/licenses/:id/reveal` is a separate Admin-only operation. It
works regardless of lifecycle status, returns only the plaintext key/prefix for
that request, sets `Cache-Control: no-store` and `Pragma: no-cache`, and never
changes ownership, status, expiry, activation, device slots, or entitlement.

## 10. Admin UI behavior

The license list shows prefix, status, ownership, lifecycle metadata, and a
recoverability indicator. `Tampilkan License Key` opens a transient modal with
copy/hide controls. The value is cleared on close, Escape, license change, logout,
unload, after 60 seconds, and when an older in-flight request becomes stale. It is
not written to localStorage, sessionStorage, IndexedDB, URLs, analytics, or logs.

## 11. Audit logging behavior

Every successful reveal emits `LICENSE_KEY_REVEALED` with actor/license context.
The existing audit redaction removes credential-like fields; plaintext,
ciphertext, IV, tag, and encryption key are not written to audit metadata.

## 12. Claim/activation compatibility

Claim, Desktop activation/check-in, device enforcement, and entitlement continue
to query/verify the SHA-256 hash. They do not decrypt or receive encryption
material. Regression tests cover encrypted and legacy records.

## 13. Commerce/batch compatibility

Batch generation still returns one-time keys for manual TokoTelegram stock
handling. Each row is encrypted at rest, while the Admin inventory endpoint now
returns only prefix/metadata and cannot expose transitional plaintext.

## 14. Backup/recovery impact

The existing backup/restore behavior remains compatible and contains encrypted
credential fields when present. `LICENSE_ENCRYPTION_KEY` is explicitly separate
from database and backup encryption secrets. Database restore without it supports
hash-based claim/activation but cannot perform Admin reveal.

## 15. Security negative tests

Covered: tampered ciphertext/IV/tag, wrong key, invalid version, malformed/missing
key, hash mismatch, encryption failure, legacy reveal denial, unauthenticated and
non-Admin denial, ordinary DTO/list/detail/inventory credential exclusion,
no-store headers, safe audit metadata, and reveal rate limiting.

## 16. Targeted test results

- `npx vitest run tests/license_credential_recovery.test.ts`: **11/11 PASS**
- `npm run server:typecheck`: **PASS**
- Admin inline JavaScript syntax check: **PASS**
- `npm run public:build`: **PASS**
- migration command without `--execute`: **refused before database access**

## 17. Global regression results

- `npx vitest run --reporter=dot --silent`: **56 files PASS, 10 skipped; 790 tests PASS, 90 skipped**
- Real Electron isolation gate: **22/22 PASS** when run outside the restricted
  sandbox; the sandbox-only GPU failure was environmental (`ERR_FAILED` before
  page load).
- Backup/restore, claim, activation, entitlement, device, commerce, Admin, and
  public regression tests passed within the suite.

## 18. Public runtime regression results

`npm run public:dev` started both site and isolated preview API. `/`, `/features`,
`/pricing`, `/download`, health, plans, and latest-release endpoints returned HTTP
200. Local unknown/untrusted country input resolved to English as required.

## 19. Known limitations

- Production PostgreSQL data migration remains an explicit operator action.
- Existing hash-only credentials remain non-recoverable by design.
- The historical Electron tests write fixtures under the real `Data/` tree. The
  run created 33 known test entries plus timestamp churn in a few existing test
  files; cleanup was not completed because the environment denied the bounded
  cleanup operation. This prevents a strict untouched-`Data/` closure in this
  run.

## 20. Production migration steps still required

1. Provision a dedicated production `LICENSE_ENCRYPTION_KEY` in the server secret
   manager and a separate recovery copy.
2. Deploy the schema/code.
3. Run the controlled migration only with explicit production authorization.
4. Verify zero plaintext rows, successful decrypt/hash round trips, backup secret
   separation, and audit behavior.

