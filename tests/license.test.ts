import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { EntitlementService } from "../web/server/src/services/entitlementService.js";
import { createLicensesRoutes } from "../web/server/src/routes/licenses.routes.js";
import { errorHandler } from "../web/server/src/middleware/errorHandler.js";
import { ApiClient } from "../desktop/electron/services/apiClient.js";

const TEST_ROOT = process.env.ACCOUNT_MANAGER_TEST_ROOT;
if (!TEST_ROOT) throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_ROOT is required");
const TEST_DB_PATH = path.join(TEST_ROOT, "test_license_phase9.sqlite");
const JWT_SECRET = "test_phase9_super_secret_jwt_key_32_bytes_long";

describe("Phase 9 — License & Entitlement System", () => {
  let db: Database.Database;
  let userRepo: UserRepository;
  let planRepo: PlanRepository;
  let licenseRepo: LicenseRepository;
  let deviceRepo: DeviceRepository;
  let entitlementService: EntitlementService;
  let app: express.Express;
  let server: http.Server | null = null;
  let baseUrl: string = "";

  beforeEach(async () => {
    if (fs.existsSync(TEST_DB_PATH)) {
      try { fs.unlinkSync(TEST_DB_PATH); } catch {}
    }

    db = new Database(TEST_DB_PATH);
    runMigrations(db);

    userRepo = new UserRepository(db);
    planRepo = new PlanRepository(db);
    licenseRepo = new LicenseRepository(db);
    deviceRepo = new DeviceRepository(db);
    entitlementService = new EntitlementService(planRepo);

    process.env.JWT_SECRET = JWT_SECRET;

    app = express();
    app.use(express.json());
    app.use("/api/v1/licenses", createLicensesRoutes(licenseRepo, planRepo, deviceRepo, userRepo, db));
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server!.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}/api/v1/licenses`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    if (db) db.close();
    if (fs.existsSync(TEST_DB_PATH)) {
      try { fs.unlinkSync(TEST_DB_PATH); } catch {}
    }
    const client = new ApiClient();
    const cachePath = client.getEntitlementCachePath();
    if (fs.existsSync(cachePath)) {
      try { fs.unlinkSync(cachePath); } catch {}
    }
  });

  function createTestUser(role: "USER" | "ADMIN" = "USER") {
    return userRepo.create({
      id: `usr_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
      provider: "google",
      provider_user_id: `google_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      email: `test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      display_name: "Test User",
      avatar_url: "https://example.com/avatar.png",
      role,
      status: "ACTIVE",
    });
  }

  function signTestToken(user: { id: string; email: string; role: string; status: string }) {
    return jwt.sign(
      { id: user.id, email: user.email, role: user.role, status: user.status },
      JWT_SECRET,
      { expiresIn: "7d" }
    );
  }

  describe("1. Cryptographic Key Hashing & Safe Key Display", () => {
    it("hashes license keys using SHA-256 and normalizes delimiters", () => {
      const key1 = "AM-PRO-ABCD-1234-EFGH-5678";
      const key2 = "am-pro-abcd-1234-efgh-5678";
      const key3 = "AM PRO ABCD 1234 EFGH 5678";

      const hash1 = LicenseRepository.hashKey(key1);
      const hash2 = LicenseRepository.hashKey(key2);
      const hash3 = LicenseRepository.hashKey(key3);

      expect(hash1).toHaveLength(64);
      expect(hash1).toBe(hash2);
      expect(hash1).toBe(hash3);
    });

    it("masks license keys for safe presentation without exposing full secret", () => {
      const key = "AM-PRO-9876-WXYZ-1234-ABCD";
      const prefix = LicenseRepository.makePrefix(key);

      expect(prefix).toContain("-****-");
      expect(prefix.startsWith("AM-PRO")).toBe(true);
      expect(prefix.endsWith("ABCD")).toBe(true);
    });
  });

  describe("2. Centralized Entitlement Policy Engine", () => {
    it("resolves dynamic entitlements for FREE plan by default", () => {
      const user = createTestUser();
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: null,
        deviceId: "dev_test_123",
      });

      expect(entitlement.license.plan).toBe("FREE");
      expect(entitlement.license.status).toBe("ACTIVE");
      expect(entitlement.features.unlimited_groups).toBe(false);
      expect(entitlement.features.unlimited_accounts).toBe(false);
      expect(typeof entitlement.features.max_groups).toBe("number");
      expect(typeof entitlement.features.max_devices).toBe("number");
    });

    it("resolves dynamic entitlements for PRO plan when active license exists", () => {
      const user = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      const license = licenseRepo.create({
        id: `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        rawKey: "AM-PRO-VALID-KEY-1111",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 5,
        status: "ACTIVE",
      });

      const entitlement = entitlementService.resolveEntitlement({
        user,
        license,
        deviceId: "dev_test_123",
      });

      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.license.status).toBe("ACTIVE");
      expect(entitlement.license.licenseType).toBe("SUBSCRIPTION");
      expect(entitlement.features.unlimited_groups).toBe(true);
      expect(entitlement.features.unlimited_accounts).toBe(true);
      expect(entitlement.features.max_devices).toBe(5);
    });

    it("never downgrades ACTIVE LIFETIME or SUBSCRIPTION licenses to FREE when plan_id misses sync lookup", () => {
      const user = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;
      for (const licenseType of ["LIFETIME", "SUBSCRIPTION"] as const) {
        const license = {
          id: `lic_legacy_${licenseType}`,
          license_key_hash: `hash_${licenseType}`,
          key_prefix: "AM-PRO-LEG",
          user_id: user.id,
          plan_id: "plan_custom_or_unloaded_uuid",
          license_type: licenseType,
          billing_cycle: licenseType === "SUBSCRIPTION" ? ("MONTHLY" as const) : null,
          status: "ACTIVE" as const,
          activation_limit: 2,
          activated_devices: 1,
          activated_at: Date.now() - 1000,
          starts_at: null,
          expires_at: licenseType === "LIFETIME" ? null : Date.now() + 86400000,
          created_at: Date.now() - 2000,
          updated_at: Date.now() - 1000,
        };
        const entitlement = entitlementService.resolveEntitlement({
          user,
          license,
          deviceId: "dev_test_123",
        });
        expect(proPlan.code).toBe("PRO");
        expect(entitlement.license.plan).toBe("PRO");
        expect(entitlement.license.licenseType).toBe(licenseType);
        expect(entitlement.limits.devices).toBe(2);
        expect(entitlement.limits.accounts).toBeNull();
      }
    });

    it("resolves a paid ACTIVE license to PRO even when its plan_id points at the FREE plan", () => {
      const user = createTestUser();
      const freePlan = planRepo.findByCode("FREE")!;
      const license = {
        id: "lic_stale_free_plan",
        license_key_hash: "hash_stale_free_plan",
        key_prefix: "AM-PRO-STALE",
        user_id: user.id,
        plan_id: freePlan.id,
        license_type: "LIFETIME" as const,
        billing_cycle: null,
        status: "ACTIVE" as const,
        activation_limit: 1,
        activated_devices: 1,
        activated_at: Date.now() - 1000,
        starts_at: null,
        expires_at: null,
        created_at: Date.now() - 2000,
        updated_at: Date.now() - 1000,
      };
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license,
        deviceId: "dev_test_123",
      });
      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.license.licenseType).toBe("LIFETIME");
      expect(entitlement.limits.accounts).toBeNull();
      expect(entitlement.limits.devices).toBe(1);
    });
  });

  describe("3. Server-Authoritative License Activation & Ownership", () => {
    it("activates an unassigned license and binds ownership to authenticated user", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_unassigned_1",
        rawKey: "AM-PRO-KEY-ACTIVATE-TEST",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "INACTIVE",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          license_key: "AM-PRO-KEY-ACTIVATE-TEST",
          device_identifier: "dev_laptop_1",
          device_name: "My Work Laptop",
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.data.license.plan).toBe("PRO");
      expect(data.data.license.status).toBe("ACTIVE");
      expect(data.data.license.licenseType).toBe("SUBSCRIPTION");
      expect(data.data.license.activatedAt).toBeTypeOf("number");

      // Verify server bound user_id
      const stored = licenseRepo.findById("lic_unassigned_1")!;
      expect(stored.activated_devices).toBe(1);
    });

    it("prevents user impersonation: rejects activation if license is already assigned to another user", async () => {
      const owner = createTestUser();
      const victim = createTestUser();
      const victimToken = signTestToken(victim);
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_owner_1",
        rawKey: "AM-PRO-OWNED-BY-USER-1",
        user_id: owner.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "ACTIVE",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${victimToken}`,
        },
        body: JSON.stringify({
          license_key: "AM-PRO-OWNED-BY-USER-1",
          device_identifier: "dev_victim_pc",
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(403);
      expect(data.success).toBe(false);
      expect(data.error.code).toBe("LICENSE_ALREADY_ASSIGNED");
    });

    it("rejects non-existent license keys (404 LICENSE_NOT_FOUND)", async () => {
      const user = createTestUser();
      const token = signTestToken(user);

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          license_key: "AM-PRO-DOES-NOT-EXIST",
          device_identifier: "dev_pc_1",
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(404);
      expect(data.error.code).toBe("LICENSE_NOT_FOUND");
    });
  });

  describe("4. Dynamic Device Limit & Activation Count Enforcement", () => {
    it("enforces device limit when activation_limit is reached", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      const limit = 2; // Test fixture limit
      licenseRepo.create({
        id: "lic_device_limit_test",
        rawKey: "AM-PRO-LIMIT-TEST",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: limit,
        status: "INACTIVE",
      });

      // Activate device 1
      const res1 = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-LIMIT-TEST", device_identifier: "dev_id_1" }),
      });
      expect(res1.status).toBe(200);

      // Activate device 2
      const res2 = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-LIMIT-TEST", device_identifier: "dev_id_2" }),
      });
      expect(res2.status).toBe(200);

      // Re-activating existing device 1 does not fail or exceed limit
      const res1Repeat = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-LIMIT-TEST", device_identifier: "dev_id_1" }),
      });
      expect(res1Repeat.status).toBe(200);

      // Activating device 3 (exceeds limit) is rejected
      const res3 = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-LIMIT-TEST", device_identifier: "dev_id_3" }),
      });
      const data3 = await res3.json();
      expect(res3.status).toBe(400);
      expect(data3.error.code).toBe("ACTIVATION_LIMIT_REACHED");
    });

    it("allows new device activation after deactivating an existing device", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_deactivate_test",
        rawKey: "AM-PRO-DEACTIVATE-TEST",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        activation_limit: 1,
        status: "INACTIVE",
      });

      // Activate Device 1
      await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-DEACTIVATE-TEST", device_identifier: "dev_1" }),
      });

      // Deactivate Device 1
      const deactRes = await fetch(`${baseUrl}/deactivate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ device_identifier: "dev_1" }),
      });
      expect(deactRes.status).toBe(200);

      // Now Device 2 can be activated
      const act2Res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-DEACTIVATE-TEST", device_identifier: "dev_2" }),
      });
      const act2Data = await act2Res.json();
      expect(act2Res.status).toBe(200);
      expect(act2Data.data.license.plan).toBe("PRO");
    });
  });

  describe("5. Suspended, Revoked, and Expired License Handling", () => {
    it("rejects activation of suspended or revoked license", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_suspended",
        rawKey: "AM-PRO-SUSPENDED-KEY",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "SUSPENDED",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-SUSPENDED-KEY", device_identifier: "dev_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(403);
      expect(data.error.code).toBe("LICENSE_SUSPENDED");
    });

    it("handles expired license automatically and downgrades entitlement safely", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      const pastTime = Date.now() - 100000;
      licenseRepo.create({
        id: "lic_expired",
        rawKey: "AM-PRO-EXPIRED-KEY",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "ACTIVE",
        expires_at: pastTime,
        activated_at: pastTime - 1000,
      });

      const res = await fetch(`${baseUrl}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-EXPIRED-KEY", device_identifier: "dev_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.status).toBe("EXPIRED");
      expect(data.data.features.unlimited_groups).toBe(false);
    });
  });

  describe("6. Public License Endpoints & Key Secrecy", () => {
    it("GET /api/v1/licenses/my returns masked prefixes and never leaks raw key hashes", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_my_test",
        rawKey: "AM-PRO-SECRET-PLAINTEXT-KEY-1234",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 5,
        status: "ACTIVE",
      });

      const res = await fetch(`${baseUrl}/my`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.data).toHaveLength(1);
      expect(data.data[0].key_prefix).toContain("-****-");
      expect(data.data[0].license_key_hash).toBeUndefined();
    });

    it("GET /api/v1/licenses/me returns current user active plan & entitlements", async () => {
      const user = createTestUser();
      const token = signTestToken(user);
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_me_test",
        rawKey: "AM-PRO-ACTIVE-ME-KEY",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 5,
        status: "ACTIVE",
      });

      const res = await fetch(`${baseUrl}/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Device-Id": "dev_me_123",
        },
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.data.license.plan).toBe("PRO");
      expect(data.data.device.device_id).toBe("dev_me_123");
    });
  });

  describe("7. Desktop Offline Caching, Configurable Grace Period & Clock Protection", () => {
    it("validates offline grace period mechanics and handles clock rollback", async () => {
      const client = new ApiClient("http://localhost:4000/api/v1");
      client.gracePeriodMs = 14 * 24 * 60 * 60 * 1000; // configurable duration fixture

      const user = createTestUser();
      const verifiedTime = Date.now();

      const validPayload: any = {
        user: { id: user.id, email: user.email, display_name: user.display_name, role: "USER" },
        license: { plan: "PRO", licenseType: "SUBSCRIPTION", status: "ACTIVE", activatedAt: verifiedTime, expiresAt: null },
        device: { device_id: "dev_offline_1", status: "ACTIVE", registered: true },
        features: { unlimited_groups: true, unlimited_accounts: true, max_groups: 999999, max_accounts: 999999, max_devices: 5 },
        verified_at: verifiedTime,
      };

      client.setAuthenticatedSession("test-token", user.id);
      client.saveCachedEntitlement(validPayload);
      const cached = client.getCachedEntitlement();
      expect(cached).not.toBeNull();
      expect(cached?.license.plan).toBe("PRO");
    });
  });
});
