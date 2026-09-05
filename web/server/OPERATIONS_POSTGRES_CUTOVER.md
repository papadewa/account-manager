# PostgreSQL & Supabase Production Cutover Runbook (Phase 13.5D)

This document is the canonical operational reference for transitioning Account Manager backend persistence from SQLite (`platform.db`) to PostgreSQL (Supabase or self-hosted PostgreSQL cluster).

---

## 1. System Architecture

```
Desktop App (Electron) ──┐
Public Web Portal ───────┼──→ Express Backend API ───→ PostgreSQL (Supabase)
Admin Dashboard ─────────┘        (Node.js / pg)           (Port 5432 / 6543)
```

### Strict Boundaries
- **No Direct Frontend Supabase Clients**: Desktop, Public Web, and Admin communicate exclusively with the Account Manager Express API. No `@supabase/supabase-js` is included in client bundles.
- **Supabase Feature Scope**: Supabase is used strictly as a managed PostgreSQL instance. Supabase Auth, Realtime, Edge Functions, and client SDKs are **not used**.
- **Backend Authority**: Backend services manage all transactions, row-level locks, authentication sessions, and business logic invariants.

---

## 2. Connection Strategy & Protocol

### Connection Mode Evaluation
1. **Direct Connection (Port 5432)** (*Recommended for IPv6-capable / static networks*):
   - Direct connection to PostgreSQL database instance (`db.<project-ref>.supabase.co:5432`).
   - Full support for prepared statements, transaction advisory locks (`pg_advisory_xact_lock`), and row-level locks (`SELECT ... FOR UPDATE`).
2. **Session Mode Pooler (Port 5432 or 6543)** (*Recommended for IPv4 / dynamic cloud runtimes*):
   - Provided by Supabase Supavisor (`aws-0-<region>.pooler.supabase.com:5432`).
   - Allocates one server connection per client connection for the duration of the session.
   - Fully compatible with `pg.Pool`, session state, and transactional locking.
3. **Transaction Mode Pooler (Port 6543)** (*Requires explicit empirical validation*):
   - Assigns connections per transaction.
   - Must NOT be used without empirical verification of advisory locks and prepared statement behavior with `node-postgres`.

### TLS Configuration
- Production PostgreSQL requires verified TLS.
- Set `DATABASE_SSL=true` in production (enforces `rejectUnauthorized: true`).

### Database Roles & Privileges
- **Migration Connection**: Requires DDL privileges (`CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE`, advisory locks) to initialize baseline schema and migration tables.
- **Runtime Connection**: Requires CRUD permissions (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) on application tables. Does not require `CREATE ROLE`, `DROP DATABASE`, or superuser privileges.
- *Note on Supabase Free Tier*: A single `postgres` administrative user is provided by default. If role separation is not configured at the database level, application-layer query sanitization and isolation are strictly enforced.

---

## 3. Production Cutover Levels

| Level | Scope | Environment | Cutover Action |
|---|---|---|---|
| **LEVEL A** | Local Cutover Rehearsal | Clone of `platform.db` → Local PostgreSQL (`127.0.0.1:55432`) | Verifies entire script, backup, parity, invariant checks, and rollback without cloud contact. |
| **LEVEL B** | Cloud Compatibility | Synthetic test data → Real Supabase project | Verifies cloud network path, TLS, pooler mode, and concurrency races. |
| **LEVEL C** | Production Data Cutover | Frozen `platform.db` → Real Supabase project | Atomic migration of authoritative customer data under explicit operator confirmation. |
| **LEVEL D** | Post-Cutover Production Smoke | Live Backend → Production PostgreSQL | End-to-end smoke verification across public, portal, desktop, and admin APIs. |

---

## 4. Operational Cutover Procedure (Step-by-Step)

### Step 1: Pre-Flight Check & Write Freeze
1. Stop the authoritative backend process to freeze all incoming mutations:
   ```powershell
   # Stop server process (e.g. systemd, pm2, or local task)
   pm2 stop account-manager-api # or taskkill / PID termination
   ```
2. Verify that no processes are holding open write locks on `web/server/database/platform.db`.
3. Inspect `platform.db-wal` and `platform.db-shm` to ensure SQLite data is settled.

### Step 2: Consistent SQLite Backup
1. Execute an atomic SQLite snapshot using `VACUUM INTO` (or SQLite backup API):
   ```powershell
   npx tsx web/server/scripts/cutover-to-postgres.ts --source web/server/database/platform.db --backup-only
   ```
   *Backup Destination*: `web/server/database/backups/platform_backup_<timestamp>.db`.
2. The tooling validates the backup with:
   - `PRAGMA integrity_check`
   - Table count parity check
   - SHA-256 calculation recorded in audit log.
   - *CRITICAL*: Root Desktop `Data/` is completely untouched.

### Step 3: Target Cleanliness & System Schema Safety
1. Initialize the target PostgreSQL schema using the Phase 13.5B baseline:
   - Schema initialized with `001_baseline.sql`.
   - Migration metadata table contains `postgres_001_baseline_<hash>`.
   - Reference bootstrap records only (`plans`, `sales_channels`, `commerce_settings`, `admin_notification_settings`).
   - **Zero customer/business rows** (`users`, `licenses`, `devices`, `sessions`, `allocations`).
2. **Never Touch System Schemas**: Tooling operates exclusively inside the target application schema (typically `public`). Schemas `auth`, `storage`, `realtime`, `extensions`, and `vault` are never dropped or modified.

### Step 4: Final Dry-Run & Production Migration
1. Run the cutover dry-run:
   ```powershell
   npx tsx web/server/scripts/cutover-to-postgres.ts --source web/server/database/platform.db --dry-run
   ```
2. Once dry-run passes with zero errors, execute confirmed cutover:
   ```powershell
   # For Local Rehearsal:
   npx tsx web/server/scripts/cutover-to-postgres.ts --source web/server/database/platform.db --confirm

   # For Cloud Supabase Production:
   npx tsx web/server/scripts/cutover-to-postgres.ts --source web/server/database/platform.db --production-cutover --confirm-production
   ```
3. Migration executes within a single transaction (`BEGIN ... COMMIT`). If an error occurs, it rolls back automatically.
4. A sanitized manifest is written to `web/server/database/backups/migration_manifest_<timestamp>.json`.

### Step 5: Read Parity & Invariant Verification
Before switching engine, the tool verifies:
- Row counts & Primary Key parity
- Cryptographic hash parity (`license_key_hash`, `token_hash`, CSRF hashes)
- Millisecond timestamp parity (zero timezone drift)
- Ownership integrity (`users` ↔ `licenses`, `users` ↔ `devices`)
- Lifetime license rules (`expires_at IS NULL`)
- Device capacity invariants (`COUNT(ACTIVE) <= activation_limit`)
- No broken foreign keys or duplicate allocations

### Step 6: Operator Engine Switch & Restart
1. Update server configuration:
   ```ini
   DB_ENGINE=postgres
   DATABASE_URL=postgres://<user>:<password>@<supabase-host>:5432/<database>
   DATABASE_SSL=true
   DATABASE_POOL_MAX=10
   ```
2. Start the backend:
   ```powershell
   npm run server:start
   ```
3. Verify `/api/v1/health` returns `200 OK` with `status: "healthy"` and `database: "connected"`.

### Step 7: Operator Reopen Writes
- **Authorization**: Reopening public production traffic is an operator action. The cutover tool does not automatically reopen traffic.
- Once health and smoke tests pass, re-enable reverse proxy routing / DNS traffic to the backend.
- Record `WRITES_REOPENED_AT` in operational log.

---

## 5. Rollback Protocols

### Pre-Write Rollback (Failure Before Writes Reopen)
If verification fails before production traffic is reopened:
1. Keep `platform.db` intact (it was never modified).
2. Set `DB_ENGINE=sqlite` in server environment.
3. Restart backend service.
4. Result: Zero data loss, instant restoration to pre-cutover state.

### Post-Write Failure (Failure After Production Writes Occur)
> [!CAUTION]
> **POST-WRITE SQLITE ROLLBACK: NOT AUTOMATICALLY SAFE**
> Once PostgreSQL accepts new customer writes (claims, device activations, check-ins, or order activations), the SQLite backup becomes stale. Switching back to SQLite blindly will cause data loss.

**Recovery Options in Post-Write State**:
1. **In-Place PostgreSQL Repair**: Diagnose and resolve transient connection or resource issues without changing persistence engine.
2. **Managed Cloud Point-in-Time Recovery**: Use Supabase automated backup / PITR to restore PostgreSQL to a consistent state.
3. **Manual Data Reconciliation**: If a disaster necessitates falling back to SQLite, an engineer must extract delta records (rows created in PostgreSQL where `created_at > MIGRATION_COMMITTED_AT`) and manually reconcile them before pointing to SQLite.

---

## 6. Secret Hygiene & Build Safety

- **No Secrets in Bundles**: Production client builds (`web/public/dist/`, `desktop/dist/`, `dist-electron/`) must contain NO database hostnames, usernames, passwords, or connection strings.
- **Value-Based Scanning**: Build verification scans for actual credential values and hostnames, not just variable names.
- **Manifest Sanitization**: Migration manifests record table counts, source checksums, durations, and timestamps, but never raw keys, tokens, or credentials.

---

## 7. Executed Phase 13.5D.2 Production Cutover Record

```
CUTOVER_EXECUTION_STATUS:            COMPLETED & VERIFIED
CUTOVER_TIMESTAMP:                   2026-09-04T16:52:14.066Z - 2026-09-04T16:52:25.918Z
SOURCE_DATABASE:                     web/server/database/platform.db (SQLite v006)
FROZEN_SOURCE_VERSION:               006
FROZEN_SOURCE_SIZE:                  229376 bytes
FROZEN_SOURCE_SHA256:                f2c4d0ffc713a5298fdff71a49c2afc7d3befed8cb0b6c26b4179882bfada812
VERIFIED_BACKUP_PATH:                web/server/database/backups/platform_backup_2026-09-04T16-52-10-269Z.db
BACKUP_SHA256:                       2032a863b6a99f5e04e8e5756d5ab9c01155b42de2c3ade28f09fbf70cb129f8
BACKUP_INTEGRITY_CHECK:              ok
MIGRATION_SOURCE:                    VERIFIED_FROZEN_BACKUP
TARGET_DATABASE:                     PostgreSQL (Supabase Session Pooler)
TARGET_HOST:                         aws-0-ap-southeast-2.pooler.supabase.com:5432
TARGET_SCHEMA:                       public
SYSTEM_SCHEMAS_UNTOUCHED:            YES (auth, storage, graphql, realtime, vault intact)
MIGRATION_MANIFEST:                  web/server/database/backups/migration_manifest_2026-09-04T16-52-26-541Z.json

AUTHORITATIVE DATA MIGRATED:
  - users:                           1 (usr_ae59876a15a3434d / frootb64@gmail.com)
  - licenses:                        1
  - audit_logs:                      7 (verbatim historical parity, Amendment 3)
  - plans:                           2 (FREE, PRO)
  - commerce_settings:               1 (founder_revision = 0, Amendment 10)
  - sales_channels:                  1 (TokoTelegram)
  - admin_notification_settings:     1

PRE-SWITCH PARITY TESTS:             PASS (7/7 in tests/phase13_5d2_pre_switch.test.ts)
DB_ENGINE_SWITCHED_TO:               postgres
DB_ENGINE_SWITCHED_AT:               2026-09-04T17:01:30.000Z
SERVER_STARTUP_VERIFICATION:         PASS (production entrypoint booted on port 4005, /health 200 OK)
FIRST_POSTGRES_PRODUCTION_WRITE_AT:  2026-09-04T17:07:39.928Z (usr_smoke_mtn7ix3v)
SYNTHETIC_RECORD_CLEANED:            YES (usr_smoke_mtn7ix3v deleted according to lifecycle)
POST_CUTOVER_WRITES_OCCURRED:        YES
ROLLBACK_STATUS:                     POST-WRITE SQLITE ROLLBACK: NOT AUTOMATICALLY SAFE
WRITES_REOPENED:                     YES
WRITES_REOPENED_AT:                  2026-09-04T17:08:00.000Z
FINAL_VERDICT:                       PHASE 13.5D.2: COMPLETE — PRODUCTION DATA CUTOVER TO SUPABASE VERIFIED
```

