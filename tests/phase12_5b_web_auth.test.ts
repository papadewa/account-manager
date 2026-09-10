import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { createApp } from "../web/server/src/app.js";
import { assertProductionSecurityConfig } from "../web/server/src/config/security.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { WebOAuthStateRepository } from "../web/server/src/repositories/webOAuthStateRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";
import {
  GoogleWebAuthStateService,
  validateInternalReturnTo,
  type GoogleWebAuthProvider,
} from "../web/server/src/services/googleWebAuthService.js";
import {
  hashOpaqueToken,
  WEB_SESSION_ABSOLUTE_LIFETIME_MS,
  WEB_SESSION_IDLE_TIMEOUT_MS,
  WebSessionService,
} from "../web/server/src/services/webSessionService.js";

const managedEnvironment = [
  "NODE_ENV", "JWT_SECRET", "JWT_EXPIRES_IN", "WEB_SESSION_SECRET",
  "PUBLIC_ORIGIN", "CORS_ORIGIN", "TRUST_PROXY",
  "GOOGLE_WEB_CLIENT_ID", "GOOGLE_WEB_CLIENT_SECRET", "GOOGLE_WEB_REDIRECT_URI",
  "WEB_AUTH_RATE_LIMIT_WINDOW_MS", "WEB_AUTH_RATE_LIMIT_MAX_REQUESTS",
] as const;
const originalEnvironment = Object.fromEntries(managedEnvironment.map(key => [key, process.env[key]]));

function restoreEnvironment(): void {
  for (const key of managedEnvironment) {
    const value = originalEnvironment[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function configureDevelopment(): void {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "test_jwt_secret_with_more_than_thirty_two_characters";
  process.env.WEB_SESSION_SECRET = "test_web_session_secret_with_more_than_thirty_two_chars";
  process.env.GOOGLE_WEB_CLIENT_ID = "web-test.apps.googleusercontent.com";
  process.env.GOOGLE_WEB_CLIENT_SECRET = "test-google-web-secret";
  process.env.GOOGLE_WEB_REDIRECT_URI = "http://127.0.0.1:4000/api/v1/web-auth/google/callback";
}

function createUser(users: UserRepository, id = "usr_web_test", role: "USER" | "ADMIN" = "USER") {
  return users.create({
    id,
    provider: "google",
    provider_user_id: `google_${id}`,
    email: `${id}@test.invalid`,
    display_name: "Web Test User",
    avatar_url: "https://images.test.invalid/avatar.png",
    role,
    status: "ACTIVE",
    last_login_at: Date.now(),
  });
}

async function listen(app: ReturnType<typeof createApp>): Promise<{ server: Server; baseUrl: string }> {
  const server = app.listen(0);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port.");
  return { server, baseUrl: `http://127.0.0.1:${address.port}/api/v1` };
}

function cookiePair(setCookie: string | null): string {
  if (!setCookie) throw new Error("Expected Set-Cookie response header.");
  return setCookie.split(";", 1)[0];
}

const fakeGoogleProvider: GoogleWebAuthProvider = {
  async exchangeCode({ code, codeVerifier }) {
    expect(code).toBe("valid-code");
    expect(codeVerifier.length).toBeGreaterThan(40);
    return {
      sub: "google-web-subject",
      email: "portal-user@test.invalid",
      displayName: "Portal User",
      avatarUrl: "https://images.test.invalid/portal.png",
    };
  },
};

describe("Phase 12.5B — Web Auth + Portal Security Gate", () => {
  let db: Database.Database;
  let users: UserRepository;
  let sessions: WebSessionRepository;

  beforeEach(() => {
    restoreEnvironment();
    configureDevelopment();
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    users = new UserRepository(db);
    sessions = new WebSessionRepository(db);
  });

  afterEach(() => {
    db.close();
    restoreEnvironment();
  });

  it("stores only hashes for opaque sessions and keeps the absolute expiry fixed", () => {
    const user = createUser(users);
    const service = new WebSessionService(sessions, users);
    const issuedAt = 10_000;
    const issued = service.issue(user.id, issuedAt);
    const another = service.issue(user.id, issuedAt);
    const stored = sessions.findById(issued.session.id)!;

    expect(stored.token_hash).toBe(hashOpaqueToken(issued.token));
    expect(stored.token_hash).not.toContain(issued.token);
    expect(another.token).not.toBe(issued.token);
    expect(stored.csrf_secret_hash).not.toContain(issued.csrfToken);
    expect(stored.expires_at).toBe(issuedAt + WEB_SESSION_ABSOLUTE_LIFETIME_MS);

    const used = service.authenticate(issued.token, issuedAt + 1_000);
    expect(used.session.last_used_at).toBe(issuedAt + 1_000);
    expect(used.session.expires_at).toBe(stored.expires_at);
    expect(sessions.findById(issued.session.id)!.expires_at).toBe(stored.expires_at);
  });

  it("enforces idle and absolute expiry and independently revokes multiple sessions", () => {
    const user = createUser(users);
    const service = new WebSessionService(sessions, users);
    const first = service.issue(user.id, 1_000);
    const second = service.issue(user.id, 2_000);

    service.revokeCurrent(first.session.id, 3_000);
    expect(() => service.authenticate(first.token, 3_001)).toThrowError(/invalid or revoked/i);
    expect(service.authenticate(second.token, 3_001).user.id).toBe(user.id);

    const idle = service.issue(user.id, 10_000);
    expect(() => service.authenticate(idle.token, 10_000 + WEB_SESSION_IDLE_TIMEOUT_MS)).toThrowError(/inactivity/i);
    const absolute = service.issue(user.id, 20_000);
    expect(() => service.authenticate(absolute.token, 20_000 + WEB_SESSION_ABSOLUTE_LIFETIME_MS)).toThrowError(/expired/i);
  });

  it("blocks session issuance and active-session reuse after database suspension", () => {
    const user = createUser(users, "usr_status_gate");
    const service = new WebSessionService(sessions, users);
    const issued = service.issue(user.id);
    users.updateStatus(user.id, "SUSPENDED");

    expect(() => service.issue(user.id)).toThrowError(/suspended/i);
    expect(() => service.authenticate(issued.token)).toThrowError(/suspended/i);
    expect(sessions.findById(issued.session.id)!.revoked_at).not.toBeNull();
  });

  it("creates encrypted, hashed, short-lived, single-use OAuth state with PKCE", async () => {
    const stateRepo = new WebOAuthStateRepository(db);
    const service = new GoogleWebAuthStateService(stateRepo);
    const started = await service.createAuthorizationRequest("/account?tab=devices", 100_000);
    const authorizationUrl = new URL(started.authorizationUrl);
    const stored = db.prepare("SELECT * FROM web_oauth_states").get() as any;

    expect(authorizationUrl.hostname).toBe("accounts.google.com");
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4000/api/v1/web-auth/google/callback");
    expect(authorizationUrl.searchParams.get("prompt")).toBe("select_account");
    expect(authorizationUrl.searchParams.get("code_challenge")).not.toBe(started.codeVerifier);
    expect(stored.state_hash).toBe(hashOpaqueToken(started.state));
    expect(stored.encrypted_pkce_verifier).not.toContain(started.codeVerifier);
    expect(stored.expires_at - stored.created_at).toBe(10 * 60 * 1000);

    expect((await service.consumeState(started.state, 100_001)).returnTo).toBe("/account?tab=devices");
    await expect(service.consumeState(started.state, 100_002)).rejects.toThrowError(/already been used/i);
    await expect(service.consumeState("wrong-state", 100_002)).rejects.toThrowError(/invalid/i);
  });

  it("rejects expired OAuth state and external or encoded return redirects", async () => {
    const service = new GoogleWebAuthStateService(new WebOAuthStateRepository(db));
    const started = await service.createAuthorizationRequest("/account", 50_000);
    await expect(service.consumeState(started.state, 50_000 + 10 * 60 * 1000)).rejects.toThrowError(/expired/i);
    expect(() => validateInternalReturnTo("https://evil.invalid/steal")).toThrowError(/internal path/i);
    expect(() => validateInternalReturnTo("%2F%2Fevil.invalid/steal")).toThrowError(/internal path/i);
    expect(() => validateInternalReturnTo("/%5Cevil.invalid")).toThrowError(/internal path/i);
  });

  it("completes server-owned OAuth, returns a privacy-safe session DTO, and enforces CSRF logout", async () => {
    const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
    try {
      const start = await fetch(`${baseUrl}/web-auth/google/start?return_to=${encodeURIComponent("/account")}`, { redirect: "manual" });
      expect(start.status).toBe(302);
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;

      const callback = await fetch(`${baseUrl}/web-auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`, { redirect: "manual" });
      expect(callback.status).toBe(303);
      expect(callback.headers.get("location")).toBe("/account");
      const setCookie = callback.headers.get("set-cookie");
      expect(setCookie).toContain("__Host-am_session=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Lax");
      expect(setCookie).toContain("Path=/");
      expect(setCookie).toContain(`Max-Age=${Math.floor(WEB_SESSION_ABSOLUTE_LIFETIME_MS / 1000)}`);
      expect(setCookie).not.toContain("Domain=");
      const cookie = cookiePair(setCookie);

      const sessionResponse = await fetch(`${baseUrl}/web-auth/session`, { headers: { Cookie: cookie } });
      expect(sessionResponse.status).toBe(200);
      expect(sessionResponse.headers.get("cache-control")).toBe("no-store");
      const sessionBody = await sessionResponse.json() as any;
      expect(sessionBody.authenticated).toBe(true);
      expect(sessionBody.user.email).toBe("portal-user@test.invalid");
      expect(sessionBody.user.role).toBeUndefined();
      expect(sessionBody.user.provider_user_id).toBeUndefined();
      expect(sessionBody.token).toBeUndefined();
      expect(sessionBody.token_hash).toBeUndefined();
      expect(sessionBody.session.id).toBeUndefined();
      expect(sessionBody.csrfToken).toMatch(/^[A-Za-z0-9_-]+$/);

      const missingCsrf = await fetch(`${baseUrl}/web-auth/logout`, { method: "POST", headers: { Cookie: cookie } });
      expect(missingCsrf.status).toBe(403);
      const invalidCsrf = await fetch(`${baseUrl}/web-auth/logout`, {
        method: "POST", headers: { Cookie: cookie, "X-CSRF-Token": "wrong-token" },
      });
      expect(invalidCsrf.status).toBe(403);
      const logout = await fetch(`${baseUrl}/web-auth/logout`, {
        method: "POST", headers: { Cookie: cookie, "X-CSRF-Token": sessionBody.csrfToken },
      });
      expect(logout.status).toBe(200);
      expect(logout.headers.get("set-cookie")).toContain("__Host-am_session=;");
      const repeated = await fetch(`${baseUrl}/web-auth/logout`, { method: "POST", headers: { Cookie: cookie } });
      expect(repeated.status).toBe(200);
      const invalidated = await fetch(`${baseUrl}/web-auth/session`, { headers: { Cookie: cookie } });
      expect(invalidated.status).toBe(401);
      expect(invalidated.headers.get("set-cookie")).toContain("__Host-am_session=;");
    } finally {
      server.close();
    }
  });

  it("rejects a CSRF token copied from a different active session", async () => {
    const user = createUser(users, "usr_csrf_binding");
    const service = new WebSessionService(sessions, users);
    const first = service.issue(user.id);
    const second = service.issue(user.id);
    const firstCsrf = service.rotateCsrf(first.session.id);
    const secondCsrf = service.rotateCsrf(second.session.id);

    expect(() => service.validateCsrf(sessions.findById(first.session.id)!, secondCsrf)).toThrowError(/CSRF/i);
    expect(() => service.validateCsrf(sessions.findById(first.session.id)!, firstCsrf)).not.toThrow();
  });

  it("bridges only an authenticated ADMIN web session into the admin console bearer", async () => {
    const admin = createUser(users, "usr_admin_bridge", "ADMIN");
    const regular = createUser(users, "usr_user_bridge", "USER");
    const service = new WebSessionService(sessions, users);
    const adminSession = service.issue(admin.id);
    const regularSession = service.issue(regular.id);
    const { server, baseUrl } = await listen(createApp({ db }));
    try {
      const allowed = await fetch(`${baseUrl}/web-auth/admin-token`, {
        headers: { Cookie: `__Host-am_session=${adminSession.token}` },
      });
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get("cache-control")).toBe("no-store");
      const body = await allowed.json() as any;
      const claims = jwt.verify(body.data.token, process.env.JWT_SECRET!) as any;
      expect(claims.id).toBe(admin.id);
      expect(claims.role).toBe("ADMIN");

      const forbidden = await fetch(`${baseUrl}/web-auth/admin-token`, {
        headers: { Cookie: `__Host-am_session=${regularSession.token}` },
      });
      expect(forbidden.status).toBe(403);
    } finally {
      server.close();
    }
  });

  it("uses Secure cookies in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "production_jwt_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
    process.env.WEB_SESSION_SECRET = "production_session_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
    process.env.PUBLIC_ORIGIN = "https://portal.account-manager.test";
    process.env.CORS_ORIGIN = "https://portal.account-manager.test";
    process.env.GOOGLE_WEB_REDIRECT_URI = "https://portal.account-manager.test/api/v1/web-auth/google/callback";
    const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
    try {
      const start = await fetch(`${baseUrl}/web-auth/google/start`, { redirect: "manual" });
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      const callback = await fetch(`${baseUrl}/web-auth/google/callback?code=valid-code&state=${state}`, { redirect: "manual" });
      expect(callback.headers.get("set-cookie")).toContain("Secure");
    } finally {
      server.close();
    }
  });

  it("revokes every web session on suspension and does not restore old sessions", async () => {
    const user = createUser(users, "usr_suspend_target");
    const admin = createUser(users, "usr_suspend_admin", "ADMIN");
    const service = new WebSessionService(sessions, users);
    const first = service.issue(user.id);
    const second = service.issue(user.id);
    const adminToken = generateToken({ id: admin.id, email: admin.email, role: "ADMIN", status: "ACTIVE" });
    const { server, baseUrl } = await listen(createApp({ db }));
    try {
      const suspend = await fetch(`${baseUrl}/admin/users/${user.id}/suspend`, {
        method: "POST", headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(suspend.status).toBe(200);
      expect(sessions.findById(first.session.id)!.revoked_at).not.toBeNull();
      expect(sessions.findById(second.session.id)!.revoked_at).not.toBeNull();

      const restore = await fetch(`${baseUrl}/admin/users/${user.id}/restore`, {
        method: "POST", headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(restore.status).toBe(200);
      expect(() => service.authenticate(first.token)).toThrowError(/invalid or revoked/i);
    } finally {
      server.close();
    }
  });

  it("uses current database status to invalidate legacy bearer JWTs", async () => {
    const user = createUser(users, "usr_legacy_jwt");
    const token = generateToken({ id: user.id, email: user.email, role: "USER", status: "ACTIVE" });
    users.updateStatus(user.id, "SUSPENDED");
    const { server, baseUrl } = await listen(createApp({ db }));
    try {
      const response = await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      expect(response.status).toBe(403);
      expect((await response.json() as any).error.code).toBe("USER_SUSPENDED");
    } finally {
      server.close();
    }
  });

  it("honors JWT_EXPIRES_IN for compatible legacy bearer tokens", () => {
    process.env.JWT_EXPIRES_IN = "90s";
    const token = generateToken({ id: "legacy", email: "legacy@test.invalid", role: "USER", status: "ACTIVE" });
    const decoded = jwt.decode(token) as { iat: number; exp: number };
    expect(decoded.exp - decoded.iat).toBe(90);
  });

  it("rejects mock and development-session authentication in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "production_jwt_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
    process.env.WEB_SESSION_SECRET = "production_session_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
    const { server, baseUrl } = await listen(createApp({ db }));
    try {
      const mock = await fetch(`${baseUrl}/auth/google/exchange`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mock_user: { sub: "unsafe", email: "unsafe@test.invalid" } }),
      });
      expect(mock.status).toBe(403);
      expect((await mock.json() as any).error.code).toBe("MOCK_AUTH_DISABLED");
      const development = await fetch(`${baseUrl}/auth/dev-session`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "unsafe@test.invalid" }),
      });
      expect(development.status).toBe(403);
    } finally {
      server.close();
    }
  });

  it("fails production startup validation for weak secrets or insecure URLs", () => {
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "short";
    process.env.WEB_SESSION_SECRET = "short";
    expect(() => assertProductionSecurityConfig()).toThrow(/JWT_SECRET/);

    process.env.JWT_SECRET = "production_jwt_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
    process.env.WEB_SESSION_SECRET = "production_session_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
    process.env.PUBLIC_ORIGIN = "https://portal.account-manager.test";
    process.env.CORS_ORIGIN = "https://portal.account-manager.test";
    process.env.GOOGLE_WEB_REDIRECT_URI = "https://portal.account-manager.test/api/v1/web-auth/google/callback";
    process.env.GOOGLE_WEB_CLIENT_ID = "production-web-client.apps.googleusercontent.com";
    process.env.GOOGLE_WEB_CLIENT_SECRET = "production-google-web-client-secret";
    process.env.TRUST_PROXY = "loopback";
    expect(() => assertProductionSecurityConfig()).not.toThrow();
    process.env.CORS_ORIGIN = "*";
    expect(() => assertProductionSecurityConfig()).toThrow(/cannot contain/);
  });

  it("applies explicit credentialed CORS and baseline security headers", async () => {
    const { server, baseUrl } = await listen(createApp({ db, corsOrigin: "https://portal.account-manager.test" }));
    try {
      const allowed = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://portal.account-manager.test" } });
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get("access-control-allow-origin")).toBe("https://portal.account-manager.test");
      expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");
      expect(allowed.headers.get("x-content-type-options")).toBe("nosniff");
      expect(allowed.headers.get("x-frame-options")).toBe("DENY");
      expect(allowed.headers.get("referrer-policy")).toBe("same-origin");

      const denied = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://evil.test" } });
      expect(denied.status).toBe(403);
      expect((await denied.json() as any).error.code).toBe("CORS_ORIGIN_DENIED");
      expect(() => createApp({ db, corsOrigin: "*" })).toThrow(/wildcard/i);
      process.env.TRUST_PROXY = "true";
      expect(() => createApp({ db })).toThrow(/too broad/i);
    } finally {
      server.close();
    }
  });

  describe("Phase C — Admin authentication audit events", () => {
    function auditRows(action: string): any[] {
      return db.prepare("SELECT * FROM audit_logs WHERE action = ?").all(action) as any[];
    }

    function auditMetadata(row: any): any {
      return row.metadata ? JSON.parse(row.metadata) : null;
    }

    function expectSecretFree(row: any): void {
      const raw = `${row.metadata || ""}`;
      for (const token of ["access_token", "id_token", "authorization_code", "code_verifier", "oauth_state", "cookie", "session_token", "jwt", "client_secret"]) {
        expect(raw.toLowerCase()).not.toContain(token);
      }
    }

    async function callbackLogin(appBaseUrl: string): Promise<{ location: string | null; cookie: string }> {
      const start = await fetch(`${appBaseUrl}/web-auth/google/start`, { redirect: "manual" });
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      const callback = await fetch(`${appBaseUrl}/web-auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`, { redirect: "manual" });
      const setCookie = callback.headers.get("set-cookie");
      return { location: callback.headers.get("location"), cookie: setCookie ? cookiePair(setCookie) : "" };
    }

    function seedGoogleUser(id: string, role: "USER" | "ADMIN", status: "ACTIVE" | "SUSPENDED" = "ACTIVE") {
      return users.create({
        id,
        provider: "google",
        provider_user_id: "google-web-subject",
        email: `${id}@test.invalid`,
        display_name: "Seeded OAuth User",
        avatar_url: null,
        role,
        status,
        last_login_at: Date.now(),
      });
    }

    it("records ADMIN_LOGIN_SUCCESS once for an admin OAuth login without secret material", async () => {
      seedGoogleUser("usr_audit_admin", "ADMIN");
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        const { location } = await callbackLogin(baseUrl);
        expect(location).toBe("/account");
        const rows = auditRows("ADMIN_LOGIN_SUCCESS");
        expect(rows).toHaveLength(1);
        expect(rows[0].admin_user_id).toBe("usr_audit_admin");
        expect(rows[0].target_id).toBe("usr_audit_admin");
        expect(auditMetadata(rows[0]).method).toBe("google_oauth");
        expectSecretFree(rows[0]);
        expect(users.findById("usr_audit_admin")!.role).toBe("ADMIN");
      } finally {
        server.close();
      }
    });

    it("does not record ADMIN_LOGIN_SUCCESS for ordinary user logins", async () => {
      seedGoogleUser("usr_audit_user", "USER");
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        const { location } = await callbackLogin(baseUrl);
        expect(location).toBe("/account");
        expect(auditRows("ADMIN_LOGIN_SUCCESS")).toHaveLength(0);
        expect(auditRows("ADMIN_LOGIN_DENIED")).toHaveLength(0);
      } finally {
        server.close();
      }
    });

    it("records ADMIN_LOGIN_DENIED for a suspended admin login", async () => {
      seedGoogleUser("usr_audit_suspended", "ADMIN", "SUSPENDED");
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        const { location } = await callbackLogin(baseUrl);
        expect(location).toContain("auth_error=user_suspended");
        const rows = auditRows("ADMIN_LOGIN_DENIED");
        expect(rows).toHaveLength(1);
        expect(auditMetadata(rows[0]).reason).toBe("USER_SUSPENDED");
        expectSecretFree(rows[0]);
      } finally {
        server.close();
      }
    });

    it("records ADMIN_LOGIN_DENIED when a non-admin requests the admin-token bootstrap", async () => {
      const regular = createUser(users, "usr_audit_bridge_user", "USER");
      const service = new WebSessionService(sessions, users);
      const regularSession = service.issue(regular.id);
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        const forbidden = await fetch(`${baseUrl}/web-auth/admin-token`, {
          headers: { Cookie: `__Host-am_session=${regularSession.token}` },
        });
        expect(forbidden.status).toBe(403);
        const rows = auditRows("ADMIN_LOGIN_DENIED");
        expect(rows).toHaveLength(1);
        expect(rows[0].admin_user_id).toBe(regular.id);
        expect(auditMetadata(rows[0]).reason).toBe("NON_ADMIN_ROLE");
      } finally {
        server.close();
      }
    });

    it("records ADMIN_LOGOUT on session revocation and skips anonymous probes", async () => {
      const admin = createUser(users, "usr_audit_logout", "ADMIN");
      const service = new WebSessionService(sessions, users);
      const issued = service.issue(admin.id);
      const csrf = service.rotateCsrf(issued.session.id);
      const { server, baseUrl } = await listen(createApp({ db }));
      try {
        const anonymous = await fetch(`${baseUrl}/web-auth/logout`, { method: "POST" });
        expect(anonymous.status).toBe(200);
        expect(auditRows("ADMIN_LOGOUT")).toHaveLength(0);

        const logout = await fetch(`${baseUrl}/web-auth/logout`, {
          method: "POST",
          headers: { Cookie: `__Host-am_session=${issued.token}`, "X-CSRF-Token": csrf },
        });
        expect(logout.status).toBe(200);
        const rows = auditRows("ADMIN_LOGOUT");
        expect(rows).toHaveLength(1);
        expect(rows[0].admin_user_id).toBe(admin.id);
        expect(rows[0].target_type).toBe("WEB_SESSION");
        expectSecretFree(rows[0]);
      } finally {
        server.close();
      }
    });
  });

  it("upgrades an older database without losing rows and is idempotent", () => {
    const legacy = new Database(":memory:");
    try {
      legacy.exec(`
        CREATE TABLE migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL);
        INSERT INTO migrations (name, applied_at) VALUES ('001_initial_schema', 1), ('002_license_type', 2), ('003_plan_resource_limits', 3), ('004_admin_and_commerce', 4);
        CREATE TABLE users (
          id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_user_id TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL, avatar_url TEXT, role TEXT NOT NULL, status TEXT NOT NULL,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_login_at INTEGER
        );
        INSERT INTO users VALUES ('legacy-user', 'google', 'legacy-sub', 'legacy@test.invalid', 'Legacy', NULL, 'USER', 'ACTIVE', 1, 1, 1);
        CREATE TABLE application_versions (
          id TEXT PRIMARY KEY, version TEXT NOT NULL, platform TEXT NOT NULL, architecture TEXT NOT NULL,
          release_channel TEXT NOT NULL, download_url TEXT NOT NULL, package_hash TEXT NOT NULL,
          package_size INTEGER NOT NULL, release_notes TEXT NOT NULL, mandatory INTEGER NOT NULL,
          published_at INTEGER NOT NULL, created_at INTEGER NOT NULL
        );
        INSERT INTO application_versions VALUES ('v1', '1.0.0', 'win32', 'x64', 'STABLE', 'https://download.test/v1', 'hash', 1, 'legacy', 0, 1, 1);
      `);
      const first = runMigrations(legacy);
      const second = runMigrations(legacy);
      const columns = legacy.prepare("PRAGMA table_info(application_versions)").all() as { name: string }[];
      expect(first.applied).toEqual(expect.arrayContaining(["005_web_auth_security", "006_portal_model_normalization"]));
      expect(second.applied).toEqual([]);
      expect(columns.map(column => column.name)).toEqual(expect.arrayContaining(["signature", "signing_key_id", "signature_algorithm"]));
      expect((legacy.prepare("SELECT COUNT(*) AS count FROM users WHERE id = 'legacy-user'").get() as any).count).toBe(1);
      expect((legacy.prepare("SELECT COUNT(*) AS count FROM application_versions WHERE id = 'v1'").get() as any).count).toBe(1);
      expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='web_sessions'").get()).toBeTruthy();
    } finally {
      legacy.close();
    }
  });
});
