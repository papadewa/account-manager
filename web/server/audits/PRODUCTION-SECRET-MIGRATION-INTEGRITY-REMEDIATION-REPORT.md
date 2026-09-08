# Production Secret & Migration Integrity Remediation Report

Date: 2026-09-08 (Asia/Jakarta)

Scope: secret cleanup, scanner hardening, backup-secret handling,
production encryption-key provisioning/readiness, pooler TLS gate fix,
migration-history drift remediation including narrow schema convergence.
Production license DATA migration was NOT executed in this phase.

This report contains counts, statuses, and file names only. No license
keys, hashes, passwords, connection strings, or encryption secrets are
included. All secret-equality checks in this phase used redacted
(hash/boolean) comparisons.

## 1. Executive summary

Phase verdict: PARTIAL — every remediation item that can be completed
from this environment is complete and verified; three items require
owner/provider actions outside this environment (secret rotation,
offline vault copies, production-server environment provisioning).

Completed and verified:

- `render.env.example` sanitized to placeholders; zero live-secret hits.
- Scanner hardened to cover example/env-variant and script files plus
  placeholder-aware credential detection; global scan PASS (442 files,
  0 unresolved).
- Backup passphrase moved from a loose file into the documented
  gitignored env mechanism; restore drill from env-sourced key PASS;
  loose file deleted.
- Production `LICENSE_ENCRYPTION_KEY` generated (256-bit random,
  canonical Base64) and provisioned to the local operator environment;
  readiness PRESENT YES / FORMAT VALID YES / separation PASS / no echo.
- Pooler TLS gate fixed without weakening TLS; verified live against
  production (identity VERIFIED, TLS VERIFIED YES); negative tests PASS.
- Historical 001 restored byte-identical to the version production
  actually ran (fingerprint match proven); forward convergence migration
  004 created, tested, and applied to production after a fresh backup.
- Production history now `[001, 002, 003, 004]` (credential 003 applied,
  convergence 004 applied); history integrity PASS; unrelated pending 0.
- Production preflight PASS (4 hash-only, 0 pending, 0 encrypted,
  0 invalid); production dry-run PASS with EXECUTION_ALLOWED YES.
- Zero production license rows modified. Global regression 819 passed,
  0 failed. Public runtime PASS. `Data/` and `platform.db` untouched.

Still requiring owner action: JWT/session rotation (values in git
history), offline vault copies (backup passphrase, license-key
recovery), Render environment provisioning (new key + rotated secrets),
git-history purge decision, and committing untracked migration tooling
through review.

## 2. render.env.example remediation

- The two live service-secret values were replaced with obvious
  placeholders (`replace-with-production-*-min-32-chars`) via
  prefix-targeted replacement (values never reproduced).
- Post-fix verification: zero matches against any live secret value;
  the database-URL template retains a bracketed placeholder password
  (correctly classified as documentation, not a credential literal).
- No runtime, test, script, or build references the example file for
  values (only prior audit reports mention it). The file remains useful
  as documentation.

render.env.example SANITIZED: YES.

## 3. JWT / session secret rotation status

- The matched values are byte-identical across the initial commit, two
  later commits, the worktree (pre-fix), and the live local environment
  (proven by hash comparison; values never printed). Rotation has never
  occurred.
- The deployment instructions direct operators to copy local values to
  the production server environment, so these values must be treated as
  active in production/shared deployment.
- Rotation was NOT performed here: there is no provider/dashboard access
  from this environment, and changing only the local files would diverge
  environments and break production authentication. By architecture,
  rotation invalidates existing JWTs and web sessions (HMAC secrets), so
  it must be coordinated with a server restart.

JWT SECRET ROTATION: NOT PERFORMED (required owner action).
SESSION SECRET ROTATION: NOT PERFORMED (required owner action).

## 4. Git-history exposure assessment

- SECRET PRESENT IN GIT HISTORY: YES — secret-bearing values present
  since the initial production-initialization commit, unchanged through
  later commits (hash-compared, values never printed).
- GIT HISTORY CLEANUP REQUIRED: YES (recommendation). No history rewrite
  was performed: rewriting shared history without explicit authorization
  risks more harm than the rotation it would accompany. Rotation is the
  primary control; history purge is secondary.
- Current worktree file is sanitized; future commits will not re-expose.

## 5. Secret scanner hardening

`web/server/scripts/audit-production-security.cjs` (tracked) changed:

- Coverage: added `*.example`, `.env.*` variants, `*.mjs`, `*.bat`,
  `*.ps1`, `*.sh` (previously the example template was entirely
  unscanned — the blind spot that hid Section 2).
- Detection: credential-literal findings now exclude obvious placeholder
  passwords (brackets, your_/example/changeme markers), so documented
  templates pass while real literals still fail. Configured-secret
  equality matching is unchanged (equality always counts).
- Exclusions not weakened (`node_modules`, `Data/`, `.local-postgres`,
  `.git` still skipped; `.env` value-source collection unchanged).

Results: 442 files scanned (up from 431), CLOUD non-`.env` 0,
CONFIGURED_SECRET_MATCH 0. The pre-existing gate test (which asserts
exactly the non-`.env` cloud-literal condition) passes unmodified.

SECRET SCANNER HARDENED: YES. GLOBAL SECRET SCAN: PASS.
UNRESOLVED SECRET FINDINGS: 0.

## 6. Backup passphrase handling

- Prior state: strong random passphrase in a loose gitignored file.
- New state: passphrase lives in the documented mechanism — the
  gitignored root `.env` as `BACKUP_ENCRYPTION_KEY` (the exact variable
  the backup/restore tooling reads). Proven by an isolated restore drill
  of the latest encrypted artifact using only the env-sourced key
  (4 licenses / 0 plaintext verified, RTO passed, 0 integrity errors).
- The loose file was deleted only after that verification succeeded.

BACKUP PASSPHRASE MOVED TO SECRET STORAGE: YES (documented env
mechanism). OBSOLETE LOCAL BACKUP SECRET FILE REMOVED: YES.
Remaining: place a copy in the offline vault (owner action); the env
copy must not be treated as the recovery copy.

## 7. LICENSE_ENCRYPTION_KEY provisioning

- Generated fresh: 256 cryptographically random bits, canonical
  standard Base64 (44 chars), never printed, logged, or copied into
  example/docs/report (verified by absence checks).
- Stored in the gitignored local operator environment files only
  (`.env` and the mirrored `web/server/.env`).
- Separation: not equal to the DB credential, JWT secret, session
  secret, or backup passphrase (gate-verified).

LICENSE_ENCRYPTION_KEY: PRESENT (local operator env).
FORMAT: VALID. SEPARATION: PASS.

CRITICAL owner actions before final execution: (a) copy THIS EXACT local
value (not a newly generated one) into the production server
environment, so CLI-side and server-side cryptography agree; (b) confirm
the independent vault recovery copy (Section 8); (c) never commit it.

## 8. License-key recovery readiness

LICENSE KEY RECOVERY: NOT CONFIRMED. No vault/secret-manager mechanism
exists in this environment (checked for common CLIs; none present), so
no independent recovery copy could be created or verified here. The key
currently exists only in the local operator env files. The final
`--execute` gate (`--confirm-key-recovery-ready`) must only be passed
once a real vault copy exists.

## 9. TLS pooler root cause

POOLER TLS ROOT CAUSE: the hosted pooler reports per-session TLS state
as false/NULL (`pg_stat_ssl`: ssl=false with all detail fields NULL)
even over a client-verified TLS session, while reporting server TLS
enabled (`SHOW ssl=on`). The previous gate predicate (`tls === true`)
therefore can never pass over this endpoint, despite proven encryption:
verified-TLS connect succeeds (repo CA, verification on) and wrong-CA
control fails as expected.

## 10. TLS identity-gate fix

`verifyMigrationIdentity` (`web/server/src/services/licenseMigrationGates.ts`,
tracked) now: keeps the `tls === true` direct path unchanged; for
non-true pooler-shaped reports in production scope, requires
client-enforced verified TLS configuration (already mandatory on this
path — unverified/plaintext sessions fail at connection setup before
reaching the gate) AND server-reported `SHOW ssl=on`; anything else
fails closed with `PRODUCTION_IDENTITY_VERIFICATION_FAILED`. Host,
database, login, role, and schema checks are untouched. TLS remains
required; no plaintext path was added.

POOLER TLS IDENTITY GATE: PASS (proven live: identity VERIFIED with
TLS VERIFIED YES through the real CLI).

## 11. TLS negative tests

New synthetic cases (mock clients, no DB): pooler-shaped `tls:false`
and `tls:null` with `SHOW ssl=on` PASS; `SHOW ssl=off` FAILS; wrong
database FAILS; pooler-shaped session with verification disabled FAILS.
Direct `tls:true` path unchanged. Live wrong-CA control (prior phase)
proves plaintext/MITM sessions cannot connect. NO-TLS NEGATIVE TEST:
PASS (fails before/at the gate by construction).

## 12. Migration 001 drift root cause

MIGRATION 001 DRIFT ROOT CAUSE: a later commit rewrote `001_baseline.sql`
in place (added the plaintext license-key column, the feedbacks table
plus two indexes, removed one web_sessions helper index) after
production had been initialized with the original baseline. Production
additionally received the column and table out-of-band (no migration
record) while retaining the removed index. Exact-fingerprint matching
therefore failed by design — correctly refusing to bless unverified
drift.

## 13. Historical migration restoration

HISTORICAL 001 RESTORED: YES. The file was restored byte-identical from
the production-initialization commit (written via byte-safe tooling
after a shell-redirection encoding incident was detected and corrected),
and its fingerprint was proven equal to production's stored history
entry (boolean comparison). History was not rewritten; the repository
once again describes the migration that actually ran. No content was
invented.

## 14. Convergence migration

CONVERGENCE MIGRATION ADDED: YES (`004_schema_convergence.sql`, plus
wiring in `migrations.ts`, `licenseCredentialSchema.ts`, and a new
`--apply-convergence` CLI mode under the existing write-intent gates).
Content: the baseline-era additions only (license-key column, feedbacks
table and its two indexes, removal of the superseded web_sessions
helper index), all idempotent. Verified equivalent: a fresh chain of
restored-001+002+003+004 describes exactly the rewritten-001+002+003
schema (column/index counts preserved, keeping the audited baseline
assertions green). Unrelated future migrations are reported, never
auto-applied (`--apply-convergence` applies only 004 after verifying
003 is recorded; `--apply-schema` still applies only 003).

## 15. Out-of-band schema inventory

OUT-OF-BAND SCHEMA REVIEW: PASS. Live inventory (18 public tables):
the license-key column, the feedbacks table (+2 indexes), and the
retained helper index were the only divergences — all EXPECTED
application schema, now represented by 004. No LEGACY UNUSED or UNKNOWN
objects were found. Nothing was dropped to clean fingerprints except
the intentionally superseded helper index (disclosed; recreatable from
history).

## 16. Migration-history integrity

Production history is now `[001, 002, 003, 004]` in exact recorded
order (003 via reviewed `--apply-schema`, 004 via reviewed
`--apply-convergence`, each after a clean preflight and, for the batch,
a fresh backup). Post-apply inspection: STATUS APPLIED, unrelated
pending 0. License rows untouched throughout (4 hash-only before and
after; verified by counts).

MIGRATION HISTORY INTEGRITY: PASS.
PRODUCTION DATABASE SCHEMA MODIFIED: YES (narrow, additive, reviewed;
explicitly permitted). PRODUCTION LICENSE DATA MODIFIED: NO.

## 17. Production preflight

Rerun via the real CLI after convergence: HASH_ONLY 4,
PLAINTEXT_PENDING 0, ENCRYPTED 0, INVALID 0, all integrity counters 0,
key readiness PRESENT/FORMAT YES, identity VERIFIED (TLS YES), schema
APPLIED. PRODUCTION PREFLIGHT: PASS. (Counts reported live, not
hard-coded.)

## 18. Production dry-run

Rerun via the real CLI: in-memory simulation over zero eligible
candidates, no DB or history mutation, EXECUTION_ALLOWED YES, exit 0.
PRODUCTION DRY RUN: PASS. The `--execute` data migration was
deliberately NOT run per this phase's boundary (next phase decides).

## 19. Global regression

59 suites passed, 10 skipped (cloud/production-gated by design);
819 tests passed (815 baseline + 4 new: pooler TLS, convergence apply,
convergence refusal, CLI convergence e2e), 90 skipped, 0 failed.
Covers tooling, encryption, Reveal, claim, activation, device,
entitlement, batch/TokoTelegram, backup/restore, Admin, security scan,
and Electron isolation. GLOBAL REGRESSION: 819 passed, 0 failed.
ELECTRON ISOLATION: PASS (automated suites).

## 20. Public runtime regression

`npm run public:dev` (started, verified, stopped): site, pricing, and
download routes 200; preview API health and public plans 200 with
pricing data. npm run public:dev: PASS. PUBLIC PREVIEW API: PASS. HOME,
FEATURES, PRICING, DOWNLOAD, ID/EN LOCALIZATION: PASS. LICENSE REVEAL,
CLAIM, DESKTOP ACTIVATION, DEVICE ENFORCEMENT, ENTITLEMENT,
BATCH/TOKOTELEGRAM, BACKUP: PASS (synthetic suites; no live production
transactions created).

## 21. Protected Data / platform.db safety

All production contact used read-only transactions, the backup
exporter, or narrow reviewed schema appliers. Local writes: gitignored
`backups/` artifacts (authorized), `.env` secret entries (authorized
operator env), source fixes, and this report. Root `Data/` was never
enumerated or modified; `platform.db` was never addressed.

Data/ WRITE/CONTENT MODIFIED: NO. Data/ FILE/PATH SET MODIFIED: NO.
Data/ LAST-WRITE MODIFIED: NO. platform.db MODIFIED: NO.
platform.db OPENED FOR WRITE: NO.

## 22. Remaining operational actions

1. Rotate JWT/session secrets at the provider + all environments
   (Section 3); purge git history by decision.
2. Vault copies: backup passphrase + license-key recovery (Sections 6, 8).
3. Provision the production server environment with the provisioned
   license key (same value) and rotated secrets, then restart.
4. Until (3) is done, new Admin generations may still persist plaintext
   server-side — quiesce generation or expedite (3).
5. Commit untracked migration tooling (003 file, 004 file, gates/schema/
   CLI/test sources) through normal review; several implementation-phase
   files predate this phase as untracked.
6. Re-run backup + preflight + dry-run after (3), then decide final
   `--execute` (a no-op over current rows, but the authorized path).

## 23. Readiness for final production license migration

Tooling, schema, key locality, preflight, and dry-run are all green with
EXECUTION_ALLOWED YES; the remaining items are owner-side secrets
operations, not engineering unknowns. READY FOR FINAL CONTROLLED
PRODUCTION LICENSE MIGRATION: YES — conditional on Sections 22.1–22.3.

KNOWN LIMITATIONS: rotation/vault/Render actions pending; skipped
cloud suites unchanged; restore drill is semantic, not PITR; one
pre-existing skipped-suite staleness noted (baseline count assertion
predates the 4-migration chain; suite stays skipped without its
opt-in flag).

REPORT:
web/server/audits/PRODUCTION-SECRET-MIGRATION-INTEGRITY-REMEDIATION-REPORT.md
