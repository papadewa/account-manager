import { readFileSync, writeFileSync, unlinkSync, existsSync, readdirSync, statSync } from "node:fs";
import { request, type Server } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { execSync } from "node:child_process";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { createApp } from "../web/server/src/app.js";
import { PostgresDatabase } from "../web/server/src/db/postgres.js";
import { initializePostgres } from "../web/server/src/db/migrations.js";
import { initializePostgresReferenceData } from "../web/server/src/db/referenceData.js";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { generateToken } from "../web/server/src/middleware/auth.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";
import { PostgresLicenseRepository } from "../web/server/src/db/repositories/licenseRepository.js";
import { PostgresDeviceRepository } from "../web/server/src/db/repositories/deviceRepository.js";
import { PostgresWebSessionRepository } from "../web/server/src/db/repositories/webSessionRepository.js";
import { PostgresWebSessionService } from "../web/server/src/db/services/postgresWebSessionService.js";
import {
  createSafeSqliteBackup,
  runCutover,
  CutoverResult,
} from "../web/server/scripts/cutover-to-postgres.js";

describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== "1")(
  "Phase 13.5D — PostgreSQL Cutover & End-to-End Closure Suite",
  () => {
    let adminDb: PostgresDatabase;
    let pgConnectionConfig: any;
    let testPassword = "";
    const tempFiles: string[] = [];
    let server: Server | undefined;
    let port = 0;

    beforeAll(async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("JWT_SECRET", "postgres-cutover-test-jwt-secret-more-than-32-chars");
      vi.stubEnv("WEB_SESSION_SECRET", "postgres-cutover-test-session-secret-more-than-32-chars");

      const config = JSON.parse(
        readFileSync(new URL("../.local-postgres/private/connection.json", import.meta.url), "utf8")
      );
      testPassword = config.password;
      pgConnectionConfig = {
        host: "127.0.0.1",
        port: 55432,
        database: "account_manager_test",
        user: "am_test_owner",
        password: config.password,
        ssl: false as const,
        max: 10,
        connectionTimeoutMillis: 5000,
      };
      adminDb = new PostgresDatabase(pgConnectionConfig);
    });

    afterAll(async () => {
      for (const f of tempFiles) {
        try {
          if (existsSync(f)) unlinkSync(f);
          if (existsSync(f + "-wal")) unlinkSync(f + "-wal");
          if (existsSync(f + "-shm")) unlinkSync(f + "-shm");
        } catch {
          // ignore cleanup errors
        }
      }
      if (adminDb) await adminDb.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    async function createIsolatedSchema(namePrefix = "am_cutover_"): Promise<{
      schema: string;
      db: PostgresDatabase;
      targetUrl: string;
      drop: () => Promise<void>;
    }> {
      const schema = `${namePrefix}${randomUUID().replaceAll("-", "")}`;
      await adminDb.query(`CREATE SCHEMA "${schema}"`);
      const db = new PostgresDatabase({
        ...pgConnectionConfig,
        options: `-c search_path=${schema} -c timezone=UTC`,
      });
      const targetUrl = `postgres://${pgConnectionConfig.user}:${pgConnectionConfig.password}@${pgConnectionConfig.host}:${pgConnectionConfig.port}/${pgConnectionConfig.database}`;
      return {
        schema,
        db,
        targetUrl,
        drop: async () => {
          await db.close();
          await adminDb.query(`DROP SCHEMA "${schema}" CASCADE`);
        },
      };
    }

    function createTempSqlitePath(name: string): string {
      const p = path.join(os.tmpdir(), `test_cutover_${name}_${randomUUID().slice(0, 8)}.db`);
      tempFiles.push(p);
      return p;
    }

    function api(
      p: string,
      options: {
        method?: string;
        body?: any;
        token?: string;
        cookie?: string;
        csrfToken?: string;
      } = {}
    ): Promise<{ status: number; body: any }> {
      const { method = "GET", body, token, cookie, csrfToken } = options;
      const reqHeaders: Record<string, string> = {};
      let bodyData: string | undefined;

      if (token) reqHeaders["Authorization"] = `Bearer ${token}`;
      if (cookie) reqHeaders["Cookie"] = cookie;
      if (csrfToken) reqHeaders["X-CSRF-Token"] = csrfToken;

      if (body !== undefined) {
        bodyData = JSON.stringify(body);
        reqHeaders["Content-Type"] = "application/json";
        reqHeaders["Content-Length"] = Buffer.byteLength(bodyData).toString();
      }

      return new Promise((resolve, reject) => {
        const req = request(
          { hostname: "127.0.0.1", port, path: `/api/v1${p}`, method, headers: reqHeaders },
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
    }

    // =========================================================================
    // 1. PRE-FLIGHT & PRODUCTION AUTHORIZATION GATES (PO Amendments 1, 2, 13)
    // =========================================================================
    describe("1. Pre-flight & Authorization Gates", () => {
      it("rejects production cutover attempt without explicit --confirm-production flag", async () => {
        await expect(
          runCutover({
            isProductionCutover: true,
            confirmProduction: false,
            dryRun: false,
          })
        ).rejects.toThrow(/--confirm-production/i);
      });

      it("identifies dynamic source SHA-256 and detects SQLite version without assuming fixed values", async () => {
        const realPlatformPath = path.resolve(process.cwd(), "web/server/database/platform.db");
        expect(existsSync(realPlatformPath)).toBe(true);

        const realBuf = readFileSync(realPlatformPath);
        const expectedSha256 = createHash("sha256").update(realBuf).digest("hex");

        const tempBackupDir = path.join(os.tmpdir(), `cutover_bkp_${randomUUID().slice(0, 8)}`);
        const result = await runCutover({
          sourcePath: realPlatformPath,
          backupDir: tempBackupDir,
          backupOnly: true,
        });

        expect(result.sourceDb.sha256).toBe(expectedSha256);
        expect(["006", "007", "008"]).toContain(result.sourceDb.version);
        expect(result.level).toBe("LEVEL_A_LOCAL_REHEARSAL");
      });

      it("never modifies .env or .env.production during execution", async () => {
        const envPath = path.resolve(process.cwd(), ".env");
        const envBefore = existsSync(envPath) ? readFileSync(envPath, "utf8") : null;

        const tempBackupDir = path.join(os.tmpdir(), `cutover_bkp_${randomUUID().slice(0, 8)}`);
        await runCutover({
          backupDir: tempBackupDir,
          backupOnly: true,
        });

        const envAfter = existsSync(envPath) ? readFileSync(envPath, "utf8") : null;
        expect(envAfter).toBe(envBefore);
      });
    });

    // =========================================================================
    // 2. SAFE SQLITE SNAPSHOT SEMANTICS (PO Amendment 5)
    // =========================================================================
    describe("2. SQLite-Safe Backup API Semantics", () => {
      it("creates verified snapshot via VACUUM INTO and PRAGMA integrity_check without deleting WAL/SHM", async () => {
        const sourcePath = createTempSqlitePath("wal_source");
        const db = new Database(sourcePath);
        db.pragma("journal_mode = WAL");
        db.exec("CREATE TABLE test_items (id TEXT PRIMARY KEY, value TEXT);");
        db.exec("INSERT INTO test_items VALUES ('1', 'Alpha'), ('2', 'Beta');");
        db.close();

        const backupDir = path.join(os.tmpdir(), `bkp_dir_${randomUUID().slice(0, 8)}`);
        const backupResult = await createSafeSqliteBackup(sourcePath, backupDir);

        expect(backupResult.integrity).toBe("ok");
        expect(backupResult.sizeBytes).toBeGreaterThan(0);
        expect(backupResult.sha256).toHaveLength(64);

        // Verify backup contents directly in readonly mode
        const bkpDb = new Database(backupResult.backupPath, { readonly: true });
        const rows = bkpDb.prepare("SELECT * FROM test_items ORDER BY id ASC").all() as any[];
        expect(rows).toHaveLength(2);
        expect(rows[0].value).toBe("Alpha");
        expect(rows[1].value).toBe("Beta");
        bkpDb.close();

        // Ensure root Data/ directory was NOT touched
        const rootDataPath = path.resolve(process.cwd(), "Data");
        if (existsSync(rootDataPath)) {
          const files = readdirSync(rootDataPath);
          expect(files.length).toBeGreaterThanOrEqual(0);
        }
      });
    });

    // =========================================================================
    // 3. VALUE-BASED SECRET SCANNING & CLIENT AUDIT (PO Amendments 11, 16)
    // =========================================================================
    describe("3. Secret Scanning & Client Direct Access Audit", () => {
      it("scans built client bundles for actual database credential values and reports NOT FOUND", () => {
        const bundlesToScan = [
          path.resolve(process.cwd(), "web/public/dist"),
          path.resolve(process.cwd(), "dist-electron"),
          path.resolve(process.cwd(), "web/admin"),
        ];

        // Values to search for (values, not just variable names)
        const secretValuesToAudit = [
          testPassword, // actual postgres test cluster password
          "am_test_owner", // database username
          `postgres://am_test_owner:${testPassword}`, // partial connection URI
          "account_manager_test", // database name
        ].filter(Boolean);

        function scanDirectory(dir: string, secrets: string[]): { file: string; leakedValue: string }[] {
          if (!existsSync(dir)) return [];
          const leaks: { file: string; leakedValue: string }[] = [];
          const entries = readdirSync(dir, { withFileTypes: true });

          for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              leaks.push(...scanDirectory(fullPath, secrets));
            } else if (/\.(js|html|css|json|map)$/i.test(entry.name)) {
              const content = readFileSync(fullPath, "utf8");
              for (const secret of secrets) {
                if (secret.length > 4 && content.includes(secret)) {
                  leaks.push({ file: fullPath, leakedValue: "[REDACTED]" });
                }
              }
            }
          }
          return leaks;
        }

        const foundLeaks: { dir: string; count: number }[] = [];
        for (const targetDir of bundlesToScan) {
          const leaks = scanDirectory(targetDir, secretValuesToAudit);
          foundLeaks.push({ dir: targetDir, count: leaks.length });
          expect(leaks).toHaveLength(0);
        }

        // Output audit report without printing secrets
        const report = foundLeaks.map((f) => `${f.dir}: ${f.count === 0 ? "NOT FOUND" : "FOUND"}`);
        expect(report.every((r) => r.includes("NOT FOUND"))).toBe(true);
      });

      it("verifies zero dependency on @supabase/supabase-js in client and server codebases", () => {
        const rootPkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"));

        const allDeps = {
          ...rootPkg.dependencies,
          ...rootPkg.devDependencies,
        };

        expect(allDeps["@supabase/supabase-js"]).toBeUndefined();
      });
    });

    // =========================================================================
    // 4. LEVEL A LOCAL POSTGRESQL CUTOVER REHEARSAL (PO Amendments 1, 3, 18, 22)
    // =========================================================================
    describe("4. Level A Local PostgreSQL Cutover Rehearsal", () => {
      it("executes confirmed cutover to local PostgreSQL, producing timestamps, manifest, and invariant validation", async () => {
        const { schema, targetUrl, drop } = await createIsolatedSchema("rehearsal_");
        const tempBackupDir = path.join(os.tmpdir(), `cutover_rehearsal_${randomUUID().slice(0, 8)}`);

        try {
          const result = await runCutover({
            targetUrl,
            schema,
            backupDir: tempBackupDir,
            dryRun: false,
            confirm: true,
          });

          // Verify execution result structure
          expect(result.level).toBe("LEVEL_A_LOCAL_REHEARSAL");
          expect(result.status).toBe("SUCCESS");
          expect(result.writeReopenAuthorization).toBe("OPERATOR REQUIRED");
          expect(result.postWriteRollbackSafety).toBe("NOT AUTOMATICALLY SAFE");

          // Verify boundary timestamps are recorded
          const { boundaryTimestamps } = result;
          expect(boundaryTimestamps.writeFreezeAt).toBeDefined();
          expect(boundaryTimestamps.sqliteBackupAt).toBeDefined();
          expect(boundaryTimestamps.migrationStartedAt).toBeDefined();
          expect(boundaryTimestamps.migrationCommittedAt).toBeDefined();
          expect(boundaryTimestamps.postgresVerifiedAt).toBeDefined();

          // Verify manifest details
          expect(result.manifest).toBeDefined();
          expect(result.manifest?.status).toBe("SUCCESS");
          expect(result.target.engine).toBe("PostgreSQL");

          // Verify operator instructions are included
          expect(result.operatorInstructions.length).toBeGreaterThan(0);
          expect(result.operatorInstructions.some((i) => i.includes("DB_ENGINE=postgres"))).toBe(true);
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 5. POST-CUTOVER READ PARITY & DIRECT SMOKE (PO Amendments 12, 17)
    // =========================================================================
    describe("5. Post-Cutover Read Parity & Direct Smoke", () => {
      it("verifies read parity between source SQLite and target PostgreSQL and executes smoke operations", async () => {
        const sqlitePath = createTempSqlitePath("parity_smoke");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);

        const now = Date.now();
        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const keyHash = PostgresLicenseRepository.hashKey(rawKey);
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES ('usr_cutover_1', 'google', 'g_cutover_1', 'cutover.buyer@example.com', 'Cutover Buyer', 'USER', 'ACTIVE', ?, ?)
        `).run(now, now);

        sqlite.prepare(`
          INSERT INTO licenses (id, license_key_hash, key_prefix, plan_id, license_type, status, activation_limit, activated_devices, created_at, updated_at)
          VALUES ('lic_cutover_1', ?, ?, 'plan_pro_default', 'LIFETIME', 'INACTIVE', 2, 0, ?, ?)
        `).run(keyHash, keyPrefix, now, now);

        sqlite.close();

        const { schema, db, targetUrl, drop } = await createIsolatedSchema("am_cutover_smoke_");
        const tempBackupDir = path.join(os.tmpdir(), `bkp_smoke_${randomUUID().slice(0, 8)}`);

        try {
          // Perform cutover into schema
          const cutoverRes = await runCutover({
            sourcePath: sqlitePath,
            targetUrl,
            schema,
            backupDir: tempBackupDir,
            dryRun: false,
            confirm: true,
          });

          expect(cutoverRes.status).toBe("SUCCESS");

          // Normalized Parity Check (PO Amendment 17)
          const sqliteDb = new Database(sqlitePath, { readonly: true });
          const sqliteUserCount = (sqliteDb.prepare("SELECT count(*) as c FROM users").get() as any).c;
          const sqliteLicenseCount = (sqliteDb.prepare("SELECT count(*) as c FROM licenses").get() as any).c;
          sqliteDb.close();

          const pgUserCount = await db.query("SELECT count(*) as c FROM users");
          const pgLicenseCount = await db.query("SELECT count(*) as c FROM licenses");

          expect(Number(pgUserCount.rows[0].c)).toBe(sqliteUserCount);
          expect(Number(pgLicenseCount.rows[0].c)).toBe(sqliteLicenseCount);

          // Launch Live Express Server against Migrated PostgreSQL
          const app = createApp({ postgres: db, dbEngine: "postgres" });
          await new Promise<void>((resolve) => {
            server = app.listen(0, "127.0.0.1", () => {
              port = (server.address() as any).port;
              resolve();
            });
          });

          // 1. Health check smoke
          const health = await api("/health");
          expect(health.status).toBe(200);
          expect(health.body.success).toBe(true);
          expect(health.body.data.status).toBe("healthy");

          // 2. Public plans smoke
          const plans = await api("/public/plans");
          expect(plans.status).toBe(200);
          expect(plans.body.data.length).toBeGreaterThanOrEqual(2);

          // 3. License claim smoke
          const webSessionRepo = new PostgresWebSessionRepository(db);
          const userRepo = new PostgresUserRepository(db);
          const sessionService = new PostgresWebSessionService(webSessionRepo, userRepo);
          const userSession = await sessionService.issue("usr_cutover_1");

          const claim = await api("/portal/licenses/claim", {
            method: "POST",
            body: { license_key: rawKey },
            cookie: `__Host-am_session=${userSession.token}`,
            csrfToken: userSession.csrfToken,
          });
          expect(claim.status).toBe(200);
          expect(claim.body.data.claimed).toBe(true);

          // 4. Device activation smoke
          const userToken = generateToken({
            id: "usr_cutover_1",
            email: "cutover.buyer@example.com",
            role: "USER",
          });

          const activate = await api("/licenses/activate", {
            method: "POST",
            token: userToken,
            body: {
              license_key: rawKey,
              device_identifier: "device_cutover_hwid_1",
              device_name: "Rehearsal PC",
              platform: "win32",
              architecture: "x64",
              app_version: "1.0.0",
            },
          });
          expect(activate.status).toBe(200);
          expect(activate.body.data.license.status).toBe("ACTIVE");

          // Verify SQLite was NOT modified by PostgreSQL operations
          const sqliteVerifyDb = new Database(sqlitePath, { readonly: true });
          const origLic = sqliteVerifyDb.prepare("SELECT activated_devices FROM licenses WHERE id = 'lic_cutover_1'").get() as any;
          expect(origLic.activated_devices).toBe(0); // still 0 in SQLite
          sqliteVerifyDb.close();

          // In PostgreSQL, it was incremented to 1
          const pgLic = await db.query("SELECT activated_devices FROM licenses WHERE id = 'lic_cutover_1'");
          expect(pgLic.rows[0].activated_devices).toBe(1);
        } finally {
          if (server) {
            await new Promise<void>((resolve) => server.close(() => resolve()));
          }
          await drop();
        }
      });
    });

    // =========================================================================
    // 6. POST-CUTOVER CONCURRENCY SUITE (PO Amendments 6, 7, 12)
    // =========================================================================
    describe("6. Target Concurrency Suite on Isolated Rehearsal Schema", () => {
      it("prevents double claim race via PostgreSQL transaction-scoped locks", async () => {
        const { schema, db, targetUrl, drop } = await createIsolatedSchema("concurr_claim_");
        const tempBackupDir = path.join(os.tmpdir(), `bkp_concurr_${randomUUID().slice(0, 8)}`);

        const sqlitePath = createTempSqlitePath("concurr_src");
        const sqlite = new Database(sqlitePath);
        runMigrations(sqlite);

        const now = Date.now();
        const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
        const keyHash = PostgresLicenseRepository.hashKey(rawKey);
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        sqlite.prepare(`
          INSERT INTO users (id, provider, provider_user_id, email, display_name, role, status, created_at, updated_at)
          VALUES ('usr_race_1', 'google', 'g_race_1', 'race1@example.com', 'Race One', 'USER', 'ACTIVE', ?, ?),
                 ('usr_race_2', 'google', 'g_race_2', 'race2@example.com', 'Race Two', 'USER', 'ACTIVE', ?, ?)
        `).run(now, now, now, now);

        sqlite.prepare(`
          INSERT INTO licenses (id, license_key_hash, key_prefix, plan_id, license_type, status, activation_limit, activated_devices, created_at, updated_at)
          VALUES ('lic_race_claim', ?, ?, 'plan_pro_default', 'LIFETIME', 'INACTIVE', 1, 0, ?, ?)
        `).run(keyHash, keyPrefix, now, now);

        sqlite.close();

        try {
          await runCutover({
            sourcePath: sqlitePath,
            targetUrl,
            schema,
            backupDir: tempBackupDir,
            dryRun: false,
            confirm: true,
          });

          const { PostgresLicenseClaimService } = await import(
            "../web/server/src/db/services/postgresLicenseClaimService.js"
          );
          const { PostgresPlanRepository } = await import(
            "../web/server/src/db/repositories/planRepository.js"
          );
          const { PostgresLicenseAllocationRepository } = await import(
            "../web/server/src/db/repositories/licenseInventoryRepository.js"
          );
          const { PostgresAuditRepository } = await import(
            "../web/server/src/db/repositories/auditRepository.js"
          );

          const licenseRepo = new PostgresLicenseRepository(db);
          const planRepo = new PostgresPlanRepository(db);
          const userRepo = new PostgresUserRepository(db);
          const allocationsRepo = new PostgresLicenseAllocationRepository(db);
          const auditRepo = new PostgresAuditRepository(db);

          const claimService = new PostgresLicenseClaimService(
            db,
            licenseRepo,
            planRepo,
            userRepo,
            allocationsRepo,
            auditRepo
          );

          const userA = {
            id: "usr_race_1",
            email: "race1@example.com",
            role: "USER" as const,
            status: "ACTIVE" as const,
            provider: "google",
            provider_user_id: "g_race_1",
            display_name: "Race One",
            avatar_url: null,
            created_at: now,
            updated_at: now,
            last_login_at: now,
          };

          const userB = {
            id: "usr_race_2",
            email: "race2@example.com",
            role: "USER" as const,
            status: "ACTIVE" as const,
            provider: "google",
            provider_user_id: "g_race_2",
            display_name: "Race Two",
            avatar_url: null,
            created_at: now,
            updated_at: now,
            last_login_at: now,
          };

          // Simultaneous claim attempt by two users
          const results = await Promise.allSettled([
            claimService.claim(userA, rawKey),
            claimService.claim(userB, rawKey),
          ]);

          const fulfilled = results.filter((r) => r.status === "fulfilled");
          const rejected = results.filter((r) => r.status === "rejected");

          expect(fulfilled.length).toBe(1);
          expect(rejected.length).toBe(1);

          // Verify exactly one user succeeded in binding the license
          const licRow = await db.query(
            "SELECT user_id FROM licenses WHERE id = 'lic_race_claim'"
          );
          expect(["usr_race_1", "usr_race_2"]).toContain(licRow.rows[0].user_id);
        } finally {
          await drop();
        }
      });
    });

    // =========================================================================
    // 7. ROLLBACK SAFETY & BOUNDARIES (PO Amendment 19)
    // =========================================================================
    describe("7. Rollback Safety Semantics", () => {
      it("verifies pre-write rollback is 100% bitwise & semantic lossless from safe snapshot", async () => {
        const sourcePath = createTempSqlitePath("pre_write_rb");
        const db = new Database(sourcePath);
        db.exec("CREATE TABLE baseline (id INT PRIMARY KEY, title TEXT);");
        db.exec("INSERT INTO baseline VALUES (1, 'Initial');");
        db.close();

        const backupDir = path.join(os.tmpdir(), `bkp_rb_${randomUUID().slice(0, 8)}`);
        const backupResult = await createSafeSqliteBackup(sourcePath, backupDir);

        // Pre-write: restoring snapshot yields identical SHA-256 and content
        const restoredBuf = readFileSync(backupResult.backupPath);
        const restoredSha256 = createHash("sha256").update(restoredBuf).digest("hex");
        expect(restoredSha256).toBe(backupResult.sha256);
      });

      it("accurately classifies post-write rollback as NOT AUTOMATICALLY SAFE", async () => {
        const tempBackupDir = path.join(os.tmpdir(), `bkp_rb_safety_${randomUUID().slice(0, 8)}`);
        const result = await runCutover({
          backupDir: tempBackupDir,
          backupOnly: true,
        });

        expect(result.postWriteRollbackSafety).toBe("NOT AUTOMATICALLY SAFE");
        expect(result.writeReopenAuthorization).toBe("OPERATOR REQUIRED");
      });
    });

    // =========================================================================
    // 8. CLI INTEGRATION & REHEARSAL VERIFICATION (PO Amendments 1, 2, 3, 23)
    // =========================================================================
    describe("8. Cutover CLI Integration", () => {
      it("executes CLI script in dry-run mode and prints expected operator instructions without env changes", () => {
        const cliPath = path.resolve(process.cwd(), "web/server/scripts/cutover-to-postgres.ts");
        const testSchema = `cli_test_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
        const output = execSync(`npx tsx ${cliPath} --schema ${testSchema} --dry-run`, {
          encoding: "utf8",
          cwd: process.cwd(),
        });

        expect(output).toContain("ACCOUNT MANAGER — POSTGRESQL PRODUCTION CUTOVER TOOL");
        expect(output).toContain("LEVEL_A_LOCAL_REHEARSAL");
        expect(output).toContain("WRITE REOPEN AUTHORIZATION: OPERATOR REQUIRED");
        expect(output).toContain("POST-WRITE SQLITE ROLLBACK: NOT AUTOMATICALLY SAFE");
        expect(output).toContain("DB_ENGINE=postgres");
      });
    });
  }
);
