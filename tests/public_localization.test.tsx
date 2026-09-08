// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { createApp } from "../web/server/src/app";
import { api } from "../web/public/src/api/client";
import { AuthProvider } from "../web/public/src/app/AuthContext";
import { App } from "../web/public/src/app/App";
import { RouterProvider } from "../web/public/src/app/router";
import { PublicLanguageProvider, PUBLIC_LANGUAGE_STORAGE_KEY, publicResources, resolvePublicLanguage, type PublicLanguage } from "../web/public/src/i18n/PublicLanguage";
import { bootstrapPublicLanguage } from "../web/public/src/i18n/bootstrap";

const originalTrustProxy = process.env.TRUST_PROXY;
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(api, "session").mockRejectedValue(new Error("Unauthenticated test visitor"));
  vi.spyOn(api, "plans").mockResolvedValue([]);
  vi.spyOn(api, "latestRelease").mockResolvedValue({ release: null });
  vi.spyOn(api, "testimonials").mockResolvedValue([]);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = originalTrustProxy;
});

async function renderRoute(path: string, language: PublicLanguage) {
  window.history.replaceState({}, "", path);
  await act(async () => {
    root.render(<PublicLanguageProvider key={language} initialLanguage={language}><RouterProvider><AuthProvider><App /></AuthProvider></RouterProvider></PublicLanguageProvider>);
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return host;
}

function keyShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(keyShape);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, keyShape(nested)]));
  return typeof value;
}

describe("public marketing theme", () => {
  it("toggles light mode, remembers it across routes, and restores it on remount", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    await renderRoute("/", "id");
    expect(host.querySelector(".story-design")?.getAttribute("data-theme")).toBe("dark");
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Mode terang"]')!;
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("account-manager.public-theme")).toBe("light");
    await act(async () => host.querySelector<HTMLAnchorElement>('.nav-links a[href="/pricing"]')!.click());
    expect(host.querySelector(".commerce-pricing")).not.toBeNull();
    expect(host.querySelector(".story-design")?.getAttribute("data-theme")).toBe("light");
    await renderRoute("/download", "en");
    expect(host.querySelector(".story-design")?.getAttribute("data-theme")).toBe("light");
    const englishToggle = host.querySelector<HTMLButtonElement>('button[aria-label="Light mode"]')!;
    await act(async () => englishToggle.click());
    expect(localStorage.getItem("account-manager.public-theme")).toBe("dark");
  });

  it("works when browser storage is unavailable and leaves login styling untouched", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Blocked storage"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Blocked storage"); });
    await renderRoute("/features", "id");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Mode terang"]')!.click());
    expect(host.querySelector(".story-design")?.getAttribute("data-theme")).toBe("light");
    await renderRoute("/login", "en");
    expect(host.querySelector(".story-design")).toBeNull();
    expect(host.querySelector("[data-theme]")).toBeNull();
    expect(host.querySelector(".theme-toggle")).toBeNull();
  });
});

async function listen(trustProxy: string) {
  process.env.TRUST_PROXY = trustProxy;
  const db = new Database(":memory:");
  const server = createApp({ db }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Localization test server did not bind.");
  return { db, server, origin: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server) {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

describe("public ID/EN localization", () => {
  it.each([
    ["id", "US", "id"], ["en", "ID", "en"], [null, "ID", "id"], [null, "US", "en"],
    [null, "SG", "en"], [null, null, "en"], ["invalid", "ID", "id"], ["invalid", null, "en"],
  ])("resolves preference %s and country %s to %s", (preference, country, expected) => {
    expect(resolvePublicLanguage(preference, country)).toBe(expected);
  });

  it("accepts country only at the trusted Cloudflare proxy boundary and fails safely", async () => {
    let service = await listen("false");
    try {
      const response = await fetch(`${service.origin}/api/v1/public/language`, { headers: { "CF-IPCountry": "ID", "CF-Ray": "0123456789abcdef-SIN" } });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect((await response.json() as any).data.language).toBe("en");
    } finally { await close(service.server); service.db.close(); }

    service = await listen("loopback");
    try {
      const trusted = await fetch(`${service.origin}/api/v1/public/language`, { headers: { "CF-IPCountry": "ID", "CF-Ray": "0123456789abcdef-SIN" } });
      expect((await trusted.json() as any).data.language).toBe("id");
      const malformed = await fetch(`${service.origin}/api/v1/public/language`, { headers: { "CF-IPCountry": "ID", "CF-Ray": "spoofed" } });
      expect((await malformed.json() as any).data.language).toBe("en");
    } finally { await close(service.server); service.db.close(); }
  });

  it("keeps every maintained ID and EN resource key in parity", () => {
    expect(keyShape(publicResources.en)).toEqual(keyShape(publicResources.id));
  });

  it.each(["/", "/features", "/pricing", "/download"])("renders %s in Indonesian and English without missing-key output", async path => {
    for (const language of ["id", "en"] as const) {
      const page = await renderRoute(path, language);
      expect(page.textContent).not.toMatch(/undefined|\[object Object\]|translation_missing|(?:home|nav|pricing|download)\.[a-z.]+/);
      expect(document.documentElement.lang).toBe(language);
    }
  });

  it("persists only an explicit switch and gives it priority on reload", async () => {
    const page = await renderRoute("/", "id");
    const english = page.querySelector<HTMLButtonElement>('.language-switch button[aria-label="English"]')!;
    await act(async () => english.click());
    expect(localStorage.getItem(PUBLIC_LANGUAGE_STORAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(await bootstrapPublicLanguage(localStorage, vi.fn() as unknown as typeof fetch)).toBe("en");
  });

  it("ignores invalid stored values, uses the server result, and never reads browser language", async () => {
    localStorage.setItem(PUBLIC_LANGUAGE_STORAGE_KEY, "fr");
    const fetcher = vi.fn().mockResolvedValue({ json: async () => ({ success: true, data: { language: "id" } }) });
    expect(await bootstrapPublicLanguage(localStorage, fetcher as unknown as typeof fetch)).toBe("id");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("keeps commerce and download authority outside translated marketing resources", () => {
    const text = JSON.stringify(publicResources);
    expect(text).not.toMatch(/current_price|standard_price|activation_limit|billing_cycle|external_purchase_url|sha256|downloadAvailable/);
    expect(publicResources.id.download.direct.url).toBe(publicResources.en.download.direct.url);
    expect(publicResources.id.pricing.products.PRO_LIFETIME.title).toContain("Lifetime");
    expect(publicResources.en.pricing.products.PRO_LIFETIME.description).toContain("No recurring subscription");
  });
});
