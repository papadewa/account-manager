import Database from "better-sqlite3";
import { downloadAnalyticsSchema } from './downloadAnalyticsSchema.js';
import { bugReportsMigrationSql } from "./013_bug_reports.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { v4 as uuidv4 } from "uuid";

export interface MigrationRecord {
  id: number;
  name: string;
  applied_at: number;
}

export function runMigrations(db: Database.Database): { applied: string[]; total: number } {
  // Ensure migration table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare("SELECT name FROM migrations").all() as { name: string }[];
  const appliedSet = new Set(appliedRows.map(r => r.name));
  const applied: string[] = [];

  // Migration 001_initial_schema
  const migration001Name = "001_initial_schema";
  if (!appliedSet.has(migration001Name)) {
    const schemaSql = `
      CREATE TABLE IF NOT EXISTS users (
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

      CREATE TABLE IF NOT EXISTS plans (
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

      CREATE TABLE IF NOT EXISTS licenses (
        id TEXT PRIMARY KEY,
        license_key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        license_key TEXT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
        license_type TEXT NOT NULL DEFAULT 'FREE' CHECK(license_type IN ('FREE', 'SUBSCRIPTION', 'LIFETIME')),
        status TEXT NOT NULL DEFAULT 'INACTIVE' CHECK(status IN ('UNUSED', 'INACTIVE', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED')),
        activation_limit INTEGER NOT NULL DEFAULT 1,
        activated_devices INTEGER NOT NULL DEFAULT 0,
        activated_at INTEGER,
        starts_at INTEGER,
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS devices (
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

      CREATE TABLE IF NOT EXISTS application_versions (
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

      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_uid ON users(provider, provider_user_id);
      CREATE INDEX IF NOT EXISTS idx_licenses_user_id ON licenses(user_id);
      CREATE INDEX IF NOT EXISTS idx_licenses_hash ON licenses(license_key_hash);
      CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
      CREATE INDEX IF NOT EXISTS idx_devices_license_id ON devices(license_id);
      CREATE INDEX IF NOT EXISTS idx_app_versions ON application_versions(platform, architecture, release_channel);
    `;

    const tx = db.transaction(() => {
      db.exec(schemaSql);
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration001Name, Date.now());
      
      // Seed default conceptual plans if not already existing
      seedDefaultPlans(db);
    });

    tx();
    applied.push(migration001Name);
  }

  // Migration 002_license_type
  // Adds license_type (FREE | SUBSCRIPTION | LIFETIME) and activated_at columns to licenses table.
  // Phase 9 separates plan (FREE | PRO) from license_type to support Subscription vs Lifetime under the same PRO plan.
  const migration002Name = "002_license_type";
  if (!appliedSet.has(migration002Name) && !applied.includes(migration002Name)) {
    const tx2 = db.transaction(() => {
      // Add license_type column if it doesn't exist
      try {
        db.exec(`ALTER TABLE licenses ADD COLUMN license_type TEXT NOT NULL DEFAULT 'FREE' CHECK(license_type IN ('FREE', 'SUBSCRIPTION', 'LIFETIME'));`);
      } catch { /* column may already exist in fresh DB */ }
      // Add activated_at column if it doesn't exist
      try {
        db.exec(`ALTER TABLE licenses ADD COLUMN activated_at INTEGER;`);
      } catch { /* column may already exist in fresh DB */ }
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration002Name, Date.now());
    });
    tx2();
    applied.push(migration002Name);
  }

  // Migration 003_plan_resource_limits (Phase 10)
  // Ensures official Phase 10 limits: FREE (accounts: 10, groups: 5, presets: 1, devices: 1)
  // and PRO (accounts: UNLIMITED, groups: UNLIMITED, presets: UNLIMITED, devices: UNLIMITED)
  const migration003Name = "003_plan_resource_limits";
  if (!appliedSet.has(migration003Name) && !applied.includes(migration003Name)) {
    const tx3 = db.transaction(() => {
      try {
        db.exec(`ALTER TABLE plans ADD COLUMN max_presets INTEGER NOT NULL DEFAULT 1;`);
      } catch { /* column may already exist */ }

      db.exec(`
        UPDATE plans SET max_groups = 5, max_accounts = 10, max_presets = 1, max_devices = 1 WHERE code = 'FREE';
        UPDATE plans SET max_groups = 999999, max_accounts = 999999, max_presets = 999999, max_devices = 999999 WHERE code IN ('PRO', 'LIFETIME');
      `);
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration003Name, Date.now());
    });
    tx3();
    applied.push(migration003Name);
  }

  // Migration 004_admin_and_commerce (Phase 11)
  // 1. Safely migrate licenses to allow nullable user_id for unbound admin-generated keys and add billing_cycle
  // 2. Create audit_logs table (immutable, append-only)
  // 3. Create commerce_settings table (order session foundation)
  // 4. Create promotions table (promotion definition foundation)
  // 5. Create admin_notification_settings table (notification preferences)
  const migration004Name = "004_admin_and_commerce";
  if (!appliedSet.has(migration004Name) && !applied.includes(migration004Name)) {
    const tx4 = db.transaction(() => {
      // 1. Licenses table safe migration for nullable user_id & billing_cycle
      db.exec("PRAGMA foreign_keys = OFF;");
      
      // Check if billing_cycle already exists in licenses
      const tableInfo = db.prepare("PRAGMA table_info(licenses)").all() as { name: string; notnull: number }[];
      const userIdCol = tableInfo.find(c => c.name === "user_id");
      const hasBillingCycle = tableInfo.some(c => c.name === "billing_cycle");

      if ((userIdCol && userIdCol.notnull === 1) || !hasBillingCycle) {
        db.exec(`
          CREATE TABLE IF NOT EXISTS licenses_new (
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
            activated_at INTEGER,
            starts_at INTEGER,
            expires_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
        `);

        // Copy existing records
        const cols = tableInfo.map(c => c.name).filter(n => n !== "billing_cycle");
        const colsJoined = cols.join(", ");
        db.exec(`
          INSERT INTO licenses_new (${colsJoined})
          SELECT ${colsJoined} FROM licenses;
        `);

        db.exec(`DROP TABLE licenses;`);
        db.exec(`ALTER TABLE licenses_new RENAME TO licenses;`);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_licenses_user_id ON licenses(user_id);`);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_licenses_hash ON licenses(license_key_hash);`);
      }
      db.exec("PRAGMA foreign_keys = ON;");

      // 2. Audit logs table
      db.exec(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT,
          metadata TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_id ON audit_logs(admin_user_id);
      `);

      // 3. Commerce settings table
      db.exec(`
        CREATE TABLE IF NOT EXISTS commerce_settings (
          id TEXT PRIMARY KEY,
          order_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK(order_mode IN ('MANUAL', 'SCHEDULED')),
          is_ordering_open INTEGER NOT NULL DEFAULT 1,
          scheduled_open_time TEXT,
          scheduled_close_time TEXT,
          timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
          closed_message TEXT,
          updated_at INTEGER NOT NULL
        );
      `);
      db.prepare(`
        INSERT OR IGNORE INTO commerce_settings (id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time, timezone, closed_message, updated_at)
        VALUES ('default_settings', 'MANUAL', 1, '09:00', '21:00', 'Asia/Jakarta', 'Pemesanan ditutup sementara.', ?)
      `).run(Date.now());

      // 4. Promotions table
      db.exec(`
        CREATE TABLE IF NOT EXISTS promotions (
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
        CREATE UNIQUE INDEX IF NOT EXISTS idx_promotions_code ON promotions(code);
      `);

      // 5. Admin Notification Settings table
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_notification_settings (
          id TEXT PRIMARY KEY,
          recipient_emails TEXT NOT NULL DEFAULT '',
          notify_on_payment_proof INTEGER NOT NULL DEFAULT 1,
          notify_on_license_alert INTEGER NOT NULL DEFAULT 1,
          notify_on_system_alert INTEGER NOT NULL DEFAULT 1,
          is_enabled INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
      `);
      db.prepare(`
        INSERT OR IGNORE INTO admin_notification_settings (id, recipient_emails, notify_on_payment_proof, notify_on_license_alert, notify_on_system_alert, is_enabled, updated_at)
        VALUES ('default_notification_settings', '', 1, 1, 1, 1, ?)
      `).run(Date.now());

      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration004Name, Date.now());
    });
    tx4();
    applied.push(migration004Name);
  }

  // Migration 005_web_auth_security (Phase 12.5B)
  // Adds opaque browser sessions, single-use OAuth state storage, and repairs
  // signed application-version columns missing from older persisted databases.
  const migration005Name = "005_web_auth_security";
  if (!appliedSet.has(migration005Name) && !applied.includes(migration005Name)) {
    const tx5 = db.transaction(() => {
      const versionColumns = db.prepare("PRAGMA table_info(application_versions)").all() as { name: string }[];
      const versionColumnNames = new Set(versionColumns.map(column => column.name));
      if (!versionColumnNames.has("signature")) {
        db.exec("ALTER TABLE application_versions ADD COLUMN signature TEXT;");
      }
      if (!versionColumnNames.has("signing_key_id")) {
        db.exec("ALTER TABLE application_versions ADD COLUMN signing_key_id TEXT;");
      }
      if (!versionColumnNames.has("signature_algorithm")) {
        db.exec("ALTER TABLE application_versions ADD COLUMN signature_algorithm TEXT;");
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS web_sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          csrf_secret_hash TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          last_used_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_web_sessions_token_hash
          ON web_sessions(token_hash);
        CREATE INDEX IF NOT EXISTS idx_web_sessions_user_active
          ON web_sessions(user_id, revoked_at);
        CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry
          ON web_sessions(expires_at);

        CREATE TABLE IF NOT EXISTS web_oauth_states (
          id TEXT PRIMARY KEY,
          state_hash TEXT NOT NULL UNIQUE,
          encrypted_pkce_verifier TEXT NOT NULL,
          return_to TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_web_oauth_states_hash
          ON web_oauth_states(state_hash);
        CREATE INDEX IF NOT EXISTS idx_web_oauth_states_expiry
          ON web_oauth_states(expires_at);
      `);

      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration005Name, Date.now());
      db.pragma("optimize");
    });
    tx5();
    applied.push(migration005Name);
  }

  // Migration 006_portal_model_normalization (Phase 12.5C)
  // Adds an explicit device release timestamp and normalizes the legacy
  // LIFETIME capability plan into PRO + license_type=LIFETIME.
  const migration006Name = "006_portal_model_normalization";
  if (!appliedSet.has(migration006Name) && !applied.includes(migration006Name)) {
    const tx6 = db.transaction(() => {
      const deviceColumns = db.prepare("PRAGMA table_info(devices)").all() as { name: string }[];
      if (deviceColumns.length > 0 && !deviceColumns.some(column => column.name === "deactivated_at")) {
        db.exec("ALTER TABLE devices ADD COLUMN deactivated_at INTEGER;");
      }

      const hasPlans = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'plans'").get();
      const hasLicenses = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'licenses'").get();
      if (hasPlans && hasLicenses) {
        const proPlan = db.prepare("SELECT id FROM plans WHERE code = 'PRO' COLLATE NOCASE").get() as { id: string } | undefined;
        const legacyLifetimePlan = db.prepare("SELECT id FROM plans WHERE code = 'LIFETIME' COLLATE NOCASE").get() as { id: string } | undefined;
        if (proPlan && legacyLifetimePlan) {
          db.prepare("UPDATE licenses SET plan_id = ? WHERE plan_id = ?").run(proPlan.id, legacyLifetimePlan.id);
          db.prepare("DELETE FROM plans WHERE id = ?").run(legacyLifetimePlan.id);
        }
      }

      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration006Name, Date.now());
      db.pragma("optimize");
    });
    tx6();
    applied.push(migration006Name);
  }

  // Migration 007_license_inventory (Phase 13B)
  // Inventory batches and provider-agnostic sales allocation provenance.
  // Allocation state is deliberately separate from the existing license lifecycle.
  const migration007Name = "007_license_inventory";
  // Some historical auth-only fixtures legitimately contain migrations 001-004
  // without the commerce/license tables. Defer inventory until its core schema exists.
  const inventoryCoreReady = ["users", "plans", "licenses", "audit_logs"].every(table =>
    Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
  );
  if (inventoryCoreReady && !appliedSet.has(migration007Name) && !applied.includes(migration007Name)) {
    const tx7 = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sales_channels (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(code = UPPER(code)),
          display_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'DISABLED')),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS license_batches (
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

        CREATE TABLE IF NOT EXISTS license_allocations (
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

        CREATE INDEX IF NOT EXISTS idx_sales_channels_status ON sales_channels(status);
        CREATE INDEX IF NOT EXISTS idx_license_batches_variant ON license_batches(license_type, billing_cycle);
        CREATE INDEX IF NOT EXISTS idx_license_batches_channel ON license_batches(sales_channel_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_license_allocations_batch ON license_allocations(batch_id);
        CREATE INDEX IF NOT EXISTS idx_license_allocations_channel_status ON license_allocations(sales_channel_id, status);
      `);

      const licenseColumns = db.prepare("PRAGMA table_info(licenses)").all() as { name: string }[];
      if (!licenseColumns.some(column => column.name === "generation_batch_id")) {
        db.exec("ALTER TABLE licenses ADD COLUMN generation_batch_id TEXT REFERENCES license_batches(id) ON DELETE RESTRICT;");
      }
      db.exec("CREATE INDEX IF NOT EXISTS idx_licenses_generation_batch ON licenses(generation_batch_id);");

      const now = Date.now();
      db.prepare(`
        INSERT OR IGNORE INTO sales_channels (id, code, display_name, status, created_at, updated_at)
        VALUES ('channel_tokotelegram', 'TOKOTELEGRAM', 'TokoTelegram', 'ACTIVE', ?, ?)
      `).run(now, now);

      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration007Name, now);
      db.pragma("optimize");
    });
    tx7.immediate();
    applied.push(migration007Name);
  }

  // Phase 13E: extend the existing settings singleton; no payment/order ledger.
  const migration008Name = "008_commerce_founder_pricing";
  const commerceReady = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'commerce_settings'").get();
  if (commerceReady && !appliedSet.has(migration008Name) && !applied.includes(migration008Name)) {
    db.transaction(() => {
      db.exec(`
        ALTER TABLE commerce_settings ADD COLUMN founder_enabled INTEGER NOT NULL DEFAULT 1 CHECK(founder_enabled IN (0, 1));
        ALTER TABLE commerce_settings ADD COLUMN founder_purchase_limit INTEGER NOT NULL DEFAULT 100 CHECK(founder_purchase_limit = 100);
        ALTER TABLE commerce_settings ADD COLUMN founder_purchase_count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(founder_purchase_count) = 'integer' AND founder_purchase_count BETWEEN 0 AND 100);
        ALTER TABLE commerce_settings ADD COLUMN founder_started_at INTEGER;
        ALTER TABLE commerce_settings ADD COLUMN founder_closed_at INTEGER;
        ALTER TABLE commerce_settings ADD COLUMN founder_last_reconciled_at INTEGER;
        ALTER TABLE commerce_settings ADD COLUMN founder_revision INTEGER NOT NULL DEFAULT 0;
      `);
      const now = Date.now();
      db.prepare("UPDATE commerce_settings SET founder_started_at = ? WHERE founder_started_at IS NULL").run(now);
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration008Name, now);
    }).immediate();
    applied.push(migration008Name);
  }

  // Phase 15: Feedbacks and Testimonials
  const migration009Name = "009_feedbacks_and_testimonials";
  const feedbackCoreReady = ["users", "plans", "licenses"].every(table =>
    Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
  );
  if (feedbackCoreReady && !appliedSet.has(migration009Name) && !applied.includes(migration009Name)) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS feedbacks (
          id TEXT PRIMARY KEY,
          user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          device_id TEXT,
          rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
          comment TEXT CHECK(comment IS NULL OR length(comment) <= 1000),
          display_name TEXT CHECK(display_name IS NULL OR length(display_name) <= 100),
          app_version TEXT,
          platform TEXT,
          is_featured INTEGER NOT NULL DEFAULT 0 CHECK(is_featured IN (0, 1)),
          status TEXT NOT NULL DEFAULT 'NEW' CHECK(status IN ('NEW', 'APPROVED', 'REJECTED', 'ARCHIVED')),
          admin_notes TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_feedbacks_featured ON feedbacks(is_featured, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_feedbacks_rating ON feedbacks(rating);
      `);
      const now = Date.now();
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration009Name, now);
    }).immediate();
    applied.push(migration009Name);
  }

  const migration010Name = "010_editable_commerce_prices";
  if (commerceReady && !appliedSet.has(migration010Name) && !applied.includes(migration010Name)) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE commerce_product_prices (
          product_code TEXT PRIMARY KEY CHECK(product_code IN ('PRO_MONTHLY', 'PRO_YEARLY', 'PRO_LIFETIME')),
          standard_price INTEGER NOT NULL CHECK(typeof(standard_price) = 'integer' AND standard_price > 0 AND standard_price <= 1000000000),
          founder_price INTEGER NOT NULL CHECK(typeof(founder_price) = 'integer' AND founder_price > 0 AND founder_price <= standard_price),
          revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision) = 'integer' AND revision >= 0),
          updated_at INTEGER NOT NULL
        );
      `);
      const now = Date.now();
      const insert = db.prepare("INSERT INTO commerce_product_prices (product_code, standard_price, founder_price, revision, updated_at) VALUES (?, ?, ?, 0, ?)");
      insert.run("PRO_MONTHLY", 19900, 15900, now);
      insert.run("PRO_YEARLY", 89900, 79900, now);
      insert.run("PRO_LIFETIME", 149900, 129900, now);
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration010Name, now);
    }).immediate();
    applied.push(migration010Name);
  }

  const migration011Name = "011_license_key_column";
  if (!appliedSet.has(migration011Name) && !applied.includes(migration011Name)) {
    db.transaction(() => {
      const licensesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'licenses'").get();
      if (licensesExists) {
        const tableInfo = db.prepare("PRAGMA table_info(licenses)").all() as { name: string }[];
        if (!tableInfo.some(c => c.name === "license_key")) {
          db.exec("ALTER TABLE licenses ADD COLUMN license_key TEXT;");
        }
      }
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration011Name, Date.now());
    }).immediate();
    applied.push(migration011Name);
  }

  const migration012Name = "012_license_credential_encryption";
  if (!appliedSet.has(migration012Name) && !applied.includes(migration012Name)) {
    db.transaction(() => {
      const licensesExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'licenses'").get();
      if (licensesExists) {
        const existing = new Set((db.prepare("PRAGMA table_info(licenses)").all() as { name: string }[]).map(column => column.name));
        const columns = [
          ["license_key_ciphertext", "TEXT"],
          ["license_key_iv", "TEXT"],
          ["license_key_auth_tag", "TEXT"],
          ["license_key_encryption_version", "INTEGER"],
        ] as const;
        for (const [name, type] of columns) {
          if (!existing.has(name)) db.exec(`ALTER TABLE licenses ADD COLUMN ${name} ${type};`);
        }
      }
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration012Name, Date.now());
    }).immediate();
    applied.push(migration012Name);
  }

  const migration013Name = "013_bug_reports";
  if (!appliedSet.has(migration013Name)) {
    db.transaction(() => {
      db.exec(bugReportsMigrationSql);
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration013Name, Date.now());
    }).immediate();
    applied.push(migration013Name);
  }
  const downloadsName = '014_download_analytics';
  if (!appliedSet.has(downloadsName)) {
    db.transaction(() => {
      db.exec(downloadAnalyticsSchema);
      db.prepare('INSERT INTO migrations (name, applied_at) VALUES (?, ?)').run(downloadsName, Date.now());
    }).immediate();
    applied.push(downloadsName);
  }
  const studioQuotaName = '015_studio_quota';
  if (!appliedSet.has(studioQuotaName)) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS studio_daily_usage (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          day_bucket TEXT NOT NULL,
          hours_used INTEGER NOT NULL DEFAULT 0,
          session_expires_at INTEGER,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, day_bucket)
        );
        CREATE TABLE IF NOT EXISTS studio_user_streak (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          current_streak INTEGER NOT NULL DEFAULT 0,
          longest_streak INTEGER NOT NULL DEFAULT 0,
          last_win_day TEXT,
          skin_unlocked INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
      `);
      db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(studioQuotaName, Date.now());
    }).immediate();
    applied.push(studioQuotaName);
  }

  return { applied, total: appliedSet.size + applied.length };
}

export function seedDefaultPlans(db: Database.Database): void {
  const plans = [
    {
      id: "plan_free_default",
      name: "Starter Free",
      code: "FREE",
      description: "Default free plan for local workspace management with basic limits.",
      max_devices: 1,
      max_groups: 5,
      max_accounts: 10,
      max_presets: 1,
      status: "ACTIVE",
    },
    {
      id: "plan_pro_default",
      name: "Professional Plan",
      code: "PRO",
      description: "Unlimited groups and accounts with multi-device workspace activation.",
      max_devices: 999999,
      max_groups: 999999,
      max_accounts: 999999,
      max_presets: 999999,
      status: "ACTIVE",
    },
  ];

  const insertPlan = db.prepare(`
    INSERT OR REPLACE INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
    VALUES (@id, @name, @code, @description, @max_devices, @max_groups, @max_accounts, @max_presets, @status, @created_at, @updated_at)
  `);

  const now = Date.now();
  for (const p of plans) {
    insertPlan.run({
      ...p,
      created_at: now,
      updated_at: now,
    });
  }
}

export function rollbackAll(db: Database.Database): void {
  const tables = [
    "studio_user_streak",
    "studio_daily_usage",
    "download_events",
    "bug_reports",
    "feedbacks",
    "commerce_product_prices",
    "license_allocations",
    "license_batches",
    "sales_channels",
    "audit_logs",
    "commerce_settings",
    "promotions",
    "admin_notification_settings",
    "web_oauth_states",
    "web_sessions",
    "user_resources",
    "devices",
    "licenses",
    "application_versions",
    "plans",
    "users",
    "migrations"
  ];
  db.exec("PRAGMA foreign_keys = OFF;");
  for (const t of tables) {
    db.exec(`DROP TABLE IF EXISTS ${t};`);
  }
  db.exec("PRAGMA foreign_keys = ON;");
}
