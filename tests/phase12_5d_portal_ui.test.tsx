// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../web/public/src/app/App";
import { AuthProvider } from "../web/public/src/app/AuthContext";
import { RouterProvider } from "../web/public/src/app/router";

const workspace = process.cwd();
const source = () => fs.readdirSync(path.join(workspace, "web/public/src"), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
  .map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"))
  .join("\n");
const read = (file: string) => fs.readFileSync(path.join(workspace, file), "utf8");

const user = { id: "user-safe", displayName: "Portal User", email: "portal@example.test", avatarUrl: null, status: "ACTIVE" };
const session = { authenticated: true, user, csrfToken: "csrf-memory-only", session: { expiresAt: Date.now() + 10_000, idleTimeoutSeconds: 1800 } };
const freeLicense = { plan: "FREE", licenseType: "FREE", billingCycle: null, status: "ACTIVE", activatedAt: null, expiresAt: null, maskedKey: null };
const release = { version: "2.4.0", channel: "STABLE", platform: "win32", architecture: "x64", releaseDate: "2026-09-01T00:00:00.000Z", releaseNotes: ["Stable release"], downloadUrl: "https://downloads.test/account-manager.exe", downloadAvailable: true, size: 1048576, sha256: "a".repeat(64), signature: null, signingKeyId: null, signatureAlgorithm: null, mandatory: false };
const device = { id: "safe-action-id", displayName: "Studio PC", platform: "win32", architecture: "x64", appVersion: "2.4.0", status: "ACTIVE", firstSeenAt: "2026-08-01T00:00:00.000Z", lastSeenAt: "2026-09-01T00:00:00.000Z", deactivatedAt: null };

function json(status: number, body: unknown) { return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })); }

function fetchRoutes(routes: Record<string, unknown>) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const key = `${init?.method || "GET"} ${new URL(url, "http://localhost").pathname}`;
    const configured = routes[key];
    if (configured instanceof Error) return Promise.reject(configured);
    if (configured === undefined) return json(404, { success: false, error: { code: "NOT_FOUND", message: "Not found" } });
    if (typeof configured === "object" && configured && "status" in configured) {
      const item = configured as { status: number; body: unknown };
      return json(item.status, item.body);
    }
    return json(200, configured);
  });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function renderAt(route: string, routes: Record<string, unknown>) {
  window.history.replaceState({}, "", route);
  vi.stubGlobal("fetch", fetchRoutes(routes));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<RouterProvider><AuthProvider><App /></AuthProvider></RouterProvider>);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return host;
}

const unauth = { "GET /api/v1/web-auth/session": { status: 401, body: { success: false, error: { code: "UNAUTHENTICATED", message: "Authentication required" } } } };
const auth = { "GET /api/v1/web-auth/session": session };

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  vi.stubGlobal("scrollTo", vi.fn());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn() } });
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove(); root = null; host = null;
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("Phase 12.5D — public routes", () => {
  it("renders the home route", async () => {
    const text = (await renderAt("/", unauth)).textContent;
    expect(text).toContain("Banyak akun.");
    expect(text).toContain("Tak perlu bolak-balik login.");
  });
  it("renders the features route", async () => expect((await renderAt("/features", unauth)).textContent).toContain("Dari cari akun, menjadi siap bekerja."));
  it("renders the login route", async () => expect((await renderAt("/login", unauth)).textContent).toContain("Continue with Google"));
  it("renders a controlled login error", async () => expect((await renderAt("/login?auth_error=oauth_state_invalid", unauth)).textContent).toContain("Permintaan login tidak valid"));
  it("renders FREE and PRO plans from the public API", async () => {
    const plans = [{ code: "FREE", name: "Free", description: "Start", limits: { groups: 5, accounts: 10, presets: 1, tabsPerAccount: 1, devices: 1 }, features: [], purchaseAvailability: "AVAILABLE", purchaseVariants: [] }, { code: "PRO", name: "Pro", description: "Unlimited", limits: { groups: null, accounts: null, presets: null, tabsPerAccount: null, devices: null }, features: [], purchaseAvailability: "COMING_SOON", purchaseVariants: ["MONTHLY", "YEARLY", "LIFETIME"] }];
    const catalog = plans.map(plan => ({ ...plan, product_code: plan.code === "FREE" ? "FREE" : "PRO_MONTHLY", activation_limit: plan.code === "FREE" ? 1 : 2 }));
    const view = await renderAt("/pricing", { ...unauth, "GET /api/v1/public/plans": { success: true, data: catalog } });
    expect(view.textContent).toContain("FREE"); expect(view.textContent).toContain("PRO");
  });
  it("does not render a fabricated currency price", async () => {
    const view = await renderAt("/pricing", { ...unauth, "GET /api/v1/public/plans": { success: true, data: [] } });
    expect(view.textContent).not.toMatch(/Rp\s?\d|\$\d/);
  });
  it("keeps unconfigured PRO purchase disabled with no internal checkout", () => { const text = read("web/public/src/pages/public/PricingPage.tsx"); expect(text).toContain("disabled>{copy.labels.unavailableCta}"); expect(read("web/public/src/content/pricingContent.ts")).toContain("Pembelian belum tersedia"); expect(text).toContain("safeExternalPurchaseUrl"); expect(text).not.toMatch(/href=[^>]*checkout/i); });
  it("shows the operator-owned direct download when release metadata is not published", async () => {
    const view = await renderAt("/download", { ...unauth, "GET /api/v1/public/releases/latest": { success: true, data: { downloadAvailable: false, release: null } } });
    const link = view.querySelector<HTMLAnchorElement>('a[href*="downloads.accountmanager.my.id"]');
    expect(link?.textContent).toContain("Download");
    expect(link?.href).toBe("https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe");
  });
  it("renders download metadata without exposing integrity details", async () => { const view = await renderAt("/download", { ...unauth, "GET /api/v1/public/releases/latest": { success: true, data: { downloadAvailable: true, release } } }); expect(view.textContent).toContain("Version 2.4.0"); expect(view.textContent).not.toContain("SHA-256"); expect(view.textContent).toContain("Spesifikasi minimum"); expect(view.textContent).toContain("Spesifikasi optimal"); });
  it("provides an accessible mobile navigation toggle", () => { const text = read("web/public/src/layouts/PublicLayout.tsx"); expect(text).toContain("aria-expanded"); expect(text).toContain("aria-controls=\"public-navigation\""); });
  it("implements all required routes and a 404", () => { const text = read("web/public/src/app/App.tsx"); ["/features", "/pricing", "/download", "/login", "/account", "/account/license", "/account/devices", "/account/downloads", "/account/suspended"].forEach(route => expect(text).toContain(route)); expect(text).toContain("NotFoundPage"); });
  it("owns website brand assets without desktop publicDir", () => { expect(read("web/public/vite.config.ts")).not.toContain("desktop/public"); expect(fs.existsSync(path.join(workspace, "web/public/public/app_icon.png"))).toBe(true); });
});

describe("Phase 12.5D — auth and route protection", () => {
  it.each([
    { name: "normal web logged out", route: "/features", routes: unauth, login: true, account: false, download: true },
    { name: "normal web logged in", route: "/features", routes: auth, login: false, account: true, download: true },
    { name: "embedded web logged out", route: "/features?embedded=desktop", routes: unauth, login: false, account: false, download: false },
    { name: "embedded web logged in", route: "/features?embedded=desktop", routes: auth, login: false, account: true, download: false },
  ])("implements the navbar matrix for $name", async ({ route, routes, login, account, download }) => {
    const view = await renderAt(route, routes);
    const nav = view.querySelector("#public-navigation")!;
    expect(Boolean(nav.querySelector('a[href="/login"]'))).toBe(login);
    expect(Boolean(nav.querySelector('a[href="/account"]'))).toBe(account);
    expect(Boolean(nav.querySelector('a[href="/download"]'))).toBe(download);
  });

  it("keeps the desktop hub explicitly marked embedded, refreshes auth, and uses the runtime version", () => {
    const text = read("desktop/src/App.tsx");
    expect(text).toContain('src="https://accountmanager.my.id/?embedded=desktop"');
    expect(text.match(/setWebHubKey\(k => k \+ 1\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(text).toContain('PORTABLE EDITION • v{updateState.currentVersion || "0.0.0"}');
    expect(text).not.toContain("PORTABLE EDITION • v1.0.0");
  });
  it("bootstraps the browser session with credentials include", async () => { await renderAt("/login", unauth); expect(fetch).toHaveBeenCalledWith("/api/v1/web-auth/session", expect.objectContaining({ credentials: "include" })); });
  it("redirects an unauthenticated account route to login", async () => { await renderAt("/account", unauth); expect(window.location.pathname).toBe("/login"); });
  it("allows an authenticated user into account overview", async () => { const view = await renderAt("/account", { ...auth, "GET /api/v1/portal/overview": { success: true, data: { user: { ...user, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null }, plan: { code: "FREE" }, license: freeLicense, devices: { activeCount: 0, releasedCount: 0 }, latestRelease: { downloadAvailable: false, release: null } } } }); expect(view.textContent).toContain("Halo, Portal"); });
  it("routes a suspended user to the isolated suspended page", async () => { await renderAt("/account", { "GET /api/v1/web-auth/session": { ...session, user: { ...user, status: "SUSPENDED" } } }); expect(window.location.pathname).toBe("/account/suspended"); expect(document.body.textContent).toContain("Account suspended"); });
  it("uses the server-owned Google start route with account return", () => expect(read("web/public/src/pages/public/LoginPage.tsx")).toContain("/api/v1/web-auth/google/start?return_to=%2Faccount"));
  it("sends logout to the server with the in-memory CSRF header", () => { const text = read("web/public/src/api/client.ts"); expect(text).toContain('"/api/v1/web-auth/logout"'); expect(text).toContain('"X-CSRF-Token": csrfToken'); });
  it("clears user and CSRF state after successful logout", () => { const text = read("web/public/src/app/AuthContext.tsx"); expect(text).toContain('clear("UNAUTHENTICATED")'); expect(text).toContain("setCsrfToken(null)"); });
  it("never stores auth in localStorage", () => {
    const authSource = [read("web/public/src/api/client.ts"), read("web/public/src/app/AuthContext.tsx")].join("\n");
    expect(authSource).not.toMatch(/localStorage\.(?:setItem|getItem)/);
  });
  it("never stores auth in sessionStorage", () => {
    const authSource = [read("web/public/src/api/client.ts"), read("web/public/src/app/AuthContext.tsx")].join("\n");
    expect(authSource).not.toMatch(/sessionStorage\.(?:setItem|getItem)/);
  });
  it("uses sessionStorage only for the non-auth desktop-embed flag", () => {
    const usages = [...source().matchAll(/sessionStorage\.(?:setItem|getItem)\(([^)]*)\)/g)].map(match => match[1]);
    expect(usages.length).toBeGreaterThan(0);
    for (const argument of usages) expect(argument).toContain("am_embedded");
  });
  it("never uses Bearer auth for the portal", () => expect(source()).not.toMatch(/Authorization["']?\s*:\s*[`"']Bearer/i));
  it("keeps CSRF only in React memory", () => { const text = read("web/public/src/app/AuthContext.tsx"); expect(text).toContain("useState<string | null>"); expect(text).not.toContain("document.cookie"); });
  it("adds noindex metadata to portal screens", () => ["OverviewPage", "LicensePage", "DevicesPage", "DownloadsPage", "SuspendedPage"].forEach(file => expect(read(`web/public/src/pages/portal/${file}.tsx`)).toMatch(/usePageMeta\([^;]+true\)/s)));
});

describe("Phase 12.5D — portal presentation", () => {
  const overview = (license: any) => ({ success: true, data: { user: { ...user, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null }, plan: { code: license.plan }, license, devices: { activeCount: 1, releasedCount: 2 }, latestRelease: { downloadAvailable: true, release } } });
  it("renders a FREE overview without Lifetime wording", async () => { const view = await renderAt("/account", { ...auth, "GET /api/v1/portal/overview": overview(freeLicense) }); expect(view.textContent).toContain("Free"); expect(view.textContent).not.toContain("Never"); });
  it("renders PRO monthly subscription", async () => { const view = await renderAt("/account", { ...auth, "GET /api/v1/portal/overview": overview({ ...freeLicense, plan: "PRO", licenseType: "SUBSCRIPTION", billingCycle: "MONTHLY", expiresAt: "2026-10-01T00:00:00Z" }) }); expect(view.textContent).toContain("Subscription · Monthly"); });
  it("renders PRO yearly subscription", async () => { const view = await renderAt("/account", { ...auth, "GET /api/v1/portal/overview": overview({ ...freeLicense, plan: "PRO", licenseType: "SUBSCRIPTION", billingCycle: "YEARLY", expiresAt: "2027-09-01T00:00:00Z" }) }); expect(view.textContent).toContain("Subscription · Yearly"); });
  it("maps null expiry to Never only for PRO Lifetime", async () => { const view = await renderAt("/account", { ...auth, "GET /api/v1/portal/overview": overview({ ...freeLicense, plan: "PRO", licenseType: "LIFETIME" }) }); expect(view.textContent).toContain("Lifetime"); expect(view.textContent).toContain("Never"); });
  it("renders only the masked license key", async () => { const masked = "AM-PRO-****-ABCD"; const view = await renderAt("/account/license", { ...auth, "GET /api/v1/portal/licenses": { success: true, data: { currentLicense: { ...freeLicense, plan: "PRO", licenseType: "LIFETIME", maskedKey: masked }, history: [] } } }); expect(view.textContent).toContain(masked); expect(view.textContent).not.toContain("Show full key"); });
  it("renders license history separately", async () => { const view = await renderAt("/account/license", { ...auth, "GET /api/v1/portal/licenses": { success: true, data: { currentLicense: freeLicense, history: [{ ...freeLicense, plan: "PRO", licenseType: "SUBSCRIPTION", status: "EXPIRED", billingCycle: "MONTHLY", maskedKey: "AM-PRO-****-OLD" }] } } }); expect(view.textContent).toContain("License History"); expect(view.textContent).toContain("Expired"); });
  it("renders active devices without raw identifiers", async () => { const view = await renderAt("/account/devices", { ...auth, "GET /api/v1/portal/devices": { success: true, data: { active: [device], released: [] } } }); expect(view.textContent).toContain("Studio PC"); expect(view.textContent).not.toContain("device_identifier"); });
  it("renders released-device history without a release button", async () => { const released = { ...device, status: "RELEASED", deactivatedAt: "2026-09-02T00:00:00Z" }; const view = await renderAt("/account/devices", { ...auth, "GET /api/v1/portal/devices": { success: true, data: { active: [], released: [released] } } }); expect(view.textContent).toContain("Released At"); expect(view.querySelector("button.button-danger")).toBeNull(); });
  it("opens an accessible release confirmation dialog", async () => { const view = await renderAt("/account/devices", { ...auth, "GET /api/v1/portal/devices": { success: true, data: { active: [device], released: [] } } }); await act(async () => (view.querySelector("button.button-danger") as HTMLButtonElement).click()); expect(view.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true"); });
  it("release confirmation supports Escape and focus return", () => { const text = read("web/public/src/components/ReleaseDeviceDialog.tsx"); expect(text).toContain('event.key === "Escape"'); expect(text).toContain("returnFocus?.focus()"); });
  it("release mutation includes the memory CSRF token", () => expect(read("web/public/src/api/client.ts")).toContain('headers: { "X-CSRF-Token": csrfToken }'));
  it("moves a successfully released device between lists", () => { const text = read("web/public/src/pages/portal/DevicesPage.tsx"); expect(text).toContain("data.active.filter"); expect(text).toContain("released: [result.device"); });
  it("reports the already-released response cleanly", () => expect(read("web/public/src/pages/portal/DevicesPage.tsx")).toContain("sudah dirilis sebelumnya"));
  it("handles device-not-found and CSRF errors", () => { const text = read("web/public/src/pages/portal/DevicesPage.tsx"); expect(text).toContain("DEVICE_NOT_FOUND"); expect(text).toContain("CSRF_VALIDATION_FAILED"); });
  it("provides portal empty states", async () => { const view = await renderAt("/account/devices", { ...auth, "GET /api/v1/portal/devices": { success: true, data: { active: [], released: [] } } }); expect(view.textContent).toContain("Tidak ada perangkat aktif"); expect(view.textContent).toContain("No released devices"); });
  it("clears auth on an expired portal session", () => { const text = read("web/public/src/app/AuthContext.tsx"); expect(text).toContain("caught.status === 401"); expect(text).toContain('clear("UNAUTHENTICATED")'); });
  it("shows a controlled backend-unavailable state", async () => { const view = await renderAt("/pricing", { ...unauth, "GET /api/v1/public/plans": new Error("offline") }); expect(view.textContent).toContain("Terjadi kendala"); expect(view.textContent).toContain("Data tidak dapat dimuat"); expect(view.textContent).toContain("Coba lagi"); });
  it("never renders a raw license key recovery action", () => expect(source()).not.toMatch(/Show full key|Reveal key|Copy full key/));
  it("never exposes device identifiers or admin fields in UI source", () => { expect(source()).not.toContain("device_identifier"); expect(source()).not.toContain("license_key_hash"); expect(source()).not.toContain("provider_user_id"); });
  it("keeps public UI independent from desktop and admin source", () => { expect(source()).not.toMatch(/from ["'][^"']*desktop/); expect(source()).not.toMatch(/from ["'][^"']*web\/admin/); });
});
