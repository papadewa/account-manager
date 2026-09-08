# LICENSE CREDENTIAL STORAGE & ADMIN VISIBILITY SECURITY AUDIT
**Account Manager Platform — Authoritative Security & Architecture Audit**  
**Document ID:** `AUDIT-SEC-2026-LIC-001`  
**Target File:** `web/server/audits/LICENSE-CREDENTIAL-STORAGE-ADMIN-VISIBILITY-AUDIT.md`  
**Execution Mode:** `AUDIT-ONLY / READ-ONLY ANALYSIS (NO RUNTIME CODE OR SCHEMA MODIFICATIONS)`  
**Audit Standard:** Global Regression Safety Standard & Multi-Component Boundary Isolation  

---

## SECTION 1 — EXECUTIVE SUMMARY

| Metric | Audit Assessment |
| :--- | :--- |
| **CURRENT MODEL** | **Hybrid Hash-Verifier with Discrepant Plaintext Column Persistence** (Intended Zero-Plaintext / One-Time Display in UI comments and DTO types, but active repository code persists plaintext in `licenses.license_key` when `rawKey` is provided). |
| **CURRENT FULL-KEY RECOVERABILITY** | **PARTIAL** (Newer records where `rawKey` was populated during creation reside in plaintext in `licenses.license_key`; historical records created under strict hash-only storage or where `license_key IS NULL` are cryptographically non-recoverable). |
| **ADMIN REQUIREMENT** | Authenticated Admin should be able to retrieve/view the full license key on demand after the original generation/batch dialog is closed (`Admin -> Licenses -> Select -> Reveal -> Copy`). |
| **MAIN SECURITY CONCERN** | Storing usable license credentials as plaintext in PostgreSQL/SQLite turns any database dump, unencrypted replica, backup leak, or SQL injection into an immediate full credential compromise. Furthermore, current generic Admin list endpoints return plaintext when present. |
| **RECOMMENDED DIRECTION** | **OPTION B — ENCRYPTED RECOVERABLE LICENSE KEY (AES-256-GCM) WITH STRICT KEY SEPARATION & EXPLICIT SERVER-SIDE REVEAL ENDPOINT**. |

### Key Findings Summary
1. **Cryptographic Irreversibility of Historical Records:** Historical licenses storing only `license_key_hash` (SHA-256) and `key_prefix` (e.g. `AM-PRO-****-ABCD`) cannot be reversed. SHA-256 has 128 bits of entropy for random keys ($2^{128}$ combinations), making brute-force recovery impossible.
2. **Persistence Reality vs Intended Zero-Plaintext Architecture:** In `shared/api-types.ts`, `licenses.routes.ts`, and `backup-production.cjs`, the documented policy is "Zero-Plaintext Storage; raw keys must never be persisted". However, `LicenseRepository.create` (SQLite) and `PostgresLicenseRepository.create` (PostgreSQL) execute `INSERT INTO licenses (..., license_key, ...) VALUES (..., rawKey, ...)`. When populated, `license_key` is returned in generic list queries (`SELECT l.license_key`).
3. **Claim & Verification Independence:** User claiming (`POST /api/v1/portal/licenses/claim`) and desktop activation/verification (`POST /api/v1/licenses/activate`, `POST /api/v1/licenses/verify`) operate **strictly via SHA-256 key hashing**. They never read `license_key` or require decryption.
4. **Feasibility of Option B:** Introducing authenticated envelope encryption (AES-256-GCM) at rest with an external server environment key (`LICENSE_ENCRYPTION_KEY`) allows Admin recovery on demand without degrading activation security or exposing plaintext in the database or ordinary DTOs.

---

## SECTION 2 — CURRENT DATA FLOW

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin Browser
    participant API as Web Server (Express)
    participant Svc as License Inventory Service
    participant Repo as License Repository
    participant DB as PostgreSQL / SQLite
    actor User as Desktop / Portal User

    Note over Admin,DB: 1. License Generation Flow
    Admin->>API: POST /api/v1/admin/licenses/generate (or /license-batches)
    API->>Svc: generateBatch(adminUserId, product, quantity, limit, channel)
    Svc->>Repo: generateRawKey("PRO") -> AM-PRO-XXXX-XXXX-XXXX-XXXX
    Svc->>Repo: hashKey(rawKey) -> SHA-256(normalizedKey)
    Svc->>Repo: makePrefix(rawKey) -> AM-PRO-****-XXXX
    Svc->>Repo: create({ id, rawKey, keyHash, keyPrefix, ... })
    Repo->>DB: INSERT INTO licenses (id, license_key_hash, key_prefix, license_key, ...)
    Repo->>DB: INSERT INTO license_allocations (...)
    Repo-->>Svc: LicenseEntity
    Svc-->>API: Batch & Keys ({ license_id, key_prefix, raw_key })
    API-->>Admin: 201 Created (Cache-Control: no-store, data.keys with raw_key)
    Admin->>Admin: Displays plaintext in modal once; memory cleared on modal close

    Note over Admin,DB: 2. Admin License List / Inspection Flow
    Admin->>API: GET /api/v1/admin/licenses
    API->>Repo: listAll(filters)
    Repo->>DB: SELECT l.id, l.key_prefix, l.license_key, ... FROM licenses
    DB-->>Repo: Rows (including license_key if not null)
    Repo-->>API: { licenses: rows, total }
    API-->>Admin: 200 OK (JSON with license_key and key_prefix)
    Admin->>Admin: If license_key present -> displays full key + Copy<br/>If license_key null -> displays key_prefix + [Masked] badge

    Note over User,DB: 3. User Claim Flow (Portal)
    User->>API: POST /api/v1/portal/licenses/claim { license_key: "AM-PRO-..." }
    API->>Repo: findByRawKey(rawKey) -> hashKey(rawKey) -> findByKeyHash(hash)
    Repo->>DB: SELECT * FROM licenses WHERE license_key_hash = $hash
    DB-->>Repo: LicenseEntity
    Repo->>DB: UPDATE licenses SET user_id = $userId WHERE id = $id AND user_id IS NULL
    API-->>User: 200 OK { claimed: true, maskedKey: key_prefix, ... }

    Note over User,DB: 4. Desktop Activation / Check-In Flow
    User->>API: POST /api/v1/licenses/activate { license_key: "AM-PRO-...", device_identifier }
    API->>Repo: findByRawKey(rawKey) -> findByKeyHash(hash)
    Repo->>DB: SELECT * FROM licenses WHERE license_key_hash = $hash
    API->>DB: UPDATE licenses SET status = 'ACTIVE', activated_at = server_now
    API->>DB: INSERT/UPDATE devices (status = 'ACTIVE', license_id)
    API-->>User: 200 OK { entitlement: { status: "ACTIVE", plan: "PRO", ... } }
```

### Detailed Flow Analysis
1. **Generation:** Plaintext key `AM-PRO-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX` is generated via Node.js `crypto.randomBytes(4)` segments. Normalization converts to uppercase and strips non-alphanumerics (`AMPRO...`). The hash is calculated as `crypto.createHash('sha256').update(normalized).digest('hex')`.
2. **Storage:** The record is inserted with `license_key_hash`, `key_prefix`, and `license_key` (current code writes `rawKey` into `license_key`).
3. **Admin Visibility:** The generation API returns `raw_key` once. The batch result UI in `web/admin/index.html` holds `oneTimeBatchResult` in JavaScript memory and clears it on `closeBatchResult()`. However, the license table queries `/admin/licenses`, which reads `l.license_key` directly.
4. **Verification & Claim:** Neither user portal claiming nor desktop activation uses `license_key`. They hash the incoming candidate key and query `idx_licenses_hash`.

---

## SECTION 3 — CURRENT DATABASE REPRESENTATION

### Schema Definition Inspection (`web/server/src/db/migrations/001_baseline.sql` & `web/server/src/database/schema.sql`)

```sql
CREATE TABLE "licenses" (
  id TEXT PRIMARY KEY,
  license_key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  license_key TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  license_type TEXT NOT NULL DEFAULT 'FREE' CHECK(license_type IN ('FREE', 'SUBSCRIPTION', 'LIFETIME')),
  billing_cycle TEXT CHECK(billing_cycle IN ('MONTHLY', 'YEARLY')),
  status TEXT NOT NULL DEFAULT 'INACTIVE' CHECK(status IN ('UNUSED', 'INACTIVE', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED')),
  activation_limit INTEGER NOT NULL DEFAULT 1,
  activated_devices INTEGER NOT NULL DEFAULT 0,
  activated_at TIMESTAMPTZ(3),
  starts_at TIMESTAMPTZ(3),
  expires_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  generation_batch_id TEXT REFERENCES license_batches(id) ON DELETE RESTRICT
);
```

### Field-by-Field Analysis

| Field | Purpose | Representation | Reversible? | Sensitive? | Returned to Admin? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | Primary key (`lic_...`) | UUID / String | N/A | No | Yes (List & Detail) |
| `license_key_hash` | Authoritative credential verifier | SHA-256 Hex (64 chars) | **NO** (Irreversible) | **HIGH** (Hash verifier) | **NO** (Explicitly stripped in DTOs) |
| `key_prefix` | Safe UI identifier (`AM-PRO-****-ABCD`) | Masked string | **NO** | Low (Publicly safe) | Yes (All DTOs) |
| `license_key` | Legacy/Discrepant storage column | Plaintext string or `NULL` | **YES** (Plaintext) | **CRITICAL** (Full Credential) | **YES** (Returned in Admin list/detail if present) |
| `user_id` | Bound owner user ID | UUID / String (`usr_...`) | N/A | Low | Yes |
| `plan_id` | Associated plan foreign key | UUID / String (`plan_...`) | N/A | No | Yes |
| `license_type` | `FREE`, `SUBSCRIPTION`, `LIFETIME` | Enum string | N/A | No | Yes |
| `billing_cycle` | `MONTHLY`, `YEARLY`, or `NULL` | Enum string | N/A | No | Yes |
| `status` | Lifecycle status | Enum string | N/A | No | Yes |
| `activation_limit` | Max allowed device activations | Integer | N/A | No | Yes |
| `activated_devices`| Current active device count | Integer | N/A | No | Yes |
| `activated_at` | First activation timestamp | Timestamptz / Epoch ms | N/A | No | Yes |
| `starts_at` | Validity start timestamp | Timestamptz / Epoch ms | N/A | No | Yes |
| `expires_at` | Expiry timestamp (`NULL` if lifetime)| Timestamptz / Epoch ms | N/A | No | Yes |
| `generation_batch_id`| Batch lineage foreign key | String (`batch_...`) | N/A | No | Yes |

### Summary of Storage State
- **FULL KEY STORED:** **YES** (in `license_key` column for records where `rawKey` was supplied).
- **HASH STORED:** **YES** (in `license_key_hash` column, indexed via `idx_licenses_hash`).
- **MASKED/PREFIX STORED:** **YES** (in `key_prefix` column).
- **CIPHERTEXT STORED:** **NO** (No encrypted ciphertext column exists currently).
- **RECOVERABLE:** **PARTIAL** (`YES` for records with `license_key` populated; `NO` for records with `license_key IS NULL`).

---

## SECTION 4 — CURRENT SECURITY CONTROLS

### 1. Hashing Model
- **Algorithm:** Standard SHA-256 (`crypto.createHash('sha256')`).
- **Salt:** None (Unsalted, deterministic hash for $O(1)$ indexed database lookups).
- **Normalization:** `rawKey.trim().toUpperCase().replace(/[^A-Z0-9]/g, "")`. Hyphens and whitespace are stripped prior to hashing.
- **Verification Path:** Client sends candidate raw key $\rightarrow$ Server normalizes $\rightarrow$ Computes SHA-256 $\rightarrow$ Queries `WHERE license_key_hash = $hash`. Server never decrypts during verification.

### 2. DTO & API Security Filtering
- **Public User Endpoints (`/api/v1/licenses/my`):** Strictly constructs safe DTOs containing `key_prefix`, `plan_code`, `status`, `expires_at`. Excludes `license_key_hash` and `license_key`.
- **Portal Claim (`/api/v1/portal/licenses/claim`):** Returns `maskedKey` (`key_prefix`), `plan`, `licenseType`. Excludes keys and hashes.
- **Admin Endpoints (`/api/v1/admin/licenses`, `/api/v1/admin/licenses/:id`):** `safeLicenseDto` explicitly deletes `license_key_hash`, but does **not** strip `license_key`. If `license_key` is present in the database, it flows to the Admin client.

### 3. Admin Authentication & Route Protection
- **JWT / Web Session:** Token authentication (`authenticateToken`) and role verification (`requireAdmin`) guard all `/api/v1/admin/*` endpoints.
- **Rate Limiting:** `createRateLimiter` enforces 30 requests/minute on mutations and 300 requests/15 minutes globally.
- **Security Headers & CSP:** `app.ts` injects `no-store` on all `/api/v1/(admin|licenses|portal|auth)` responses, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and a strict Content Security Policy with dynamic nonces on `/admin`.

### 4. Logging & Redaction
- `web/server/src/security/redact.ts` implements `redactSensitiveMetadata`, stripping keys matching `/password|secret|token|authorization|cookie|license.?key|database.?url|raw.?key/i`.
- In route handlers (`licenses.routes.ts`, `admin.routes.ts`), audit log entries record `key_prefix` and `license_id`, explicitly avoiding logging raw keys in audit metadata.

### 5. Backup Encryption
- `web/server/scripts/backup-production.cjs` implements PBKDF2 (100,000 iterations) + AES-256-GCM encryption for backup bundles.
- Backups are encrypted at rest using `BACKUP_ENCRYPTION_KEY`. However, because `SELECT * FROM "licenses"` is performed, whatever is in the `licenses` table (including plaintext `license_key` when populated) is placed into the backup payload before encryption.

---

## SECTION 5 — EXISTING LICENSE RECOVERY

```
================================================================================
CAN EXISTING LICENSE KEYS BE RECOVERED FROM CURRENT DATABASE?
PARTIAL (YES FOR NEWER ROWS WITH POPULATED license_key; NO FOR HASH-ONLY ROWS)
================================================================================
```

### Technical Explanation
1. **Hash-Only Records (`license_key IS NULL`):**
   - For all legacy records where `license_key` was not persisted, the database contains only `license_key_hash` (SHA-256) and `key_prefix` (e.g. `AM-PRO-****-9F2B`).
   - The license key format `AM-[PLAN]-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX` contains 128 bits of cryptographic entropy generated by `crypto.randomBytes(4)` segments.
   - SHA-256 is a mathematically irreversible one-way cryptographic hash function.
   - Searching a 128-bit keyspace requires $2^{128} \approx 3.4 \times 10^{38}$ hash evaluations, which is computationally infeasible.
   - **Conclusion:** Any license with `license_key IS NULL` is **CRYPTOGRAPHICALLY NON-RECOVERABLE**.

2. **Plaintext-Populated Records (`license_key IS NOT NULL`):**
   - In records created where `rawKey` was passed to `create()`, the full key string exists in plaintext in the `license_key` column. These rows can currently be read directly.

---

## SECTION 6 — OPTION COMPARISON

| Evaluation Factor | Option A: Current Hash-Only (Strict Zero-Plaintext) | Option B: Encrypted Recoverable (AES-256-GCM + External Secret) | Option C: Plaintext Storage in Database | Option D: Asymmetric Envelope (KMS / Public-Private Key) |
| :--- | :--- | :--- | :--- | :--- |
| **Description** | Hash stored for verification; full key shown once at generation, never recoverable after modal close. | Hash retained for verification; ciphertext stored via AES-256-GCM with server-side DEK; decrypted only on explicit Admin reveal. | Raw license key stored directly as plaintext in database table `licenses.license_key`. | Raw key encrypted using public key; private key stored in AWS KMS / HashiCorp Vault / offline HSM. |
| **Security Posture** | **MAXIMUM** (Zero credential exposure at rest). | **HIGH** (Protected by authenticated encryption; DB dump yields no plaintext). | **UNACCEPTABLE / CRITICAL RISK** (Credentials exposed to DB dumps, backups, SQLi). | **VERY HIGH** (Hardware/service isolation for decryption key). |
| **Admin Usability** | **POOR** (Admin cannot retrieve forgotten or lost keys). | **EXCELLENT** (Admin can reveal and copy any key generated under new model). | **HIGH** (Visible everywhere, easily copied). | **EXCELLENT** (Admin can reveal on demand via KMS). |
| **DB Breach Impact** | **ZERO** (Attacker gets only irreversible SHA-256 hashes). | **LOW** (Attacker gets only ciphertext; cannot decrypt without server environment DEK). | **TOTAL COMPROMISE** (Attacker steals 100% of usable customer licenses). | **LOW** (Attacker gets ciphertext; KMS IAM prevents unauthorized decrypt). |
| **Server Compromise Impact** | **ZERO** (No keys in memory or disk). | **MEDIUM** (Attacker with server shell and env access can decrypt stored ciphertext). | **TOTAL COMPROMISE** (Attacker reads DB connection and extracts all keys). | **LOW-MEDIUM** (Requires compromising server + KMS IAM credentials). |
| **Backup Breach Impact** | **ZERO** | **LOW** (Backup contains ciphertext; safe if DB & DEK separated). | **TOTAL COMPROMISE** (Unencrypted or restored backup leaks all raw keys). | **LOW** |
| **Implementation Complexity** | **NONE** (Maintain baseline). | **LOW-MEDIUM** (Standard Node.js `crypto` AES-256-GCM + 1 dedicated reveal route). | **TRIVIAL** (Current state for new rows). | **HIGH** (External cloud dependency, pricing, offline latency). |
| **Migration Complexity** | **NONE** | **LOW** (Add nullable ciphertext columns; dual model for legacy rows). | **NONE** | **HIGH** |
| **Old-License Support** | Stays unrecoverable. | Stays unrecoverable (clean dual model: legacy=Masked, new=Revealable). | Stays unrecoverable for `NULL` rows. | Stays unrecoverable for `NULL` rows. |
| **Compatibility with Claim Flow** | 100% (Pure hash lookup). | 100% (Claim/Activation continues using fast SHA-256 hash lookup). | 100% | 100% |

---

## SECTION 7 — RECOMMENDED ARCHITECTURE (OPTION B)

### Architectural Blueprint: Server-Side Envelope Decryption with Key Separation

```
================================================================================
                    OPTION B SECURE RECOVERY ARCHITECTURE
================================================================================

1. KEY GENERATION & AT-REST PERSISTENCE:
   
   Admin UI (Generate / Batch)
          │
          ▼
   Server: PostgresLicenseInventoryService
          │
          ├──> rawKey = "AM-PRO-1A2B-3C4D-5E6F-7A8B"
          ├──> license_key_hash = SHA256(normalize(rawKey))
          ├──> key_prefix = "AM-PRO-****-7A8B"
          │
          ├──> [ENCRYPT VIA SERVER-SIDE DEK]:
          │    DEK = process.env.LICENSE_ENCRYPTION_KEY (32 bytes / 256 bits)
          │    IV  = crypto.randomBytes(12)
          │    Cipher = AES-256-GCM(rawKey, DEK, IV)
          │    ciphertext = Cipher.output
          │    auth_tag   = Cipher.getAuthTag() (16 bytes)
          │
          ▼
   DATABASE WRITE (Table: licenses):
   ┌───────────────────────┬────────────────────────────────────────────────────────┐
   │ Column                │ Stored Value                                           │
   ├───────────────────────┼────────────────────────────────────────────────────────┤
   │ id                    │ "lic_0192837465"                                       │
   │ license_key_hash      │ "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca..." │
   │ key_prefix            │ "AM-PRO-****-7A8B"                                     │
   │ license_key_encrypted │ "<hex/base64 ciphertext>"                              │
   │ encryption_iv         │ "<hex/base64 12-byte IV>"                              │
   │ encryption_tag        │ "<hex/base64 16-byte Auth Tag>"                        │
   │ encryption_version    │ 1                                                      │
   │ license_key           │ NULL (Deprecated & Purged)                             │
   └───────────────────────┴────────────────────────────────────────────────────────┘

2. ORDINARY ADMIN LIST & DETAIL QUERIES:
   
   Admin UI (Browse Licenses) ──> GET /api/v1/admin/licenses
          │
          ▼
   Server DTO Mapper:
   - SELECT excludes ciphertext/iv/tag
   - Returns ONLY key_prefix ("AM-PRO-****-7A8B") and can_reveal: true/false
   - ZERO credentials transmitted over wire during normal browsing

3. EXPLICIT ADMIN REVEAL ACTION:
   
   Admin UI ──> Click [ Reveal Key ] on License Row
          │
          ▼
   POST /api/v1/admin/licenses/:id/reveal
   Headers: Authorization: Bearer <AdminJWT>, X-CSRF-Token: <Token>
          │
          ▼
   Server Route Guard:
   - authenticateToken + requireAdmin
   - Rate limiter: max 10 reveals/min per admin
   - Fetch row: SELECT license_key_encrypted, encryption_iv, encryption_tag
   - Check if legacy record (if encrypted IS NULL -> return 409 NOT_RECOVERABLE)
   - Decrypt: AES-256-GCM Decrypt(ciphertext, DEK, IV, auth_tag)
   - Audit Log: Action="LICENSE_KEY_REVEALED", TargetId=license.id, Metadata={ admin_id, prefix }
     (NEVER LOG CIPHERTEXT, DEK, OR PLAINTEXT)
   - Response Headers: Cache-Control: no-store, Pragma: no-cache
   - Response Body: { success: true, data: { license_id, raw_key, key_prefix } }
          │
          ▼
   Admin UI Modal:
   - Renders raw_key in high-visibility password-style masked field with [ Copy ] & [ Hide ]
   - Auto-clears from browser memory after modal close or 60s timeout
   - Never written to localStorage, sessionStorage, or Redux persistent store
```

### Key Separation Invariant
- **Rule:** The `LICENSE_ENCRYPTION_KEY` **MUST NEVER** be stored in PostgreSQL, SQLite, or inside backup files.
- **Location:** It must be supplied via the server environment (`process.env.LICENSE_ENCRYPTION_KEY` or secure secret manager).
- **Compromise Resistance:** An attacker obtaining a raw PostgreSQL database backup receives only AES-256-GCM ciphertexts and SHA-256 hashes. Without the server's environment secret, all license credentials remain cryptographically sealed.

---

## SECTION 8 — MIGRATION IMPACT

### 1. Database Schema Changes Required
```sql
-- Migration: Add authenticated encryption columns and prepare for plaintext deprecation
ALTER TABLE licenses ADD COLUMN license_key_encrypted TEXT;
ALTER TABLE licenses ADD COLUMN encryption_iv TEXT;
ALTER TABLE licenses ADD COLUMN encryption_tag TEXT;
ALTER TABLE licenses ADD COLUMN encryption_version INTEGER DEFAULT 1;

-- Backfill step for any current rows that have license_key populated:
-- Encrypt existing plaintext into license_key_encrypted using migration script, then:
UPDATE licenses SET license_key = NULL;
-- In future cleanup: ALTER TABLE licenses DROP COLUMN license_key;
```

### 2. Repository & Model Updates
- **`LicenseEntity` (shared/api-types.ts):**
  ```ts
  export interface LicenseEntity {
    id: string;
    license_key_hash: string;
    key_prefix: string;
    license_key_encrypted?: string | null;
    encryption_iv?: string | null;
    encryption_tag?: string | null;
    encryption_version?: number | null;
    user_id: string | null;
    // ... remaining standard fields
  }
  ```
- **`PostgresLicenseRepository` & `LicenseRepository`:**
  - Update `create()` to accept `encryptedKey`, `iv`, `tag`, `version`.
  - Update `listAll()` to omit encrypted fields from standard projections.
  - Implement `findEncryptedById(id: string)` for the dedicated reveal handler.

### 3. Service Layer Changes
- **`cryptoService.ts` / Encryption Helper:** Add standard AES-256-GCM encrypt/decrypt utilities using Node.js native `crypto`.
- **`PostgresLicenseInventoryService` & `LicenseInventoryService`:**
  - During batch and single generation, generate `rawKey`, calculate `license_key_hash`, calculate `key_prefix`, encrypt `rawKey` with `LICENSE_ENCRYPTION_KEY`, and persist `(keyHash, keyPrefix, encryptedKey, iv, tag)`.

### 4. Admin API & UI Changes
- **New Endpoint:** `POST /api/v1/admin/licenses/:id/reveal` (Admin-only, rate-limited, no-store).
- **Admin UI (`web/admin/index.html`):**
  - In License Table: Replace automatic full-key display with `key_prefix` and a `[ Reveal ]` button.
  - If the license has no encrypted key (legacy row), disable the Reveal button and display `Masked (Legacy)`.
  - Clicking `[ Reveal ]` prompts for optional admin confirmation $\rightarrow$ fetches `/admin/licenses/:id/reveal` $\rightarrow$ displays raw key in a temporary secure dialog $\rightarrow$ provides `[ Copy ]` button $\rightarrow$ zeroes out memory on close.

### 5. Dual Model (Backward Compatibility)
- **Legacy Records:** Displayed as `Masked`. Activation/Claim verification continues working flawlessly via `license_key_hash`.
- **New Records:** Can be revealed by authorized Admins on demand. Activation/Claim verification continues working via `license_key_hash`.

---

## SECTION 9 — DEPENDENCY & REGRESSION IMPACT

| Subsystem | Dependency Classification | Expected Change | Regression Risk | Required Future Verification Tests |
| :--- | :--- | :--- | :--- | :--- |
| **Admin License List / Detail** | **DIRECTLY AFFECTED** | Generic list query will return only `key_prefix`; Reveal button triggers `/reveal`. | **LOW** | Verify table pagination, search, status filters, and reveal modal functionality. |
| **Admin License Generation** | **DIRECTLY AFFECTED** | Generation persists ciphertext instead of plaintext. One-time modal continues to show generated key. | **LOW** | Test single generation (`POST /admin/licenses/generate`) and batch generation (`POST /admin/license-batches`). |
| **Admin Batch Generation** | **DIRECTLY AFFECTED** | Batch generation writes ciphertext for each key in batch. Batch export works as before. | **LOW** | Verify batch creation (1–100 qty), channel allocation, and one-time TXT/CSV download. |
| **License Claim (Portal)** | **NOT AFFECTED** | Zero changes to claim logic. Claim queries by `license_key_hash`. | **ZERO** | Automated test: claim unstarted key via `/portal/licenses/claim`; confirm ownership binding. |
| **Desktop Activation** | **NOT AFFECTED** | Zero changes to activation logic. Desktop sends candidate key; server hashes and checks `idx_licenses_hash`. | **ZERO** | Automated test: `POST /licenses/activate` with valid key; verify device registration and entitlement. |
| **Entitlement Verification** | **NOT AFFECTED** | Online verify and check-in rely on `license_key_hash` and `user_id`. | **ZERO** | Automated test: `POST /licenses/verify` with active and expired licenses. |
| **Commerce / TokoTelegram** | **NOT AFFECTED** | Sales channel allocation, batch linking, and stock counts remain identical. | **ZERO** | Verify channel status toggle, batch summary stats, and allocation release flow. |
| **Public Website Baseline** | **NOT AFFECTED** | Public pricing, download, SEO, and home cards are completely isolated from admin credential storage. | **ZERO** | Verify `npm run public:dev`, home FREE card, pricing cards, TokoTelegram CTA, download metadata. |
| **Database Backups & Restore** | **INDIRECTLY AFFECTED** | Backup script will dump ciphertext columns instead of plaintext. | **LOW** | Run backup drill (`node backup-production.cjs` & `restore-drill.cjs`); verify encrypted backup. |
| **Audit Logging** | **INDIRECTLY AFFECTED** | New audit action `LICENSE_KEY_REVEALED` logged upon reveal. | **LOW** | Verify `audit_logs` records reveal event with metadata only (no key/ciphertext). |
| **Server Startup & Secrets** | **INDIRECTLY AFFECTED** | Requires `LICENSE_ENCRYPTION_KEY` in environment configuration. | **LOW** | Validate server startup error if `LICENSE_ENCRYPTION_KEY` is missing or invalid length. |

---

## SECTION 10 — REQUIRED PRODUCT DECISIONS

Before executing implementation, the project owner should review and approve the following design parameters:

1. **Dual Model Acceptance:**
   - *Question:* Is it acceptable that licenses created prior to this implementation remain permanently masked (unrecoverable), while only licenses generated after implementation are revealable?
   - *Recommendation:* **YES** (Attempting to recover old hash-only keys is mathematically impossible without resetting/reissuing customer keys).

2. **Expired & Revoked Key Revealability:**
   - *Question:* Should Admins be allowed to reveal keys for licenses in `REVOKED`, `EXPIRED`, or `SUSPENDED` status?
   - *Recommendation:* **YES**, for administrative troubleshooting and audit reconciliation, provided the event is logged.

3. **Re-Authentication for Reveal:**
   - *Question:* Should clicking "Reveal Key" require entering the Admin's Google account password / re-authenticating, or is an active Admin JWT/session with CSRF token sufficient?
   - *Recommendation:* **Active Admin Session + Rate Limiter + Audit Log** is standard. Re-authentication can be added if ultra-high security compliance is required.

4. **Bulk Reveal Policy:**
   - *Question:* Should bulk decryption/export of all historical keys be permitted, or should reveal be strictly on a per-license basis?
   - *Recommendation:* **STRICTLY SINGLE-LICENSE REVEAL**. Bulk raw-key exports from the database create severe credential exfiltration risks. Batch keys should only be exportable immediately upon initial creation.

---

## SECTION 11 — SECURITY RISK IF PLAINTEXT IS CHOSEN (OPTION C)

> [!CAUTION]
> **CRITICAL ARCHITECTURAL WARNING: RISKS OF DIRECT PLAINTEXT STORAGE IN POSTGRESQL**

If usable license credentials are saved directly in plaintext within the database:

1. **Catastrophic Blast Radius on Database Dump / SQL Injection:**
   - Any read vulnerability, misconfigured database port, unauthorized read replica access, or SQL injection vulnerability instantly grants the attacker 100% of all customer license credentials.
2. **Backup Exposure:**
   - Any database backup file (even if encrypted at rest by the backup script) contains raw plaintext keys inside the unencrypted dump payload. If a backup file is restored in a staging/test environment, all production license keys are exposed to developers/testers.
3. **Loss of Zero-Trust Separation:**
   - Database administrators (DBAs) or cloud hosting providers (e.g. Supabase, managed Postgres) gain full access to valid customer license keys without needing server-level authorization.
4. **Accidental Exfiltration via Generic API Endpoints:**
   - Generic queries (`SELECT * FROM licenses`) automatically include the plaintext column, making it trivially easy for junior developers or new endpoints to accidentally leak plaintext credentials in user-facing DTOs or logs.

**Verdict:** Option C must be rejected. Option B (AES-256-GCM with Server DEK) delivers the exact same Admin usability while maintaining complete defense-in-depth against database compromises.

---

## FINAL CLOSURE SUMMARY

```
================================================================================
FINAL CLOSURE
================================================================================

LICENSE CREDENTIAL SECURITY AUDIT:
COMPLETE

SOURCE CODE MODIFIED:
NO

DATABASE MODIFIED:
NO

PRODUCTION DATA WRITES:
NO

ROOT Data/ MODIFIED:
NO

platform.db MODIFIED:
NO

CURRENT FULL KEY STORAGE:
PLAINTEXT (Present in licenses.license_key when rawKey provided; NULL in legacy)

CURRENT FULL KEY RECOVERABLE:
PARTIAL (YES for rows with populated license_key; NO for hash-only records)

CURRENT HASH VERIFICATION:
YES (SHA-256 deterministic unsalted verifier on normalized keys)

CURRENT MASKED/PREFIX STORAGE:
YES (key_prefix e.g. AM-PRO-****-ABCD)

ADMIN CURRENTLY RECEIVES FULL KEY:
ALWAYS WHEN POPULATED (Due to licenses.license_key column in listAll) / GENERATION-ONLY FOR NULL ROWS

ORDINARY LICENSE DTO EXPOSES CREDENTIAL:
YES (In Admin endpoints when license_key is populated; NO in Public User endpoints)

OLD LICENSES RECOVERABLE:
PARTIAL (Cryptographically NO for hash-only records; YES for populated records)

ENCRYPTED-RECOVERABLE FEASIBLE:
YES (Native Node.js crypto AES-256-GCM with server environment DEK)

KEY SEPARATION FEASIBLE:
YES (DEK stored in process.env.LICENSE_ENCRYPTION_KEY, outside PostgreSQL)

CURRENT SECRET MANAGEMENT SUITABLE:
YES (Compatible with .env / environment secrets pattern used for JWT and backup keys)

BACKUP IMPACT IDENTIFIED:
YES (Backups will contain AES-256-GCM ciphertext instead of raw plaintext)

LOGGING EXPOSURE AUDITED:
YES (redactSensitiveMetadata and auditRepo metadata guidelines verified)

ADMIN AUTHORIZATION AUDITED:
YES (authenticateToken, requireAdmin, CSRF, rate limiter verified)

TOKOTELEGRAM/BATCH FLOW AUDITED:
YES (Channel allocation, batch creation, and inventory summary verified)

CLAIM/ACTIVATION FLOW AUDITED:
YES (100% hash-based; independent of recoverable credential storage)

DEPENDENCY IMPACT AUDITED:
YES (Admin, Backend, Public, Desktop, Backup, Logging all mapped)

GLOBAL REGRESSION SURFACE IDENTIFIED:
YES (No-regression verification plan established)

KNOWN PUBLIC BASELINE INCLUDED:
YES (npm run public:dev, Pricing, Download, Home FREE card preserved)

RECOMMENDED OPTION:
OPTION B — ENCRYPTED RECOVERABLE LICENSE KEY (AES-256-GCM)

RECOMMENDATION SUMMARY:
Implement AES-256-GCM authenticated encryption for license keys at rest using an external server-side encryption key (LICENSE_ENCRYPTION_KEY). Retain SHA-256 hash verifier for claim and desktop activation. Remove plaintext from generic admin DTOs and expose full keys only via an explicit, authenticated, rate-limited, audit-logged server-side reveal endpoint (POST /api/v1/admin/licenses/:id/reveal).

IMPLEMENTATION PERFORMED:
NO

NEXT PHASE REQUIRED:
YES (Implementation Phase upon Owner Approval of Design Decisions)

DECISIONS REQUIRED FROM OWNER:
1. Approval of Dual Model (Legacy hash-only rows remain masked; new rows become revealable).
2. Approval of Single-License Reveal vs No Bulk Decryption Export.
3. Approval of Re-authentication policy (Active Admin Session vs Password Re-prompt).

KNOWN LIMITATIONS:
Historical licenses with NULL license_key are cryptographically non-recoverable from SHA-256 hashes.
================================================================================
```
