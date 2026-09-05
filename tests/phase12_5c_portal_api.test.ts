import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { VersionRepository } from "../web/server/src/repositories/versionRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";
import { WebSessionService } from "../web/server/src/services/webSessionService.js";
import type { BillingCycle, LicenseStatus, LicenseType } from "../shared/api-types.js";

async function listen(app: ReturnType<typeof createApp>): Promise<{ server: Server; baseUrl: string }> {
  // WHATWG fetch blocks a small set of legacy service ports even on loopback.
  const blocked = new Set([
    1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
    101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161,
    179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563,
    587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060,
    5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
  ]);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Portal test server did not bind.");
    if (!blocked.has(address.port)) {
      return { server, baseUrl: `http://127.0.0.1:${address.port}/api/v1` };
    }
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  throw new Error("Portal test server repeatedly received a fetch-blocked port.");
}

function forbiddenKeys(value: unknown, path = "data"): string[] {
  const forbidden = new Set([
    "provider_user_id", "role", "license_key_hash", "token_hash", "csrf_secret_hash",
    "device_identifier", "user_id", "license_id",
  ]);
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) => [
    ...(forbidden.has(key) ? [`${path}.${key}`] : []),
    ...forbiddenKeys(nested, `${path}.${key}`),
  ]);
}

describe("Phase 12.5C — User Portal Backend/API", () => {
  let db: Database.Database;
  let users: UserRepository;
  let licenses: LicenseRepository;
  let plans: PlanRepository;
  let devices: DeviceRepository;
  let versions: VersionRepository;
  let sessions: WebSessionRepository;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "portal_test_jwt_secret_with_more_than_thirty_two_chars";
    process.env.WEB_SESSION_SECRET = "portal_test_session_secret_with_more_than_thirty_two_chars";
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    users = new UserRepository(db);
    licenses = new LicenseRepository(db);
    plans = new PlanRepository(db);
    devices = new DeviceRepository(db);
    versions = new VersionRepository(db);
    sessions = new WebSessionRepository(db);
    const listening = await listen(createApp({ db }));
    server = listening.server;
    baseUrl = listening.baseUrl;
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
  });

  function user(id: string) {
    return users.create({
      id,
      provider: "google",
      provider_user_id: `google-${id}`,
      email: `${id}@portal.test`,
      display_name: `Portal ${id}`,
      avatar_url: null,
      role: "USER",
      status: "ACTIVE",
      last_login_at: Date.now(),
    });
  }

  function webAuth(userId: string, issuedAt = Date.now()) {
    const issued = new WebSessionService(sessions, users).issue(userId, issuedAt);
    return {
      issued,
      headers: { Cookie: `__Host-am_session=${issued.token}` },
    };
  }

  let licenseCounter = 0;
  function addLicense(userId: string, input: {
    type: LicenseType;
    cycle?: BillingCycle | null;
    status?: LicenseStatus;
    expiresAt?: number | null;
    activatedAt?: number | null;
  }) {
    licenseCounter += 1;
    return licenses.create({
      id: `lic_portal_${licenseCounter}`,
      rawKey: `AM-PRO-${String(licenseCounter).padStart(4, "0")}-ABCD-EFGH-${String(licenseCounter).padStart(4, "0")}`,
      user_id: userId,
      plan_id: input.type === "FREE" ? plans.findByCode("FREE")!.id : plans.findByCode("PRO")!.id,
      license_type: input.type,
      billing_cycle: input.cycle ?? null,
      activation_limit: input.type === "FREE" ? 1 : 999999,
      status: input.status ?? "ACTIVE",
      activated_at: input.activatedAt ?? Date.now() - 1_000,
      expires_at: input.expiresAt ?? null,
    });
  }

  function addDevice(userId: string, id: string, licenseId: string | null = null) {
    return devices.upsert({
      id,
      user_id: userId,
      license_id: licenseId,
      device_identifier: `private-fingerprint-${id}`,
      device_name: `Windows ${id}`,
      platform: "win32",
      architecture: "x64",
      application_version: "1.2.3",
    });
  }

  it("rejects unauthenticated portal access", async () => {
    const response = await fetch(`${baseUrl}/portal/overview`);
    expect(response.status).toBe(401);
  });

  it("returns a privacy-safe FREE overview without requiring a fake license row", async () => {
    const account = user("free");
    addDevice(account.id, "free-device");
    const auth = webAuth(account.id);
    const response = await fetch(`${baseUrl}/portal/overview`, { headers: auth.headers });
    const body = await response.json() as any;

    expect(response.status).toBe(200);
    expect(body.data.plan.code).toBe("FREE");
    expect(body.data.license).toMatchObject({ licenseType: "FREE", billingCycle: null, expiresAt: null, maskedKey: null });
    expect(body.data.devices).toEqual({ activeCount: 1, releasedCount: 0 });
    expect(body.data.latestRelease).toEqual({ downloadAvailable: false, release: null });
    expect(forbiddenKeys(body)).toEqual([]);
  });

  it.each([
    ["MONTHLY", 31 * 24 * 60 * 60 * 1000],
    ["YEARLY", 366 * 24 * 60 * 60 * 1000],
  ] as const)("returns PRO %s subscription billing and authoritative expiry", async (cycle, duration) => {
    const account = user(`sub-${cycle.toLowerCase()}`);
    const expiresAt = Date.now() + duration;
    addLicense(account.id, { type: "SUBSCRIPTION", cycle, expiresAt });
    const response = await fetch(`${baseUrl}/portal/licenses`, { headers: webAuth(account.id).headers });
    const body = await response.json() as any;
    expect(body.data.currentLicense.plan).toBe("PRO");
    expect(body.data.currentLicense.licenseType).toBe("SUBSCRIPTION");
    expect(body.data.currentLicense.billingCycle).toBe(cycle);
    expect(body.data.currentLicense.expiresAt).toBe(new Date(expiresAt).toISOString());
  });

  it("returns PRO lifetime with null billing and expiry", async () => {
    const account = user("lifetime");
    addLicense(account.id, { type: "LIFETIME" });
    const body = await (await fetch(`${baseUrl}/portal/licenses`, { headers: webAuth(account.id).headers })).json() as any;
    expect(body.data.currentLicense).toMatchObject({ plan: "PRO", licenseType: "LIFETIME", billingCycle: null, expiresAt: null });
  });

  it("falls back to FREE while retaining expired and revoked license history", async () => {
    const account = user("history");
    addLicense(account.id, { type: "SUBSCRIPTION", cycle: "MONTHLY", expiresAt: Date.now() - 1 });
    addLicense(account.id, { type: "SUBSCRIPTION", cycle: "YEARLY", status: "REVOKED", expiresAt: Date.now() + 100_000 });
    const body = await (await fetch(`${baseUrl}/portal/licenses`, { headers: webAuth(account.id).headers })).json() as any;
    expect(body.data.currentLicense.plan).toBe("FREE");
    expect(body.data.history.map((item: any) => item.status)).toEqual(expect.arrayContaining(["EXPIRED", "REVOKED"]));
  });

  it("selects active lifetime deterministically over active and historical subscriptions", async () => {
    const account = user("multi");
    addLicense(account.id, { type: "SUBSCRIPTION", cycle: "MONTHLY", expiresAt: Date.now() - 1 });
    addLicense(account.id, { type: "SUBSCRIPTION", cycle: "YEARLY", status: "REVOKED", expiresAt: Date.now() + 99_999 });
    addLicense(account.id, { type: "SUBSCRIPTION", cycle: "MONTHLY", expiresAt: Date.now() + 999_999 });
    addLicense(account.id, { type: "LIFETIME" });
    const body = await (await fetch(`${baseUrl}/portal/licenses`, { headers: webAuth(account.id).headers })).json() as any;
    expect(body.data.currentLicense.licenseType).toBe("LIFETIME");
    expect(body.data.history).toHaveLength(4);
  });

  it("uses only the stored masked key and never exposes license secrets", async () => {
    const account = user("masked");
    const stored = addLicense(account.id, { type: "LIFETIME" });
    const body = await (await fetch(`${baseUrl}/portal/licenses`, { headers: webAuth(account.id).headers })).json() as any;
    expect(body.data.currentLicense.maskedKey).toBe(stored.key_prefix);
    expect(body.data.currentLicense.maskedKey).toContain("****");
    expect(JSON.stringify(body)).not.toContain(stored.license_key_hash);
    expect(forbiddenKeys(body)).toEqual([]);
  });

  it("never returns another user's license history", async () => {
    const first = user("license-owner-a");
    const second = user("license-owner-b");
    const own = addLicense(first.id, { type: "SUBSCRIPTION", cycle: "MONTHLY", expiresAt: Date.now() + 100_000 });
    const foreign = addLicense(second.id, { type: "LIFETIME" });
    const body = await (await fetch(`${baseUrl}/portal/licenses`, { headers: webAuth(first.id).headers })).json() as any;
    expect(body.data.history).toHaveLength(1);
    expect(body.data.history[0].maskedKey).toBe(own.key_prefix);
    expect(JSON.stringify(body)).not.toContain(foreign.key_prefix);
  });

  it("returns grouped safe device DTOs including release history", async () => {
    const account = user("devices");
    addDevice(account.id, "active-device");
    const released = addDevice(account.id, "released-device");
    devices.markReleased(released.id, 123_456);
    const body = await (await fetch(`${baseUrl}/portal/devices`, { headers: webAuth(account.id).headers })).json() as any;

    expect(body.data.active).toHaveLength(1);
    expect(body.data.released).toHaveLength(1);
    expect(body.data.released[0]).toMatchObject({ id: released.id, status: "RELEASED", deactivatedAt: new Date(123_456).toISOString() });
    expect(JSON.stringify(body)).not.toContain("private-fingerprint");
    expect(forbiddenKeys(body)).toEqual([]);
  });

  it("lists only the authenticated user's devices", async () => {
    const first = user("device-owner-a");
    const second = user("device-owner-b");
    addDevice(first.id, "device-a");
    addDevice(second.id, "device-b");
    const body = await (await fetch(`${baseUrl}/portal/devices`, { headers: webAuth(first.id).headers })).json() as any;
    expect(body.data.active.map((item: any) => item.id)).toEqual(["device-a"]);
    expect(JSON.stringify(body)).not.toContain("device-b");
  });

  it("enforces CSRF, releases an owned device, preserves history, and is idempotent", async () => {
    const account = user("release");
    const paid = addLicense(account.id, { type: "LIFETIME" });
    licenses.incrementActivatedDevices(paid.id);
    addDevice(account.id, "release-device", paid.id);
    const auth = webAuth(account.id);
    const url = `${baseUrl}/portal/devices/release-device/release`;

    expect((await fetch(url, { method: "POST", headers: auth.headers })).status).toBe(403);
    expect((await fetch(url, { method: "POST", headers: { ...auth.headers, "X-CSRF-Token": "wrong" } })).status).toBe(403);
    const valid = await fetch(url, { method: "POST", headers: { ...auth.headers, "X-CSRF-Token": auth.issued.csrfToken } });
    const body = await valid.json() as any;
    expect(valid.status).toBe(200);
    expect(body.data).toMatchObject({ released: true, alreadyReleased: false, device: { status: "RELEASED" } });
    expect(devices.findById("release-device")!.license_id).toBeNull();
    expect(devices.findById("release-device")!.deactivated_at).not.toBeNull();
    expect(licenses.findById(paid.id)!.activated_devices).toBe(0);

    const repeated = await fetch(url, { method: "POST", headers: { ...auth.headers, "X-CSRF-Token": auth.issued.csrfToken } });
    expect(repeated.status).toBe(200);
    expect((await repeated.json() as any).data.alreadyReleased).toBe(true);
  });

  it("rejects a CSRF token from another session", async () => {
    const account = user("csrf-owner");
    addDevice(account.id, "csrf-device");
    const first = webAuth(account.id);
    const second = webAuth(account.id);
    const response = await fetch(`${baseUrl}/portal/devices/csrf-device/release`, {
      method: "POST",
      headers: { ...first.headers, "X-CSRF-Token": second.issued.csrfToken },
    });
    expect(response.status).toBe(403);
    expect(devices.findById("csrf-device")!.status).toBe("ACTIVE");
  });

  it("does not reveal or release another user's device", async () => {
    const first = user("release-owner-a");
    const second = user("release-owner-b");
    addDevice(second.id, "secret-device");
    const auth = webAuth(first.id);
    const foreign = await fetch(`${baseUrl}/portal/devices/secret-device/release`, {
      method: "POST", headers: { ...auth.headers, "X-CSRF-Token": auth.issued.csrfToken },
    });
    const missing = await fetch(`${baseUrl}/portal/devices/missing-device/release`, {
      method: "POST", headers: { ...auth.headers, "X-CSRF-Token": auth.issued.csrfToken },
    });
    expect(foreign.status).toBe(404);
    expect(await foreign.text()).toBe(await missing.text());
    expect(devices.findById("secret-device")!.status).toBe("ACTIVE");
  });

  it("blocks portal data after database suspension and revokes the session", async () => {
    const account = user("suspended");
    const auth = webAuth(account.id);
    users.updateStatus(account.id, "SUSPENDED");
    const response = await fetch(`${baseUrl}/portal/licenses`, { headers: auth.headers });
    expect(response.status).toBe(403);
    expect((await response.json() as any).error.code).toBe("USER_SUSPENDED");
    expect(sessions.findById(auth.issued.session.id)!.revoked_at).not.toBeNull();
  });

  it("treats portal GET requests as authenticated activity", async () => {
    const account = user("touch");
    const issuedAt = Date.now() - 60_000;
    const auth = webAuth(account.id, issuedAt);
    await fetch(`${baseUrl}/portal/overview`, { headers: auth.headers });
    expect(sessions.findById(auth.issued.session.id)!.last_used_at).toBeGreaterThan(issuedAt);
    expect(sessions.findById(auth.issued.session.id)!.expires_at).toBe(auth.issued.session.expires_at);
  });

  it("returns latest and history from STABLE releases only", async () => {
    const account = user("release-history");
    const base = Date.now();
    versions.create({ id: "stable-old", version: "1.0.0", platform: "win32", architecture: "x64", release_channel: "STABLE", download_url: "https://downloads.test/1.0.0.exe", package_hash: "a".repeat(64), package_size: 10, release_notes: "Old", mandatory: false, signature: null as any, signing_key_id: null as any, signature_algorithm: null as any, published_at: base - 1000 });
    versions.create({ id: "beta-new", version: "9.0.0", platform: "win32", architecture: "x64", release_channel: "BETA", download_url: "https://downloads.test/beta.exe", package_hash: "b".repeat(64), package_size: 20, release_notes: "Beta", mandatory: false, signature: "sig", signing_key_id: "key", signature_algorithm: "ed25519", published_at: base + 1000 });
    versions.create({ id: "stable-new", version: "2.0.0", platform: "win32", architecture: "x64", release_channel: "STABLE", download_url: "https://downloads.test/2.0.0.exe", package_hash: "c".repeat(64), package_size: 30, release_notes: "Line one\nLine two", mandatory: true, signature: "sig", signing_key_id: "key", signature_algorithm: "ed25519", published_at: base });
    const body = await (await fetch(`${baseUrl}/portal/releases`, { headers: webAuth(account.id).headers })).json() as any;

    expect(body.data.latest.release.version).toBe("2.0.0");
    expect(body.data.history.map((item: any) => item.version)).toEqual(["2.0.0", "1.0.0"]);
    expect(JSON.stringify(body)).not.toContain("9.0.0");
    expect(body.data.latest.release.sha256).toBe("c".repeat(64));
    expect(body.data.latest.release.signingKeyId).toBe("key");
  });

  it("supports public latest no-release and unsafe-download states without fabrication", async () => {
    const empty = await (await fetch(`${baseUrl}/public/releases/latest?platform=linux&architecture=arm64`)).json() as any;
    expect(empty.data).toEqual({ downloadAvailable: false, release: null });
    versions.create({ id: "unsafe-url", version: "3.0.0", platform: "win32", architecture: "x64", release_channel: "STABLE", download_url: "http://insecure.test/app.exe", package_hash: "d".repeat(64), package_size: 40, release_notes: "Unavailable", mandatory: false, signature: null as any, signing_key_id: null as any, signature_algorithm: null as any, published_at: Date.now() });
    const unsafe = await (await fetch(`${baseUrl}/public/releases/latest`)).json() as any;
    expect(unsafe.data.downloadAvailable).toBe(false);
    expect(unsafe.data.release.downloadUrl).toBeNull();
  });

  it("returns only FREE and PRO in the safe public plan catalog", async () => {
    const response = await fetch(`${baseUrl}/public/plans`);
    const body = await response.json() as any;
    expect(body.data.map((plan: any) => plan.product_code)).toEqual(["FREE", "PRO_MONTHLY", "PRO_YEARLY", "PRO_LIFETIME"]);
    expect(body.data[0].limits).toEqual({ groups: 5, accounts: 10, presets: 1, tabsPerAccount: 1, devices: 1 });
    expect(body.data[1]).toMatchObject({ purchaseVariants: ["MONTHLY"], activation_limit: 2, currency: "IDR" });
    expect(body.data.some((plan: any) => "id" in plan || "created_at" in plan || "status" in plan)).toBe(false);
  });

  it("normalizes legacy LIFETIME plan references and keeps migration idempotent", () => {
    const pro = plans.findByCode("PRO")!;
    db.prepare(`INSERT INTO plans (id,name,code,description,max_devices,max_groups,max_accounts,max_presets,status,created_at,updated_at) VALUES ('legacy-life','Legacy','LIFETIME','Legacy',999999,999999,999999,999999,'ACTIVE',1,1)`).run();
    db.prepare("DELETE FROM migrations WHERE name = '006_portal_model_normalization'").run();
    const legacy = licenses.create({ id: "legacy-license", rawKey: "AM-PRO-LEGACY-0001", user_id: user("legacy-plan-user").id, plan_id: "legacy-life", license_type: "LIFETIME", activation_limit: 999999, status: "ACTIVE" });

    expect(runMigrations(db).applied).toEqual(["006_portal_model_normalization"]);
    expect(licenses.findById(legacy.id)!.plan_id).toBe(pro.id);
    expect(plans.findByCode("LIFETIME")).toBeNull();
    expect(runMigrations(db).applied).toEqual([]);
    expect((db.prepare("PRAGMA table_info(devices)").all() as { name: string }[]).some(column => column.name === "deactivated_at")).toBe(true);
  });
});
