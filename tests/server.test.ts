import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { runMigrations, rollbackAll, seedDefaultPlans } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { VersionRepository } from "../web/server/src/repositories/versionRepository.js";
import { createApp } from "../web/server/src/app.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { compareSemver } from "../web/server/src/routes/updates.routes.js";
import { ApiClient } from "../desktop/electron/services/apiClient.js";
import { generateKeyPairSync, sign } from "crypto";
import { verifyUpdateSignature } from "../desktop/electron/services/updaterService.js";

describe("Phase 7 — Account Manager Online Platform Foundation", () => {
  let db: Database.Database;
  let userRepo: UserRepository;
  let planRepo: PlanRepository;
  let licenseRepo: LicenseRepository;
  let deviceRepo: DeviceRepository;
  let versionRepo: VersionRepository;

  beforeEach(() => {
    // In-memory test database with foreign keys enabled
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);

    userRepo = new UserRepository(db);
    planRepo = new PlanRepository(db);
    licenseRepo = new LicenseRepository(db);
    deviceRepo = new DeviceRepository(db);
    versionRepo = new VersionRepository(db);

    const client = new ApiClient();
    const cachePath = client.getEntitlementCachePath();
    if (fs.existsSync(cachePath)) {
      try { fs.unlinkSync(cachePath); } catch {}
    }
  });

  afterEach(() => {
    db.close();
    const client = new ApiClient();
    const cachePath = client.getEntitlementCachePath();
    if (fs.existsSync(cachePath)) {
      try { fs.unlinkSync(cachePath); } catch {}
    }
  });

  describe("1. Database Schema & Migration Engine", () => {
    it("runs migrations and seeds normalized capability plans (FREE, PRO)", () => {
      const plans = planRepo.listActive();
      expect(plans.length).toBeGreaterThanOrEqual(2);
      
      const freePlan = planRepo.findByCode("FREE");
      const proPlan = planRepo.findByCode("PRO");

      expect(freePlan).not.toBeNull();
      expect(freePlan?.max_devices).toBe(1);
      expect(proPlan).not.toBeNull();
      expect(proPlan?.max_groups).toBe(999999);
      expect(planRepo.findByCode("LIFETIME")).toBeNull();
    });

    it("supports clean rollback and re-migration", () => {
      rollbackAll(db);
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      expect(tables.length).toBe(0);

      const remigrate = runMigrations(db);
      expect(remigrate.applied).toContain("001_initial_schema");
      expect(planRepo.listActive().length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("2. User Entity & Identity Management", () => {
    it("creates user entity with Google provider metadata and timestamps", () => {
      const user = userRepo.create({
        id: "usr_test123",
        provider: "google",
        provider_user_id: "google_sub_987654",
        email: "user@example.com",
        display_name: "Test User",
        avatar_url: "https://lh3.googleusercontent.com/a/test",
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });

      expect(user.id).toBe("usr_test123");
      expect(user.email).toBe("user@example.com");
      expect(user.role).toBe("USER");
      expect(user.created_at).toBeGreaterThan(0);

      const found = userRepo.findById("usr_test123");
      expect(found).not.toBeNull();
      expect(found?.email).toBe("user@example.com");
    });

    it("enforces unique email constraint", () => {
      userRepo.create({
        id: "usr_1",
        provider: "google",
        provider_user_id: "g1",
        email: "unique@example.com",
        display_name: "User 1",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: null,
      });

      expect(() => {
        userRepo.create({
          id: "usr_2",
          provider: "google",
          provider_user_id: "g2",
          email: "unique@example.com",
          display_name: "User 2",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: null,
        });
      }).toThrow();
    });
  });

  describe("3. License Entity & Cryptographic Hashing", () => {
    it("hashes license keys using SHA-256 and never stores raw key in plaintext", () => {
      const rawKey = "AM-PRO-ABCD-1234-EFGH-5678";
      const expectedHash = LicenseRepository.hashKey(rawKey);

      const user = userRepo.create({
        id: "usr_lic_test",
        provider: "google",
        provider_user_id: "g_lic",
        email: "licensee@example.com",
        display_name: "Licensee",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: null,
      });

      const proPlan = planRepo.findByCode("PRO")!;
      const license = licenseRepo.create({
        id: "lic_001",
        rawKey: rawKey,
        user_id: user.id,
        plan_id: proPlan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 3,
        status: "ACTIVE",
      });

      expect(license.license_key_hash).toBe(expectedHash);
      expect(license.license_key_hash).not.toBe(rawKey);
      expect(license.key_prefix).toContain("****");

      // Lookup by raw key calculates hash and finds license
      const found = licenseRepo.findByRawKey(rawKey);
      expect(found).not.toBeNull();
      expect(found?.id).toBe("lic_001");
    });

    it("manages activation counts and status", () => {
      const user = userRepo.create({
        id: "usr_count",
        provider: "google",
        provider_user_id: "g_count",
        email: "count@example.com",
        display_name: "Counter",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: null,
      });

      const plan = planRepo.findByCode("PRO")!;
      const license = licenseRepo.create({
        id: "lic_count_01",
        rawKey: "AM-PRO-COUNT-1111",
        user_id: user.id,
        plan_id: plan.id,
        license_type: "SUBSCRIPTION",
        activation_limit: 2,
        status: "ACTIVE",
      });

      expect(license.activated_devices).toBe(0);
      licenseRepo.incrementActivatedDevices(license.id);
      expect(licenseRepo.findById(license.id)?.activated_devices).toBe(1);

      licenseRepo.decrementActivatedDevices(license.id);
      expect(licenseRepo.findById(license.id)?.activated_devices).toBe(0);
    });
  });

  describe("4. Device Registration & Non-Invasive Management", () => {
    it("registers devices using app-generated non-invasive UUIDs", () => {
      const user = userRepo.create({
        id: "usr_dev_test",
        provider: "google",
        provider_user_id: "g_dev",
        email: "devuser@example.com",
        display_name: "Device User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: null,
      });

      const device = deviceRepo.upsert({
        id: "dev_rec_1",
        user_id: user.id,
        device_identifier: "dev_uuid_random_12345",
        device_name: "Work Laptop",
        platform: "win32",
        architecture: "x64",
        application_version: "1.0.0",
      });

      expect(device.device_identifier).toBe("dev_uuid_random_12345");
      expect(device.status).toBe("ACTIVE");
      expect(device.platform).toBe("win32");

      // Repeated upsert updates metadata and last_seen_at without duplicate key error
      const updated = deviceRepo.upsert({
        id: "dev_rec_1",
        user_id: user.id,
        device_identifier: "dev_uuid_random_12345",
        device_name: "Work Laptop Renamed",
        platform: "win32",
        architecture: "x64",
        application_version: "1.0.1",
      });

      expect(updated.device_name).toBe("Work Laptop Renamed");
      expect(updated.application_version).toBe("1.0.1");
    });
  });

  describe("5. Application Versions & Update Manifest", () => {
    it("accurately compares semver versions", () => {
      expect(compareSemver("1.1.0", "1.0.0")).toBe(1);
      expect(compareSemver("1.0.0", "1.1.0")).toBe(-1);
      expect(compareSemver("1.0.0", "1.0.0")).toBe(0);
      expect(compareSemver("v2.0.0", "1.9.9")).toBe(1);
      expect(compareSemver("1.0.10", "1.0.2")).toBe(1);
    });

    it("registers releases and finds latest version for platform/arch/channel", () => {
      versionRepo.create({
        id: "ver_1",
        version: "1.0.0",
        platform: "win32",
        architecture: "x64",
        release_channel: "STABLE",
        download_url: "https://releases.accountmanager.app/v1.0.0.zip",
        package_hash: "sha256_hash_1",
        package_size: 130000000,
        release_notes: "Initial launch",
        mandatory: false,
        published_at: Date.now() - 10000,
      });

      versionRepo.create({
        id: "ver_2",
        version: "1.1.0",
        platform: "win32",
        architecture: "x64",
        release_channel: "STABLE",
        download_url: "https://releases.accountmanager.app/v1.1.0.zip",
        package_hash: "sha256_hash_2",
        package_size: 132000000,
        release_notes: "Speed improvements\nSecurity updates",
        mandatory: true,
        published_at: Date.now(),
      });

      const latest = versionRepo.findLatest("win32", "x64", "STABLE");
      expect(latest).not.toBeNull();
      expect(latest?.version).toBe("1.1.0");
      expect(latest?.mandatory).toBe(true);
    });
  });

  it("serves backend health and the browser admin shell", async () => {
    const app = createApp({ db });
    const server = app.listen(0);
    const port = (server.address() as any).port;
    try {
      const health = await fetch(`http://localhost:${port}/api/v1/health`);
      expect(health.status).toBe(200);
      expect((await health.json() as any).success).toBe(true);

      const admin = await fetch(`http://localhost:${port}/atur`);
      expect(admin.status).toBe(200);
      expect(await admin.text()).toContain("Account Manager");

      const retired = await fetch(`http://localhost:${port}/admin`);
      expect(retired.status).toBe(404);
    } finally {
      server.close();
    }
  });

  it("persists and returns signed release metadata for update checks", async () => {
    const app = createApp({ db });
    const server = app.listen(0);
    const port = (server.address() as any).port;
    const baseUrl = `http://localhost:${port}/api/v1`;

    try {
      const adminUser = userRepo.create({
        id: "usr_signed_update",
        provider: "google",
        provider_user_id: "g_signed_update",
        email: "signed_update@example.com",
        display_name: "Signed Update Admin",
        avatar_url: null,
        role: "ADMIN",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });

      const adminToken = generateToken({
        id: adminUser.id,
        email: adminUser.email,
        role: adminUser.role,
        status: adminUser.status,
      });

      // Ephemeral test-only material: no private signing key is written to the repository.
      const signingKeys = generateKeyPairSync("ed25519");
      const wrongKeys = generateKeyPairSync("ed25519");
      const packageBytes = Buffer.from("test-only signed portable release package");
      const signature = sign(null, packageBytes, signingKeys.privateKey).toString("base64");
      const testPublicKey = signingKeys.publicKey.export({ type: "spki", format: "pem" }).toString();
      const wrongPublicKey = wrongKeys.publicKey.export({ type: "spki", format: "pem" }).toString();
      const versionRes = await fetch(`${baseUrl}/versions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          version: "2.1.0",
          platform: "win32",
          architecture: "x64",
          release_channel: "STABLE",
          download_url: "https://releases.accountmanager.app/v2.1.0.zip",
          package_hash: "a".repeat(64),
          package_size: 3456789,
          release_notes: "Signed release",
          mandatory: false,
          signature,
          signing_key_id: "test-ephemeral-ed25519",
          signature_algorithm: "ed25519",
        }),
      });

      expect(versionRes.status).toBe(201);
      const versionJson = await versionRes.json() as any;
      expect(versionJson.data.signature).toBe(signature);
      expect(versionJson.data.signing_key_id).toBe("test-ephemeral-ed25519");
      expect(versionJson.data.signature_algorithm).toBe("ed25519");

      const updateRes = await fetch(`${baseUrl}/updates/check?version=2.0.0&platform=win32&architecture=x64&channel=STABLE`);
      expect(updateRes.status).toBe(200);
      const updateJson = await updateRes.json() as any;
      expect(updateJson.data.update_available).toBe(true);
      expect(updateJson.data.package_hash).toBe("a".repeat(64));
      expect(updateJson.data.signature).toBe(signature);
      expect(updateJson.data.signing_key_id).toBe("test-ephemeral-ed25519");
      expect(updateJson.data.signature_algorithm).toBe("ed25519");
      expect(verifyUpdateSignature(packageBytes, updateJson.data.signature, testPublicKey)).toBe(true);
      expect(verifyUpdateSignature(Buffer.from("tampered package"), updateJson.data.signature, testPublicKey)).toBe(false);
      expect(verifyUpdateSignature(packageBytes, updateJson.data.signature, wrongPublicKey)).toBe(false);
    } finally {
      server.close();
    }
  });

  describe("6. Express API Layer & Security Middleware", () => {
    it("formats API errors consistently without exposing internal details", async () => {
      const app = createApp({ db });
      
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        // Request non-existent route
        const res = await fetch(`${baseUrl}/non_existent_route`);
        const json = await res.json() as any;

        expect(res.status).toBe(404);
        expect(json.success).toBe(false);
        expect(json.error).toBeDefined();
        expect(json.error.code).toBe("ROUTE_NOT_FOUND");
        expect(json.error.message).toBeDefined();
        expect(json.stack).toBeUndefined();
      } finally {
        server.close();
      }
    });

    it("enforces authentication and prevents normal USER from accessing ADMIN routes", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        // 1. Unauthenticated request to protected route -> 401
        const unauthRes = await fetch(`${baseUrl}/auth/me`);
        expect(unauthRes.status).toBe(401);

        // 2. Create standard user token
        const normalUser = userRepo.create({
          id: "usr_normal",
          provider: "google",
          provider_user_id: "g_norm",
          email: "normal@example.com",
          display_name: "Normal User",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });

        const userToken = generateToken({
          id: normalUser.id,
          email: normalUser.email,
          role: normalUser.role,
          status: normalUser.status,
        });

        // Fetch /auth/me with user token -> 200
        const meRes = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${userToken}` },
        });
        expect(meRes.status).toBe(200);
        const meJson = await meRes.json() as any;
        expect(meJson.data.id).toBe("usr_normal");

        // Attempt to create version (ADMIN only) with normal user token -> 403 Forbidden
        const adminRouteRes = await fetch(`${baseUrl}/versions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${userToken}`,
          },
          body: JSON.stringify({
            version: "2.0.0",
            download_url: "https://test.com",
            package_hash: "hash",
          }),
        });
        expect(adminRouteRes.status).toBe(403);

        // 3. Create ADMIN user token
        const adminUser = userRepo.create({
          id: "usr_admin",
          provider: "google",
          provider_user_id: "g_admin",
          email: "admin@example.com",
          display_name: "Admin User",
          avatar_url: null,
          role: "ADMIN",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });

        const adminToken = generateToken({
          id: adminUser.id,
          email: adminUser.email,
          role: adminUser.role,
          status: adminUser.status,
        });

        // Admin can publish version -> 201
        const adminPostRes = await fetch(`${baseUrl}/versions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            version: "2.0.0",
            platform: "win32",
            architecture: "x64",
            release_channel: "STABLE",
            download_url: "https://releases.accountmanager.app/v2.0.0.zip",
            package_hash: "sha256_hash_v2",
          }),
        });
        expect(adminPostRes.status).toBe(201);
      } finally {
        server.close();
      }
    });

    it("verifies license activation and enforces device activation limits", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        const user = userRepo.create({
          id: "usr_lic_flow",
          provider: "google",
          provider_user_id: "g_flow",
          email: "licflow@example.com",
          display_name: "Flow User",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });

        const token = generateToken({
          id: user.id,
          email: user.email,
          role: user.role,
          status: user.status,
        });

        const proPlan = planRepo.findByCode("PRO")!;
        const rawKey = "AM-PRO-FLOW-KEY-9999";
        licenseRepo.create({
          id: "lic_flow_1",
          rawKey,
          user_id: user.id,
          plan_id: proPlan.id,
          license_type: "SUBSCRIPTION",
          activation_limit: 1, // Limit strictly to 1 device
          status: "INACTIVE",
        });

        // Activate on Device 1 -> Success
        const act1 = await fetch(`${baseUrl}/licenses/activate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            license_key: rawKey,
            device_identifier: "dev_laptop_1",
            device_name: "Laptop 1",
          }),
        });
        expect(act1.status).toBe(200);
        const act1Json = await act1.json() as any;
        expect(act1Json.data.license.plan).toBe("PRO");
        expect(act1Json.data.features.unlimited_accounts).toBe(true);

        // Activate on Device 2 (exceeds limit 1) -> 400 Limit Reached
        const act2 = await fetch(`${baseUrl}/licenses/activate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            license_key: rawKey,
            device_identifier: "dev_desktop_2",
            device_name: "Desktop 2",
          }),
        });
        expect(act2.status).toBe(400);
        const act2Json = await act2.json() as any;
        expect(act2Json.error.code).toBe("ACTIVATION_LIMIT_REACHED");
      } finally {
        server.close();
      }
    });
  });

  describe("7. Desktop API Client Layer & Offline Fallback", () => {
    it("generates a persistent non-invasive device ID", () => {
      const client = new ApiClient("http://localhost:4000/api/v1");
      const deviceId = client.getDeviceId();
      expect(deviceId).toMatch(/^dev_[a-zA-Z0-9]+$/);
      
      // Subsequent calls return the same device ID
      const secondCall = client.getDeviceId();
      expect(secondCall).toBe(deviceId);
    });

    it("handles network failure gracefully with local entitlement fallback without crashing", async () => {
      // Connect to non-existent server port
      const client = new ApiClient("http://127.0.0.1:59999/api/v1");
      client.setAuthenticatedSession("offline-test-token", "offline_test_user");

      const updateManifest = await client.checkUpdate("1.0.0");
      expect(updateManifest.update_available).toBe(false);
      expect(updateManifest.current_version).toBe("1.0.0");

      const entitlement = await client.verifyLicense();
      expect(entitlement.license.plan).toBe("FREE");
      expect(entitlement.features.unlimited_groups).toBe(false);
    });
  });
});
