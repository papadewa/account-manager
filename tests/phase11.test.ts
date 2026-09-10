import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { runMigrations, seedDefaultPlans, rollbackAll } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { AuditRepository } from "../web/server/src/repositories/auditRepository.js";
import { CommerceRepository } from "../web/server/src/repositories/commerceRepository.js";
import { NotificationRepository } from "../web/server/src/repositories/notificationRepository.js";
import { EntitlementService, calculateSubscriptionExpiry } from "../web/server/src/services/entitlementService.js";
import { createApp } from "../web/server/src/app.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { UserEntity } from "../shared/api-types.js";

describe("Phase 11 — Admin Dashboard & Administration Foundation", () => {
  let db: Database.Database;
  let userRepo: UserRepository;
  let planRepo: PlanRepository;
  let licenseRepo: LicenseRepository;
  let deviceRepo: DeviceRepository;
  let auditRepo: AuditRepository;
  let commerceRepo: CommerceRepository;
  let notificationRepo: NotificationRepository;
  let entitlementService: EntitlementService;

  let app: any;
  let server: any;
  let baseUrl: string;

  beforeEach(async () => {
    // In-memory test database with full migrations
    db = new Database(":memory:");
    runMigrations(db);

    userRepo = new UserRepository(db);
    planRepo = new PlanRepository(db);
    licenseRepo = new LicenseRepository(db);
    deviceRepo = new DeviceRepository(db);
    auditRepo = new AuditRepository(db);
    commerceRepo = new CommerceRepository(db);
    notificationRepo = new NotificationRepository(db);
    entitlementService = new EntitlementService(planRepo);

    app = createApp({ db });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}/api/v1`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      server = null;
    }
    if (db && db.open) {
      rollbackAll(db);
      db.close();
    }
  });

  // Helpers
  function createTestUser(role: "USER" | "ADMIN" = "USER", status: "ACTIVE" | "SUSPENDED" = "ACTIVE") {
    const id = `usr_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const email = `test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`;
    const user: UserEntity = userRepo.create({
      id,
      provider: "google",
      provider_user_id: `g_${uuidv4().slice(0, 10)}`,
      email,
      display_name: `User ${id.slice(-4)}`,
      avatar_url: null,
      role,
      status,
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
  // 1. CALENDAR ARITHMETIC & EXPIRATION SEMANTICS
  // =========================================================================
  describe("1. Calendar Arithmetic Expiration Semantics", () => {
    it("MONTHLY calculates exactly 1 calendar month with deterministic end-of-month clamping", () => {
      // Jan 15 2026 -> Feb 15 2026
      const jan15 = Date.UTC(2026, 0, 15, 10, 0, 0, 0);
      const feb15 = calculateSubscriptionExpiry(jan15, "MONTHLY");
      const d1 = new Date(feb15);
      expect(d1.getUTCFullYear()).toBe(2026);
      expect(d1.getUTCMonth()).toBe(1); // February (0-indexed)
      expect(d1.getUTCDate()).toBe(15);

      // Jan 31 2026 (common year) -> Feb 28 2026
      const jan31Common = Date.UTC(2026, 0, 31, 10, 0, 0, 0);
      const feb28 = calculateSubscriptionExpiry(jan31Common, "MONTHLY");
      const d2 = new Date(feb28);
      expect(d2.getUTCFullYear()).toBe(2026);
      expect(d2.getUTCMonth()).toBe(1);
      expect(d2.getUTCDate()).toBe(28);

      // Jan 31 2024 (leap year) -> Feb 29 2024
      const jan31Leap = Date.UTC(2024, 0, 31, 10, 0, 0, 0);
      const feb29 = calculateSubscriptionExpiry(jan31Leap, "MONTHLY");
      const d3 = new Date(feb29);
      expect(d3.getUTCFullYear()).toBe(2024);
      expect(d3.getUTCMonth()).toBe(1);
      expect(d3.getUTCDate()).toBe(29);

      // Aug 31 2026 -> Sep 30 2026
      const aug31 = Date.UTC(2026, 7, 31, 12, 0, 0, 0);
      const sep30 = calculateSubscriptionExpiry(aug31, "MONTHLY");
      const d4 = new Date(sep30);
      expect(d4.getUTCFullYear()).toBe(2026);
      expect(d4.getUTCMonth()).toBe(8); // September
      expect(d4.getUTCDate()).toBe(30);
    });

    it("YEARLY calculates exactly 1 calendar year with leap year handling", () => {
      // Jan 15 2026 -> Jan 15 2027
      const jan15 = Date.UTC(2026, 0, 15, 10, 0, 0, 0);
      const nextYear = calculateSubscriptionExpiry(jan15, "YEARLY");
      const d1 = new Date(nextYear);
      expect(d1.getUTCFullYear()).toBe(2027);
      expect(d1.getUTCMonth()).toBe(0);
      expect(d1.getUTCDate()).toBe(15);

      // Feb 29 2024 (leap year) -> Feb 28 2025 (common year)
      const feb29Leap = Date.UTC(2024, 1, 29, 10, 0, 0, 0);
      const feb28Next = calculateSubscriptionExpiry(feb29Leap, "YEARLY");
      const d2 = new Date(feb28Next);
      expect(d2.getUTCFullYear()).toBe(2025);
      expect(d2.getUTCMonth()).toBe(1);
      expect(d2.getUTCDate()).toBe(28);
    });
  });

  // =========================================================================
  // 2. ADMIN AUTHENTICATION & ROLE PROTECTION
  // =========================================================================
  describe("2. Admin Authentication & Role Protection", () => {
    it("rejects unauthenticated requests to /api/v1/admin/* with 401", async () => {
      const res = await fetch(`${baseUrl}/admin/overview`);
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error.code).toBe("UNAUTHORIZED");
    });

    it("rejects normal USER role accessing /api/v1/admin/* with 403", async () => {
      const { token } = createTestUser("USER");
      const res = await fetch(`${baseUrl}/admin/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
    });

    it("allows ADMIN role accessing /api/v1/admin/overview with 200", async () => {
      const { token } = createTestUser("ADMIN");
      const res = await fetch(`${baseUrl}/admin/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.data.total_users).toBeGreaterThanOrEqual(1);
    });

    it("immediately blocks suspended user tokens with 403 USER_SUSPENDED", async () => {
      const { user, token } = createTestUser("USER", "SUSPENDED");
      const res = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("USER_SUSPENDED");
    });
  });

  // =========================================================================
  // 3. USER MANAGEMENT (SUSPEND & RESTORE)
  // =========================================================================
  describe("3. User Management (Suspend & Restore)", () => {
    it("admin can list and search users", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: u1 } = createTestUser("USER");

      const res = await fetch(`${baseUrl}/admin/users?search=${encodeURIComponent(u1.email)}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.users.length).toBe(1);
      expect(json.data.users[0].email).toBe(u1.email);
    });

    it("allows an admin to promote a user and prevents website role removal", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: targetUser } = createTestUser("USER");

      const promoteRes = await fetch(`${baseUrl}/admin/users/${targetUser.id}/role`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "ADMIN" }),
      });
      expect(promoteRes.status).toBe(200);
      expect((await promoteRes.json()).data.role).toBe("ADMIN");

      const demoteRes = await fetch(`${baseUrl}/admin/users/${targetUser.id}/role`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "USER" }),
      });
      expect(demoteRes.status).toBe(403);
      expect((await demoteRes.json()).error.code).toBe("ADMIN_ROLE_PROTECTED");
      expect(userRepo.findById(targetUser.id)?.role).toBe("ADMIN");
    });

    it("suspending a user blocks access without deleting data, device history, or license dates", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: targetUser, token: targetToken } = createTestUser("USER");

      // Bind a license to target user
      const proPlan = planRepo.findByCode("PRO")!;
      const lic = licenseRepo.create({
        id: "lic_target_preserve",
        rawKey: "AM-PRO-USER-PRESERVE",
        user_id: targetUser.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        billing_cycle: "MONTHLY",
        activation_limit: 1,
        status: "ACTIVE",
        activated_at: 1000000,
        expires_at: 2000000,
      });

      // Admin suspends user
      const suspendRes = await fetch(`${baseUrl}/admin/users/${targetUser.id}/suspend`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(suspendRes.status).toBe(200);
      const suspendJson = await suspendRes.json();
      expect(suspendJson.data.user.status).toBe("SUSPENDED");

      // User auth/API call is blocked
      const testAuthRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${targetToken}` },
      });
      expect(testAuthRes.status).toBe(403);

      // Verify user data and license dates are preserved in DB
      const userInDb = userRepo.findById(targetUser.id);
      expect(userInDb).not.toBeNull();
      expect(userInDb?.status).toBe("SUSPENDED");

      const licInDb = licenseRepo.findById(lic.id);
      expect(licInDb).not.toBeNull();
      expect(licInDb?.status).toBe("ACTIVE"); // License is NOT revoked
      expect(licInDb?.activated_at).toBe(1000000);
      expect(licInDb?.expires_at).toBe(2000000);

      // Admin restores user
      const restoreRes = await fetch(`${baseUrl}/admin/users/${targetUser.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(restoreRes.status).toBe(200);
      const restoredUser = userRepo.findById(targetUser.id);
      expect(restoredUser?.status).toBe("ACTIVE");
    });
  });

  // =========================================================================
  // 4. LICENSE MANAGEMENT & ACTIVATION BINDING
  // =========================================================================
  describe("4. License Management & Activation Binding", () => {
    it("admin generates MONTHLY and YEARLY subscription licenses with mandatory billing_cycle", async () => {
      const { token: adminToken } = createTestUser("ADMIN");

      // Attempting to generate SUBSCRIPTION without billing_cycle fails (400)
      const failRes = await fetch(`${baseUrl}/admin/licenses/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "SUBSCRIPTION",
        }),
      });
      expect(failRes.status).toBe(400);

      // Successfully generate MONTHLY license
      const monthRes = await fetch(`${baseUrl}/admin/licenses/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "SUBSCRIPTION",
          billing_cycle: "MONTHLY",
        }),
      });
      expect(monthRes.status).toBe(200);
      const monthJson = await monthRes.json();
      expect(monthJson.data.license_type).toBe("SUBSCRIPTION");
      expect(monthJson.data.billing_cycle).toBe("MONTHLY");
      expect(monthJson.data.status).toBe("INACTIVE");
      expect(monthJson.data.raw_key).toBeDefined();

      // Verify plaintext key is NOT in database (only sha256 hash)
      const licInDb = licenseRepo.findById(monthJson.data.license_id)!;
      expect(licInDb.license_key_hash).toBeDefined();
      expect(licInDb.user_id).toBeNull(); // Starts unbound
      expect(licInDb.activated_at).toBeNull(); // Starts unactivated
      expect(licInDb.expires_at).toBeNull();

      // Successfully generate YEARLY license
      const yearRes = await fetch(`${baseUrl}/admin/licenses/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "SUBSCRIPTION",
          billing_cycle: "YEARLY",
        }),
      });
      expect(yearRes.status).toBe(200);
      const yearJson = await yearRes.json();
      expect(yearJson.data.billing_cycle).toBe("YEARLY");

      // Successfully generate LIFETIME license (no billing_cycle required)
      const lifeRes = await fetch(`${baseUrl}/admin/licenses/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "LIFETIME",
        }),
      });
      expect(lifeRes.status).toBe(200);
      const lifeJson = await lifeRes.json();
      expect(lifeJson.data.license_type).toBe("LIFETIME");
      expect(lifeJson.data.billing_cycle).toBeNull();
    });

    it("user activation binds an unbound key and calculates calendar expiration (1 month)", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: regularUser, token: userToken } = createTestUser("USER");

      // Admin generates monthly key
      const genRes = await fetch(`${baseUrl}/admin/licenses/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "SUBSCRIPTION",
          billing_cycle: "MONTHLY",
        }),
      });
      const genJson = await genRes.json();
      const rawKey = genJson.data.raw_key;

      // Regular user activates this unbound key
      const actRes = await fetch(`${baseUrl}/licenses/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${userToken}` },
        body: JSON.stringify({
          license_key: rawKey,
          device_identifier: "dev_user_act_1",
          device_name: "My PC",
        }),
      });
      expect(actRes.status).toBe(200);

      // Verify license is bound to regularUser and status is ACTIVE
      const licAfter = licenseRepo.findById(genJson.data.license_id)!;
      expect(licAfter.user_id).toBe(regularUser.id);
      expect(licAfter.status).toBe("ACTIVE");
      expect(licAfter.activated_at).toBeGreaterThan(0);
      expect(licAfter.expires_at).toBeGreaterThan(licAfter.activated_at!);

      // Verify expiration is roughly 1 month ahead (between 28 and 31 days)
      const diffDays = (licAfter.expires_at! - licAfter.activated_at!) / (24 * 60 * 60 * 1000);
      expect(diffDays).toBeGreaterThanOrEqual(28);
      expect(diffDays).toBeLessThanOrEqual(31);
    });

    it("revoke and restore preserve original expiration and restore to EXPIRED if duration passed", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user } = createTestUser("USER");
      const proPlan = planRepo.findByCode("PRO")!;

      // Create an already-expired license (expires in past)
      const pastTime = Date.now() - 10000;
      const lic = licenseRepo.create({
        id: "lic_expired_test",
        rawKey: "AM-PRO-REVOKE-EXPIRED",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        billing_cycle: "MONTHLY",
        activation_limit: 1,
        status: "ACTIVE",
        activated_at: pastTime - 100000,
        expires_at: pastTime,
      });

      // Admin revokes license
      const revRes = await fetch(`${baseUrl}/admin/licenses/${lic.id}/revoke`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(revRes.status).toBe(200);
      expect(licenseRepo.findById(lic.id)?.status).toBe("REVOKED");

      // Admin restores license -> must restore to EXPIRED, NOT ACTIVE
      const resRes = await fetch(`${baseUrl}/admin/licenses/${lic.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(resRes.status).toBe(200);
      const restored = licenseRepo.findById(lic.id)!;
      expect(restored.status).toBe("EXPIRED");
      expect(restored.expires_at).toBe(pastTime); // Expiration is NOT extended
    });
  });

  // =========================================================================
  // 5. DEVICE MANAGEMENT
  // =========================================================================
  describe("5. Device Management", () => {
    it("admin can list devices and release a device, freeing the activation slot", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user } = createTestUser("USER");
      const proPlan = planRepo.findByCode("PRO")!;

      const lic = licenseRepo.create({
        id: "lic_dev_test",
        rawKey: "AM-PRO-DEV-TEST",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        billing_cycle: "MONTHLY",
        activation_limit: 1,
        status: "ACTIVE",
      });

      // Register device and bind to license
      const dev = deviceRepo.upsert({
        id: "dev_1",
        user_id: user.id,
        license_id: lic.id,
        device_identifier: "ident_1",
        device_name: "Laptop",
        platform: "win32",
        architecture: "x64",
        application_version: "1.0.0",
      });
      licenseRepo.incrementActivatedDevices(lic.id);
      expect(licenseRepo.findById(lic.id)?.activated_devices).toBe(1);

      // Admin releases device
      const relRes = await fetch(`${baseUrl}/admin/devices/${dev.id}/release`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(relRes.status).toBe(200);

      // Device is DEACTIVATED and license activated_devices is decremented
      const devAfter = deviceRepo.findById(dev.id)!;
      expect(devAfter.status).toBe("DEACTIVATED");
      expect(devAfter.license_id).toBeNull();
      expect(licenseRepo.findById(lic.id)?.activated_devices).toBe(0);
    });
  });

  // =========================================================================
  // 6. AUDIT LOGGING & SANITIZATION
  // =========================================================================
  describe("6. Audit Logging & Sanitization", () => {
    it("important administrative mutations generate sanitized audit log entries", async () => {
      const { token: adminToken, user: adminUser } = createTestUser("ADMIN");
      const { user: targetUser } = createTestUser("USER");

      // 1. Suspend user mutation
      await fetch(`${baseUrl}/admin/users/${targetUser.id}/suspend`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });

      // 2. Generate license mutation
      await fetch(`${baseUrl}/admin/licenses/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "LIFETIME",
        }),
      });

      // Fetch audit logs
      const logRes = await fetch(`${baseUrl}/admin/audit-logs`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(logRes.status).toBe(200);
      const logJson = await logRes.json();
      expect(logJson.data.logs.length).toBeGreaterThanOrEqual(2);

      const actions = logJson.data.logs.map((l: any) => l.action);
      expect(actions).toContain("SUSPEND_USER");
      expect(actions).toContain("CREATE_LICENSE");

      // Verify audit logs NEVER contain raw keys, passwords, or tokens
      for (const log of logJson.data.logs) {
        expect(log.admin_user_id).toBe(adminUser.id);
        if (log.metadata) {
          const metaString = JSON.stringify(log.metadata).toLowerCase();
          expect(metaString).not.toContain("raw_key");
          expect(metaString).not.toContain("password");
          expect(metaString).not.toContain("authorization");
        }
      }
    });
  });

  // =========================================================================
  // 7. COMMERCE ADMINISTRATION FOUNDATION
  // =========================================================================
  describe("7. Commerce Administration Foundation", () => {
    it("can read and update order session settings and manage promotion definitions", async () => {
      const { token: adminToken } = createTestUser("ADMIN");

      // Update commerce settings
      const putRes = await fetch(`${baseUrl}/admin/commerce/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          order_mode: "SCHEDULED",
          is_ordering_open: false,
          scheduled_open_time: "10:00",
          scheduled_close_time: "20:00",
          timezone: "Asia/Jakarta",
          closed_message: "Sedang dalam persiapan event.",
        }),
      });
      expect(putRes.status).toBe(200);
      const putJson = await putRes.json();
      expect(putJson.data.order_mode).toBe("SCHEDULED");
      expect(putJson.data.is_ordering_open).toBe(false);

      // Create promotion definition
      const promoRes = await fetch(`${baseUrl}/admin/commerce/promotions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          code: "PROMO2026",
          description: "Diskon Peluncuran",
          discount_type: "PERCENTAGE",
          discount_value: 20,
          applicable_plans: "ALL",
          usage_limit: 100,
        }),
      });
      expect(promoRes.status).toBe(201);
      const promoJson = await promoRes.json();
      expect(promoJson.data.code).toBe("PROMO2026");
      expect(promoJson.data.status).toBe("ACTIVE");

      // Toggle status
      const patchRes = await fetch(`${baseUrl}/admin/commerce/promotions/${promoJson.data.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: "INACTIVE" }),
      });
      expect(patchRes.status).toBe(200);
      expect((await patchRes.json()).data.status).toBe("INACTIVE");
    });
  });

  // =========================================================================
  // 9. PHASE D — ADMIN TARGET PROTECTION (R1)
  // =========================================================================
  describe("9. Phase D Admin Target Protection", () => {
    it("blocks an admin suspending themselves", async () => {
      const { user: admin, token: adminToken } = createTestUser("ADMIN");
      const res = await fetch(`${baseUrl}/admin/users/${admin.id}/suspend`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe("ADMIN_SUSPEND_PROTECTED");
      expect(userRepo.findById(admin.id)?.status).toBe("ACTIVE");
    });

    it("blocks an admin suspending another admin via crafted request", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: otherAdmin } = createTestUser("ADMIN");
      const res = await fetch(`${baseUrl}/admin/users/${otherAdmin.id}/suspend`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe("ADMIN_SUSPEND_PROTECTED");
      expect(userRepo.findById(otherAdmin.id)?.status).toBe("ACTIVE");
    });

    it("still allows suspending and restoring an ordinary user", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: target } = createTestUser("USER");
      const suspendRes = await fetch(`${baseUrl}/admin/users/${target.id}/suspend`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(suspendRes.status).toBe(200);
      const restoreRes = await fetch(`${baseUrl}/admin/users/${target.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(restoreRes.status).toBe(200);
      expect(userRepo.findById(target.id)?.status).toBe("ACTIVE");
    });

    it("allows restoring a historically suspended admin (recovery path)", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: suspendedAdmin } = createTestUser("ADMIN", "SUSPENDED");
      const res = await fetch(`${baseUrl}/admin/users/${suspendedAdmin.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      expect(userRepo.findById(suspendedAdmin.id)?.status).toBe("ACTIVE");
    });

    it("keeps admin demotion rejected", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: otherAdmin } = createTestUser("ADMIN");
      const res = await fetch(`${baseUrl}/admin/users/${otherAdmin.id}/role`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "USER" }),
      });
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe("ADMIN_ROLE_PROTECTED");
    });

    it("records an audit event when promoting a user to admin", async () => {
      const { token: adminToken, user: adminUser } = createTestUser("ADMIN");
      const { user: target } = createTestUser("USER");
      const res = await fetch(`${baseUrl}/admin/users/${target.id}/role`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "ADMIN" }),
      });
      expect(res.status).toBe(200);
      const logs = db.prepare("SELECT * FROM audit_logs WHERE action = 'PROMOTE_USER_TO_ADMIN' AND target_id = ?").all(target.id) as any[];
      expect(logs).toHaveLength(1);
      expect(logs[0].admin_user_id).toBe(adminUser.id);
      expect(JSON.parse(logs[0].metadata).new_role).toBe("ADMIN");
    });
  });

  // =========================================================================
  // 10. PHASE D — LIST DTO, LIMITER, QUERY HARDENING (R3/R4/R5)
  // =========================================================================
  describe("10. Phase D List DTO and Query Safety", () => {
    it("omits provider identifiers from the user list DTO", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      createTestUser("USER");
      const res = await fetch(`${baseUrl}/admin/users?limit=10`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.total).toBeGreaterThanOrEqual(2);
      for (const u of json.data.users) {
        expect(u).not.toHaveProperty("provider_user_id");
        expect(u).not.toHaveProperty("provider");
        expect(u.id).toBeTruthy();
        expect(u.email).toBeTruthy();
        expect(u.role).toMatch(/^(USER|ADMIN)$/);
      }
    });

    it("clamps invalid limit/offset and treats wildcards literally", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const auth = { Authorization: `Bearer ${adminToken}` };
      for (const query of ["limit=abc", "limit=0", "limit=-5", "limit=99999", "offset=-3", "offset=abc"]) {
        const res = await fetch(`${baseUrl}/admin/users?${query}`, { headers: auth });
        expect(res.status).toBe(200);
      }
      const huge = await (await fetch(`${baseUrl}/admin/users?limit=99999`, { headers: auth })).json();
      expect(huge.data.users.length).toBeLessThanOrEqual(100);
      // literal % must not act as a wildcard across all rows
      const pct = await (await fetch(`${baseUrl}/admin/users?search=${encodeURIComponent("%")}`, { headers: auth })).json();
      expect(pct.data.total).toBe(0);
    });

    it("rate-limits abusive user-mutation bursts without blocking reads", async () => {
      const { token: adminToken } = createTestUser("ADMIN");
      const { user: target } = createTestUser("USER");
      const auth = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
      let limited = 0;
      for (let i = 0; i < 35; i++) {
        const res = await fetch(`${baseUrl}/admin/users/${target.id}/role`, {
          method: "PATCH", headers: auth, body: JSON.stringify({ role: "ADMIN" }),
        });
        if (res.status === 429) limited++;
        await res.text().catch(() => {});
      }
      expect(limited).toBeGreaterThan(0);
      // reads stay available through the mutation-specific limiter
      const list = await fetch(`${baseUrl}/admin/users?limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(list.status).toBe(200);
    });
  });

  // =========================================================================
  // 8. ADMIN NOTIFICATION FOUNDATION
  // =========================================================================
  describe("8. Admin Notification Foundation", () => {
    it("can configure recipients and trigger simulated test email", async () => {
      const { token: adminToken } = createTestUser("ADMIN");

      // Save settings
      const putRes = await fetch(`${baseUrl}/admin/notifications/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          recipient_emails: "admin1@example.com, alerts@example.com",
          notify_on_payment_proof: true,
          notify_on_license_alert: true,
          notify_on_system_alert: true,
          is_enabled: true,
        }),
      });
      expect(putRes.status).toBe(200);
      const putJson = await putRes.json();
      expect(putJson.data.recipient_emails).toBe("admin1@example.com, alerts@example.com");

      // Trigger test email
      const testRes = await fetch(`${baseUrl}/admin/notifications/test-email`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(testRes.status).toBe(200);
      const testJson = await testRes.json();
      expect(testJson.data.sent).toBe(true);
      expect(testJson.data.recipients).toContain("admin1@example.com");
    });
  });
});
