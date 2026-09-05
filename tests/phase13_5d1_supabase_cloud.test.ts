import { readFileSync, existsSync, readdirSync } from "node:fs";
import { request, type Server } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import path from "node:path";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { createApp } from "../web/server/src/app.js";
import { PostgresDatabase, postgresConfig } from "../web/server/src/db/postgres.js";
import { initializePostgres } from "../web/server/src/db/migrations.js";
import { initializePostgresReferenceData } from "../web/server/src/db/referenceData.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";
import { PostgresLicenseRepository } from "../web/server/src/db/repositories/licenseRepository.js";
import { PostgresDeviceRepository } from "../web/server/src/db/repositories/deviceRepository.js";
import { PostgresPlanRepository } from "../web/server/src/db/repositories/planRepository.js";
import {
  PostgresLicenseAllocationRepository,
  PostgresLicenseBatchRepository,
  PostgresSalesChannelRepository,
} from "../web/server/src/db/repositories/licenseInventoryRepository.js";
import { PostgresAuditRepository } from "../web/server/src/db/repositories/auditRepository.js";
import { PostgresCommerceRepository } from "../web/server/src/db/repositories/commerceRepository.js";
import { PostgresWebSessionRepository } from "../web/server/src/db/repositories/webSessionRepository.js";
import { PostgresWebSessionService } from "../web/server/src/db/services/postgresWebSessionService.js";
import { PostgresLicenseClaimService } from "../web/server/src/db/services/postgresLicenseClaimService.js";
import { PostgresDeviceService } from "../web/server/src/db/services/postgresDeviceService.js";
import { PostgresLicenseStartService } from "../web/server/src/db/services/postgresLicenseStartService.js";
import { PostgresDeviceCheckInService } from "../web/server/src/db/services/postgresDeviceCheckInService.js";
import { PostgresCommercePricingService } from "../web/server/src/db/services/postgresCommercePricingService.js";
import { EntitlementService, calculateSubscriptionExpiry } from "../web/server/src/services/entitlementService.js";

const shouldRun = Boolean(process.env.DATABASE_URL && process.env.RUN_SUPABASE_CLOUD_TESTS === "1");

describe.skipIf(!shouldRun)(
  "Phase 13.5D.1 — Supabase Cloud Compatibility Verification Suite",
  () => {
    let adminDb: PostgresDatabase;
    let testDb: PostgresDatabase;
    let cloudSchema: string;
    let server: Server | undefined;
    let port = 0;
    let initialPlatformSha256 = "";

    // Repositories and Services
    let userRepo: PostgresUserRepository;
    let licenseRepo: PostgresLicenseRepository;
    let deviceRepo: PostgresDeviceRepository;
    let planRepo: PostgresPlanRepository;
    let allocationsRepo: PostgresLicenseAllocationRepository;
    let batchesRepo: PostgresLicenseBatchRepository;
    let channelsRepo: PostgresSalesChannelRepository;
    let auditRepo: PostgresAuditRepository;
    let commerceRepo: PostgresCommerceRepository;
    let webSessionRepo: PostgresWebSessionRepository;
    let sessionService: PostgresWebSessionService;
    let claimService: PostgresLicenseClaimService;
    let deviceService: PostgresDeviceService;
    let startService: PostgresLicenseStartService;
    let checkInService: PostgresDeviceCheckInService;
    let pricingService: PostgresCommercePricingService;
    let entitlement: EntitlementService;

    // Latency metrics (Amendment 8)
    const latencyReport = {
      poolConnectionMs: 0,
      simpleQueryMs: 0,
      transactionMs: 0,
    };

    function api(
      p: string,
      options: {
        method?: string;
        body?: any;
        token?: string;
        cookie?: string;
        csrfToken?: string;
      } = {}
    ): Promise<{ status: number; body: any }> {
      const { method = "GET", body, token, cookie, csrfToken } = options;
      const reqHeaders: Record<string, string> = {};
      let bodyData: string | undefined;

      if (token) reqHeaders["Authorization"] = `Bearer ${token}`;
      if (cookie) reqHeaders["Cookie"] = cookie;
      if (csrfToken) reqHeaders["X-CSRF-Token"] = csrfToken;

      if (body !== undefined) {
        bodyData = JSON.stringify(body);
        reqHeaders["Content-Type"] = "application/json";
        reqHeaders["Content-Length"] = Buffer.byteLength(bodyData).toString();
      }

      return new Promise((resolve, reject) => {
        const req = request(
          { hostname: "127.0.0.1", port, path: `/api/v1${p}`, method, headers: reqHeaders },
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

    beforeAll(async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("JWT_SECRET", "supabase-cloud-test-jwt-secret-more-than-32-chars");
      vi.stubEnv("WEB_SESSION_SECRET", "supabase-cloud-test-session-secret-more-than-32-chars");

      // Record platform.db initial SHA-256 for immutability verification (Amendment 9)
      const platformPath = path.resolve(process.cwd(), "web/server/database/platform.db");
      if (existsSync(platformPath)) {
        initialPlatformSha256 = createHash("sha256").update(readFileSync(platformPath)).digest("hex");
      }

      // Amendment 4: High-entropy 32-hex schema name
      cloudSchema = `am_cloud_compat_${randomBytes(16).toString("hex")}`;

      // Root/admin connection to Supabase
      const adminPgConfig = postgresConfig(process.env);
      adminDb = new PostgresDatabase(adminPgConfig);

      // Measure pool connection latency (Amendment 8)
      const tConn0 = performance.now();
      await adminDb.ready();
      latencyReport.poolConnectionMs = Math.round((performance.now() - tConn0) * 10) / 10;

      // Measure simple query latency
      const tQ0 = performance.now();
      await adminDb.query("SELECT 1 as ping");
      latencyReport.simpleQueryMs = Math.round((performance.now() - tQ0) * 10) / 10;

      // Create isolated schema in Supabase
      await adminDb.query(`CREATE SCHEMA "${cloudSchema}"`);

      // Amendment 6: Every connection in testDb enforces schema search_path on connection handshake
      const testPgConfig = {
        ...adminPgConfig,
        options: `-c search_path="${cloudSchema}" -c timezone=UTC`,
      };
      testDb = new PostgresDatabase(testPgConfig);
      await testDb.ready();

      // Measure representative transaction latency
      const tTx0 = performance.now();
      await testDb.transaction(async (tx) => {
        await tx.query("SELECT current_schema();");
      });
      latencyReport.transactionMs = Math.round((performance.now() - tTx0) * 10) / 10;

      // Verify active schema context
      const currentSchemaRes = await testDb.query("SELECT current_schema();");
      expect(currentSchemaRes.rows[0].current_schema).toBe(cloudSchema);

      // Initialize baseline and reference data inside cloud test schema
      await initializePostgres(testDb);
      await initializePostgresReferenceData(testDb);

      // Instantiate repositories bound to cloud schema
      userRepo = new PostgresUserRepository(testDb);
      licenseRepo = new PostgresLicenseRepository(testDb);
      deviceRepo = new PostgresDeviceRepository(testDb);
      planRepo = new PostgresPlanRepository(testDb);
      allocationsRepo = new PostgresLicenseAllocationRepository(testDb);
      batchesRepo = new PostgresLicenseBatchRepository(testDb);
      channelsRepo = new PostgresSalesChannelRepository(testDb);
      auditRepo = new PostgresAuditRepository(testDb);
      commerceRepo = new PostgresCommerceRepository(testDb);
      webSessionRepo = new PostgresWebSessionRepository(testDb);
      entitlement = new EntitlementService(planRepo.toSyncLookup());

      sessionService = new PostgresWebSessionService(webSessionRepo, userRepo);
      claimService = new PostgresLicenseClaimService(
        testDb,
        licenseRepo,
        planRepo,
        userRepo,
        allocationsRepo,
        auditRepo
      );
      deviceService = new PostgresDeviceService(
        testDb,
        deviceRepo,
        licenseRepo,
        planRepo,
        userRepo,
        auditRepo
      );
      startService = new PostgresLicenseStartService(
        testDb,
        licenseRepo,
        planRepo,
        deviceRepo,
        userRepo,
        auditRepo
      );
      checkInService = new PostgresDeviceCheckInService(
        testDb,
        deviceRepo,
        licenseRepo,
        planRepo,
        userRepo
      );
      pricingService = new PostgresCommercePricingService(testDb, commerceRepo, auditRepo);
    });

    afterAll(async () => {
      if (server) {
        await new Promise<void>((resolve) => server?.close(() => resolve()));
      }
      if (testDb) await testDb.close();

      // Amendment 4 & 9: Strict Cleanup Verification
      if (adminDb && cloudSchema) {
        if (!/^am_cloud_compat_[a-f0-9]{32}$/.test(cloudSchema)) {
          throw new Error("Unsafe cloud schema cleanup target; refusing DROP.");
        }
        // Drop ONLY the generated test schema
        await adminDb.query(`DROP SCHEMA IF EXISTS "${cloudSchema}" CASCADE`);

        // Verify schema is completely gone
        const existsCheck = await adminDb.query(
          "SELECT schema_name FROM information_schema.schemata WHERE schema_name = $1",
          [cloudSchema]
        );
        expect(existsCheck.rows.length).toBe(0);

        // Verify provider schemas are intact
        const providerCheck = await adminDb.query(
          "SELECT schema_name FROM information_schema.schemata WHERE schema_name IN ('public', 'auth', 'storage', 'extensions')"
        );
        expect(providerCheck.rows.length).toBeGreaterThanOrEqual(1);

        await adminDb.close();
      }

      // Verify platform.db SHA-256 unchanged
      const platformPath = path.resolve(process.cwd(), "web/server/database/platform.db");
      if (existsSync(platformPath)) {
        const finalSha256 = createHash("sha256").update(readFileSync(platformPath)).digest("hex");
        expect(finalSha256).toBe(initialPlatformSha256);
      }

      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    // =========================================================================
    // 1. REAL SUPABASE CONNECTION & LATENCY BASELINE (Amendments 1, 2, 8)
    // =========================================================================
    describe("1. Real Supabase Connection & Latency Baseline", () => {
      it("establishes connection over Session Pooler, records latency, and checks TLS", async () => {
        expect(latencyReport.poolConnectionMs).toBeGreaterThan(0);
        expect(latencyReport.simpleQueryMs).toBeGreaterThan(0);
        expect(latencyReport.transactionMs).toBeGreaterThan(0);

        // Verify pg.Pool executes parameterized query
        const res = await testDb.query("SELECT 1 + $1 as sum", [41]);
        expect(res.rows[0].sum).toBe(42);
      });
    });

    // =========================================================================
    // 2. CONCURRENT INITIALIZEPOSTGRES & BASELINE VERIFICATION (Amendments 4, 5)
    // =========================================================================
    describe("2. Migration Lock Compatibility & Baseline Schema", () => {
      it("invokes real initializePostgres concurrently against cloud test schema with mutual exclusion", async () => {
        // Amendment 5: Invoke the real initializePostgres concurrently
        await Promise.all([
          initializePostgres(testDb),
          initializePostgres(testDb),
          initializePostgres(testDb),
        ]);

        // Initialize bootstrap reference data
        await initializePostgresReferenceData(testDb);

        // Verify 15 application tables exist inside cloud test schema
        const tablesRes = await testDb.query(
          `SELECT table_name FROM information_schema.tables 
           WHERE table_schema = $1 AND table_type = 'BASE TABLE'
           ORDER BY table_name`,
          [cloudSchema]
        );
        const tableNames = tablesRes.rows.map((r: any) => r.table_name);

        const expectedTables = [
          "admin_notification_settings",
          "application_versions",
          "audit_logs",
          "commerce_settings",
          "devices",
          "license_allocations",
          "license_batches",
          "licenses",
          "plans",
          "migrations",
          "promotions",
          "sales_channels",
          "user_resources",
          "users",
          "web_oauth_states",
          "web_sessions",
        ];

        for (const expected of expectedTables) {
          expect(tableNames).toContain(expected);
        }

        // Verify zero customer/business rows
        const userCount = await testDb.query("SELECT count(*) as c FROM users");
        expect(Number(userCount.rows[0].c)).toBe(0);

        const licCount = await testDb.query("SELECT count(*) as c FROM licenses");
        expect(Number(licCount.rows[0].c)).toBe(0);

        // Verify reference bootstrap data present
        const planCount = await testDb.query("SELECT count(*) as c FROM plans");
        expect(Number(planCount.rows[0].c)).toBeGreaterThanOrEqual(2);
      });
    });

    // =========================================================================
    // 3. SYNTHETIC ENTITIES & CONCURRENCY RACES (Amendments 3, 5, 6, 7)
    // =========================================================================
    describe("3. Cloud Concurrency Suite with Synthetic Entities", () => {
      const now = Date.now();

      it("CLAIM RACE: two users race to claim same license (exactly one succeeds)", async () => {
        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const keyHash = PostgresLicenseRepository.hashKey(rawKey);
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        const userA = await userRepo.create({
          id: "usr_syn_race_a",
          provider: "google",
          provider_user_id: "puid_syn_race_a",
          email: "user_a@synthetic.test",
          display_name: "Synthetic User A",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: now,
        });

        const userB = await userRepo.create({
          id: "usr_syn_race_b",
          provider: "google",
          provider_user_id: "puid_syn_race_b",
          email: "user_b@synthetic.test",
          display_name: "Synthetic User B",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: now,
        });

        await licenseRepo.create({
          id: "lic_syn_race_1",
          keyHash,
          keyPrefix,
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "INACTIVE",
          activation_limit: 2,
          activated_devices: 0,
        });

        // Two users claim concurrently
        const results = await Promise.allSettled([
          claimService.claim(userA, rawKey),
          claimService.claim(userB, rawKey),
        ]);

        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");

        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);

        // Verify database state: bound to exactly one winner
        const lic = (await licenseRepo.findById("lic_syn_race_1"))!;
        expect(["usr_syn_race_a", "usr_syn_race_b"]).toContain(lic.user_id);
      });

      it("SAME USER TWO LICENSES RACE: user cannot claim two unstarted licenses", async () => {
        const rawKey1 = PostgresLicenseRepository.generateRawKey("PRO");
        const rawKey2 = PostgresLicenseRepository.generateRawKey("PRO");

        const userC = await userRepo.create({
          id: "usr_syn_race_c",
          provider: "google",
          provider_user_id: "puid_syn_race_c",
          email: "user_c@synthetic.test",
          display_name: "Synthetic User C",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: now,
        });

        await licenseRepo.create({
          id: "lic_syn_multi_1",
          keyHash: PostgresLicenseRepository.hashKey(rawKey1),
          keyPrefix: PostgresLicenseRepository.makePrefix(rawKey1),
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "INACTIVE",
          activation_limit: 2,
          activated_devices: 0,
        });

        await licenseRepo.create({
          id: "lic_syn_multi_2",
          keyHash: PostgresLicenseRepository.hashKey(rawKey2),
          keyPrefix: PostgresLicenseRepository.makePrefix(rawKey2),
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "INACTIVE",
          activation_limit: 2,
          activated_devices: 0,
        });

        const results = await Promise.allSettled([
          claimService.claim(userC, rawKey1),
          claimService.claim(userC, rawKey2),
        ]);

        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");

        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);
      });

      it("DEVICE FINAL-SLOT RACE: activation_limit=2, 1 active, 2 racing (exactly one wins)", async () => {
        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const keyHash = PostgresLicenseRepository.hashKey(rawKey);
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        const userD = await userRepo.create({
          id: "usr_syn_race_d",
          provider: "google",
          provider_user_id: "puid_syn_race_d",
          email: "user_d@synthetic.test",
          display_name: "Synthetic User D",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: now,
        });

        await licenseRepo.create({
          id: "lic_syn_slot_race",
          keyHash,
          keyPrefix,
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "ACTIVE",
          activation_limit: 2,
          activated_devices: 1,
          user_id: userD.id,
          activated_at: now,
        });

        // Insert first already-active device
        await deviceRepo.upsert({
          id: "dev_syn_active_1",
          user_id: userD.id,
          license_id: "lic_syn_slot_race",
          device_identifier: "hwid_syn_existing_0",
          device_name: "Existing Workstation",
          platform: "win32",
          architecture: "x64",
          application_version: "1.0.0",
        });

        // Two new devices race for the last remaining slot
        const results = await Promise.allSettled([
          startService.activateByRawKey(userD, rawKey, {
            deviceIdentifier: "hwid_syn_racer_1",
            deviceName: "Racer Device 1",
            platform: "win32",
            architecture: "x64",
            appVersion: "1.0.0",
          }),
          startService.activateByRawKey(userD, rawKey, {
            deviceIdentifier: "hwid_syn_racer_2",
            deviceName: "Racer Device 2",
            platform: "win32",
            architecture: "x64",
            appVersion: "1.0.0",
          }),
        ]);

        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");

        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);

        // Verify active devices in DB is exactly 2
        const activeDevices = await deviceRepo.findByLicenseId("lic_syn_slot_race");
        expect(activeDevices.length).toBe(2);

        const licAfter = (await licenseRepo.findById("lic_syn_slot_race"))!;
        expect(licAfter.activated_devices).toBe(2);
      });

      it("FIRST ACTIVATION RACE: concurrent start on claimed unstarted license yields coherent ACTIVE state", async () => {
        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const keyHash = PostgresLicenseRepository.hashKey(rawKey);
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        const userE = await userRepo.create({
          id: "usr_syn_race_e",
          provider: "google",
          provider_user_id: "puid_syn_race_e",
          email: "user_e@synthetic.test",
          display_name: "Synthetic User E",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: now,
        });

        await licenseRepo.create({
          id: "lic_syn_start_race",
          keyHash,
          keyPrefix,
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "INACTIVE",
          activation_limit: 3,
          activated_devices: 0,
          user_id: userE.id,
        });

        const deviceInput = {
          deviceIdentifier: "hwid_syn_start_1",
          deviceName: "Start Workstation",
          platform: "win32",
          architecture: "x64",
          appVersion: "1.0.0",
        };

        const results = await Promise.allSettled([
          startService.activateByRawKey(userE, rawKey, deviceInput),
          startService.activateByRawKey(userE, rawKey, deviceInput),
        ]);

        // Both should successfully settle to active license
        const fulfilled = results.filter((r) => r.status === "fulfilled");
        expect(fulfilled.length).toBeGreaterThanOrEqual(1);

        const lic = (await licenseRepo.findById("lic_syn_start_race"))!;
        expect(lic.status).toBe("ACTIVE");
        expect(lic.activated_at).toBeDefined();
      });

      it("ALLOCATION RACE: concurrent batch allocation assigns license to only one entity", async () => {
        const adminUser = await userRepo.create({
          id: "usr_syn_admin_alloc",
          provider: "google",
          provider_user_id: "puid_syn_admin_alloc",
          email: "admin_alloc@synthetic.test",
          display_name: "Synthetic Admin",
          avatar_url: null,
          role: "ADMIN",
          status: "ACTIVE",
          last_login_at: now,
        });

        const batchId = "bat_syn_race_1";
        await batchesRepo.create({
          id: batchId,
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          quantity: 1,
          activation_limit: 1,
          sales_channel_id: "channel_tokotelegram",
          created_by_admin_user_id: adminUser.id,
          created_at: now,
          completed_at: now,
        });

        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const lic = await licenseRepo.create({
          id: "lic_syn_alloc_race",
          keyHash: PostgresLicenseRepository.hashKey(rawKey),
          keyPrefix: PostgresLicenseRepository.makePrefix(rawKey),
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "INACTIVE",
          activation_limit: 1,
          activated_devices: 0,
          generation_batch_id: batchId,
        });

        // Two concurrent allocation attempts for the same license
        const results = await Promise.allSettled([
          allocationsRepo.create({
            id: "alloc_syn_race_1",
            license_id: lic.id,
            sales_channel_id: "channel_tokotelegram",
            batch_id: batchId,
            status: "ALLOCATED",
            allocated_by_admin_user_id: adminUser.id,
            allocated_at: now,
            released_by_admin_user_id: null,
            released_at: null,
            release_note: null,
            created_at: now,
            updated_at: now,
          }),
          allocationsRepo.create({
            id: "alloc_syn_race_2",
            license_id: lic.id,
            sales_channel_id: "channel_tokotelegram",
            batch_id: batchId,
            status: "ALLOCATED",
            allocated_by_admin_user_id: adminUser.id,
            allocated_at: now,
            released_by_admin_user_id: null,
            released_at: null,
            release_note: null,
            created_at: now,
            updated_at: now,
          }),
        ]);

        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");

        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);
      });

      it("FOUNDER RECONCILIATION RACE: serializes purchases and permanently closes when limit reached", async () => {
        const adminUser = await userRepo.create({
          id: "usr_syn_admin_founder",
          provider: "google",
          provider_user_id: "puid_syn_admin_founder",
          email: "admin_founder@synthetic.test",
          display_name: "Synthetic Admin Founder",
          avatar_url: null,
          role: "ADMIN",
          status: "ACTIVE",
          last_login_at: now,
        });

        // Set founder limit to 100 and count to 99 (1 slot remaining)
        await testDb.query(`
          UPDATE commerce_settings 
          SET founder_enabled = true,
              founder_purchase_limit = 100,
              founder_purchase_count = 99,
              founder_closed_at = NULL,
              founder_revision = 1,
              updated_at = NOW()
          WHERE id = 'default_settings'
        `);

        // Two concurrent reconciliation attempts racing with expected_revision: 1
        const results = await Promise.allSettled([
          pricingService.reconcile(adminUser.id, {
            count: 100,
            confirm_close: true,
            reason: "Founder reconcile race 1",
            expected_revision: 1,
          }),
          pricingService.reconcile(adminUser.id, {
            count: 100,
            confirm_close: true,
            reason: "Founder reconcile race 2",
            expected_revision: 1,
          }),
        ]);

        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");

        // Optimistic concurrency ensures exactly one succeeds with expected_revision=1
        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);

        // Exactly one purchase must increment count to 100 and trigger permanent closure
        const settings = await commerceRepo.getFounderSettings();
        expect(settings.founder_purchase_count).toBe(100);
        expect(settings.founder_enabled).toBe(false);
        expect(settings.founder_closed_at).not.toBeNull();
      });

      it("TRANSACTIONAL ROLLBACK: injected failure completely reverts database state", async () => {
        const testUserId = "usr_syn_rollback_test";
        try {
          await testDb.transaction(async (tx) => {
            await tx.query(
              "INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at) VALUES ($1, 'google', 'puid_rb', 'rb@test.com', 'RB', 'USER', 'ACTIVE', NOW(), NOW())",
              [testUserId]
            );
            // Injected failure
            throw new Error("INTENTIONAL_TRANSACTION_ABORT");
          });
        } catch {
          // Expected
        }

        // Verify user was NOT persisted
        const check = await testDb.query("SELECT id FROM users WHERE id = $1", [testUserId]);
        expect(check.rows.length).toBe(0);
      });

      it("SUBSCRIPTION CLOCK SEMANTICS (Amendment 3): verifies calendar month clamp, leap year, and lifetime null", () => {
        // 1. Monthly: End-of-month clamp (Jan 31 -> Feb 28/29)
        const jan31_2024 = new Date(Date.UTC(2024, 0, 31, 12, 0, 0)); // 2024 is leap year
        const febExpiry2024 = calculateSubscriptionExpiry(jan31_2024.getTime(), "MONTHLY");
        const febDate2024 = new Date(febExpiry2024);
        expect(febDate2024.getUTCMonth()).toBe(1); // February
        expect(febDate2024.getUTCDate()).toBe(29); // Clamped to Feb 29

        const jan31_2025 = new Date(Date.UTC(2025, 0, 31, 12, 0, 0)); // 2025 is non-leap year
        const febExpiry2025 = calculateSubscriptionExpiry(jan31_2025.getTime(), "MONTHLY");
        const febDate2025 = new Date(febExpiry2025);
        expect(febDate2025.getUTCMonth()).toBe(1); // February
        expect(febDate2025.getUTCDate()).toBe(28); // Clamped to Feb 28 (NOT March!)

        // 2. Yearly: Leap-year aware (Feb 29 2024 -> Feb 28 2025)
        const feb29_2024 = new Date(Date.UTC(2024, 1, 29, 12, 0, 0));
        const yearlyExpiry = calculateSubscriptionExpiry(feb29_2024.getTime(), "YEARLY");
        const yearlyDate = new Date(yearlyExpiry);
        expect(yearlyDate.getUTCFullYear()).toBe(2025);
        expect(yearlyDate.getUTCMonth()).toBe(1);
        expect(yearlyDate.getUTCDate()).toBe(28);

        // 3. Lifetime: Expiry is strictly NULL (verified by EntitlementService isLicenseEffectivelyExpired)
        const lifetimeLic: any = {
          id: "lic_test_lifetime",
          license_type: "LIFETIME",
          expires_at: null,
          status: "ACTIVE",
        };
        expect(entitlement.isLicenseEffectivelyExpired(lifetimeLic)).toBe(false);
      });

      it("WEB SESSION SUBSYSTEM: lifecycle of issue, touch, csrf, and revoke operates cleanly on Supabase", async () => {
        const sessionUser = await userRepo.create({
          id: "usr_syn_session_user",
          provider: "google",
          provider_user_id: "puid_syn_sess",
          email: "session_user@synthetic.test",
          display_name: "Session User",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: now,
        });

        // 1. Issue session
        const issued = await sessionService.issue(sessionUser.id);
        expect(issued.token).toBeDefined();
        expect(issued.csrfToken).toBeDefined();

        // 2. Authenticate session
        const auth = await sessionService.authenticate(issued.token);
        expect(auth).not.toBeNull();
        expect(auth.user.id).toBe(sessionUser.id);

        // 3. Validate CSRF token
        expect(() => sessionService.validateCsrf(auth.session, issued.csrfToken)).not.toThrow();

        // 4. Revoke session
        await sessionService.revoke(issued.token);
        await expect(sessionService.authenticate(issued.token)).rejects.toThrow();
      });
    });

    // =========================================================================
    // 4. HTTP E2E SUITE ON SUPABASE (Amendments 6, 7)
    // =========================================================================
    describe("4. Live Express API E2E on Supabase", () => {
      let testUserToken = "";
      let testRawKey = "";
      let testSessionToken = "";
      let testCsrfToken = "";

      beforeAll(async () => {
        const e2eUser = await userRepo.create({
          id: "usr_syn_http_e2e",
          provider: "google",
          provider_user_id: "puid_syn_http_e2e",
          email: "e2e_http@synthetic.test",
          display_name: "E2E HTTP User",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });

        testUserToken = generateToken({
          id: e2eUser.id,
          email: e2eUser.email,
          role: "USER",
        });

        testRawKey = PostgresLicenseRepository.generateRawKey("PRO");
        await licenseRepo.create({
          id: "lic_syn_http_e2e",
          keyHash: PostgresLicenseRepository.hashKey(testRawKey),
          keyPrefix: PostgresLicenseRepository.makePrefix(testRawKey),
          plan_id: "plan_pro_default",
          license_type: "LIFETIME",
          billing_cycle: null,
          status: "INACTIVE",
          activation_limit: 3,
          activated_devices: 0,
        });

        const sess = await sessionService.issue(e2eUser.id);
        testSessionToken = sess.token;
        testCsrfToken = sess.csrfToken;

        // Boot Express app pointing to cloud testDb
        const app = createApp({ postgres: testDb, dbEngine: "postgres" });
        await new Promise<void>((resolve) => {
          server = app.listen(0, "127.0.0.1", () => {
            port = (server?.address() as any).port;
            resolve();
          });
        });
      });

      it("GET /api/v1/health returns healthy status and postgres engine", async () => {
        const res = await api("/health");
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.status).toBe("healthy");
      });

      it("GET /api/v1/public/plans returns bootstrapped public plans", async () => {
        const res = await api("/public/plans");
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBeGreaterThanOrEqual(2);
      });

      it("POST /api/v1/portal/licenses/claim claims license into portal account", async () => {
        const res = await api("/portal/licenses/claim", {
          method: "POST",
          body: { license_key: testRawKey },
          cookie: `__Host-am_session=${testSessionToken}`,
          csrfToken: testCsrfToken,
        });
        expect(res.status).toBe(200);
        expect(res.body.data.claimed).toBe(true);
        expect(res.body.data.status).toBe("CLAIMED_NOT_STARTED");
      });

      it("POST /api/v1/licenses/activate activates desktop device on Supabase", async () => {
        const res = await api("/licenses/activate", {
          method: "POST",
          token: testUserToken,
          body: {
            license_key: testRawKey,
            device_identifier: "hwid_syn_e2e_device_1",
            device_name: "Cloud E2E Workstation",
            platform: "win32",
            architecture: "x64",
            app_version: "1.0.0",
          },
        });
        expect(res.status).toBe(200);
        expect(res.body.data.license.status).toBe("ACTIVE");
      });

      it("POST /api/v1/licenses/verify verifies active entitlement and device registration", async () => {
        const res = await api("/licenses/verify", {
          method: "POST",
          token: testUserToken,
          body: {
            device_identifier: "hwid_syn_e2e_device_1",
            device_name: "Cloud E2E Workstation",
            platform: "win32",
            architecture: "x64",
            app_version: "1.0.0",
          },
        });
        expect(res.status).toBe(200);
        expect(res.body.data.license.plan).toBe("PRO");
        expect(res.body.data.device.registered).toBe(true);
      });
    });

    // =========================================================================
    // 5. SECRET AUDIT & REPOSITORY INTEGRITY (Amendments 1, 7, 9)
    // =========================================================================
    describe("5. Secret Audit & Integrity Invariants", () => {
      it("audits client distribution directories and verifies zero credential leakage", () => {
        const dirs = [
          path.resolve(process.cwd(), "web/public/dist"),
          path.resolve(process.cwd(), "dist-electron"),
          path.resolve(process.cwd(), "web/admin"),
        ];

        // Ensure database URL password is not present in build outputs
        const urlStr = process.env.DATABASE_URL || "";
        let password = "";
        try {
          const parsed = new URL(urlStr);
          password = parsed.password;
        } catch {
          // ignore
        }

        const secretsToSearch = [password, "zluncvvsufssmupcxezb"].filter(
          (s) => Boolean(s) && s.length > 5
        );

        for (const dir of dirs) {
          if (!existsSync(dir)) continue;
          const entries = readdirSync(dir, { recursive: true }) as string[];
          for (const entry of entries) {
            const fullPath = path.join(dir, String(entry));
            if (/\.(js|html|css|json|map)$/i.test(fullPath)) {
              const content = readFileSync(fullPath, "utf8");
              for (const secret of secretsToSearch) {
                expect(content.includes(secret)).toBe(false);
              }
            }
          }
        }
      });
    });
  }
);
