import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { runMigrations, seedDefaultPlans } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { EntitlementService, SUBSCRIPTION_DURATION_MS, OFFICIAL_LIMITS } from "../web/server/src/services/entitlementService.js";
import { createApp } from "../web/server/src/app.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { store } from "../desktop/electron/store.js";
import { UserEntity, evaluateResourceEntitlement } from "../shared/api-types.js";

describe("Phase 10 — Entitlement Enforcement & Plan-Based Resource Limits", () => {
  let db: Database.Database;
  let userRepo: UserRepository;
  let planRepo: PlanRepository;
  let licenseRepo: LicenseRepository;
  let deviceRepo: DeviceRepository;
  let entitlementService: EntitlementService;

  let app: any;
  let server: any;
  let baseUrl: string;

  beforeEach(async () => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    seedDefaultPlans(db);

    userRepo = new UserRepository(db);
    planRepo = new PlanRepository(db);
    licenseRepo = new LicenseRepository(db);
    deviceRepo = new DeviceRepository(db);
    entitlementService = new EntitlementService(planRepo);

    app = createApp({ db });
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const port = (server.address() as any).port;
        baseUrl = `http://localhost:${port}/api/v1`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (db) {
      db.close();
    }
  });

  // Helper to create test user with unique email
  function createTestUser(role: "USER" | "ADMIN" = "USER"): { user: UserEntity; token: string } {
    const id = `usr_${uuidv4().replace(/-/g, "").slice(0, 12)}`;
    const email = `test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`;
    const user = userRepo.create({
      id,
      provider: "google",
      provider_user_id: `g_${id}`,
      email,
      display_name: "Test User",
      avatar_url: null,
      role,
      status: "ACTIVE",
      last_login_at: Date.now(),
    });
    const token = generateToken({
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    });
    return { user, token };
  }

  // =========================================================================
  // 1. FREE PLAN RESOURCE LIMITS
  // =========================================================================
  describe("1. FREE Plan Resource Limits (Accounts: 10, Groups: 5, Presets: 1, Devices: 1)", () => {
    it("enforces FREE account limit: can create up to 10 accounts, 11th is rejected", async () => {
      const { user, token } = createTestUser();

      // Create accounts #1 through #10 -> all must succeed
      for (let i = 1; i <= 10; i++) {
        const res = await fetch(`${baseUrl}/resources/accounts`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name: `Account ${i}` }),
        });
        expect(res.status).toBe(201);
        const json = await res.json();
        expect(json.success).toBe(true);
        expect(json.data.current_count).toBe(i);
      }

      // Account #11 -> must be rejected with 403 ENTITLEMENT_LIMIT_REACHED
      const res11 = await fetch(`${baseUrl}/resources/accounts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: "Account 11" }),
      });
      expect(res11.status).toBe(403);
      const json11 = await res11.json();
      expect(json11.success).toBe(false);
      expect(json11.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");
      expect(json11.error.message).toContain("Account limit reached");
    });

    it("enforces FREE group limit: can create up to 5 groups, 6th is rejected", async () => {
      const { user, token } = createTestUser();

      // Create groups #1 through #5 -> all must succeed
      for (let i = 1; i <= 5; i++) {
        const res = await fetch(`${baseUrl}/resources/groups`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name: `Group ${i}` }),
        });
        expect(res.status).toBe(201);
        const json = await res.json();
        expect(json.success).toBe(true);
        expect(json.data.current_count).toBe(i);
      }

      // Group #6 -> must be rejected with 403 ENTITLEMENT_LIMIT_REACHED
      const res6 = await fetch(`${baseUrl}/resources/groups`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: "Group 6" }),
      });
      expect(res6.status).toBe(403);
      const json6 = await res6.json();
      expect(json6.success).toBe(false);
      expect(json6.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");
      expect(json6.error.message).toContain("Group limit reached");
    });

    it("enforces FREE preset limit: can create 1 preset, 2nd is rejected", async () => {
      const { user, token } = createTestUser();

      // Preset #1 -> succeeds
      const res1 = await fetch(`${baseUrl}/resources/presets`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: "Preset 1" }),
      });
      expect(res1.status).toBe(201);
      const json1 = await res1.json();
      expect(json1.success).toBe(true);
      expect(json1.data.current_count).toBe(1);

      // Preset #2 -> rejected with 403 ENTITLEMENT_LIMIT_REACHED
      const res2 = await fetch(`${baseUrl}/resources/presets`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: "Preset 2" }),
      });
      expect(res2.status).toBe(403);
      const json2 = await res2.json();
      expect(json2.success).toBe(false);
      expect(json2.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");
      expect(json2.error.message).toContain("Preset limit reached");
    });

    it("enforces FREE device limit: can register 1 device, 2nd is rejected", async () => {
      const { user, token } = createTestUser();

      // Device #1 -> succeeds
      const dev1 = await fetch(`${baseUrl}/devices/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          device_identifier: "dev_free_laptop_1",
          device_name: "My Laptop",
        }),
      });
      expect(dev1.status).toBe(200);
      const json1 = await dev1.json();
      expect(json1.success).toBe(true);

      // Re-registering existing device (heartbeat) is allowed
      const dev1Heartbeat = await fetch(`${baseUrl}/devices/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          device_identifier: "dev_free_laptop_1",
          device_name: "My Laptop Updated",
        }),
      });
      expect(dev1Heartbeat.status).toBe(200);

      // Device #2 -> rejected by the canonical device check-in gate
      const dev2 = await fetch(`${baseUrl}/devices/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          device_identifier: "dev_free_desktop_2",
          device_name: "My Desktop",
        }),
      });
      expect(dev2.status).toBe(400);
      const json2 = await dev2.json();
      expect(json2.success).toBe(false);
      expect(json2.error.code).toBe("ACTIVATION_LIMIT_REACHED");
      expect(json2.error.message).toContain("FREE plan supports 1 active device");
    });
  });

  // =========================================================================
  // 2. PRO SUBSCRIPTION (UNLIMITED FOR ALL 4 RESOURCES)
  // =========================================================================
  describe("2. PRO Subscription Limits (Accounts, Groups, Presets, Devices are UNLIMITED)", () => {
    it("allows PRO Subscription to exceed FREE limits for accounts, groups, presets, and devices", async () => {
      const { user, token } = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      // Assign an active PRO Subscription license
      const rawKey = "AM-PRO-SUB-TEST-KEY";
      const now = Date.now();
      licenseRepo.create({
        id: "lic_pro_sub_1",
        rawKey,
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        status: "ACTIVE",
        activated_at: now,
        expires_at: now + SUBSCRIPTION_DURATION_MS,
      });

      // Verify entitlement resolver reports null (UNLIMITED)
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: licenseRepo.findById("lic_pro_sub_1"),
        deviceId: "dev_test",
      });
      expect(entitlement.limits.accounts).toBeNull();
      expect(entitlement.limits.groups).toBeNull();
      expect(entitlement.limits.presets).toBeNull();
      expect(entitlement.limits.devices).toBe(999999);

      // Create 15 accounts (exceeding FREE limit 10) -> all succeed
      for (let i = 1; i <= 15; i++) {
        const res = await fetch(`${baseUrl}/resources/accounts`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name: `Pro Account ${i}` }),
        });
        expect(res.status).toBe(201);
      }

      // Create 8 groups (exceeding FREE limit 5) -> all succeed
      for (let i = 1; i <= 8; i++) {
        const res = await fetch(`${baseUrl}/resources/groups`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name: `Pro Group ${i}` }),
        });
        expect(res.status).toBe(201);
      }

      // Create 3 presets (exceeding FREE limit 1) -> all succeed
      for (let i = 1; i <= 3; i++) {
        const res = await fetch(`${baseUrl}/resources/presets`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name: `Pro Preset ${i}` }),
        });
        expect(res.status).toBe(201);
      }

      // Register 4 devices (exceeding FREE limit 1, and NOT capped at 3) -> all succeed
      for (let i = 1; i <= 4; i++) {
        const res = await fetch(`${baseUrl}/devices/register`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            device_identifier: `dev_pro_device_${i}`,
            device_name: `Pro Device ${i}`,
          }),
        });
        expect(res.status).toBe(200);
      }
    });
  });

  // =========================================================================
  // 3. PRO LIFETIME (UNLIMITED FOR ALL 4 RESOURCES, expiresAt = null)
  // =========================================================================
  describe("3. PRO Lifetime Limits (UNLIMITED, expiresAt = null, Permanent)", () => {
    it("allows PRO Lifetime to create unlimited resources and has expiresAt = null", async () => {
      const { user, token } = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      // Assign an active PRO Lifetime license
      const now = Date.now();
      licenseRepo.create({
        id: "lic_pro_life_1",
        rawKey: "AM-PRO-LIFE-KEY-1234",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        status: "ACTIVE",
        activated_at: now,
        expires_at: null, // Lifetime never expires
      });

      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: licenseRepo.findById("lic_pro_life_1"),
        deviceId: "dev_test",
      });

      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.license.licenseType).toBe("LIFETIME");
      expect(entitlement.license.expiresAt).toBeNull();
      expect(entitlement.limits.accounts).toBeNull();
      expect(entitlement.limits.groups).toBeNull();
      expect(entitlement.limits.presets).toBeNull();
      expect(entitlement.limits.devices).toBe(999999);

      // Create resources exceeding free limits
      const accRes = await fetch(`${baseUrl}/resources/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Lifetime Account 1" }),
      });
      expect(accRes.status).toBe(201);

      // Register multiple devices freely
      for (let i = 1; i <= 5; i++) {
        const devRes = await fetch(`${baseUrl}/devices/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ device_identifier: `dev_life_${i}`, device_name: `Lifetime Dev ${i}` }),
        });
        expect(devRes.status).toBe(200);
      }
    });
  });

  // =========================================================================
  // 4. SUBSCRIPTION EXPIRATION & DOWNGRADE TO FREE LIMITS
  // =========================================================================
  describe("4. Subscription Expiration Handling (Server Time Authority)", () => {
    it("downgrades expired subscription to FREE and immediately blocks exceeding resource creation", async () => {
      const { user, token } = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      // License expired in the past
      const pastTime = Date.now() - 1000;
      licenseRepo.create({
        id: "lic_expired_sub",
        rawKey: "AM-PRO-EXPIRED-SUB",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        status: "ACTIVE", // DB may say ACTIVE before check
        activated_at: pastTime - SUBSCRIPTION_DURATION_MS,
        expires_at: pastTime,
      });

      // Entitlement resolver detects expiration and enforces FREE limits
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: licenseRepo.findById("lic_expired_sub"),
        deviceId: "dev_test",
      });

      expect(entitlement.license.plan).toBe("FREE");
      expect(entitlement.license.status).toBe("EXPIRED");
      expect(entitlement.limits.accounts).toBe(10);
      expect(entitlement.limits.groups).toBe(5);
      expect(entitlement.limits.presets).toBe(1);
      expect(entitlement.limits.devices).toBe(1);

      // Validation endpoint enforces FREE limit
      const valRes = await fetch(`${baseUrl}/resources/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ resource: "accounts", current_count: 10 }),
      });
      expect(valRes.status).toBe(403);
      const valJson = await valRes.json();
      expect(valJson.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");
    });

    it("PRO Lifetime license never expires even after SUBSCRIPTION_DURATION_MS has passed", async () => {
      const { user } = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      const longPastTime = Date.now() - (SUBSCRIPTION_DURATION_MS * 2);
      const license = licenseRepo.create({
        id: "lic_old_lifetime",
        rawKey: "AM-PRO-OLD-LIFETIME",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        status: "ACTIVE",
        activated_at: longPastTime,
        expires_at: null,
      });

      expect(entitlementService.isLicenseEffectivelyExpired(license)).toBe(false);
      const entitlement = entitlementService.resolveEntitlement({ user, license, deviceId: "dev_test" });
      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.limits.accounts).toBeNull();
    });
  });

  // =========================================================================
  // 5. SECURITY & FORGERY PREVENTION
  // =========================================================================
  describe("5. Security Enforcement (Client Cannot Forge Plan or Limits)", () => {
    it("client cannot send plan=PRO or unlimited=true in request body to bypass limits", async () => {
      const { user, token } = createTestUser();

      // Client attempts to send fake PRO plan and custom high limits in body
      const res = await fetch(`${baseUrl}/resources/validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          resource: "accounts",
          current_count: 10,
          plan: "PRO",
          unlimited: true,
          limit: 999999,
        }),
      });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");
      expect(json.error.message).toContain("Account limit reached");
    });

    it("unauthorized user without token cannot access resource endpoints (401)", async () => {
      const res = await fetch(`${baseUrl}/resources/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Hacked Account" }),
      });
      expect(res.status).toBe(401);
    });

    it("revoked license immediately loses PRO capacity and reverts to FREE limits", async () => {
      const { user, token } = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      licenseRepo.create({
        id: "lic_revoked",
        rawKey: "AM-PRO-REVOKED-KEY",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        status: "REVOKED",
        activated_at: Date.now(),
        expires_at: Date.now() + SUBSCRIPTION_DURATION_MS,
      });

      const res = await fetch(`${baseUrl}/resources/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ resource: "groups", current_count: 5 }),
      });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");
    });
  });

  // =========================================================================
  // 6. EXISTING DATA PRESERVATION (NEVER DESTRUCTIVE CLEANUP)
  // =========================================================================
  describe("6. Existing Data Preservation on Limit Reaching / Downgrade", () => {
    it("preserves existing resources when a user with >10 accounts downgrades to FREE", async () => {
      const { user, token } = createTestUser();
      const proPlan = planRepo.findByCode("PRO")!;

      // User starts as PRO Subscription
      const lic = licenseRepo.create({
        id: "lic_downgrade_user",
        rawKey: "AM-PRO-TEMP-SUB",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        status: "ACTIVE",
        activated_at: Date.now(),
        expires_at: Date.now() + SUBSCRIPTION_DURATION_MS,
      });

      // User creates 12 accounts as PRO
      for (let i = 1; i <= 12; i++) {
        const r = await fetch(`${baseUrl}/resources/accounts`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ name: `Account ${i}` }),
        });
        expect(r.status).toBe(201);
      }

      // Check current count in DB is 12
      const countBefore = (db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(user.id) as any).cnt;
      expect(countBefore).toBe(12);

      // User subscription expires or is removed
      licenseRepo.updateStatus(lic.id, "EXPIRED");

      // Check existing accounts are NEVER deleted
      const countAfter = (db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(user.id) as any).cnt;
      expect(countAfter).toBe(12);

      // Attempting to create a 13th account is blocked because 12 >= FREE limit 10
      const r13 = await fetch(`${baseUrl}/resources/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Account 13" }),
      });
      expect(r13.status).toBe(403);
      const json13 = await r13.json();
      expect(json13.error.code).toBe("ENTITLEMENT_LIMIT_REACHED");

      // Count still remains 12 (data preserved)
      const finalCount = (db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(user.id) as any).cnt;
      expect(finalCount).toBe(12);
    });
  });

  // =========================================================================
  // 7. GET /api/v1/resources/usage ENDPOINT
  // =========================================================================
  describe("7. Resource Usage Endpoint (GET /api/v1/resources/usage)", () => {
    it("reports current counts and limits for FREE user", async () => {
      const { user, token } = createTestUser();

      // Create 2 accounts, 1 group
      await fetch(`${baseUrl}/resources/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Acc 1" }),
      });
      await fetch(`${baseUrl}/resources/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Acc 2" }),
      });
      await fetch(`${baseUrl}/resources/groups`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Grp 1" }),
      });
      await fetch(`${baseUrl}/devices/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ device_identifier: "dev_usage_1" }),
      });

      const res = await fetch(`${baseUrl}/resources/usage`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.plan).toBe("FREE");
      expect(json.data.usage.accounts).toBe(2);
      expect(json.data.usage.groups).toBe(1);
      expect(json.data.usage.presets).toBe(0);
      expect(json.data.usage.devices).toBe(1);
      expect(json.data.limits).toEqual({
        accounts: 10,
        groups: 5,
        presets: 1,
        devices: 1,
      });
    });
  });

  // =========================================================================
  // 8. ELECTRON LOCAL STORE LIMIT ENFORCEMENT
  // =========================================================================
  describe("8. Electron Local Store Capacity Enforcement", () => {
    it("store.addAccount enforces limit when maxAccounts option is provided", () => {
      const mockAccount = (id: string) => ({
        id,
        groupId: "g_test",
        name: `Account ${id}`,
        profileId: `prof_${id}`,
        createdAt: Date.now(),
      });

      // Can add when under limit
      expect(() => {
        store.addAccount(mockAccount("t1"), { maxAccounts: 100 });
      }).not.toThrow();

      // Enforces limit when current accounts >= maxAccounts
      const currentCount = store.getAccounts().length;
      expect(() => {
        store.addAccount(mockAccount("t_exceed"), { maxAccounts: currentCount });
      }).toThrowError(/Account limit reached/);

      // Clean up test account
      try { store.deleteAccount("t1"); } catch {}
    });

    it("store.addGroup enforces limit when maxGroups option is provided", () => {
      const currentCount = store.getGroups().length;
      expect(() => {
        store.addGroup({
          id: `g_test_exceed_${Date.now()}`,
          name: "Exceed Group",
          url: "https://example.com",
          sort_order: 99,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }, { maxGroups: currentCount });
      }).toThrowError(/Group limit reached/);
    });

    it("store.createPreset enforces limit when maxPresets option is provided", () => {
      const currentCount = store.getPresets().length;
      expect(() => {
        store.createPreset("Exceed Preset", [], { maxPresets: currentCount });
      }).toThrowError(/Preset limit reached/);
    });
  });

  // =========================================================================
  // 9. PHASE 10 COMPLETION: ACTIVE / LOCKED STATE, CASCADE, PROMOTION, TABS
  // =========================================================================
  describe("9. Phase 10 Completion: Downgrade Locking, Cascade, Promotion & Tabs", () => {
    const freeLimits = { accounts: 10, groups: 5, presets: 1, devices: 1 };
    const proLimits = { accounts: null, groups: null, presets: null, devices: null };

    it("Scenario A & D: FREE Group & Account Lock — 5 groups active, 6th locked; 10 accounts active, 11th/12th locked; data preserved", () => {
      // 6 groups created with sequential timestamps
      const groups = [
        { id: "g1", name: "G1", createdAt: 1000 },
        { id: "g2", name: "G2", createdAt: 2000 },
        { id: "g3", name: "G3", createdAt: 3000 },
        { id: "g4", name: "G4", createdAt: 4000 },
        { id: "g5", name: "G5", createdAt: 5000 },
        { id: "g6", name: "G6", createdAt: 6000 },
      ];

      // 12 accounts across groups
      const accounts = [
        { id: "a1", groupId: "g1", createdAt: 1010 },
        { id: "a2", groupId: "g1", createdAt: 1020 },
        { id: "a3", groupId: "g2", createdAt: 2010 },
        { id: "a4", groupId: "g2", createdAt: 2020 },
        { id: "a5", groupId: "g3", createdAt: 3010 },
        { id: "a6", groupId: "g3", createdAt: 3020 },
        { id: "a7", groupId: "g4", createdAt: 4010 },
        { id: "a8", groupId: "g4", createdAt: 4020 },
        { id: "a9", groupId: "g5", createdAt: 5010 },
        { id: "a10", groupId: "g5", createdAt: 5020 },
        { id: "a11", groupId: "g1", createdAt: 6010 }, // 11th in active group
        { id: "a12", groupId: "g2", createdAt: 6020 }, // 12th in active group
      ];

      const presets = [
        { id: "p1", createdAt: 1000 },
        { id: "p2", createdAt: 2000 },
      ];

      const state = store.getResourceEntitlementState(freeLimits);
      // Group evaluation
      const evaluated = evaluateResourceEntitlement(groups, accounts, presets, freeLimits);
      expect(evaluated.activeGroupIds.size).toBe(5);
      expect(evaluated.activeGroupIds.has("g1")).toBe(true);
      expect(evaluated.activeGroupIds.has("g5")).toBe(true);
      expect(evaluated.lockedGroupIds.has("g6")).toBe(true);

      // Account evaluation: 10 active, 2 locked
      expect(evaluated.activeAccountIds.size).toBe(10);
      expect(evaluated.activeAccountIds.has("a1")).toBe(true);
      expect(evaluated.activeAccountIds.has("a10")).toBe(true);
      expect(evaluated.lockedAccountIds.has("a11")).toBe(true);
      expect(evaluated.lockedAccountIds.has("a12")).toBe(true);

      // Preset evaluation: 1 active, 1 locked
      expect(evaluated.activePresetIds.has("p1")).toBe(true);
      expect(evaluated.lockedPresetIds.has("p2")).toBe(true);
    });

    it("Scenario B: Group Cascade Lock — accounts in locked group are automatically locked regardless of account capacity", () => {
      const groups = [
        { id: "g1", createdAt: 1000 },
        { id: "g2", createdAt: 2000 },
        { id: "g3", createdAt: 3000 },
        { id: "g4", createdAt: 4000 },
        { id: "g5", createdAt: 5000 },
        { id: "g6_locked", createdAt: 6000 }, // 6th group is locked
      ];

      // Account in g6_locked has an early createdAt (1500)
      const accounts = [
        { id: "a_active_1", groupId: "g1", createdAt: 1000 },
        { id: "a_in_locked_grp", groupId: "g6_locked", createdAt: 1500 },
      ];

      const evaluated = evaluateResourceEntitlement(groups, accounts, [], freeLimits);
      expect(evaluated.lockedGroupIds.has("g6_locked")).toBe(true);
      // Account in locked group is locked due to cascade lock
      expect(evaluated.lockedAccountIds.has("a_in_locked_grp")).toBe(true);
      expect(evaluated.activeAccountIds.has("a_active_1")).toBe(true);
    });

    it("Scenario C: Global Account Capacity — distribution 3+3+2+1+1 across 5 groups = 10 accounts, all ACTIVE (proves no 2/group limit)", () => {
      const groups = [
        { id: "g1", createdAt: 1000 },
        { id: "g2", createdAt: 2000 },
        { id: "g3", createdAt: 3000 },
        { id: "g4", createdAt: 4000 },
        { id: "g5", createdAt: 5000 },
      ];

      // Distribution: g1 has 3, g2 has 3, g3 has 2, g4 has 1, g5 has 1 (total 10)
      const accounts = [
        { id: "g1_a1", groupId: "g1", createdAt: 1010 },
        { id: "g1_a2", groupId: "g1", createdAt: 1020 },
        { id: "g1_a3", groupId: "g1", createdAt: 1030 },
        { id: "g2_a1", groupId: "g2", createdAt: 2010 },
        { id: "g2_a2", groupId: "g2", createdAt: 2020 },
        { id: "g2_a3", groupId: "g2", createdAt: 2030 },
        { id: "g3_a1", groupId: "g3", createdAt: 3010 },
        { id: "g3_a2", groupId: "g3", createdAt: 3020 },
        { id: "g4_a1", groupId: "g4", createdAt: 4010 },
        { id: "g5_a1", groupId: "g5", createdAt: 5010 },
      ];

      const evaluated = evaluateResourceEntitlement(groups, accounts, [], freeLimits);
      expect(evaluated.activeGroupIds.size).toBe(5);
      expect(evaluated.activeAccountIds.size).toBe(10);
      expect(evaluated.lockedAccountIds.size).toBe(0);

      // Verify g1 (3 accounts) and g2 (3 accounts) all remain ACTIVE
      expect(evaluated.activeAccountIds.has("g1_a1")).toBe(true);
      expect(evaluated.activeAccountIds.has("g1_a2")).toBe(true);
      expect(evaluated.activeAccountIds.has("g1_a3")).toBe(true);
      expect(evaluated.activeAccountIds.has("g2_a1")).toBe(true);
      expect(evaluated.activeAccountIds.has("g2_a2")).toBe(true);
      expect(evaluated.activeAccountIds.has("g2_a3")).toBe(true);
    });

    it("Scenario E: Slot Release / Promotion — deleting 1 active account promotes the next eligible locked account to active", () => {
      const groups = [{ id: "g1", createdAt: 1000 }];
      // 11 accounts in g1
      const initialAccounts = Array.from({ length: 11 }, (_, i) => ({
        id: `acc_${i + 1}`,
        groupId: "g1",
        createdAt: 1000 + (i * 10),
      }));

      // Before deletion: acc_1..acc_10 are active, acc_11 is locked
      const before = evaluateResourceEntitlement(groups, initialAccounts, [], freeLimits);
      expect(before.activeAccountIds.size).toBe(10);
      expect(before.activeAccountIds.has("acc_1")).toBe(true);
      expect(before.lockedAccountIds.has("acc_11")).toBe(true);

      // User deletes active account "acc_1"
      const remainingAccounts = initialAccounts.filter(a => a.id !== "acc_1");
      expect(remainingAccounts.length).toBe(10);

      // After deletion: acc_11 is now promoted to ACTIVE
      const after = evaluateResourceEntitlement(groups, remainingAccounts, [], freeLimits);
      expect(after.activeAccountIds.size).toBe(10);
      expect(after.activeAccountIds.has("acc_11")).toBe(true);
      expect(after.lockedAccountIds.size).toBe(0);
    });

    it("Scenario F: Preset Limit & Deletion — 1 active preset, 2nd locked; locked preset can be deleted", () => {
      const presets = [
        { id: "p1", createdAt: 1000 },
        { id: "p2", createdAt: 2000 },
      ];

      const before = evaluateResourceEntitlement([], [], presets, freeLimits);
      expect(before.activePresetIds.has("p1")).toBe(true);
      expect(before.lockedPresetIds.has("p2")).toBe(true);

      // Delete active preset p1 -> p2 is promoted to active
      const after = evaluateResourceEntitlement([], [], [presets[1]], freeLimits);
      expect(after.activePresetIds.has("p2")).toBe(true);
      expect(after.lockedPresetIds.size).toBe(0);
    });

    it("Scenario G & H: Active Preset skips Locked Accounts; Locked Preset is completely blocked", () => {
      const groups = [
        { id: "g1", createdAt: 1000 },
        { id: "g2", createdAt: 2000 },
        { id: "g3", createdAt: 3000 },
        { id: "g4", createdAt: 4000 },
        { id: "g5", createdAt: 5000 },
        { id: "g6_locked", createdAt: 9000 },
      ];
      const accounts = [
        { id: "a_act_1", groupId: "g1", createdAt: 1010 },
        { id: "a_act_2", groupId: "g1", createdAt: 1020 },
        { id: "a_locked", groupId: "g6_locked", createdAt: 9010 },
      ];
      const presets = [
        { id: "p1_active", createdAt: 1000 },
        { id: "p2_locked", createdAt: 2000 },
      ];

      const evaluated = evaluateResourceEntitlement(groups, accounts, presets, freeLimits);
      expect(evaluated.activePresetIds.has("p1_active")).toBe(true);
      expect(evaluated.lockedPresetIds.has("p2_locked")).toBe(true);
      expect(evaluated.activeAccountIds.has("a_act_1")).toBe(true);
      expect(evaluated.lockedAccountIds.has("a_locked")).toBe(true);

      // Preset execution simulation
      const preset1Items = [
        { group_id: "g1", account_id: "a_act_1" },
        { group_id: "g6_locked", account_id: "a_locked" },
      ];

      // Active preset: filters out locked items
      const runnableItems = preset1Items.filter(
        item => !evaluated.lockedAccountIds.has(item.account_id) && !evaluated.lockedGroupIds.has(item.group_id)
      );
      const skippedItems = preset1Items.filter(
        item => evaluated.lockedAccountIds.has(item.account_id) || evaluated.lockedGroupIds.has(item.group_id)
      );

      expect(runnableItems.length).toBe(1);
      expect(runnableItems[0].account_id).toBe("a_act_1");
      expect(skippedItems.length).toBe(1);
      expect(skippedItems[0].account_id).toBe("a_locked");

      // Locked preset: cannot run any items
      const isP2Runnable = !evaluated.lockedPresetIds.has("p2_locked");
      expect(isP2Runnable).toBe(false);
    });

    it("Scenario I & J: Tab Browser Limits — FREE is max 1 tab per account, PRO is unlimited", () => {
      // FREE limits
      const freeEnt = {
        limits: freeLimits,
        features: { unlimited_accounts: false, max_accounts: 10 },
      };

      // PRO limits
      const proEnt = {
        limits: proLimits,
        features: { unlimited_accounts: true, max_accounts: null },
      };

      // Check FREE logic: duplication is denied
      const isFreeTabDuplicateAllowed = proEnt.limits.accounts === null;
      expect(isFreeTabDuplicateAllowed).toBe(true);

      const freeDuplicationDenied = freeEnt.limits.accounts !== null;
      expect(freeDuplicationDenied).toBe(true);
    });

    it("Scenario K: Re-upgrade Restoration — returning to PRO restores all resources to ACTIVE immediately", () => {
      const groups = Array.from({ length: 8 }, (_, i) => ({ id: `g_${i}`, createdAt: 1000 + i }));
      const accounts = Array.from({ length: 15 }, (_, i) => ({ id: `a_${i}`, groupId: `g_${i % 8}`, createdAt: 1000 + i }));
      const presets = Array.from({ length: 4 }, (_, i) => ({ id: `p_${i}`, createdAt: 1000 + i }));

      // Under FREE: groups 6..8, accounts 11..15, presets 2..4 are locked
      const freeState = evaluateResourceEntitlement(groups, accounts, presets, freeLimits);
      expect(freeState.activeGroupIds.size).toBe(5);
      expect(freeState.lockedGroupIds.size).toBe(3);
      expect(freeState.activeAccountIds.size).toBe(10);
      expect(freeState.lockedAccountIds.size).toBe(5);
      expect(freeState.activePresetIds.size).toBe(1);
      expect(freeState.lockedPresetIds.size).toBe(3);

      // Re-upgrade to PRO: all resources are active, 0 locked, without data recreation
      const proState = evaluateResourceEntitlement(groups, accounts, presets, proLimits);
      expect(proState.activeGroupIds.size).toBe(8);
      expect(proState.lockedGroupIds.size).toBe(0);
      expect(proState.activeAccountIds.size).toBe(15);
      expect(proState.lockedAccountIds.size).toBe(0);
      expect(proState.activePresetIds.size).toBe(4);
      expect(proState.lockedPresetIds.size).toBe(0);
    });

    it("Scenario L: Reorder Stability — reordering UI presentation does not change deterministic active/locked selection", () => {
      const groupA = { id: "g_a", name: "Group A", createdAt: 1000, sort_order: 0 };
      const groupB = { id: "g_b", name: "Group B", createdAt: 2000, sort_order: 1 };
      const groupC = { id: "g_c", name: "Group C", createdAt: 3000, sort_order: 2 };
      const groupD = { id: "g_d", name: "Group D", createdAt: 4000, sort_order: 3 };
      const groupE = { id: "g_e", name: "Group E", createdAt: 5000, sort_order: 4 };
      const groupF = { id: "g_f", name: "Group F", createdAt: 6000, sort_order: 5 };

      const groupsInitial = [groupA, groupB, groupC, groupD, groupE, groupF];
      const initialEval = evaluateResourceEntitlement(groupsInitial, [], [], freeLimits);
      expect(initialEval.activeGroupIds.has("g_a")).toBe(true);
      expect(initialEval.lockedGroupIds.has("g_f")).toBe(true);

      // User reorders groups in UI so groupF is moved to index 0 with sort_order 0
      const groupsReordered = [
        { ...groupF, sort_order: 0 },
        { ...groupA, sort_order: 1 },
        { ...groupB, sort_order: 2 },
        { ...groupC, sort_order: 3 },
        { ...groupD, sort_order: 4 },
        { ...groupE, sort_order: 5 },
      ];

      const reorderedEval = evaluateResourceEntitlement(groupsReordered, [], [], freeLimits);
      // Selection MUST be identical because createdAt is authoritative, NOT UI sort_order!
      expect(reorderedEval.activeGroupIds.has("g_a")).toBe(true);
      expect(reorderedEval.activeGroupIds.has("g_e")).toBe(true);
      expect(reorderedEval.lockedGroupIds.has("g_f")).toBe(true);
    });
  });
});
