// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import vm from "node:vm";
import { PricingPage } from "../web/public/src/pages/public/PricingPage";
import { api } from "../web/public/src/api/client";
import { AuthProvider } from "../web/public/src/app/AuthContext";
import { formatRupiah, safeExternalPurchaseUrl } from "../web/public/src/utils/format";
import { PRODUCT_CATALOG } from "../web/server/src/config/productCatalog";
import { pricingContent } from "../web/public/src/content/pricingContent";
import type { PublicPlanDto } from "../shared/api-types";

let root: Root, host: HTMLDivElement;
const restoreCopy: Array<() => void> = [];
function replaceCopyProperty<T, K extends keyof T>(object: T, key: K, value: T[K]) {
  const original = object[key];
  restoreCopy.push(() => { object[key] = original; });
  object[key] = value;
}
function products(founder = true, url: string | null = "https://store.example.test/buy"): PublicPlanDto[] {
  return PRODUCT_CATALOG.map(p => ({
    ...p, code: "PRO", description: "PRO workflow", currency: "IDR", current_price: founder ? p.founder_price : p.standard_price,
    founder_price: founder ? p.founder_price : null, pricing_mode: founder ? "FOUNDER" : "STANDARD", external_purchase_url: url,
    savings_percent: p.billing_cycle === "YEARLY" ? (founder ? 58 : 62) : null,
    limits: { accounts: null, groups: null, presets: null, tabsPerAccount: null, devices: 2 }, features: [], purchaseVariants: [p.billing_cycle ?? "LIFETIME"], purchaseAvailability: url ? "AVAILABLE" : "COMING_SOON",
  }));
}
async function render(plans = products()) {
  vi.spyOn(api, "plans").mockResolvedValue(plans);
  vi.spyOn(api, "session").mockRejectedValue(new Error("Unauthenticated test visitor"));
  await act(async () => { root.render(<AuthProvider><PricingPage /></AuthProvider>); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return host;
}
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); restoreCopy.splice(0).reverse().forEach(restore => restore()); });

describe("Phase 13E — public pricing and admin operational UI", () => {
  it("customizes the Yearly badge from a single content source without changing business values", async () => {
    const plans = products();
    const before = JSON.stringify(plans);
    replaceCopyProperty(pricingContent.products.PRO_YEARLY, "badge", "Paling Hemat");
    const page = await render(plans);
    expect(page.querySelector(".featured .best-value")?.textContent).toBe("Paling Hemat");
    expect(page.textContent).not.toContain("Pilihan tahunan");
    expect(page.textContent).toContain(formatRupiah(plans[1].current_price));
    expect(page.textContent).toContain("2 perangkat");
    expect(page.querySelector('.featured a[target="_blank"]')?.getAttribute("href")).toBe(plans[1].external_purchase_url);
    expect(JSON.stringify(plans)).toBe(before);
  });
  it("renders heading, subtitle, product copy, bullets, CTA, Founder message and footnotes from content", async () => {
    replaceCopyProperty(pricingContent.page, "headingFirstLine", "Heading pilihan owner");
    replaceCopyProperty(pricingContent.page, "subtitle", "Subtitle pilihan owner");
    replaceCopyProperty(pricingContent.founder, "message", "Pesan Founder pilihan owner");
    const product = pricingContent.products.PRO_YEARLY;
    replaceCopyProperty(product, "title", "Paket Tahunan");
    replaceCopyProperty(product, "description", "Deskripsi pilihan owner");
    replaceCopyProperty(product, "features", ["Mendukung {devices} perangkat", "{accounts} akun"]);
    replaceCopyProperty(product, "ctaLabel", "Pilih tahunan");
    replaceCopyProperty(product, "footnotes", ["Catatan pilihan owner"] as typeof product.footnotes);
    const page = await render();
    for (const text of ["Heading pilihan owner", "Subtitle pilihan owner", "Pesan Founder pilihan owner", "Paket Tahunan", "Deskripsi pilihan owner", "Mendukung 2 perangkat", "Tanpa batas akun", "Pilih tahunan", "Catatan pilihan owner"]) expect(page.textContent).toContain(text);
    expect(page.textContent).not.toContain("PRO workflow"); // compatibility API description is not the marketing source
  });
  it("takes price, period and device values only from API data, never marketing content", async () => {
    const plans = products();
    plans[0] = { ...plans[0], current_price: 12345, standard_price: 54321, activation_limit: 7, billing_cycle: "YEARLY" };
    const page = await render(plans);
    const card = page.querySelector(".pricing-card")!;
    expect(card.textContent).toContain("Rp12.345"); expect(card.textContent).toContain("Rp54.321");
    expect(card.textContent).toContain("7 perangkat"); expect(card.textContent).toContain("per tahun");
  });
  it("keeps marketing text out of the component and prices/rules out of the content file", () => {
    const component = fs.readFileSync("web/public/src/pages/public/PricingPage.tsx", "utf8");
    const content = fs.readFileSync("web/public/src/content/pricingContent.ts", "utf8");
    for (const text of ["Pilihan tahunan", "Beli di TokoTelegram", "Dari pembelian ke aktivasi.", "Harga standar setelah promo Founder"]) {
      expect(component).not.toContain(text); expect(content).toContain(text);
    }
    expect(content).not.toMatch(/15900|79900|129900|19900|89900|149900|current_price|standard_price|activation_limit|external_purchase_url|founder_purchase_count/);
    expect(component).toContain("plan.current_price"); expect(component).toContain("plan.pricing_mode");
  });
  it("renders FREE Rp0 with its preserved one-device limits", async () => {
    const free: PublicPlanDto = { ...products()[0], product_code: "FREE", code: "FREE", name: "FREE", current_price: 0, standard_price: 0, founder_price: null, pricing_mode: "STANDARD", license_type: "FREE", billing_cycle: null, activation_limit: 1, external_purchase_url: null, limits: { accounts: 10, groups: 5, presets: 1, tabsPerAccount: 1, devices: 1 }, purchaseVariants: [] };
    const page = await render([free, ...products()]);
    expect(page.querySelectorAll(".pricing-card")).toHaveLength(4);
    expect(page.querySelector(".pricing-card")?.textContent).toContain("Rp0");
    expect(page.querySelector(".pricing-card")?.textContent).toContain("1 perangkat");
  });
  it("shows Founder prices, future Standard references and factual global quota copy", async () => {
    const plans = products();
    const page = await render(plans);
    for (const plan of plans) {
      expect(page.textContent).toContain(formatRupiah(plan.current_price));
      expect(page.textContent).toContain(formatRupiah(plan.standard_price));
    }
    expect(page.textContent).toContain("100 pembelian berbayar pertama secara total");
    expect(page.textContent).not.toMatch(/slots remaining|sisa \d|countdown|only \d+ left/i);
  });
  it("shows Standard after cutover without stale Founder marketing", async () => {
    const plans = products(false);
    const page = await render(plans);
    expect(page.textContent).not.toContain(pricingContent.founder.title);
    for (const plan of plans) expect(page.textContent).toContain(formatRupiah(plan.standard_price));
    expect(page.textContent).toContain("Hemat 62%");
  });
  it("features Yearly only and shows 58% savings plus two devices on every PRO card", async () => {
    const page = await render(); const featured = page.querySelectorAll(".featured");
    expect(featured).toHaveLength(1); expect(featured[0].textContent).toContain("PRO Yearly");
    expect(featured[0].textContent).toContain("Pilihan tahunan"); expect(featured[0].textContent).toContain("Hemat 58%");
    expect([...page.querySelectorAll(".pricing-card")].every(card => card.textContent?.includes("2 perangkat"))).toBe(true);
    expect(page.textContent).not.toContain("999");
  });
  it("uses precise Lifetime and claim/first-start instructions", async () => {
    const page = await render(); expect(page.textContent).toContain("sekali bayar · tanpa langganan berulang");
    expect(page.textContent).toContain("Masa lisensi dimulai saat aktivasi Desktop pertama berhasil, bukan saat klaim di Portal");
    expect(page.querySelector('a[href="/account/license"]')).not.toBeNull();
    expect(page.textContent).not.toMatch(/forever guaranteed|lifetime support|all future products/i);
  });
  it("enables safe configured external CTA with opener protection", async () => {
    const page = await render(); const links = page.querySelectorAll('a[target="_blank"]');
    expect(links).toHaveLength(3); for (const link of links) expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(page.textContent).not.toContain("Coming Soon");
  });
  it.each([null, "javascript:alert(1)", "data:text/html,x", "http://store.test", "https://a:b@store.test"])("keeps invalid/missing URL %s unclickable", async url => {
    const page = await render(products(true, url));
    expect(page.querySelectorAll('a[target="_blank"]')).toHaveLength(0);
    expect(page.querySelectorAll("button:disabled")).toHaveLength(3);
  });
  it("formats Rupiah centrally with no fabricated invalid value", () => { expect(formatRupiah(19900)).toBe("Rp19.900"); expect(formatRupiah(0)).toBe("Rp0"); expect(formatRupiah(NaN)).toBe("—"); expect(safeExternalPurchaseUrl("file:///secret")).toBeNull(); });
  it("validates admin script syntax and guarded/manual controls without arbitrary price inputs", () => {
    const html = fs.readFileSync("web/admin/index.html", "utf8");
    for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) expect(() => new vm.Script(match[1])).not.toThrow();
    for (const text of ["MANUAL_RECONCILIATION", "not live-synced", "expected_revision", "confirm_decrease", "confirm_close", "COMMERCE_FOUNDER_CLOSED", 'value="2" min="1" max="999"']) expect(html).toContain(text);
    expect(html).not.toMatch(/id="(?:standard|founder)-price"|reset founder/i);
  });
});
