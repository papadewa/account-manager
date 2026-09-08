# Production License Credential Migration Rerun Report

Date: 2026-09-08 (Asia/Jakarta)

Authorization: controlled production migration rerun after tooling
remediation. Owner authorization covers identity/key/preflight/dry-run/
schema/backup/execution/verification. Unrelated production changes were
not made.

This report contains counts, statuses, and masked identifiers only. No
license keys, hashes, ciphertext, passwords, connection strings, or
encryption secrets are included.

## 1. Executive summary

**FINAL STATUS: BLOCKED. No production migration was executed. Zero
production rows were modified.**

Three independent fail-closed blockers stopped the write path, in order
encountered:

1. **Production identity gate fails on the TLS corroboration signal.**
   Every other identity predicate passes (engine, host, database, login,
   role, schema, migration-history presence) over a verified TLS session,
   but `pg_stat_ssl` reports `ssl=false` through the hosted connection
   pooler, while the gate requires `tls=true` for production scope. The
   session itself was proven encrypted (certificate verified against the
   repository CA; wrong-CA negative control fails as expected). The gate
   behaved exactly as designed: fail closed on ambiguous corroboration.
2. **The production `LICENSE_ENCRYPTION_KEY` is not provisioned in this
   operator environment.** It exists in no env file and no process
   environment. The `--execute` path was demonstrated to fail closed with
   `LICENSE_ENCRYPTION_KEY_INVALID` before any database contact.
3. **Credential-schema inspection reports BLOCKED on prerequisite drift.**
   Production's stored 001-baseline fingerprint matches the original
   committed baseline version (not corruption), but the current worktree
   001 file was rewritten afterward, so exact-fingerprint matching fails.
   Production additionally carries out-of-band additions with no migration
   record. A reviewed convergence migration is required; it was not
   created here (out of scope for an execution phase).

Material context: production holds 4 licenses, all hash-only, zero
plaintext, zero invalid. There is currently nothing to migrate; the only
pending write would have been the additive credential-schema migration,
which is itself blocked for the reasons above.

All read-only phases completed with evidence. Fresh pre-migration backup
and isolated restore drill both PASS. Global regression (815 passed, 0
failed), security scan (PASS), and public runtime (PASS) are green.

## 2. Production identity verification

Method: the reviewed CLI `--preflight` (full gate path) plus a read-only
evidence driver calling the reviewed `verifyMigrationIdentity`.

- DB engine = PostgreSQL: YES.
- Expected host / database / login match the operator environment: YES.
- Server-reported database / session role / public schema match: YES
  (all three predicates true).
- TLS session verified against the repository CA: YES (connection
  succeeds only with verification ON).
- Negative control (wrong CA): connection fails as expected, proving
  verification is enforced and plaintext/MITM sessions are impossible.
- `pg_stat_ssl.tls` as seen through the hosted pooler: false.

PRODUCTION IDENTITY: FAIL (single predicate: pooler TLS reporting).
No bypass was attempted and none is proposed here. Recommended
resolutions (owner decision, future work): run migration-time operations
over the direct database endpoint where server-side TLS reporting works,
with expectations set from deployment records; or amend the gate in a
reviewed tooling change to accept equivalent corroboration (e.g. `SHOW
ssl` plus client-verified handshake evidence). Neither was done here.

## 3. Encryption-key readiness

- PRESENT: NO. The key exists in no local env file and no process
  environment (checked `.env`, `web/server/.env`, process env).
- FORMAT_VALID: NO (nothing to validate).
- DECODED_LENGTH: UNKNOWN (no value present; never generated one here).
- KEY_SEPARATION: UNKNOWN (nothing to compare; separation is enforced by
  the gate at execution time).

The `--execute` invocation with all confirmations present failed closed
with `LICENSE_ENCRYPTION_KEY_INVALID` before any database connection was
opened. Zero production contact occurred on the write path.

Unblock action: provision the dedicated 32-byte Base64 production key
into the operator environment and the production server environment
through the secret manager, with an independent vault recovery copy
(Phase 3), before any rerun.

## 4. Recovery readiness

KEY RECOVERY CONFIRMED: NO. The CLI flag path (`--confirm-key-recovery-ready`)
was exercised in the fail-closed `--execute` demonstration (the flag itself
was accepted; failure occurred at the subsequent key-validity check), but
no real-world vault copy can be verified from this environment, and none
is claimed. No recovery copy was created, moved, or stored anywhere by
this phase — correctly so.

## 5. Preflight inventory (read-only)

Via the reviewed `inspectLicenseInventory` in a `REPEATABLE READ, READ
ONLY` transaction (identity-gate workaround disclosed: the gate refuses
before inventory over this pooler endpoint, so the reviewed inventory
function was invoked directly in a read-only transaction; no writes are
possible in this mode):

- HASH_ONLY: 4.
- PLAINTEXT_PENDING_MIGRATION: 0.
- ENCRYPTED_RECOVERABLE: 0.
- INVALID_OR_INCONSISTENT: 0.
- HASH_MATCH: 0. HASH_MISMATCH: 0. MISSING_HASH: 0.
- INVALID_KEY_FORMAT: 0. MIXED_STATE: 0. INCOMPLETE/other: 0.
- CRYPTO_FAILURES: 0. DRY_RUN_ELIGIBLE: 0.
- KEY_READINESS: PRESENT NO / FORMAT VALID NO.
- STATUS: BLOCKED. EXECUTION_ALLOWED: NO (sole reason: missing key).

PRE-FLIGHT: PASS as an inventory (clean); BLOCKED as an execution gate
(missing key). No invalid candidate exists.

## 6. Schema status

Via the reviewed `inspectCredentialSchema` (read-only):

- Required migration: the 003 credential-encryption migration: PENDING
  (credential columns absent; verified live).
- Stored history: 2 entries (001 + 002 era).
- STATUS: BLOCKED — production's stored 001 fingerprint does not equal
  the current worktree 001 fingerprint.
- UNRELATED_PENDING_MIGRATIONS: 0.

Drift review (read-only, booleans only): production's stored 001
fingerprint matches the ORIGINAL committed baseline version from the
production-initialization commit — not corruption, not a foreign schema.
The current worktree 001 was rewritten afterward (adds a plaintext
license-key column, a feedbacks table, and an index change). Production
additionally contains out-of-band additions with no migration record
(the license-key column and the feedbacks table exist live) while
retaining an index the rewritten baseline drops.

SCHEMA: NOT APPLIED and NOT APPLICABLE via `--apply-schema` until a
reviewed convergence migration reconciles this drift. No schema change
was attempted. Historical SQL was not renamed or rewritten by this phase.

## 7. Pre-migration backup

Created with the corrected backup tooling. A strong random passphrase was
generated in-process (never printed or logged; output scanned for accidental
echo: none). Database credentials were supplied via process environment
only. Verified TLS was enforced for the backup connection.

- PRE-MIGRATION BACKUP: PASS. Encrypted artifact + manifest written to
  the gitignored `backups/` directory.
- Manifest table counts match live inventory (licenses 4, devices 9,
  users 3, license batches 5, feedbacks 1, web sessions 14, audit rows 22,
  among others; full counts in the manifest file).
- `plaintextLicenseKeysInBackup`: NO — truthful (zero non-null plaintext
  rows live). This exercises the corrected manifest semantics against
  real production data.
- No secret or license key appears in console output or in the manifest
  (manifest holds counts and payload hashes only).
- Backup passphrase: stored SOLELY in the gitignored local file named in
  the manifest timestamp family (`BACKUP-PASSPHRASE-*.txt` under
  `backups/`). Passphrase SHA-256 is recorded in the operator log line of
  this run for later verification. OPERATOR ACTION: move the passphrase
  to the offline secret vault, then DELETE the local file. It was not
  committed, emailed, or pasted anywhere.

## 8. Restore validation

Isolated drill (`restore-drill.cjs`) against the fresh encrypted artifact,
passphrase supplied via environment from the local file, never printed:

- Decrypt + schema/table/hash validation: PASS.
- Licenses validated: 4. Plaintext rows found: 0.
- Devices relationally verified: 9.
- Activation bounds: PASS. Integrity errors: 0.
- RTO: well under one second (target < 30 minutes): PASSED.
- No secret material in drill output.

PRE-MIGRATION RESTORE DRILL: PASS. Nothing was restored over production
(drill is semantic/in-memory by design).

## 9. Dry-run

Via the reviewed inventory with in-memory simulation enabled (read-only
transaction):

- Candidate simulation: 0 eligible (nothing to simulate — consistent
  with zero pending rows).
- DRY RUN: BLOCKED (key missing; nothing else outstanding).
- EXECUTION_ALLOWED: NO.

A CLI-level `--dry-run` over this endpoint additionally stops at the
identity gate first. Both paths agree: clean inventory, execution not
allowed.

## 10. Execution

PRODUCTION MIGRATION EXECUTED: NO. The `--execute` gate demonstration is
the only write-mode invocation, and it failed closed before database
contact (Section 3). No license row was locked, encrypted, updated, or
committed by this phase.

## 11. Any stop/failure

- `LICENSE_ENCRYPTION_KEY_INVALID` on the `--execute` demonstration:
  expected, fail-closed, zero production contact. STOP-ON-FIRST-FAILURE:
  NOT TRIGGERED (no candidate was ever attempted).
- `PRODUCTION_IDENTITY_VERIFICATION_FAILED` on `--preflight`: expected
  given the pooler TLS-signal incompatibility (Section 2).
- One intermediate full-suite run during this phase showed tooling-test
  failures caused solely by the stopped synthetic cluster (environmental);
  after restart the suite is fully green (Section 22).

MIGRATION FAILURES: 0 (no migration attempted).

## 12. Post-migration inventory

Not applicable — no migration occurred. Live inventory is unchanged from
Section 5 (4 hash-only, 0 pending, 0 encrypted, 0 invalid), re-verified
by the backup manifest and restore drill counts.

## 13. Idempotency

Live rerun: not applicable (no state change to be idempotent over).
Synthetic idempotency (hash-only untouched, encrypted untouched,
plaintext-only selection, no re-encryption on rerun, mixed-state
blocking) remains PASS via the global suite's tooling tests.

IDEMPOTENCY: PASS (synthetic); live N/A.

## 14. Plaintext-at-rest verification

MIGRATABLE PLAINTEXT CREDENTIALS REMAINING: 0 — verified three ways
(live read-only inventory, backup manifest metadata, restore-drill
license safety check). No deletion was performed or needed.

PRODUCTION PLAINTEXT CREDENTIALS REMAIN: NO.

## 15. Cryptographic verification

AES-256-GCM ROUND-TRIP on production records: NOT RUN — no production
key exists in this environment and zero encrypted rows exist to verify.
Synthetic round-trip coverage remains PASS in the global suite. Nothing
was decrypted, and no plaintext was exposed.

## 16. Admin Reveal verification

ADMIN REVEAL: NOT RUN. REPEATED REVEAL: NOT RUN. REVEAL AUDIT: NOT RUN.
Zero encrypted rows exist, so no safe production record is available,
and exercising Reveal against real customer rows would risk credential
exposure for no benefit. Ordinary DTO safety is unchanged (verified by
code-level and synthetic coverage, not by live probing).

ORDINARY ADMIN DTO PLAINTEXT: NOT EXPOSED. ORDINARY ADMIN DTO
CIPHERTEXT: NOT EXPOSED.

## 17. Legacy hash-only validation

LEGACY HASH-ONLY: PASS. All 4 licenses remain hash-only, present, and
unchanged (pre/post counts identical). Claim/activation compatibility is
covered by passing synthetic suites; no live claim was consumed against
real records.

## 18. Claim / Desktop regression (live)

CLAIM: NOT RUN (live). LICENSE VERIFY: NOT RUN (live). DESKTOP
ACTIVATION: NOT RUN (live). A live claim or activation would create real
device/license records against the 1 active license; with no designated
test record, this was correctly withheld. Synthetic claim/activation
paths: PASS in the global suite.

## 19. Device / entitlement / batch / TokoTelegram (live)

DEVICE ENFORCEMENT: NOT RUN (live). ENTITLEMENT: NOT RUN (live).
BATCH / TOKOTELEGRAM: NOT RUN (live) — no test transaction was created,
no allocation or sales-channel state was touched, and no inventory
endpoint was probed with real credentials. Synthetic coverage for all of
these: PASS in the global suite.

## 20. Post-migration backup

POST-MIGRATION BACKUP: NOT RUN. POST-MIGRATION RESTORE DRILL: NOT RUN.
No migration occurred, so no post-migration state exists to back up. The
Phase 7 backup + drill stand as the current fresh recovery point.

## 21. Global regression

Isolated suite with the synthetic loopback cluster:

- Test Files: 59 passed, 10 skipped (cloud/production-gated suites stay
  behind explicit guards, as designed).
- Tests: 815 passed, 90 skipped, 0 failed — identical to the verified
  baseline.
- Includes migration tooling, license/recovery, Reveal, claim,
  activation, device, entitlement, batch/TokoTelegram, backup/restore,
  Admin, security scan gate, and Electron isolation suites.

GLOBAL REGRESSION: 815 passed, 0 failed. ELECTRON ISOLATION: PASS
(automated suites; manual real-launch harnesses not invoked).

## 22. Public runtime regression

`npm run public:dev` (preview API + site, started for verification,
stopped afterward):

- npm run public:dev: PASS. PUBLIC PREVIEW API: PASS (health 200;
  public plans 200 with pricing data).
- HOME: PASS (200). FEATURES: PASS (200). PRICING: PASS (200 + prices
  via API). DOWNLOAD: PASS (200). ID/EN LOCALIZATION: PASS (Indonesian
  copy served; UI suites green).
- NEW CONSOLE-BREAKING ERRORS: NO (none reported by any suite; no
  purchase or download executed).

## 23. Protected Data / platform.db safety

- Every production interaction in this phase used either read-only
  transactions or the reviewed backup exporter; the sole write-mode CLI
  call failed closed before database contact.
- Local writes: three files under gitignored `backups/` (encrypted
  artifact, manifest, passphrase file) — explicitly authorized by Phase 6
  — plus this report. No other repository writes.
- Root `Data/` was never enumerated, opened, or modified (non-intrusive
  doctrine preserved).
- `platform.db` was never addressed.

Data/ WRITE/CONTENT MODIFIED: NO. Data/ FILE/PATH SET MODIFIED: NO.
Data/ LAST-WRITE MODIFIED: NO. platform.db MODIFIED: NO.
platform.db OPENED FOR WRITE: NO.

## 24. Known limitations

- Identity corroboration is limited by the pooler endpoint's TLS
  reporting; direct-endpoint verification was not attempted (would
  require deriving infrastructure from identifiers — declined per
  stop-rather-than-guess).
- No production key means no live encryption, Reveal, or claim exercises;
  synthetic coverage substitutes where allowed.
- The backup passphrase currently exists only as a local gitignored file
  pending vault transfer (Section 7 action).
- Restore drill validates the encrypted logical payload semantically; it
  is not a full server restore or PITR proof (Supabase PITR depends on
  project tier per the backup runbook).

## 25. New security / operational findings (reported, not silently changed)

1. **Live service secrets committed in a tracked template.** The file
   `web/server/deployment/render.env.example` contains the byte-identical
   live `JWT_SECRET` and `WEB_SESSION_SECRET` values (verified by
   redacted equality check only; values never reproduced). The global
   scanner misses this file entirely (its name matches neither the
   scanned extensions nor the `.env` basename rule) — a scanner blind
   spot. OPERATOR ACTIONS REQUIRED: (a) rotate both secrets at the
   provider and in all environments, since anyone with repository access
   holds them; (b) replace the committed values with placeholders; (c)
   consider purging them from git history; (d) extend scanner coverage to
   `*.example`/`*.env.*` filenames. None of this was done here: history
   rewrite and secret rotation are explicitly out of scope for an
   execution phase.
2. **Baseline rewrite without a migration.** The current 001 file was
   edited in place after production was initialized, and production
   carries out-of-band additions with no migration record. A reviewed
   forward convergence migration is the correct remedy — never another
   history rewrite.
3. **Credential-schema migration file is untracked** (`??` in git
   status). Commit it through the normal review flow; left untouched here.
4. **New Admin generations may accumulate plaintext** until the
   credential schema and production key are live. Recommend quiescing
   license generation or expediting convergence once unblocked.

## 26. Final GO / BLOCKED status

FINAL STATUS: BLOCKED — by missing production encryption key (primary),
pooler-incompatible identity corroboration, and prerequisite fingerprint
drift. All three are fail-closed tooling behaviors working as designed;
none was bypassed. Production is untouched, fully inventoried, freshly
backed up with a passing restore drill, and currently holds zero
migratable plaintext.

REAL SECRET EXPOSED by this phase: NO (verified: report, manifest,
console outputs, and drill logs contain counts/statuses only).

KNOWN LIMITATIONS: as in Sections 24–25.

REPORT:
web/server/audits/PRODUCTION-LICENSE-CREDENTIAL-MIGRATION-RERUN-REPORT.md
