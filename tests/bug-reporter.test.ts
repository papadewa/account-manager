import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import {
  sanitizeStack,
  isSafeDiagnostics,
  toMemoryBucket,
  SANITIZED_STACK_MAX_BYTES,
  SANITIZED_STACK_MAX_FRAMES,
} from "../shared/bugDiagnostics.js";
import {
  buildBugReportBody,
  ApiClient,
  ApiClientError,
} from "../desktop/electron/services/apiClient.js";
import { SimulatedStorageAdapter } from "../desktop/electron/services/deviceIdentityService.js";
import {
  buildDiagnosticsSnapshot,
  clearMainDiagnostics,
  diagnosticsWithinLimit,
  getMainDiagnosticCount,
  recordMainDiagnosticError,
  validateBugSubmitFields,
  MAIN_DIAGNOSTIC_BUFFER_MAX,
} from "../desktop/electron/bugReport.js";
import {
  clearRendererDiagnostics,
  getRendererDiagnosticCount,
  installRendererErrorHooks,
  recordRendererError,
  RENDERER_DIAGNOSTIC_BUFFER_MAX,
} from "../desktop/src/lib/diagnostics.js";
import { mapBugSubmitError } from "../desktop/src/components/BugReportModal.js";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

const tempDirs: string[] = [];
function tempDir(prefix = "account-manager-bugrep-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const managedEnv = ["NODE_ENV", "JWT_SECRET", "WEB_SESSION_SECRET"] as const;
const savedEnv = Object.fromEntries(managedEnv.map(k => [k, process.env[k]]));
function configureTestEnv(): void {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "bugrep_test_jwt_secret_more_than_32_chars_xx";
  process.env.WEB_SESSION_SECRET = "bugrep_test_session_secret_more_than_32_chars";
}
function restoreEnv(): void {
  for (const k of managedEnv) {
    const v = savedEnv[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

async function listen(app: ReturnType<typeof createApp>): Promise<{ server: Server; baseUrl: string }> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind.");
  return { server, baseUrl: `http://127.0.0.1:${address.port}/api/v1` };
}

describe("Phase J — Desktop Bug Reporter + Safe Diagnostics", () => {
  let db: Database.Database;

  beforeEach(() => {
    configureTestEnv();
    clearMainDiagnostics();
    clearRendererDiagnostics();
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
  });

  afterEach(() => {
    try { db.close(); } catch {}
    restoreEnv();
    for (const dir of tempDirs.splice(0)) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  // J46 — sanitizer must reject/remove dangerous material, keep safe frames.
  describe("stack sanitizer", () => {
    const cases: [string, string][] = [
      ["windows path", "at launch (C:\\Users\\Saya\\app\\main.js:12:3)"],
      ["unix path", "at render (/home/budi/app/view.js:5:1)"],
      ["file url", "at load (file:///C:/app/main.js:1:1)"],
      ["https with query", "at fetch (https://x.test/a.js:1:1?token=abc)"],
      ["bearer", "Error: Bearer abcdef123456"],
      ["jwt", "Error: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature"],
      ["license assignment", "key = AM-PRO-XXXX-YYYY"],
      ["authorization header", "authorization: Basic abc"],
      ["oauth code", "oauth code=abcdef123"],
      ["pkce", "pkce_verifier=xyz"],
      ["username segment", "at run (/Users/saya/app.js:1:1)"],
      ["function args", "at launch (main.js:12:3, extra)"],
      ["raw header", "TypeError: Cannot read properties of undefined"],
    ];
    it.each(cases)("drops unsafe input: %s", (_name, input) => {
      expect(sanitizeStack(`Error: boom\n${input}`)).toBeNull();
    });

    it("keeps safe basename frames with line/column", () => {
      const out = sanitizeStack("Error: boom\nat launch (main.js:12:3)\nat view.js:5:1");
      expect(out).toBe("at launch (main.js:12:3)\nat view.js:5:1");
    });

    it("enforces 40-frame and 4KB bounds", () => {
      const frames = Array.from({ length: 100 }, (_, i) => `at fn${i} (mod${i}.js:${i + 1}:2)`);
      const out = sanitizeStack(`Error: x\n${frames.join("\n")}`);
      expect(out).not.toBeNull();
      expect(out!.split("\n")).toHaveLength(SANITIZED_STACK_MAX_FRAMES);
      expect(Buffer.byteLength(out!, "utf8")).toBeLessThanOrEqual(SANITIZED_STACK_MAX_BYTES);
      expect(sanitizeStack(null)).toBeNull();
      expect(sanitizeStack(42)).toBeNull();
    });
  });

  // J47 — allowlist assembly.
  describe("diagnostic allowlist", () => {
    it("accepts only contracted keys with valid shapes", () => {
      expect(isSafeDiagnostics({
        tabCount: 3, groupCount: 2, accountCount: 5, presetCount: 1,
        architecture: "x64", memoryTotalGB: 16, memoryFreeGB: 8,
        lastErrorCode: "CRASH", processContext: "main",
        timestamp: "2026-09-09T10:00:00.000Z", featureContext: "browser",
        sanitizedStack: "at launch (main.js:12:3)",
      })).toBe(true);
    });

    it("rejects URLs, emails, names, titles, secrets and unknown keys", () => {
      const base: any = { tabCount: 1 };
      for (const bad of [
        { url: "https://x.test/?a=b" }, { email: "a@b.c" }, { accountName: "Work" },
        { tabTitle: "Inbox" }, { presetName: "Morning" }, { groupName: "G" },
        { license_key: "AM-PRO-X" }, { token: "abc" }, { session: "s" },
        { memoryTotalGB: 12 }, { memoryTotalGB: "16" }, { tabCount: -1 },
        { architecture: "mips" }, { lastErrorCode: "MADE_UP" },
        { timestamp: "yesterday" }, { processContext: "gpu" },
      ]) {
        expect(isSafeDiagnostics({ ...base, ...bad })).toBe(false);
      }
    });

    it("maps memory to canonical coarse buckets", () => {
      expect(toMemoryBucket(0)).toBe(0);
      expect(toMemoryBucket(16)).toBe(16);
      expect(toMemoryBucket(12)).toBe(8);
      expect(toMemoryBucket(200)).toBe(128);
      expect(toMemoryBucket(NaN)).toBe(0);
    });
  });

  // J48 — opt-out omission.
  describe("diagnostic opt-out", () => {
    const fields = { category: "BUG" as const, title: "t", description: "d" };
    it("includes valid diagnostics when enabled", () => {
      const body = buildBugReportBody({ ...fields, diagnostics: { tabCount: 2 } });
      expect(body.diagnostics).toEqual({ tabCount: 2 });
    });
    it("omits the diagnostics key entirely when disabled", () => {
      const withDiag = buildBugReportBody({ ...fields, diagnostics: { tabCount: 2 } });
      expect("diagnostics" in withDiag).toBe(true);
      // omission (not {}) is the opt-out encoding; main never sends the key
      const omitted: any = { ...fields };
      delete (omitted as any).diagnostics;
      const body = buildBugReportBody(omitted);
      expect("diagnostics" in body).toBe(false);
      expect(JSON.stringify(body)).not.toContain("diagnostics");
    });
    it("never emits user_id/status/admin_notes", () => {
      const body = buildBugReportBody({ ...fields, user_id: "usr_x", status: "RESOLVED", admin_notes: "n" } as any);
      expect("user_id" in body).toBe(false);
      expect("status" in body).toBe(false);
      expect("admin_notes" in body).toBe(false);
    });
  });

  // J13/J59 — bounded memory-only buffers.
  describe("error buffers", () => {
    it("main buffer retains only the newest 50, memory-only", () => {
      for (let i = 0; i < 51; i++) recordMainDiagnosticError({ code: "UNKNOWN", featureContext: "other" });
      expect(getMainDiagnosticCount()).toBe(MAIN_DIAGNOSTIC_BUFFER_MAX);
      clearMainDiagnostics();
      expect(getMainDiagnosticCount()).toBe(0);
    });
    it("renderer buffer retains only the newest 30", () => {
      installRendererErrorHooks();
      installRendererErrorHooks(); // idempotent
      for (let i = 0; i < 31; i++) recordRendererError({ code: "TIMEOUT", featureContext: "browser" });
      expect(getRendererDiagnosticCount()).toBe(RENDERER_DIAGNOSTIC_BUFFER_MAX);
      clearRendererDiagnostics();
      expect(getRendererDiagnosticCount()).toBe(0);
    });
    it("main snapshot stays within backend limits", () => {
      recordMainDiagnosticError({ code: "CRASH", featureContext: "browser", error: "Error: x\nat launch (main.js:12:3)" });
      const snap = buildDiagnosticsSnapshot({ tabCount: 3, groupCount: 2, accountCount: 5, presetCount: 1 });
      expect(isSafeDiagnostics(snap)).toBe(true);
      expect(diagnosticsWithinLimit(snap)).toBe(true);
    });
  });

  // J49 — version follows runtime, never hardcoded.
  describe("app version authority", () => {
    it("main submit path uses app.getVersion() with no hardcoded version", () => {
      const mainSrc = fs.readFileSync("desktop/electron/main.ts", "utf8");
      const bugSection = mainSrc.slice(mainSrc.indexOf("Bug Reporter (Phase J)"));
      expect(bugSection).toContain("app.getVersion()");
      expect(bugSection).not.toMatch(/["']1\.[01]\.0["']/);
    });
    it("body passes the runtime version through untouched", () => {
      expect(buildBugReportBody({ category: "BUG", title: "t", description: "d", app_version: "9.9.9" }).app_version).toBe("9.9.9");
    });
  });

  // J50–J55/J61 — live isolated backend integration.
  describe("backend integration (isolated)", () => {
    function seedUser(id: string, role: "USER" | "ADMIN" = "USER") {
      const users = new UserRepository(db);
      const user = users.create({
        id, provider: "google", provider_user_id: `google_${id}`, email: `${id}@test.invalid`,
        display_name: "Bugrep User", avatar_url: null, role, status: "ACTIVE", last_login_at: Date.now(),
      });
      const token = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
      return { user, token };
    }
    function clientFor(baseUrl: string, token?: string): ApiClient {
      const client = new ApiClient(baseUrl, tempDir(), new SimulatedStorageAdapter("machine-j", "user-j"));
      if (token) client.setToken(token);
      return client;
    }

    it("authenticated submission sends Bearer, server derives user_id", async () => {
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        const { user, token } = seedUser("usr_bugrep_auth");
        const client = clientFor(baseUrl, token);
        const result = await client.submitBugReport({
          category: "BUG", title: "Something broke", description: "Steps to reproduce",
          app_version: "1.0.0", platform: "win32", os_info: "Windows 10.0.19045 (x64)",
          diagnostics: { tabCount: 2, groupCount: 1 },
        });
        expect(result.status).toBe("NEW");
        const row = db.prepare("SELECT * FROM bug_reports WHERE id = ?").get(result.id) as any;
        expect(row.user_id).toBe(user.id);
        expect(row.status).toBe("NEW");
      } finally {
        server.close();
      }
    });

    it("client-sent user_id/status are rejected, never trusted", async () => {
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        const { token } = seedUser("usr_bugrep_spoof");
        const res = await fetch(`${baseUrl}/bugs`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ category: "BUG", title: "t", description: "d", user_id: "usr_victim", status: "RESOLVED" }),
        });
        expect(res.status).toBe(400);
      } finally {
        server.close();
      }
    });

    it("restricted anonymous fallback works with reason; reasonless fails", async () => {
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        const anon = clientFor(baseUrl);
        const ok = await anon.submitBugReport(
          { category: "AUTH", title: "cannot log in", description: "oauth loops", anonymous_reason: "LOGIN_FAILURE" },
          { anonymous: true },
        );
        expect(ok.status).toBe("NEW");
        const row = db.prepare("SELECT * FROM bug_reports WHERE id = ?").get(ok.id) as any;
        expect(row.user_id).toBeNull();
        await expect(anon.submitBugReport(
          { category: "AUTH", title: "t", description: "d", anonymous_reason: "LOGIN_FAILURE" },
          { anonymous: false },
        )).rejects.toBeTruthy();
        const bad = await fetch(`${baseUrl}/bugs`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "AUTH", title: "t", description: "d" }),
        });
        expect(bad.status).toBe(400);
        const mismatched = await fetch(`${baseUrl}/bugs`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "BUG", title: "t", description: "d", anonymous_reason: "LOGIN_FAILURE" }),
        });
        expect(mismatched.status).toBe(400);
      } finally {
        server.close();
      }
    });

    it("invalid token fails closed without silent downgrade or rows", async () => {
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        seedUser("usr_bugrep_bad");
        const client = clientFor(baseUrl, "bogus.token.value");
        const before = (db.prepare("SELECT COUNT(*) AS n FROM bug_reports").get() as any).n;
        await expect(client.submitBugReport({ category: "BUG", title: "t", description: "d" })).rejects.toMatchObject({ status: 401 });
        const after = (db.prepare("SELECT COUNT(*) AS n FROM bug_reports").get() as any).n;
        expect(after).toBe(before);
      } finally {
        server.close();
      }
    });

    it("offline transport error is safe and creates nothing", async () => {
      const client = clientFor("http://127.0.0.1:1/api/v1");
      await expect(client.submitBugReport({ category: "BUG", title: "t", description: "d" })).rejects.toBeInstanceOf(ApiClientError);
      const count = (db.prepare("SELECT COUNT(*) AS n FROM bug_reports").get() as any).n;
      expect(count).toBe(0);
    });

    it("rate limiter returns 429 on abusive bursts", async () => {
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        const { token } = seedUser("usr_bugrep_burst");
        const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
        let limited = 0;
        for (let i = 0; i < 12; i++) {
          const res = await fetch(`${baseUrl}/bugs`, {
            method: "POST", headers,
            body: JSON.stringify({ category: "BUG", title: `burst ${i}`, description: "rate test" }),
          });
          if (res.status === 429) limited++;
        }
        expect(limited).toBeGreaterThan(0);
        expect(mapBugSubmitError("RATE_LIMIT_EXCEEDED", 429)).toMatch(/Tunggu|tunggu|nanti/);
      } finally {
        server.close();
      }
    });
  });

  // J33/J54 error mapping.
  describe("submit error UX mapping", () => {
    it("maps codes to safe user messages without backend text", () => {
      expect(mapBugSubmitError("INVALID_BUG_REPORT", 400)).toMatch(/valid|Valid|periksa|Periksa/);
      expect(mapBugSubmitError("INVALID_TOKEN", 401)).toMatch(/login|Login/);
      expect(mapBugSubmitError("DIAGNOSTICS_TOO_LARGE", 413)).toMatch(/besar|diagnostik/);
      expect(mapBugSubmitError("RATE_LIMIT_EXCEEDED", 429)).toMatch(/Tunggu|tunggu/);
      expect(mapBugSubmitError(undefined, 500)).toMatch(/Server|server/);
      expect(mapBugSubmitError(undefined, null)).toMatch(/koneksi|Koneksi/);
    });
  });

  // J56–J58/J60 modal, entries, IPC surface contracts.
  describe("UI and IPC contracts", () => {
    const modal = fs.readFileSync("desktop/src/components/BugReportModal.tsx", "utf8");
    const appSrc = fs.readFileSync("desktop/src/App.tsx", "utf8");
    const preloadTs = fs.readFileSync("desktop/electron/preload.ts", "utf8");
    const preloadCjs = fs.readFileSync("desktop/electron/preload.cjs", "utf8");
    const mainSrc = fs.readFileSync("desktop/electron/main.ts", "utf8");

    it("modal exposes the full contract with safe rendering", () => {
      for (const needle of [
        "Kategori", "Judul", "Deskripsi", "Email kontak", "Sertakan data diagnostik",
        "Lihat pratinjau diagnostik", "password, token login", "Jangan tulis password",
        "Kirim Laporan", "Batal", "Mengirim", "Laporan terkirim",
      ]) expect(modal).toContain(needle);
      expect(modal).toContain("useState(true)"); // diagnostics default ON
      expect(modal).toContain("TITLE_MAX");
      expect(modal).not.toMatch(/innerHTML|dangerouslySetInnerHTML/);
      expect(modal).toContain("anonymous_reason");
    });

    it("sidebar and crash entries open the modal without auto-submit", () => {
      expect(appSrc).toContain("Bantuan &amp; Lapor Bug");
      expect(appSrc).toContain("Laporkan Masalah Ini");
      expect(appSrc).toContain("openBugReporter({");
      expect(appSrc).toContain('category: "CRASH"');
      expect(appSrc).not.toMatch(/bugSubmitReport\(\{\s*category:\s*"CRASH"[^}]*auto/i);
    });

    it("preload exposes only the three narrow bug methods", () => {
      for (const src of [preloadTs, preloadCjs]) {
        expect(src).toContain("bugGetDiagnostics");
        expect(src).toContain("bugSubmitReport");
        expect(src).toContain("bugRecordError");
        expect(src).not.toMatch(/getSystemInfo|readLog|getEnv|execShell|bugGetEnv|bugReadFile/);
      }
    });

    it("main validates submit fields and never trusts renderer diagnostics wholesale", () => {
      expect(mainSrc).toContain("validateBugSubmitFields(fields, authed)");
      expect(mainSrc).toContain("buildDiagnosticsSnapshot(");
      expect(mainSrc).toContain("app.getVersion()");
    });
  });

  // J60 field-validation matrix (main-side contract).
  describe("submit field validation", () => {
    const good = { category: "BUG", title: "t", description: "d" };
    it("accepts authenticated reports and rejects anonymous mixing", () => {
      expect(validateBugSubmitFields(good, true).anonymous).toBe(false);
      expect(() => validateBugSubmitFields({ ...good, anonymous_reason: "LOGIN_FAILURE" }, true)).toThrow();
    });
    it("requires reason + category match for anonymous", () => {
      expect(validateBugSubmitFields({ ...good, anonymous_reason: "STARTUP_FAILURE" }, false).anonymous).toBe(true);
      expect(() => validateBugSubmitFields(good, false)).toThrow();
      expect(() => validateBugSubmitFields({ ...good, category: "BUG", anonymous_reason: "LOGIN_FAILURE" }, false)).toThrow();
      expect(validateBugSubmitFields({ ...good, category: "AUTH", anonymous_reason: "LOGIN_FAILURE" }, false).anonymous).toBe(true);
    });
    it("rejects malformed fields", () => {
      expect(() => validateBugSubmitFields(null, true)).toThrow();
      expect(() => validateBugSubmitFields({ ...good, category: "NOPE" }, true)).toThrow();
      expect(() => validateBugSubmitFields({ ...good, title: "" }, true)).toThrow();
      expect(() => validateBugSubmitFields({ ...good, title: "x".repeat(201) }, true)).toThrow();
      expect(() => validateBugSubmitFields({ ...good, description: "x".repeat(3001) }, true)).toThrow();
      expect(() => validateBugSubmitFields({ ...good, contact_email: "not-an-email" }, true)).toThrow();
      expect(validateBugSubmitFields({ ...good, contact_email: "a@b.c" }, true).contact_email).toBe("a@b.c");
    });
  });
});
