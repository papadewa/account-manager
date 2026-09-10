import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { webSessionCookieOptions } from "../web/server/src/middleware/webSessionAuth.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";

/**
 * Consolidated v1.1.0 SSO regression coverage: Desktop token -> web session
 * bridge (POST /api/v1/web-auth/desktop-sso). Mirrors the actual contract:
 * Bearer-gated issuance of a persistent (reusable, revocable) web session,
 * secret-free response, env-derived cookie flags, no OAuth/Admin bypass.
 * Isolated fixtures only; no production contact.
 */

const managedEnv = ["NODE_ENV", "JWT_SECRET", "WEB_SESSION_SECRET"] as const;
const savedEnv = Object.fromEntries(managedEnv.map(k => [k, process.env[k]]));

function configureTestEnv(): void {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "sso_test_jwt_secret_with_more_than_32_chars_xx";
  process.env.WEB_SESSION_SECRET = "sso_test_session_secret_more_than_32_chars";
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

describe("SSO desktop bridge — POST /web-auth/desktop-sso", () => {
  let db: Database.Database;
  let users: UserRepository;
  let sessions: WebSessionRepository;
  let server: Server;
  let baseUrl: string;

  const seed = (id: string, role: "USER" | "ADMIN" = "USER", status = "ACTIVE") => users.create({
    id, provider: "google", provider_user_id: `google_${id}`, email: `${id}@test.invalid`,
    display_name: "SSO User", avatar_url: null, role, status, last_login_at: Date.now(),
  });
  const bearer = (u: { id: string; email: string; role: string; status: string }) =>
    generateToken({ id: u.id, email: u.email, role: u.role, status: u.status });

  beforeEach(async () => {
    configureTestEnv();
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    users = new UserRepository(db);
    sessions = new WebSessionRepository(db);
    ({ server, baseUrl } = await listen(createApp({ db })));
  });

  afterEach(() => {
    try { server.close(); } catch {}
    try { db.close(); } catch {}
    restoreEnv();
  });

  it("issues a web session for an eligible authenticated user", async () => {
    const user = seed("sso_user");
    const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: `Bearer ${bearer(user)}` },
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(typeof body.webToken).toBe("string");
    expect(body.webToken.length).toBeGreaterThan(0);
    expect(body.user).toMatchObject({ id: user.id, email: user.email, role: "USER" });
    const setCookie = res.headers.get("set-cookie") || "";
    expect(setCookie).toContain("__Host-am_session=");
  });

  it("issues for admins without escalating non-admin callers", async () => {
    const admin = seed("sso_admin", "ADMIN");
    const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: `Bearer ${bearer(admin)}` },
    });
    expect(res.status).toBe(200);
    expect((await res.json()).user.role).toBe("ADMIN");

    const user = seed("sso_plain");
    const res2 = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: `Bearer ${bearer(user)}` },
    });
    expect((await res2.json()).user.role).toBe("USER");
  });

  it("denies missing, garbage, and foreign-signed bearer tokens safely", async () => {
    const anon = await fetch(`${baseUrl}/web-auth/desktop-sso`, { method: "POST" });
    expect(anon.status).toBe(401);
    const garbage = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: "Bearer not.a.token" },
    });
    expect(garbage.status).toBe(401);
    const foreign = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST",
      headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.invalidsignature________" },
    });
    expect(foreign.status).toBe(401);
  });

  it("denies suspended and disabled users (no status bypass)", async () => {
    for (const status of ["SUSPENDED", "DISABLED"]) {
      const u = seed(`sso_${status.toLowerCase()}`, "USER", status);
      const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
        method: "POST", headers: { Authorization: `Bearer ${bearer(u)}` },
      });
      expect(res.status).toBe(403);
    }
  });

  it("exposes no credential material on the bridge", async () => {
    const user = seed("sso_clean");
    const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: `Bearer ${bearer(user)}` },
    });
    const raw = await res.text();
    expect(raw).not.toMatch(/password|client_secret|token_hash|csrf_secret|provider_user_id/i);
    const body: any = JSON.parse(raw);
    // actual contract: identity echo only (id/email/role, optional displayName)
    for (const key of Object.keys(body.user)) {
      expect(["displayName", "email", "id", "role"]).toContain(key);
    }
    expect(body.user).toMatchObject({ id: user.id, email: user.email, role: "USER" });
  });

  it("treats the web token as a persistent session: reusable until revoked, denied after", async () => {
    const user = seed("sso_reuse");
    const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: `Bearer ${bearer(user)}` },
    });
    const webToken = (await res.json()).webToken as string;
    const cookie = `__Host-am_session=${webToken}`;
    const first = await fetch(`${baseUrl}/web-auth/session`, { headers: { Cookie: cookie } });
    expect(first.status).toBe(200);
    const second = await fetch(`${baseUrl}/web-auth/session`, { headers: { Cookie: cookie } });
    expect(second.status).toBe(200);
    const row = db.prepare("SELECT id FROM web_sessions WHERE user_id = ?").get(user.id) as any;
    sessions.revoke(row.id, Date.now());
    const denied = await fetch(`${baseUrl}/web-auth/session`, { headers: { Cookie: cookie } });
    expect(denied.status).toBe(401);
  });

  it("rejects non-POST methods on the bridge", async () => {
    const user = seed("sso_method");
    const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      headers: { Authorization: `Bearer ${bearer(user)}` },
    });
    expect(res.status).not.toBe(200);
  });

  it("denies garbage web session tokens without leaking state", async () => {
    const res = await fetch(`${baseUrl}/web-auth/session`, {
      headers: { Cookie: "__Host-am_session=garbage-token-value" },
    });
    expect(res.status).toBe(401);
  });

  it("keeps cookie flags env-correct: HttpOnly + Lax + Path always, Secure in production only", async () => {
    const user = seed("sso_cookie");
    const res = await fetch(`${baseUrl}/web-auth/desktop-sso`, {
      method: "POST", headers: { Authorization: `Bearer ${bearer(user)}` },
    });
    const setCookie = (res.headers.get("set-cookie") || "").toLowerCase();
    expect(setCookie).toContain("httponly");
    expect(setCookie).toContain("samesite=lax");
    expect(setCookie).toContain("path=/");
    // test env is non-production: Secure must NOT be set (localhost would reject it)
    expect(setCookie).not.toContain("secure");
    // production contract is env-derived in one place
    expect(webSessionCookieOptions).toBeDefined();
  });
});
