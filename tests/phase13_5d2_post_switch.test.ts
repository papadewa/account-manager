import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, ChildProcess } from "node:child_process";
import { PostgresDatabase, postgresConfig } from "../web/server/src/db/postgres.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";

// Phase 14A: credential literal removed. Rotate the exposed database password.
const DATABASE_URL = process.env.DATABASE_URL || "";
const DATABASE_SSL = process.env.DATABASE_SSL || "true";
const DATABASE_SSL_REJECT_UNAUTHORIZED = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED || "false";

// Quarantined: this legacy suite writes to the default customer schema and boots
// cloud-backed development auth. Replace with isolated-schema tests before enabling.
describe.skip("Phase 13.5D.2 — Post-Switch Server Startup & Synthetic Write Smoke", () => {
  let postgres: PostgresDatabase;
  let userRepo: PostgresUserRepository;

  beforeAll(() => {
    const config = postgresConfig({
      DATABASE_URL,
      DATABASE_SSL,
      DATABASE_SSL_REJECT_UNAUTHORIZED,
      DATABASE_POOL_MAX: "5",
    });
    postgres = new PostgresDatabase(config);
    userRepo = new PostgresUserRepository(postgres);
  });

  afterAll(async () => {
    if (postgres) {
      await postgres.close();
    }
  });

  // =========================================================================
  // 1. PRODUCTION SERVER ENTRYPOINT STARTUP VERIFICATION (Amendment 8)
  // =========================================================================
  it("boots production server entrypoint against Supabase with DB_ENGINE=postgres", async () => {
    const testPort = "4005";
    let serverProcess: ChildProcess | null = null;
    let output = "";

    try {
      const bootPromise = new Promise<void>((resolve, reject) => {
        serverProcess = spawn(
          "npx",
          ["tsx", "web/server/src/server.ts"],
          {
            env: {
              ...process.env,
              PORT: testPort,
              NODE_ENV: "development",
              DB_ENGINE: "postgres",
              DATABASE_URL,
              DATABASE_SSL,
              DATABASE_SSL_REJECT_UNAUTHORIZED,
              DATABASE_POOL_MAX: "5",
            },
            shell: true,
          }
        );

        const timeout = setTimeout(() => {
          reject(new Error(`Server startup timed out after 30s. Output: ${output}`));
        }, 30000);

        serverProcess.stdout?.on("data", (data) => {
          const str = data.toString();
          output += str;
          if (str.includes("Account Manager Platform API (postgres) listening")) {
            clearTimeout(timeout);
            resolve();
          }
        });

        serverProcess.stderr?.on("data", (data) => {
          const str = data.toString();
          output += str;
        });

        serverProcess.on("error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });

        serverProcess.on("exit", (code) => {
          if (code !== null && code !== 0) {
            clearTimeout(timeout);
            reject(new Error(`Server process exited with code ${code}. Output: ${output}`));
          }
        });
      });

      await bootPromise;

      // Verify health endpoint
      const res = await fetch(`http://localhost:${testPort}/api/v1/health`);
      expect(res.status).toBe(200);
      const json = await res.json() as any;
      expect(json.success).toBe(true);
      expect(json.data.status).toBe("healthy");
      expect(json.data.version).toBe("1.1.0");
    } finally {
      if (serverProcess) {
        (serverProcess as ChildProcess).kill("SIGTERM");
      }
    }
  }, 45000);

  // =========================================================================
  // 2. SINGLE SYNTHETIC WRITE POST-CUTOVER SMOKE (Amendment 6 & 7)
  // =========================================================================
  it("executes single operator-approved synthetic write and clean lifecycle cleanup", async () => {
    // Verify pre-write state
    const preUsers = await postgres.query("SELECT count(*)::int as cnt FROM users");
    expect(preUsers.rows[0].cnt).toBe(1);

    // Record write timestamp
    const writeTimestamp = new Date().toISOString();
    const smokeEmail = `cutover_smoke_${Date.now()}@internal.smoke`;
    const smokeUserId = `usr_smoke_${Date.now().toString(36)}`;

    // 1. Perform single synthetic write
    const createdUser = await userRepo.create({
      id: smokeUserId,
      provider: "google",
      provider_user_id: `smoke_google_${Date.now()}`,
      email: smokeEmail,
      display_name: "Cutover Smoke Test User",
      avatar_url: null,
      role: "USER" as any,
      status: "ACTIVE" as any,
      last_login_at: Date.now(),
    });

    expect(createdUser.id).toBe(smokeUserId);
    expect(createdUser.email).toBe(smokeEmail);

    // Verify written to database
    const midUsers = await postgres.query("SELECT count(*)::int as cnt FROM users");
    expect(midUsers.rows[0].cnt).toBe(2);

    // 2. Clean up synthetic record according to application lifecycle
    await postgres.query("DELETE FROM users WHERE id = $1", [smokeUserId]);

    // Verify cleaned up
    const postUsers = await postgres.query("SELECT count(*)::int as cnt FROM users");
    expect(postUsers.rows[0].cnt).toBe(1);

    const remainingUser = await postgres.query("SELECT id, email FROM users");
    expect(remainingUser.rows.length).toBe(1);
    expect(remainingUser.rows[0].email).toBe("frootb64@gmail.com");
    console.log(`[Phase 13.5D.2] Authoritative Production User: id=${remainingUser.rows[0].id}, email=${remainingUser.rows[0].email}`);

    console.log(`[Phase 13.5D.2] FIRST_POSTGRES_PRODUCTION_WRITE_AT: ${writeTimestamp}`);
    console.log(`[Phase 13.5D.2] POST_CUTOVER_WRITES_OCCURRED: YES`);
    console.log(`[Phase 13.5D.2] SYNTHETIC_RECORD_CLEANED: YES (${smokeUserId})`);
    console.log(`[Phase 13.5D.2] POST-WRITE SQLITE ROLLBACK: NOT AUTOMATICALLY SAFE`);
  });

  // =========================================================================
  // 3. FOUNDER SETTINGS & INVARIANTS PARITY (Amendment 10 & 11)
  // =========================================================================
  it("preserves unconsumed founder status (founder_revision = 0) and provider schemas", async () => {
    const founder = await postgres.query("SELECT founder_revision, founder_purchase_limit, founder_purchase_count, founder_enabled, founder_closed_at FROM commerce_settings WHERE id = 'default_settings'");
    expect(founder.rows.length).toBe(1);
    expect(founder.rows[0].founder_revision).toBe(0);
    expect(founder.rows[0].founder_purchase_limit).toBe(100);
    expect(founder.rows[0].founder_purchase_count).toBe(0);
    expect(founder.rows[0].founder_enabled).toBe(true);
    expect(founder.rows[0].founder_closed_at).toBeNull();

    const providerSchemas = await postgres.query(`
      SELECT schema_name FROM information_schema.schemata 
      WHERE schema_name IN ('auth', 'storage', 'graphql', 'realtime', 'vault')
    `);
    expect(providerSchemas.rows.length).toBeGreaterThanOrEqual(1);
  });
});
