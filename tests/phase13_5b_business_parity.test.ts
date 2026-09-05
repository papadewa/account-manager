import { readFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { createApp } from "../web/server/src/app.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository.js";
import { WebSessionService } from "../web/server/src/services/webSessionService.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

import { PostgresDatabase } from "../web/server/src/db/postgres.js";
import { initializePostgres } from "../web/server/src/db/migrations.js";
import { initializePostgresReferenceData } from "../web/server/src/db/referenceData.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";
import { PostgresWebSessionRepository } from "../web/server/src/db/repositories/webSessionRepository.js";
import { PostgresWebSessionService } from "../web/server/src/db/services/postgresWebSessionService.js";

interface EngineHarness {
  engine: "sqlite" | "postgres";
  server: Server;
  port: number;
  adminToken: string;
  userToken: string;
  userSession: { token: string; csrfToken: string };
  otherUserSession: { token: string; csrfToken: string };
  query: (sql: string, params?: any[]) => Promise<any[]>;
  close: () => Promise<void>;
}

function makeApiCaller(port: number) {
  return function api(
    path: string,
    options: {
      method?: string;
      body?: any;
      token?: string;
      cookie?: string;
      csrfToken?: string;
      headers?: Record<string, string>;
    } = {}
  ): Promise<{ status: number; body: any }> {
    const method = options.method || (options.body !== undefined ? "POST" : "GET");
    const reqHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    if (options.token) reqHeaders["Authorization"] = `Bearer ${options.token}`;
    if (options.cookie) reqHeaders["Cookie"] = options.cookie;
    if (options.csrfToken) reqHeaders["X-CSRF-Token"] = options.csrfToken;

    const bodyData = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    if (bodyData) reqHeaders["Content-Length"] = Buffer.byteLength(bodyData).toString();

    return new Promise((resolve, reject) => {
      const req = request(
        { hostname: "127.0.0.1", port, path: `/api/v1${path}`, method, headers: reqHeaders },
        (res) => {
          let data = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => {
            try {
              resolve({ status: res.statusCode || 500, body: JSON.parse(data) });
            } catch {
              resolve({ status: res.statusCode || 500, body: data as any });
            }
          });
        }
      );
      req.on("error", reject);
      if (bodyData) req.write(bodyData);
      req.end();
    });
  };
}

describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== "1")(
  "Phase 13.5B — SQLite <-> PostgreSQL Business Parity Gate",
  () => {
    let sqliteHarness: EngineHarness;
    let postgresHarness: EngineHarness;
    let sqliteApi: ReturnType<typeof makeApiCaller>;
    let postgresApi: ReturnType<typeof makeApiCaller>;

    const fixedTime = Date.parse("2028-06-15T10:00:00.000Z");

    beforeAll(async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("JWT_SECRET", "business-parity-jwt-secret-more-than-thirty-two-chars");
      vi.stubEnv("WEB_SESSION_SECRET", "business-parity-session-secret-more-than-thirty-two-chars");

      // 1. SETUP SQLITE HARNESS
      const sqliteDb = new Database(":memory:");
      sqliteDb.pragma("foreign_keys = ON");
      runMigrations(sqliteDb);

      const sqliteUserRepo = new UserRepository(sqliteDb);
      const sqliteAdmin = sqliteUserRepo.create({
        id: "usr_admin_sqlite",
        provider: "google",
        provider_user_id: "google_admin",
        email: "admin@parity.test",
        display_name: "Admin User",
        avatar_url: null,
        role: "ADMIN",
        status: "ACTIVE",
        last_login_at: fixedTime,
      });
      const sqliteBuyer = sqliteUserRepo.create({
        id: "usr_buyer_sqlite",
        provider: "google",
        provider_user_id: "google_buyer",
        email: "buyer@parity.test",
        display_name: "Buyer User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: fixedTime,
      });
      const sqliteOther = sqliteUserRepo.create({
        id: "usr_other_sqlite",
        provider: "google",
        provider_user_id: "google_other",
        email: "other@parity.test",
        display_name: "Other User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: fixedTime,
      });

      const sqliteSessionService = new WebSessionService(
        new WebSessionRepository(sqliteDb),
        sqliteUserRepo
      );
      const sqliteBuyerSession = sqliteSessionService.issue(sqliteBuyer.id);
      const sqliteOtherSession = sqliteSessionService.issue(sqliteOther.id);

      const sqliteApp = createApp({ db: sqliteDb });
      let sqliteServer: Server;
      let sqlitePort: number;
      await new Promise<void>((resolve) => {
        sqliteServer = sqliteApp.listen(0, "127.0.0.1", () => {
          sqlitePort = (sqliteServer.address() as any).port;
          resolve();
        });
      });

      sqliteHarness = {
        engine: "sqlite",
        server: sqliteServer!,
        port: sqlitePort!,
        adminToken: generateToken(sqliteAdmin),
        userToken: generateToken(sqliteBuyer),
        userSession: { token: sqliteBuyerSession.token, csrfToken: sqliteBuyerSession.csrfToken },
        otherUserSession: { token: sqliteOtherSession.token, csrfToken: sqliteOtherSession.csrfToken },
        query: async (sql, params = []) => sqliteDb.prepare(sql).all(...params),
        close: async () => {
          await new Promise<void>((resolve) => sqliteServer.close(() => resolve()));
          sqliteDb.close();
        },
      };
      sqliteApi = makeApiCaller(sqlitePort!);

      // 2. SETUP POSTGRESQL HARNESS
      const config = JSON.parse(
        readFileSync(new URL("../.local-postgres/private/connection.json", import.meta.url), "utf8")
      );
      const schema = "am_parity_" + randomUUID().replaceAll("-", "");
      const pgConnection = {
        host: "127.0.0.1",
        port: 55432,
        database: "account_manager_test",
        user: "am_test_owner",
        password: config.password,
        ssl: false as const,
        max: 10,
        connectionTimeoutMillis: 5000,
      };

      const pgAdminDb = new PostgresDatabase(pgConnection);
      await pgAdminDb.query(`CREATE SCHEMA "${schema}"`);

      const pgDb = new PostgresDatabase({
        ...pgConnection,
        options: `-c search_path=${schema} -c timezone=UTC`,
      });
      await initializePostgres(pgDb);
      await initializePostgresReferenceData(pgDb);

      const pgUserRepo = new PostgresUserRepository(pgDb);
      const pgAdmin = await pgUserRepo.create({
        id: "usr_admin_pg",
        provider: "google",
        provider_user_id: "google_admin",
        email: "admin@parity.test",
        display_name: "Admin User",
        avatar_url: null,
        role: "ADMIN",
        status: "ACTIVE",
        last_login_at: fixedTime,
      });
      const pgBuyer = await pgUserRepo.create({
        id: "usr_buyer_pg",
        provider: "google",
        provider_user_id: "google_buyer",
        email: "buyer@parity.test",
        display_name: "Buyer User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: fixedTime,
      });
      const pgOther = await pgUserRepo.create({
        id: "usr_other_pg",
        provider: "google",
        provider_user_id: "google_other",
        email: "other@parity.test",
        display_name: "Other User",
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: fixedTime,
      });

      const pgSessionService = new PostgresWebSessionService(
        new PostgresWebSessionRepository(pgDb),
        pgUserRepo
      );
      const pgBuyerSession = await pgSessionService.issue(pgBuyer.id);
      const pgOtherSession = await pgSessionService.issue(pgOther.id);

      const pgApp = createApp({ postgres: pgDb });
      let pgServer: Server;
      let pgPort: number;
      await new Promise<void>((resolve) => {
        pgServer = pgApp.listen(0, "127.0.0.1", () => {
          pgPort = (pgServer.address() as any).port;
          resolve();
        });
      });

      postgresHarness = {
        engine: "postgres",
        server: pgServer!,
        port: pgPort!,
        adminToken: generateToken(pgAdmin),
        userToken: generateToken(pgBuyer),
        userSession: { token: pgBuyerSession.token, csrfToken: pgBuyerSession.csrfToken },
        otherUserSession: { token: pgOtherSession.token, csrfToken: pgOtherSession.csrfToken },
        query: async (sql, params = []) => (await pgDb.query(sql, params)).rows,
        close: async () => {
          await new Promise<void>((resolve) => pgServer.close(() => resolve()));
          await pgDb.close();
          await pgAdminDb.query(`DROP SCHEMA "${schema}" CASCADE`);
          await pgAdminDb.close();
        },
      };
      postgresApi = makeApiCaller(pgPort!);
    });

    afterAll(async () => {
      if (sqliteHarness) await sqliteHarness.close();
      if (postgresHarness) await postgresHarness.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    it("Parity 1: Public plans catalog parity", async () => {
      const sqliteRes = await sqliteApi("/public/plans");
      const postgresRes = await postgresApi("/public/plans");

      expect(sqliteRes.status).toBe(200);
      expect(postgresRes.status).toBe(200);
      expect(sqliteRes.body.success).toBe(true);
      expect(postgresRes.body.success).toBe(true);

      // Normalize plans: strip purchase URLs since port/host may differ
      const normalizePlans = (plans: any[]) =>
        plans.map((p) => ({
          product_code: p.product_code,
          code: p.code,
          name: p.name,
          current_price: p.current_price,
          standard_price: p.standard_price,
          pricing_mode: p.pricing_mode,
          activation_limit: p.activation_limit,
          license_type: p.license_type,
          billing_cycle: p.billing_cycle,
          limits: p.limits,
          features: p.features,
          purchaseAvailability: p.purchaseAvailability,
        }));

      expect(normalizePlans(postgresRes.body.data)).toEqual(normalizePlans(sqliteRes.body.data));
    });

    it("Parity 2: Inventory batch creation parity across products", async () => {
      for (const product of ["PRO_MONTHLY", "PRO_YEARLY", "PRO_LIFETIME"]) {
        const sqliteBatch = await sqliteApi("/admin/license-batches", {
          token: sqliteHarness.adminToken,
          body: { product, quantity: 1, activation_limit: 2, sales_channel_code: "TOKOTELEGRAM" },
        });
        const postgresBatch = await postgresApi("/admin/license-batches", {
          token: postgresHarness.adminToken,
          body: { product, quantity: 1, activation_limit: 2, sales_channel_code: "TOKOTELEGRAM" },
        });

        expect(sqliteBatch.status).toBe(201);
        expect(postgresBatch.status).toBe(201);

        const sKey = sqliteBatch.body.data.keys[0];
        const pKey = postgresBatch.body.data.keys[0];

        expect(typeof sKey.raw_key).toBe("string");
        expect(typeof pKey.raw_key).toBe("string");
        expect(sKey.key_prefix.length).toBe(pKey.key_prefix.length);

        const sBatch = sqliteBatch.body.data.batch;
        const pBatch = postgresBatch.body.data.batch;

        expect(pBatch.product).toBe(sBatch.product);
        expect(pBatch.quantity).toBe(sBatch.quantity);
        expect(pBatch.activation_limit).toBe(sBatch.activation_limit);
        expect(pBatch.license_type).toBe(sBatch.license_type);
        expect(pBatch.billing_cycle).toBe(sBatch.billing_cycle);
      }
    });

    let sqliteTestKey: { license_id: string; raw_key: string };
    let postgresTestKey: { license_id: string; raw_key: string };

    it("Parity 3: License claim response and database state parity", async () => {
      const sBatch = await sqliteApi("/admin/license-batches", {
        token: sqliteHarness.adminToken,
        body: { product: "PRO_MONTHLY", quantity: 1, activation_limit: 2, sales_channel_code: "TOKOTELEGRAM" },
      });
      const pBatch = await postgresApi("/admin/license-batches", {
        token: postgresHarness.adminToken,
        body: { product: "PRO_MONTHLY", quantity: 1, activation_limit: 2, sales_channel_code: "TOKOTELEGRAM" },
      });
      sqliteTestKey = sBatch.body.data.keys[0];
      postgresTestKey = pBatch.body.data.keys[0];

      const sClaim = await sqliteApi("/portal/licenses/claim", {
        cookie: `__Host-am_session=${sqliteHarness.userSession.token}`,
        csrfToken: sqliteHarness.userSession.csrfToken,
        body: { license_key: sqliteTestKey.raw_key },
      });
      const pClaim = await postgresApi("/portal/licenses/claim", {
        cookie: `__Host-am_session=${postgresHarness.userSession.token}`,
        csrfToken: postgresHarness.userSession.csrfToken,
        body: { license_key: postgresTestKey.raw_key },
      });

      expect(sClaim.status).toBe(200);
      expect(pClaim.status).toBe(200);

      // Compare normalized claim responses
      const normalizeClaim = (data: any) => ({
        claimed: data.claimed,
        alreadyOwned: data.alreadyOwned,
        plan: data.plan,
        licenseType: data.licenseType,
        billingCycle: data.billingCycle,
        status: data.status,
      });

      expect(normalizeClaim(pClaim.body.data)).toEqual(normalizeClaim(sClaim.body.data));

      // Compare DB allocation state
      const sAlloc = (await sqliteHarness.query("SELECT * FROM license_allocations WHERE license_id = ?", [sqliteTestKey.license_id]))[0];
      const pAlloc = (await postgresHarness.query("SELECT * FROM license_allocations WHERE license_id = $1", [postgresTestKey.license_id]))[0];

      expect(pAlloc.status).toBe(sAlloc.status); // ALLOCATED
    });

    it("Parity 4: Conflicting double-claim error response parity", async () => {
      // Other user attempts to claim the already-claimed license
      const sConflict = await sqliteApi("/portal/licenses/claim", {
        cookie: `__Host-am_session=${sqliteHarness.otherUserSession.token}`,
        csrfToken: sqliteHarness.otherUserSession.csrfToken,
        body: { license_key: sqliteTestKey.raw_key },
      });
      const pConflict = await postgresApi("/portal/licenses/claim", {
        cookie: `__Host-am_session=${postgresHarness.otherUserSession.token}`,
        csrfToken: postgresHarness.otherUserSession.csrfToken,
        body: { license_key: postgresTestKey.raw_key },
      });

      expect(pConflict.status).toBe(sConflict.status);
      expect(sConflict.status).toBe(409);
      expect(pConflict.body.error.code).toBe(sConflict.body.error.code);
    });

    it("Parity 5: Desktop first activation entitlement and DB parity", async () => {
      const sActivate = await sqliteApi("/licenses/activate", {
        token: sqliteHarness.userToken,
        body: {
          license_key: sqliteTestKey.raw_key,
          device_identifier: "parity_dev_1",
          device_name: "Parity Device 1",
          platform: "win32",
          architecture: "x64",
          app_version: "1.0.0",
        },
      });
      const pActivate = await postgresApi("/licenses/activate", {
        token: postgresHarness.userToken,
        body: {
          license_key: postgresTestKey.raw_key,
          device_identifier: "parity_dev_1",
          device_name: "Parity Device 1",
          platform: "win32",
          architecture: "x64",
          app_version: "1.0.0",
        },
      });

      expect(sActivate.status).toBe(200);
      expect(pActivate.status).toBe(200);

      const normalizeEntitlement = (data: any) => ({
        plan: data.license.plan,
        licenseType: data.license.licenseType,
        status: data.license.status,
        deviceRegistered: data.device.registered,
        limits: data.limits,
      });

      expect(normalizeEntitlement(pActivate.body.data)).toEqual(normalizeEntitlement(sActivate.body.data));

      // DB parity: license status ACTIVE, allocation status ACTIVATED, device status ACTIVE
      const sLic = (await sqliteHarness.query("SELECT * FROM licenses WHERE id = ?", [sqliteTestKey.license_id]))[0];
      const pLic = (await postgresHarness.query("SELECT * FROM licenses WHERE id = $1", [postgresTestKey.license_id]))[0];

      expect(pLic.status).toBe(sLic.status);
      expect(pLic.activated_devices).toBe(sLic.activated_devices);
      expect(pLic.activation_limit).toBe(sLic.activation_limit);

      const sAlloc = (await sqliteHarness.query("SELECT * FROM license_allocations WHERE license_id = ?", [sqliteTestKey.license_id]))[0];
      const pAlloc = (await postgresHarness.query("SELECT * FROM license_allocations WHERE license_id = $1", [postgresTestKey.license_id]))[0];
      expect(pAlloc.status).toBe(sAlloc.status); // ACTIVATED
    });

    it("Parity 6: Device verification entitlement parity", async () => {
      const sVerify = await sqliteApi("/licenses/verify", {
        token: sqliteHarness.userToken,
        body: {
          device_identifier: "parity_dev_1",
          device_name: "Parity Device 1",
          platform: "win32",
          architecture: "x64",
          app_version: "1.0.0",
        },
      });
      const pVerify = await postgresApi("/licenses/verify", {
        token: postgresHarness.userToken,
        body: {
          device_identifier: "parity_dev_1",
          device_name: "Parity Device 1",
          platform: "win32",
          architecture: "x64",
          app_version: "1.0.0",
        },
      });

      expect(sVerify.status).toBe(200);
      expect(pVerify.status).toBe(200);

      expect(pVerify.body.data.license.plan).toBe(sVerify.body.data.license.plan);
      expect(pVerify.body.data.license.status).toBe(sVerify.body.data.license.status);
      expect(pVerify.body.data.device.registered).toBe(sVerify.body.data.device.registered);
    });

    it("Parity 7: Device release and capacity synchronization parity", async () => {
      const sDev = (await sqliteHarness.query("SELECT * FROM devices WHERE device_identifier = ?", ["parity_dev_1"]))[0];
      const pDev = (await postgresHarness.query("SELECT * FROM devices WHERE device_identifier = $1", ["parity_dev_1"]))[0];

      const sRelease = await sqliteApi(`/portal/devices/${sDev.id}/release`, {
        cookie: `__Host-am_session=${sqliteHarness.userSession.token}`,
        csrfToken: sqliteHarness.userSession.csrfToken,
        body: {},
      });
      const pRelease = await postgresApi(`/portal/devices/${pDev.id}/release`, {
        cookie: `__Host-am_session=${postgresHarness.userSession.token}`,
        csrfToken: postgresHarness.userSession.csrfToken,
        body: {},
      });

      expect(sRelease.status).toBe(200);
      expect(pRelease.status).toBe(200);
      expect(pRelease.body.data.released).toBe(sRelease.body.data.released);
      expect(pRelease.body.data.device.status).toBe(sRelease.body.data.device.status); // RELEASED

      // Check DB capacity: activated_devices decremented to 0 in both
      const sLic = (await sqliteHarness.query("SELECT * FROM licenses WHERE id = ?", [sqliteTestKey.license_id]))[0];
      const pLic = (await postgresHarness.query("SELECT * FROM licenses WHERE id = $1", [postgresTestKey.license_id]))[0];

      expect(pLic.activated_devices).toBe(0);
      expect(sLic.activated_devices).toBe(0);
    });

    it("Parity 8: Founder reconciliation and public pricing parity", async () => {
      const sPricing = await sqliteApi("/admin/commerce/pricing", { token: sqliteHarness.adminToken });
      const pPricing = await postgresApi("/admin/commerce/pricing", { token: postgresHarness.adminToken });

      expect(sPricing.status).toBe(200);
      expect(pPricing.status).toBe(200);

      const sRev = sPricing.body.data.founder.revision;
      const pRev = pPricing.body.data.founder.revision;

      const sReconcile = await sqliteApi("/admin/commerce/founder/reconcile", {
        token: sqliteHarness.adminToken,
        body: { count: 35, expected_revision: sRev },
      });
      const pReconcile = await postgresApi("/admin/commerce/founder/reconcile", {
        token: postgresHarness.adminToken,
        body: { count: 35, expected_revision: pRev },
      });

      expect(sReconcile.status).toBe(200);
      expect(pReconcile.status).toBe(200);

      const normalizeFounder = (data: any) => ({
        founderPurchaseCount: data.founderPurchaseCount,
        founderPurchaseLimit: data.founderPurchaseLimit,
        founderSoldOut: data.founderSoldOut,
        founderEligible: data.founderEligible,
      });

      expect(normalizeFounder(pReconcile.body.data)).toEqual(normalizeFounder(sReconcile.body.data));

      // Check public plans now reflect Founder pricing in both
      const sPlans = await sqliteApi("/public/plans");
      const pPlans = await postgresApi("/public/plans");

      const sPro = sPlans.body.data.find((p: any) => p.code === "PRO");
      const pPro = pPlans.body.data.find((p: any) => p.code === "PRO");

      expect(pPro.pricing_mode).toBe("FOUNDER");
      expect(sPro.pricing_mode).toBe("FOUNDER");
      expect(pPro.current_price).toBe(sPro.current_price);
      expect(pPro.founder_price).toBe(sPro.founder_price);
    });
  }
);
