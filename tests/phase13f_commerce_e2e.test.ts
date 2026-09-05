import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import Database from "better-sqlite3";
import { request, type Server } from "node:http";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";
import { WebSessionService } from "../web/server/src/services/webSessionService.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

// Real HTTP middleware + isolated SQLite; no production database, stock or payment provider.
describe("Phase 13F — commerce end-to-end closure", () => {
  let db: Database.Database, server: Server, port: number, admin: any, user: any;
  let now: number;
  const row = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) as any;
  const license = (id: string) => row("SELECT * FROM licenses WHERE id = ?", id);
  const allocation = (id: string) => row("SELECT * FROM license_allocations WHERE license_id = ?", id);
  function makeUser(id: string, role: "ADMIN" | "USER" = "USER") {
    return new UserRepository(db).create({ id, provider: "google", provider_user_id: id, email: `${id}@example.test`, display_name: id, avatar_url: null, role, status: "ACTIVE", last_login_at: now });
  }
  function auth(who: any, web = false): Record<string, string> {
    if (!web) return { Authorization: `Bearer ${generateToken(who)}` };
    const issued = new WebSessionService(new WebSessionRepository(db), new UserRepository(db)).issue(who.id);
    return { Cookie: `__Host-am_session=${issued.token}`, "X-CSRF-Token": issued.csrfToken };
  }
  function api(path: string, body?: any, who = user, web = false): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const req = request({ hostname: "127.0.0.1", port, path: `/api/v1${path}`, method: body === undefined ? "GET" : "POST", headers: { ...auth(who, web), "Content-Type": "application/json" } }, res => {
        let data = ""; res.setEncoding("utf8"); res.on("data", chunk => data += chunk);
        res.on("end", () => { try { resolve({ status: res.statusCode!, body: JSON.parse(data) }); } catch (error) { reject(error); } });
      });
      req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  async function batch(product = "PRO_MONTHLY") {
    const result = await api("/admin/license-batches", { product, quantity: 1 }, admin);
    expect(result.status).toBe(201);
    return result.body.data.keys[0] as { license_id: string; raw_key: string };
  }
  const claim = (key: string, who = user) => api("/portal/licenses/claim", { license_key: key }, who, true);
  const verify = (device: string, who = user) => api("/licenses/verify", { device_identifier: device }, who);
  async function release(identifier: string) {
    const device = row("SELECT * FROM devices WHERE user_id = ? AND device_identifier = ?", user.id, identifier);
    expect((await api(`/portal/devices/${device.id}/release`, {}, user, true)).status).toBe(200);
    expect(row("SELECT * FROM devices WHERE id = ?", device.id)).toMatchObject({ status: "DEACTIVATED", license_id: null, deactivated_at: now });
  }
  function invariants() {
    const violations = [
      "SELECT id FROM licenses WHERE status = 'ACTIVE' AND activated_at IS NULL",
      "SELECT id FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND expires_at IS NULL",
      "SELECT id FROM licenses WHERE license_type = 'LIFETIME' AND expires_at IS NOT NULL",
      "SELECT a.id FROM license_allocations a JOIN licenses l ON l.id = a.license_id WHERE a.status = 'ACTIVATED' AND l.activated_at IS NULL",
      "SELECT license_id FROM license_allocations GROUP BY license_id HAVING COUNT(*) > 1",
      "SELECT l.id FROM licenses l JOIN devices d ON d.license_id = l.id AND d.status = 'ACTIVE' GROUP BY l.id HAVING COUNT(*) > l.activation_limit",
      "SELECT d.id FROM devices d JOIN licenses l ON l.id = d.license_id WHERE d.user_id <> l.user_id",
    ];
    for (const sql of violations) expect(db.prepare(sql).all(), sql).toEqual([]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);
  }
  beforeEach(async () => {
    now = Date.parse("2028-01-31T12:34:56.000Z"); vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("JWT_SECRET", "phase13f-isolated-jwt-secret-more-than-32-characters");
    vi.stubEnv("WEB_SESSION_SECRET", "phase13f-isolated-session-secret-more-than-32-characters");
    db = new Database(":memory:"); db.pragma("foreign_keys = ON"); runMigrations(db);
    admin = makeUser("admin", "ADMIN"); user = makeUser("buyer");
    await new Promise<void>(resolve => { server = createApp({ db }).listen(0, "127.0.0.1", () => { port = (server.address() as any).port; resolve(); }); });
  });
  afterEach(async () => { await new Promise<void>(resolve => server.close(() => resolve())); db.close(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each([
    ["A Monthly", "PRO_MONTHLY", "2028-02-29T12:34:56.000Z"],
    ["B Yearly", "PRO_YEARLY", "2029-01-31T12:34:56.000Z"],
    ["C Lifetime", "PRO_LIFETIME", null],
  ])("scenario %s: inventory → claim → Desktop → replacement → expiry/revoke", async (_name, product, expiry) => {
    const key = await batch(product);
    expect(allocation(key.license_id).status).toBe("ALLOCATED");
    expect((await claim(key.raw_key)).status).toBe(200);
    expect(license(key.license_id)).toMatchObject({ status: "INACTIVE", user_id: user.id, activated_at: null, expires_at: null, activation_limit: 2 });
    expect(row("SELECT COUNT(*) n FROM devices").n).toBe(0);
    expect((await verify("A")).body.data.license.plan).toBe("PRO");
    const started = license(key.license_id);
    expect(started.activated_at).toBe(now);
    expect(started.expires_at).toBe(expiry ? Date.parse(expiry) : null);
    expect(allocation(key.license_id).status).toBe("ACTIVATED");
    expect((await verify("A")).status).toBe(200);
    expect(license(key.license_id).activated_devices).toBe(1);
    expect((await verify("B")).status).toBe(200);
    for (const endpoint of ["/licenses/verify", "/licenses/activate", "/devices/register"]) {
      const rejected = await api(endpoint, { license_key: key.raw_key, device_identifier: "C" });
      expect(rejected.body.error.code).toBe("ACTIVATION_LIMIT_REACHED");
    }
    await release("A"); expect((await verify("C")).status).toBe(200);
    expect((await verify("A")).body.error.code).toBe("ACTIVATION_LIMIT_REACHED");
    await release("C"); expect((await verify("A")).status).toBe(200);
    if (product === "PRO_YEARLY") {
      expect((await api(`/admin/licenses/${key.license_id}/revoke`, {}, admin)).status).toBe(200);
      expect((await api("/licenses/verify", { license_key: key.raw_key, device_identifier: "A" })).status).toBe(403);
      expect((await api(`/admin/licenses/${key.license_id}/restore`, {}, admin)).status).toBe(200);
      expect(license(key.license_id)).toMatchObject({ activated_at: started.activated_at, expires_at: started.expires_at });
      expect((await verify("A")).body.data.license.plan).toBe("PRO");
    } else {
      now = expiry ? Date.parse(expiry) + 1 : Date.parse("2040-01-31T12:34:56Z");
      expect((await verify("A")).body.data.license.plan).toBe(expiry ? "FREE" : "PRO");
      if (!expiry) expect(license(key.license_id).expires_at).toBeNull();
    }
    invariants();
  });

  it("scenario D: released allocation remains RELEASED after legitimate claim/start", async () => {
    const key = await batch(); const allocated = allocation(key.license_id);
    expect((await api(`/admin/license-allocations/${allocated.id}/release`, { acknowledged: true }, admin)).status).toBe(200);
    expect((await claim(key.raw_key)).status).toBe(200);
    expect((await verify("A")).status).toBe(200);
    expect(allocation(key.license_id)).toMatchObject({ id: allocated.id, status: "RELEASED" });
    expect(() => db.prepare("INSERT INTO license_allocations SELECT * FROM license_allocations WHERE id = ?").run(allocated.id)).toThrow();
    invariants();
  });

  it("scenario E: concurrent Founder close at 100 and correction to 99 never reopen", async () => {
    const state = async () => (await api("/admin/commerce/pricing", undefined, admin)).body.data.founder;
    const reconcile = (body: any) => api("/admin/commerce/founder/reconcile", body, admin);
    expect((await state()).founder_purchase_count).toBe(0);
    expect((await reconcile({ count: 99, expected_revision: (await state()).revision })).status).toBe(200);
    expect((await api("/public/plans")).body.data.slice(1).every((p: any) => p.pricing_mode === "FOUNDER")).toBe(true);
    const revision = (await state()).revision;
    const results = await Promise.all([1, 2].map(() => reconcile({ count: 100, expected_revision: revision, confirm_close: true })));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const closed = await state();
    expect((await reconcile({ count: 99, expected_revision: closed.revision, confirm_decrease: true, reason: "Duplicate tally correction" })).status).toBe(200);
    expect(await state()).toMatchObject({ status: "CLOSED", founder_closed_at: closed.founder_closed_at, count_source: "MANUAL_RECONCILIATION" });
    expect((await api("/public/plans")).body.data.slice(1).map((p: any) => [p.current_price, p.activation_limit])).toEqual([[19900, 2], [89900, 2], [149900, 2]]);
    expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'COMMERCE_FOUNDER_CLOSED'").n).toBe(1);
    invariants();
  });

  it.each([
    ["2027-01-31", "PRO_MONTHLY", "2027-02-28"],
    ["2028-01-31", "PRO_MONTHLY", "2028-02-29"],
    ["2027-03-31", "PRO_MONTHLY", "2027-04-30"],
    ["2027-08-31", "PRO_MONTHLY", "2027-09-30"],
    ["2028-02-29", "PRO_YEARLY", "2029-02-28"],
  ])("calendar first-start %s %s → %s", async (start, product, end) => {
    now = Date.parse(`${start}T15:16:17Z`); const key = await batch(product);
    await claim(key.raw_key); expect((await verify("A")).status).toBe(200);
    expect(license(key.license_id).expires_at).toBe(Date.parse(`${end}T15:16:17Z`)); invariants();
  });

  it("concurrent claims and starts preserve one owner, one clock and the final slot", async () => {
    const key = await batch(); const other = makeUser("other");
    expect((await Promise.all([claim(key.raw_key), claim(key.raw_key)])).map(r => r.status)).toEqual([200, 200]);
    expect((await claim(key.raw_key, other)).status).toBe(409);
    expect((await Promise.all([verify("A"), verify("A")])).map(r => r.status)).toEqual([200, 200]);
    const clock = license(key.license_id).activated_at;
    const race = await Promise.all([verify("B"), verify("C")]);
    expect(race.map(r => r.status).sort()).toEqual([200, 400]);
    expect(license(key.license_id)).toMatchObject({ activated_at: clock, activated_devices: 2 });
    expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'LICENSE_STARTED_ON_DESKTOP'").n).toBe(1);
    invariants();
  });

  it("competing owners can claim a delivered key only once", async () => {
    const key = await batch(); const other = makeUser("competing-buyer");
    const results = await Promise.all([claim(key.raw_key), claim(key.raw_key, other)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect([user.id, other.id]).toContain(license(key.license_id).user_id);
    expect(license(key.license_id).activated_at).toBeNull();
    invariants();
  });

  it("two simultaneous first devices share one start clock and consume exactly two slots", async () => {
    const key = await batch(); await claim(key.raw_key);
    expect((await Promise.all([verify("A"), verify("B")])).map(r => r.status)).toEqual([200, 200]);
    expect(license(key.license_id)).toMatchObject({ activated_at: now, activated_devices: 2 });
    expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'LICENSE_STARTED_ON_DESKTOP'").n).toBe(1);
    invariants();
  });

  it("first-start database failure rolls back owner, clock, allocation and device", async () => {
    const key = await batch(); const before = license(key.license_id);
    db.exec("CREATE TRIGGER fail_device BEFORE INSERT ON devices BEGIN SELECT RAISE(ABORT, 'isolated fault injection'); END");
    expect((await api("/licenses/activate", { license_key: key.raw_key, device_identifier: "A" })).status).toBe(500);
    expect(license(key.license_id)).toEqual(before);
    expect(allocation(key.license_id).status).toBe("ALLOCATED");
    expect(row("SELECT COUNT(*) n FROM devices").n).toBe(0);
    expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'LICENSE_STARTED_ON_DESKTOP'").n).toBe(0);
    invariants();
  });

  it("admin lifecycle responses never disclose the stored license hash or plaintext", async () => {
    const key = await batch(); await claim(key.raw_key); await verify("A");
    for (const action of ["revoke", "restore"]) {
      const result = await api(`/admin/licenses/${key.license_id}/${action}`, {}, admin);
      expect(result.status).toBe(200);
      expect(result.body.data.license).not.toHaveProperty("license_key_hash");
      expect(JSON.stringify(result.body)).not.toContain(key.raw_key);
    }
    expect(JSON.stringify(db.prepare("SELECT * FROM licenses").all())).not.toContain(key.raw_key);
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_logs").all())).not.toContain(key.raw_key);
    invariants();
  });
});
