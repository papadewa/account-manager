# Phase 13.5A — generated schema inventory

Source: migrations 001–008 plus createResourcesRoutes startup DDL, in memory only. 16 tables / 158 columns; not a production data inspection. PostgreSQL candidates are advisory, not executable migration. SQLite TEXT PK may report notnull=0; target PK implies NOT NULL, requiring preflight. Full CHECK clauses and source defaults are preserved below. No actual customer rows included.

## admin_notification_settings

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| recipient_emails | TEXT | 1 | 0 | '' | TEXT |
| notify_on_payment_proof | INTEGER | 1 | 0 | 1 | BOOLEAN (explicit 0/1 conversion) |
| notify_on_license_alert | INTEGER | 1 | 0 | 1 | BOOLEAN (explicit 0/1 conversion) |
| notify_on_system_alert | INTEGER | 1 | 0 | 1 | BOOLEAN (explicit 0/1 conversion) |
| is_enabled | INTEGER | 1 | 0 | 1 | BOOLEAN (explicit 0/1 conversion) |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- sqlite_autoindex_admin_notification_settings_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE admin_notification_settings (
          id TEXT PRIMARY KEY,
          recipient_emails TEXT NOT NULL DEFAULT '',
          notify_on_payment_proof INTEGER NOT NULL DEFAULT 1,
          notify_on_license_alert INTEGER NOT NULL DEFAULT 1,
          notify_on_system_alert INTEGER NOT NULL DEFAULT 1,
          is_enabled INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
```

## application_versions

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| version | TEXT | 1 | 0 | NULL / absent | TEXT |
| platform | TEXT | 1 | 0 | NULL / absent | TEXT |
| architecture | TEXT | 1 | 0 | NULL / absent | TEXT |
| release_channel | TEXT | 1 | 0 | 'STABLE' | TEXT |
| download_url | TEXT | 1 | 0 | NULL / absent | TEXT |
| package_hash | TEXT | 1 | 0 | NULL / absent | TEXT |
| package_size | INTEGER | 1 | 0 | NULL / absent | BIGINT; safe-number mapper |
| release_notes | TEXT | 1 | 0 | NULL / absent | TEXT |
| mandatory | INTEGER | 1 | 0 | 0 | BOOLEAN (explicit 0/1 conversion) |
| signature | TEXT | 0 | 0 | NULL / absent | TEXT |
| signing_key_id | TEXT | 0 | 0 | NULL / absent | TEXT |
| signature_algorithm | TEXT | 0 | 0 | NULL / absent | TEXT |
| published_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_app_versions: non-unique; origin=c; platform ASC COLLATE BINARY, architecture ASC COLLATE BINARY, release_channel ASC COLLATE BINARY
- sqlite_autoindex_application_versions_2: UNIQUE; origin=u; version ASC COLLATE BINARY, platform ASC COLLATE BINARY, architecture ASC COLLATE BINARY, release_channel ASC COLLATE BINARY
- sqlite_autoindex_application_versions_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE application_versions (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        platform TEXT NOT NULL,
        architecture TEXT NOT NULL,
        release_channel TEXT NOT NULL DEFAULT 'STABLE' CHECK(release_channel IN ('STABLE', 'BETA', 'NIGHTLY')),
        download_url TEXT NOT NULL,
        package_hash TEXT NOT NULL,
        package_size INTEGER NOT NULL,
        release_notes TEXT NOT NULL,
        mandatory INTEGER NOT NULL DEFAULT 0,
        signature TEXT,
        signing_key_id TEXT,
        signature_algorithm TEXT,
        published_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(version, platform, architecture, release_channel)
      );
```

## audit_logs

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| admin_user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| action | TEXT | 1 | 0 | NULL / absent | TEXT |
| target_type | TEXT | 1 | 0 | NULL / absent | TEXT |
| target_id | TEXT | 0 | 0 | NULL / absent | TEXT |
| metadata | TEXT | 0 | 0 | NULL / absent | TEXT JSON (preserve bytes; JSONB optional later) |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- admin_user_id → users.id; DELETE RESTRICT; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_audit_logs_admin_id: non-unique; origin=c; admin_user_id ASC COLLATE BINARY
- idx_audit_logs_created_at: non-unique; origin=c; created_at DESC COLLATE BINARY
- sqlite_autoindex_audit_logs_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE audit_logs (
          id TEXT PRIMARY KEY,
          admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT,
          metadata TEXT,
          created_at INTEGER NOT NULL
        );
```

## commerce_settings

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| order_mode | TEXT | 1 | 0 | 'MANUAL' | TEXT |
| is_ordering_open | INTEGER | 1 | 0 | 1 | BOOLEAN (explicit 0/1 conversion) |
| scheduled_open_time | TEXT | 0 | 0 | NULL / absent | TEXT |
| scheduled_close_time | TEXT | 0 | 0 | NULL / absent | TEXT |
| timezone | TEXT | 1 | 0 | 'Asia/Jakarta' | TEXT |
| closed_message | TEXT | 0 | 0 | NULL / absent | TEXT |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| founder_enabled | INTEGER | 1 | 0 | 1 | BOOLEAN (explicit 0/1 conversion) |
| founder_purchase_limit | INTEGER | 1 | 0 | 100 | INTEGER |
| founder_purchase_count | INTEGER | 1 | 0 | 0 | INTEGER |
| founder_started_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| founder_closed_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| founder_last_reconciled_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| founder_revision | INTEGER | 1 | 0 | 0 | INTEGER |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- sqlite_autoindex_commerce_settings_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE commerce_settings (
          id TEXT PRIMARY KEY,
          order_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK(order_mode IN ('MANUAL', 'SCHEDULED')),
          is_ordering_open INTEGER NOT NULL DEFAULT 1,
          scheduled_open_time TEXT,
          scheduled_close_time TEXT,
          timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
          closed_message TEXT,
          updated_at INTEGER NOT NULL
        , founder_enabled INTEGER NOT NULL DEFAULT 1 CHECK(founder_enabled IN (0, 1)), founder_purchase_limit INTEGER NOT NULL DEFAULT 100 CHECK(founder_purchase_limit = 100), founder_purchase_count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(founder_purchase_count) = 'integer' AND founder_purchase_count BETWEEN 0 AND 100), founder_started_at INTEGER, founder_closed_at INTEGER, founder_last_reconciled_at INTEGER, founder_revision INTEGER NOT NULL DEFAULT 0);
```

## devices

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| license_id | TEXT | 0 | 0 | NULL / absent | TEXT |
| device_identifier | TEXT | 1 | 0 | NULL / absent | TEXT |
| device_name | TEXT | 1 | 0 | NULL / absent | TEXT |
| platform | TEXT | 1 | 0 | NULL / absent | TEXT |
| architecture | TEXT | 1 | 0 | NULL / absent | TEXT |
| application_version | TEXT | 1 | 0 | NULL / absent | TEXT |
| first_seen_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| last_seen_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| status | TEXT | 1 | 0 | 'ACTIVE' | TEXT |
| deactivated_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- license_id → licenses.id; DELETE SET NULL; UPDATE NO ACTION
- user_id → users.id; DELETE CASCADE; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_devices_license_id: non-unique; origin=c; license_id ASC COLLATE BINARY
- idx_devices_user_id: non-unique; origin=c; user_id ASC COLLATE BINARY
- sqlite_autoindex_devices_2: UNIQUE; origin=u; user_id ASC COLLATE BINARY, device_identifier ASC COLLATE BINARY
- sqlite_autoindex_devices_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE devices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
        device_identifier TEXT NOT NULL,
        device_name TEXT NOT NULL,
        platform TEXT NOT NULL,
        architecture TEXT NOT NULL,
        application_version TEXT NOT NULL,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'DEACTIVATED', 'BLOCKED')),
        deactivated_at INTEGER,
        UNIQUE(user_id, device_identifier)
      );
```

## license_allocations

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| license_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| sales_channel_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| batch_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| status | TEXT | 1 | 0 | 'ALLOCATED' | TEXT |
| allocated_by_admin_user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| allocated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| released_by_admin_user_id | TEXT | 0 | 0 | NULL / absent | TEXT |
| released_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| release_note | TEXT | 0 | 0 | NULL / absent | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- released_by_admin_user_id → users.id; DELETE RESTRICT; UPDATE NO ACTION
- allocated_by_admin_user_id → users.id; DELETE RESTRICT; UPDATE NO ACTION
- batch_id → license_batches.id; DELETE RESTRICT; UPDATE NO ACTION
- sales_channel_id → sales_channels.id; DELETE RESTRICT; UPDATE NO ACTION
- license_id → licenses.id; DELETE RESTRICT; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_license_allocations_channel_status: non-unique; origin=c; sales_channel_id ASC COLLATE BINARY, status ASC COLLATE BINARY
- idx_license_allocations_batch: non-unique; origin=c; batch_id ASC COLLATE BINARY
- sqlite_autoindex_license_allocations_2: UNIQUE; origin=u; license_id ASC COLLATE BINARY
- sqlite_autoindex_license_allocations_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE license_allocations (
          id TEXT PRIMARY KEY,
          license_id TEXT NOT NULL UNIQUE REFERENCES licenses(id) ON DELETE RESTRICT,
          sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
          batch_id TEXT NOT NULL REFERENCES license_batches(id) ON DELETE RESTRICT,
          status TEXT NOT NULL DEFAULT 'ALLOCATED' CHECK(status IN ('ALLOCATED', 'ACTIVATED', 'RELEASED')),
          allocated_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          allocated_at INTEGER NOT NULL,
          released_by_admin_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
          released_at INTEGER,
          release_note TEXT CHECK(release_note IS NULL OR length(release_note) <= 500),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          CHECK(
            (status = 'RELEASED' AND released_by_admin_user_id IS NOT NULL AND released_at IS NOT NULL)
            OR (status IN ('ALLOCATED', 'ACTIVATED') AND released_by_admin_user_id IS NULL AND released_at IS NULL)
          )
        );
```

## license_batches

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| plan_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| license_type | TEXT | 1 | 0 | NULL / absent | TEXT |
| billing_cycle | TEXT | 0 | 0 | NULL / absent | TEXT |
| quantity | INTEGER | 1 | 0 | NULL / absent | INTEGER |
| activation_limit | INTEGER | 1 | 0 | NULL / absent | INTEGER |
| sales_channel_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| created_by_admin_user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| completed_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- created_by_admin_user_id → users.id; DELETE RESTRICT; UPDATE NO ACTION
- sales_channel_id → sales_channels.id; DELETE RESTRICT; UPDATE NO ACTION
- plan_id → plans.id; DELETE RESTRICT; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_license_batches_channel: non-unique; origin=c; sales_channel_id ASC COLLATE BINARY, created_at DESC COLLATE BINARY
- idx_license_batches_variant: non-unique; origin=c; license_type ASC COLLATE BINARY, billing_cycle ASC COLLATE BINARY
- sqlite_autoindex_license_batches_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE license_batches (
          id TEXT PRIMARY KEY,
          plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
          license_type TEXT NOT NULL CHECK(license_type IN ('SUBSCRIPTION', 'LIFETIME')),
          billing_cycle TEXT CHECK(billing_cycle IN ('MONTHLY', 'YEARLY') OR billing_cycle IS NULL),
          quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100),
          activation_limit INTEGER NOT NULL CHECK(activation_limit BETWEEN 1 AND 999),
          sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
          created_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          created_at INTEGER NOT NULL,
          completed_at INTEGER,
          CHECK(
            (license_type = 'SUBSCRIPTION' AND billing_cycle IN ('MONTHLY', 'YEARLY'))
            OR (license_type = 'LIFETIME' AND billing_cycle IS NULL)
          )
        );
```

## licenses

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| license_key_hash | TEXT | 1 | 0 | NULL / absent | TEXT |
| key_prefix | TEXT | 1 | 0 | NULL / absent | TEXT |
| user_id | TEXT | 0 | 0 | NULL / absent | TEXT |
| plan_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| license_type | TEXT | 1 | 0 | 'FREE' | TEXT |
| billing_cycle | TEXT | 0 | 0 | NULL / absent | TEXT |
| status | TEXT | 1 | 0 | 'INACTIVE' | TEXT |
| activation_limit | INTEGER | 1 | 0 | 1 | INTEGER |
| activated_devices | INTEGER | 1 | 0 | 0 | INTEGER |
| activated_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| starts_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| expires_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| generation_batch_id | TEXT | 0 | 0 | NULL / absent | TEXT |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- generation_batch_id → license_batches.id; DELETE RESTRICT; UPDATE NO ACTION
- plan_id → plans.id; DELETE RESTRICT; UPDATE NO ACTION
- user_id → users.id; DELETE CASCADE; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_licenses_generation_batch: non-unique; origin=c; generation_batch_id ASC COLLATE BINARY
- idx_licenses_hash: non-unique; origin=c; license_key_hash ASC COLLATE BINARY
- idx_licenses_user_id: non-unique; origin=c; user_id ASC COLLATE BINARY
- sqlite_autoindex_licenses_2: UNIQUE; origin=u; license_key_hash ASC COLLATE BINARY
- sqlite_autoindex_licenses_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE "licenses" (
            id TEXT PRIMARY KEY,
            license_key_hash TEXT NOT NULL UNIQUE,
            key_prefix TEXT NOT NULL,
            user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
            plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
            license_type TEXT NOT NULL DEFAULT 'FREE' CHECK(license_type IN ('FREE', 'SUBSCRIPTION', 'LIFETIME')),
            billing_cycle TEXT CHECK(billing_cycle IN ('MONTHLY', 'YEARLY')),
            status TEXT NOT NULL DEFAULT 'INACTIVE' CHECK(status IN ('UNUSED', 'INACTIVE', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED')),
            activation_limit INTEGER NOT NULL DEFAULT 1,
            activated_devices INTEGER NOT NULL DEFAULT 0,
            activated_at INTEGER,
            starts_at INTEGER,
            expires_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          , generation_batch_id TEXT REFERENCES license_batches(id) ON DELETE RESTRICT);
```

## migrations

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | INTEGER | 0 | 1 | NULL / absent | BIGINT identity (legacy tracking archived separately) |
| name | TEXT | 1 | 0 | NULL / absent | TEXT |
| applied_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- sqlite_autoindex_migrations_1: UNIQUE; origin=u; name ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at INTEGER NOT NULL
    );
```

## plans

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| name | TEXT | 1 | 0 | NULL / absent | TEXT |
| code | TEXT | 1 | 0 | NULL / absent | TEXT |
| description | TEXT | 1 | 0 | NULL / absent | TEXT |
| max_devices | INTEGER | 1 | 0 | 1 | INTEGER |
| max_groups | INTEGER | 1 | 0 | 5 | INTEGER |
| max_accounts | INTEGER | 1 | 0 | 10 | INTEGER |
| max_presets | INTEGER | 1 | 0 | 1 | INTEGER |
| status | TEXT | 1 | 0 | 'ACTIVE' | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- sqlite_autoindex_plans_2: UNIQUE; origin=u; code ASC COLLATE BINARY
- sqlite_autoindex_plans_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        max_devices INTEGER NOT NULL DEFAULT 1,
        max_groups INTEGER NOT NULL DEFAULT 5,
        max_accounts INTEGER NOT NULL DEFAULT 10,
        max_presets INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'INACTIVE')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
```

## promotions

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| code | TEXT | 1 | 0 | NULL / absent | TEXT |
| description | TEXT | 0 | 0 | NULL / absent | TEXT |
| discount_type | TEXT | 1 | 0 | NULL / absent | TEXT |
| discount_value | REAL | 1 | 0 | NULL / absent | DOUBLE PRECISION (parity; decimal redesign deferred) |
| applicable_plans | TEXT | 1 | 0 | 'ALL' | TEXT |
| status | TEXT | 1 | 0 | 'ACTIVE' | TEXT |
| start_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| end_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| usage_limit | INTEGER | 0 | 0 | NULL / absent | INTEGER |
| per_user_limit | INTEGER | 0 | 0 | NULL / absent | INTEGER |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_promotions_code: UNIQUE; origin=c; code ASC COLLATE BINARY
- sqlite_autoindex_promotions_2: UNIQUE; origin=u; code ASC COLLATE BINARY
- sqlite_autoindex_promotions_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE promotions (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          description TEXT,
          discount_type TEXT NOT NULL CHECK(discount_type IN ('PERCENTAGE', 'FIXED')),
          discount_value REAL NOT NULL,
          applicable_plans TEXT NOT NULL DEFAULT 'ALL',
          status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'INACTIVE')),
          start_at INTEGER,
          end_at INTEGER,
          usage_limit INTEGER,
          per_user_limit INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
```

## sales_channels

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| code | TEXT | 1 | 0 | NULL / absent | TEXT |
| display_name | TEXT | 1 | 0 | NULL / absent | TEXT |
| status | TEXT | 1 | 0 | 'ACTIVE' | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_sales_channels_status: non-unique; origin=c; status ASC COLLATE BINARY
- sqlite_autoindex_sales_channels_2: UNIQUE; origin=u; code ASC COLLATE NOCASE
- sqlite_autoindex_sales_channels_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE sales_channels (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(code = UPPER(code)),
          display_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'DISABLED')),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
```

## user_resources

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| type | TEXT | 1 | 0 | NULL / absent | TEXT |
| name | TEXT | 1 | 0 | NULL / absent | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- user_id → users.id; DELETE CASCADE; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_user_resources_user_type: non-unique; origin=c; user_id ASC COLLATE BINARY, type ASC COLLATE BINARY
- sqlite_autoindex_user_resources_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE user_resources (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('account', 'group', 'preset')),
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
```

## users

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| provider | TEXT | 1 | 0 | 'google' | TEXT |
| provider_user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| email | TEXT | 1 | 0 | NULL / absent | TEXT |
| display_name | TEXT | 1 | 0 | NULL / absent | TEXT |
| avatar_url | TEXT | 0 | 0 | NULL / absent | TEXT |
| role | TEXT | 1 | 0 | 'USER' | TEXT |
| status | TEXT | 1 | 0 | 'ACTIVE' | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| updated_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| last_login_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_users_provider_uid: UNIQUE; origin=c; provider ASC COLLATE BINARY, provider_user_id ASC COLLATE BINARY
- idx_users_email: non-unique; origin=c; email ASC COLLATE BINARY
- sqlite_autoindex_users_2: UNIQUE; origin=u; email ASC COLLATE BINARY
- sqlite_autoindex_users_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE users (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT 'google',
        provider_user_id TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        avatar_url TEXT,
        role TEXT NOT NULL DEFAULT 'USER' CHECK(role IN ('USER', 'ADMIN')),
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'SUSPENDED', 'DISABLED')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_login_at INTEGER
      );
```

## web_oauth_states

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| state_hash | TEXT | 1 | 0 | NULL / absent | TEXT |
| encrypted_pkce_verifier | TEXT | 1 | 0 | NULL / absent | TEXT |
| return_to | TEXT | 1 | 0 | NULL / absent | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| expires_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| used_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

None.

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_web_oauth_states_expiry: non-unique; origin=c; expires_at ASC COLLATE BINARY
- idx_web_oauth_states_hash: UNIQUE; origin=c; state_hash ASC COLLATE BINARY
- sqlite_autoindex_web_oauth_states_2: UNIQUE; origin=u; state_hash ASC COLLATE BINARY
- sqlite_autoindex_web_oauth_states_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE web_oauth_states (
          id TEXT PRIMARY KEY,
          state_hash TEXT NOT NULL UNIQUE,
          encrypted_pkce_verifier TEXT NOT NULL,
          return_to TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER
        );
```

## web_sessions

| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |
| --- | --- | --- | --- | --- | --- |
| id | TEXT | 0 | 1 | NULL / absent | TEXT |
| user_id | TEXT | 1 | 0 | NULL / absent | TEXT |
| token_hash | TEXT | 1 | 0 | NULL / absent | TEXT |
| csrf_secret_hash | TEXT | 1 | 0 | NULL / absent | TEXT |
| created_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| last_used_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| expires_at | INTEGER | 1 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |
| revoked_at | INTEGER | 0 | 0 | NULL / absent | TIMESTAMPTZ(3); API epoch-ms mapper |

Foreign keys (all ON UPDATE actions shown; nullable columns identified above):

- user_id → users.id; DELETE CASCADE; UPDATE NO ACTION

Indexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):

- idx_web_sessions_expiry: non-unique; origin=c; expires_at ASC COLLATE BINARY
- idx_web_sessions_user_active: non-unique; origin=c; user_id ASC COLLATE BINARY, revoked_at ASC COLLATE BINARY
- idx_web_sessions_token_hash: UNIQUE; origin=c; token_hash ASC COLLATE BINARY
- sqlite_autoindex_web_sessions_2: UNIQUE; origin=u; token_hash ASC COLLATE BINARY
- sqlite_autoindex_web_sessions_1: UNIQUE; origin=pk; id ASC COLLATE BINARY

Exact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):

```sql
CREATE TABLE web_sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          csrf_secret_hash TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          last_used_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER
        );
```
