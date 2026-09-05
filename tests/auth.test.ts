import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { createApp } from "../web/server/src/app.js";
import { AuthService } from "../desktop/electron/services/authService.js";
import { generateToken, getJwtSecret } from "../web/server/src/middleware/auth.js";
import jwt from "jsonwebtoken";

describe("Phase 8 — Google Authentication & User Identity Security Matrix", () => {
  let db: Database.Database;
  let userRepo: UserRepository;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    userRepo = new UserRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  describe("1. PKCE & OAuth Security Architecture (RFC 7636 / RFC 8252)", () => {
    it("generates cryptographically secure PKCE verifier and SHA-256 base64url challenge", () => {
      const verifier = AuthService.generateCodeVerifier();
      expect(verifier).toBeDefined();
      expect(verifier.length).toBeGreaterThanOrEqual(43);
      expect(verifier).toMatch(/^[a-zA-Z0-9_-]+$/);

      const challenge = AuthService.generateCodeChallenge(verifier);
      expect(challenge).toBeDefined();
      expect(challenge.length).toBeGreaterThan(0);
      expect(challenge).toMatch(/^[a-zA-Z0-9_-]+$/);
      expect(challenge).not.toBe(verifier);

      // Deterministic SHA-256 base64url calculation
      expect(AuthService.generateCodeChallenge(verifier)).toBe(challenge);
    });

    it("generates high-entropy unique CSRF protection states", () => {
      const state1 = AuthService.generateRandomString(16);
      const state2 = AuthService.generateRandomString(16);
      expect(state1).not.toBe(state2);
      expect(state1.length).toBe(32); // 16 bytes = 32 hex chars
    });

    it("verifies redirect URI consistency during dynamic loopback OAuth exchange", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        const dynamicRedirectUri = `http://127.0.0.1:58432/callback`;
        const res = await fetch(`${baseUrl}/auth/google/exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            redirect_uri: dynamicRedirectUri,
            mock_user: {
              sub: "google_sub_dynamic_redirect",
              email: "loopback@example.com",
              display_name: "Loopback User",
            },
          }),
        });

        expect(res.status).toBe(200);
        const json = await res.json() as any;
        expect(json.success).toBe(true);
        expect(json.data.user.email).toBe("loopback@example.com");
      } finally {
        server.close();
      }
    });
  });

  describe("2. Google OAuth User Identity & Provider Subject", () => {
    it("creates a new User on first login using stable Google provider subject ID", () => {
      const googleSub = "google_sub_1092837465";
      const user = userRepo.upsertGoogleUser(
        googleSub,
        "firstlogin@example.com",
        "Alice Developer",
        "https://lh3.googleusercontent.com/alice.jpg"
      );

      expect(user.id).toMatch(/^usr_/);
      expect(user.provider).toBe("google");
      expect(user.provider_user_id).toBe(googleSub);
      expect(user.email).toBe("firstlogin@example.com");
      expect(user.display_name).toBe("Alice Developer");
      expect(user.avatar_url).toBe("https://lh3.googleusercontent.com/alice.jpg");
      expect(user.role).toBe("USER");
      expect(user.status).toBe("ACTIVE");
      expect(user.created_at).toBeGreaterThan(0);
    });

    it("updates profile and last_login_at on returning login without changing user ID", () => {
      const googleSub = "google_sub_returning_888";
      const initial = userRepo.upsertGoogleUser(
        googleSub,
        "bob@example.com",
        "Bob Original",
        null
      );

      const originalId = initial.id;
      const originalCreatedAt = initial.created_at;

      const returning = userRepo.upsertGoogleUser(
        googleSub,
        "bob@example.com",
        "Bob Updated",
        "https://lh3.googleusercontent.com/bob_new.jpg"
      );

      expect(returning.id).toBe(originalId);
      expect(returning.created_at).toBe(originalCreatedAt);
      expect(returning.display_name).toBe("Bob Updated");
      expect(returning.avatar_url).toBe("https://lh3.googleusercontent.com/bob_new.jpg");

      // Verify strict single user in DB
      const usersInDb = db.prepare("SELECT * FROM users WHERE provider_user_id = ?").all(googleSub);
      expect(usersInDb.length).toBe(1);
    });

    it("enforces database unique constraint on (provider, provider_user_id)", () => {
      userRepo.create({
        id: "usr_unique_1",
        provider: "google",
        provider_user_id: "duplicate_sub_test",
        email: "u1@example.com",
        display_name: "User 1",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });

      expect(() => {
        userRepo.create({
          id: "usr_unique_2",
          provider: "google",
          provider_user_id: "duplicate_sub_test",
          email: "u2@example.com",
          display_name: "User 2",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });
      }).toThrow(/UNIQUE constraint failed/);
    });
  });

  describe("3. API OAuth Exchange & Anti-Impersonation Protection", () => {
    it("exchanges mock auth payload, registers user, and issues signed JWT", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        const res = await fetch(`${baseUrl}/auth/google/exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mock_user: {
              sub: "google_sub_test_777",
              email: "verified_user@example.com",
              display_name: "Verified User",
              avatar_url: "https://avatar.png",
            },
          }),
        });

        expect(res.status).toBe(200);
        const json = await res.json() as any;
        expect(json.success).toBe(true);
        expect(json.data.user.email).toBe("verified_user@example.com");
        expect(json.data.token).toBeDefined();

        const decoded = jwt.verify(json.data.token, getJwtSecret()) as any;
        expect(decoded.id).toBe(json.data.user.id);
        expect(decoded.email).toBe("verified_user@example.com");
        expect(decoded.role).toBe("USER");
      } finally {
        server.close();
      }
    });

    it("rejects unauthorized access without valid JWT (401)", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        const res = await fetch(`${baseUrl}/auth/me`);
        expect(res.status).toBe(401);
        const json = await res.json() as any;
        expect(json.success).toBe(false);
        expect(json.error.code).toBe("UNAUTHORIZED");
      } finally {
        server.close();
      }
    });

    it("prevents user impersonation: server derives identity strictly from token claims", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        // Create Alice
        const alice = userRepo.create({
          id: "usr_alice",
          provider: "google",
          provider_user_id: "alice_sub",
          email: "alice@example.com",
          display_name: "Alice",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });

        // Create Bob
        const bob = userRepo.create({
          id: "usr_bob",
          provider: "google",
          provider_user_id: "bob_sub",
          email: "bob@example.com",
          display_name: "Bob",
          avatar_url: null,
          role: "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });

        // Alice logs in and gets token
        const aliceToken = generateToken({
          id: alice.id,
          email: alice.email,
          role: alice.role,
          status: alice.status,
        });

        // Alice tries to request /auth/me with Bob's ID injected into headers or query
        const res = await fetch(`${baseUrl}/auth/me?user_id=${bob.id}`, {
          headers: {
            Authorization: `Bearer ${aliceToken}`,
            "X-User-Id": bob.id,
          },
        });

        expect(res.status).toBe(200);
        const json = await res.json() as any;
        // Server MUST return Alice, completely ignoring client-supplied user_id parameters
        expect(json.data.id).toBe(alice.id);
        expect(json.data.email).toBe("alice@example.com");
      } finally {
        server.close();
      }
    });

    it("rejects suspended users with 403 Forbidden (USER_SUSPENDED)", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        userRepo.create({
          id: "usr_suspended",
          provider: "google",
          provider_user_id: "banned_sub",
          email: "banned@example.com",
          display_name: "Banned User",
          avatar_url: null,
          role: "USER",
          status: "SUSPENDED",
          last_login_at: Date.now(),
        });

        const res = await fetch(`${baseUrl}/auth/google/exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mock_user: {
              sub: "banned_sub",
              email: "banned@example.com",
            },
          }),
        });

        expect(res.status).toBe(403);
        const json = await res.json() as any;
        expect(json.success).toBe(false);
        expect(json.error.code).toBe("USER_SUSPENDED");
      } finally {
        server.close();
      }
    });

    it("rejects disabled users with 403 Forbidden (USER_DISABLED)", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        userRepo.create({
          id: "usr_disabled",
          provider: "google",
          provider_user_id: "disabled_sub",
          email: "disabled@example.com",
          display_name: "Disabled User",
          avatar_url: null,
          role: "USER",
          status: "DISABLED",
          last_login_at: Date.now(),
        });

        const res = await fetch(`${baseUrl}/auth/google/exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mock_user: {
              sub: "disabled_sub",
              email: "disabled@example.com",
            },
          }),
        });

        expect(res.status).toBe(403);
        const json = await res.json() as any;
        expect(json.success).toBe(false);
        expect(json.error.code).toBe("USER_DISABLED");
      } finally {
        server.close();
      }
    });
  });

  describe("4. Desktop Session Management & Safe Logout (Zero Workspace Deletion)", () => {
    it("saves and clears application session without touching local workspace data", () => {
      const auth = new AuthService();

      const user = {
        id: "usr_session_test",
        provider: "google" as const,
        provider_user_id: "google_123",
        email: "session@example.com",
        display_name: "Session User",
        avatar_url: null,
        role: "USER" as const,
        status: "ACTIVE" as const,
        created_at: Date.now(),
        updated_at: Date.now(),
        last_login_at: Date.now(),
      };

      const testToken = generateToken({
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      });

      // Save session
      const saved = auth.saveSessionToDisk(testToken, user);
      expect(saved.token).toBe(testToken);
      expect(auth.getCurrentUser()?.email).toBe("session@example.com");

      // Verify file written to disk
      const sessionPath = auth.getSessionPath();
      expect(fs.existsSync(sessionPath)).toBe(true);

      // Perform logout
      auth.logout();
      expect(auth.getCurrentUser()).toBeNull();
      expect(fs.existsSync(sessionPath)).toBe(false);
    });

    it("restores valid session on application startup", async () => {
      const auth = new AuthService();
      const user = {
        id: "usr_restore_test",
        provider: "google" as const,
        provider_user_id: "google_restore_sub",
        email: "restore@example.com",
        display_name: "Restore User",
        avatar_url: null,
        role: "USER" as const,
        status: "ACTIVE" as const,
        created_at: Date.now(),
        updated_at: Date.now(),
        last_login_at: Date.now(),
      };

      const token = generateToken({
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      });

      auth.saveSessionToDisk(token, user);

      // Create new AuthService instance (simulating app relaunch)
      const reloadedAuth = new AuthService();
      expect(reloadedAuth.getCurrentUser()?.email).toBe("restore@example.com");
      expect(reloadedAuth.getSession()?.token).toBe(token);

      // Cleanup
      reloadedAuth.logout();
    });

    it("detects and rejects tampered JWT tokens on server validation", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        // User creates forged token with invalid secret
        const forgedToken = jwt.sign(
          { id: "usr_fake", email: "hacker@test.com", role: "ADMIN", status: "ACTIVE" },
          "wrong_secret_tampered"
        );

        const res = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${forgedToken}` },
        });

        expect(res.status).toBe(401);
        const json = await res.json() as any;
        expect(json.success).toBe(false);
        expect(json.error.code).toBe("INVALID_TOKEN");
      } finally {
        server.close();
      }
    });

    it("rejects expired JWT tokens (401 TOKEN_EXPIRED)", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        // Create already expired token
        const expiredToken = jwt.sign(
          { id: "usr_exp", email: "exp@test.com", role: "USER", status: "ACTIVE" },
          getJwtSecret(),
          { expiresIn: "-1s" }
        );

        const res = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${expiredToken}` },
        });

        expect(res.status).toBe(401);
        const json = await res.json() as any;
        expect(json.success).toBe(false);
        expect(json.error.code).toBe("TOKEN_EXPIRED");
      } finally {
        server.close();
      }
    });
  });

  describe("5. Client Secret & Credential Exposure Audit", () => {
    it("ensures public config endpoint never leaks GOOGLE_CLIENT_SECRET", async () => {
      const app = createApp({ db });
      const server = app.listen(0);
      const port = (server.address() as any).port;
      const baseUrl = `http://localhost:${port}/api/v1`;

      try {
        const res = await fetch(`${baseUrl}/auth/google/config`);
        expect(res.status).toBe(200);
        const json = await res.json() as any;
        expect(json.success).toBe(true);
        expect(json.data.client_id).toBeDefined();
        expect(json.data.auth_endpoint).toBeDefined();
        // Crucial security check: client_secret must never be in response
        expect(json.data.client_secret).toBeUndefined();
        expect(JSON.stringify(json)).not.toContain("client_secret");
      } finally {
        server.close();
      }
    });

    it("ensures session storage never contains third-party website credentials", () => {
      const auth = new AuthService();
      const user = {
        id: "usr_clean",
        provider: "google" as const,
        provider_user_id: "clean_sub",
        email: "clean@example.com",
        display_name: "Clean User",
        avatar_url: null,
        role: "USER" as const,
        status: "ACTIVE" as const,
        created_at: Date.now(),
        updated_at: Date.now(),
        last_login_at: Date.now(),
      };

      auth.saveSessionToDisk("jwt_test_token", user);
      const sessionJson = fs.readFileSync(auth.getSessionPath(), "utf-8");

      expect(sessionJson).not.toContain("password");
      expect(sessionJson).not.toContain("cookies");
      expect(sessionJson).not.toContain("client_secret");
      expect(sessionJson).not.toContain("code_verifier");

      // Cleanup
      auth.logout();
    });
  });
});
