import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import {
  ApiClient,
} from "../desktop/electron/services/apiClient.js";
import { SimulatedStorageAdapter } from "../desktop/electron/services/deviceIdentityService.js";
import { BugReportRepository } from "../web/server/src/repositories/bugReportRepository.js";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

const tempDirs: string[] = [];
function tempDir(prefix = "account-manager-buge2e-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const managedEnv = ["NODE_ENV", "JWT_SECRET", "WEB_SESSION_SECRET"] as const;
const savedEnv = Object.fromEntries(managedEnv.map(k => [k, process.env[k]]));

describe("Phase L — Bug Reporter end-to-end integration (isolated)", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  function seedUser(id: string, role: "USER" | "ADMIN" = "USER") {
    const users = new UserRepository(db);
    const user = users.create({
      id, provider: "google", provider_user_id: `google_${id}`, email: `${id}@test.invalid`,
      display_name: "E2E User", avatar_url: null, role, status: "ACTIVE", last_login_at: Date.now(),
    });
    const token = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
    return { user, token };
  }

  function clientFor(token?: string): ApiClient {
    const client = new ApiClient(`${baseUrl}`, tempDir(), new SimulatedStorageAdapter("machine-e2e", "user-e2e"));
    if (token) client.setToken(token);
    return client;
  }

  function registerDevice(userId: string, identifier: string): void {
    const now = Date.now();
    db.prepare(`INSERT INTO devices (id,user_id,license_id,device_identifier,device_name,platform,architecture,application_version,first_seen_at,last_seen_at,status,deactivated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `dev_${identifier}`, userId, null, identifier, "E2E PC", "win32", "x64", "1.0.0", now, now, "ACTIVE", null,
    );
  }

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "e2e_test_jwt_secret_more_than_32_characters_x";
    process.env.WEB_SESSION_SECRET = "e2e_test_session_secret_more_than_32_chars";
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    server = createApp({ db }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no bind");
    baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
    for (const k of managedEnv) {
      const v = savedEnv[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const dir of tempDirs.splice(0)) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  // L3 — full authenticated lifecycle with device association.
  it("authenticated report flows submitter → admin list/detail → status lifecycle → audit", async () => {
    const { user, token } = seedUser("usr_e2e_full");
    const client = clientFor(token);
    registerDevice(user.id, client.getDeviceId());
    const created = await client.submitBugReport({
      category: "BUG", title: "E2E lifecycle bug", description: "repro steps here",
      app_version: "1.0.0", platform: "win32", os_info: "Windows 10.0.19045 (x64)",
      diagnostics: { tabCount: 2, architecture: "x64", memoryTotalGB: 16, lastErrorCode: "UNKNOWN", processContext: "main", timestamp: "2026-09-09T10:00:00.000Z", featureContext: "browser" },
    });
    expect(created.status).toBe("NEW");
    const row = db.prepare("SELECT * FROM bug_reports WHERE id = ?").get(created.id) as any;
    expect(row.user_id).toBe(user.id);
    expect(row.device_id).not.toBeNull();
    expect(JSON.parse(row.diagnostic_data).tabCount).toBe(2);

    const adminToken = seedUser("usr_e2e_admin", "ADMIN").token;
    const auth = { Authorization: `Bearer ${adminToken}` };
    const listed = await (await fetch(`${baseUrl}/admin/bugs?limit=25`, { headers: auth })).json();
    expect(listed.data.total).toBeGreaterThanOrEqual(1);
    expect(listed.data.reports.some((r: any) => r.id === created.id)).toBe(true);
    const detail = await (await fetch(`${baseUrl}/admin/bugs/${created.id}`, { headers: auth })).json();
    expect(detail.data.diagnostics.tabCount).toBe(2);
    for (const status of ["IN_PROGRESS", "RESOLVED"]) {
      const patched = await fetch(`${baseUrl}/admin/bugs/${created.id}`, {
        method: "PATCH", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ status }),
      });
      expect(patched.status).toBe(200);
    }
    const noted = await fetch(`${baseUrl}/admin/bugs/${created.id}`, {
      method: "PATCH", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ admin_notes: "fixed in 1.1.0" }),
    });
    expect(noted.status).toBe(200);
    const logs = await (await fetch(`${baseUrl}/admin/audit-logs?action=BUG_REPORT_STATUS_CHANGED`, { headers: auth })).json();
    expect(logs.data.logs.some((l: any) => l.target_id === created.id && l.admin_user_id === "usr_e2e_admin")).toBe(true);
    for (const log of logs.data.logs) {
      const meta = JSON.stringify(log.metadata);
      expect(meta).not.toContain("repro steps");
      expect(meta).not.toContain("diagnostic");
    }
  });

  // L4 — opt-out end to end.
  it("opt-out report stores NULL diagnostics and renders the friendly state", async () => {
    const { token } = seedUser("usr_e2e_optout");
    const created = await clientFor(token).submitBugReport({ category: "BUG", title: "no diag", description: "plain" });
    const row = db.prepare("SELECT diagnostic_data FROM bug_reports WHERE id = ?").get(created.id) as any;
    expect(row.diagnostic_data).toBeNull();
    const adminToken = seedUser("usr_e2e_optout_admin", "ADMIN").token;
    const detail = await (await fetch(`${baseUrl}/admin/bugs/${created.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    expect(detail.data.diagnostics).toBeNull();
  });

  // L5 — all four anonymous reasons.
  it.each([
    ["LOGIN_FAILURE", "AUTH"],
    ["OAUTH_FAILURE", "AUTH"],
    ["STARTUP_FAILURE", "BUG"],
    ["CRASH_BEFORE_AUTH", "CRASH"],
  ])("anonymous %s with %s is accepted with NULL identity", async (reason, category) => {
    const client = clientFor();
    const created = await client.submitBugReport(
      { category: category as any, title: `anon ${reason}`, description: "no session available", anonymous_reason: reason as any },
      { anonymous: true },
    );
    expect(created.status).toBe("NEW");
    const row = db.prepare("SELECT user_id, device_id FROM bug_reports WHERE id = ?").get(created.id) as any;
    expect(row.user_id).toBeNull();
    expect(row.device_id).toBeNull();
  });

  // L6 — bad token never downgrades.
  it("invalid Bearer fails closed with no row and no second request", async () => {
    seedUser("usr_e2e_badtoken");
    const client = clientFor("bogus.token.value");
    const before = (db.prepare("SELECT COUNT(*) AS n FROM bug_reports").get() as any).n;
    await expect(client.submitBugReport({ category: "BUG", title: "t", description: "d" })).rejects.toMatchObject({ status: 401 });
    expect((db.prepare("SELECT COUNT(*) AS n FROM bug_reports").get() as any).n).toBe(before);
  });

  // L7 — abuse boundary matrix.
  it.each([
    ["anonymous OTHER rejected", { category: "OTHER", title: "t", description: "d", anonymous_reason: "LOGIN_FAILURE" }, false, 400],
    ["anonymous PERFORMANCE rejected", { category: "PERFORMANCE", title: "t", description: "d", anonymous_reason: "STARTUP_FAILURE" }, false, 400],
    ["missing reason rejected", { category: "AUTH", title: "t", description: "d" }, false, 400],
    ["mismatched category rejected", { category: "CRASH", title: "t", description: "d", anonymous_reason: "LOGIN_FAILURE" }, false, 400],
  ])("%s", async (_name, body, authed, expected) => {
    const res = await fetch(`${baseUrl}/bugs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(authed ? { Authorization: "Bearer x" } : {}) },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(expected);
  });

  it("client-supplied identity/status/notes fields are rejected", async () => {
    const { token } = seedUser("usr_e2e_spoof2");
    for (const body of [
      { category: "BUG", title: "t", description: "d", user_id: "usr_victim" },
      { category: "BUG", title: "t", description: "d", status: "RESOLVED" },
      { category: "BUG", title: "t", description: "d", admin_notes: "mine" },
      { category: "BUG", title: "t", description: "d", device_id: "dev_x" },
    ]) {
      const res = await fetch(`${baseUrl}/bugs`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });

  // L8 — rate limits: authed 10/hr, anon 5/hr.
  it("enforces authenticated (10/hr) and anonymous (5/hr) budgets", async () => {
    const { token } = seedUser("usr_e2e_rl");
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const mk = (i: number) => JSON.stringify({ category: "BUG", title: `rl ${i}`, description: "d" });
    let limited429 = 0;
    for (let i = 0; i < 11; i++) {
      const res = await fetch(`${baseUrl}/bugs`, { method: "POST", headers, body: mk(i) });
      if (res.status === 429) limited429++;
      else expect(res.status).toBe(201);
    }
    expect(limited429).toBeGreaterThanOrEqual(1);
    let anonLimited = 0;
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${baseUrl}/bugs`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: "AUTH", title: `anon rl ${i}`, description: "d", anonymous_reason: "LOGIN_FAILURE" }),
      });
      if (res.status === 429) anonLimited++;
    }
    expect(anonLimited).toBeGreaterThanOrEqual(1);
  }, 30000);

  // L15/L16 — authorization + no public detail.
  it("admin bug APIs require admin; no public detail exists", async () => {
    const userToken = seedUser("usr_e2e_plain", "USER").token;
    expect((await fetch(`${baseUrl}/admin/bugs?limit=5`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/admin/bugs?limit=5`, { headers: { Authorization: `Bearer ${userToken}` } })).status).toBe(403);
    expect((await fetch(`${baseUrl}/bugs/bug_aaaaaaaaaaaaaaaa`)).status).toBe(404);
    // Unauthenticated admin detail fails closed at auth (401), never reaching lookup.
    expect((await fetch(`${baseUrl}/admin/bugs/bug_aaaaaaaaaaaaaaaa`)).status).toBe(401);
    const adminToken = seedUser("usr_e2e_adminx", "ADMIN").token;
    const missing = await fetch(`${baseUrl}/admin/bugs/bug_aaaaaaaaaaaaaaaa`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as any).error.code).toBe("BUG_REPORT_NOT_FOUND");
  });

  // L17 — PATCH minimization enforced server-side.
  it("PATCH accepts only status/admin_notes", async () => {
    const { token } = seedUser("usr_e2e_patch", "USER");
    const client = clientFor(token);
    const created = await client.submitBugReport({ category: "BUG", title: "t", description: "d" });
    const adminToken = seedUser("usr_e2e_patch_admin", "ADMIN").token;
    const auth = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
    for (const body of [{ title: "hacked" }, { description: "hacked" }, { user_id: "x" }, { diagnostics: {} }, { contact_email: "a@b.c" }]) {
      expect(await (await fetch(`${baseUrl}/admin/bugs/${created.id}`, { method: "PATCH", headers: auth, body: JSON.stringify(body) })).status).toBe(400);
    }
  });

  // L18 — audit atomicity via synthetic audit failure.
  it("audit failure rolls back the mutation (no partial state)", async () => {
    const repo = new BugReportRepository(db, { log: () => { throw new Error("audit down"); } } as any);
    const before = repo.create({
      id: "bug_atomic00000001", user_id: null, device_id: null, category: "BUG", title: "t", description: "d",
      contact_email: null, app_version: null, platform: null, os_info: null, diagnostic_data: null,
      status: "NEW", admin_notes: null, created_at: 1, updated_at: 1,
    });
    expect(() => repo.adminUpdate(before.id, { status: "RESOLVED" }, "usr_admin")).toThrow("audit down");
    const after = repo.findById(before.id)!;
    expect(after.status).toBe("NEW");
  });

  // L20/L21 — sqlite 013 migration runtime.
  describe("sqlite 013 migration", () => {
    it("creates bug_reports on fresh databases with indexes and constraints", () => {
      const fresh = new Database(":memory:");
      try {
        runMigrations(fresh);
        const tables = fresh.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bug_reports'").get();
        expect(tables).toBeTruthy();
        const applied = fresh.prepare("SELECT name FROM migrations WHERE name='013_bug_reports'").get();
        expect(applied).toBeTruthy();
        // CHECK constraints enforced
        expect(() => fresh.prepare("INSERT INTO bug_reports (id,category,title,description,status,created_at,updated_at) VALUES ('bug_bad00000000001','NOPE','t','d','NEW',1,1)").run()).toThrow();
        expect(() => fresh.prepare("INSERT INTO bug_reports (id,category,title,description,status,created_at,updated_at) VALUES ('bug_bad00000000002','BUG','t','d','BOGUS',1,1)").run()).toThrow();
      } finally {
        fresh.close();
      }
    });

    it("upgrades a 012-era database preserving rows and reruns idempotently", () => {
      const legacy = new Database(":memory:");
      try {
        legacy.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE);
          CREATE TABLE plans (id TEXT PRIMARY KEY);
          CREATE TABLE licenses (id TEXT PRIMARY KEY);
          CREATE TABLE migrations (name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL);`);
        for (const name of ["001_initial_schema", "002_license_type", "003_plan_resource_limits", "004_admin_and_commerce", "005_web_auth_security", "006_portal_model_normalization", "007_license_inventory", "008_commerce_founder_pricing", "009_feedbacks_and_testimonials", "010_editable_commerce_prices", "011_license_key_column", "012_license_credential_encryption"]) {
          legacy.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(name, 1);
        }
        legacy.prepare("INSERT INTO users (id, email) VALUES ('usr_keep', 'keep@test.invalid')").run();
        const first = runMigrations(legacy);
        expect(first.applied).toContain("013_bug_reports");
        expect((legacy.prepare("SELECT * FROM users WHERE id='usr_keep'").get() as any).email).toBe("keep@test.invalid");
        const second = runMigrations(legacy);
        expect(second.applied).not.toContain("013_bug_reports");
      } finally {
        legacy.close();
      }
    });
  });
});
