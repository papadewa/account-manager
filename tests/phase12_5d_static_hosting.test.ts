import Database from "better-sqlite3";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../web/server/src/app";

describe("Phase 12.5D — production/static route smoke", () => {
  let db: Database.Database;
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "static_hosting_test_secret_more_than_32_chars";
    process.env.WEB_SESSION_SECRET = "static_session_test_secret_more_than_32_chars";
    process.env.PUBLIC_ORIGIN = "https://static-hosting.test";
    process.env.CORS_ORIGIN = "https://static-hosting.test";
    process.env.GOOGLE_WEB_CLIENT_ID = "static-hosting.apps.googleusercontent.com";
    process.env.GOOGLE_WEB_CLIENT_SECRET = "static-hosting-google-secret";
    process.env.GOOGLE_WEB_REDIRECT_URI = "https://static-hosting.test/api/v1/web-auth/google/callback";
    db = new Database(":memory:");
    server = createApp({ db }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Static smoke server did not bind.");
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
  });

  it.each(["/features", "/pricing", "/download", "/login", "/account", "/account/license", "/account/devices", "/account/downloads"])("serves the SPA index for %s", async route => {
    const response = await fetch(`${origin}${route}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<div id="root"></div>');
  });

  it("does not turn an unknown API endpoint into HTML", async () => {
    const response = await fetch(`${origin}/api/v1/not-a-route`);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("keeps the admin shell independent", async () => {
    const response = await fetch(`${origin}/atur`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Account Manager");
  });

  it.each(["/admin", "/admin/", "/admin/random"])("retires the legacy admin path %s with 404 and no redirect", async route => {
    const response = await fetch(`${origin}${route}`, { redirect: "manual" });
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    const body = await response.text();
    expect(body).not.toContain("/atur");
    expect(body).not.toContain("Account Manager — Admin");
  });
});
