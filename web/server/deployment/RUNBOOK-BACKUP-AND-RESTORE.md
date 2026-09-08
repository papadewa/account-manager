# RUNBOOK: Database Backup, Disaster Recovery & Retention

**System**: Account Manager Production Infrastructure  
**Authoritative Database**: Supabase PostgreSQL 17.6 (Singapore Region)  
**Classification**: Internal / Operational  
**Last Updated**: 2026-09-05 (Phase 14D)  

---

## 1. Overview & Operational Principles

1. **Single Database Authority**:
   - Production backup and recovery operates **strictly and exclusively** against authoritative Supabase PostgreSQL.
   - Local SQLite files (`platform.db`) are development-only artifacts and must NEVER be used as a production backup or recovery target.

2. **Two-Layer Backup Strategy**:
   - **Layer A (Native Logical Dump)**: `pg_dump` logical SQL dumps executed by operators with direct access to Supabase pooler credentials.
   - **Layer B (Application Semantic Backup)**: Automated semantic export via `node web/server/scripts/backup-production.cjs`, capturing all relational entities with cryptographic validation and AES-256-GCM encryption.

3. **Confidentiality & Secret Safety**:
   - Plaintext production backups must NEVER be committed to Git or stored in public directories.
   - Existing plaintext license credentials are preserved inside the encrypted backup. The manifest reports `plaintextLicenseKeysPresent`, `plaintextLicenseKeyRowCount`, and `plaintextLicenseKeysInBackup` from the exported rows; a nonzero count must not be represented as NO.
   - Backups are encrypted at rest using AES-256-GCM prior to offsite archiving.
   - `LICENSE_ENCRYPTION_KEY` is backed up in a separate secret vault and is never placed in the database backup. A database restore without that key preserves hash-based claim/activation, but Admin cannot reveal encrypted license credentials.

---

## 2. Recovery Objectives (RPO & RTO)

| Metric | Target | Verification Method |
|---|---|---|
| **Recovery Point Objective (RPO)** | **24 hours** (routine daily)<br>**0 minutes** (pre-deployment manual export) | Scheduled daily cron export + pre-migration snapshot |
| **Recovery Time Objective (RTO)** | **< 30 minutes** | Verified by `restore-drill.cjs` (< 1 second execution for semantic restoration) |

> [!NOTE]
> **Supabase PITR (Point-in-Time Recovery)**: Supabase PITR is available only on paid plans (Pro/Enterprise). On Free tier projects, operators must NOT assume automated PITR exists. The primary and authoritative recovery path is the verified logical backup and semantic restore engine.

---

## 3. Routine Backup Procedure

### Automated Execution (via Cron or Operator)
```bash
# Set secure encryption passphrase
export BACKUP_ENCRYPTION_KEY="your-secure-offline-passphrase"
export DATABASE_URL="postgresql://<USER>:<PASSWORD>@<HOST>:5432/<DATABASE>"
export DATABASE_CA_FILE="/app/web/server/certs/supabase-prod-ca-2021.crt"

# Run automated backup
node web/server/scripts/backup-production.cjs
```

### Outputs Generated:
1. **Encrypted Archive**: `backups/am-backup-[ISO-TIMESTAMP].am-backup.enc` (AES-256-GCM encrypted)
2. **Audit Manifest**: `backups/am-backup-[ISO-TIMESTAMP].manifest.json` (SHA-256 checksums, table row counts, zero credentials)

### Backup Verification:
The backup engine executes atomically:
- Reads tables dynamically from PostgreSQL schema: `users`, `plans`, `sales_channels`, `license_batches`, `licenses`, `devices`, `application_versions`, `audit_logs`, `commerce_settings`, `promotions`, `admin_notification_settings`, `web_sessions`, `license_allocations`, `user_resources`, `migrations`.
- Explicitly excludes transient tables (`web_oauth_states`).
- Computes SHA-256 checksum for every table.
- Encrypts bundle with AES-256-GCM and verifies auth tag.
- Returns exit code 0 on success, non-zero on failure.

---

## 4. Offsite Archiving (Private R2 Bucket)

> [!CAUTION]
> **BUCKET ISOLATION RULE**:
> NEVER store database backups in the public release bucket (`downloads.accountmanager.my.id`).
> Always use a separate, dedicated **PRIVATE Cloudflare R2 bucket** (e.g. `accountmanager-backups-private`) with:
> - Public access: **DISABLED**
> - Custom domain: **NONE**
> - Access: Restricted to authorized S3 API credentials.

### Offsite Sync Command Example:
```bash
aws s3 cp backups/am-backup-[TIMESTAMP].am-backup.enc s3://accountmanager-backups-private/daily/ \
  --endpoint-url https://[account-id].r2.cloudflarestorage.com
aws s3 cp backups/am-backup-[TIMESTAMP].manifest.json s3://accountmanager-backups-private/daily/ \
  --endpoint-url https://[account-id].r2.cloudflarestorage.com
```

---

## 5. Retention Policy

To manage storage costs and maintain adequate recovery depth:

| Tier | Retention Period | Frequency | Pruning Rule |
|---|---|---|---|
| **Daily Backups** | 7 days | Every 24 hours | Retain latest 7 daily snapshots; prune older |
| **Weekly Backups** | 4 weeks | Every Sunday 00:00 | Retain 1 snapshot per week for 4 weeks |
| **Monthly Backups** | 3 months | 1st of each month | Retain 1 snapshot per month for 3 months |

---

## 6. Disaster Recovery & Restore Drill Procedure

### Isolated Restore Drill (Verification Only)
To verify backup integrity and test RTO without touching production:
```bash
node web/server/scripts/restore-drill.cjs backups/am-backup-[TIMESTAMP].am-backup.enc
```

The drill validates:
1. AES-256-GCM authentication and decryption.
2. Table counts and table SHA-256 hashes against manifest.
3. License key safety: report actual plaintext credential row count, validate hashes, and preserve credential fields inside the encrypted payload. Semantic validation does not perform a PostgreSQL server restore.
4. Foreign key integrity:
   - `licenses.user_id` -> `users.id`
   - `devices.license_id` -> `licenses.id`
   - `devices.user_id` -> `users.id`
5. Active device limits consistency.
6. Measures exact restore duration and logs RTO pass/fail.

### Real Recovery Scenarios & Session Policy

When performing an emergency restore into PostgreSQL:

#### Scenario A: Infrastructure / Hardware Failure
- Database server crashed or corrupted without credential compromise.
- **Action**: Restore database records.
- **Session Policy**: Historical `web_sessions` may be preserved so legitimate logged-in users remain authenticated.

#### Scenario B: Security / Credential Compromise
- Database credentials, session secrets, or admin tokens were compromised.
- **Action**: Restore database records from pre-compromise backup.
- **Session Policy**: **MANDATORY SESSION INVALIDATION**. Execute:
  ```sql
  UPDATE web_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL;
  ```
  All users must re-authenticate via Google OAuth.
