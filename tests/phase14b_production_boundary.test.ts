import { afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../web/server/src/app.js";
import {
  assertProductionSecurityConfig,
  getTrustProxySetting,
  validateRuntimeDatabaseConfig,
} from "../web/server/src/config/security.js";
import { postgresConfig } from "../web/server/src/db/postgres.js";

const managedEnvironment = [
  "NODE_ENV", "PUBLIC_ORIGIN", "CORS_ORIGIN", "TRUST_PROXY",
  "JWT_SECRET", "WEB_SESSION_SECRET", "GOOGLE_WEB_CLIENT_ID",
  "GOOGLE_WEB_CLIENT_SECRET", "GOOGLE_WEB_REDIRECT_URI",
  "RATE_LIMIT_MAX_REQUESTS", "RATE_LIMIT_WINDOW_MS", "READINESS_TIMEOUT_MS",
] as const;
const originalEnvironment = Object.fromEntries(managedEnvironment.map(key => [key, process.env[key]]));

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of managedEnvironment) {
    const value = originalEnvironment[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

function configureProduction(): void {
  process.env.NODE_ENV = "production";
  process.env.PUBLIC_ORIGIN = "https://account-manager.test";
  process.env.CORS_ORIGIN = "https://account-manager.test";
  process.env.TRUST_PROXY = "loopback";
  process.env.JWT_SECRET = "phase14b-production-jwt-secret-with-32-characters";
  process.env.WEB_SESSION_SECRET = "phase14b-production-web-session-secret-with-32-characters";
  process.env.GOOGLE_WEB_CLIENT_ID = "phase14b.apps.googleusercontent.com";
  process.env.GOOGLE_WEB_CLIENT_SECRET = "phase14b-google-web-secret";
  process.env.GOOGLE_WEB_REDIRECT_URI = "https://account-manager.test/api/v1/web-auth/google/callback";
}

async function listen(app: ReturnType<typeof createApp> | express.Express): Promise<{ server: Server; origin: string }> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind.");
  // WHATWG fetch blocks a small legacy-port list even on loopback.
  if (new Set([6000, 6665, 6666, 6667, 6668, 6669, 6697, 10080]).has(address.port)) {
    await close(server);
    return listen(app);
  }
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server): Promise<void> {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

describe("Phase 14B production network and authentication boundary", () => {
  it("requires same-origin CORS and an explicit address-based production proxy boundary", () => {
    configureProduction();
    expect(() => assertProductionSecurityConfig()).not.toThrow();
    expect(getTrustProxySetting()).toBe("loopback");

    delete process.env.TRUST_PROXY;
    expect(() => assertProductionSecurityConfig()).toThrow(/TRUST_PROXY/);
    for (const unsafe of ["true", "1", "0.0.0.0/0", "::/0"]) {
      process.env.TRUST_PROXY = unsafe;
      expect(() => assertProductionSecurityConfig()).toThrow(/TRUST_PROXY|unsafe/i);
    }

    process.env.TRUST_PROXY = "loopback";
    process.env.CORS_ORIGIN = "https://other.test";
    expect(() => assertProductionSecurityConfig()).toThrow(/only PUBLIC_ORIGIN/);
  });

  it("fails production PostgreSQL closed unless certificate verification is enabled", () => {
    const base = {
      NODE_ENV: "production",
      DB_ENGINE: "postgres",
      DB_SCOPE: "production",
      DATABASE_URL: "postgresql://synthetic:synthetic@db.test.invalid/app",
      DATABASE_SSL: "true",
    };
    expect(() => validateRuntimeDatabaseConfig(base)).toThrow(/REJECT_UNAUTHORIZED/);
    expect(() => validateRuntimeDatabaseConfig({ ...base, DATABASE_SSL_REJECT_UNAUTHORIZED: "false" })).toThrow(/must be true/);
    expect(validateRuntimeDatabaseConfig({ ...base, DATABASE_SSL_REJECT_UNAUTHORIZED: "true" })).toBe("postgres");
    expect(() => postgresConfig({ ...base, DATABASE_SSL_REJECT_UNAUTHORIZED: "false" })).toThrow(/certificate verification/);
    const config = postgresConfig({ ...base, DATABASE_SSL_REJECT_UNAUTHORIZED: "true" });
    expect((config.ssl as { rejectUnauthorized: boolean }).rejectUnauthorized).toBe(true);
  });

  it("loads only a bounded PEM CA file and keeps it server-side", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "am-phase14b-ca-"));
    try {
      const caFile = path.join(directory, "database-ca.pem");
      writeFileSync(caFile, "-----BEGIN CERTIFICATE-----\nsynthetic-test-ca\n-----END CERTIFICATE-----\n", "utf8");
      const config = postgresConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://synthetic:synthetic@db.test.invalid/app",
        DATABASE_SSL: "true",
        DATABASE_SSL_REJECT_UNAUTHORIZED: "true",
        DATABASE_CA_FILE: caFile,
      });
      expect((config.ssl as { ca: string }).ca).toContain("BEGIN CERTIFICATE");
      expect(() => postgresConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://synthetic:synthetic@db.test.invalid/app",
        DATABASE_SSL: "true",
        DATABASE_SSL_REJECT_UNAUTHORIZED: "true",
        DATABASE_CA_FILE: "relative-ca.pem",
      })).toThrow(/absolute server-side path/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("serves Admin with nonce-based script CSP, no inline handlers, and no-store", async () => {
    configureProduction();
    const db = new Database(":memory:");
    const { server, origin } = await listen(createApp({ db }));
    try {
      const response = await fetch(`${origin}/admin`);
      const html = await response.text();
      const csp = response.headers.get("content-security-policy") || "";
      const nonce = csp.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(nonce).toBeTruthy();
      expect(html).toContain(`<script nonce="${nonce}">`);
      expect(csp).toContain("script-src-attr 'none'");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(html).not.toMatch(/\son[a-z]+=/i);
    } finally {
      await close(server);
      db.close();
    }
  });

  it("denies unknown and null CORS origins while accepting the canonical origin", async () => {
    configureProduction();
    const db = new Database(":memory:");
    const { server, origin } = await listen(createApp({ db }));
    try {
      const allowed = await fetch(`${origin}/api/v1/health`, { headers: { Origin: "https://account-manager.test" } });
      expect(allowed.headers.get("access-control-allow-origin")).toBe("https://account-manager.test");
      for (const suppliedOrigin of ["https://evil.test", "null"]) {
        const denied = await fetch(`${origin}/api/v1/health`, { headers: { Origin: suppliedOrigin } });
        expect(denied.status).toBe(403);
      }
    } finally {
      await close(server);
      db.close();
    }
  });

  it("ignores spoofed X-Forwarded-For without trust and honors it only from loopback proxy", async () => {
    process.env.NODE_ENV = "test";
    process.env.RATE_LIMIT_MAX_REQUESTS = "1";
    process.env.RATE_LIMIT_WINDOW_MS = "60000";

    process.env.TRUST_PROXY = "false";
    let db = new Database(":memory:");
    let listening = await listen(createApp({ db }));
    try {
      expect((await fetch(`${listening.origin}/api/v1/health`, { headers: { "X-Forwarded-For": "198.51.100.1" } })).status).toBe(200);
      expect((await fetch(`${listening.origin}/api/v1/health`, { headers: { "X-Forwarded-For": "198.51.100.2" } })).status).toBe(429);
    } finally {
      await close(listening.server);
      db.close();
    }

    process.env.TRUST_PROXY = "loopback";
    db = new Database(":memory:");
    listening = await listen(createApp({ db }));
    try {
      expect((await fetch(`${listening.origin}/api/v1/health`, { headers: { "X-Forwarded-For": "198.51.100.1" } })).status).toBe(200);
      expect((await fetch(`${listening.origin}/api/v1/health`, { headers: { "X-Forwarded-For": "198.51.100.2" } })).status).toBe(200);
      expect((await fetch(`${listening.origin}/api/v1/health`, { headers: { "X-Forwarded-For": "198.51.100.1" } })).status).toBe(429);
    } finally {
      await close(listening.server);
      db.close();
    }
  });

  it("derives secure scheme and client IP only through the configured proxy", async () => {
    process.env.NODE_ENV = "production";
    process.env.TRUST_PROXY = "loopback";
    const probe = express();
    probe.set("trust proxy", getTrustProxySetting());
    probe.get("/", (req, res) => res.json({ secure: req.secure, ip: req.ip }));
    const { server, origin } = await listen(probe);
    try {
      const response = await fetch(origin, { headers: {
        "X-Forwarded-Proto": "https",
        "X-Forwarded-For": "198.51.100.25",
      } });
      expect(await response.json()).toEqual({ secure: true, ip: "198.51.100.25" });
    } finally {
      await close(server);
    }
  });

  it("separates liveness from bounded readiness and redacts readiness failures", async () => {
    process.env.NODE_ENV = "test";
    process.env.TRUST_PROXY = "false";
    const ready = vi.fn().mockResolvedValue(undefined);
    const fake = { ready } as any;
    let listening = await listen(createApp({ postgres: fake, dbEngine: "postgres" }));
    try {
      const live = await (await fetch(`${listening.origin}/api/v1/health`)).json() as any;
      expect(live.data).toMatchObject({ status: "healthy", check: "liveness" });
      expect(live.data.database).toBeUndefined();
      const response = await fetch(`${listening.origin}/api/v1/health/ready`);
      expect(response.status).toBe(200);
      expect((await response.json() as any).data).toMatchObject({ status: "ready", database: "ready" });
      expect(ready).toHaveBeenCalledWith(3000);
    } finally {
      await close(listening.server);
    }

    fake.ready = vi.fn().mockRejectedValue(new Error("secret-db-host relation users"));
    listening = await listen(createApp({ postgres: fake, dbEngine: "postgres" }));
    try {
      const response = await fetch(`${listening.origin}/api/v1/health/ready`);
      const text = await response.text();
      expect(response.status).toBe(503);
      expect(text).toContain("not_ready");
      expect(text).not.toMatch(/secret-db-host|relation users/);
    } finally {
      await close(listening.server);
    }
  });
});
