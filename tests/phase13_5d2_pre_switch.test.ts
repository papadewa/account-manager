import { beforeAll, afterAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { request, type Server } from "node:http";
import path from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { PostgresDatabase, postgresConfig } from "../web/server/src/db/postgres.js";
import { createApp } from "../web/server/src/app.js";

// Operator-only diagnostics: never activate merely because a production URL is present.
const shouldRun = process.env.RUN_PRODUCTION_READ_DIAGNOSTICS === "1" && Boolean(process.env.DATABASE_URL);

describe.skipIf(!shouldRun)("Phase 13.5D.2 — Pre-Switch Read Parity & Invariant Audit", () => {
  let sqlite: Database.Database;
  let postgres: PostgresDatabase;
  let server: Server | undefined;
  let port = 0;

  function api(p: string, options: { method?: string; body?: any; token?: string } = {}): Promise<{ status: number; body: any }> {
    const { method = "GET", body, token } = options;
    const reqHeaders: Record<string, string> = {};
    let bodyData: string | undefined;

    if (token) reqHeaders["Authorization"] = `Bearer ${token}`;
    if (body !== undefined) {
      bodyData = JSON.stringify(body);
      reqHeaders["Content-Type"] = "application/json";
      reqHeaders["Content-Length"] = Buffer.byteLength(bodyData).toString();
    }

    return new Promise((resolve, reject) => {
      const req = request({ hostname: "127.0.0.1", port, path: `/api/v1${p}`, method, headers: reqHeaders }, (res) => {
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
      });
      req.on("error", reject);
      if (bodyData) req.write(bodyData);
      req.end();
    });
  }

  beforeAll(async () => {
    const sqlitePath = path.resolve("web/server/database/platform.db");
    sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });

    const pgConfig = postgresConfig(process.env);
    postgres = new PostgresDatabase(pgConfig);
    await postgres.ready();

    const app = createApp({ postgres, dbEngine: "postgres" });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        port = (server?.address() as any).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (postgres) await postgres.close();
    if (sqlite) sqlite.close();
  });

  // =========================================================================
  // 1. EXACT ROW COUNT PARITY (Amendment 3)
  // =========================================================================
  it("verifies row count parity: users=1, licenses=1, historical audit_logs=7", async () => {
    const userRes = await postgres.query("SELECT count(*) as c FROM users");
    expect(Number(userRes.rows[0].c)).toBe(1);

    const licRes = await postgres.query("SELECT count(*) as c FROM licenses");
    expect(Number(licRes.rows[0].c)).toBe(1);

    // Amendment 3: Exactly 7 historical audit logs preserved
    const auditRes = await postgres.query("SELECT count(*) as c FROM audit_logs");
    expect(Number(auditRes.rows[0].c)).toBe(7);

    const planRes = await postgres.query("SELECT count(*) as c FROM plans");
    expect(Number(planRes.rows[0].c)).toBe(2);

    const channelRes = await postgres.query("SELECT count(*) as c FROM sales_channels");
    expect(Number(channelRes.rows[0].c)).toBe(1);

    const commerceRes = await postgres.query("SELECT count(*) as c FROM commerce_settings");
    expect(Number(commerceRes.rows[0].c)).toBe(1);

    const devRes = await postgres.query("SELECT count(*) as c FROM devices");
    expect(Number(devRes.rows[0].c)).toBe(0);

    const sessRes = await postgres.query("SELECT count(*) as c FROM web_sessions");
    expect(Number(sessRes.rows[0].c)).toBe(0);
  });

  // =========================================================================
  // 2. PRIMARY KEY & CRYPTOGRAPHIC HASH PARITY (Amendment 15 & 16)
  // =========================================================================
  it("verifies primary keys and cryptographic license hashes match SQLite source verbatim", async () => {
    const srcUser = sqlite.prepare("SELECT * FROM users LIMIT 1").get() as any;
    const tgtUserRes = await postgres.query("SELECT * FROM users WHERE id = $1", [srcUser.id]);
    expect(tgtUserRes.rows.length).toBe(1);
    const tgtUser = tgtUserRes.rows[0];
    expect(tgtUser.email).toBe(srcUser.email);
    expect(tgtUser.role).toBe(srcUser.role);
    expect(tgtUser.status).toBe(srcUser.status);

    const srcLic = sqlite.prepare("SELECT * FROM licenses LIMIT 1").get() as any;
    const tgtLicRes = await postgres.query("SELECT * FROM licenses WHERE id = $1", [srcLic.id]);
    expect(tgtLicRes.rows.length).toBe(1);
    const tgtLic = tgtLicRes.rows[0];
    expect(tgtLic.license_key_hash).toBe(srcLic.license_key_hash);
    expect(tgtLic.key_prefix).toBe(srcLic.key_prefix);
    expect(tgtLic.license_type).toBe(srcLic.license_type);
    expect(tgtLic.status).toBe(srcLic.status);
    expect(tgtLic.user_id).toBe(srcLic.user_id);
    expect(tgtLic.activation_limit).toBe(srcLic.activation_limit);

    // Timestamps
    const srcCreatedEpoch = new Date(srcLic.created_at).getTime();
    const tgtCreatedEpoch = new Date(tgtLic.created_at).getTime();
    expect(tgtCreatedEpoch).toBe(srcCreatedEpoch);
  });

  // =========================================================================
  // 3. AUDIT LOG PARITY (Amendment 3)
  // =========================================================================
  it("verifies historical audit log IDs, actions, and metadata match SQLite source verbatim", async () => {
    const srcLogs = sqlite.prepare("SELECT * FROM audit_logs ORDER BY created_at ASC, id ASC").all() as any[];
    const tgtLogsRes = await postgres.query("SELECT * FROM audit_logs ORDER BY created_at ASC, id ASC");
    expect(tgtLogsRes.rows.length).toBe(srcLogs.length);

    for (let i = 0; i < srcLogs.length; i++) {
      const s = srcLogs[i];
      const t = tgtLogsRes.rows[i];
      expect(t.id).toBe(s.id);
      expect(t.admin_user_id).toBe(s.admin_user_id);
      expect(t.action).toBe(s.action);
      expect(t.target_type).toBe(s.target_type);
      expect(t.target_id).toBe(s.target_id);
      expect(t.metadata).toBe(s.metadata);
    }
  });

  // =========================================================================
  // 4. FOUNDER PARITY (Amendment 10)
  // =========================================================================
  it("verifies version-aware founder parity: founder_revision=0, closed_at=null", async () => {
    const csRes = await postgres.query("SELECT * FROM commerce_settings WHERE id = 'default_settings'");
    expect(csRes.rows.length).toBe(1);
    const cs = csRes.rows[0];
    expect(cs.founder_revision).toBe(0);
    expect(cs.founder_purchase_count).toBe(0);
    expect(cs.founder_purchase_limit).toBe(100);
    expect(cs.founder_enabled).toBe(true);
    expect(cs.founder_closed_at).toBeNull();
  });

  // =========================================================================
  // 5. DATABASE INVARIANTS (Amendment 30)
  // =========================================================================
  it("verifies strict database invariants on Supabase target", async () => {
    // A: Zero broken foreign keys
    const brokenFkRes = await postgres.query(`
      SELECT l.id FROM licenses l
      LEFT JOIN users u ON u.id = l.user_id
      WHERE l.user_id IS NOT NULL AND u.id IS NULL
    `);
    expect(brokenFkRes.rows.length).toBe(0);

    // B: Zero duplicate license hashes
    const dupHashRes = await postgres.query(`
      SELECT license_key_hash, count(*) FROM licenses
      GROUP BY license_key_hash HAVING count(*) > 1
    `);
    expect(dupHashRes.rows.length).toBe(0);

    // C: Lifetime license has expires_at NULL
    const lifetimeExpiry = await postgres.query(`
      SELECT id FROM licenses WHERE license_type = 'LIFETIME' AND expires_at IS NOT NULL
    `);
    expect(lifetimeExpiry.rows.length).toBe(0);

    // D: Zero duplicate allocations
    const dupAlloc = await postgres.query(`
      SELECT license_id, count(*) FROM license_allocations
      GROUP BY license_id HAVING count(*) > 1
    `);
    expect(dupAlloc.rows.length).toBe(0);
  });

  // =========================================================================
  // 6. READ-ONLY API PRE-SWITCH SMOKE (Amendment 5)
  // =========================================================================
  it("GET /api/v1/health returns healthy status", async () => {
    const res = await api("/health");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("healthy");
    expect(res.body.data.version).toBe("1.1.0");
  });

  it("GET /api/v1/public/plans returns bootstrapped public plans", async () => {
    const res = await api("/public/plans");
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(2);
    const codes = res.body.data.map((p: any) => p.code);
    expect(codes).toContain("FREE");
    expect(codes).toContain("PRO");
  });
});
