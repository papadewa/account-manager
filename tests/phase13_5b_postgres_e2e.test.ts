import { readFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../web/server/src/app.js";
import { PostgresDatabase } from "../web/server/src/db/postgres.js";
import { initializePostgres } from "../web/server/src/db/migrations.js";
import { initializePostgresReferenceData } from "../web/server/src/db/referenceData.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";
import { PostgresLicenseRepository } from "../web/server/src/db/repositories/licenseRepository.js";
import { PostgresDeviceRepository } from "../web/server/src/db/repositories/deviceRepository.js";
import { PostgresWebSessionRepository } from "../web/server/src/db/repositories/webSessionRepository.js";
import { PostgresWebSessionService } from "../web/server/src/db/services/postgresWebSessionService.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== "1")(
  "Phase 13.5B — PostgreSQL Full HTTP API End-to-End Suite",
  () => {
    let db: PostgresDatabase;
    let adminDb: PostgresDatabase;
    let server: Server;
    let port: number;
    const schema = "am_e2e_" + randomUUID().replaceAll("-", "");

    let userRepo: PostgresUserRepository;
    let licenseRepo: PostgresLicenseRepository;
    let deviceRepo: PostgresDeviceRepository;
    let webSessionRepo: PostgresWebSessionRepository;
    let sessionService: PostgresWebSessionService;

    let adminUser: any;
    let regularUser: any;
    let adminToken: string;
    let userToken: string;
    let userSession: { token: string; csrfToken: string };

    function api(
      path: string,
      options: {
        method?: string;
        body?: any;
        token?: string;
        cookie?: string;
        csrfToken?: string;
        headers?: Record<string, string>;
      } = {}
    ): Promise<{ status: number; body: any; headers: Record<string, string | string[] | undefined> }> {
      const method = options.method || (options.body !== undefined ? "POST" : "GET");
      const reqHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      };

      if (options.token) {
        reqHeaders["Authorization"] = `Bearer ${options.token}`;
      }
      if (options.cookie) {
        reqHeaders["Cookie"] = options.cookie;
      }
      if (options.csrfToken) {
        reqHeaders["X-CSRF-Token"] = options.csrfToken;
      }

      const bodyData = options.body !== undefined ? JSON.stringify(options.body) : undefined;
      if (bodyData) {
        reqHeaders["Content-Length"] = Buffer.byteLength(bodyData).toString();
      }

      return new Promise((resolve, reject) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            port,
            path: `/api/v1${path}`,
            method,
            headers: reqHeaders,
          },
          (res) => {
            let data = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => {
              try {
                const parsed = data ? JSON.parse(data) : {};
                resolve({
                  status: res.statusCode || 500,
                  body: parsed,
                  headers: res.headers,
                });
              } catch {
                resolve({
                  status: res.statusCode || 500,
                  body: data as any,
                  headers: res.headers,
                });
              }
            });
          }
        );

        req.on("error", reject);
        if (bodyData) {
          req.write(bodyData);
        }
        req.end();
      });
    }

    beforeAll(async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("JWT_SECRET", "postgres-e2e-jwt-secret-more-than-thirty-two-chars");
      vi.stubEnv("WEB_SESSION_SECRET", "postgres-e2e-session-secret-more-than-thirty-two-chars");

      const config = JSON.parse(
        readFileSync(new URL("../.local-postgres/private/connection.json", import.meta.url), "utf8")
      );
      if (
        config.host !== "127.0.0.1" ||
        config.port !== 55432 ||
        config.database !== "account_manager_test" ||
        config.user !== "am_test_owner"
      ) {
        throw new Error("Unsafe test target.");
      }

      const connection = {
        host: "127.0.0.1",
        port: 55432,
        database: "account_manager_test",
        user: "am_test_owner",
        password: config.password,
        ssl: false as const,
        max: 10,
        connectionTimeoutMillis: 5000,
      };

      adminDb = new PostgresDatabase(connection);
      await adminDb.query(`CREATE SCHEMA "${schema}"`);

      db = new PostgresDatabase({
        ...connection,
        options: `-c search_path=${schema} -c timezone=UTC`,
      });

      await initializePostgres(db);
      await initializePostgresReferenceData(db);

      userRepo = new PostgresUserRepository(db);
      licenseRepo = new PostgresLicenseRepository(db);
      deviceRepo = new PostgresDeviceRepository(db);
      webSessionRepo = new PostgresWebSessionRepository(db);
      sessionService = new PostgresWebSessionService(webSessionRepo, userRepo);

      // Create Admin & Regular User
      adminUser = await userRepo.create({
        id: "usr_pg_admin_" + randomUUID().slice(0, 8),
        provider: "google",
        provider_user_id: "google_admin_123",
        email: "admin@e2e-pg.test",
        display_name: "Postgres Admin",
        avatar_url: null,
        role: "ADMIN",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
      adminToken = generateToken(adminUser);

      regularUser = await userRepo.create({
        id: "usr_pg_buyer_" + randomUUID().slice(0, 8),
        provider: "google",
        provider_user_id: "google_buyer_456",
        email: "buyer@e2e-pg.test",
        display_name: "Postgres Buyer",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
      userToken = generateToken(regularUser);

      const issued = await sessionService.issue(regularUser.id);
      userSession = {
        token: issued.token,
        csrfToken: issued.csrfToken,
      };

      // Create App and bind server
      const app = createApp({ postgres: db });
      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          port = (server.address() as any).port;
          resolve();
        });
      });
    });

    afterAll(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      if (db) {
        await db.close();
      }
      if (adminDb) {
        await adminDb.query(`DROP SCHEMA "${schema}" CASCADE`);
        await adminDb.close();
      }
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    it("1. separates process liveness from bounded database readiness", async () => {
      const res = await api("/health");
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe("healthy");
      expect(res.body.data.check).toBe("liveness");
      expect(res.body.data.database).toBeUndefined();
      const ready = await api("/health/ready");
      expect(ready.status).toBe(200);
      expect(ready.body.data).toMatchObject({ status: "ready", database: "ready" });
    });

    it("2. GET /api/v1/public/plans returns active reference plans", async () => {
      const res = await api("/public/plans");
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      const planCodes = res.body.data.map((p: any) => p.code);
      expect(planCodes).toContain("FREE");
      expect(planCodes).toContain("PRO");
    });

    it("3. POST /api/v1/auth/dev-session issues valid user session and token", async () => {
      const res = await api("/auth/dev-session", {
        body: {
          email: "devtester@e2e-pg.test",
          display_name: "Dev Tester",
          role: "USER",
        },
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.token).toBeDefined();
      expect(res.body.data.user.email).toBe("devtester@e2e-pg.test");
      expect(res.body.data.user.role).toBe("USER");
    });

    it("4. GET /api/v1/admin/overview returns real-time aggregated metrics to admins", async () => {
      const forbiddenRes = await api("/admin/overview", { token: userToken });
      expect(forbiddenRes.status).toBe(403);

      const res = await api("/admin/overview", { token: adminToken });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.total_users).toBeGreaterThanOrEqual(2);
    });

    let generatedBatch: any;
    let generatedKey: { license_id: string; raw_key: string; key_prefix: string };

    it("5. POST /api/v1/admin/license-inventory/batches creates inventory without plaintext DB leakage", async () => {
      const res = await api("/admin/license-inventory/batches", {
        token: adminToken,
        body: {
          product: "PRO_MONTHLY",
          quantity: 2,
          activation_limit: 3,
          sales_channel_code: "TOKOTELEGRAM",
        },
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.batch).toBeDefined();
      expect(res.body.data.keys.length).toBe(2);

      generatedBatch = res.body.data.batch;
      generatedKey = res.body.data.keys[0];

      // AMENDMENT 1 VERIFICATION: Verify plaintext license key is NOT in PostgreSQL
      const dbRow = (
        await db.query("SELECT * FROM licenses WHERE id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(dbRow).toBeDefined();
      expect(dbRow.license_key_hash).toBe(PostgresLicenseRepository.hashKey(generatedKey.raw_key));
      expect(dbRow.key_prefix).toBe(generatedKey.key_prefix);

      // Stringify row and check that the raw key nowhere appears in any column or json
      const stringifiedRow = JSON.stringify(dbRow);
      expect(stringifiedRow).not.toContain(generatedKey.raw_key);

      // Verify allocation state
      const allocRow = (
        await db.query("SELECT * FROM license_allocations WHERE license_id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(allocRow.status).toBe("ALLOCATED");
    });

    it("6. GET /api/v1/portal/overview returns buyer details and default free state before claim", async () => {
      const res = await api("/portal/overview", {
        cookie: `__Host-am_session=${userSession.token}`,
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe(regularUser.email);
      expect(res.body.data.license.plan).toBe("FREE");
      expect(res.body.data.devices.activeCount).toBe(0);
    });

    it("7. POST /api/v1/portal/licenses/claim claims license and binds user", async () => {
      // CSRF check
      const noCsrfRes = await api("/portal/licenses/claim", {
        cookie: `__Host-am_session=${userSession.token}`,
        body: { license_key: generatedKey.raw_key },
      });
      expect(noCsrfRes.status).toBe(403);

      // Valid claim with CSRF
      const res = await api("/portal/licenses/claim", {
        cookie: `__Host-am_session=${userSession.token}`,
        csrfToken: userSession.csrfToken,
        body: { license_key: generatedKey.raw_key },
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.claimed).toBe(true);
      expect(res.body.data.plan).toBe("PRO");
      expect(res.body.data.status).toBe("CLAIMED_NOT_STARTED");

      // Verify in DB: bound to user, still INACTIVE, allocation CLAIMED
      const lic = (
        await db.query("SELECT * FROM licenses WHERE id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(lic.user_id).toBe(regularUser.id);
      expect(lic.status).toBe("INACTIVE");
      expect(lic.activated_at).toBeNull();
      expect(lic.expires_at).toBeNull();

      const alloc = (
        await db.query("SELECT * FROM license_allocations WHERE license_id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(alloc.status).toBe("ALLOCATED");
    });

    it("8. POST /api/v1/licenses/activate starts license and registers first desktop device", async () => {
      const res = await api("/licenses/activate", {
        token: userToken,
        body: {
          license_key: generatedKey.raw_key,
          device_identifier: "pg_dev_laptop_1",
          device_name: "Postgres Laptop 1",
          platform: "win32",
          architecture: "x64",
          app_version: "1.0.0",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.license.plan).toBe("PRO");
      expect(res.body.data.device.registered).toBe(true);
      expect(res.body.data.license.status).toBe("ACTIVE");

      // Verify in DB: license is now ACTIVE with activated_at and expires_at populated
      const lic = (
        await db.query("SELECT * FROM licenses WHERE id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(lic.status).toBe("ACTIVE");
      expect(lic.activated_at).not.toBeNull();
      expect(lic.expires_at).not.toBeNull();
      expect(lic.activated_devices).toBe(1);

      // Verify allocation is now ACTIVATED
      const alloc = (
        await db.query("SELECT * FROM license_allocations WHERE license_id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(alloc.status).toBe("ACTIVATED");

      // Verify device record
      const dev = (
        await db.query("SELECT * FROM devices WHERE license_id = $1 AND device_identifier = $2", [
          generatedKey.license_id,
          "pg_dev_laptop_1",
        ])
      ).rows[0];
      expect(dev.status).toBe("ACTIVE");
      expect(dev.user_id).toBe(regularUser.id);
    });

    it("9. POST /api/v1/licenses/verify confirms active entitlement for registered device", async () => {
      const res = await api("/licenses/verify", {
        token: userToken,
        body: {
          device_identifier: "pg_dev_laptop_1",
          device_name: "Postgres Laptop 1",
          platform: "win32",
          architecture: "x64",
          app_version: "1.0.0",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.license.plan).toBe("PRO");
      expect(res.body.data.device.registered).toBe(true);
    });

    it("10. GET /api/v1/resources/usage reflects PRO limits and active device count", async () => {
      const res = await api("/resources/usage", {
        token: userToken,
        headers: {
          "x-device-id": "pg_dev_laptop_1",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.plan).toBe("PRO");
      expect(res.body.data.usage.devices).toBe(1);
      expect(res.body.data.limits.devices).toBe(3);
    });

    it("11. POST /api/v1/portal/devices/:id/release deactivates device and decrements count", async () => {
      const dev = (
        await db.query("SELECT * FROM devices WHERE license_id = $1 AND device_identifier = $2", [
          generatedKey.license_id,
          "pg_dev_laptop_1",
        ])
      ).rows[0];

      const res = await api(`/portal/devices/${dev.id}/release`, {
        cookie: `__Host-am_session=${userSession.token}`,
        csrfToken: userSession.csrfToken,
        body: {},
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.released).toBe(true);

      // Verify in DB: device DEACTIVATED, activated_devices decremented to 0
      const updatedDev = (await db.query("SELECT * FROM devices WHERE id = $1", [dev.id])).rows[0];
      expect(updatedDev.status).toBe("DEACTIVATED");
      expect(updatedDev.license_id).toBeNull();
      expect(updatedDev.deactivated_at).not.toBeNull();

      const updatedLic = (
        await db.query("SELECT * FROM licenses WHERE id = $1", [generatedKey.license_id])
      ).rows[0];
      expect(updatedLic.activated_devices).toBe(0);
    });

    it("12. Invariant verification across all PostgreSQL tables", async () => {
      // 1. Plaintext keys: zero occurrences of '-' formatted raw keys in licenses table
      const rawKeyLeak = await db.query(
        "SELECT id FROM licenses WHERE license_key_hash LIKE '%-%-%-%'"
      );
      expect(rawKeyLeak.rows).toEqual([]);

      // 2. No active licenses with NULL activated_at
      const activeUnactivated = await db.query(
        "SELECT id FROM licenses WHERE status = 'ACTIVE' AND activated_at IS NULL"
      );
      expect(activeUnactivated.rows).toEqual([]);

      // 3. Subscription licenses must have expires_at
      const subNoExpiry = await db.query(
        "SELECT id FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND expires_at IS NULL"
      );
      expect(subNoExpiry.rows).toEqual([]);

      // 4. Lifetime licenses must NOT have expires_at
      const lifetimeExpiry = await db.query(
        "SELECT id FROM licenses WHERE license_type = 'LIFETIME' AND expires_at IS NOT NULL"
      );
      expect(lifetimeExpiry.rows).toEqual([]);

      // 5. No duplicate allocations
      const duplicateAllocations = await db.query(
        "SELECT license_id FROM license_allocations GROUP BY license_id HAVING COUNT(*) > 1"
      );
      expect(duplicateAllocations.rows).toEqual([]);

      // 6. Device activation limit invariant
      const overlimit = await db.query(
        `SELECT l.id FROM licenses l
         JOIN devices d ON d.license_id = l.id AND d.status = 'ACTIVE'
         GROUP BY l.id
         HAVING COUNT(*) > l.activation_limit`
      );
      expect(overlimit.rows).toEqual([]);

      // 7. Device user_id must match license user_id
      const mismatchedUser = await db.query(
        `SELECT d.id FROM devices d
         JOIN licenses l ON l.id = d.license_id
         WHERE d.user_id <> l.user_id`
      );
      expect(mismatchedUser.rows).toEqual([]);
    });
  }
);
