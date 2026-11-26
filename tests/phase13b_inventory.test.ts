import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { runMigrations, rollbackAll } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { AuditRepository } from "../web/server/src/repositories/auditRepository.js";
import { LicenseInventoryService, parseBatchQuantity, resolveInventoryProduct } from "../web/server/src/services/licenseInventoryService.js";
import { createApp } from "../web/server/src/app.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

describe("Phase 13B — license inventory, batch generation, and sales allocation", () => {
  let db: Database.Database;
  let users: UserRepository;
  let licenses: LicenseRepository;
  let plans: PlanRepository;
  let audit: AuditRepository;
  let admin: ReturnType<UserRepository["create"]>;
  let adminToken: string;
  let service: LicenseInventoryService;
  let server: any;
  let baseUrl = "";

  beforeEach(async () => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    users = new UserRepository(db);
    licenses = new LicenseRepository(db);
    plans = new PlanRepository(db);
    audit = new AuditRepository(db);
    admin = users.create({
      id: "usr_phase13b_admin", provider: "google", provider_user_id: `g_${uuidv4()}`,
      email: "phase13b-admin@example.com", display_name: "Phase 13B Admin", avatar_url: null,
      role: "ADMIN", status: "ACTIVE", last_login_at: Date.now(),
    });
    adminToken = generateToken({ id: admin.id, email: admin.email, role: admin.role, status: admin.status });
    service = new LicenseInventoryService(db, licenses, plans, audit);
    const app = createApp({ db });
    await new Promise<void>(resolve => {
      server = app.listen(0, "127.0.0.1", () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (db.open) { rollbackAll(db); db.close(); }
  });

  function generate(product = "PRO_MONTHLY", quantity = 3, activationLimit = 1) {
    return service.generateBatch({
      adminUserId: admin.id, product, quantity, activationLimit, salesChannelCode: "TOKOTELEGRAM",
    });
  }

  function makeUser(email: string) {
    const user = users.create({
      id: `usr_${uuidv4().replace(/-/g, "").slice(0, 16)}`, provider: "google", provider_user_id: `g_${uuidv4()}`,
      email, display_name: email, avatar_url: null, role: "USER", status: "ACTIVE", last_login_at: Date.now(),
    });
    const token = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
    return { user, token };
  }

  it("applies migration 007 idempotently, seeds only the provider-agnostic TokoTelegram channel, and preserves lifecycle statuses", () => {
    expect(runMigrations(db).applied).toEqual([]);
    const migration = db.prepare("SELECT name FROM migrations WHERE name = '007_license_inventory'").get();
    expect(migration).toBeTruthy();
    expect(service.channels.list()).toMatchObject([{ code: "TOKOTELEGRAM", status: "ACTIVE" }]);
    const licenseSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='licenses'").get() as any).sql;
    expect(licenseSql).not.toContain("RESERVED_FOR_SALE");
    expect(licenseSql).toContain("REVOKED");
    expect(db.prepare("PRAGMA table_info(licenses)").all()).toEqual(expect.arrayContaining([expect.objectContaining({ name: "generation_batch_id" })]));
  });

  it("upgrades a migration-006-shaped database without changing legacy license data", () => {
    const upgradeDb = new Database(":memory:");
    upgradeDb.pragma("foreign_keys = ON");
    runMigrations(upgradeDb);
    upgradeDb.pragma("foreign_keys = OFF");
    upgradeDb.exec(`
      DROP TABLE license_allocations;
      DROP INDEX idx_licenses_generation_batch;
      DROP TABLE license_batches;
      DROP TABLE sales_channels;
      ALTER TABLE licenses DROP COLUMN generation_batch_id;
      DELETE FROM migrations WHERE name = '007_license_inventory';
    `);
    upgradeDb.pragma("foreign_keys = ON");
    const before = upgradeDb.prepare("SELECT COUNT(*) AS count FROM plans").get();
    expect(runMigrations(upgradeDb).applied).toEqual(["007_license_inventory"]);
    expect(upgradeDb.prepare("SELECT COUNT(*) AS count FROM plans").get()).toEqual(before);
    expect((upgradeDb.prepare("SELECT code FROM sales_channels").get() as any).code).toBe("TOKOTELEGRAM");
    rollbackAll(upgradeDb);
    upgradeDb.close();
  });

  it("accepts only the three locked PRO products and bounded numeric policy", () => {
    expect(resolveInventoryProduct("PRO_MONTHLY").billingCycle).toBe("MONTHLY");
    expect(resolveInventoryProduct("PRO_YEARLY").billingCycle).toBe("YEARLY");
    expect(resolveInventoryProduct("PRO_LIFETIME").billingCycle).toBeNull();
    expect(() => resolveInventoryProduct("FREE")).toThrow();
    expect(parseBatchQuantity(1)).toBe(1);
    expect(parseBatchQuantity(100)).toBe(100);
    expect(() => parseBatchQuantity(0)).toThrow();
    expect(() => parseBatchQuantity(101)).toThrow();
    expect(() => parseBatchQuantity(1.5)).toThrow();
  });

  it("generates complete monthly, yearly, and lifetime batches with 128-bit keys and no plaintext persistence", () => {
    const monthly = generate("PRO_MONTHLY", 2, 3);
    const yearly = generate("PRO_YEARLY", 1, 4);
    const lifetime = generate("PRO_LIFETIME", 1, 5);
    expect(monthly.batch).toMatchObject({ license_type: "SUBSCRIPTION", billing_cycle: "MONTHLY", quantity: 2, activation_limit: 3 });
    expect(yearly.batch.billing_cycle).toBe("YEARLY");
    expect(lifetime.batch).toMatchObject({ license_type: "LIFETIME", billing_cycle: null });
    expect(monthly.keys[0].raw_key).toMatch(/^AM-PRO-(?:[A-F0-9]{8}-){3}[A-F0-9]{8}$/);
    expect(new Set([...monthly.keys, ...yearly.keys, ...lifetime.keys].map(item => item.raw_key)).size).toBe(4);
    const dbDump = JSON.stringify(db.prepare("SELECT * FROM licenses").all());
    for (const item of [...monthly.keys, ...yearly.keys, ...lifetime.keys]) expect(dbDump).not.toContain(item.raw_key);
    expect(db.prepare("SELECT COUNT(*) AS count FROM license_allocations").get()).toEqual({ count: 4 });
  });

  it("supports quantity 100 and keeps one immutable allocation row per license", () => {
    const result = generate("PRO_MONTHLY", 100, 1);
    expect(result.keys).toHaveLength(100);
    expect(db.prepare("SELECT COUNT(*) AS count FROM licenses WHERE generation_batch_id = ?").get(result.batch.id)).toEqual({ count: 100 });
    const first = service.allocations.findByLicenseId(result.keys[0].license_id)!;
    expect(() => service.allocations.create({ ...first, id: "alloc_duplicate" })).toThrow();
  });

  it("retries collisions, then rolls the entire batch and audits back on bounded failure", () => {
    const existing = generate("PRO_MONTHLY", 1, 1).keys[0].raw_key;
    const before = (db.prepare("SELECT COUNT(*) AS count FROM license_batches").get() as any).count;
    const collisionService = new LicenseInventoryService(db, licenses, plans, audit, {
      generateRawKey: () => existing, maxKeyAttempts: 2,
    });
    expect(() => collisionService.generateBatch({ adminUserId: admin.id, product: "PRO_YEARLY", quantity: 3, activationLimit: 1 })).toThrow();
    expect((db.prepare("SELECT COUNT(*) AS count FROM license_batches").get() as any).count).toBe(before);
    expect(db.prepare("SELECT COUNT(*) AS count FROM licenses WHERE billing_cycle = 'YEARLY'").get()).toEqual({ count: 0 });
  });

  it("recovers from a transient in-batch key collision before the retry bound", () => {
    const duplicate = generate("PRO_MONTHLY", 1, 1).keys[0].raw_key;
    const fresh = "AM-PRO-11111111-22222222-33333333-44444444";
    const candidates = [duplicate, fresh];
    const retrying = new LicenseInventoryService(db, licenses, plans, audit, {
      generateRawKey: () => candidates.shift() || fresh,
    });
    const result = retrying.generateBatch({ adminUserId: admin.id, product: "PRO_YEARLY", quantity: 1, activationLimit: 1 });
    expect(result.keys[0].raw_key).toBe(fresh);
  });

  it("rolls back licenses, allocations, batch, and audit entries after a controlled mid-batch failure", () => {
    const failing = new LicenseInventoryService(db, licenses, plans, audit, {
      beforeLicenseCreate: index => { if (index === 10) throw new Error("controlled failure"); },
    });
    expect(() => failing.generateBatch({ adminUserId: admin.id, product: "PRO_LIFETIME", quantity: 20, activationLimit: 1 })).toThrow("controlled failure");
    expect(db.prepare("SELECT COUNT(*) AS count FROM license_batches").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM license_allocations").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM audit_logs").get()).toEqual({ count: 0 });
  });

  it("releases only ALLOCATED inventory with acknowledgement and never changes or revokes the license", () => {
    const result = generate();
    const allocation = service.allocations.findByLicenseId(result.keys[0].license_id)!;
    expect(() => service.releaseAllocation({ allocationId: allocation.id, adminUserId: admin.id, acknowledged: false })).toThrow();
    const released = service.releaseAllocation({ allocationId: allocation.id, adminUserId: admin.id, acknowledged: true, note: "Removed from reserved listing" });
    expect(released.status).toBe("RELEASED");
    expect(licenses.findById(allocation.license_id)?.status).toBe("INACTIVE");
    expect(() => service.releaseAllocation({ allocationId: allocation.id, adminUserId: admin.id, acknowledged: true })).toThrow();
  });

  it("blocks new batches on a disabled channel while retaining historical inventory", () => {
    const historical = generate();
    service.updateChannelStatus({ channelId: "channel_tokotelegram", status: "DISABLED", adminUserId: admin.id });
    expect(() => generate()).toThrow();
    expect(service.getBatch(historical.batch.id).licenses).toHaveLength(3);
  });

  it("returns exact summary counters without claiming external live stock", () => {
    const result = generate("PRO_MONTHLY", 3, 1);
    const released = service.allocations.findByLicenseId(result.keys[0].license_id)!;
    service.releaseAllocation({ allocationId: released.id, adminUserId: admin.id, acknowledged: true });
    licenses.updateStatus(result.keys[1].license_id, "REVOKED");
    const summary = service.allocations.summary().find(row => row.product === "PRO_MONTHLY")!;
    expect(summary).toMatchObject({ generated: 3, allocated_total: 3, activated: 0, remaining_reserved: 1, released: 1, revoked: 1 });
  });

  it("keeps allocation state unchanged across administrative revoke and restore", async () => {
    const result = generate("PRO_LIFETIME", 1, 1);
    const allocation = service.allocations.findByLicenseId(result.keys[0].license_id)!;
    const headers = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
    expect((await fetch(`${baseUrl}/admin/licenses/${result.keys[0].license_id}/revoke`, { method: "POST", headers })).status).toBe(200);
    expect(service.allocations.findById(allocation.id)?.status).toBe("ALLOCATED");
    expect((await fetch(`${baseUrl}/admin/licenses/${result.keys[0].license_id}/restore`, { method: "POST", headers })).status).toBe(200);
    expect(service.allocations.findById(allocation.id)?.status).toBe("ALLOCATED");
  });

  it("protects inventory endpoints with ADMIN auth and returns one-time responses as no-store", async () => {
    const normal = makeUser("phase13b-user@example.com");
    const denied = await fetch(`${baseUrl}/admin/license-inventory/summary`, { headers: { Authorization: `Bearer ${normal.token}` } });
    expect(denied.status).toBe(403);
    const response = await fetch(`${baseUrl}/admin/license-batches`, {
      method: "POST", headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ product: "PRO_YEARLY", quantity: 2, activation_limit: 1, sales_channel_code: "TOKOTELEGRAM" }),
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const json = await response.json();
    expect(json.data.keys).toHaveLength(2);
    const safeList = JSON.stringify((await (await fetch(`${baseUrl}/admin/license-inventory`, { headers: { Authorization: `Bearer ${adminToken}` } })).json()).data);
    expect(safeList).not.toContain(json.data.keys[0].raw_key);
    expect(safeList).not.toContain("license_key_hash");
    const safeLicenseList = JSON.stringify((await (await fetch(`${baseUrl}/admin/licenses`, { headers: { Authorization: `Bearer ${adminToken}` } })).json()).data);
    expect(safeLicenseList).not.toContain("license_key_hash");
  });

  it("disables the legacy generation route in production unless explicitly gated", async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousGate = process.env.ENABLE_LEGACY_LICENSE_GENERATION;
    const previousJwtSecret = process.env.JWT_SECRET;
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "phase13b-production-test-secret-at-least-32-bytes";
    delete process.env.ENABLE_LEGACY_LICENSE_GENERATION;
    try {
      const productionToken = generateToken({ id: admin.id, email: admin.email, role: admin.role, status: admin.status });
      const response = await fetch(`${baseUrl}/licenses/admin/generate`, {
        method: "POST", headers: { Authorization: `Bearer ${productionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ plan_code: "PRO", license_type: "LIFETIME", activation_limit: 1 }),
      });
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe("LEGACY_LICENSE_GENERATION_DISABLED");
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
      if (previousGate === undefined) delete process.env.ENABLE_LEGACY_LICENSE_GENERATION; else process.env.ENABLE_LEGACY_LICENSE_GENERATION = previousGate;
      if (previousJwtSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousJwtSecret;
    }
  });

  it("atomically changes ALLOCATED to ACTIVATED on first user activation while legacy keys still work", async () => {
    const account = makeUser("activate-phase13b@example.com");
    const result = generate("PRO_LIFETIME", 1, 1);
    const activation = await fetch(`${baseUrl}/licenses/activate`, {
      method: "POST", headers: { Authorization: `Bearer ${account.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ license_key: result.keys[0].raw_key, device_identifier: "phase13b-device", device_name: "Phase 13B Device", platform: "win32", architecture: "x64", app_version: "1.0.0" }),
    });
    expect(activation.status).toBe(200);
    expect(service.allocations.findByLicenseId(result.keys[0].license_id)?.status).toBe("ACTIVATED");

    const pro = plans.findByCode("PRO")!;
    const legacyRaw = LicenseRepository.generateRawKey("PRO");
    const legacy = licenses.create({ id: "lic_phase13b_legacy", rawKey: legacyRaw, user_id: null, plan_id: pro.id, license_type: "LIFETIME", activation_limit: 1 });

    // One account owns one license: a second key is rejected, never stacked.
    const stackedActivation = await fetch(`${baseUrl}/licenses/activate`, {
      method: "POST", headers: { Authorization: `Bearer ${account.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ license_key: legacyRaw, device_identifier: "phase13b-legacy-device", device_name: "Legacy Device", platform: "win32", architecture: "x64", app_version: "1.0.0" }),
    });
    expect(stackedActivation.status).toBe(409);
    expect((await stackedActivation.json()).error.code).toBe("ACTIVE_LICENSE_EXISTS");

    // Legacy keys still activate on an account that has no license yet.
    const legacyAccount = makeUser("activate-phase13b-legacy@example.com");
    const legacyActivation = await fetch(`${baseUrl}/licenses/activate`, {
      method: "POST", headers: { Authorization: `Bearer ${legacyAccount.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ license_key: legacyRaw, device_identifier: "phase13b-legacy-device", device_name: "Legacy Device", platform: "win32", architecture: "x64", app_version: "1.0.0" }),
    });
    expect(legacyActivation.status).toBe(200);
    expect(service.allocations.findByLicenseId(legacy.id)).toBeNull();
  });

  it("allows a RELEASED inactive key to activate without re-allocating it", async () => {
    const account = makeUser("released-activate@example.com");
    const result = generate("PRO_LIFETIME", 1, 1);
    const allocation = service.allocations.findByLicenseId(result.keys[0].license_id)!;
    service.releaseAllocation({ allocationId: allocation.id, adminUserId: admin.id, acknowledged: true });
    const response = await fetch(`${baseUrl}/licenses/activate`, {
      method: "POST", headers: { Authorization: `Bearer ${account.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ license_key: result.keys[0].raw_key, device_identifier: "released-device", device_name: "Released Device", platform: "win32", architecture: "x64", app_version: "1.0.0" }),
    });
    expect(response.status).toBe(200);
    expect(service.allocations.findById(allocation.id)?.status).toBe("RELEASED");
  });

  it("serializes competing first activations so one owner wins and allocation activates once", async () => {
    const first = makeUser("competing-one@example.com");
    const second = makeUser("competing-two@example.com");
    const result = generate("PRO_LIFETIME", 1, 1);
    const activate = (token: string, device: string) => fetch(`${baseUrl}/licenses/activate`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ license_key: result.keys[0].raw_key, device_identifier: device, device_name: device, platform: "win32", architecture: "x64", app_version: "1.0.0" }),
    });
    const responses = await Promise.all([activate(first.token, "compete-1"), activate(second.token, "compete-2")]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 403]);
    expect(service.allocations.findByLicenseId(result.keys[0].license_id)?.status).toBe("ACTIVATED");
    expect((db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'LICENSE_ALLOCATION_ACTIVATED'").get() as any).count).toBe(1);
  });
});
