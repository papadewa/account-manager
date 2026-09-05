import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { createApp } from "../web/server/src/app.js";
import { runMigrations, rollbackAll } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { AuditRepository } from "../web/server/src/repositories/auditRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";
import { LicenseAllocationRepository } from "../web/server/src/repositories/licenseInventoryRepository.js";
import { LicenseInventoryService } from "../web/server/src/services/licenseInventoryService.js";
import { WebSessionService } from "../web/server/src/services/webSessionService.js";
import { calculateSubscriptionExpiry } from "../web/server/src/services/entitlementService.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import type { BillingCycle, LicenseStatus, LicenseType, UserEntity } from "../shared/api-types.js";

describe("Phase 13C — portal claim and first Desktop activation", () => {
  let db: Database.Database;
  let users: UserRepository;
  let licenses: LicenseRepository;
  let plans: PlanRepository;
  let devices: DeviceRepository;
  let sessions: WebSessionRepository;
  let allocations: LicenseAllocationRepository;
  let inventory: LicenseInventoryService;
  let admin: UserEntity;
  let server: Server;
  let baseUrl: string;
  let sequence = 0;

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "phase13c_jwt_secret_with_more_than_thirty_two_chars";
    process.env.WEB_SESSION_SECRET = "phase13c_web_secret_with_more_than_thirty_two_chars";
    process.env.PORTAL_LICENSE_CLAIM_RATE_LIMIT_MAX_REQUESTS = "5";
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    users = new UserRepository(db);
    licenses = new LicenseRepository(db);
    plans = new PlanRepository(db);
    devices = new DeviceRepository(db);
    sessions = new WebSessionRepository(db);
    allocations = new LicenseAllocationRepository(db);
    admin = createUser("admin", "ADMIN");
    inventory = new LicenseInventoryService(db, licenses, plans, new AuditRepository(db));
    const app = createApp({ db });
    await new Promise<void>(resolve => {
      server = app.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("test server did not bind");
        baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rollbackAll(db);
    db.close();
    delete process.env.PORTAL_LICENSE_CLAIM_RATE_LIMIT_MAX_REQUESTS;
  });

  function createUser(id: string, role: "USER" | "ADMIN" = "USER", status: "ACTIVE" | "SUSPENDED" = "ACTIVE") {
    return users.create({
      id: `usr_13c_${id}`, provider: "google", provider_user_id: `google-13c-${id}`,
      email: `${id}@phase13c.test`, display_name: `Phase 13C ${id}`, avatar_url: null,
      role, status, last_login_at: Date.now(),
    });
  }

  function webAuth(user: UserEntity) {
    const issued = new WebSessionService(sessions, users).issue(user.id);
    return {
      cookie: { Cookie: `__Host-am_session=${issued.token}` },
      mutation: { Cookie: `__Host-am_session=${issued.token}`, "X-CSRF-Token": issued.csrfToken, "Content-Type": "application/json" },
    };
  }

  function desktopAuth(user: UserEntity) {
    return { Authorization: `Bearer ${generateToken({ id: user.id, email: user.email, role: user.role, status: user.status })}`, "Content-Type": "application/json" };
  }

  function strongKey() {
    sequence += 1;
    const suffix = sequence.toString(16).toUpperCase().padStart(8, "0");
    return `AM-PRO-${suffix}-11111111-22222222-33333333`;
  }

  function addLicense(input: {
    userId?: string | null; type?: LicenseType; cycle?: BillingCycle | null; status?: LicenseStatus;
    activatedAt?: number | null; expiresAt?: number | null; limit?: number;
  } = {}) {
    const rawKey = strongKey();
    const type = input.type ?? "SUBSCRIPTION";
    const license = licenses.create({
      id: `lic_13c_${sequence}`, rawKey, user_id: input.userId ?? null,
      plan_id: plans.findByCode(type === "FREE" ? "FREE" : "PRO")!.id,
      license_type: type, billing_cycle: type === "SUBSCRIPTION" ? input.cycle ?? "MONTHLY" : null,
      activation_limit: input.limit ?? 1, status: input.status ?? "INACTIVE",
      activated_at: input.activatedAt ?? null, expires_at: input.expiresAt ?? null,
    });
    return { rawKey, license };
  }

  async function claim(user: UserEntity, rawKey: string, headers = webAuth(user).mutation) {
    return fetch(`${baseUrl}/portal/licenses/claim`, { method: "POST", headers, body: JSON.stringify({ license_key: rawKey }) });
  }

  async function verifyDesktop(user: UserEntity, device = "desktop-auto") {
    return fetch(`${baseUrl}/licenses/verify`, {
      method: "POST", headers: desktopAuth(user),
      body: JSON.stringify({ device_identifier: device, device_name: device, platform: "win32", architecture: "x64", app_version: "1.0.0" }),
    });
  }

  it("requires a valid web session, CSRF token, and an active user", async () => {
    const account = createUser("auth");
    const key = addLicense().rawKey;
    expect((await fetch(`${baseUrl}/portal/licenses/claim`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ license_key: key }) })).status).toBe(401);
    expect((await claim(account, key, { ...webAuth(account).cookie, "Content-Type": "application/json" })).status).toBe(403);
    const suspended = createUser("suspended", "USER", "SUSPENDED");
    const issued = new WebSessionService(sessions, users);
    expect(() => issued.issue(suspended.id)).toThrow();
  });

  it("rejects malformed and unknown keys without persisting or logging plaintext", async () => {
    const account = createUser("invalid");
    const log = vi.spyOn(console, "log");
    const malformed = await claim(account, "not-a-key");
    expect(malformed.status).toBe(400);
    expect((await malformed.json() as any).error.code).toBe("INVALID_LICENSE_KEY");
    const unknownKey = "AM-PRO-AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD";
    const unknown = await claim(account, unknownKey);
    expect(unknown.status).toBe(400);
    expect((await unknown.json() as any).error.code).toBe("LICENSE_CLAIM_NOT_ELIGIBLE");
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_logs").all())).not.toContain(unknownKey);
    expect(log.mock.calls.flat().join(" ")).not.toContain(unknownKey);
    log.mockRestore();
  });

  it.each([
    ["Monthly", "SUBSCRIPTION", "MONTHLY"],
    ["Yearly", "SUBSCRIPTION", "YEARLY"],
    ["Lifetime", "LIFETIME", null],
  ] as const)("claims unbound PRO %s ownership without starting or consuming a device", async (_name, type, cycle) => {
    const account = createUser(`claim-${String(cycle || "life").toLowerCase()}`);
    const { rawKey, license } = addLicense({ type, cycle });
    const before = Date.now();
    const response = await claim(account, rawKey);
    const body = await response.json() as any;
    const stored = licenses.findById(license.id)!;
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body.data).toMatchObject({ claimed: true, plan: "PRO", licenseType: type, billingCycle: cycle, status: "CLAIMED_NOT_STARTED" });
    expect(stored).toMatchObject({ user_id: account.id, status: "INACTIVE", activated_at: null, expires_at: null, activated_devices: 0 });
    expect(devices.findByUserId(account.id)).toHaveLength(0);
    expect(stored.updated_at).toBeGreaterThanOrEqual(before);
    const overview = await (await fetch(`${baseUrl}/portal/overview`, { headers: webAuth(account).cookie })).json() as any;
    expect(overview.data.plan.code).toBe("FREE");
    expect(overview.data.claimedLicense.portalState).toBe("CLAIMED_NOT_STARTED");
  });

  it("is idempotent for the same owner and writes one safe audit event", async () => {
    const account = createUser("idempotent");
    const { rawKey, license } = addLicense();
    expect((await claim(account, rawKey)).status).toBe(200);
    const repeated = await claim(account, rawKey);
    expect((await repeated.json() as any).data.alreadyOwned).toBe(true);
    const logs = db.prepare("SELECT * FROM audit_logs WHERE action='LICENSE_CLAIMED_BY_USER'").all() as any[];
    expect(logs).toHaveLength(1);
    expect(logs[0].target_id).toBe(license.id);
    expect(logs[0].metadata).not.toContain(rawKey);
    expect(logs[0].metadata).not.toContain(LicenseRepository.hashKey(rawKey));
  });

  it("rejects another user's key and revoked, suspended, expired, or historically activated rows", async () => {
    const owner = createUser("owner");
    const attacker = createUser("attacker");
    const assigned = addLicense({ userId: owner.id });
    expect((await claim(attacker, assigned.rawKey)).status).toBe(409);
    for (const status of ["REVOKED", "SUSPENDED", "EXPIRED"] as const) {
      const item = addLicense({ status });
      expect((await claim(createUser(`reject-${status.toLowerCase()}`), item.rawKey)).status).toBe(409);
    }
    const started = addLicense({ status: "INACTIVE", activatedAt: Date.now() - 1_000 });
    expect((await claim(createUser("started-history"), started.rawKey)).status).toBe(409);
  });

  it("blocks a new claim when an effective active PRO or another unstarted claim exists", async () => {
    const activeUser = createUser("active-block");
    addLicense({ userId: activeUser.id, type: "LIFETIME", status: "ACTIVE", activatedAt: Date.now() });
    expect((await claim(activeUser, addLicense({ type: "LIFETIME" }).rawKey)).status).toBe(409);
    const claimedUser = createUser("claimed-block");
    addLicense({ userId: claimedUser.id });
    const blocked = await claim(claimedUser, addLicense({ cycle: "YEARLY" }).rawKey);
    expect((await blocked.json() as any).error.code).toBe("UNSTARTED_LICENSE_EXISTS");
  });

  it("allows new ownership after expired or revoked history", async () => {
    for (const status of ["EXPIRED", "REVOKED"] as const) {
      const account = createUser(`history-${status.toLowerCase()}`);
      addLicense({ userId: account.id, status, activatedAt: Date.now() - 100_000, expiresAt: Date.now() - 1 });
      expect((await claim(account, addLicense({ cycle: "YEARLY" }).rawKey)).status).toBe(200);
    }
  });

  it("rate-limits brute-force claim attempts per authenticated account", async () => {
    const account = createUser("rate-limit");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await claim(account, `AM-PRO-AAAAAAA${attempt}-BBBBBBBB-CCCCCCCC-DDDDDDDD`)).status).toBe(400);
    }
    const limited = await claim(account, "AM-PRO-AAAAAAAA-BBBBBBBB-CCCCCCCC-EEEEEEEE");
    expect(limited.status).toBe(429);
  });

  it.each([
    ["MONTHLY", "SUBSCRIPTION"],
    ["YEARLY", "SUBSCRIPTION"],
    [null, "LIFETIME"],
  ] as const)("auto-starts claimed %s on first Desktop verify and transitions allocation atomically", async (cycle, type) => {
    const account = createUser(`start-${String(cycle || "life").toLowerCase()}`);
    const batch = inventory.generateBatch({
      adminUserId: admin.id,
      product: cycle === "MONTHLY" ? "PRO_MONTHLY" : cycle === "YEARLY" ? "PRO_YEARLY" : "PRO_LIFETIME",
      quantity: 1, activationLimit: 2,
    });
    const key = batch.keys[0];
    expect((await claim(account, key.raw_key)).status).toBe(200);
    const claimed = licenses.findById(key.license_id)!;
    expect(claimed.activated_at).toBeNull();
    const startFloor = Date.now();
    const response = await verifyDesktop(account, `desktop-${cycle || "life"}`);
    const body = await response.json() as any;
    const started = licenses.findById(key.license_id)!;
    expect(response.status).toBe(200);
    expect(body.data.license).toMatchObject({ plan: "PRO", licenseType: type, status: "ACTIVE" });
    expect(started.status).toBe("ACTIVE");
    expect(started.activated_at).toBeGreaterThanOrEqual(startFloor);
    expect(started.activated_devices).toBe(1);
    expect(devices.findByUserId(account.id)).toHaveLength(1);
    expect(allocations.findByLicenseId(started.id)?.status).toBe("ACTIVATED");
    if (cycle) expect(started.expires_at).toBe(calculateSubscriptionExpiry(started.activated_at!, cycle));
    else expect(started.expires_at).toBeNull();
  });

  it("rolls back the entire first-start when device capacity is full", async () => {
    const account = createUser("device-full");
    const batch = inventory.generateBatch({ adminUserId: admin.id, product: "PRO_YEARLY", quantity: 1, activationLimit: 1 });
    const item = batch.keys[0];
    await claim(account, item.raw_key);
    devices.upsertAuthorized({ id: "dev_existing_full", user_id: account.id, license_id: item.license_id, device_identifier: "existing-full", device_name: "Existing", platform: "win32", architecture: "x64", application_version: "1.0.0" });
    const response = await verifyDesktop(account, "new-blocked-device");
    const license = licenses.findById(item.license_id)!;
    expect(response.status).toBe(400);
    expect((await response.json() as any).error.code).toBe("ACTIVATION_LIMIT_REACHED");
    expect(license).toMatchObject({ status: "INACTIVE", activated_at: null, expires_at: null, activated_devices: 1 });
    expect(devices.findByUserAndIdentifier(account.id, "new-blocked-device")).toBeNull();
    expect(allocations.findByLicenseId(item.license_id)?.status).toBe("ALLOCATED");
  });

  it("allows same-owner manual Desktop start, preserves legacy unclaimed activation, and rejects a different owner", async () => {
    const owner = createUser("manual-owner");
    const claimed = addLicense({ type: "LIFETIME" });
    await claim(owner, claimed.rawKey);
    const manual = await fetch(`${baseUrl}/licenses/activate`, { method: "POST", headers: desktopAuth(owner), body: JSON.stringify({ license_key: claimed.rawKey, device_identifier: "manual-device" }) });
    expect(manual.status).toBe(200);
    const legacy = addLicense({ type: "LIFETIME" });
    expect((await fetch(`${baseUrl}/licenses/activate`, { method: "POST", headers: desktopAuth(createUser("legacy-owner")), body: JSON.stringify({ license_key: legacy.rawKey, device_identifier: "legacy-device" }) })).status).toBe(200);
    const stolen = addLicense({ userId: owner.id });
    expect((await fetch(`${baseUrl}/licenses/activate`, { method: "POST", headers: desktopAuth(createUser("other-owner")), body: JSON.stringify({ license_key: stolen.rawKey, device_identifier: "other-device" }) })).status).toBe(403);
  });

  it("keeps RELEASED allocation through claim and Desktop start, but rejects ACTIVATED allocation as a new claim", async () => {
    const account = createUser("released");
    const releasedBatch = inventory.generateBatch({ adminUserId: admin.id, product: "PRO_LIFETIME", quantity: 1, activationLimit: 1 });
    const releasedItem = releasedBatch.keys[0];
    const releasedAllocation = allocations.findByLicenseId(releasedItem.license_id)!;
    inventory.releaseAllocation({ allocationId: releasedAllocation.id, adminUserId: admin.id, acknowledged: true });
    expect((await claim(account, releasedItem.raw_key)).status).toBe(200);
    expect((await verifyDesktop(account, "released-desktop")).status).toBe(200);
    expect(allocations.findById(releasedAllocation.id)?.status).toBe("RELEASED");

    const inconsistent = inventory.generateBatch({ adminUserId: admin.id, product: "PRO_MONTHLY", quantity: 1, activationLimit: 1 });
    allocations.markActivated(inconsistent.keys[0].license_id);
    expect((await claim(createUser("activated-allocation"), inconsistent.keys[0].raw_key)).status).toBe(409);
  });

  it("detects multiple legacy claimed rows instead of randomly auto-starting one", async () => {
    const account = createUser("conflict");
    const first = addLicense({ userId: account.id });
    const second = addLicense({ userId: account.id, cycle: "YEARLY" });
    const response = await verifyDesktop(account, "conflict-device");
    expect(response.status).toBe(409);
    expect((await response.json() as any).error.code).toBe("CLAIMED_LICENSE_CONFLICT");
    expect(licenses.findById(first.license.id)?.status).toBe("INACTIVE");
    expect(licenses.findById(second.license.id)?.status).toBe("INACTIVE");
    expect(devices.findByUserId(account.id)).toHaveLength(0);
  });

  it("revoke and restore retain claimed ownership without starting the clock", async () => {
    const account = createUser("restore");
    const item = addLicense({ type: "LIFETIME" });
    await claim(account, item.rawKey);
    const adminHeaders = desktopAuth(admin);
    expect((await fetch(`${baseUrl}/admin/licenses/${item.license.id}/revoke`, { method: "POST", headers: adminHeaders })).status).toBe(200);
    expect((await verifyDesktop(account, "revoked-device")).status).toBe(200); // no eligible claim: remains FREE
    expect((await fetch(`${baseUrl}/admin/licenses/${item.license.id}/restore`, { method: "POST", headers: adminHeaders })).status).toBe(200);
    expect(licenses.findById(item.license.id)).toMatchObject({ user_id: account.id, status: "INACTIVE", activated_at: null, expires_at: null });
  });

  it("leaves users with no claim FREE and keeps an already-active license normal", async () => {
    const free = createUser("free");
    expect((await (await verifyDesktop(free, "free-device")).json() as any).data.license.plan).toBe("FREE");
    const active = createUser("already-active");
    addLicense({ userId: active.id, type: "LIFETIME", status: "ACTIVE", activatedAt: Date.now() - 1_000 });
    expect((await (await verifyDesktop(active, "active-device")).json() as any).data.license.plan).toBe("PRO");
  });
});
