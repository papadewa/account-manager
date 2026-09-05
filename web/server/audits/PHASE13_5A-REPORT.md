# PHASE 13.5A — SQLITE → POSTGRESQL / SUPABASE MIGRATION ARCHITECTURE AUDIT REPORT

Audit date: 2026-09-04. Repository: `C:/laragon/www/account-manager`.

AUDIT ONLY. No production database opened, migrated, exported or modified. No Supabase connection, dependency installation, client redesign or production source edits. Findings describe source and freshly constructed in-memory schema, **not the contents or health of an existing platform.db**.

Evidence appendices (part of this report):

- [Complete schema: 16 tables / 158 columns, types, defaults, PK/FK/UNIQUE/CHECK/index definitions](C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-SCHEMA.md)
- [Exact source paths and line occurrences: SQL, transactions, SQLite features, tests](C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-USAGE.md)
- [Machine-readable inventory, source hashes, schema and audit probes](C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-INVENTORY.json)
- [Reproducible audit-only helper](C:/laragon/www/account-manager/tests/audit-phase13_5a.ts)

## 1. Executive summary

Architecture is ready to implement in a separate Phase 13.5B: Express remains the only authority; use **pg/node-postgres**, explicit async repository/service transactions, a PostgreSQL baseline and a verified freeze/export/import/switch cutover. Do not route Desktop, Public or Admin directly to Supabase.

This is not a connection-string-only replacement. The principal work is replacing synchronous SQLite transaction semantics, converting row types without changing JSON contracts, and making every writer follow the same locking protocol. PostgreSQL safety is **designed, not yet implemented or validated**.

Key evidence-backed findings:

| Finding | Migration significance |
| --- | --- |
| 15 tables after migrations; 16 after app construction | `user_resources` is created by a route; baseline must include it. |
| schema.sql stops at 007 | Missing seven Founder columns and all of user_resources. Do not translate this file alone. |
| SQLite `.immediate()` provides coarse serialization | PostgreSQL READ COMMITTED without parent locks would allow quota/ownership races. |
| Existing restore can produce two unstarted owned licenses | A new partial unique index would change behavior; stage separately, not silently. |
| Batch SUBSCRIPTION/null passes current CHECK | SQL NULL makes the expression unknown; additional strict checks require explicit compatibility handling. |
| PRAGMA foreign_keys=OFF inside transaction remains enabled | Historical migration 004 must not be replayed blindly against populated source data. |
| DATABASE_URL currently means a SQLite filename | Current code ignores `postgres://` as a driver switch and treats `postgresql://` as a path. Never put production PostgreSQL credentials into the old launcher. |
| Desktop still references better-sqlite3 | Remove it from future server packaging only; do not remove root dependency blindly. |

## 2. Current database architecture

`web/server/src/server.ts` loads dotenv, checks security, calls `getDb()`, constructs `createApp({db})`, then listens. `database/db.ts` owns a synchronous singleton and WAL/FK/synchronous settings. `app.ts` runs migrations, constructs repositories/services, and registers routes. Raw data access is PARTIAL: repositories are the main boundary, but services and routes also hold the concrete database.

Default server file is `web/server/database/platform.db`; legacy `server/database/platform.db` is selected if only that file exists. `.env.example:18` still suggests the old path. An actual deployment may override it; no production file was opened to determine which is authoritative there. Resolve the real source path before a later export.

```text
Desktop / Public Website / Admin
              ↓ existing HTTPS API contracts
     Account Manager Express backend
              ↓ server-only SQL connection
        managed PostgreSQL (Supabase)

Desktop Data/ → local workspace/browser profiles (unchanged)
```

## 3. All SQLite entrypoints

Exact production entrypoints:

- `web/server/src/database/db.ts:8,20`: path resolution, singleton connection, mkdir, WAL/FKs/NORMAL, close.
- `web/server/src/server.ts:12`: opens server DB; `app.ts:141` constructs app and runs migrations.
- `web/server/src/database/migrations.ts:13`: migration runner/seeds/test-only destructive rollback helper.
- `web/server/src/database/schema.sql`: historical snapshot, not runtime source of truth.
- `web/server/src/routes/resources.routes.ts:24`: extra startup DDL.
- `desktop/electron/storage/index.ts:94`: separate read-only workspace SQLite fallback for storage statistics. Never migrate this to PostgreSQL.
- `desktop/electron/store.ts:14,91`: workspace.db path and currently disabled SQLite initializer/JSON fallback; not authoritative platform data.

Test connection constructors and SQL occurrences are fully listed in the usage appendix, including preview helper and file-based fixtures. `tests/run-real-electron-isolation.cjs` transaction matches are browser IndexedDB, not server SQL. Lexical matches in comments/JS typeof are explicitly not classified as actual SQLite features.

## 4. better-sqlite3 usage

25 server modules directly import the driver (some only for types):

```text
web/server/src/app.ts
web/server/src/database/db.ts
web/server/src/database/migrations.ts
web/server/src/repositories/auditRepository.ts
web/server/src/repositories/commerceRepository.ts
web/server/src/repositories/deviceRepository.ts
web/server/src/repositories/licenseInventoryRepository.ts
web/server/src/repositories/licenseRepository.ts
web/server/src/repositories/notificationRepository.ts
web/server/src/repositories/planRepository.ts
web/server/src/repositories/userRepository.ts
web/server/src/repositories/versionRepository.ts
web/server/src/repositories/webOAuthStateRepository.ts
web/server/src/repositories/webSessionRepository.ts
web/server/src/routes/admin.routes.ts
web/server/src/routes/devices.routes.ts
web/server/src/routes/licenses.routes.ts
web/server/src/routes/resources.routes.ts
web/server/src/routes/webAuth.routes.ts
web/server/src/services/commercePricingService.ts
web/server/src/services/deviceCheckInService.ts
web/server/src/services/deviceService.ts
web/server/src/services/licenseClaimService.ts
web/server/src/services/licenseInventoryService.ts
web/server/src/services/licenseStartService.ts
```

Desktop has one require in storage/index.ts. Twenty existing test/helper files import it; the audit helper adds one more. Complete names are in sections 37–38 and the machine inventory. No package changes now.

## 5. Migration system

All eight migrations live in `web/server/src/database/migrations.ts`; no per-file migrations and no `applied_migrations` table. Tracking is `migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name UNIQUE, applied_at epoch-ms)`. Startup checks names; there are no checksums or cross-process migration locks. Each numbered migration has its own transaction; earlier committed steps remain if a later one fails.

| Name | Actual effect |
| --- | --- |
| 001_initial_schema | users/plans/licenses/devices/application_versions, identity/lookup indexes; default FREE/PRO seeds. |
| 002_license_type | Attempts license_type/activated_at additions; catches all ALTER errors, records success regardless. Fresh 001 already has columns. |
| 003_plan_resource_limits | Adds max_presets if absent; rewrites FREE/PRO limits to official historical values. |
| 004_admin_and_commerce | Rebuilds licenses for nullable owner + billing cycle; audit_logs, commerce_settings, promotions, admin_notification_settings and seeds. |
| 005_web_auth_security | Signature metadata repair; web_sessions and web_oauth_states, unique/expiry indexes. |
| 006_portal_model_normalization | Adds deactivated_at if absent; remaps legacy LIFETIME plan references to PRO and deletes legacy plan. |
| 007_license_inventory | sales_channels, license_batches, license_allocations, generation_batch_id FK/index and TOKOTELEGRAM seed; immediate transaction. Defers for intentionally incomplete auth fixtures. |
| 008_commerce_founder_pricing | Seven Founder columns on commerce_settings, initializes started time; immediate transaction, skips absent commerce table. |

Fresh replay followed by a second run passed: eight applied initially, zero again. This proves name-based idempotency for the fresh fixture, not safety of every historical populated database. `CREATE IF NOT EXISTS` cannot establish column parity. Caught ALTER errors in 002/003 can conceal unrelated failure. Migration 004 toggles foreign_keys inside its transaction, which SQLite does not permit to change enforcement; the probe returned 1. With existing child rows, table rebuild/drop can fail or affect references depending on actions. Do not run old migrations on the only source copy. [SQLite PRAGMA semantics](https://www.sqlite.org/pragma.html#pragma_foreign_keys).

`rollbackAll()` drops all listed tables with FKs off; it is test reset, **not a production down migration**. There is no per-version production rollback. Preserve source history, do not replay these engine-specific transformations in PostgreSQL.

## 6. Complete schema inventory

Runtime schema contains 16 tables, including migration tracking; no order/payment tables. SQLite's internal sqlite_sequence is excluded and must not be imported as an application table.

| Table | Columns | Role |
| --- | ---: | --- |
| users | 11 | OAuth identity, email, role/status |
| plans | 11 | FREE/PRO entitlement policy metadata |
| licenses | 16 | key hash, ownership, clock, policy, batch provenance |
| devices | 12 | per-user identifier, active binding and release state |
| application_versions | 15 | signed updater metadata |
| audit_logs | 7 | append-only-by-application operational history |
| commerce_settings | 15 | legacy ordering settings plus Founder singleton |
| promotions | 13 | legacy promotion definitions, not Toko coupon sync |
| admin_notification_settings | 7 | legacy notification preferences |
| web_sessions | 8 | hashed opaque session + CSRF binding |
| web_oauth_states | 7 | single-use state hash/encrypted PKCE |
| sales_channels | 6 | provider-neutral inventory channel |
| license_batches | 10 | batch variant/quantity/admin/channel |
| license_allocations | 12 | immutable-per-license allocation provenance |
| user_resources | 5 | server-side resource count/enforcement records |
| migrations | 3 | SQLite history |

Full column-by-column inventory, exact source DDL, defaults, nullable/FK/unique/enum-like constraints and target candidates are in the schema appendix. No assumption that a real file is already at this final schema.

## 7. Column/type mapping

Keep identifiers, hashes, URLs, names, provider IDs, codes and enum-like values TEXT. Every INTEGER `*_at` timestamp maps to TIMESTAMPTZ(3), with millisecond-number DTO conversion. Counts/limits/revision stay INTEGER after range preflight; package_size → BIGINT with bounded safe-number conversion. `migrations.id` is the sole integer identity; new PG history has its own identity/versioning.

Seven boolean-like columns map explicitly to BOOLEAN (§10). promotions.discount_value is REAL: preserve DOUBLE PRECISION for parity; switching legacy percentage/fixed semantics to NUMERIC is a separate business/data decision. Current actual price integers live in productCatalog.ts, not a price table. Preserve audit_logs.metadata as nullable JSON text initially; JSONB is optional after JSON validation and consumer mapping. recipient_emails is a string and applicable_plans is `ALL`/string, not assumed JSON. Scheduled HH:mm strings/timezone remain TEXT; they are wall-clock settings, not instants.

SQLite TEXT PRIMARY KEY does not necessarily imply NOT NULL in its rowid tables; target PK will. Scan real IDs for null/type anomalies before import rather than assuming nominal DDL is enforced. Existing check gaps must not be auto-repaired by coercion. [PostgreSQL constraint semantics](https://www.postgresql.org/docs/current/ddl-constraints.html).

## 8. ID strategy

Preserve all IDs exactly as TEXT, including case. Current mixed formats are not PostgreSQL UUID values: usr_ (Math.random/time in Google repository, UUID slice in dev auth); dev_/lic_/ver_/aud_/prm_/acc_/grp_/pst_ with 16 hex slices; inventory lic_/batch_/alloc_ with 20; ws_/woa_ with 20; fixed plan_free_default, plan_pro_default, channel_tokotelegram, default_settings, default_notification_settings. No integer business IDs, no last-insert-ID dependency. Do not replace prefixes, generate new IDs or derive ownership from a new UUID. Any future entropy improvement is outside this migration.

## 9. Timestamp strategy

Current storage/API is Unix epoch **milliseconds as JS number**, derived mainly from Date.now. This includes created/updated/last_login, first/last_seen, activated/starts/expires, deactivated, published, allocated/released/completed, Founder started/closed/last_reconciled, sessions last_used/revoked and OAuth used. Audit JSON contains numeric timestamps too; do not recursively change them.

Use TIMESTAMPTZ(3), bind Date values from validated epoch-ms and map all reads to `.getTime()` before domain comparison/JSON. Null remains null, zero remains epoch zero; do not reuse repository `value || null` when importing. Preserve clock algorithms in backend JS: UTC calendar clamp, leap year and legacy +30 days. Compute one server-authoritative start time after locks, not a client time or repeated SQL NOW. Do not introduce SQL interval math or compare pg Date objects to millisecond fields accidentally. Configure session timezone UTC; round-trip millisecond parity is mandatory. TIMESTAMPTZ stores instants, not the original named timezone. pg returns timestamps as Date; parsers/types require explicit handling. [node-postgres types](https://node-postgres.com/features/types).

## 10. Boolean strategy

Actual fields: application_versions.mandatory; commerce_settings.is_ordering_open/founder_enabled; admin_notification_settings.notify_on_payment_proof/notify_on_license_alert/notify_on_system_alert/is_enabled. Most lack 0/1 CHECK today (Founder has it). Convert only validated 0→false, 1→true; quarantine any other stored values for a decision.

Adapt VersionRepository, CommerceRepository, NotificationRepository, CommercePricingService: remove boolean-to-1/0 binding and SQL THEN 0; return real booleans. Current `Boolean(row.value)` is safe for PG booleans but dangerous for string `"0"`; avoid generic truthiness in importer. Integer flags in SQLite PRAGMA/test schema are not app booleans.

## 11. Enum strategy

Recommend **TEXT + CHECK**, not native PG ENUM. Preserve role USER/ADMIN; user ACTIVE/SUSPENDED/DISABLED; plan ACTIVE/INACTIVE; license UNUSED/INACTIVE/ACTIVE/EXPIRED/SUSPENDED/REVOKED and FREE/SUBSCRIPTION/LIFETIME; billing MONTHLY/YEARLY nullable; device ACTIVE/DEACTIVATED/BLOCKED; release STABLE/BETA/NIGHTLY; channel ACTIVE/DISABLED; allocation ALLOCATED/ACTIVATED/RELEASED; order MANUAL/SCHEDULED; promotion PERCENTAGE/FIXED and ACTIVE/INACTIVE; resources account/group/preset. Full clauses in appendix. Plan code/provider/audit action are not currently exhaustive DB enums. Founder count_source is **computed constant MANUAL_RECONCILIATION**, not a persisted column. TEXT checks retain migration flexibility without a new ORM/type dependency.

## 12. Foreign keys

All current FKs have ON UPDATE NO ACTION, immediate/non-deferrable behavior. Preserve the following DELETE actions:

| Child reference | Parent | DELETE | Nullable |
| --- | --- | --- | --- |
| licenses.user_id | users.id | CASCADE | yes |
| licenses.plan_id | plans.id | RESTRICT | no |
| licenses.generation_batch_id | license_batches.id | RESTRICT | yes |
| devices.user_id | users.id | CASCADE | no |
| devices.license_id | licenses.id | SET NULL | yes |
| web_sessions.user_id; user_resources.user_id | users.id | CASCADE | no |
| audit_logs.admin_user_id | users.id | RESTRICT | no |
| license_batches.plan_id | plans.id | RESTRICT | no |
| license_batches.sales_channel_id | sales_channels.id | RESTRICT | no |
| license_batches.created_by_admin_user_id | users.id | RESTRICT | no |
| license_allocations.license_id | licenses.id | RESTRICT | no |
| license_allocations.sales_channel_id | sales_channels.id | RESTRICT | no |
| license_allocations.batch_id | license_batches.id | RESTRICT | no |
| license_allocations.allocated_by_admin_user_id | users.id | RESTRICT | no |
| license_allocations.released_by_admin_user_id | users.id | RESTRICT | yes |

Consequences: deleting a user with inventory/audit dependencies can be restricted despite other CASCADE links. `admin_user_id` also records customer-initiated claim/start actors; do not require their role to be ADMIN in importer. Device release explicitly clears binding/counter; SET NULL is not a replacement for release behavior. OAuth states have no user FK. Audit target_id is polymorphic and deliberately not an FK. Do not add guessed foreign keys.

## 13. Unique constraints

PK on every id. Additional uniqueness: users.email and (provider,provider_user_id); plans.code; licenses.license_key_hash; devices(user_id,device_identifier); versions(version,platform,architecture,release_channel); migrations.name; promotions.code; sales_channels.code NOCASE; license_allocations.license_id; web_sessions.token_hash; web_oauth_states.state_hash.

One-allocation-ever is schema-enforced even for RELEASED. At-most-one unstarted license, device capacity and current-plan choice are service rules, not unique constraints today. Case-insensitive lookup does not mean users.email/plans.code/promotions.code have case-insensitive UNIQUE; they currently do not. Do not silently broaden uniqueness.

## 14. Check constraints

Existing CHECK clauses cover states, batch quantity 1–100, batch activation_limit 1–999, batch variant combination, release-note length/required release actor/time, channel uppercase, Founder flag/quota/count. See exact DDL appendix.

Licenses.activation_limit itself has **no 1–999 schema CHECK**; endpoints validate it but legacy repository fallback can be 999999. Active-license clock consistency, lifetime null expiry, nonnegative counters, device owner/license owner match and permanent closed_at are not cross-row/schema-enforced. Do not clamp or reject existing rows without preflight/approval. Candidate additional checks are valuable only after compatibility cleanup: license range, nonnegative counters and explicit batch SUBSCRIPTION billing IS NOT NULL. A CHECK accepts NULL; the probe confirms current batch constraint accepts SUBSCRIPTION/null. Owner/device and quota invariants require transactions rather than a cross-table CHECK.

## 15. Index inventory

Appendix lists all 48 indexes including SQLite PK/UNIQUE auto-indexes, exact column order, DESC and collation. Twenty-two explicitly named indexes:

| Index(es) | Query purpose |
| --- | --- |
| idx_users_email; idx_users_provider_uid | login/email/provider lookup (email index duplicates exact UNIQUE; NOCASE lookup needs separate assessment) |
| idx_licenses_user_id; idx_licenses_hash; idx_licenses_generation_batch | owner list, key verification, batch join; hash index duplicates UNIQUE |
| idx_devices_user_id; idx_devices_license_id | owner/device list and active license count |
| idx_app_versions | platform/architecture/channel release lookup |
| idx_audit_logs_created_at; idx_audit_logs_admin_id | recent audit pages and actor filter |
| idx_promotions_code | legacy code lookup; duplicates UNIQUE |
| idx_web_sessions_token_hash; idx_web_sessions_user_active; idx_web_sessions_expiry | auth, revoke-all, cleanup; hash duplicates UNIQUE |
| idx_web_oauth_states_hash; idx_web_oauth_states_expiry | consume and cleanup; hash duplicates UNIQUE |
| idx_sales_channels_status | channel status filtering |
| idx_license_batches_variant; idx_license_batches_channel | product filter, channel/recent batches |
| idx_license_allocations_batch; idx_license_allocations_channel_status | provenance batch and allocation inventory filter |
| idx_user_resources_user_type | quota counts |

PG should preserve logical PK/unique/lookup coverage, not duplicate index objects blindly. Add/reshape hot query indexes only with explain/tests: active devices(license_id) WHERE status='ACTIVE'; unlicensed devices(user_id) WHERE status='ACTIVE' AND license_id IS NULL; licenses(user_id,created_at DESC,id); release platform/arch/channel + published_at DESC/id; audit(created_at DESC,id). Retain nonunique unstarted lookup if no safe unique index yet. FKs are not automatically indexed on the referencing side in PG; parent-delete/admin history paths may need additional referencing indexes after measurement. Low load does not justify broad GIN/trigram/partitioning now.

## 16. Query inventory

Classification A (repository boundary): all eleven repositories listed in §4 handle SELECT/INSERT/UPDATE, multi-table joins, lists and aggregates; web session/state repositories also DELETE cleanup. LicenseInventoryRepository contains three repository classes and product-summary CASE/COUNT DISTINCT/SUM GROUP BY. Version reads are release-channel filters, not SQL semver sorting.

Classification B (service SQL): CommercePricingService reconciles the singleton; LicenseStartService directly recounts devices after denial. Device, claim, inventory services own concrete synchronous transactions while using repositories.

Classification C (route SQL): admin.routes.ts:70–89 dashboard aggregates; resources.routes.ts DDL plus count/insert/delete/list resource logic. Admin user suspension/restoration and web OAuth callback manage transactions in routes. licenses/devices routes pass concrete DB into services.

Classification D: migrations.ts and schema.sql contain schema/seeds; resources route is the exceptional runtime DDL. Classification E: all direct-SQL test fixtures/trigger injections listed in usage appendix. Move route aggregates/resource SQL into small dedicated repositories and route DDL into baseline in 13.5B; no wholesale application reorganization required.

## 17. SQLite-specific SQL

Exact occurrences are in usage appendix; key translations:

| Current occurrence | Required PG treatment |
| --- | --- |
| db.ts:36–38 journal_mode/WAL, foreign_keys, synchronous | no SQL equivalent at app connection; use PostgreSQL durability/constraints, never turn them off |
| migrations.ts PRAGMA table_info/sqlite_master/optimize; rollbackAll PRAGMAs | PG catalogs/migration history; not copied to baseline |
| migrations.ts:17 AUTOINCREMENT | PG identity for new history; archive old history |
| migrations.ts:254,291,460 INSERT OR IGNORE | ON CONFLICT on intended PK/code DO NOTHING, not suppression of arbitrary constraint errors |
| migrations.ts:522; commerceRepository.ts:40; notificationRepository.ts:21 INSERT OR REPLACE | explicit conflict targets and selected UPDATE columns; never delete/reinsert settings and reset Founder history |
| licenseRepository.ts:181 MAX(0, activated_devices - 1) | scalar GREATEST(0,...) |
| userRepository.ts:32; planRepository.ts:32; commerceRepository.ts:138; licenseInventoryRepository.ts:55; versionRepository.ts:41–43,69–71; migrations.ts:373–374,402 | explicit compatible normalization/equality; no COLLATE NOCASE in PG |
| migrations.ts:479 typeof(founder_purchase_count)='integer' | integer column with count CHECK |
| all prepare(...).get/all/run, ? and @field bindings | await query with $1..$n and typed row mapper |
| service `.immediate()` calls and result.changes | locking protocol + rowCount/RETURNING |

No executable server use of last_insert_rowid(), strftime(), datetime(), json_extract(), WITHOUT ROWID, SQL RETURNING or INSERT ... ON CONFLICT was found. Queries do use LIMIT/OFFSET, COALESCE, CASE, COUNT, SUM and joins, largely portable after parameter/type conversion. SQLite-only tests add PRAGMA, RAISE(ABORT) triggers and SQLite error messages. JS `typeof`/IndexedDB matches are not SQL migration work.

## 18. UPSERT differences

UserRepository.upsertGoogleUser and DeviceRepository.upsert/upsertAuthorized are read-then-insert/update, not atomic SQL UPSERT. User matches provider first, then case-insensitive email, preserving identity rules. Device conflict is (user_id,device_identifier); legacy upsert keeps an existing license on null via COALESCE, while authorized upsert assigns null exactly and reactivates. Preserve that distinction; only authorized capacity-checked flow may create/reactivate a slot.

Settings lazy initialization should use ON CONFLICT(id) DO NOTHING then SELECT; update only explicit fields. Default plans must not use destructive replacement over imported IDs/policy. Seeds apply to fresh DB or fill truly absent system rows, not reset imported Founder/plan values. Batch hash collision retries in PG must use conflict-target DO NOTHING RETURNING or SAVEPOINT: after 23505, merely catching and continuing leaves the transaction aborted. Do not consume the plaintext response until the whole batch commits.

## 19. Transaction inventory

| Current boundary | Exact source | PG requirement |
| --- | --- | --- |
| explicit start, auto start, raw verify | licenseStartService.ts:40,54,89 → immediate | one client; user/license/device/allocation protocol |
| capacity-denial counter repair | licenseStartService.ts:205; deviceCheckInService.ts:52 | separate post-rollback transaction, same locks, fresh recount |
| device check-in | deviceCheckInService.ts:46 | shared owner/target locks; called inline by first-start without nested independent transaction |
| device release | deviceService.ts:19 | lock owner, bound license, device; state/counter atomically |
| Portal claim | licenseClaimService.ts:33 | user then license; conditionally bind and audit |
| batch generate/release/channel status | licenseInventoryService.ts:76,193,223 | channel eligibility reread under lock; batch atomic; license before allocation on release |
| Founder reconcile | commercePricingService.ts:64 | lock settings row, compare revision, update and audit |
| OAuth state consume | webOAuthStateRepository.ts:33, deferred tx | conditional consume or row lock; exactly-once |
| web OAuth callback account/session | webAuth.routes.ts:87, deferred tx | user upsert/session issue share client, network exchange remains outside |
| user suspend/restore | admin.routes.ts:182,217, deferred tx | lock target user, update/revoke sessions/audit together |
| resource account/group/preset create | resources.routes.ts:93,133,173, deferred tx | user lock before authoritative count/limit/write |
| migrations 001–006 | migrations.ts:120,137,157,180,306,364 | replace with PG baseline; exclusive migration runner |
| migrations 007/008 | migrations.ts:398,475, immediate | baseline/future transactional SQL migrations |

Admin license revoke/restore (`admin.routes.ts:422,456`) are currently update+audit without outer transaction. Admin device release commits inside service, then its route audit is separate. Session authenticate/rotate/cleanup are several synchronous calls, not one explicit tx. Do not assume comments saying “atomically log” create a transaction. In 13.5B make conflict-sensitive mutations + audit atomic and include the same locks to avoid new network interleavings; preserve business outcomes/response shapes. Session reads/writes need conditional touch/rotation and revocation-aware checks.

OAuth identity upsert needs special treatment because a new user has no row to lock. Within its short DB transaction, use transaction-scoped advisory keys for the normalized provider identity and email, acquired in deterministic sorted order, then re-read existing users and take the user-row lock. Keep exact current provider-first/email-fallback behavior and unique constraints; do not use a new email uniqueness policy implicitly. A bounded retry on the expected unique conflict must restart the transaction, not continue an aborted one. OAuth token exchange occurs before this transaction; single-use state consumption must not be repeated as part of a DB retry.

## 20. BEGIN IMMEDIATE replacement

Use normal **READ COMMITTED transactions with explicit parent-row locks**, not global SERIALIZABLE or broad table locks. One checked-out pg client for BEGIN → all repositories → COMMIT/ROLLBACK → release. Do not mix pool.query calls inside a transaction. [node-postgres transactions](https://node-postgres.com/features/transactions).

Canonical order for owner-affecting operations: user row `FOR NO KEY UPDATE` (serializes owner predicates without blocking unrelated FK key-share checks), involved license rows `FOR UPDATE` sorted by id, existing device rows sorted by id, allocation row if needed. Never acquire license after locking its device/allocation. Reads used to discover IDs before the locks are advisory only: reread under lock; if owner/binding changed such that a new earlier lock is needed, rollback/retry from discovery. FREE has no license row, so user lock is essential; locking a nonexistent device does not protect an empty slot.

All writers must cooperate: register/activate/verify, Portal/admin release, license revoke/restore/owner bind, user suspension and quota resources. Founder uses singleton row lock; batch eligibility uses channel row lock. Do not hold DB locks during Google HTTP requests. Bounded retries for deadlock 40P01/serialization 40001; no blind retry after uncertain COMMIT or emitted keys. Acquire locks then execute count/read in a **new statement** so a waiter sees the preceding commit. [PostgreSQL locking](https://www.postgresql.org/docs/current/explicit-locking.html).

## 21. Device-race PostgreSQL design

The prompt's example has a count ambiguity: limit 2 with A+B active has **zero** free slots. Both C and D must fail. To race for one remaining slot, release A first (or begin with only B).

Transaction for C/D: lock user; reread/select current license under lock; lock target and any previous device-bound license in sorted order; reread device and live license status/expiry/limit; count actual ACTIVE device rows. Same ACTIVE identifier already on target succeeds without consuming capacity. A new/reactivated binding only proceeds if count < activation_limit. Upsert exact binding, recalculate both old/new counters, return entitlement after commit. Winner leaves 2 rows; loser waits and then sees 2 → capacity denial. No counter-only reservation and no SELECT FOR UPDATE solely over existing devices. A/B full and one-slot C/D races both belong in PG integration tests.

## 22. First-activation transaction design

Lock user and candidate license; revalidate suspended/revoked/expired/owner and allocation eligibility. Determine first-start from INACTIVE + activated_at null. Optional legacy raw-key bind remains allowed. Compute the server clock once, validate device quota under the same transaction, set ACTIVE/activated_at/expires_at, write/reactivate device, update derived counts, conditionally transition ALLOCATED → ACTIVATED and audit once. RELEASED stays RELEASED. Re-read/map entitlement within transaction; send only after commit. Any denial/insert/audit/commit failure must not expose a successful PRO response. Keep monthly/yearly/Lifetime algorithms and original clocks on repeats/restores.

## 23. Claim race design

Lock requester user then hash-selected license. Check allocation, ownership, status and user's existing active/unstarted licenses again after locks. Same-owner retry returns existing claim. Conditional UPDATE `WHERE id=$id AND user_id IS NULL AND status='INACTIVE' AND activated_at IS NULL RETURNING ...`; require one row. Two users own different user locks but contend for the same license: one commits, the other sees foreign ownership and returns existing generic conflict. Claim never starts clock or registers a device. Same user racing two different keys is serialized by the user lock, even if initially no license row exists.

## 24. One-unstarted-claim enforcement

Current exact predicate is `user_id = ? AND status='INACTIVE' AND activated_at IS NULL`; it does not filter by allocation, FREE, or billing cycle. The claim service enforces it under immediate transaction; auto-start detects >1 and returns CLAIMED_LICENSE_CONFLICT.

Candidate PG partial unique index: UNIQUE(user_id) WHERE user_id IS NOT NULL AND status='INACTIVE' AND activated_at IS NULL. However, a synthetic sequence with owned REVOKED unstarted old key + INACTIVE new key, then existing restoreLicense(old), yields **two** unstarted keys. Legacy fixtures also intentionally contain multiples. Thus **do not add this unique index in a behavior-preserving baseline**. Start with user lock + nonunique predicate index and preserve explicit legacy-conflict handling. Enabling the unique index requires approved restore-conflict behavior and preflight/resolution of duplicates (no silent deletion/reassignment). Partial uniqueness is technically available, but safety is a business compatibility decision. [PostgreSQL partial indexes](https://www.postgresql.org/docs/current/indexes-partial.html).

## 25. Allocation uniqueness

Retain unconditional UNIQUE(license_id), not a partial active-only index. Keep RESTRICT FKs and release metadata checks. This guarantees no second allocation row for a RELEASED license **as long as provenance rows cannot be deleted**. Runtime role should not have DELETE on allocations; future manual deletion would defeat “ever.” Release/start share license-before-allocation locking; never recreate a row as part of release/reclaim.

## 26. Founder state migration

Copy raw stored founder_enabled, count, quota=100, started/closed/last_reconciled/revision and all related audit rows exactly. Do not export derived `getFounderSettings()` in place of stored state: its enabled/status values are computed. Preserve MANUAL_RECONCILIATION as application constant. PostgreSQL reconcile locks default_settings, compares revision, preserves closed_at via COALESCE, uses BOOLEAN expressions, increments revision and writes both audit events within one tx. Count 100 → 99 must not reopen. No auto-sync, no counter derived from licenses, no reseed reset.

## 27. Session migration

web_sessions has unique SHA-256 token_hash, csrf_secret_hash, user FK, absolute 30-day expiry, idle 7-day threshold based on last_used_at, revoked_at. Cleanup on issue removes expired rows or revocations older than 30 days; it is not a scheduled background job. Preserve records and exact timestamps; do not extend expiry by import time.

web_oauth_states holds state hash and **AES-256-GCM encrypted** PKCE verifier (`v1.iv.tag.ciphertext`), return path, creation/expiry/used time. Consume is conditional used_at-null + expiry > now with affected-row guard. Preserve bytes and WEB_SESSION_SECRET if ongoing flows are retained; never decrypt/re-encrypt merely for migration. Pause new auth starts during freeze; let in-flight callbacks drain or fail safely and retry login. Session tokens are not stored plaintext. Existing browser cookies and JWT signing secret must stay unchanged to preserve sessions; do not log them. Async session touch must not resurrect revoked rows or move last_used_at backwards; use conditional predicates/GREATEST and maintain original error contracts.

## 28. License hash migration and secrets

Copy license_key_hash and key_prefix exactly; never call LicenseRepository.create(rawKey) to import, because plaintext is unavailable and create regenerates fields. No reconstruction, rehash, Unicode normalization, trimming or uppercase conversion of hashes. Current keys are normalized before SHA-256 issuance/verification; database hash is lowercase hex TEXT. Keep all legacy hashes and masked values.

Source/schema has no password, OAuth client-secret, bearer/access-token plaintext columns. OAuth verifier ciphertext is expected sensitive state, not a finding of plaintext secret storage. Env owns Google client secrets, JWT and encryption secret. This does **not** certify arbitrary content in production notes/JSON; audit sanitizer is shallow, release_note is free-form. Treat export/audit metadata as confidential, do not publish row payloads; broader recursive sanitization is an out-of-scope follow-up, not implemented here.

## 29. Synchronous → async impact

All `prepare().get/all/run` and `.transaction()` assumptions change. Calls must await data before truth tests, array operations, status checks, serialization and commits. Passing async callbacks to better-sqlite3 transactions is not a transitional solution. Propagate transaction-scoped repositories/client explicitly so nested services cannot commit separately. Convert callbacks, conditional returns and tests to Promise contracts; keep pure calendar/key/URL/entitlement-policy functions synchronous where no DB access is required.

Authentication is particularly dangerous: middleware/auth.ts currently interprets `userRepo.findById` synchronously; a Promise is truthy and missing status could fall back to token claims. Refactor and test suspension/role revocation from authoritative row. Route errors must catch rejected DB work before response. Map connection outages/timeouts to sanitized service errors, not INVALID_TOKEN or a successful FREE/PRO cache result.

## 30. Exact modules requiring async refactor

All eleven `web/server/src/repositories/*Repository.ts` files in §4; all six transaction services in §4; additionally `services/portalService.ts`, `services/webSessionService.ts`, `services/googleWebAuthService.ts` (state storage methods), DB-dependent portions of `services/entitlementService.ts`; `middleware/auth.ts`, `middleware/webSessionAuth.ts`; `database/db.ts` replacement/bootstrap, `app.ts`, `server.ts`.

Route callers: `web/server/src/routes/admin.routes.ts`, `auth.routes.ts`, `devices.routes.ts`, `licenses.routes.ts`, `plans.routes.ts`, `portal.routes.ts`, `public.routes.ts`, `resources.routes.ts`, `updates.routes.ts`, `users.routes.ts`, `versions.routes.ts`, `webAuth.routes.ts`; health.routes.ts gains readiness access. Existing route factory functions can remain sync after a ready persistence object is injected; handlers and service operations become async. Pure productCatalog/security config/releaseUrlPolicy/licensePolicy need no database-driven async change. Shared API entity/DTO shapes must remain unchanged; database row types stay server-only.

## 31. PostgreSQL client comparison

| Option | Fit / trade-off |
| --- | --- |
| pg / node-postgres | Recommended. Explicit Pool/PoolClient transactions, parameterized raw SQL/row locks and direct PostgreSQL; small conceptual change to existing repositories. Requires explicit row typing/mapping and separate SQL migration runner. |
| postgres.js | Viable tagged-template raw SQL with typed results and sql.begin; greater call-site rewrite. Automatic prepared statements require care with transaction pooling. No business advantage sufficient to prefer it here. |
| server-side supabase-js | Data API/RPC interface, not a drop-in checked-out SQL transaction client. These multi-step locks would move into DB RPC functions, expanding scope/vendor/API surface. Not recommended for persistence here. |
| ORM/query builder | None established in repository; introducing schema models/generated migrations plus async rewrite simultaneously adds risk. No ORM solely for this migration. |

Transaction APIs and Postgres.js behavior checked against primary documentation: [node-postgres](https://node-postgres.com/features/transactions), [Postgres.js](https://github.com/porsager/postgres), [Supabase connection methods](https://supabase.com/docs/guides/database/connecting-to-postgres). These are project-fit judgments, not a benchmark or dependency-size measurement.

## 32. Recommended driver

`pg` runtime + `@types/pg` development, version selected/pinned and compatibility-tested in 13.5B (not installed now). Use Pool with typed row mappers and a minimal `withTransaction` helper. PostgreSQL-specific SQLSTATE translation is centralized: expected unique conflicts become established 409 errors, foreign/check violations become appropriate safe validation/conflict results, infrastructure faults 503/500. Do not return raw SQL, binds, connection URI or constraints containing secrets.

## 33. Supabase client policy

No @supabase/supabase-js for database persistence. Only Express connects to PostgreSQL using database credentials; service-role API keys are unnecessary. No credentials in Desktop bundles, public Vite env, Admin HTML, shared types, logs, examples or reports. Supabase project is infrastructure, not a replacement auth authority.

## 34. Connection/pooling strategy

Current app is persistent Express, not established serverless/Docker deployment. Proposed initial per-process pool max=5, min=0 with configurable bounds, connect timeout ~5s and idle timeout ~30s; validate with actual capacity, replica count and latency. Reserve connections for migrations/admin/platform services rather than allocating the whole server limit to the app.

Prefer direct PostgreSQL for long-lived backend when network supports it; on IPv4-only Windows/hosting use Supabase session pooler. Transaction pooler is a later serverless/high-fanout option, not the default: avoid session-scoped state, named prepared statements and session advisory locks. Use direct/session endpoint for migrations/imports and pg_dump. Supabase documents direct IPv6 vs session-pooler IPv4 and transaction mode's prepared-statement limitation. [Connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).

## 35. SSL strategy

Production TLS with certificate and hostname verification; trusted CA/system roots or configured provider CA. Never normalize `rejectUnauthorized:false` as the solution. Keep SSL config explicit and avoid URL sslmode settings unexpectedly replacing the supplied ssl object. Local loopback PostgreSQL may use no TLS only with explicit LOCAL/TEST config; remote staging/production must verify TLS. [node-postgres SSL](https://node-postgres.com/features/ssl).

## 36. Repository abstraction recommendation

Current boundary is not engine-neutral. Minimal future `web/server/src/db/` contains client/pool, transaction helper, migration runner/SQL, row mappers/error types. Retain existing `repositories/` and `services/` directories; do not nest them again or move pure contracts into shared. Define small async domain repository interfaces and transaction-scoped dependency construction. Move admin dashboard SQL and resource SQL into dedicated server repositories; move resource DDL into baseline. No fake generic SQLite-compatible SQL API, automatic question-mark rewriting or general-purpose ORM abstraction.

## 37. Test database strategy

Use real local PostgreSQL for persistence/locking gates. Fastest low-complexity default: a dedicated disposable **test database**, isolated schema per worker/run, fixed validated search_path/client injection; no public/prod schemas. Migrations/schema parity once per worker; reset only explicitly named test schema or fresh DB. Use multiple independent clients/barriers for races. Wrapping a whole test in an outer rollback is insufficient for HTTP multi-connection commit/race tests. Unit tests for pure policy/copy/cache remain DB-free; mocks cannot certify locking.

Testcontainers is optional if Docker already works, not mandatory on Windows. CI may supply a PostgreSQL service container; native local PostgreSQL is equally suitable. SQLite fixtures remain for importer/legacy comparison and Desktop-only tests, not as PG correctness evidence. Match target PostgreSQL major version when selected.

## 38. SQLite-specific test assumptions

Existing imports requiring classification/adaptation:

```text
tests/auth.test.ts
tests/database.test.ts
tests/entitlement_extension.test.ts
tests/license.test.ts
tests/phase10.test.ts
tests/phase11.test.ts
tests/phase12_5b_web_auth.test.ts
tests/phase12_5c_portal_api.test.ts
tests/phase12_5d_static_hosting.test.ts
tests/phase12_5e_production_integration.test.ts
tests/phase13a2_device_enforcement.test.ts
tests/phase13b_inventory.test.ts
tests/phase13c_portal_claim.test.ts
tests/phase13e1_home_ui.test.tsx
tests/phase13e_pricing.test.ts
tests/phase13f_commerce_e2e.test.ts
tests/phase9.test.ts
tests/preview-phase13e1.ts
tests/reliability.test.ts
tests/server.test.ts
```

Most construct `:memory:` and use synchronous direct repositories/SQL + runMigrations/rollbackAll. license.test.ts and phase9.test.ts use cwd SQLite files; reliability.test.ts uses os.tmpdir()/awm-crash-test.db and separate local schema. database/reliability tests for Desktop storage should remain SQLite/JSON tests, not be indiscriminately ported. 13B constructs old migration shapes/FK toggles; 12.5B uses partial legacy schema. auth.test.ts:157 matches `UNIQUE constraint failed`; replace with domain error or SQLSTATE. 13E:96 and 13F:182 use SQLite RAISE(ABORT) trigger injection; use PG trigger/savepoint or injected repository failure. 13F FK/integrity PRAGMAs become PG catalog/invariant checks.

Fake Date.now controls application clock, not PostgreSQL NOW. Preserve injected/server clock path so calendar tests stay deterministic. COUNT/BIGINT string decoding, async hooks, transaction failure/retry, schema cleanup and explicit readiness need new fixtures. Retain temporary portable root isolation for mixed Desktop tests to protect Data/.

## 39. Cutover strategy

Recommend **freeze → consistent SQLite snapshot → export/import isolated target → validate → switch backend version/config → internal smoke → enable writes**. No read fallback, no live dual database authority. Use two deployable backend artifacts for rollback (old SQLite build + new PostgreSQL build), rather than claiming DATABASE_URL alone switches the current code.

## 40. Dual-write decision

NO. Expected low workload supports a short scheduled maintenance window. Dual-write introduces conflicting commits, clocks, counters and secrets/inventory replay risk disproportionate to availability needs. No automatic SQLite fallback on PostgreSQL failure; fail closed and signal readiness failure.

## 41. Existing SQLite data migration plan

If existing authoritative data matters, migration is REQUIRED; a clean new install may have no rows to migrate. Existence/customer status of the real file remains uninspected, so default to preserving it, not resetting it.

In 13.5C build explicit read-only snapshot exporter and parameterized importer with known table/column allowlist. Recommended low-scale transport: encrypted, access-restricted NDJSON per table plus manifest with schema version, count and canonical row digests; alternatively direct row streaming between snapshot reader and target reduces plaintext artifacts. Never import SQLite `.dump` verbatim. Preserve every raw business row, including hashes, nulls, times, legacy states, audits and configs. Validate all conversions before writes; abort on malformed/duplicate/out-of-range data, do not silently “fix” or filter rows. Populate empty target in one transaction at low scale, after preflight; do not rerun over a live target with upsert. Seeds must not overwrite imports.

## 42. Import order

Create target schema first. Insert users and plans; sales_channels; license_batches; licenses; license_allocations; devices; web_sessions and user_resources; audit_logs. Independent tables application_versions, commerce_settings, promotions, admin_notification_settings, web_oauth_states can follow. Import original migration history into a separate legacy-history record/archive, not as applied PostgreSQL steps. This graph is acyclic; no reason to disable FKs. For future cycles only explicitly deferrable constraints in one import transaction, then validate before commit; never blanket-disable enforcement or triggers permanently.

## 43. Null/case/search semantic differences

Preserve null vs empty string, no `= NULL`, no importer truthiness defaults. Snapshot nullable license owner/batch/clock and released device binding faithfully. PostgreSQL defaults descending NULL order differs from SQLite: use explicit NULLS LAST/FIRST to match any nullable order keys. Type checks reject SQLite affinity anomalies; report before cutover.

Current NOCASE is SQLite's ASCII behavior; PostgreSQL lower/ILIKE can fold non-ASCII differently depending on collation. For behavioral parity use explicit ASCII canonicalization for equality (translate A–Z→a–z, tested), retain original stored values and exact UNIQUE unless approved otherwise. No CITEXT by default. Admin user/device/license/inventory LIKE search should use ILIKE for ordinary ASCII search, with tests for wildcard %, _, escaping and non-ASCII. Document any deliberately accepted Unicode expansion rather than changing identity uniqueness silently. Candidate normalization indexes must match actual expressions and collision preflight.

## 44. Pagination / RETURNING / row counts

Lists in user/device/license/inventory/audit/commerce repositories often order only by timestamp; UUID generation batches produce ties. Preserve primary sort, add id tie-breaker (same direction) in PG and test page boundary consistency. `findLatest` release tie needs deterministic agreed ordering; preserve semantic release selection, do not assume lexicographic version is semver. Validate nonnegative bounded LIMIT/OFFSET; bind $n values.

INSERT then fetch and UPDATE then findById are RETURNING candidates in device, license, channel, promotion and session paths. Preserve safe projection—no hash field added to HTTP responses. Map `.changes === 1` at license bind, OAuth consume, allocation activate/release/channel update to guarded rowCount or RETURNING length. Revoke session checks >0 even if already revoked; preserve idempotent semantics. PG COUNT/SUM BIGINT can arrive as strings; normalize to safe numbers, do not concatenate/count incorrectly. No last_insert_rowid dependency.

## 45. Startup architecture

Proposed: validate env/driver → construct pool → acquire connection/SELECT 1 → verify server version/TLS → verify expected schema migration checksums → construct async dependencies/routes → listener. Migration application belongs to an explicit deployment job with advisory/exclusive migration lock; LOCAL/TEST may explicitly run it on startup. Runtime role should only verify, not own schema. On failure do not start accepting traffic or fallback to SQLite. Shutdown stops accepting requests, drains bounded in-flight transactions, then pool.end. Migration URI parser must reject file paths in PG mode and redact credentials in errors.

## 46. Health-check architecture

Current `/health` returns process uptime/static healthy, no DB check. Preserve liveness separately; add readiness that tests pool acquire + SELECT 1 within timeout and known schema version. 503 when unavailable/closing/migration mismatch; return generic status only, not host/DB/user/URI/query. Cache successful schema verification after startup; do not run migrations in every health request.

## 47. Migration versioning strategy

Keep SQLite 001–008 as immutable legacy evidence/fixture path. New PG history tracks its own version/name/checksum/applied time, never copy eight names as proof PG migrations ran. Store source SQLite history and source schema digest in import manifest. Serialize migrations with one connection/advisory lock, checksum validation and transaction per step; fail on drift. No silent catch-all ALTER failures.

## 48. PostgreSQL baseline recommendation

YES: one PostgreSQL baseline representing the **final runtime schema**, including user_resources and Founder fields, then forward PG migrations. Do not replay obsolete SQLite table rebuilds/seeds/plan normalization against imported state. Keep proposed new constraints separate from parity baseline where existing behavior/data may violate them. Future scripts create only private app schema and required indexes/grants.

## 49. Schema parity checklist

- [ ] All 16 logical tables accounted for (legacy tracking archived + PG tracking distinguished).
- [ ] All 158 source columns mapped, no implicit drop of starts_at/legacy configs/release signatures.
- [ ] Defaults and missing-vs-null semantics audited; seeds preserve imported state.
- [ ] PK/FK targets/delete/update/nullability and unique scope match appendices.
- [ ] Enum/CHECK clauses reproduced or explicitly documented stricter changes approved.
- [ ] Boolean, timestamp, REAL/BIGINT, JSON text conversions round-trip.
- [ ] Index coverage/ordering/collation verified; duplicates intentionally consolidated.
- [ ] Runtime DDL removed only after equivalent baseline verified.

These are future acceptance gates, not assertions that PostgreSQL exists now.

## 50. Business invariant parity checklist

- [ ] One owner per license; unconditional one allocation ever including RELEASED.
- [ ] 1–999 input license policy, legacy outliers handled explicitly, actual ACTIVE rows authoritative.
- [ ] Same device reuses slot, FREE one device, standard PRO two, custom limit honored.
- [ ] First-start owner/clock/device/allocation/audit atomic; rollback counter repair uses locks.
- [ ] Claim only binds, one-unstarted claim service rule + explicit legacy/restore conflict decision.
- [ ] Calendar monthly/yearly leap cases, Lifetime NULL, legacy 30 days, restore clocks unchanged.
- [ ] Founder global 0–99 open,100 closes forever, correction/revision/audit match.
- [ ] Revoke/suspend authoritative; account switch/cache denial/14-day transport grace unchanged in Desktop.
- [ ] Release/replace/cross-owner denial and allocation provenance unchanged.
- [ ] Session idle/absolute/CSRF/OAuth single-use/suspension unchanged.
- [ ] FREE downgrade preserves locked/deletable local data; updater signatures/URLs unchanged.

## 51. Performance/index recommendations

Workload estimate is LOW per user brief, not measured QPS. Hot paths are token/user lookup + last_used touch on web requests, device/owner/active license check-in, public pricing singleton reads and updater lookup. Avoid N+1 network queries where projection can be combined without obscuring locks; count and mutation still separate where fresh snapshot matters. Begin with existing index coverage plus active-device/owner lookups, pool max 5; measure p95 query/lock wait and pool saturation. No speculative caching of authoritative license/Founder state. Audit rows have actor/time indexes and no retention worker; do not introduce deletion/partitioning now.

## 52. Supabase plan considerations

No paid plan assumed or purchased. As checked on audit date, Free can pause after a week of inactivity; Pro lists daily backups retained seven days. Free requires an independent backup/export discipline; managed backup/PITR availability and retention must be confirmed for the selected plan. Paused/unreachable database means backend readiness failure, not automatic cached PRO authorization. [Supabase plans](https://supabase.com/pricing), [backup documentation](https://supabase.com/docs/guides/platform/backups).

Connection limits depend on compute, not just plan label; inspect actual direct/pooler limits and account for internal connections and replicas before choosing pool max. Do not hardcode one vendor quota. Session pooler is available for IPv4 and does not require redesigning auth. [Connection management](https://supabase.com/docs/guides/database/connection-management). Actual subscription/purchase decision deferred to owner.

## 53. Backup strategy

Before cutover: stop all writers, drain requests/background cleanup, obtain consistent SQLite backup via backup API or clean checkpoint/closed file copy; never copy only platform.db while committed pages remain in WAL. Preserve original plus any required WAL/shm safely, checksum/restore-test a snapshot. Source backup remains read-only and protected off-host.

After import: logical pg_dump (schema/data plus separately documented grants/roles as privileges permit), protected manifest and verification digests; restore rehearsal. Then managed PostgreSQL backups according to chosen plan plus independent logical backups and alerts. Credentials and OAuth ciphertext are confidential. Snapshots must have retention/restore ownership; do not assume managed backups alone cover operational errors.

## 54. Rollback strategy

Before writes reopen: if PG validation/smoke fails, stop new build, restore/start old SQLite backend using verified frozen snapshot and old config, validate, reopen. Merely changing DATABASE_URL does not make either current implementation multi-engine. Keep both artifacts and env templates without secrets.

After PostgreSQL has accepted writes: **do not blindly return to stale SQLite**. Freeze again, assess target writes, perform verified reverse export/reconciliation or roll forward/restore PG. Define this boundary in cutover runbook and require operator confirmation. No dual-write/read fallback. An uncertain commit (especially batch issuance) requires inspection/reconciliation before retry, not generating another sellable batch automatically.

## 55. Maintenance/write-freeze recommendation

YES. Announce window; gate every mutation (admin/claim/activate/verify/register/release, resource creation, OAuth callbacks, session touches/cleanup) and halt schedulers; drain. Verify zero writers, snapshot, import, parity checks, private smoke, switch app, readiness, explicit go/no-go, then reopen. Do not leave session-touch GET requests writing during a nominal POST-only freeze. Backups/export before window rehearsal reduce actual downtime; acceptable duration/RPO/RTO needs owner agreement.

## 56. Migration validation checklist

Require table-by-table row counts, exact PK sets, mapped row digests and anti-joins for every FK. Compare all hashes/masked keys/ciphertext as exact strings; booleans by explicit mapping, timestamps back to epoch-ms, JSON metadata by bytes if TEXT. Verify quotas/count vs active device rows, owners, allocation status/release history, batch totals, every Founder field/revision, session counts/expiry/revocation and release signature metadata. Verify audit history order tie-break and counts.

Preflight detects null PKs, duplicate exact/canonical identities, multiple unstarted licenses, invalid type/limit ranges, active clock gaps, Lifetime expiry, owner/device mismatch, duplicate allocations, illegal release metadata, case variants and non-finite promotion values. Do not expose rows/secrets in report; use counts and redacted IDs. No automatic deletion, timestamp reset, “counter repair” of source, or rehash. Table count equality alone is not sufficient.

## 57. Business scenario validation checklist

Phase13.5B/C gates on actual PG with independent connections:

| Scenario | Required assertions |
| --- | --- |
| Monthly/Yearly/Lifetime chain | generate/claim/start/devices/expiry/restore; UTC end-month/leap year and NULL parity |
| quota race | full 2→both fail; one free→exactly one wins; FREE empty→one winner; same identifier→one row |
| first start faults | simultaneous first A/B, insert/audit failure, timeout/rollback, one clock/audit |
| release race | release vs check-in/revoke, old/new license reassignment counters, owner switch reread |
| claims | two users one key; one user two keys; retries; existing active; revoked/expired history; restore conflict explicitly pinned |
| allocation/batches | released stays released; unique ever; channel-disable vs generation; collision retry does not poison tx |
| Founder | 99/100/99, revision race, audit rollback, no reset on lazy seed, payment-neutral entitlement |
| auth/session | Google identity concurrency, state single-use, CSRF/idle/absolute boundary, suspend vs issue/touch |
| import/release | old IDs/hashes/clocks preserved; signed updater metadata identical; legacy direct activation |
| operational | DB disconnect/TLS/connection saturation, readiness, deadlock retry, migration checksum drift, rollback rehearsal |

Port existing relevant 13F/13E/13C/13B/13A.2/Phase10/12.5 suites; retain client regression. Known old wording tests remain separately identified. No PostgreSQL tests claimed run in this audit.

## 58. SQL injection audit

Reviewed dynamic SQL construction uses hardcoded where-clause fragments and bound data in user/device/license/audit/commerce/licenseInventory repositories. Search value interpolation builds a parameter value, not raw SQL. `migrations.ts:214–215` interpolates columns from PRAGMA metadata; rollbackAll:557 interpolates a fixed table list. These are internal paths but importer/migration code must use verified identifier allowlists/quoting, not accept target table/schema from user input. No untrusted request value found directly concatenated into executable production SQL in inspected modules.

PG $n placeholders bind values, not identifiers. Keep fixed allowed sort/filter fields; never send query text/bindings into logs, including raw license input. Existing shallow audit sanitizer/free-text notes are residual data-hygiene risks, not justification to expose exports or redesign product now.

## 59. Database role/privilege strategy

Separate migration owner role (DDL, controlled import) from application runtime (USAGE private schema + necessary table SELECT/INSERT/UPDATE/cleanup DELETE). Runtime no schema CREATE/DROP, no role management, no broad postgres/superuser use. Prefer no UPDATE/DELETE on audit history; no DELETE on allocations; sessions/OAuth cleanup need scoped DELETE. Audit semantics remain backend-authorized. Revoke PUBLIC schema creation and PUBLIC/anon/authenticated table/function privileges as appropriate; verify default privileges for future migrations. Use parameterized SQL, secret-managed URI, redacted errors, TLS and optionally network allowlisting.

## 60. RLS / Auth / Realtime / Edge decision

Tables in a server-only schema excluded from exposed schemas; if Data API is not used, disable it and verify no exposed table/function grants. RLS is optional defense-in-depth, not primary authorization and not a reason to rewrite existing OAuth. Owner/service roles can bypass policies, so “RLS on” alone is insufficient protection. [Supabase API hardening](https://supabase.com/docs/guides/api/securing-your-api).

Supabase Auth: NOT REQUIRED. Realtime: NOT REQUIRED. Edge Functions: NOT REQUIRED. Express + existing Google/backend auth stays authoritative; no direct browser/Desktop/Admin connection.

## 61. Desktop impact

NONE at API contract level. Keep millisecond JSON, field names, nullability, status/error codes and cache authority semantics. No client pg/Supabase dependency. Root Data/ and local workspace SQLite/JSON/profile storage do not migrate. Packaging needs awareness of the existing Desktop better-sqlite3 fallback, not a Desktop code change.

## 62. Public/Admin impact

NONE expected in contracts/design. Async server errors/latency require preserved response shapes/loading/error handling. Public pricing content and purchase URLs are unaffected. Backend DB readiness failures must not look like a confirmed price/entitlement change. No UI or Admin auth redesign.

## 63. Environment strategy

LOCAL: explicit local PostgreSQL URL/schema and migration command. TEST: separate verified test database, disposable schemas, impossible-by-default production target. PRODUCTION: selected managed PG project, runtime credentials separate from migration/import credentials, verified TLS, pooling/timeouts/readiness.

Conceptual future env names: DATABASE_DRIVER=postgres (or explicit artifact-only engine selection), DATABASE_URL, DATABASE_MIGRATION_URL, DATABASE_POOL_MAX, DATABASE_CONNECTION_TIMEOUT_MS, DATABASE_IDLE_TIMEOUT_MS, DATABASE_STATEMENT_TIMEOUT_MS, DATABASE_LOCK_TIMEOUT_MS, DATABASE_SSL_MODE=verify-full, DATABASE_CA_FILE if needed. Keep existing JWT/WEB_SESSION_SECRET/Google config. No real values added. Reject stale file-style DATABASE_URL in new server and PG URL in old path mode.

## 64. Windows/Laragon local-dev strategy

Use native PostgreSQL Windows service + psql/pgAdmin, or Docker Desktop only if developer already uses it. Laragon project location is not evidence PostgreSQL is installed. No existing project Docker/Compose backend workflow found. PowerShell-compatible npm scripts, noninteractive migrations/tests and explicit paths; avoid Linux-only shell assumptions. Choose local PG major to match future Supabase. Local test setup is a 13.5B prerequisite for actual PG gates, not a reason to request secrets during audit.

## 65. Dependency impact

Future server adds pg/@types/pg. No ORM, Supabase JS, Auth/Realtime or Edge libraries required. better-sqlite3 still needed by Desktop fallback and SQLite migration/legacy tests, so **do not remove root dependency or @types/better-sqlite3 globally in 13.5B**. Server-only deployment package can stop loading/building native SQLite after packaging is separated; retain exporter dependency in migration tooling. package.json/lockfile unchanged now.

## 66. Native-module impact

Pure JS pg default avoids SQLite native ABI rebuild burden for server installs; no pg-native proposed. This does not automatically remove native-module needs from combined Electron distribution or importer. Review runtime packaging explicitly rather than assuming a backend driver swap fixes all build/install paths.

## 67. platform.db post-migration policy

Preserve original and verified snapshot through migration closure; do not delete during 13.5B. After PG writes begin, SQLite is archived non-authoritative and must not be opened as live fallback. Access-restricted retention policy after backup/rollback acceptance; any eventual deletion needs separate authorization.

## 68. Root Data/ protection

`C:/laragon/www/account-manager/Data/` is Desktop portable runtime data, **not platform.db**. Do not move/delete/export/import/modify it. Audit did not read it. Future importer must require exact server DB path and reject root Data/ targets; test roots must be isolated. No browser profiles/session cookies/workspace accounts should be sent to PostgreSQL.

## 69. Phase 13.5B proposed scope

Implement PostgreSQL persistence only: minimal pg client/transaction helper/row mapping, baseline matching actual runtime schema, parameterized async repositories/services/middleware/routes, locking protocol, runtime readiness and isolated real-PG tests. Keep API/business rules/clients unchanged and source SQLite file intact. Move only database-bound route SQL/DDL. Include checksum-aware migration job and test fixtures; retain legacy SQLite adapter/artifact for import/rollback as needed, not dual-write. No real Supabase data connection or production cutover without separate authorization. New stricter claim/limit/batch constraints are gated decisions, not bundled silently.

## 70. Phase 13.5C proposed scope

Build read-only SQLite snapshot export/preflight/import tooling, exact column mappers, archive manifest/checksums and target verification. Rehearse synthetic legacy data on local PG, then authorized copy only. Test all compatibility/races in §57; preserve IDs/hashes/clock/Founder/session/release metadata. Produce measured maintenance/rollback rehearsal and unresolved-data findings. No production writes reopened merely because counts match.

## 71. Phase 13.5D proposed scope

Owner-approved Supabase staging integration: TLS/network/roles/pool/readiness/backup restore and end-to-end closure. Production freeze/import/switch only when explicitly approved with source identity, maintenance window and operator go/no-go. Re-run full relevant gates and prove no direct-client DB access. Declare PG authoritative only after successful validation; preserve archive. Toko live purchase remains separately pending configuration/authorization, not required to add payment integration.

## 72. Risk register

| Risk | Rating | Mitigation / gate |
| --- | --- | --- |
| async refactor / forgotten await in auth | HIGH | typed async interfaces; authoritative middleware tests; no Promise truthiness |
| transaction/client leakage | CRITICAL | single client + lock protocol; injected failure/commit tests |
| device quota race | CRITICAL | owner/license locks; independent-client final-slot tests |
| claim/ownership race | CRITICAL | owner + license locks, conditional update; multi-key same-user gate |
| migration data loss | CRITICAL | frozen consistent source, exact manifest, copy-only rehearsals, FK/digest checks |
| timestamps/clock conversion | HIGH | TIMESTAMPTZ(3)↔epoch-ms; UTC/calendar/null/zero tests |
| boolean coercion | MEDIUM | strict 0/1 validation, explicit boolean mapping |
| uniqueness/new CHECK mismatch | HIGH | preflight; preserve baseline; restore/legacy constraints separately approved |
| session migration | HIGH | preserve hashes/ciphertext/secrets/expiry; drain auth; replay/idle tests |
| connection pooling | MEDIUM | small bounded pool; wait/timeouts/load and transaction-mode constraints |
| credentials exposure | CRITICAL | server-only least privilege, verified TLS, redacted env/errors/backups |
| rollback after PG writes | CRITICAL | explicit no-simple-rollback boundary; freeze/reconcile/roll-forward plan |
| SQLite-only tests give false confidence | HIGH | real PG multiple-client tests; retain SQLite only for legacy/Desktop |
| deployment IPv4/IPv6/TLS | HIGH | staging network verification, session pooler option, no SSL bypass |
| historical migration 004 / schema drift | HIGH | snapshot inspection; final baseline, no blind source replay |
| batch collision/uncertain commit | HIGH | ON CONFLICT/savepoint, bounded retry, inspect before re-issuance |
| stale read-modify-write settings/revoke | HIGH | singleton/license locks and atomic audit |
| JSON/REAL/case/pagination parity | MEDIUM | explicit mappings, ASCII identity policy, stable ordering, no silent numeric redesign |

Ratings describe future migration impact, not claims of a currently exploited production defect.

## 73. Product Owner inputs required

Before executing real PG tests in 13.5B: choose/provide a local isolated PostgreSQL runtime (native Windows recommended default; Docker optional) and confirm target major when known. No Supabase project or production secret is needed to start persistence implementation.

Before adding stricter constraints: decide whether restoring an old unstarted key should be rejected when a new unstarted key exists; how to resolve legacy duplicates/out-of-range limits and invalid batch cycles. Default this audit recommends **parity first**, no silent business change. These decisions do not block an adapter/baseline with current behavior.

Before 13.5C/D live-data cutover: identify actual authoritative file/host, confirm existing data must be retained, authorize snapshot access, choose project/region/network/plan based on availability/backup needs, agree maintenance window/RPO/RTO and operator, provide secrets through secure environment only. No secrets requested in this report.

## 74. Files created for audit and validation

Created only:

```text
C:/laragon/www/account-manager/tests/audit-phase13_5a.ts
C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-REPORT.md
C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-SCHEMA.md
C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-USAGE.md
C:/laragon/www/account-manager/web/server/audits/PHASE13_5A-INVENTORY.json
```

Helper checks PASS: eight fresh migrations, idempotent second run, 15 migration tables/16 startup tables/158 columns, fresh FK/integrity checks, stale schema snapshot differences; three isolated behavior probes reproduced FK-toggle no-op, nullable batch CHECK gap, and two-unstarted restore case. All 189 scanned source files unchanged during helper execution. Initial helper had incorrect expected table count (14/15); corrected to actual 15/16 before final successful run. Initial sandbox tsx startup failed on uv_os_get_passwd ENOMEM; approved run outside sandbox succeeded. No PG/network database tests, production row audit or full regression/build was run: no production source changed and this phase is architecture-only. Prior 13F results are historical context, not rerun evidence.

## 75. Production files modified

NONE. No changes to database runtime/migrations/schema.sql, services/routes, dependencies, Desktop, website, Admin or existing tests. No platform.db or Data/ reads/writes, no exports of production/customer secrets, no created Supabase project or installed driver.

## Explicit decisions and verdict

```text
CURRENT DB ENGINE: SQLITE / BETTER-SQLITE3
TARGET DB ENGINE: POSTGRESQL / SUPABASE
BACKEND REMAINS AUTHORITATIVE: YES
DESKTOP DIRECT SUPABASE ACCESS: NO
PUBLIC DIRECT SUPABASE ACCESS: NO
ADMIN DIRECT SUPABASE ACCESS: NO
SUPABASE AUTH REQUIRED: NO
SUPABASE REALTIME REQUIRED: NO
SUPABASE EDGE FUNCTIONS REQUIRED: NO
RECOMMENDED POSTGRES DRIVER: pg (node-postgres) + @types/pg
DATABASE ACCESS CURRENTLY: PARTIAL
ASYNC REFACTOR REQUIRED: YES
BEGIN IMMEDIATE REPLACEMENT: READ COMMITTED + owner/license row locks; singleton/channel locks; one transaction client
DEVICE CAPACITY POSTGRES SAFETY: READY (design only; implementation and real-PG proof required)
CLAIM RACE POSTGRES SAFETY: READY (design only; implementation and real-PG proof required)
ONE-ALLOCATION-EVER CONSTRAINT: unconditional UNIQUE(license_id) + no runtime provenance DELETE
ONE-UNSTARTED-CLAIM CONSTRAINT: user-row lock + service predicate; partial UNIQUE deferred until restore/legacy compatibility approved
TIMESTAMP TARGET: TIMESTAMPTZ(3), existing epoch-ms API unchanged
BOOLEAN CONVERSION REQUIRED: YES
POSTGRES ENUM RECOMMENDATION: NO (TEXT + CHECK)
DUAL WRITE REQUIRED: NO
CUTOVER STRATEGY: freeze → consistent snapshot → import → parity checks → switch backend → smoke → enable writes
WRITE FREEZE RECOMMENDED: YES
POSTGRES BASELINE MIGRATION: YES
EXISTING SQLITE DATA MIGRATION: REQUIRED for retained authoritative data; actual dataset not inspected
PLATFORM.DB DELETED DURING 13.5B: NO
ROOT Data/ MODIFIED: NO
PRODUCTION CODE MODIFIED: NO
PHASE 13.5B READY: YES (persistence implementation scope, not production cutover)
BLOCKERS BEFORE 13.5B: no architecture blocker; isolated local PostgreSQL needed before executable PG tests

PHASE 13.5A:
COMPLETE — POSTGRESQL MIGRATION ARCHITECTURE READY
```
