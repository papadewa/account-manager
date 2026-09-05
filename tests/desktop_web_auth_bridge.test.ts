import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";
import {
  buildDesktopBridgeReturnTo,
  parseDesktopBridgeReturnTo,
  type GoogleWebAuthProvider,
} from "../web/server/src/services/googleWebAuthService.js";
import { createPostgresApiV1Routes } from "../web/server/src/db/routes/postgresRoutes.js";
import { ApiClient } from "../desktop/electron/services/apiClient.js";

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

const fakeGoogleProvider: GoogleWebAuthProvider = {
  async exchangeCode({ code, codeVerifier }) {
    if (code !== "valid-auth-code") {
      throw new Error("Invalid OAuth code");
    }
    expect(codeVerifier.length).toBeGreaterThan(40);
    return {
      sub: "google-desktop-user-12345",
      email: "desktop.user@example.com",
      displayName: "Desktop Test User",
      avatarUrl: "https://example.com/avatar.png",
    };
  },
};

describe("Phase 14 - Desktop Web Bridge Google OAuth (Option A)", () => {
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

  describe("Helper Functions", () => {
    it("builds and parses desktop bridge return_to correctly", () => {
      const port = 54321;
      const state = "safe_random_state_12345678";
      const returnTo = buildDesktopBridgeReturnTo(port, state);
      expect(returnTo).toBe(`/api/v1/web-auth/desktop/bridge?port=54321&state=${state}`);

      const parsed = parseDesktopBridgeReturnTo(returnTo);
      expect(parsed).toEqual({ port: 54321, state });
    });

    it("rejects invalid ports or states in builder and parser", () => {
      expect(() => buildDesktopBridgeReturnTo(80, "state_12345")).toThrowError(/port/i);
      expect(() => buildDesktopBridgeReturnTo(70000, "state_12345")).toThrowError(/port/i);
      expect(() => buildDesktopBridgeReturnTo(5000, "short")).toThrowError(/state/i);
      expect(() => buildDesktopBridgeReturnTo(5000, "invalid space state")).toThrowError(/state/i);

      expect(parseDesktopBridgeReturnTo("/account")).toBeNull();
      expect(parseDesktopBridgeReturnTo("/api/v1/web-auth/desktop/bridge?port=80&state=abcdefgh")).toBeNull();
      expect(parseDesktopBridgeReturnTo("/api/v1/web-auth/desktop/bridge?port=5000&state=bad")).toBeNull();
    });
  });

  describe("Server Endpoints", () => {
    it("validates port and state on /web-auth/desktop/start", async () => {
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        // Missing port
        const res1 = await fetch(`${baseUrl}/web-auth/desktop/start?state=valid_state_12345`, { redirect: "manual" });
        expect(res1.status).toBe(400);

        // Invalid port (< 1024)
        const res2 = await fetch(`${baseUrl}/web-auth/desktop/start?port=80&state=valid_state_12345`, { redirect: "manual" });
        expect(res2.status).toBe(400);

        // Missing state
        const res3 = await fetch(`${baseUrl}/web-auth/desktop/start?port=54321`, { redirect: "manual" });
        expect(res3.status).toBe(400);

        // Invalid state (too short)
        const res4 = await fetch(`${baseUrl}/web-auth/desktop/start?port=54321&state=short`, { redirect: "manual" });
        expect(res4.status).toBe(400);
      } finally {
        server.close();
      }
    });

    it("successfully initiates desktop start and redirects to Google with PKCE", async () => {
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        const desktopPort = 49152;
        const desktopState = "my_secure_random_state_987654";
        const startRes = await fetch(`${baseUrl}/web-auth/desktop/start?port=${desktopPort}&state=${desktopState}`, { redirect: "manual" });
        expect(startRes.status).toBe(302);

        const location = startRes.headers.get("location");
        expect(location).toBeTruthy();
        const googleAuthUrl = new URL(location!);
        expect(googleAuthUrl.origin).toBe("https://accounts.google.com");
        expect(googleAuthUrl.pathname).toBe("/o/oauth2/v2/auth");
        expect(googleAuthUrl.searchParams.get("client_id")).toBe("web-test.apps.googleusercontent.com");
        expect(googleAuthUrl.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4000/api/v1/web-auth/google/callback");
        expect(googleAuthUrl.searchParams.get("code_challenge")).toBeTruthy();
        expect(googleAuthUrl.searchParams.get("state")).toBeTruthy();
      } finally {
        server.close();
      }
    });

    it("completes Google callback and redirects to desktop loopback with JWT token", async () => {
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        const desktopPort = 49153;
        const desktopState = "state_desktop_flow_test_123456";

        // Step 1: Desktop initiates start
        const startRes = await fetch(`${baseUrl}/web-auth/desktop/start?port=${desktopPort}&state=${desktopState}`, { redirect: "manual" });
        const location = startRes.headers.get("location")!;
        const serverOAuthState = new URL(location).searchParams.get("state")!;

        // Step 2: Google redirects back to web server callback
        const callbackRes = await fetch(`${baseUrl}/web-auth/google/callback?code=valid-auth-code&state=${serverOAuthState}`, { redirect: "manual" });
        expect(callbackRes.status).toBe(303);

        const loopbackRedirect = callbackRes.headers.get("location");
        expect(loopbackRedirect).toBeTruthy();
        const loopbackUrl = new URL(loopbackRedirect!);

        // Verify loopback target
        expect(loopbackUrl.origin).toBe(`http://127.0.0.1:${desktopPort}`);
        expect(loopbackUrl.pathname).toBe("/callback");
        expect(loopbackUrl.searchParams.get("state")).toBe(desktopState);

        const token = loopbackUrl.searchParams.get("token");
        expect(token).toBeTruthy();

        // Step 3: Verify the token by calling /auth/me
        const meRes = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(meRes.status).toBe(200);
        const meBody = await meRes.json() as any;
        expect(meBody.success).toBe(true);
        expect(meBody.data.email).toBe("desktop.user@example.com");
        expect(meBody.data.display_name).toBe("Desktop Test User");
        expect(meBody.data.status).toBe("ACTIVE");
      } finally {
        server.close();
      }
    });

    it("redirects to desktop loopback with error when user is suspended", async () => {
      const { server, baseUrl } = await listen(createApp({ db, googleWebAuthProvider: fakeGoogleProvider }));
      try {
        const desktopPort = 49154;
        const desktopState = "state_suspended_test_12345678";

        // Pre-create user as suspended
        users.create({
          id: "usr_suspended_test",
          provider: "google",
          provider_user_id: "google-desktop-user-12345",
          email: "desktop.user@example.com",
          display_name: "Desktop Test User",
          avatar_url: null,
          role: "USER",
          status: "SUSPENDED",
          last_login_at: Date.now(),
        });

        const startRes = await fetch(`${baseUrl}/web-auth/desktop/start?port=${desktopPort}&state=${desktopState}`, { redirect: "manual" });
        const serverOAuthState = new URL(startRes.headers.get("location")!).searchParams.get("state")!;

        const callbackRes = await fetch(`${baseUrl}/web-auth/google/callback?code=valid-auth-code&state=${serverOAuthState}`, { redirect: "manual" });
        expect(callbackRes.status).toBe(303);

        const loopbackRedirect = callbackRes.headers.get("location")!;
        const loopbackUrl = new URL(loopbackRedirect);
        expect(loopbackUrl.origin).toBe(`http://127.0.0.1:${desktopPort}`);
        expect(loopbackUrl.pathname).toBe("/callback");
        expect(loopbackUrl.searchParams.get("state")).toBe(desktopState);
        expect(loopbackUrl.searchParams.get("error")).toBe("user_suspended");
      } finally {
        server.close();
      }
    });

    it("works identically with createPostgresApiV1Routes", async () => {
      const stateMap = new Map<string, any>();
      const mockUser = {
        id: "usr_pg_desktop_test",
        provider: "google",
        provider_user_id: "google-desktop-user-12345",
        email: "desktop.user@example.com",
        display_name: "Desktop Test User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      };

      const mockDeps: any = {
        planRepo: { toSyncLookup: () => ({}) },
        webOAuthStateRepo: {
          create: async (r: any) => { stateMap.set(r.state_hash, r); },
          consume: async (hash: string, now: number) => {
            const r = stateMap.get(hash);
            if (!r) return { status: "missing" };
            if (r.used_at) return { status: "used" };
            r.used_at = now;
            return { status: "valid", record: r };
          },
          cleanup: async () => 0,
        },
        googleWebAuthProvider: fakeGoogleProvider,
        postgres: {
          transaction: async (fn: any) => fn({}),
        },
        userRepo: {
          upsertGoogleUser: async () => mockUser,
          findById: async () => mockUser,
        },
        webSessionRepo: {
          revokeAllForUser: async () => {},
        },
        sessionService: {
          issue: async () => ({ token: "pg_session_token_12345", id: "sess_1" }),
        },
      };

      const pgRouter = createPostgresApiV1Routes(mockDeps);
      const app = express();
      app.use(express.json());
      app.use("/api/v1", pgRouter);

      const server = app.listen(0);
      await new Promise<void>((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
      });
      const port = (server.address() as any).port;
      const baseUrl = `http://127.0.0.1:${port}/api/v1`;

      try {
        const desktopPort = 49155;
        const desktopState = "state_postgres_bridge_test_888";

        const startRes = await fetch(`${baseUrl}/web-auth/desktop/start?port=${desktopPort}&state=${desktopState}`, { redirect: "manual" });
        expect(startRes.status).toBe(302);
        const serverOAuthState = new URL(startRes.headers.get("location")!).searchParams.get("state")!;

        const callbackRes = await fetch(`${baseUrl}/web-auth/google/callback?code=valid-auth-code&state=${serverOAuthState}`, { redirect: "manual" });
        expect(callbackRes.status).toBe(303);

        const loopbackRedirect = callbackRes.headers.get("location")!;
        const loopbackUrl = new URL(loopbackRedirect);
        expect(loopbackUrl.origin).toBe(`http://127.0.0.1:${desktopPort}`);
        expect(loopbackUrl.pathname).toBe("/callback");
        expect(loopbackUrl.searchParams.get("state")).toBe(desktopState);
        const token = loopbackUrl.searchParams.get("token")!;
        expect(token).toBeTruthy();

        // Verify decoded token matches mock user
        const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
        expect(decoded.id).toBe(mockUser.id);
        expect(decoded.email).toBe(mockUser.email);
        expect(decoded.status).toBe("ACTIVE");
      } finally {
        server.close();
      }
    });
  });

  describe("Desktop ApiClient & BaseUrl", () => {
    it("exposes getBaseUrl correctly", () => {
      const client = new ApiClient("http://localhost:4000/api/v1");
      expect(client.getBaseUrl()).toBe("http://localhost:4000/api/v1");
      client.setBaseUrl("https://accountmanager.my.id/api/v1/");
      expect(client.getBaseUrl()).toBe("https://accountmanager.my.id/api/v1");
    });
  });
});
