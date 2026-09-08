# Production License Migration Tooling Remediation Report

Date: 2026-09-07 (Asia/Jakarta)

## 1. Executive summary

**BLOCKED for acceptance; tooling remediation implemented and tested.** No production connection, production migration, or production secret provisioning was performed. The new tooling tests pass. Two acceptance blockers remain: protected Data directory access timestamps changed during this phase, and the final global security scan detected an unrelated cloud credential literal. Neither finding was concealed or bypassed.

## 2. Files changed in this phase

- `web/server/src/security/licenseCredentialCrypto.ts`: status-only key readiness.
- `web/server/src/services/licenseCredentialMigrationService.ts`: PostgreSQL stop-on-first-failure and persisted-state verification.
- `web/server/src/services/licenseMigrationPreflight.ts`: new read-only inventory and dry-run.
- `web/server/src/services/licenseMigrationGates.ts`: new environment, identity, intent, separation, and recovery gates.
- `web/server/src/db/licenseCredentialSchema.ts`: new narrow schema inspection/application.
- `web/server/scripts/migrate-license-credentials.ts`: explicit modes and sanitized operational output.
- `web/server/scripts/backup-production.cjs`: truthful metadata and encryption verification.
- `web/server/scripts/restore-drill.cjs`: truthful plaintext counts.
- `web/server/deployment/RUNBOOK-LICENSE-CREDENTIAL-ENCRYPTION.md`: controlled operator workflow.
- `web/server/deployment/RUNBOOK-BACKUP-AND-RESTORE.md`: corrected plaintext semantics.
- `tests/license_migration_tooling.test.ts`: 17 synthetic tooling tests.
- `tests/setup.ts`: prevent imported operational modules from loading root .env; always use a synthetic test encryption key.
- This report.

Existing unrelated worktree changes were preserved. Historical SQL, Desktop behavior, Admin UI, public content, pricing, entitlement, device limits, and commerce business logic were not edited. Scratch artifacts contain test logs, metadata inventories, and a dedicated synthetic PostgreSQL cluster; the cluster was stopped after testing.

## 3. Original blockers

The original CLI continued after record failures, lacked preflight/dry-run, called broad schema initialization, and backed up rows with inaccurate plaintext metadata. Production identity, key readiness, and independent recovery acknowledgement lacked operational gates.

## 4. Stop-on-first-failure implementation

PostgreSQL execution locks each candidate, validates its canonical hash and format, rejects mixed state, encrypts and round-trip verifies in memory, atomically updates credential fields and nulls plaintext, then re-reads and verifies the persisted state before commit. It stops at the first exception. Later candidates are not attempted. An unexpectedly missing candidate or an invalid concurrent replacement also fails closed.

Sanitized output contains FAILED_LICENSE_ID, FAILURE_CLASS, and MIGRATED_BEFORE_STOP. Failure classes include HASH_MISMATCH, MISSING_HASH, INVALID_LICENSE_FORMAT, MIXED_STATE, ENCRYPTION_FAILURE, DECRYPT_VERIFY_FAILURE, PERSISTENCE_FAILURE, POST_WRITE_VERIFY_FAILURE, and UNEXPECTED_FAILURE. Earlier successful per-row commits may remain. A transport failure during COMMIT has an uncertain outcome and requires investigation, never an automatic retry.

## 5. Preflight implementation

`--preflight` uses a PostgreSQL REPEATABLE READ, READ ONLY transaction. It performs identity and schema inspection plus complete row classification. It reads inventory before migration 003 using a JSON row projection, without applying schema. Output defaults to aggregate counts. Invalid inventory blocks execute. Ordinary plaintext candidates must have a plausible format, canonical hash match, and no existing encrypted metadata.

## 6. Dry-run implementation

`--dry-run` uses the same database-enforced read-only transaction and additionally encrypts/decrypts plaintext candidates in memory. Existing encrypted records authenticate with the supplied key. Synthetic before/after snapshots compare rows, timestamps, schema metadata, constraint definitions, and migration history; all remained semantically unchanged. A pending schema yields EXECUTION_ALLOWED=NO even when inventory simulation succeeds.

## 7. Schema-scope implementation

The only writable schema operation is `--apply-schema`, backed by the actual `003_license_credential_encryption.sql` and its SHA-256 history identifier. The code never calls initializePostgres and never iterates through a writable migration registry. Exact prerequisites 001 and 002 are required. It verifies encryption column types, validated constraint definitions, and migration history. Weakening a named constraint to CHECK(true) is detected. Partial schema and inconsistent/unknown applied history are blocked. Pending unrelated SQL IDs are reported and left untouched. Applied schema returns ALREADY_APPLIED without mutation.

## 8. Backup manifest correction

The encrypted payload and external manifest calculate plaintextLicenseKeysPresent and plaintextLicenseKeyRowCount from actual exported license_key values; any non-null value, including an invalid empty string, counts. plaintextLicenseKeysInBackup now derives YES/NO from that count. License data is preserved. The restore drill reports the actual count instead of hard-coded zero.

Backup extraction uses a repeatable-read, read-only transaction. AES-256-GCM is preserved and the encrypted bundle is decrypted internally for equality verification before writing. The insecure default passphrase was removed: a backup secret must be supplied. The backup script no longer auto-loads root .env, and CLI failures do not emit raw errors. The application encryption key is not added to the payload.

## 9. Production identity gate

Before opening a connection, the CLI checks PostgreSQL engine, explicit scope, expected hostname/database/login and production TLS configuration. Server-side reads corroborate database, session role, public schema, and active TLS; schema history adds the application fingerprint. Wrong identity produces PRODUCTION_IDENTITY_VERIFICATION_FAILED without connection secrets. Tests use a fixed loopback-only synthetic cluster. A simulated production identity passes the logic using synthetic signals without contacting production.

Expected identity settings must come from independently verified deployment records, not be blindly copied from DATABASE_URL. These checks do not replace the next phase's production identity and backup verification.

## 10. Encryption-key readiness gate

PRESENT and FORMAT_VALID are the only returned key-readiness values. Canonical Base64 and exactly 32 decoded bytes are required. Missing, malformed, wrong-length, incorrect, and corrupted-credential cases are covered. No encryption key values were printed. Production keys were not provisioned or used for synthetic migration.

## 11. Key recovery acknowledgement gate

Writes require --confirm-key-recovery-ready, an explicit scope, and exactly one explicit write mode. Production also requires --confirm-production-license-migration. Reuse of available backup/JWT/session secret values is rejected. The flag is an operator acknowledgement; actual vault recovery remains an operational responsibility for the next production phase.

## 12. Mixed-state detection

Plaintext plus any encrypted field, incomplete encrypted metadata, unsupported versions, malformed hashes, and failed encrypted authentication block execution. No side is guessed authoritative. Hash-only rows remain non-recoverable; already encrypted rows are not needlessly re-encrypted.

## 13. Synthetic test scenarios

A fresh PostgreSQL cluster bound to 127.0.0.1 on test port 55439 was created under scratch. Tests use session-local temporary tables or individually created/dropped synthetic databases. No application database or root Data storage was used. The cluster was stopped at the end.

Seventeen tooling tests cover key/identity/recovery gates; truthful encrypted backup and restore artifacts; exact schema application/idempotency; unrelated future migration exclusion; prerequisite and constraint drift; pre-schema inventory; read-only snapshots; valid hash-only/plaintext/encrypted rows; missing hash, mismatch, malformed format, mixed and incomplete state; wrong key and corrupted ciphertext; stopping after an invalid second candidate; persistence and post-write corruption rollback; encryption failure; and CLI preflight/schema/dry-run/execute gates end to end.

## 14. Targeted test results

All 17 tooling tests PASS in the final global run. The initial targeted 15-test run passed before adding the final two cases. Server TypeScript check PASS. Changed tracked files pass whitespace validation. Tests never print synthetic key material in summaries, and backup manifests are checked for key-value exclusion.

## 15. Global regression results

Initial sandbox run: 807 passed, 2 failed, 90 skipped. Failures were an ephemeral fetch bad-port error in Admin tests and inability to launch Electron inside the sandbox. The two isolated retry suites passed all 32 tests with Electron launch access.

Next full run: 811 passed, 90 skipped, 58 suites passed, 10 skipped. During log review an imported legacy cutover module was found to load .env despite its suite being skipped. Test setup was hardened to suppress dotenv configuration and force the synthetic key. This does not erase the earlier incidental environment-file read; no connection or secret value was emitted by it. The separate source-security audit intentionally reads configuration privately for redacted scanning.

Final run after test-isolation hardening: **810 passed, 1 failed, 90 skipped; 57 suites passed, 1 failed, 10 skipped**. There were no dotenv injection log entries. The sole failure is the existing source-security gate detecting CLOUD_CREDENTIAL_LITERAL at `scratch/create_feedbacks_table.cjs:3`. Only the sanitized scanner finding and file metadata were inspected; the value was not opened or printed by this remediation workflow. The file was created at 2026-09-07 15:29:36 UTC during this session, outside this task's edits. It was not modified, removed, or exempted from the scan.

License generation/Reveal, claim, Desktop activation, device enforcement, entitlement, batch/TokoTelegram, backup/restore, Admin, localization, and Electron isolation tests passed. Cloud/production suites stayed disabled. GLOBAL REGRESSION is **FAIL** until the independent credential-literal finding is resolved within appropriate scope.

## 16. Public runtime regression

`npm run public:dev` started the public site and isolated in-memory preview API successfully. Browser verification confirmed Home FREE price and limits, Features, Pricing prices and TokoTelegram links, and Download release information. ID and EN rendering worked; the manual English choice survived reload, then the Indonesian selection was restored. Country policy and unknown-country fallback are covered by passing localization tests. No browser error-level console entries were observed. No purchase or release download was executed. The temporary browser tab and preview processes were closed.

## 17. Root Data and platform.db verification

Metadata inventories before and after covered 6,074 entries, including directories and the protected platform.db. Final comparison found **683 directory LastAccessTime changes under Data**. There were **zero** differences in entry paths/count, lengths, creation times, last-write times, or attributes; **zero file-entry metadata differences**; and **zero platform.db metadata differences**.

The first intermediate comparison showed only the root directory access time changed; the final comparison showed access-time updates across directory entries. Read-only directory enumeration can cause access-time updates. Attribution to enumeration versus another process is not proven. No content write or timestamp-setting command targeted Data or platform.db, and no attempt was made to restore timestamps to conceal the finding. File content was not hashed; metadata equality alone is not a cryptographic content-integrity proof.

Because the owner's boundary explicitly includes all timestamps, **ROOT Data/ MODIFIED: YES (directory access timestamps observed)** and acceptance remains **BLOCKED**. platform.db MODIFIED: NO based on actions and unchanged metadata.

## 18. Remaining limitations

- The strict protected-directory timestamp gate failed; access times were not restored.
- Final security regression is blocked by an unrelated newly created credential-literal file. Its value must be handled privately; this task neither rotates credentials nor changes unrelated files.
- Production identity, deployed key readiness, independent secret recovery, production inventory, fresh production backup and restore readiness remain intentionally unverified.
- Operator maintenance/quiescence is required to avoid unrelated concurrent changes between inventory and per-record transactions.
- Exact historical fingerprints deliberately block drift and require review instead of an automatic baseline adoption.
- Restore drill validates the encrypted logical payload semantically; it is not a full PostgreSQL restore or a PITR guarantee.
- Earlier regressions incidentally loaded .env through a skipped module; subsequent test setup blocks that import behavior. The security scanner separately reads configuration privately for redacted audit purposes.

## 19. Readiness for production migration rerun

**READY TO RERUN CONTROLLED PRODUCTION MIGRATION: NO.** The requested tooling fixes pass their synthetic tests, but the protected timestamp and final global-security gates prevent COMPLETE. Production remains untouched by this task. No production migration should be launched on the basis of this report.

## Closure

| Check | Result |
|---|---|
| PRODUCTION LICENSE MIGRATION TOOLING REMEDIATION | BLOCKED |
| SOURCE CODE MODIFIED | YES |
| PRODUCTION DATABASE MODIFIED | NO |
| PRODUCTION CONNECTION OPENED | NO |
| ROOT Data/ MODIFIED | YES — access timestamps only observed |
| platform.db MODIFIED | NO |
| STOP-ON-FIRST-FAILURE | PASS |
| LATER RECORDS AFTER FAILURE ARE SKIPPED | PASS |
| FAILED ROW PLAINTEXT PRESERVED | PASS — tested rollback cases |
| READ-ONLY PREFLIGHT | PASS |
| FULL INVENTORY CLASSIFICATION | PASS |
| HASH CONSISTENCY PREFLIGHT | PASS |
| INVALID/MIXED STATE DETECTION | PASS |
| DRY-RUN | PASS |
| DRY-RUN DATABASE MUTATION | NO |
| DRY-RUN MIGRATION-HISTORY MUTATION | NO |
| SCHEMA MIGRATION SCOPE | PASS |
| ONLY AUTHORIZED CREDENTIAL MIGRATION APPLIED IN TEST | PASS |
| UNRELATED MIGRATIONS LEFT UNTOUCHED | PASS |
| BACKUP MANIFEST PLAINTEXT DETECTION | PASS |
| BACKUP MANIFEST HARD-CODED CLAIM REMOVED | YES |
| PRODUCTION IDENTITY GATE | PASS — synthetic |
| AMBIGUOUS ENVIRONMENT FAILS CLOSED | PASS |
| ENCRYPTION KEY READINESS CHECK | PASS |
| SECRET VALUE PRINTED | NO |
| KEY RECOVERY ACKNOWLEDGEMENT GATE | PASS |
| EXECUTE REQUIRES EXPLICIT INTENT | YES |
| IDEMPOTENCY | PASS |
| SYNTHETIC MIGRATION TESTS | 17 passed |
| TARGETED TESTS | PASS |
| GLOBAL REGRESSION | FAIL — 810 passed, 1 external security finding, 90 skipped |
| ELECTRON ISOLATION | PASS |
| npm run public:dev | PASS |
| PUBLIC PREVIEW API | PASS |
| HOME | PASS |
| FEATURES | PASS |
| PRICING | PASS |
| DOWNLOAD | PASS |
| ID/EN LOCALIZATION | PASS |
| LICENSE REVEAL | PASS |
| CLAIM | PASS |
| DESKTOP ACTIVATION | PASS |
| DEVICE ENFORCEMENT | PASS |
| ENTITLEMENT | PASS |
| BATCH / TOKOTELEGRAM | PASS |
| BACKUP | PASS — synthetic encrypted artifacts and restore drill |
| READY TO RERUN CONTROLLED PRODUCTION MIGRATION | NO |
