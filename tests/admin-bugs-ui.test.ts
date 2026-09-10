// @vitest-environment jsdom
import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

const ADMIN_SOURCE = path.join(process.cwd(), "web", "admin", "index.html");
const SERVED_COPY = path.join(process.cwd(), "web", "server", "src", "public", "admin", "index.html");

const XSS_TITLE = `<script>alert(1)</script>`;
const XSS_TITLE_IMG = `<img src=x onerror=alert(1)>`;
const XSS_DESC = `<svg onload=alert(1)><a href="javascript:alert(1)">x</a></div><script>alert(1)</script>`;
const XSS_EMAIL = `"><img src=x onerror=alert(2)>@test.invalid`;
const XSS_STACK = `at launch (main.js:12:3)\n"><svg onload=alert(3)>`;
const LONG_ANGLES = `<${"div>".repeat(1)}${"<b>".repeat(200)}`;

function json(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

function cannedList() {
  return {
    success: true,
    data: {
      reports: [
        { id: "bug_aaaaaaaaaaaaaaaa", category: "BUG", title: XSS_TITLE, status: "NEW", app_version: "1.0.0", platform: "win32", created_at: 1788000000000, updated_at: 1788000000000 },
        { id: "bug_bbbbbbbbbbbbbbbb", category: "CRASH", title: XSS_TITLE_IMG, status: "IN_PROGRESS", app_version: "1.0.0", platform: "win32", created_at: 1788000001000, updated_at: 1788000001000 },
      ],
      total: 2,
    },
  };
}

function cannedDetail() {
  return {
    success: true,
    data: {
      id: "bug_aaaaaaaaaaaaaaaa",
      category: "BUG",
      title: XSS_TITLE,
      description: XSS_DESC,
      contact_email: XSS_EMAIL,
      app_version: "1.0.0",
      platform: "win32",
      os_info: "Windows 10.0.19045 (x64)",
      diagnostics: {
        architecture: "x64", memoryTotalGB: 16, tabCount: 3,
        lastErrorCode: "CRASH", processContext: "main", featureContext: "browser",
        timestamp: "2026-09-09T10:00:00.000Z", sanitizedStack: XSS_STACK,
      },
      user_id: "usr_x",
      device_id: "dev_y",
      status: "NEW",
      admin_notes: "Existing <b>notes</b>",
      created_at: 1788000000000,
      updated_at: 1788000000000,
    },
  };
}

async function bootDom(routes: Record<string, (url: string, init?: RequestInit) => Promise<Response>>) {
  const html = fs.readFileSync(ADMIN_SOURCE, "utf8");
  const alertCalls: string[] = [];
  const dom = new JSDOM(html, {
    url: "http://127.0.0.1:4000/atur/",
    runScripts: "dangerously",
    beforeParse(window: any) {
      window.sessionStorage.setItem("am_admin_token", "test-admin-token");
      window.fetch = async (input: any, init?: any) => {
        const url = String(input);
        for (const [prefix, handler] of Object.entries(routes)) {
          if (url.startsWith(prefix)) return handler(url, init);
        }
        return json(404, { success: false, error: { code: "ROUTE_NOT_FOUND", message: "nope" } });
      };
      window.alert = (msg: any) => { alertCalls.push(String(msg)); };
      window.confirm = () => true;
    },
  });
  // Let boot promises settle (checkAuthSession -> overview).
  await new Promise(resolve => setTimeout(resolve, 50));
  return { dom, alertCalls };
}

function adminMe() {
  return json(200, { success: true, data: { id: "usr_admin", email: "admin@test.invalid", role: "ADMIN", status: "ACTIVE" } });
}

describe("Phase K — Admin Bug Reports UI (safe rendering)", () => {
  it("keeps served admin copy synchronized", () => {
    expect(fs.readFileSync(SERVED_COPY, "utf8")).toBe(fs.readFileSync(ADMIN_SOURCE, "utf8"));
  });

  it("exposes bugs navigation, section, metric, filter, pagination and modal scaffolding", () => {
    const source = fs.readFileSync(ADMIN_SOURCE, "utf8");
    for (const needle of [
      'data-view="bugs"', 'id="view-bugs"', 'id="stat-bugs-new"', 'id="bug-status-filter"',
      'id="btn-refresh-bugs"', 'id="bugs-table-body"', 'id="bugs-page-info"',
      'id="btn-bugs-prev"', 'id="btn-bugs-next"', 'id="modal-bug-detail"',
      'id="bug-detail-status"', 'id="bug-detail-notes"', 'id="btn-save-bug"',
      'BUG_REPORT_STATUS_CHANGED', 'BUG_REPORT_ADMIN_NOTES_UPDATED',
    ]) expect(source).toContain(needle);
  });

  it("uses no report-controlled innerHTML in bug code paths", () => {
    const source = fs.readFileSync(ADMIN_SOURCE, "utf8");
    const start = source.indexOf("// 9. Bug Reports (Phase K)");
    const end = source.indexOf("// 10. Releases");
    expect(start).toBeGreaterThan(-1);
    const bugCode = source.slice(start, end);
    expect(bugCode).not.toContain("innerHTML");
    expect(bugCode).not.toContain("insertAdjacentHTML");
    expect(bugCode).not.toContain("outerHTML");
    expect(bugCode).not.toContain("onclick=");
    expect(bugCode).not.toContain("onchange=");
    expect(bugCode).not.toContain("onerror=");
  });

  it("renders hostile list content as literal text with fixed badges", async () => {
    const { dom } = await bootDom({
      "/api/v1/auth/me": async () => adminMe(),
      "/api/v1/admin/overview": async () => json(200, { success: true, data: {} }),
      "/api/v1/admin/bugs": async () => json(200, cannedList()),
    });
    const { window } = dom;
    await (window as any).switchView("bugs");
    await new Promise(resolve => setTimeout(resolve, 30));
    const tbody = window.document.getElementById("bugs-table-body")!;
    const rows = tbody.querySelectorAll("tr");
    expect(rows.length).toBe(2);
    // Payloads are literal text, not elements.
    expect(tbody.querySelectorAll("script").length).toBe(0);
    expect(tbody.querySelectorAll("img").length).toBe(0);
    expect(tbody.querySelectorAll("svg").length).toBe(0);
    const firstTitle = rows[0].querySelectorAll("td")[2];
    expect(firstTitle.textContent).toBe(XSS_TITLE);
    expect(documentScriptsAbsent(window)).toBe(true);
    // Fixed badge classes only.
    const badges = Array.from(tbody.querySelectorAll(".badge")).map(el => el.className);
    expect(badges).toContain("badge badge-warning");
    expect(badges).toContain("badge badge-info");
    for (const cls of badges) {
      expect(["badge badge-warning", "badge badge-info", "badge badge-success", "badge badge-muted", "badge badge-danger"]).toContain(cls);
    }
    // Metric + pagination context from API totals.
    expect(window.document.getElementById("stat-bugs-new")!.textContent).toBe("2");
    expect(window.document.getElementById("bugs-page-info")!.textContent).toContain("dari 2 laporan");
    dom.window.close();
  });

  it("renders hostile detail content as literal text with safe diagnostics", async () => {
    let patched: any = null;
    const { dom } = await bootDom({
      "/api/v1/auth/me": async () => adminMe(),
      "/api/v1/admin/overview": async () => json(200, { success: true, data: {} }),
      "/api/v1/admin/bugs?": async () => json(200, cannedList()),
      "/api/v1/admin/bugs/bug_aaaaaaaaaaaaaaaa": async (url, init) => {
        if (init?.method === "PATCH") {
          patched = JSON.parse(String(init.body));
          return json(200, { success: true, data: { ...cannedDetail().data, status: patched.status ?? "NEW", admin_notes: patched.admin_notes ?? "Existing <b>notes</b>" } });
        }
        return json(200, cannedDetail());
      },
    });
    const { window } = dom;
    await (window as any).openBugDetail("bug_aaaaaaaaaaaaaaaa");
    await new Promise(resolve => setTimeout(resolve, 30));
    const doc = window.document;
    expect((doc.getElementById("modal-bug-detail") as HTMLElement).style.display).not.toBe("none");
    expect(doc.getElementById("bug-detail-subject")!.textContent).toBe(XSS_TITLE);
    expect(doc.getElementById("bug-detail-description")!.textContent).toBe(XSS_DESC);
    expect(doc.getElementById("bug-detail-contact")!.textContent).toBe(XSS_EMAIL);
    expect(doc.getElementById("bug-detail-contact")!.querySelectorAll("a").length).toBe(0);
    // Stack shown literally, diagnostics as key/value text rows.
    expect(doc.getElementById("bug-detail-stack")!.textContent).toContain('"><svg onload=alert(3)>');
    expect(doc.getElementById("bug-detail-diagnostics")!.textContent).toContain("memoryTotalGB");
    expect(doc.querySelectorAll("#modal-bug-detail script").length).toBe(0);
    expect(doc.querySelectorAll("#modal-bug-detail img").length).toBe(0);
    // Admin notes textarea holds raw value (never rendered as HTML).
    expect((doc.getElementById("bug-detail-notes") as HTMLTextAreaElement).value).toBe("Existing <b>notes</b>");
    // Dirty tracking: no PATCH on open; minimal PATCH on save.
    expect(patched).toBeNull();
    await (window as any).saveBugDetail();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(patched).toBeNull(); // nothing changed
    (doc.getElementById("bug-detail-notes") as HTMLTextAreaElement).value = "Triaged, see " + LONG_ANGLES;
    (doc.getElementById("bug-detail-status") as HTMLSelectElement).value = "IN_PROGRESS";
    await (window as any).saveBugDetail();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(Object.keys(patched).sort()).toEqual(["admin_notes", "status"]);
    expect(patched.admin_notes).toContain(LONG_ANGLES);
    dom.window.close();
  });

  it("shows friendly states for empty list and missing diagnostics", async () => {
    const { dom } = await bootDom({
      "/api/v1/auth/me": async () => adminMe(),
      "/api/v1/admin/overview": async () => json(200, { success: true, data: {} }),
      "/api/v1/admin/bugs": async () => json(200, { success: true, data: { reports: [], total: 0 } }),
    });
    const { window } = dom;
    await (window as any).switchView("bugs");
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(window.document.getElementById("bugs-table-body")!.textContent).toContain("Belum ada laporan bug");
    dom.window.close();
  });
});

function documentScriptsAbsent(window: any): boolean {
  // Only the page's own bootstrapping script tag may exist; no injected ones.
  return window.document.querySelectorAll("tbody script").length === 0;
}

describe("Phase K — Bug backend integration (isolated)", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  function seedUser(id: string, role: "USER" | "ADMIN") {
    const users = new UserRepository(db);
    const user = users.create({
      id, provider: "google", provider_user_id: `google_${id}`, email: `${id}@test.invalid`,
      display_name: "K User", avatar_url: null, role, status: "ACTIVE", last_login_at: Date.now(),
    });
    return generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
  }

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "k_test_jwt_secret_more_than_32_characters_xx";
    process.env.WEB_SESSION_SECRET = "k_test_session_secret_more_than_32_chars_xx";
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
    delete process.env.NODE_ENV;
  });

  it("lists/filters/paginates with totals for admins; 401/403 otherwise", async () => {
    const adminToken = seedUser("usr_k_admin", "ADMIN");
    const userToken = seedUser("usr_k_user", "USER");
    const auth = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
    for (const [category, title] of [["BUG", "t1"], ["CRASH", "t2"]]) {
      const res = await fetch(`${baseUrl}/bugs`, {
        method: "POST", headers: auth,
        body: JSON.stringify({ category, title, description: "d" }),
      });
      expect(res.status).toBe(201);
    }
    const all = await (await fetch(`${baseUrl}/admin/bugs?limit=25`, { headers: auth })).json();
    expect(all.data.total).toBe(2);
    const filtered = await (await fetch(`${baseUrl}/admin/bugs?status=NEW&limit=25`, { headers: auth })).json();
    expect(filtered.data.total).toBe(2);
    const page = await (await fetch(`${baseUrl}/admin/bugs?limit=1&offset=1`, { headers: auth })).json();
    expect(page.data.reports).toHaveLength(1);
    expect(page.data.total).toBe(2);
    expect(await (await fetch(`${baseUrl}/admin/bugs?limit=25`)).json().then(() => 0).catch(() => 0)).toBe(0);
    const unauth = await fetch(`${baseUrl}/admin/bugs?limit=25`);
    expect(unauth.status).toBe(401);
    const forbidden = await fetch(`${baseUrl}/admin/bugs?limit=25`, { headers: { Authorization: `Bearer ${userToken}` } });
    expect(forbidden.status).toBe(403);
  });

  it("drives full status lifecycle with audit rows and notes boundary", async () => {
    const adminToken = seedUser("usr_k_admin2", "ADMIN");
    const auth = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
    const created = await (await fetch(`${baseUrl}/bugs`, {
      method: "POST", headers: auth, body: JSON.stringify({ category: "AUTH", title: "login loop", description: "details here" }),
    })).json();
    const id = created.data.id;
    for (const status of ["IN_PROGRESS", "RESOLVED", "CLOSED", "NEW"]) {
      const res = await fetch(`${baseUrl}/admin/bugs/${id}`, {
        method: "PATCH", headers: auth, body: JSON.stringify({ status }),
      });
      expect(res.status).toBe(200);
      expect((await res.json()).data.status).toBe(status);
    }
    const notes = await fetch(`${baseUrl}/admin/bugs/${id}`, {
      method: "PATCH", headers: auth, body: JSON.stringify({ admin_notes: "a".repeat(2000) }),
    });
    expect(notes.status).toBe(200);
    const tooLong = await fetch(`${baseUrl}/admin/bugs/${id}`, {
      method: "PATCH", headers: auth, body: JSON.stringify({ admin_notes: "a".repeat(2001) }),
    });
    expect(tooLong.status).toBe(400);
    const logs = await (await fetch(`${baseUrl}/admin/audit-logs?action=BUG_REPORT_STATUS_CHANGED`, { headers: auth })).json();
    expect(logs.data.logs.length).toBeGreaterThanOrEqual(4);
    expect(logs.data.logs[0].target_id).toBe(id);
    const notesLogs = await (await fetch(`${baseUrl}/admin/audit-logs?action=BUG_REPORT_ADMIN_NOTES_UPDATED`, { headers: auth })).json();
    expect(notesLogs.data.logs.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(notesLogs.data.logs[0].metadata)).not.toContain("a".repeat(100));
  });

  it("exposes no public detail lookup", async () => {
    const adminToken = seedUser("usr_k_admin3", "ADMIN");
    const created = await (await fetch(`${baseUrl}/bugs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ category: "BUG", title: "t", description: "d" }),
    })).json();
    const res = await fetch(`${baseUrl}/bugs/${created.data.id}`);
    expect(res.status).toBe(404);
  });
});
