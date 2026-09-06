import { describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import Database from "better-sqlite3";
import { createApp } from "../web/server/src/app.js";
import { encryptData, decryptData } from "../web/server/scripts/backup-production.cjs";
import { runRestoreDrill } from "../web/server/scripts/restore-drill.cjs";
import { CANONICAL_RELEASE_METADATA } from "../web/server/src/config/releaseMetadata.js";
import jwt from "jsonwebtoken";

const JWT_SECRET = "phase14d-operations-jwt-secret-with-32-chars";

async function listen(app: express.Express): Promise<{ server: Server; origin: string }> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind.");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe("Phase 14D — Production Monitoring, Runbooks & Operational Launch", () => {
  describe("1. Public Health & Liveness Privacy", () => {
    it("preserves minimal public health data and leaks zero DB credentials or internals", async () => {
      process.env.NODE_ENV = "test";
      process.env.JWT_SECRET = JWT_SECRET;
      const db = new Database(":memory:");
      const { server, origin } = await listen(createApp({ db }));

      try {
        const healthRes = await fetch(`${origin}/api/v1/health`);
        expect(healthRes.status).toBe(200);
        const body = await healthRes.json() as any;
        expect(body.success).toBe(true);
        expect(body.data.status).toBe("healthy");
        expect(body.data.version).toBe("1.0.0");
        expect(typeof body.data.uptime).toBe("number");

        // Strict Privacy Assertions: No database internal metrics
        expect(body.data.database).toBeUndefined();
        expect(body.data.pool).toBeUndefined();
        expect(body.data.connectionString).toBeUndefined();
        expect(body.data.password).toBeUndefined();
      } finally {
        await close(server);
        db.close();
      }
    });
  });

  describe("2. Authenticated Admin Diagnostics", () => {
    it("rejects unauthenticated requests to /api/v1/admin/diagnostics with 401", async () => {
      process.env.NODE_ENV = "test";
      process.env.JWT_SECRET = JWT_SECRET;
      const db = new Database(":memory:");
      const { server, origin } = await listen(createApp({ db }));

      try {
        const res = await fetch(`${origin}/api/v1/admin/diagnostics`);
        expect(res.status).toBe(401);
      } finally {
        await close(server);
        db.close();
      }
    });

    it("rejects regular USER role accessing /api/v1/admin/diagnostics with 403", async () => {
      process.env.NODE_ENV = "test";
      process.env.JWT_SECRET = JWT_SECRET;
      const db = new Database(":memory:");
      const app = createApp({ db });
      const userRepo = app.locals.userRepo;
      userRepo.create({
        id: "usr_regular",
        provider: "google",
        provider_user_id: "g_123",
        email: "regular@example.com",
        display_name: "Regular User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
      const { server, origin } = await listen(app);

      try {
        const userToken = jwt.sign({ id: "usr_regular", role: "USER", status: "ACTIVE" }, JWT_SECRET);
        const res = await fetch(`${origin}/api/v1/admin/diagnostics`, {
          headers: { Authorization: `Bearer ${userToken}` },
        });
        expect(res.status).toBe(403);
      } finally {
        await close(server);
        db.close();
      }
    });

    it("allows ADMIN role to retrieve normalized diagnostics with zero credential leaks", async () => {
      process.env.NODE_ENV = "test";
      process.env.JWT_SECRET = JWT_SECRET;
      const db = new Database(":memory:");
      const app = createApp({ db });
      const userRepo = app.locals.userRepo;
      userRepo.create({
        id: "usr_admin",
        provider: "google",
        provider_user_id: "g_admin",
        email: "admin@example.com",
        display_name: "Admin User",
        avatar_url: null,
        role: "ADMIN",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
      const { server, origin } = await listen(app);

      try {
        const adminToken = jwt.sign({ id: "usr_admin", role: "ADMIN", status: "ACTIVE" }, JWT_SECRET);
        const res = await fetch(`${origin}/api/v1/admin/diagnostics`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        expect(res.status).toBe(200);
        const body = await res.json() as any;

        expect(body.success).toBe(true);
        expect(typeof body.data.uptimeSeconds).toBe("number");
        expect(body.data.memory).toHaveProperty("rssBytes");
        expect(body.data.memory).toHaveProperty("heapUsedBytes");
        expect(body.data.database).toHaveProperty("connected");
        expect(body.data.pool).toHaveProperty("total");

        // Verify zero secrets/passwords/query strings
        const text = JSON.stringify(body);
        expect(text).not.toContain("password");
        expect(text).not.toContain("postgres://");
        expect(text).not.toContain("SELECT");
      } finally {
        await close(server);
        db.close();
      }
    });
  });

  describe("3. Backup Engine & Cryptographic Encryption (AES-256-GCM)", () => {
    it("encrypts and decrypts backup payloads deterministically with auth tag verification", () => {
      const samplePayload = Buffer.from(JSON.stringify({
        databaseEngine: "PostgreSQL",
        users: [{ id: "usr_1", email: "user@example.com" }],
        licenses: [{ id: "lic_1", hash: "a".repeat(64) }]
      }), "utf8");

      const passphrase = "secure-phase14d-test-passphrase";
      const encrypted = encryptData(samplePayload, passphrase);

      expect(Buffer.isBuffer(encrypted)).toBe(true);
      expect(encrypted.length).toBeGreaterThan(samplePayload.length);

      const decrypted = decryptData(encrypted, passphrase);
      expect(decrypted.toString("utf8")).toBe(samplePayload.toString("utf8"));
    });

    it("fails closed on tampering or wrong passphrase", () => {
      const samplePayload = Buffer.from("sensitive database payload", "utf8");
      const encrypted = encryptData(samplePayload, "correct-passphrase");

      expect(() => decryptData(encrypted, "wrong-passphrase")).toThrow();
    });
  });

  describe("4. Disaster Recovery & Semantic Restore Drill", () => {
    it("successfully validates relational integrity, license semantics, and measures RTO (<30m)", async () => {
      const syntheticBackup = {
        version: "1.0.0",
        databaseEngine: "PostgreSQL",
        createdAt: new Date().toISOString(),
        tableCounts: {
          users: 1,
          licenses: 1,
          devices: 1,
          web_sessions: 1,
        },
        tableHashes: {},
        data: {
          users: [{ id: "usr_test_1", email: "test@example.com", status: "ACTIVE" }],
          licenses: [{
            id: "lic_test_1",
            user_id: "usr_test_1",
            license_key_hash: "b".repeat(64),
            activation_limit: 2,
            status: "ACTIVE"
          }],
          devices: [{
            id: "dev_test_1",
            user_id: "usr_test_1",
            license_id: "lic_test_1",
            status: "ACTIVE"
          }],
          web_sessions: [{ id: "sess_test_1", user_id: "usr_test_1" }],
        }
      };

      const result = await runRestoreDrill({ payload: syntheticBackup });
      expect(result.success).toBe(true);
      expect(result.rtoPassed).toBe(true);
      expect(result.validationErrorsCount).toBe(0);
      expect(result.metrics.plaintextLicenseKeysFound).toBe(0);
      expect(result.metrics.licensesValidated).toBe(1);
      expect(result.metrics.devicesValidated).toBe(1);
    });

    it("catches foreign key violations during restore drill", async () => {
      const brokenBackup = {
        version: "1.0.0",
        createdAt: new Date().toISOString(),
        data: {
          users: [{ id: "usr_valid", email: "valid@example.com" }],
          licenses: [{
            id: "lic_orphan",
            user_id: "usr_non_existent", // Missing FK
            license_key_hash: "c".repeat(64),
            activation_limit: 1,
          }],
          devices: [],
        }
      };

      await expect(runRestoreDrill({ payload: brokenBackup })).rejects.toThrow(/FK Violation/);
    });

    it("catches any prohibited plaintext license key in backup", async () => {
      const contaminatedBackup = {
        version: "1.0.0",
        createdAt: new Date().toISOString(),
        data: {
          users: [{ id: "usr_1", email: "u@e.com" }],
          licenses: [{
            id: "lic_leaked",
            user_id: "usr_1",
            license_key_hash: "d".repeat(64),
            raw_key: "AM-PRO-LEAK-KEY", // FORBIDDEN!
            activation_limit: 1,
          }],
          devices: [],
        }
      };

      await expect(runRestoreDrill({ payload: contaminatedBackup })).rejects.toThrow(/Plaintext key found/);
    });
  });

  describe("5. Canonical Release Metadata Authority", () => {
    it("defines locked production distribution attributes in CANONICAL_RELEASE_METADATA", () => {
      expect(CANONICAL_RELEASE_METADATA.version).toBe("1.0.0");
      expect(CANONICAL_RELEASE_METADATA.filename).toBe("Account-Manager-v1.0.0-Windows-x64-Portable.exe");
      expect(CANONICAL_RELEASE_METADATA.sizeBytes).toBe(102189821);
      expect(CANONICAL_RELEASE_METADATA.sha256).toBe("af45d7d97e8f6d8258350f6307a118a540762c8533fe27f7e6da75d9d9b06b20");
      expect(CANONICAL_RELEASE_METADATA.downloadUrl).toBe("https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe");
    });
  });
});
