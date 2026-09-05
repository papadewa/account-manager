import { readFileSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { request, type Server } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { createApp } from "../web/server/src/app.js";
import { PostgresDatabase } from "../web/server/src/db/postgres.js";
import { initializePostgres } from "../web/server/src/db/migrations.js";
import { initializePostgresReferenceData } from "../web/server/src/db/referenceData.js";
import {
  SqliteToPostgresMigrator,
  TargetDirtyError,
  UnsupportedSourceVersionError,
  MigrationError,
} from "../web/server/src/db/migration/dataMigrator.js";
import { runMigrations, seedDefaultPlans } from "../web/server/src/database/migrations.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";
import { PostgresLicenseRepository } from "../web/server/src/db/repositories/licenseRepository.js";
import { PostgresWebSessionRepository } from "../web/server/src/db/repositories/webSessionRepository.js";
import { PostgresWebSessionService } from "../web/server/src/db/services/postgresWebSessionService.js";

describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== "1")(
  "Phase 13.5C — SQLite Data Migration & Verification Suite",
  () => {
    let adminDb: PostgresDatabase;
    let pgConnectionConfig: any;
    const tempFiles: string[] = [];

    beforeAll(async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("JWT_SECRET", "postgres-migration-test-jwt-secret-more-than-32-chars");
      vi.stubEnv("WEB_SESSION_SECRET", "postgres-migration-test-session-secret-more-than-32-chars");

      const config = JSON.parse(
        readFileSync(new URL("../.local-postgres/private/connection.json", import.meta.url), "utf8")
      );
      pgConnectionConfig = {
        host: "127.0.0.1",
        port: 55432,
        database: "account_manager_test",
        user: "am_test_owner",
        password: config.password,
        ssl: false as const,
        max: 10,
        connectionTimeoutMillis: 5000,
      };
      adminDb = new PostgresDatabase(pgConnectionConfig);
    });

    afterAll(async () => {
      for (const f of tempFiles) {
        try {
          if (existsSync(f)) unlinkSync(f);
          if (existsSync(f + "-wal")) unlinkSync(f + "-wal");
          if (existsSync(f + "-shm")) unlinkSync(f + "-shm");
        } catch {
          // ignore cleanup errors
        }
      }
      if (adminDb) await adminDb.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    async function createIsolatedSchema(namePrefix = "am_mig_"): Promise<{ schema: string; db: PostgresDatabase; drop: () => Promise<void> }> {
      const schema = `${namePrefix}${randomUUID().replaceAll("-", "")}`;
      await adminDb.query(`CREATE SCHEMA "${schema}"`);
      const db = new PostgresDatabase({
        ...pgConnectionConfig,
        options: `-c search_path=${schema} -c timezone=UTC`,
      });
      return {
        schema,
        db,
        drop: async () => {
          await db.close();
          await adminDb.query(`DROP SCHEMA "${schema}" CASCADE`);
        },
      };
    }

    function createTempSqlitePath(name: string): string {
      const p = path.join(os.tmpdir(), `test_${name}_${randomUUID().slice(0, 8)}.db`);
      tempFiles.push(p);
      return p;
    }

    // =========================================================================
    // 1. SOURCE & TARGET VALIDATION TESTS (PO Amendments 2, 5)
    // =========================================================================
    describe("1. Source & Target Cleanliness Validation", () => {
      it("rejects non-existent source SQLite database file", async () => {
        const { db, drop } = await createIsolatedSchema();
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath: "c:\\path\\to\\non_existent_file.db",
            postgres: db,
          });

          await expect(migrator.run()).rejects.toThrow();
        } finally {
          await drop();
        }
      });

      it("rejects source SQLite database without migrations table", async () => {
        const sqlitePath = createTempSqlitePath("no_mig");
        const sqlite = new Database(sqlitePath);
        sqlite.exec("CREATE TABLE dummy (id TEXT PRIMARY KEY);");
        sqlite.close();

        const { db, drop } = await createIsolatedSchema();
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
          });

          await expect(migrator.run()).rejects.toThrow(UnsupportedSourceVersionError);
        } finally {
          await drop();
        }
      });

      it("rejects unsupported source migration version (< 006)", async () => {
        const sqlitePath = createTempSqlitePath("v004");
        const sqlite = new Database(sqlitePath);
        sqlite.exec(`
          CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT UNIQUE, applied_at INTEGER);
          INSERT INTO migrations (name, applied_at) VALUES ('001_initial_schema', 1000);
          INSERT INTO migrations (name, applied_at) VALUES ('002_license_type', 2000);
          INSERT INTO migrations (name, applied_at) VALUES ('003_plan_resource_limits', 3000);
          INSERT INTO migrations (name, applied_at) VALUES ('004_admin_and_commerce', 4000);
        `);
        sqlite.close();

        const { db, drop } = await createIsolatedSchema();
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
          });

          await expect(migrator.run()).rejects.toThrow(UnsupportedSourceVersionError);
        } finally {
          await drop();
        }
      });

      it("rejects uninitialized target PostgreSQL schema", async () => {
        const sqlitePath = createTempSqlitePath("v006_valid");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);
        sqlite.close();

        const { db, drop } = await createIsolatedSchema();
        try {
          // Do NOT run initializePostgres
          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
          });

          await expect(migrator.run()).rejects.toThrow("PostgreSQL target schema is not initialized");
        } finally {
          await drop();
        }
      });

      it("rejects dirty target PostgreSQL schema containing existing customer rows", async () => {
        const sqlitePath = createTempSqlitePath("v006_valid2");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);
        sqlite.close();

        const { db, drop } = await createIsolatedSchema();
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          // Inject unexpected customer row
          await db.query(
            `INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
             VALUES ('usr_dirty', 'google', 'g1', 'dirty@test.com', 'Dirty User', 'USER', 'ACTIVE', NOW(), NOW())`
          );

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
          });

          await expect(migrator.run()).rejects.toThrow(TargetDirtyError);
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 2. DRY-RUN SAFETY & ROLLBACK ACCEPTANCE (PO Amendments 8, 9, 10)
    // =========================================================================
    describe("2. Dry-Run Safety & Rollback Verification", () => {
      it("dry-run produces complete manifest without mutating PostgreSQL or SQLite", async () => {
        const sqlitePath = createTempSqlitePath("dryrun");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);
        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES ('usr_dry1', 'google', 'p1', 'dry1@test.com', 'Dry One', 'USER', 'ACTIVE', 1700000000000, 1700000000000)
        `).run();
        sqlite.close();

        const { db, drop } = await createIsolatedSchema();
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const preCounts = await db.query<{ count: string }>("SELECT COUNT(*) AS count FROM users");
          expect(preCounts.rows[0].count).toBe("0");

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
            dryRun: true,
          });

          const manifest = await migrator.run();
          expect(manifest.status).toBe("DRY_RUN_SUCCESS");
          expect(manifest.sourceFile.intact).toBe(true);
          expect(manifest.tables.users.sourceRows).toBe(1);

          // Assert zero rows written to PostgreSQL
          const postCounts = await db.query<{ count: string }>("SELECT COUNT(*) AS count FROM users");
          expect(postCounts.rows[0].count).toBe("0");
        } finally {
          await drop();
        }
      });

      it("injected failure rolls back target to exact pre-import state (TARGET_AFTER_ROLLBACK = TARGET_BEFORE_MIGRATION)", async () => {
        const sqlitePath = createTempSqlitePath("fail_inj");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);
        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES ('usr_inj1', 'google', 'p1', 'inj1@test.com', 'Inj One', 'USER', 'ACTIVE', 1700000000000, 1700000000000)
        `).run();
        sqlite.prepare(`
          INSERT INTO licenses (id, license_key_hash, key_prefix, user_id, plan_id, license_type, status, activation_limit, activated_devices, created_at, updated_at)
          VALUES ('lic_inj1', 'hash_inj1', 'PRE1', 'usr_inj1', 'plan_pro_default', 'LIFETIME', 'ACTIVE', 5, 0, 1700000000000, 1700000000000)
        `).run();
        sqlite.close();

        const { db, drop } = await createIsolatedSchema();
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
            dryRun: false,
            confirm: true,
            _injectFailureAt: "devices", // injected failure after users and licenses
          });

          await expect(migrator.run()).rejects.toThrow("Injected failure at devices step");

          // Assert complete rollback: users and licenses must be 0
          const userCount = await db.query<{ count: string }>("SELECT COUNT(*) AS count FROM users");
          const licCount = await db.query<{ count: string }>("SELECT COUNT(*) AS count FROM licenses");
          expect(userCount.rows[0].count).toBe("0");
          expect(licCount.rows[0].count).toBe("0");

          // Reference rows still intact
          const planCount = await db.query<{ count: string }>("SELECT COUNT(*) AS count FROM plans");
          expect(parseInt(planCount.rows[0].count, 10)).toBeGreaterThanOrEqual(2);
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 3. REAL platform.db READ-ONLY DRY RUN (PO Amendments 1-4, 8, 9, 13, 15)
    // =========================================================================
    describe("3. Real platform.db Read-Only Dry-Run Verification", () => {
      const realDbPath = path.resolve(process.cwd(), "web/server/database/platform.db");

      it("safely performs dry-run on real platform.db with zero mutation and SHA-256 verification", async () => {
        expect(existsSync(realDbPath)).toBe(true);

        const hashBefore = createHash("sha256").update(readFileSync(realDbPath)).digest("hex");

        const { db, drop } = await createIsolatedSchema("am_real_dry_");
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath: realDbPath,
            postgres: db,
            dryRun: true,
          });

          const manifest = await migrator.run();

          // 1. Integrity
          const hashAfter = createHash("sha256").update(readFileSync(realDbPath)).digest("hex");
          expect(hashAfter).toBe(hashBefore);
          expect(manifest.sourceFile.sha256Before).toBe(hashBefore);
          expect(manifest.sourceFile.sha256After).toBe(hashBefore);
          expect(manifest.sourceFile.intact).toBe(true);

          // 2. Version Awareness: platform.db is at migration 006
          expect(manifest.sourceVersion).toBe("006");

          // 3. Accounting & Classifications (PO 13)
          expect(manifest.tables.users.classification).toBe("SOURCE PRESENT");
          expect(manifest.tables.users.sourceRows).toBe(1);
          expect(manifest.tables.licenses.classification).toBe("SOURCE PRESENT");
          expect(manifest.tables.licenses.sourceRows).toBe(1);

          // Absent by version (PO 3)
          expect(manifest.tables.license_batches.classification).toBe("SOURCE ABSENT BY VERSION");
          expect(manifest.tables.license_batches.sourceRows).toBe(0);
          expect(manifest.tables.license_allocations.classification).toBe("SOURCE ABSENT BY VERSION");
          expect(manifest.tables.license_allocations.sourceRows).toBe(0);
          expect(manifest.tables.sales_channels.classification).toBe("SOURCE ABSENT BY VERSION");

          // Founder Initialization (PO 4)
          expect(manifest.founder.founderRevisionSource).toBe("MIGRATION_008_SEMANTICS");
          expect(manifest.founder.targetValue.founder_revision).toBe(0);
          expect(manifest.founder.targetValue.founder_purchase_limit).toBe(100);
          expect(manifest.founder.targetValue.founder_purchase_count).toBe(0);
          expect(manifest.founder.targetValue.founder_enabled).toBe(true);

          // SQLite migrations are NOT imported into PostgreSQL (PO 1)
          const pgMigrations = await db.query<{ name: string }>("SELECT name FROM migrations");
          expect(pgMigrations.rows.length).toBe(1);
          expect(pgMigrations.rows[0].name).toMatch(/^postgres_001_baseline_/);
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 4. FULL MIGRATION WITH VERSION-006 RICH FIXTURE (PO Amendments 1-7, 11, 12, 14)
    // =========================================================================
    describe("4. Full Version-006 Migration & Parity Verification", () => {
      it("migrates version 006 data with semantic parity, plan remapping, and discrepancy reporting", async () => {
        const sqlitePath = createTempSqlitePath("v006_full");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);

        const now = Date.now();

        // Populate Users
        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES 
            ('usr_admin', 'google', 'adm1', 'admin@example.com', 'Admin User', 'ADMIN', 'ACTIVE', ?, ?),
            ('usr_buyer1', 'google', 'buy1', 'buyer1@example.com', 'Buyer One', 'USER', 'ACTIVE', ?, ?),
            ('usr_buyer2', 'google', 'buy2', 'buyer2@example.com', 'Buyer Two', 'USER', 'ACTIVE', ?, ?)
        `).run(now, now, now, now, now, now);

        // Populate custom plan IDs in source to test reference remapping (PO 6)
        sqlite.prepare(`
          INSERT OR REPLACE INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
          VALUES 
            ('source_plan_free', 'Starter Free', 'FREE', 'Free tier', 1, 5, 10, 1, 'ACTIVE', ?, ?),
            ('source_plan_pro', 'Professional Plan', 'PRO', 'Pro tier', 999999, 999999, 999999, 999999, 'ACTIVE', ?, ?)
        `).run(now, now, now, now);

        // Populate Licenses
        sqlite.prepare(`
          INSERT INTO licenses (id, license_key_hash, key_prefix, user_id, plan_id, license_type, billing_cycle, status, activation_limit, activated_devices, created_at, updated_at, starts_at, expires_at)
          VALUES 
            ('lic_free', 'hash_free_1', 'FREE', 'usr_buyer1', 'source_plan_free', 'FREE', NULL, 'ACTIVE', 1, 1, ?, ?, ?, NULL),
            ('lic_sub', 'hash_sub_1', 'SUB1', 'usr_buyer2', 'source_plan_pro', 'SUBSCRIPTION', 'MONTHLY', 'ACTIVE', 5, 1, ?, ?, ?, ?),
            ('lic_life', 'hash_life_1', 'LIFE', 'usr_buyer1', 'source_plan_pro', 'LIFETIME', NULL, 'ACTIVE', 10, 2, ?, ?, ?, NULL)
        `).run(now, now, now, now, now, now, now + 30 * 86400000, now, now, now);

        // Devices:
        // lic_free: 1 active device -> counter=1 (consistent)
        // lic_sub: 1 active device -> counter=1 (consistent)
        // lic_life: only 1 active device, but lic_life.activated_devices is 2! (PO 12 discrepancy test)
        sqlite.prepare(`
          INSERT INTO devices (id, user_id, license_id, device_identifier, device_name, platform, architecture, application_version, first_seen_at, last_seen_at, status, deactivated_at)
          VALUES 
            ('dev_1', 'usr_buyer1', 'lic_free', 'hw_ident_1', 'Laptop 1', 'win32', 'x64', '1.0.0', ?, ?, 'ACTIVE', NULL),
            ('dev_2', 'usr_buyer2', 'lic_sub', 'hw_ident_2', 'Desktop 2', 'win32', 'x64', '1.0.0', ?, ?, 'ACTIVE', NULL),
            ('dev_3', 'usr_buyer1', 'lic_life', 'hw_ident_3', 'Mac 3', 'darwin', 'arm64', '1.0.0', ?, ?, 'ACTIVE', NULL),
            ('dev_4', 'usr_buyer1', 'lic_life', 'hw_ident_4', 'Old PC', 'win32', 'x64', '1.0.0', ?, ?, 'DEACTIVATED', ?)
        `).run(now, now, now, now, now, now, now, now, now);

        // Web OAuth States: 1 expired, 1 active (PO 11)
        sqlite.prepare(`
          INSERT INTO web_oauth_states (id, state_hash, encrypted_pkce_verifier, return_to, created_at, expires_at, used_at)
          VALUES 
            ('state_expired', 'hash_state_exp', 'enc_pkce_1', '/portal', ?, ?, NULL),
            ('state_active', 'hash_state_act', 'enc_pkce_2', '/portal', ?, ?, NULL)
        `).run(now - 100000, now - 50000, now, now + 300000);

        // Web Sessions
        sqlite.prepare(`
          INSERT INTO web_sessions (id, user_id, token_hash, csrf_secret_hash, created_at, last_used_at, expires_at, revoked_at)
          VALUES 
            ('sess_1', 'usr_buyer1', 'sess_token_hash_1', 'csrf_hash_1', ?, ?, ?, NULL)
        `).run(now, now, now + 86400000);

        // Audit Logs
        sqlite.prepare(`
          INSERT INTO audit_logs (id, admin_user_id, action, target_type, target_id, metadata, created_at)
          VALUES ('aud_1', 'usr_admin', 'CREATE_LICENSE', 'license', 'lic_sub', '{"qty":1}', ?)
        `).run(now);

        sqlite.close();

        const { db, drop } = await createIsolatedSchema("am_v006_full_");
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
            dryRun: false,
            confirm: true,
          });

          const manifest = await migrator.run();
          expect(manifest.status).toBe("SUCCESS");

          // Verify PO Amendment 12: Derivative Device Counter Discrepancy reported, not mutated!
          expect(manifest.deviceCounterDiscrepancies.length).toBe(1);
          expect(manifest.deviceCounterDiscrepancies[0].licenseId).toBe("lic_life");
          expect(manifest.deviceCounterDiscrepancies[0].activatedDevicesCounter).toBe(2);
          expect(manifest.deviceCounterDiscrepancies[0].activeDeviceCount).toBe(1);

          // Verify target preserved the historical counter
          const licLifeRes = await db.query<{ activated_devices: number; plan_id: string }>(
            "SELECT activated_devices, plan_id FROM licenses WHERE id = 'lic_life'"
          );
          expect(licLifeRes.rows[0].activated_devices).toBe(2);

          // Verify PO Amendment 6: Plan re-mapping resolved to target's plan_pro_default
          expect(licLifeRes.rows[0].plan_id).toBe("plan_pro_default");

          // Verify PO Amendment 11: OAuth state policy (expired excluded, active migrated)
          const statesRes = await db.query<{ id: string }>("SELECT id FROM web_oauth_states");
          expect(statesRes.rows.map((r) => r.id)).toEqual(["state_active"]);

          // Verify PO Amendment 4: Founder initialization
          const settingsRes = await db.query<{ founder_revision: number; founder_purchase_limit: number }>(
            "SELECT founder_revision, founder_purchase_limit FROM commerce_settings"
          );
          expect(settingsRes.rows[0].founder_revision).toBe(0);
          expect(settingsRes.rows[0].founder_purchase_limit).toBe(100);

          // Verify PO Amendment 1: PostgreSQL migrations table untouched
          const pgMigrations = await db.query<{ name: string }>("SELECT name FROM migrations");
          expect(pgMigrations.rows.length).toBe(1);
          expect(pgMigrations.rows[0].name).toMatch(/^postgres_001_baseline_/);
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 5. FULL MIGRATION WITH VERSION-008 FIXTURE (PO Amendments 2, 4, 14)
    // =========================================================================
    describe("5. Full Version-008 Migration (Inventory & Founder)", () => {
      it("migrates version 008 data with batches, allocations, and verbatim founder pricing state", async () => {
        const sqlitePath = createTempSqlitePath("v008_full");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);

        const now = Date.now();

        // Users
        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES ('usr_v8_adm', 'google', 'v8adm', 'v8adm@example.com', 'Admin V8', 'ADMIN', 'ACTIVE', ?, ?)
        `).run(now, now);

        // Additional Sales Channel
        sqlite.prepare(`
          INSERT INTO sales_channels (id, code, display_name, status, created_at, updated_at)
          VALUES ('chan_enterprise', 'ENTERPRISE', 'Enterprise Direct', 'ACTIVE', ?, ?)
        `).run(now, now);

        // Batch
        sqlite.prepare(`
          INSERT INTO license_batches (id, plan_id, license_type, billing_cycle, quantity, activation_limit, sales_channel_id, created_by_admin_user_id, created_at)
          VALUES ('batch_1', 'plan_pro_default', 'LIFETIME', NULL, 10, 5, 'chan_enterprise', 'usr_v8_adm', ?)
        `).run(now);

        // License with generation_batch_id
        sqlite.prepare(`
          INSERT INTO licenses (id, license_key_hash, key_prefix, plan_id, license_type, status, activation_limit, activated_devices, generation_batch_id, created_at, updated_at)
          VALUES ('lic_v8_1', 'hash_v8_1', 'PRE8', 'plan_pro_default', 'LIFETIME', 'UNUSED', 5, 0, 'batch_1', ?, ?)
        `).run(now, now);

        // Allocation
        sqlite.prepare(`
          INSERT INTO license_allocations (id, license_id, sales_channel_id, batch_id, status, allocated_by_admin_user_id, allocated_at, created_at, updated_at)
          VALUES ('alloc_1', 'lic_v8_1', 'chan_enterprise', 'batch_1', 'ALLOCATED', 'usr_v8_adm', ?, ?, ?)
        `).run(now, now, now);

        // Authoritative Founder state in 008
        sqlite.prepare(`
          UPDATE commerce_settings 
          SET founder_revision = 7, founder_purchase_count = 25, founder_purchase_limit = 100, founder_enabled = 1, updated_at = ?
        `).run(now);

        sqlite.close();

        const { db, drop } = await createIsolatedSchema("am_v008_full_");
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
            dryRun: false,
            confirm: true,
          });

          const manifest = await migrator.run();
          expect(manifest.status).toBe("SUCCESS");
          expect(manifest.sourceVersion).toBe("008");

          // Founder state copied verbatim (PO 4)
          expect(manifest.founder.founderRevisionSource).toBe("SOURCE_SQLITE");
          expect(manifest.founder.targetValue.founder_revision).toBe(7);
          expect(manifest.founder.targetValue.founder_purchase_count).toBe(25);

          // Batches & allocations migrated
          const batchRes = await db.query<{ id: string; sales_channel_id: string }>(
            "SELECT id, sales_channel_id FROM license_batches"
          );
          expect(batchRes.rows.length).toBe(1);
          expect(batchRes.rows[0].sales_channel_id).toBe("chan_enterprise");

          const allocRes = await db.query<{ status: string }>(
            "SELECT status FROM license_allocations WHERE license_id = 'lic_v8_1'"
          );
          expect(allocRes.rows[0].status).toBe("ALLOCATED");
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 6. POST-MIGRATION API PARITY & E2E FLOW (PO Amendments 14, 15)
    // =========================================================================
    describe("6. Post-Migration API Parity & End-to-End Runtime Operation", () => {
      let server: Server;
      let port: number;

      function api(
        path: string,
        options: {
          method?: string;
          body?: any;
          token?: string;
          cookie?: string;
          csrfToken?: string;
          headers?: Record<string, string>;
        } = {}
      ): Promise<{ status: number; body: any }> {
        const method = options.method || (options.body !== undefined ? "POST" : "GET");
        const reqHeaders: Record<string, string> = {
          "Content-Type": "application/json",
          ...(options.headers || {}),
        };
        if (options.token) reqHeaders["Authorization"] = `Bearer ${options.token}`;
        if (options.cookie) reqHeaders["Cookie"] = options.cookie;
        if (options.csrfToken) reqHeaders["X-CSRF-Token"] = options.csrfToken;
        const bodyData = options.body !== undefined ? JSON.stringify(options.body) : undefined;
        if (bodyData) reqHeaders["Content-Length"] = Buffer.byteLength(bodyData).toString();

        return new Promise((resolve, reject) => {
          const req = request(
            { hostname: "127.0.0.1", port, path: `/api/v1${path}`, method, headers: reqHeaders },
            (res) => {
              let data = "";
              res.setEncoding("utf8");
              res.on("data", (chunk) => (data += chunk));
              res.on("end", () => {
                try {
                  resolve({ status: res.statusCode || 500, body: JSON.parse(data) });
                } catch {
                  resolve({ status: res.statusCode || 500, body: data as any });
                }
              });
            }
          );
          req.on("error", reject);
          if (bodyData) req.write(bodyData);
          req.end();
        });
      }

      it("runs live Express API against migrated PostgreSQL and executes business operations", async () => {
        const sqlitePath = createTempSqlitePath("v006_e2e");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);

        const now = Date.now();
        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const keyHash = PostgresLicenseRepository.hashKey(rawKey);
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        // Insert User & Unbound License
        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES ('usr_e2e_1', 'google', 'g_e2e_1', 'buyer.e2e@example.com', 'Buyer E2E', 'USER', 'ACTIVE', ?, ?)
        `).run(now, now);

        sqlite.prepare(`
          INSERT INTO licenses (id, license_key_hash, key_prefix, plan_id, license_type, status, activation_limit, activated_devices, created_at, updated_at)
          VALUES ('lic_e2e_1', ?, ?, 'plan_pro_default', 'LIFETIME', 'INACTIVE', 3, 0, ?, ?)
        `).run(keyHash, keyPrefix, now, now);

        sqlite.close();

        const { db, drop } = await createIsolatedSchema("am_mig_e2e_");
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const migrator = new SqliteToPostgresMigrator({
            sqlitePath,
            postgres: db,
            dryRun: false,
            confirm: true,
          });

          await migrator.run();

          // Boot Express server using migrated PostgreSQL
          const app = createApp({ postgres: db, dbEngine: "postgres" });
          await new Promise<void>((resolve) => {
            server = app.listen(0, "127.0.0.1", () => {
              port = (server.address() as any).port;
              resolve();
            });
          });

          const webSessionRepo = new PostgresWebSessionRepository(db);
          const userRepo = new PostgresUserRepository(db);
          const sessionService = new PostgresWebSessionService(webSessionRepo, userRepo);
          const userSession = await sessionService.issue("usr_e2e_1");

          // 1. Health check
          const health = await api("/health");
          expect(health.status).toBe(200);
          expect(health.body.success).toBe(true);
          expect(health.body.data.status).toBe("healthy");

          // 2. Public plans
          const plans = await api("/public/plans");
          expect(plans.status).toBe(200);
          expect(plans.body.data.length).toBeGreaterThanOrEqual(2);

          // 3. Claim license via portal
          const claim = await api("/portal/licenses/claim", {
            method: "POST",
            body: { license_key: rawKey },
            cookie: `__Host-am_session=${userSession.token}`,
            csrfToken: userSession.csrfToken,
          });
          expect(claim.status).toBe(200);
          expect(claim.body.data.claimed).toBe(true);
          expect(claim.body.data.plan).toBe("PRO");
          expect(claim.body.data.status).toBe("CLAIMED_NOT_STARTED");

          const userToken = generateToken({
            id: "usr_e2e_1",
            email: "buyer.e2e@example.com",
            role: "USER",
          });

          // 4. Activate device
          const activate = await api("/licenses/activate", {
            method: "POST",
            token: userToken,
            body: {
              license_key: rawKey,
              device_identifier: "device_e2e_test_hwid",
              device_name: "Test Workstation",
              platform: "win32",
              architecture: "x64",
              app_version: "1.0.0",
            },
          });
          expect(activate.status).toBe(200);
          expect(activate.body.data.license.status).toBe("ACTIVE");

          // 5. Verify entitlement
          const verify = await api("/licenses/verify", {
            method: "POST",
            token: userToken,
            body: {
              device_identifier: "device_e2e_test_hwid",
              device_name: "Test Workstation",
              platform: "win32",
              architecture: "x64",
              app_version: "1.0.0",
            },
          });
          expect(verify.status).toBe(200);
          expect(verify.body.data.license.plan).toBe("PRO");
          expect(verify.body.data.device.registered).toBe(true);

          // 6. Check Postgres table invariants directly
          const licCheck = await db.query<{ activated_devices: number }>(
            "SELECT activated_devices FROM licenses WHERE id = 'lic_e2e_1'"
          );
          expect(licCheck.rows[0].activated_devices).toBe(1);

          const deviceRows = await db.query(
            "SELECT id, status FROM devices WHERE device_identifier = 'device_e2e_test_hwid'"
          );
          expect(deviceRows.rows.length).toBe(1);
          expect(deviceRows.rows[0].status).toBe("ACTIVE");
        } finally {
          if (server) {
            await new Promise<void>((resolve) => server.close(() => resolve()));
          }
          await drop();
        }
      });
    });

    // =========================================================================
    // 7. CLI EXECUTABLE END-TO-END VERIFICATION (PO Amendments 8, 9, 13, 15)
    // =========================================================================
    describe("7. CLI Tool Execution", () => {
      it("executes migrate-sqlite-to-postgres.ts CLI in dry-run mode with schema option", async () => {
        const { schema, db, drop } = await createIsolatedSchema("am_cli_test_");
        try {
          await initializePostgres(db);
          await initializePostgresReferenceData(db);

          const { execSync } = await import("node:child_process");
          const realDbPath = path.resolve(process.cwd(), "web/server/database/platform.db");
          const manifestPath = path.join(os.tmpdir(), `cli_manifest_${randomUUID().slice(0, 8)}.json`).replaceAll("\\", "/");
          tempFiles.push(manifestPath);

          const cmd = `npx tsx web/server/scripts/migrate-sqlite-to-postgres.ts --source "${realDbPath}" --schema "${schema}" --dry-run --output-manifest "${manifestPath}"`;
          const output = execSync(cmd, {
            cwd: process.cwd(),
            encoding: "utf8",
            shell: process.platform === "win32" ? "cmd.exe" : "/bin/sh",
            env: {
              ...process.env,
              RUN_LOCAL_POSTGRES_TESTS: "1",
            },
          });

          expect(output).toContain("ACCOUNT MANAGER — SQLITE TO POSTGRESQL DATA MIGRATOR");
          expect(output).toContain("Status:           DRY_RUN_SUCCESS");
          expect(output).toContain("Source Version:   006");
          expect(output).toContain("Integrity Check:  PASSED");
          expect(output).toContain("PHASE 13.5C AUDIT COMPLETE");

          // Verify manifest file saved
          expect(existsSync(manifestPath)).toBe(true);
          const manifestJson = JSON.parse(readFileSync(manifestPath, "utf8"));
          expect(manifestJson.status).toBe("DRY_RUN_SUCCESS");
          expect(manifestJson.sourceVersion).toBe("006");
          expect(manifestJson.sourceFile.intact).toBe(true);
        } finally {
          await drop();
        }
      });
    });
  }
);
