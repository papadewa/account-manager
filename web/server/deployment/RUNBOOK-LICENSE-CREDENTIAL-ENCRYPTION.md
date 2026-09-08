# Runbook: Controlled License Credential Migration

Scope: authoritative PostgreSQL only. Never use SQLite as the migration source or rollback target. This runbook defines future execution; tooling remediation does not authorize production execution.

## Secret readiness and recovery

`LICENSE_ENCRYPTION_KEY` must be 32 cryptographically random bytes encoded as canonical standard Base64. Provision it through the production secret manager without printing it. Never use a password or reuse JWT, session, OAuth, database, or backup secrets. Keep an independently recoverable copy in a separate access-controlled vault. The CLI prints only presence and format status. It does not provision or back up secrets.

Loss of this key prevents encrypted Admin Reveal. Hash-based verification remains independent. Never regenerate legacy keys. Rotation requires a separately reviewed decrypt/re-encrypt migration.

## Explicit operator environment

The CLI does not load `.env`. Supply the approved server environment through the secret manager/session. Required settings:

- `DB_ENGINE=postgres`, `DB_SCOPE=production`, `NODE_ENV=production`.
- `DATABASE_URL` supplied privately; never echo it.
- `DATABASE_SSL=true`, `DATABASE_SSL_REJECT_UNAUTHORIZED=true`; `DATABASE_CA_FILE` where required by the existing PostgreSQL configuration.
- `LICENSE_MIGRATION_EXPECTED_HOST`: independently verified production endpoint hostname.
- `LICENSE_MIGRATION_EXPECTED_DATABASE`: independently verified database name.
- `LICENSE_MIGRATION_EXPECTED_USER`: connection login, including pooler suffix where applicable.
- `LICENSE_MIGRATION_EXPECTED_ROLE`: expected PostgreSQL session role (may differ from pooler login).
- `LICENSE_ENCRYPTION_KEY`: secret manager value.

Do not derive expected identity settings blindly from the connection string. Verify them against approved deployment records. The CLI corroborates host/login/database configuration, server database/session role/public schema, verified TLS, and exact reviewed migration fingerprints. It rejects ambiguous identity before mutation. No identity strings or connection credentials are printed.

Local synthetic tests require `DB_SCOPE=test`, `NODE_ENV=test`, and loopback hostname. There is no local/test bypass for remote targets. Production TLS is never disabled by a CLI flag.

## Preflight and dry-run

```text
npm run server:migrate-license-credentials -- --preflight
npm run server:migrate-license-credentials -- --dry-run
```

Both modes use a repeatable-read, READ ONLY PostgreSQL transaction. Neither applies schema nor updates records/history. They inventory all licenses and detect malformed/missing hashes, format failures, mixed plaintext/encrypted state, incomplete metadata, unsupported versions, and encrypted authentication failures. Dry-run also encrypts/decrypts eligible plaintext in memory. Counts only are printed; invalid inventory blocks execution. Existing encrypted rows must authenticate with the supplied key.

Inventory works before migration 003. When schema is pending, EXECUTION_ALLOWED is NO and exit status is nonzero even if candidate simulation succeeds. Apply only the reviewed schema, then rerun dry-run. Preflight PASS is not authorization to execute.

## Backup checkpoint and narrow schema preparation

Before production mutation, create and validate a fresh encrypted PostgreSQL backup and perform the existing isolated semantic restore drill. Independently verify the separate secret recovery copy. Backup metadata now truthfully counts non-null license_key rows, including invalid empty strings, inside the encrypted artifact. This count is not an unencrypted artifact claim. The application encryption key must never be embedded in database data.

```text
npm run server:migrate-license-credentials -- --apply-schema --scope=production --confirm-production-license-migration --confirm-key-recovery-ready
```

This command applies only `003_license_credential_encryption.sql`, using the repository's actual SHA-256 migration ID. It never invokes broad initialization. Exact prerequisite 001/002 fingerprints are required. Missing/inconsistent prerequisites, unknown applied history, or partial credential schema block the command. Pending unrelated SQL migration IDs are reported but not executed. Already-applied, verified schema is a no-op. Historical SQL is unchanged.

## Controlled execute

Use an approved maintenance window with license writes quiesced to avoid inventory changes between preflight and per-row transactions. Review backup, restore, identity, key readiness, dry-run, and schema evidence first.

```text
npm run server:migrate-license-credentials -- --execute --scope=production --confirm-production-license-migration --confirm-key-recovery-ready
```

Exactly one mode is required. Unknown options fail closed. The key recovery acknowledgement must reflect a real independently recoverable copy; the tool cannot prove vault recoverability. The command repeats the read-only identity/schema/inventory/dry-run gates before data writes. It does not apply schema implicitly.

Each candidate is locked, validated, encrypted, round-trip verified, updated atomically, re-read and cryptographically verified before transaction commit. On the first failure it stops, returning FAILED_LICENSE_ID, FAILURE_CLASS, and MIGRATED_BEFORE_STOP. The failed transaction rolls back and later candidates are not attempted. Earlier successful commits remain. A connection loss during COMMIT can leave the last commit outcome uncertain: stop and inspect PostgreSQL state; never retry blindly or claim its plaintext was necessarily preserved.

Re-run dry-run after success and require zero pending plaintext, valid encrypted credentials, preserved hash-only licenses, and no invalid records. Perform controlled Admin Reveal, application regressions, and a post-migration encrypted backup/restore drill before declaring production complete.

## Failure and limitations

Failures contain allowlisted classes/statuses, not driver/configuration messages. Do not paste database rows into diagnostics. No automatic destructive cleanup, credential replacement, SQLite fallback, or secret rotation is provided. Exact historical fingerprint mismatch requires review, not a bypass. Semantic restore drill is validation of the encrypted logical payload, not a full PostgreSQL server restore or evidence that PITR is available.
