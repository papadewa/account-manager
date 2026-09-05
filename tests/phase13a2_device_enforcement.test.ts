import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import express from "express";
import http from "http";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { createDevicesRoutes } from "../web/server/src/routes/devices.routes.js";
import { createLicensesRoutes } from "../web/server/src/routes/licenses.routes.js";
import { errorHandler } from "../web/server/src/middleware/errorHandler.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { parseActivationLimit } from "../web/server/src/services/licensePolicy.js";

describe("Phase 13A.2 — device enforcement and transactional check-in", () => {
  let db: Database.Database;
  let users: UserRepository;
  let plans: PlanRepository;
  let licenses: LicenseRepository;
  let devices: DeviceRepository;
  let server: http.Server;
  let baseUrl: string;
  let token: string;
  const userId = "user_phase13a2";

  beforeEach(async () => {
    process.env.JWT_SECRET = "phase13a2_test_secret_longer_than_32_characters";
    db = new Database(":memory:");
    runMigrations(db);
    users = new UserRepository(db);
    plans = new PlanRepository(db);
    licenses = new LicenseRepository(db);
    devices = new DeviceRepository(db);
    const user = users.create({
      id: userId,
      provider: "google",
      provider_user_id: "google_phase13a2",
      email: "phase13a2@example.com",
      display_name: "Phase 13A.2 User",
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
    await new Promise<void>(resolve => {
      server = app.listen(0, "127.0.0.1", () => {
        baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
  });

  const authHeaders = () => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  });

  function createProLicense(rawKey: string, limit: number, status: "INACTIVE" | "ACTIVE" = "INACTIVE") {
    return licenses.create({
      id: `lic_${rawKey.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
      rawKey,
      user_id: userId,
      plan_id: plans.findByCode("PRO")!.id,
      license_type: "LIFETIME",
      activation_limit: limit,
      status,
      activated_at: status === "ACTIVE" ? Date.now() : null,
    });
  }

  async function activate(rawKey: string, deviceId: string) {
    return fetch(`${baseUrl}/licenses/activate`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ license_key: rawKey, device_identifier: deviceId, device_name: deviceId }),
    });
  }

  async function verify(deviceId: string) {
    return fetch(`${baseUrl}/licenses/verify`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ device_identifier: deviceId }),
    });
  }

  it("enforces the numeric PRO limit across activate, verify and devices/register", async () => {
    const rawKey = "AM-PRO-PHASE13A2-LIMIT1";
    const license = createProLicense(rawKey, 1);

    const first = await activate(rawKey, "device-A");
    expect(first.status).toBe(200);
    const firstBody = await first.json() as any;
    expect(firstBody.data.limits.devices).toBe(1);
    expect(firstBody.data.features.unlimited_devices).toBe(false);

    const heartbeat = await verify("device-A");
    expect(heartbeat.status).toBe(200);
    const heartbeatBody = await heartbeat.json() as any;
    expect(heartbeatBody.data.license.plan).toBe("PRO");
    expect(heartbeatBody.data.device.registered).toBe(true);
    expect(devices.findByUserAndIdentifier(userId, "device-A")?.status).toBe("ACTIVE");
    expect(devices.countActiveByLicense(license.id)).toBe(1);
    expect(licenses.findById(license.id)!.activated_devices).toBe(1);

    licenses.setActivatedDevices(license.id, 0);
    const second = await verify("device-B");
    expect(second.status).toBe(400);
    expect((await second.json() as any).error.code).toBe("ACTIVATION_LIMIT_REACHED");
    expect(licenses.findById(license.id)!.activated_devices).toBe(1);

    const bypass = await fetch(`${baseUrl}/devices/register`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ device_identifier: "device-C" }),
    });
    expect(bypass.status).toBe(400);
    expect((await bypass.json() as any).error.code).toBe("ACTIVATION_LIMIT_REACHED");
    expect(devices.countActiveByLicense(license.id)).toBe(1);
  });

  it("allows a released device only while a slot is available", async () => {
    const rawKey = "AM-PRO-PHASE13A2-RELEASE";
    const license = createProLicense(rawKey, 1);
    expect((await activate(rawKey, "device-A")).status).toBe(200);

    const released = await fetch(`${baseUrl}/licenses/deactivate`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ device_identifier: "device-A" }),
    });
    expect(released.status).toBe(200);
    expect(licenses.findById(license.id)!.activated_devices).toBe(0);
    const repeatedRelease = await fetch(`${baseUrl}/licenses/deactivate`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ device_identifier: "device-A" }),
    });
    expect(repeatedRelease.status).toBe(200);
    expect(licenses.findById(license.id)!.activated_devices).toBe(0);

    expect((await verify("device-B")).status).toBe(200);
    const retryReleased = await verify("device-A");
    expect(retryReleased.status).toBe(400);
    expect(devices.countActiveByLicense(license.id)).toBe(1);
  });

  it("reconciles a stale counter from actual active rows and serializes competing slots", async () => {
    const rawKey = "AM-PRO-PHASE13A2-CONCURRENT";
    const license = createProLicense(rawKey, 2);
    expect((await activate(rawKey, "device-A")).status).toBe(200);
    licenses.setActivatedDevices(license.id, 0);

    const [b, c] = await Promise.all([verify("device-B"), verify("device-C")]);
    expect([b.status, c.status].sort()).toEqual([200, 400]);
    expect(devices.countActiveByLicense(license.id)).toBe(2);
    expect(licenses.findById(license.id)!.activated_devices).toBe(2);
  });

  it("rolls back user binding and first activation when capacity fails", async () => {
    const rawKey = "AM-PRO-PHASE13A2-ROLLBACK";
    const license = licenses.create({
      id: "lic_phase13a2_rollback",
      rawKey,
      user_id: null,
      plan_id: plans.findByCode("PRO")!.id,
      license_type: "LIFETIME",
      activation_limit: 1,
      status: "INACTIVE",
      activated_at: null,
    });
    // Simulate an old inconsistent database: an active row occupies the
    // license while its user binding and counter are stale.
    devices.upsertAuthorized({
      id: "dev_old_occupant",
      user_id: userId,
      license_id: license.id,
      device_identifier: "old-device",
      device_name: "Old Device",
      platform: "win32",
      architecture: "x64",
      application_version: "1.0.0",
    });
    licenses.setActivatedDevices(license.id, 0);

    const denied = await activate(rawKey, "new-device");
    expect(denied.status).toBe(400);
    const after = licenses.findById(license.id)!;
    expect(after.user_id).toBeNull();
    expect(after.status).toBe("INACTIVE");
    expect(after.activated_at).toBeNull();
    expect(after.activated_devices).toBe(1);
  });

  it("accepts only safe integer activation limits from 1 through 999", () => {
    expect(parseActivationLimit(undefined)).toBe(1);
    expect(parseActivationLimit(1)).toBe(1);
    expect(parseActivationLimit(999)).toBe(999);
    for (const invalid of [0, -1, 1.5, 1000, Number.MAX_SAFE_INTEGER + 1, "5", null]) {
      expect(() => parseActivationLimit(invalid)).toThrowError(/safe integer between 1 and 999/);
    }
  });

  it("rejects invalid activation_limit values at the authenticated admin issuance route", async () => {
    users.updateRole(userId, "ADMIN");
    const admin = users.findById(userId)!;
    token = generateToken({ id: admin.id, email: admin.email, role: admin.role, status: admin.status });

    for (const activationLimit of [0, 1.5, 1000]) {
      const response = await fetch(`${baseUrl}/licenses/admin/generate`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "LIFETIME",
          activation_limit: activationLimit,
          target_user_id: userId,
        }),
      });
      expect(response.status).toBe(400);
      expect((await response.json() as any).error.code).toBe("INVALID_ACTIVATION_LIMIT");
    }

    for (const activationLimit of [1, 999]) {
      const response = await fetch(`${baseUrl}/licenses/admin/generate`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          plan_code: "PRO",
          license_type: "LIFETIME",
          activation_limit: activationLimit,
          target_user_id: userId,
        }),
      });
      expect(response.status).toBe(200);
      expect((await response.json() as any).data.activation_limit).toBe(activationLimit);
    }
  });

  it("persists explicit device limits for monthly, yearly and lifetime licenses", () => {
    const plan = plans.findByCode("PRO")!;
    for (const [index, fixture] of ([
      ["SUBSCRIPTION", "MONTHLY", 2],
      ["SUBSCRIPTION", "YEARLY", 3],
      ["LIFETIME", null, 4],
    ] as const).entries()) {
      const [licenseType, billingCycle, activationLimit] = fixture;
      const created = licenses.create({
        id: `lic_limit_persistence_${index}`,
        rawKey: `AM-PRO-LIMIT-PERSIST-${index}`,
        user_id: userId,
        plan_id: plan.id,
        license_type: licenseType,
        billing_cycle: billingCycle,
        activation_limit: activationLimit,
        status: "INACTIVE",
      });
      expect(created.activation_limit).toBe(activationLimit);
      expect(licenses.findById(created.id)?.activation_limit).toBe(activationLimit);
    }
  });

  it("keeps backend activation authentication mandatory", async () => {
    const response = await fetch(`${baseUrl}/licenses/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ license_key: "AM-PRO-NO-AUTH", device_identifier: "anonymous-device" }),
    });
    expect(response.status).toBe(401);
    expect((await response.json() as any).error.code).toBe("UNAUTHORIZED");
  });
});
