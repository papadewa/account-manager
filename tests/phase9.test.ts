/**
 * Phase 9 — License & Entitlement System: Comprehensive Test Suite
 * 
 * Tests Phase 9 specification requirements:
 * - License model (FREE, PRO Subscription, PRO Lifetime)
 * - Server-authoritative activation with activated_at and expires_at from server time
 * - Subscription auto-expiry at activation + 30 days
 * - Lifetime with expires_at = NULL
 * - Entitlement resolver as single source of truth
 * - Security: client cannot forge plan, license_type, expires_at, or entitlement
 * - User ownership: another user cannot claim an owned license
 * - Admin license generation (dev/test use only, no payment)
 */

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
import { EntitlementService, SUBSCRIPTION_DURATION_MS } from "../web/server/src/services/entitlementService.js";
import { createLicensesRoutes } from "../web/server/src/routes/licenses.routes.js";
import { errorHandler } from "../web/server/src/middleware/errorHandler.js";

const TEST_ROOT = process.env.ACCOUNT_MANAGER_TEST_ROOT;
if (!TEST_ROOT) throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_ROOT is required");
const TEST_DB_PATH = path.join(TEST_ROOT, "test_phase9_full.sqlite");
const JWT_SECRET = "phase9_test_jwt_secret_key_at_least_32_chars";

describe("Phase 9 — Full License & Entitlement System", () => {
  let db: Database.Database;
  let userRepo: UserRepository;
  let planRepo: PlanRepository;
  let licenseRepo: LicenseRepository;
  let deviceRepo: DeviceRepository;
  let entitlementService: EntitlementService;
  let app: express.Express;
  let server: http.Server | null = null;
  let baseUrl = "";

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
  });

  // ─── Test helpers ───────────────────────────────────────────────────────────

  function createUser(role: "USER" | "ADMIN" = "USER") {
    return userRepo.create({
      id: `usr_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
      provider: "google",
      provider_user_id: `google_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      email: `test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      display_name: "Test User",
      avatar_url: null,
      role,
      status: "ACTIVE",
    });
  }

  function signToken(user: { id: string; email: string; role: string; status: string }) {
    return jwt.sign(
      { id: user.id, email: user.email, role: user.role, status: user.status },
      JWT_SECRET,
      { expiresIn: "7d" }
    );
  }

  function getPlan(code: string) {
    const plan = planRepo.findByCode(code);
    if (!plan) throw new Error(`Plan not found: ${code}`);
    return plan;
  }

  // ─── 1. License Creation ─────────────────────────────────────────────────

  describe("1. License Creation", () => {
    it("creates a FREE license with license_type = FREE", () => {
      const user = createUser();
      const freePlan = getPlan("FREE");
      const license = licenseRepo.create({
        id: `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        rawKey: "AM-FRE-TEST-FREE-KEY-0001",
        user_id: user.id,
        plan_id: freePlan.id,
        license_type: "FREE",
        activation_limit: 1,
        status: "ACTIVE",
      });
      expect(license.license_type).toBe("FREE");
      expect(license.expires_at).toBeNull();
      expect(license.activated_at).toBeNull();
    });

    it("creates a PRO Subscription license with license_type = SUBSCRIPTION", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const license = licenseRepo.create({
        id: `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        rawKey: "AM-PRO-CREATE-SUB-KEY-0001",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "INACTIVE",
      });
      expect(license.license_type).toBe("SUBSCRIPTION");
      expect(license.expires_at).toBeNull();       // not set until activation
      expect(license.activated_at).toBeNull();     // not set until activation
    });

    it("creates a PRO Lifetime license with license_type = LIFETIME and expires_at = NULL", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const license = licenseRepo.create({
        id: `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        rawKey: "AM-PRO-CREATE-LIFE-KEY-0001",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        activation_limit: 5,
        status: "INACTIVE",
      });
      expect(license.license_type).toBe("LIFETIME");
      expect(license.expires_at).toBeNull(); // Lifetime never expires
    });

    it("hashes license key and never stores plaintext — raw key is not in DB", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const rawKey = "AM-PRO-SECRET-RAW-KEY-9999";
      licenseRepo.create({
        id: "lic_hash_test_1",
        rawKey,
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "INACTIVE",
      });
      // Verify: raw key cannot be found by value in DB — only hash exists
      const stored = licenseRepo.findById("lic_hash_test_1")!;
      expect(stored.license_key_hash).not.toBe(rawKey);
      expect(stored.license_key_hash).toHaveLength(64); // SHA-256 hex
      expect(JSON.stringify(stored)).not.toContain(rawKey);
    });
  });

  // ─── 2. Activation Flow ─────────────────────────────────────────────────

  describe("2. Activation Flow", () => {
    it("PRO Subscription activation: sets activated_at = server_time and expires_at = activated_at + 30 days", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");
      const beforeActivation = Date.now();

      licenseRepo.create({
        id: "lic_sub_activate",
        rawKey: "AM-PRO-SUB-ACTIVATE-2001",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 2,
        status: "INACTIVE",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-SUB-ACTIVATE-2001", device_identifier: "dev_sub_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.plan).toBe("PRO");
      expect(data.data.license.licenseType).toBe("SUBSCRIPTION");
      expect(data.data.license.status).toBe("ACTIVE");

      // activated_at must be server time (after test started, before now)
      expect(data.data.license.activatedAt).toBeTypeOf("number");
      expect(data.data.license.activatedAt).toBeGreaterThanOrEqual(beforeActivation);
      expect(data.data.license.activatedAt).toBeLessThanOrEqual(Date.now());

      // expiresAt must be approximately activated_at + 30 days
      const expectedExpiry = data.data.license.activatedAt + SUBSCRIPTION_DURATION_MS;
      expect(data.data.license.expiresAt).toBeCloseTo(expectedExpiry, -3); // within 1 second
    });

    it("PRO Subscription: expiration is from activation time, NOT license creation time", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");

      // Create license (creation time)
      licenseRepo.create({
        id: "lic_expiry_calc",
        rawKey: "AM-PRO-EXPIRY-CALC-2002",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "INACTIVE",
      });

      // Simulate time passing before activation
      await new Promise(r => setTimeout(r, 20));
      const activationTime = Date.now();

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-EXPIRY-CALC-2002", device_identifier: "dev_expiry_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);

      // activated_at should be >= activation call time
      expect(data.data.license.activatedAt).toBeGreaterThanOrEqual(activationTime - 100);

      // expiresAt = activatedAt + 30d, NOT creation time + 30d
      const storedLicense = licenseRepo.findById("lic_expiry_calc")!;
      expect(storedLicense.activated_at).toBeGreaterThan(0);
      expect(storedLicense.expires_at).toBe(storedLicense.activated_at! + SUBSCRIPTION_DURATION_MS);
    });

    it("PRO Lifetime activation: activated_at is set, expires_at remains NULL", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_life_activate",
        rawKey: "AM-PRO-LIFE-ACTIVATE-2003",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        activation_limit: 5,
        status: "INACTIVE",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-LIFE-ACTIVATE-2003", device_identifier: "dev_life_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.plan).toBe("PRO");
      expect(data.data.license.licenseType).toBe("LIFETIME");
      expect(data.data.license.activatedAt).toBeTypeOf("number");
      expect(data.data.license.expiresAt).toBeNull(); // Lifetime never expires
    });

    it("re-activation of same device does not change activated_at (idempotent)", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_idempotent",
        rawKey: "AM-PRO-IDEM-KEY-2004",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "INACTIVE",
      });

      // First activation
      await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-IDEM-KEY-2004", device_identifier: "dev_idem_1" }),
      });

      const afterFirst = licenseRepo.findById("lic_idempotent")!;
      const firstActivatedAt = afterFirst.activated_at;
      const firstExpiresAt = afterFirst.expires_at;

      await new Promise(r => setTimeout(r, 50));

      // Second activation of same device
      await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-IDEM-KEY-2004", device_identifier: "dev_idem_1" }),
      });

      const afterSecond = licenseRepo.findById("lic_idempotent")!;
      expect(afterSecond.activated_at).toBe(firstActivatedAt);   // unchanged
      expect(afterSecond.expires_at).toBe(firstExpiresAt);       // unchanged
      expect(afterSecond.activated_devices).toBe(1);             // only 1 device
    });
  });

  // ─── 3. Entitlement Resolver ─────────────────────────────────────────────

  describe("3. Entitlement Resolver (single source of truth)", () => {
    it("FREE license produces FREE entitlement with no PRO features", () => {
      const user = createUser();
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: null,
        deviceId: "dev_free_1",
      });
      expect(entitlement.license.plan).toBe("FREE");
      expect(entitlement.license.licenseType).toBe("FREE");
      expect(entitlement.features.unlimited_groups).toBe(false);
      expect(entitlement.features.unlimited_accounts).toBe(false);
    });

    it("PRO Subscription active license produces PRO entitlement", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const license = licenseRepo.create({
        id: "lic_ent_sub",
        rawKey: "AM-PRO-ENT-SUB-3001",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "ACTIVE",
        activated_at: Date.now(),
        expires_at: Date.now() + SUBSCRIPTION_DURATION_MS,
      });
      const entitlement = entitlementService.resolveEntitlement({ user, license, deviceId: "dev_1" });
      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.license.licenseType).toBe("SUBSCRIPTION");
      expect(entitlement.features.unlimited_groups).toBe(true);
      expect(entitlement.features.unlimited_accounts).toBe(true);
    });

    it("PRO Lifetime active license produces PRO entitlement with expiresAt = null", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const license = licenseRepo.create({
        id: "lic_ent_life",
        rawKey: "AM-PRO-ENT-LIFE-3002",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        activation_limit: 5,
        status: "ACTIVE",
        activated_at: Date.now(),
        expires_at: null,
      });
      const entitlement = entitlementService.resolveEntitlement({ user, license, deviceId: "dev_1" });
      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.license.licenseType).toBe("LIFETIME");
      expect(entitlement.license.expiresAt).toBeNull();
      expect(entitlement.features.unlimited_groups).toBe(true);
    });

    it("expired PRO Subscription produces FREE entitlement (server checks expiry independently)", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const pastTime = Date.now() - 1000;
      const license = licenseRepo.create({
        id: "lic_ent_expired",
        rawKey: "AM-PRO-ENT-EXPIRED-3003",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "ACTIVE",   // stored as ACTIVE but effectively expired
        activated_at: pastTime - 1000,
        expires_at: pastTime, // in the past
      });
      const entitlement = entitlementService.resolveEntitlement({ user, license, deviceId: "dev_1" });
      expect(entitlement.license.status).toBe("EXPIRED");
      expect(entitlement.features.unlimited_groups).toBe(false);
    });

    it("REVOKED PRO license produces no PRO entitlement", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const license = licenseRepo.create({
        id: "lic_ent_revoked",
        rawKey: "AM-PRO-ENT-REVOKED-3004",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "REVOKED",
      });
      const entitlement = entitlementService.resolveEntitlement({ user, license, deviceId: "dev_1" });
      expect(entitlement.license.status).toBe("REVOKED");
      expect(entitlement.features.unlimited_groups).toBe(false);
    });

    it("Lifetime license is never expired even with SUBSCRIPTION_DURATION_MS elapsed", () => {
      const user = createUser();
      const proPlan = getPlan("PRO");
      const oldActivation = Date.now() - SUBSCRIPTION_DURATION_MS - 1000;
      const license = licenseRepo.create({
        id: "lic_ent_life_old",
        rawKey: "AM-PRO-ENT-LIFE-OLD-3005",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "LIFETIME",
        activation_limit: 5,
        status: "ACTIVE",
        activated_at: oldActivation,
        expires_at: null, // NULL = never expires
      });
      const isExpired = entitlementService.isLicenseEffectivelyExpired(license);
      expect(isExpired).toBe(false);
      const entitlement = entitlementService.resolveEntitlement({ user, license, deviceId: "dev_1" });
      expect(entitlement.license.plan).toBe("PRO");
      expect(entitlement.features.unlimited_groups).toBe(true);
    });
  });

  // ─── 4. User Ownership ───────────────────────────────────────────────────

  describe("4. User Ownership & Authorization", () => {
    it("license activation binds ownership: stored user_id matches requesting user", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_own_1",
        rawKey: "AM-PRO-OWN-KEY-4001",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 2,
        status: "INACTIVE",
      });

      await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-OWN-KEY-4001", device_identifier: "dev_own_1" }),
      });

      const stored = licenseRepo.findById("lic_own_1")!;
      expect(stored.user_id).toBe(user.id);
    });

    it("another user cannot activate a license owned by someone else", async () => {
      const owner = createUser();
      const attacker = createUser();
      const attackerToken = signToken(attacker);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_own_2",
        rawKey: "AM-PRO-OWN-KEY-4002",
        user_id: owner.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "ACTIVE",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${attackerToken}` },
        body: JSON.stringify({ license_key: "AM-PRO-OWN-KEY-4002", device_identifier: "dev_attacker" }),
      });

      const data = await res.json();
      expect(res.status).toBe(403);
      expect(data.error.code).toBe("LICENSE_ALREADY_ASSIGNED");
    });

    it("unauthorized user cannot access /me endpoint (401)", async () => {
      const res = await fetch(`${baseUrl}/me`, {
        headers: { Authorization: "Bearer invalid.token.here" },
      });
      expect(res.status).toBe(401);
    });

    it("user cannot access another user's license list via /my", async () => {
      const user1 = createUser();
      const user2 = createUser();
      const token2 = signToken(user2);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_u1_private",
        rawKey: "AM-PRO-PRIVATE-KEY-U1",
        user_id: user1.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "ACTIVE",
      });

      // user2 requests /my — should only see their own licenses
      const res = await fetch(`${baseUrl}/my`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      const data = await res.json();
      expect(res.status).toBe(200);
      // user2 has no licenses — should be empty
      expect(data.data).toHaveLength(0);
    });
  });

  // ─── 5. Security ─────────────────────────────────────────────────────────

  describe("5. Security Requirements", () => {
    it("client cannot forge plan via request body (server derives plan from license record)", async () => {
      const user = createUser();
      const token = signToken(user);
      const freePlan = getPlan("FREE");

      // Create a FREE license
      licenseRepo.create({
        id: "lic_sec_forge",
        rawKey: "AM-FRE-FORGE-KEY-5001",
        user_id: user.id,
        plan_id: freePlan.id,
        license_type: "FREE",
        activation_limit: 1,
        status: "INACTIVE",
      });

      // Attacker sends plan: "PRO" in body — server must ignore this
      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          license_key: "AM-FRE-FORGE-KEY-5001",
          device_identifier: "dev_forge_1",
          plan: "PRO",              // should be ignored
          license_type: "LIFETIME", // should be ignored
          expires_at: null,          // should be ignored
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.plan).toBe("FREE");        // server used DB record, not client input
      expect(data.data.license.licenseType).toBe("FREE"); // server used DB record
    });

    it("client cannot upgrade their own license by sending PRO fields in request body", async () => {
      const user = createUser();
      const token = signToken(user);
      const freePlan = getPlan("FREE");

      licenseRepo.create({
        id: "lic_sec_upgrade",
        rawKey: "AM-FRE-UPGRADE-KEY-5002",
        user_id: user.id,
        plan_id: freePlan.id,
        license_type: "FREE",
        activation_limit: 1,
        status: "INACTIVE",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          license_key: "AM-FRE-UPGRADE-KEY-5002",
          device_identifier: "dev_upgrade_1",
          plan_id: "plan_pro_default", // attacker tries to override plan_id
          activation_limit: 999,       // attacker tries to override limit
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.plan).toBe("FREE"); // still FREE
      expect(data.data.features.unlimited_groups).toBe(false);
    });

    it("revoked license cannot be re-activated by client", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_sec_revoked",
        rawKey: "AM-PRO-REVOKE-KEY-5003",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "REVOKED",
      });

      const res = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-REVOKE-KEY-5003", device_identifier: "dev_revoke_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(403);
      expect(data.error.code).toBe("LICENSE_REVOKED");
    });

    it("expired subscription does not produce PRO entitlement via /verify endpoint", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");
      const pastTime = Date.now() - 1000;

      licenseRepo.create({
        id: "lic_sec_expired",
        rawKey: "AM-PRO-EXPIRED-SEC-5004",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "ACTIVE",
        activated_at: pastTime - 2000,
        expires_at: pastTime, // expired
      });

      const res = await fetch(`${baseUrl}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ license_key: "AM-PRO-EXPIRED-SEC-5004", device_identifier: "dev_expired_1" }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.status).toBe("EXPIRED");
      expect(data.data.features.unlimited_groups).toBe(false);
    });

    it("GET /api/v1/licenses/my never exposes raw key hash or plaintext key", async () => {
      const user = createUser();
      const token = signToken(user);
      const proPlan = getPlan("PRO");

      licenseRepo.create({
        id: "lic_sec_hash",
        rawKey: "AM-PRO-SECRET-HASH-5005",
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 1,
        status: "ACTIVE",
      });

      const res = await fetch(`${baseUrl}/my`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      expect(res.status).toBe(200);
      const licData = data.data[0];
      // Raw key should never appear in response
      expect(JSON.stringify(licData)).not.toContain("AM-PRO-SECRET-HASH-5005");
      expect(licData.license_key_hash).toBeUndefined();
      // Only masked prefix is exposed
      expect(licData.key_prefix).toContain("-****-");
    });
  });

  // ─── 6. Admin License Generation ────────────────────────────────────────

  describe("6. Admin License Generation (dev/test — no payment)", () => {
    it("ADMIN can generate a PRO Subscription license and receive plaintext key once", async () => {
      const admin = createUser("ADMIN");
      const adminToken = signToken(admin);

      const res = await fetch(`${baseUrl}/admin/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "SUBSCRIPTION",
          activation_limit: 3,
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.plan_code).toBe("PRO");
      expect(data.data.license_type).toBe("SUBSCRIPTION");
      expect(data.data.raw_key).toMatch(/^AM-PRO-/i);
      expect(data.data.status).toBe("INACTIVE"); // not active until first activation
      expect(data.data.warning).toContain("Store this key securely");

      // Verify the license exists in DB via hash lookup
      const found = licenseRepo.findByRawKey(data.data.raw_key);
      expect(found).not.toBeNull();
      expect(found!.license_type).toBe("SUBSCRIPTION");
    });

    it("ADMIN can generate a PRO Lifetime license", async () => {
      const admin = createUser("ADMIN");
      const adminToken = signToken(admin);

      const res = await fetch(`${baseUrl}/admin/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "LIFETIME",
          activation_limit: 5,
        }),
      });

      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license_type).toBe("LIFETIME");
      expect(data.data.plan_code).toBe("PRO");
    });

    it("regular USER cannot access admin generate endpoint (403)", async () => {
      const user = createUser("USER");
      const token = signToken(user);

      const res = await fetch(`${baseUrl}/admin/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan_code: "PRO", license_type: "LIFETIME", activation_limit: 5 }),
      });

      expect(res.status).toBe(403);
    });

    it("generated license raw_key is not stored in plaintext — only hash in DB", async () => {
      const admin = createUser("ADMIN");
      const adminToken = signToken(admin);

      const res = await fetch(`${baseUrl}/admin/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ plan_code: "PRO", license_type: "SUBSCRIPTION", activation_limit: 1 }),
      });

      const data = await res.json();
      const rawKey = data.data.raw_key;
      const licenseId = data.data.license_id;

      const stored = licenseRepo.findById(licenseId)!;
      expect(stored.license_key_hash).not.toBe(rawKey);
      expect(stored.license_key_hash).toHaveLength(64);
    });

    it("admin-generated license can be activated by any user with the key", async () => {
      const admin = createUser("ADMIN");
      const adminToken = signToken(admin);
      const targetUser = createUser("USER");
      const userToken = signToken(targetUser);

      // Admin generates license for target user
      const genRes = await fetch(`${baseUrl}/admin/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "SUBSCRIPTION",
          activation_limit: 2,
          target_user_id: targetUser.id,
        }),
      });

      const genData = await genRes.json();
      expect(genRes.status).toBe(200);
      const rawKey = genData.data.raw_key;

      // Target user activates with the raw key
      const actRes = await fetch(`${baseUrl}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${userToken}` },
        body: JSON.stringify({ license_key: rawKey, device_identifier: "dev_gen_1" }),
      });

      const actData = await actRes.json();
      expect(actRes.status).toBe(200);
      expect(actData.data.license.plan).toBe("PRO");
      expect(actData.data.license.licenseType).toBe("SUBSCRIPTION");
      expect(actData.data.license.activatedAt).toBeTypeOf("number");
    });
  });

  // ─── 7. FREE User Behavior ───────────────────────────────────────────────

  describe("7. FREE User Behavior", () => {
    it("user without any license receives FREE entitlement without error", () => {
      const user = createUser();
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: null,
        deviceId: "dev_free_no_license",
      });
      expect(entitlement.license.plan).toBe("FREE");
      expect(entitlement.license.licenseType).toBe("FREE");
      expect(entitlement.license.status).toBe("ACTIVE");
      expect(entitlement.license.expiresAt).toBeNull();
    });

    it("GET /me returns FREE entitlement for user without license", async () => {
      const user = createUser();
      const token = signToken(user);

      const res = await fetch(`${baseUrl}/me`, {
        headers: { Authorization: `Bearer ${token}`, "X-Device-Id": "dev_free_me_1" },
      });
      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.data.license.plan).toBe("FREE");
      expect(data.data.features.unlimited_groups).toBe(false);
    });
  });

  // ─── 8. Regression: All key behaviors from prior tests ──────────────────

  describe("8. Regression — Critical behaviors from prior phases", () => {
    it("LicenseRepository.hashKey normalizes separators and is case-insensitive", () => {
      const h1 = LicenseRepository.hashKey("AM-PRO-ABCD-1234");
      const h2 = LicenseRepository.hashKey("am-pro-abcd-1234");
      const h3 = LicenseRepository.hashKey("AMPROABCD1234");
      expect(h1).toBe(h2);
      expect(h1).toBe(h3);
    });

    it("findByRawKey returns null for unknown key", () => {
      expect(licenseRepo.findByRawKey("AM-NON-EXISTENT-KEY-0000")).toBeNull();
    });

    it("SUBSCRIPTION_DURATION_MS is 30 days in milliseconds", () => {
      expect(SUBSCRIPTION_DURATION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    });
  });
});
