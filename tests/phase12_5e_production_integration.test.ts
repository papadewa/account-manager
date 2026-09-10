import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../web/server/src/app";
import { assertProductionSecurityConfig, getPublicOrigin } from "../web/server/src/config/security";
import { runMigrations } from "../web/server/src/database/migrations";
import { webSessionCookieOptions } from "../web/server/src/middleware/webSessionAuth";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository";
import { UserRepository } from "../web/server/src/repositories/userRepository";
import { VersionRepository } from "../web/server/src/repositories/versionRepository";
import { WebSessionRepository } from "../web/server/src/repositories/webSessionRepository";
import { WebSessionService } from "../web/server/src/services/webSessionService";
import { safeReleaseDownloadUrl } from "../web/server/src/services/releaseUrlPolicy";

const managedEnvironment = ["NODE_ENV", "JWT_SECRET", "WEB_SESSION_SECRET", "PUBLIC_ORIGIN", "CORS_ORIGIN", "TRUST_PROXY", "GOOGLE_WEB_CLIENT_ID", "GOOGLE_WEB_CLIENT_SECRET", "GOOGLE_WEB_REDIRECT_URI", "RELEASE_DOWNLOAD_ORIGIN"] as const;
const originalEnvironment = Object.fromEntries(managedEnvironment.map(key => [key, process.env[key]]));
const canonicalOrigin = "https://account-manager.test";

function configureProduction() {
  process.env.NODE_ENV = "production";
  process.env.JWT_SECRET = "production_jwt_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
  process.env.WEB_SESSION_SECRET = "production_session_secret_0123456789_abcdefghijklmnopqrstuvwxyz";
  process.env.PUBLIC_ORIGIN = canonicalOrigin;
  process.env.CORS_ORIGIN = canonicalOrigin;
  process.env.GOOGLE_WEB_CLIENT_ID = "production-web.apps.googleusercontent.com";
  process.env.GOOGLE_WEB_CLIENT_SECRET = "production-google-web-secret";
  process.env.GOOGLE_WEB_REDIRECT_URI = `${canonicalOrigin}/api/v1/web-auth/google/callback`;
  process.env.TRUST_PROXY = "loopback";
  delete process.env.RELEASE_DOWNLOAD_ORIGIN;
}

function restoreEnvironment() {
  for (const key of managedEnvironment) {
    const value = originalEnvironment[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

async function listen(app: ReturnType<typeof createApp>) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Production test server did not bind.");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

function createUser(users: UserRepository, id: string) {
  return users.create({ id, provider: "google", provider_user_id: `google-${id}`, email: `${id}@test.invalid`, display_name: `User ${id}`, avatar_url: null, role: "USER", status: "ACTIVE", last_login_at: Date.now() });
}

describe("Phase 12.5E — production integration and closure", () => {
  let db: Database.Database;
  let server: Server;
  let origin: string;

  beforeEach(async () => {
    configureProduction();
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    const listening = await listen(createApp({ db }));
    server = listening.server;
    origin = listening.origin;
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
    restoreEnvironment();
  });

  it.each([
    ["/", "Account Manager — Manage Multiple Accounts"],
    ["/features", "Features — Account Manager"],
    ["/pricing", "Pricing — Account Manager"],
    ["/download", "Download — Account Manager"],
  ])("serves route-specific canonical SEO for %s", async (route, title) => {
    const response = await fetch(`${origin}${route}`);
    const html = await response.text();
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(`<link rel="canonical" href="${canonicalOrigin}${route === "/" ? "/" : route}" />`);
    expect(html).toContain('content="index, follow"');
  });

  it("canonicalizes login error query variants and makes login noindex", async () => {
    const response = await fetch(`${origin}/login?auth_error=oauth_state_invalid`);
    const html = await response.text();
    expect(response.headers.get("x-robots-tag")).toBe("noindex, follow");
    expect(html).toContain(`<link rel="canonical" href="${canonicalOrigin}/login" />`);
    expect(html).toContain('content="noindex, follow"');
  });

  it.each(["/account", "/account/license", "/account/devices", "/account/downloads", "/account/suspended"])("protects direct portal route %s from indexing", async route => {
    const response = await fetch(`${origin}${route}`);
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await response.text()).toContain('content="noindex, follow"');
  });

  it("serves robots.txt with sensitive namespaces excluded", async () => {
    const response = await fetch(`${origin}/robots.txt`);
    const text = await response.text();
    expect(text).toContain("Disallow: /account/");
    expect(text).toContain("Disallow: /atur/");
    expect(text).toContain("Disallow: /api/");
    expect(text).toContain(`Sitemap: ${canonicalOrigin}/sitemap.xml`);
  });

  it("serves a public-only sitemap", async () => {
    const text = await (await fetch(`${origin}/sitemap.xml`)).text();
    ["/features", "/pricing", "/download"].forEach(route => expect(text).toContain(`${canonicalOrigin}${route}`));
    expect(text).not.toContain("/login");
    expect(text).not.toMatch(/<loc>[^<]+\/account(?:\/|<)/);
    expect(text).not.toMatch(/<loc>[^<]+\/admin(?:\/|<)/);
    expect(text).not.toMatch(/<loc>[^<]+\/atur(?:\/|<)/);
  });

  it("emits complete Open Graph and Twitter metadata", async () => {
    const html = await (await fetch(`${origin}/features`)).text();
    ["og:title", "og:description", "og:type", "og:url", "og:image", "twitter:card", "twitter:title", "twitter:description", "twitter:image"].forEach(name => expect(html).toContain(name));
    expect(html).toContain(`${canonicalOrigin}/og.png`);
  });

  it("owns and serves the social image", async () => {
    expect(fs.existsSync(path.join(process.cwd(), "web/public/public/og.png"))).toBe(true);
    const response = await fetch(`${origin}/og.png`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
  });

  it("adds factual SoftwareApplication structured data without fabricated offers", async () => {
    const html = await (await fetch(`${origin}/`)).text();
    expect(html).toContain('"@type":"SoftwareApplication"');
    expect(html).toContain('"operatingSystem":"Windows x64"');
    expect(html).not.toContain('"aggregateRating"');
    expect(html).not.toContain('"offers"');
  });

  it("accepts a normalized same-origin HTTPS production configuration", () => {
    expect(getPublicOrigin()).toBe(canonicalOrigin);
    expect(() => assertProductionSecurityConfig()).not.toThrow();
  });

  it.each([
    ["http://account-manager.test", /HTTPS/],
    ["not-a-url", /absolute URL/],
    ["https://user@account-manager.test", /credentials/],
    ["https://account-manager.test/public", /without a path/],
  ])("rejects malformed production PUBLIC_ORIGIN %s", (value, message) => {
    process.env.PUBLIC_ORIGIN = value;
    expect(() => getPublicOrigin()).toThrow(message);
  });

  it("requires the production OAuth callback to use PUBLIC_ORIGIN and the exact callback path", () => {
    process.env.GOOGLE_WEB_REDIRECT_URI = "https://api.account-manager.test/api/v1/web-auth/google/callback";
    expect(() => assertProductionSecurityConfig()).toThrow(/must use PUBLIC_ORIGIN/);
    process.env.GOOGLE_WEB_REDIRECT_URI = `${canonicalOrigin}/wrong-callback`;
    expect(() => assertProductionSecurityConfig()).toThrow(/callback path/);
  });

  it("uses a Secure HttpOnly host-only production session cookie", () => {
    const options = webSessionCookieOptions();
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    expect(options).not.toHaveProperty("domain");
  });

  it("emits conservative production security headers without broad subdomain HSTS", async () => {
    const response = await fetch(`${origin}/features`);
    expect(response.headers.get("strict-transport-security")).toBe("max-age=31536000");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("content-security-policy")).not.toContain("unsafe-inline");
    expect(response.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
  });

  it("enforces HTTPS and an optional configured release CDN origin", () => {
    process.env.RELEASE_DOWNLOAD_ORIGIN = "https://releases.account-manager.test";
    expect(safeReleaseDownloadUrl("https://releases.account-manager.test/app.exe")).toBe("https://releases.account-manager.test/app.exe");
    expect(safeReleaseDownloadUrl("https://other.test/app.exe")).toBeNull();
    expect(safeReleaseDownloadUrl("javascript:alert(1)")).toBeNull();
    expect(safeReleaseDownloadUrl("file:///app.exe")).toBeNull();
  });

  it("sets no-store on sensitive auth and portal responses including failures", async () => {
    const sessionResponse = await fetch(`${origin}/api/v1/web-auth/session`);
    const portalResponse = await fetch(`${origin}/api/v1/portal/overview`);
    expect(sessionResponse.headers.get("cache-control")).toBe("no-store");
    expect(portalResponse.headers.get("cache-control")).toBe("no-store");
  });

  it("uses conservative caching for public plans and release metadata", async () => {
    const plans = await fetch(`${origin}/api/v1/public/plans`);
    const latest = await fetch(`${origin}/api/v1/public/releases/latest`);
    // Phase 13E: Founder cutover must be visible on the very next pricing request.
    expect(plans.headers.get("cache-control")).toBe("no-store");
    expect(latest.headers.get("cache-control")).toContain("max-age=60");
  });

  it("caches hashed assets immutably and HTML with revalidation", async () => {
    const assets = fs.readdirSync(path.join(process.cwd(), "web/public/dist/assets"));
    const script = assets.find(file => /^index-.+\.js$/.test(file));
    expect(script).toBeTruthy();
    const assetResponse = await fetch(`${origin}/assets/${script}`);
    const htmlResponse = await fetch(`${origin}/features`);
    expect(assetResponse.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(htmlResponse.headers.get("cache-control")).toContain("no-cache");
  });

  it("keeps public, portal, and updater release metadata consistent from application_versions", async () => {
    const versions = new VersionRepository(db);
    versions.create({ id: "stable-consistency", version: "4.2.0", platform: "win32", architecture: "x64", release_channel: "STABLE", download_url: "https://releases.test/account-manager.exe", package_hash: "b".repeat(64), package_size: 1234, release_notes: "Stable", mandatory: true, signature: "signed", signing_key_id: "release-key", signature_algorithm: "ed25519", published_at: Date.now() });
    const users = new UserRepository(db);
    const sessions = new WebSessionRepository(db);
    const account = createUser(users, "release-consistency");
    const issued = new WebSessionService(sessions, users).issue(account.id);
    const cookie = `__Host-am_session=${issued.token}`;
    const publicBody = await (await fetch(`${origin}/api/v1/public/releases/latest`)).json() as any;
    const portalBody = await (await fetch(`${origin}/api/v1/portal/releases`, { headers: { Cookie: cookie } })).json() as any;
    const updaterBody = await (await fetch(`${origin}/api/v1/updates/check?version=1.0.0&platform=win32&architecture=x64&channel=STABLE`)).json() as any;
    expect(publicBody.data.release).toMatchObject({ version: "4.2.0", sha256: "b".repeat(64), signature: "signed", mandatory: true });
    expect(portalBody.data.latest.release).toMatchObject({ version: "4.2.0", sha256: "b".repeat(64), signature: "signed", mandatory: true });
    expect(updaterBody.data).toMatchObject({ latest_version: "4.2.0", package_hash: "b".repeat(64), signature: "signed", mandatory: true });
  });

  it("never exposes non-stable channels on public or portal release APIs", async () => {
    new VersionRepository(db).create({ id: "beta-only", version: "99.0.0", platform: "win32", architecture: "x64", release_channel: "BETA", download_url: "https://releases.test/beta.exe", package_hash: "c".repeat(64), package_size: 1, release_notes: "Beta", mandatory: false, signature: null as any, signing_key_id: null as any, signature_algorithm: null as any, published_at: Date.now() });
    const body = await (await fetch(`${origin}/api/v1/public/releases/latest`)).json() as any;
    expect(body.data).toEqual({ downloadAvailable: false, release: null });
  });

  it("preserves the authoritative unavailable download state", async () => {
    const body = await (await fetch(`${origin}/api/v1/public/releases/latest`)).json() as any;
    expect(body.data).toEqual({ downloadAvailable: false, release: null });
  });

  it.each(["/", "/features", "/pricing", "/download", "/login", "/account", "/account/license", "/account/devices", "/account/downloads", "/account/suspended"])("serves production SPA HTML directly for %s", async route => {
    const response = await fetch(`${origin}${route}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<div id="root"></div>');
  });

  it("does not catch API routes with the SPA and marks API responses noindex", async () => {
    const response = await fetch(`${origin}/api/v1/not-a-route`);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("does not catch admin routes with the public SPA and marks admin noindex", async () => {
    const response = await fetch(`${origin}/atur`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(html).toContain("Account Manager");
    expect(html).not.toContain('<div id="root"></div>');
  });

  it.each(["/admin", "/admin/", "/admin/users"])("retires legacy admin path %s with 404 JSON and no redirect to /atur", async route => {
    const response = await fetch(`${origin}${route}`, { redirect: "manual" });
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.text();
    expect(body).not.toContain("/atur");
  });

  it("normalizes trailing slashes without redirect loops", async () => {
    const response = await fetch(`${origin}/pricing/?campaign=test`, { redirect: "manual" });
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("/pricing?campaign=test");
  });

  it("produces a secret-free build without public source maps", () => {
    const dist = path.join(process.cwd(), "web/public/dist");
    const files = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
    const text = files.filter(entry => /\.(?:html|js|css|map)$/.test(entry.name)).map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")).join("\n");
    expect(files.some(entry => entry.name.endsWith(".map"))).toBe(false);
    expect(text).not.toMatch(/WEB_SESSION_SECRET|GOOGLE_WEB_CLIENT_SECRET|BEGIN (?:RSA |EC |)PRIVATE KEY|C:\\laragon/i);
  });

  it("keeps all public assets owned by web/public", () => {
    expect(fs.readFileSync(path.join(process.cwd(), "web/public/vite.config.ts"), "utf8")).not.toContain("desktop/public");
  });

  it("contains no internal payment/order flow while external purchase is supported", () => {
    const source = fs.readdirSync(path.join(process.cwd(), "web/public/src"), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")).join("\n");
    expect(source).not.toMatch(/payment[_-]?proof|create[_-]?order|href=[^>]*checkout|\/api\/v1\/commerce/i);
    expect(source).toContain("Beli di TokoTelegram");
  });

  it("fails production configuration validation when required secrets are missing", () => {
    delete process.env.JWT_SECRET;
    expect(() => assertProductionSecurityConfig()).toThrow(/JWT_SECRET/);
  });

  it("rejects blindly trusting every reverse proxy", () => {
    process.env.TRUST_PROXY = "true";
    expect(() => createApp({ db })).toThrow(/too broad/);
  });

  it("completes session bootstrap, CSRF logout, and revocation E2E", async () => {
    const users = new UserRepository(db);
    const sessions = new WebSessionRepository(db);
    const account = createUser(users, "logout-e2e");
    const issued = new WebSessionService(sessions, users).issue(account.id);
    const cookie = `__Host-am_session=${issued.token}`;
    const sessionResponse = await fetch(`${origin}/api/v1/web-auth/session`, { headers: { Cookie: cookie } });
    const sessionBody = await sessionResponse.json() as any;
    const logout = await fetch(`${origin}/api/v1/web-auth/logout`, { method: "POST", headers: { Cookie: cookie, "X-CSRF-Token": sessionBody.csrfToken } });
    expect(logout.status).toBe(200);
    expect((await fetch(`${origin}/api/v1/web-auth/session`, { headers: { Cookie: cookie } })).status).toBe(401);
  });

  it("revokes suspended sessions and requires a new login after restore", async () => {
    const users = new UserRepository(db);
    const sessions = new WebSessionRepository(db);
    const account = createUser(users, "suspension-e2e");
    const issued = new WebSessionService(sessions, users).issue(account.id);
    const cookie = `__Host-am_session=${issued.token}`;
    expect((await fetch(`${origin}/api/v1/portal/overview`, { headers: { Cookie: cookie } })).status).toBe(200);
    users.updateStatus(account.id, "SUSPENDED");
    expect((await fetch(`${origin}/api/v1/portal/overview`, { headers: { Cookie: cookie } })).status).toBe(403);
    users.updateStatus(account.id, "ACTIVE");
    expect((await fetch(`${origin}/api/v1/portal/overview`, { headers: { Cookie: cookie } })).status).toBe(401);
  });

  it("releases a device through the CSRF-protected portal and remains idempotent", async () => {
    const users = new UserRepository(db);
    const sessions = new WebSessionRepository(db);
    const devices = new DeviceRepository(db);
    const account = createUser(users, "device-release-e2e");
    devices.upsert({ id: "device-e2e", user_id: account.id, license_id: null, device_identifier: "private-device-value", device_name: "Production PC", platform: "win32", architecture: "x64", application_version: "1.0.0" });
    const issued = new WebSessionService(sessions, users).issue(account.id);
    const cookie = `__Host-am_session=${issued.token}`;
    const sessionBody = await (await fetch(`${origin}/api/v1/web-auth/session`, { headers: { Cookie: cookie } })).json() as any;
    const releaseUrl = `${origin}/api/v1/portal/devices/device-e2e/release`;
    const first = await (await fetch(releaseUrl, { method: "POST", headers: { Cookie: cookie, "X-CSRF-Token": sessionBody.csrfToken } })).json() as any;
    const repeated = await (await fetch(releaseUrl, { method: "POST", headers: { Cookie: cookie, "X-CSRF-Token": sessionBody.csrfToken } })).json() as any;
    expect(first.data).toMatchObject({ released: true, alreadyReleased: false, device: { status: "RELEASED" } });
    expect(repeated.data.alreadyReleased).toBe(true);
    expect(JSON.stringify(first)).not.toContain("private-device-value");
  });
});
