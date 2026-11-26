import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import express from "express";
import http from "http";
import {
  ApiClient,
  ApiClientError,
  AUTHORITATIVE_DENIAL_CODES,
  EntitlementCacheRecord,
} from "../desktop/electron/services/apiClient.js";
import {
  DeviceIdentityService,
  SimulatedStorageAdapter,
} from "../desktop/electron/services/deviceIdentityService.js";
import { AntiRollbackService } from "../desktop/electron/services/antiRollbackService.js";
import type { EntitlementPayload } from "../shared/api-types.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { createLicensesRoutes } from "../web/server/src/routes/licenses.routes.js";
import { createDevicesRoutes } from "../web/server/src/routes/devices.routes.js";
import { errorHandler } from "../web/server/src/middleware/errorHandler.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

const tempDirs: string[] = [];

function createTempDir(prefix = "account-manager-14e-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sampleProEntitlement(
  userId = "user_14e",
  deviceId = "dev_sample_14e",
  verifiedAt = Date.now(),
  licenseType: "SUBSCRIPTION" | "LIFETIME" = "SUBSCRIPTION",
  expiresAt: number | null = Date.now() + 30 * 24 * 60 * 60 * 1000
): EntitlementPayload {
  return {
    user: { id: userId, email: `${userId}@example.com`, display_name: userId, role: "USER" },
    license: {
      plan: "PRO",
      licenseType,
      status: "ACTIVE",
      activatedAt: verifiedAt - 1000,
      expiresAt: licenseType === "LIFETIME" ? null : expiresAt,
    },
    device: { device_id: deviceId, status: "ACTIVE", registered: true },
    limits: { accounts: null, groups: null, presets: null, devices: 1 },
    features: {
      unlimited_groups: true,
      unlimited_accounts: true,
      unlimited_presets: true,
      unlimited_devices: false,
      max_groups: 999999,
      max_accounts: 999999,
      max_presets: 999999,
      max_devices: 1,
    },
    verified_at: verifiedAt,
  };
}

describe("Phase 14E — Device Identity & Offline Licensing Hardening", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const dir of tempDirs.splice(0)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  // ==========================================================================
  // 1. DEVICE IDENTITY, OS-PROTECTED STORAGE & CLONING RESISTANCE
  // ==========================================================================
  describe("Device Identity & Cloning Resistance", () => {
    it("generates a high-entropy identity and derives a stable public device ID", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const service = new DeviceIdentityService(dir, adapter);

      const secret = service.getDeviceSecret();
      const publicId = service.getPublicDeviceId();

      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      expect(publicId).toMatch(/^dev_[0-9a-f]{32}$/);
      expect(publicId).toBe(DeviceIdentityService.derivePublicId(secret));

      // Check encrypted identity file exists
      const encPath = path.join(dir, "device_identity.enc");
      expect(fs.existsSync(encPath)).toBe(true);

      // Check plaintext display file exists
      const displayPath = path.join(dir, "device_id.txt");
      expect(fs.existsSync(displayPath)).toBe(true);
      expect(fs.readFileSync(displayPath, "utf8").trim()).toBe(publicId);
    });

    it("same machine + same user: reuses existing identity without changes", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");

      const service1 = new DeviceIdentityService(dir, adapter);
      const secret1 = service1.getDeviceSecret();
      const publicId1 = service1.getPublicDeviceId();

      // Restart application simulation on same machine and user
      const service2 = new DeviceIdentityService(dir, adapter);
      const secret2 = service2.getDeviceSecret();
      const publicId2 = service2.getPublicDeviceId();

      expect(secret2).toBe(secret1);
      expect(publicId2).toBe(publicId1);
    });

    it("adopts a legacy display-only identity once and keeps it stable after restart", () => {
      const dir = createTempDir();
      const legacyPublicId = "dev_legacyinstallation1234567890abcd";
      fs.writeFileSync(path.join(dir, "device_id.txt"), legacyPublicId, "utf8");
      const adapter = new SimulatedStorageAdapter("legacy-machine", "legacy-user");

      const firstStart = new DeviceIdentityService(dir, adapter);
      const firstSecret = firstStart.getDeviceSecret();
      expect(firstStart.getPublicDeviceId()).toBe(legacyPublicId);
      expect(fs.existsSync(path.join(dir, "device_identity.enc"))).toBe(true);

      const restart = new DeviceIdentityService(dir, adapter);
      expect(restart.getPublicDeviceId()).toBe(legacyPublicId);
      expect(restart.getDeviceSecret()).toBe(firstSecret);
    });

    it("does not regenerate a legacy public ID while OS protection is temporarily unavailable", () => {
      const dir = createTempDir();
      const legacyPublicId = "dev_portablelegacy1234567890abcdef";
      fs.writeFileSync(path.join(dir, "device_id.txt"), legacyPublicId, "utf8");
      const adapter = new SimulatedStorageAdapter("portable-machine", "portable-user", false);
      const earlyStart = new DeviceIdentityService(dir, adapter);

      expect(earlyStart.getPublicDeviceId()).toBe(legacyPublicId);
      expect(fs.existsSync(path.join(dir, "device_identity.enc"))).toBe(false);

      adapter.setAvailable(true);
      earlyStart.ensurePersisted();
      const restart = new DeviceIdentityService(dir, adapter);
      expect(restart.getPublicDeviceId()).toBe(legacyPublicId);
      expect(restart.getDeviceSecret()).toBe(earlyStart.getDeviceSecret());
    });

    it("same machine + different user: DPAPI fails and safely reprovisions new identity", () => {
      const dir = createTempDir();
      // Provision under Windows user 1
      const adapterUser1 = new SimulatedStorageAdapter("machine-1", "user-1");
      const serviceUser1 = new DeviceIdentityService(dir, adapterUser1);
      const idUser1 = serviceUser1.getPublicDeviceId();

      // Launch under Windows user 2 on the same machine
      const adapterUser2 = new SimulatedStorageAdapter("machine-1", "user-2");
      const serviceUser2 = new DeviceIdentityService(dir, adapterUser2);
      const idUser2 = serviceUser2.getPublicDeviceId();

      expect(idUser2).not.toBe(idUser1);
      expect(idUser2).toMatch(/^dev_[0-9a-f]{32}$/);
    });

    it("different machine: copying Data/ fails DPAPI decryption and reprovisions without cloning slot", () => {
      const machine1Dir = createTempDir();
      const adapterMachine1 = new SimulatedStorageAdapter("machine-1", "user-1");
      const serviceMachine1 = new DeviceIdentityService(machine1Dir, adapterMachine1);
      const idMachine1 = serviceMachine1.getPublicDeviceId();

      // Copy entire Data/ to machine 2
      const machine2Dir = createTempDir();
      fs.cpSync(machine1Dir, machine2Dir, { recursive: true });

      // Launch on machine 2
      const adapterMachine2 = new SimulatedStorageAdapter("machine-2", "user-1");
      const serviceMachine2 = new DeviceIdentityService(machine2Dir, adapterMachine2);
      const idMachine2 = serviceMachine2.getPublicDeviceId();

      expect(idMachine2).not.toBe(idMachine1);
      expect(idMachine2).toMatch(/^dev_[0-9a-f]{32}$/);

      // Verify display file on machine 2 was rewritten to new identity
      const machine2DisplayPath = path.join(machine2Dir, "device_id.txt");
      expect(fs.readFileSync(machine2DisplayPath, "utf8").trim()).toBe(idMachine2);
    });

    it("recovers and overwrites tampered or deleted plaintext device_id.txt", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const service = new DeviceIdentityService(dir, adapter);
      const authoritativeId = service.getPublicDeviceId();

      const displayPath = path.join(dir, "device_id.txt");

      // Case 1: User edits device_id.txt manually in Notepad
      fs.writeFileSync(displayPath, "dev_fake_manual_id_1234567890abcdef", "utf8");
      const reloadedService1 = new DeviceIdentityService(dir, adapter);
      expect(reloadedService1.getPublicDeviceId()).toBe(authoritativeId);
      expect(fs.readFileSync(displayPath, "utf8").trim()).toBe(authoritativeId);

      // Case 2: User deletes device_id.txt
      fs.unlinkSync(displayPath);
      const reloadedService2 = new DeviceIdentityService(dir, adapter);
      expect(reloadedService2.getPublicDeviceId()).toBe(authoritativeId);
      expect(fs.existsSync(displayPath)).toBe(true);
      expect(fs.readFileSync(displayPath, "utf8").trim()).toBe(authoritativeId);
    });

    it("handles OS protection unavailable safely without storing plaintext secret", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1", false); // disabled
      const service = new DeviceIdentityService(dir, adapter);

      const secret = service.getDeviceSecret();
      const publicId = service.getPublicDeviceId();

      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      expect(publicId).toMatch(/^dev_[0-9a-f]{32}$/);

      // Locked requirement: never silently store secret plaintext when OS protection unavailable
      const encPath = path.join(dir, "device_identity.enc");
      expect(fs.existsSync(encPath)).toBe(false);
    });

    it("preserves identity without reprovisioning when adapter is temporarily unavailable before ready", () => {
      const dir = createTempDir();
      const adapterAvailable = new SimulatedStorageAdapter("machine-1", "user-1", true);
      const initialService = new DeviceIdentityService(dir, adapterAvailable);
      const initialPublicId = initialService.getPublicDeviceId();

      // Simulate app restart where adapter is temporarily unavailable before app.whenReady()
      const adapterUnavailable = new SimulatedStorageAdapter("machine-1", "user-1", false);
      const startupService = new DeviceIdentityService(dir, adapterUnavailable);

      // Early call before ready returns stable public ID from display file without reprovisioning
      expect(startupService.getPublicDeviceId()).toBe(initialPublicId);

      // Now app.whenReady() fires and adapter becomes available
      adapterUnavailable.setAvailable(true);
      startupService.ensurePersisted();

      // Identity decrypted from encPath matches initial identity exactly
      expect(startupService.getPublicDeviceId()).toBe(initialPublicId);
      expect(startupService.getDeviceSecret()).toBe(initialService.getDeviceSecret());
    });
  });

  // ==========================================================================
  // 2. OFFLINE CACHE INTEGRITY (HMAC) & SEPARATE ANTI-ROLLBACK STATE
  // ==========================================================================
  describe("Offline Cache Integrity & Anti-Rollback", () => {
    it("saves and reads valid cache protected by HMAC envelope", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const entitlement = sampleProEntitlement("user_14e", client.getDeviceId());
      client.saveCachedEntitlement(entitlement);

      const cached = client.getCachedEntitlement();
      expect(cached).not.toBeNull();
      expect(cached?.license.plan).toBe("PRO");
      expect(cached?.user.id).toBe("user_14e");
    });

    it("rejects cache when content (plan tier, limits, or dates) is tampered", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const entitlement = sampleProEntitlement("user_14e", client.getDeviceId());
      client.saveCachedEntitlement(entitlement);

      const cachePath = client.getEntitlementCachePath();
      const rawRecord: EntitlementCacheRecord = JSON.parse(fs.readFileSync(cachePath, "utf8"));

      // Tamper plan
      rawRecord.entitlement.license.plan = "FREE";
      fs.writeFileSync(cachePath, JSON.stringify(rawRecord, null, 2), "utf8");
      expect(client.getCachedEntitlement()).toBeNull();

      // Tamper limits
      rawRecord.entitlement.limits.accounts = 999999;
      fs.writeFileSync(cachePath, JSON.stringify(rawRecord, null, 2), "utf8");
      expect(client.getCachedEntitlement()).toBeNull();
    });

    it("rejects cache bound to a different device identifier (cross-machine cache copy)", () => {
      const dirA = createTempDir();
      const clientA = new ApiClient("http://platform.invalid/api/v1", dirA, new SimulatedStorageAdapter("machine-A", "user-1"));
      clientA.setAuthenticatedSession("token_14e", "user_14e");
      clientA.saveCachedEntitlement(sampleProEntitlement("user_14e", clientA.getDeviceId()));

      // Copy cache file to Machine B
      const dirB = createTempDir();
      const clientB = new ApiClient("http://platform.invalid/api/v1", dirB, new SimulatedStorageAdapter("machine-B", "user-1"));
      clientB.setAuthenticatedSession("token_14e", "user_14e");
      fs.copyFileSync(clientA.getEntitlementCachePath(), clientB.getEntitlementCachePath());

      // Machine B must reject Machine A's cache (device ID mismatch and HMAC key mismatch)
      expect(clientB.getCachedEntitlement()).toBeNull();
    });

    it("anti-rollback: rejects replayed older cache snapshots against newer anti-rollback state", () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const now = Date.now();

      // Generation 1: Server check-in 5 days ago
      const entGen1 = sampleProEntitlement("user_14e", client.getDeviceId(), now - 5 * 86400000);
      client.saveCachedEntitlement(entGen1);
      const cachePath = client.getEntitlementCachePath();
      const snapshotGen1 = fs.readFileSync(cachePath, "utf8");

      // Generation 2: Server check-in today
      const entGen2 = sampleProEntitlement("user_14e", client.getDeviceId(), now);
      client.saveCachedEntitlement(entGen2);
      expect(client.getCachedEntitlement()?.verified_at).toBe(now);

      // Attacker replays snapshot from Gen 1 over the cache file
      fs.writeFileSync(cachePath, snapshotGen1, "utf8");

      // Anti-rollback service detects that Gen 1 is superseded by Gen 2
      expect(client.getCachedEntitlement()).toBeNull();
    });
  });

  // ==========================================================================
  // 3. OFFLINE GRACE POLICY & CLOCK ROLLBACK RESISTANCE
  // ==========================================================================
  describe("Offline Grace Policy & Clock Rollback", () => {
    it("offline within 14-day grace: honors cached PRO on transport error", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const serverTime = Date.now() - 5 * 86400000; // 5 days ago
      client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId(), serverTime));

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

      const res = await client.verifyLicense();
      expect(res.license.plan).toBe("PRO");
    });

    it("offline beyond 14-day grace: safely degrades to non-destructive FREE fallback", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const serverTime = Date.now() - 15 * 86400000; // 15 days ago (grace expired)
      client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId(), serverTime));

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

      const res = await client.verifyLicense();
      expect(res.license.plan).toBe("FREE");
      expect(res.limits.accounts).toBe(10);
      expect(res.limits.groups).toBe(5);
    });

    it("clock rollback: allows minor drift (< 60s) but rejects significant rollback (> 60s)", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const baseTime = Date.now();
      client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId(), baseTime));

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

      // Test 1: Minor NTP correction (30s backward) -> tolerated
      vi.spyOn(Date, "now").mockReturnValue(baseTime - 30_000);
      const minorDriftRes = await client.verifyLicense();
      expect(minorDriftRes.license.plan).toBe("PRO");

      // Test 2: Significant clock rollback (2 hours backward) -> rejected
      vi.spyOn(Date, "now").mockReturnValue(baseTime - 7_200_000);
      const rollbackRes = await client.verifyLicense();
      expect(rollbackRes.license.plan).toBe("FREE");
    });

    it("lifetime offline beyond 14 days: permanent license never degrades to FREE", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const serverTime = Date.now() - 400 * 86400000; // last verified over a year ago
      client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId(), serverTime, "LIFETIME", null));

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

      const res = await client.verifyLicense();
      expect(res.license.plan).toBe("PRO");
      expect(res.license.licenseType).toBe("LIFETIME");
      expect(res.limits.accounts).toBeNull();
    });

    it("lifetime offline semantics: valid within grace without subscription expiry semantics", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const serverTime = Date.now() - 3 * 86400000;
      // Lifetime license has expiresAt = null
      client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId(), serverTime, "LIFETIME", null));

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

      const res = await client.verifyLicense();
      expect(res.license.plan).toBe("PRO");
      expect(res.license.licenseType).toBe("LIFETIME");
      expect(res.license.expiresAt).toBeNull();
    });

    it("subscription expired offline: degrades to FREE even if within 14 days of check-in", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      const now = Date.now();
      const serverTime = now - 2 * 86400000; // checked in 2 days ago
      const subscriptionExpiry = now - 3600000; // expired 1 hour ago

      client.saveCachedEntitlement(
        sampleProEntitlement("user_14e", client.getDeviceId(), serverTime, "SUBSCRIPTION", subscriptionExpiry)
      );

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

      const res = await client.verifyLicense();
      expect(res.license.plan).toBe("FREE");
    });
  });

  // ==========================================================================
  // 4. AUTHORITATIVE SERVER DENIAL CLASSIFICATION
  // ==========================================================================
  describe("Authoritative Server Denial Classification", () => {
    it.each(Array.from(AUTHORITATIVE_DENIAL_CODES))(
      "clears cache and re-throws authoritative code: %s",
      async (code) => {
        const dir = createTempDir();
        const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
        const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
        client.setAuthenticatedSession("token_14e", "user_14e");

        client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId()));
        expect(client.getCachedEntitlement()).not.toBeNull();

        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            new Response(
              JSON.stringify({ success: false, error: { code, message: "Authoritative denial" } }),
              { status: 403, headers: { "Content-Type": "application/json" } }
            )
          )
        );

        await expect(client.verifyLicense()).rejects.toMatchObject({ code });
        expect(client.getCachedEntitlement()).toBeNull();
      }
    );

    it("server unavailable (503) evaluates valid offline cache rather than purging", async () => {
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("machine-1", "user-1");
      const client = new ApiClient("http://platform.invalid/api/v1", dir, adapter);
      client.setAuthenticatedSession("token_14e", "user_14e");

      client.saveCachedEntitlement(sampleProEntitlement("user_14e", client.getDeviceId()));

      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({ success: false, error: { code: "HTTP_503", message: "Gateway Unavailable" } }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          )
        )
      );

      const res = await client.verifyLicense();
      expect(res.license.plan).toBe("PRO");
    });
  });

  // ==========================================================================
  // 5. SERVER-SIDE CAPACITY & RELEASE ENDPOINT INTEGRATION
  // ==========================================================================
  describe("Server-Side Capacity Enforcement & Release Integration", () => {
    let db: Database.Database;
    let users: UserRepository;
    let plans: PlanRepository;
    let licenses: LicenseRepository;
    let devices: DeviceRepository;
    let server: http.Server;
    let baseUrl: string;
    let token: string;
    const userId = "user_capacity_14e";

    beforeEach(async () => {
      process.env.JWT_SECRET = "phase14e_test_secret_longer_than_32_characters";
      db = new Database(":memory:");
      runMigrations(db);
      users = new UserRepository(db);
      plans = new PlanRepository(db);
      licenses = new LicenseRepository(db);
      devices = new DeviceRepository(db);

      const user = users.create({
        id: userId,
        provider: "google",
        provider_user_id: "google_14e",
        email: "capacity14e@example.com",
        display_name: "Capacity User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
      token = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });

      const app = express();
      app.locals.userRepo = users;
      app.use(express.json());
      app.use("/licenses", createLicensesRoutes(licenses, plans, devices, users, db));
      app.use("/devices", createDevicesRoutes(devices, licenses, plans, users, db));
      app.use(errorHandler);

      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
          resolve();
        });
      });
    });

    afterEach(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    });

    it("enforces activation_limit = 1 across multiple machines and supports clean release", async () => {
      // 1. Create a 1-device PRO license
      const rawKey = "AM-PRO-14E-LIMIT1";
      licenses.create({
        id: "lic_14e_limit1",
        rawKey,
        user_id: userId,
        plan_id: plans.findByCode("PRO")!.id,
        license_type: "LIFETIME",
        activation_limit: 1,
        status: "INACTIVE",
      });

      // 2. Machine A activates license
      const clientA = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-A", "user-1"));
      clientA.setAuthenticatedSession(token, userId);
      const resA = await clientA.activateLicense(rawKey, "Work PC");
      expect(resA.license.plan).toBe("PRO");
      expect(resA.device.registered).toBe(true);

      // 3. Machine B (copied Data/ or second PC) attempts activation -> REJECTED
      const clientB = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-B", "user-1"));
      clientB.setAuthenticatedSession(token, userId);
      await expect(clientB.activateLicense(rawKey, "Laptop")).rejects.toMatchObject({
        code: "ACTIVATION_LIMIT_REACHED",
      });

      // 4. Machine A releases device
      const released = await clientA.deactivateDevice();
      expect(released).toBe(true);
      expect(clientA.getCachedEntitlement()).toBeNull();

      // 5. Machine B now activates successfully
      const resB = await clientB.activateLicense(rawKey, "Laptop");
      expect(resB.license.plan).toBe("PRO");
      expect(resB.device.registered).toBe(true);
    });

    it("reuses one binding at capacity and updates it to the canonical runtime version", async () => {
      const rawKey = "AM-PRO-14E-SAME-DEVICE";
      const license = licenses.create({
        id: "lic_14e_same_device",
        rawKey,
        user_id: userId,
        plan_id: plans.findByCode("PRO")!.id,
        license_type: "LIFETIME",
        activation_limit: 1,
        status: "INACTIVE",
      });
      const dir = createTempDir();
      const adapter = new SimulatedStorageAdapter("same-pc", "same-user");
      const oldClient = new ApiClient(baseUrl.replace("/api/v1", ""), dir, adapter, "1.1.0");
      oldClient.setAuthenticatedSession(token, userId);
      await oldClient.activateLicense(rawKey, "Same PC");

      const restartedClient = new ApiClient(baseUrl.replace("/api/v1", ""), dir, adapter, "1.2.0");
      restartedClient.setAuthenticatedSession(token, userId);
      const entitlement = await restartedClient.verifyLicense();
      const bindings = devices.findByLicenseId(license.id);

      expect(entitlement.license.plan).toBe("PRO");
      expect(bindings).toHaveLength(1);
      expect(bindings[0].application_version).toBe("1.2.0");
      expect(bindings[0].device_identifier).toBe(oldClient.getDeviceId());
    });

    it("supports PRO with activation_limit > 1 across distinct machines", async () => {
      const rawKey = "AM-PRO-14E-LIMIT3";
      licenses.create({
        id: "lic_14e_limit3",
        rawKey,
        user_id: userId,
        plan_id: plans.findByCode("PRO")!.id,
        license_type: "LIFETIME",
        activation_limit: 3,
        status: "INACTIVE",
      });

      const client1 = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-1", "user-1"));
      client1.setAuthenticatedSession(token, userId);
      await client1.activateLicense(rawKey, "PC 1");

      const client2 = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-2", "user-1"));
      client2.setAuthenticatedSession(token, userId);
      await client2.activateLicense(rawKey, "PC 2");

      const client3 = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-3", "user-1"));
      client3.setAuthenticatedSession(token, userId);
      await client3.activateLicense(rawKey, "PC 3");

      // 4th machine should exceed limit
      const client4 = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-4", "user-1"));
      client4.setAuthenticatedSession(token, userId);
      await expect(client4.activateLicense(rawKey, "PC 4")).rejects.toMatchObject({
        code: "ACTIVATION_LIMIT_REACHED",
      });
    });

    it("auto-cleans stale devices (>30 days inactive) to free activation slots", async () => {
      const rawKey = "AM-PRO-14E-STALE-CLEANUP";
      const lic = licenses.create({
        id: "lic_14e_stale",
        rawKey,
        user_id: userId,
        plan_id: plans.findByCode("PRO")!.id,
        license_type: "LIFETIME",
        activation_limit: 1, // Limit of 1
        status: "INACTIVE",
      });

      // Machine 1 activates
      const client1 = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-old", "user-1"));
      client1.setAuthenticatedSession(token, userId);
      await client1.activateLicense(rawKey, "Old Machine");

      // Verify active count is 1
      expect(devices.countActiveByLicense(lic.id)).toBe(1);

      // Simulate Machine 1 becoming stale (>30 days ago)
      const thirtyFiveDaysAgo = Date.now() - (35 * 24 * 60 * 60 * 1000);
      const activeDev = devices.findByLicenseId(lic.id)[0];
      db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(thirtyFiveDaysAgo, activeDev.id);

      // Machine 2 checks in / activates — should auto-release stale Machine 1 and succeed!
      const client2 = new ApiClient(baseUrl.replace("/api/v1", ""), createTempDir(), new SimulatedStorageAdapter("pc-new", "user-1"));
      client2.setAuthenticatedSession(token, userId);
      const res = await client2.activateLicense(rawKey, "New Machine");

      expect(res.license.plan).toBe("PRO");
      expect(devices.countActiveByLicense(lic.id)).toBe(1);
      const oldDevAfter = devices.findById(activeDev.id);
      expect(oldDevAfter?.status).toBe("DEACTIVATED");
    });
  });
});
