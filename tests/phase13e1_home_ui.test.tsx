// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import Database from "better-sqlite3";
import { HomePage } from "../web/public/src/pages/public/HomePage";
import { FeaturesPage } from "../web/public/src/pages/public/FeaturesPage";
import { MarketingImage } from "../web/public/src/components/MarketingImage";
import { api } from "../web/public/src/api/client";
import { AuthProvider } from "../web/public/src/app/AuthContext";
import { RouterProvider } from "../web/public/src/app/router";
import { homeContent } from "../web/public/src/content/homeContent";
import { featuresContent } from "../web/public/src/content/featuresContent";
import { faqContent } from "../web/public/src/content/faqContent";
import { pricingContent } from "../web/public/src/content/pricingContent";
import { CommercePricingService } from "../web/server/src/services/commercePricingService";
import { runMigrations } from "../web/server/src/database/migrations";
import type { PublicPlanDto } from "../shared/api-types";

const read = (file: string) => fs.readFileSync(file, "utf8");
const sectionOrder = ["hero", "problem", "reframe", "transformation", "overview", "capabilities", "privacy", "free", "growth", "pricing", "proof", "social", "coffee", "faq", "final"];
let root: Root, host: HTMLDivElement;
const restores: Array<() => void> = [];
function replace<T, K extends keyof T>(object: T, key: K, value: T[K]) {
  const old = object[key]; restores.push(() => { object[key] = old; }); object[key] = value;
}
function officialPlans(): PublicPlanDto[] {
  const db = new Database(":memory:");
  try { runMigrations(db); return new CommercePricingService(db).publicPlans(); } finally { db.close(); }
}
async function render(plans: PublicPlanDto[] | Error = officialPlans(), page = <HomePage />) {
  const spy = vi.spyOn(api, "plans");
  if (plans instanceof Error) spy.mockRejectedValue(plans); else spy.mockResolvedValue(plans);
  vi.spyOn(api, "session").mockRejectedValue(new Error("Unauthenticated test visitor"));
  await act(async () => { root.render(<RouterProvider><AuthProvider>{page}</AuthProvider></RouterProvider>); });
  return host;
}
const section = (id: string) => host.querySelector(`[data-section="${id}"]`)!;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("scrollTo", vi.fn());
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); restores.splice(0).reverse().forEach(restore => restore()); });

describe("Phase 13E.1 — communication and authoritative pricing", () => {
  it("preserves all fifteen sections in the requested narrative order", async () => {
    await render(); expect([...host.querySelectorAll("[data-section]")].map(el => el.getAttribute("data-section"))).toEqual(sectionOrder);
  });
  it("renders one problem-led hero and centralized onboarding microcopy", async () => {
    await render(); expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(host.querySelector("h1")?.textContent).toBe(homeContent.hero.heading + homeContent.hero.emphasis);
    expect(section("hero").textContent).toContain(homeContent.hero.microcopy);
  });
  it("links primary CTA to download and secondary to the actual focusable overview", async () => {
    await render(); expect(section("hero").querySelector('a[href="/download"]')?.textContent).toBe("Download Gratis");
    expect(section("hero").querySelector('a[href="#cara-kerja"]')?.textContent).toBe("Lihat Cara Kerjanya");
    expect(host.querySelector("#cara-kerja")?.getAttribute("tabindex")).toBe("-1");
  });
  it("recognizes repeated logins, identity confusion, scattered tabs and rebuilding work", async () => {
    await render(); expect(section("problem").querySelectorAll("article")).toHaveLength(4);
    for (const item of homeContent.problem.items) expect(section("problem").textContent).toContain(item.title);
  });
  it("reframes the product as a workspace before transformation", async () => {
    await render(); expect(section("reframe").textContent).toContain("Satu website. Beberapa akun. Tetap terpisah.");
    expect(section("reframe").textContent).toContain("akun yang terdaftar pada website yang sama");
  });
  it("makes before/after understandable without color", async () => {
    await render(); const compare = section("transformation");
    expect(compare.querySelectorAll("h3")).toHaveLength(2); expect(compare.querySelectorAll("ul")).toHaveLength(2);
    expect(compare.textContent).toContain("SEBELUM"); expect(compare.textContent).toContain("DENGAN ACCOUNT MANAGER");
    expect(compare.querySelectorAll("li")).toHaveLength(8);
  });
  it("shows one overview visual and places factual product proof after privacy", async () => {
    await render(); expect(section("overview").querySelectorAll("figure")).toHaveLength(1);
    expect(section("overview").querySelectorAll(".visual-annotations li")).toHaveLength(5);
    expect(section("privacy").nextElementSibling).toBe(section("free"));
    expect(section("pricing").nextElementSibling).toBe(section("proof"));
    expect(section("proof").querySelectorAll("li")).toHaveLength(6);
    expect(section("proof").textContent).toContain("Pembaruan otomatis");
    expect(section("overview").querySelector(".product-proof-list")).toBeNull();
  });
  it("places the voluntary coffee moment near the end before FAQ", async () => {
    await render(); expect(section("social").nextElementSibling).toBe(section("coffee"));
    expect(section("coffee").nextElementSibling).toBe(section("faq"));
    expect(section("coffee").querySelector("h2")?.textContent).toBe(homeContent.coffee.heading);
  });
  it("frames support as voluntary while respecting a visitor who stays on FREE", async () => {
    await render(); const text = section("coffee").textContent!;
    expect(text).toContain("secangkir kopi"); expect(text).toContain("Harga, masa lisensi, dan batas setiap paket");
    expect(text).toContain("Tetap gunakan FREE selama sesuai kebutuhan");
    expect(text).not.toMatch(/cuma seharga kopi|masa tidak mau|kalau benar-benar mendukung|wajib|harus mendukung|must support|rasa bersalah|pengorbanan|kesulitan hidup|donasi/i);
  });
  it("provides a lightweight lazy coffee illustration with accessible description", async () => {
    await render(); const coffee = section("coffee");
    expect(coffee.querySelector('[data-visual-id="DEVELOPER_COFFEE_NIGHT"]')).not.toBeNull();
    expect(coffee.querySelector('img')?.alt).toContain("pengembang, laptop, kopi dan camilan");
    expect(coffee.querySelector('img')?.getAttribute("loading")).toBe("lazy");
    expect(coffee.querySelectorAll("video,iframe")).toHaveLength(0);
    expect(coffee.textContent).not.toContain("DEVELOPER_COFFEE_NIGHT");
  });
  it("allows coffee heading, copy, microcopy, CTA and illustration ID to change in content only", async () => {
    const plans = officialPlans(), before = JSON.stringify(plans);
    replace(homeContent.coffee, "heading", "Judul kopi pilihan owner");
    replace(homeContent.coffee, "mainCopy", "Pesan dukungan pilihan owner");
    replace(homeContent.coffee, "supportingCopy", "Penjelasan pilihan owner");
    replace(homeContent.coffee, "microcopy", "Humor pilihan owner");
    replace(homeContent.coffee, "ctaLabel", "Lihat pilihan saya");
    replace(homeContent.coffee, "illustrationId", "PRESET_DEMO");
    await render(plans);
    for (const text of ["Judul kopi pilihan owner", "Pesan dukungan pilihan owner", "Penjelasan pilihan owner", "Humor pilihan owner", "Lihat pilihan saya"]) expect(section("coffee").textContent).toContain(text);
    expect(section("coffee").querySelector('[data-visual-id="PRESET_DEMO"]')).not.toBeNull();
    expect(section("coffee").querySelector('a[href="/pricing"]')).not.toBeNull();
    expect(JSON.stringify(plans)).toBe(before);
  });
  it("keeps coffee copy and price values out of its rendering logic", () => {
    const page = read("web/public/src/pages/public/HomePage.tsx");
    for (const value of [homeContent.coffee.heading, homeContent.coffee.mainCopy, homeContent.coffee.supportingCopy, homeContent.coffee.ctaLabel]) expect(page).not.toContain(value);
    expect(page).toContain("id={copy.coffee.illustrationId}");
    expect(JSON.stringify(homeContent.coffee)).not.toMatch(/Rp\s*\d|\b\d{4,}\b|https?:|activation_limit|billing_cycle|product_code|founder_/);
  });
  it("keeps coffee CTA as an internal optional navigation, not a payment action", async () => {
    await render(); const links = section("coffee").querySelectorAll("a");
    expect(links).toHaveLength(1); expect(links[0].getAttribute("href")).toBe("/pricing");
    expect(links[0].tabIndex).toBe(0); expect(section("coffee").textContent).not.toMatch(/Rp\s*\d/);
  });
  it("keeps the coffee narrative available even when the API is offline", async () => {
    await render(new Error("offline")); expect(section("coffee").textContent).toContain(homeContent.coffee.mainCopy);
    expect(section("coffee").querySelector("button:disabled")).toBeNull();
    expect(section("pricing").textContent).not.toMatch(/Rp\s*\d/);
  });
  it("displays the actual public PRO two-device allowance without hardcoding it in copy", async () => {
    await render(); expect(section("faq").textContent).toContain("PRO publik mendukung 2 perangkat aktif");
    expect(read("web/public/src/content/faqContent.ts")).toContain("{proDevices}");
  });
  it("orders six benefits around implemented product capabilities", async () => {
    await render(); expect([...section("capabilities").querySelectorAll("h3")].map(el => el.textContent)).toEqual(featuresContent.items.map(item => item.title));
    expect(section("capabilities").textContent).toContain("Situs tetap dapat meminta login ulang");
  });
  it("shows FREE Rp0 and all five authoritative limits as a usable non-timed tier", async () => {
    await render(); const free = section("free");
    for (const text of ["Rp0", "5 GROUP", "10 AKUN", "1 PRESET", "1 TAB BROWSER per AKUN", "1 perangkat", "FREE bukan trial berbatas waktu"]) expect(free.textContent).toContain(text);
  });
  it("updates FREE limits and device counts from API without copy edits", async () => {
    const plans = officialPlans(); plans[0] = { ...plans[0], current_price: 123, activation_limit: 3, limits: { groups: 8, accounts: 17, presets: 4, tabsPerAccount: 6, devices: 999 } };
    await render(plans); for (const value of ["Rp123", "8 GROUP", "17 AKUN", "4 PRESET", "6 TAB BROWSER", "3 perangkat"]) expect(section("free").textContent).toContain(value);
    expect(section("free").textContent).not.toContain("999");
  });
  it("places natural growth before a concise pricing preview", async () => {
    await render(); expect(section("growth").querySelectorAll("ol li")).toHaveLength(4);
    expect(section("growth").textContent).toContain("Sudah nyaman dengan FREE");
    expect(section("pricing").querySelector(".pricing-grid")).toBeNull();
    expect(section("pricing").querySelector('a[href="/pricing"]')).not.toBeNull();
  });
  it("shows Founder preview using API current price, not standard fallback", async () => {
    const plans = officialPlans(); plans[1].current_price = 12345;
    await render(plans); expect(section("pricing").textContent).toContain("Rp12.345");
    expect(section("pricing").textContent).toContain(pricingContent.founder.title); expect(section("pricing").textContent).not.toContain("Rp19.900");
  });
  it("reflects Standard mode and API billing period without Founder leftovers", async () => {
    const plans = officialPlans(); plans[1] = { ...plans[1], current_price: plans[1].standard_price, pricing_mode: "STANDARD", billing_cycle: "YEARLY" };
    await render(plans); expect(section("pricing").textContent).toContain("Rp19.900"); expect(section("pricing").textContent).toContain("per tahun"); expect(section("pricing").textContent).not.toContain("Founder");
  });
  it.each([[], new Error("offline")])("fails closed when prices are absent or API is unavailable (%s)", async value => {
    await render(value); expect(host.textContent).not.toMatch(/Rp[\d.]+/);
    expect(section("free").textContent).toContain(homeContent.data.unavailable);
    expect(section("faq").textContent).toContain("Batas perangkat paket belum dapat dimuat");
    expect(section("free").querySelector('a[href="/download"]')).not.toBeNull();
  });
  it("recovers both pricing surfaces through one retry", async () => {
    await render(new Error("offline")); vi.mocked(api.plans).mockResolvedValue(officialPlans());
    await act(async () => { (section("free").querySelector("button") as HTMLButtonElement).click(); });
    expect(section("free").textContent).toContain("Rp0"); expect(section("pricing").textContent).toContain("Rp15.900");
  });
  it("distinguishes local browser data, platform identity and website authentication", async () => {
    await render(); const text = section("privacy").textContent!;
    for (const phrase of ["DI PERANGKAT ANDA", "DI SERVER ACCOUNT MANAGER", "Identitas akun Portal", "Situs yang Anda buka tetap menerima data", "Login Portal memakai session tersendiri"]) expect(text).toContain(phrase);
  });
  it("keeps social proof inactive and publishes no invented testimonials", async () => {
    await render(); expect(section("social").hasAttribute("hidden")).toBe(true);
    expect(section("social").querySelector('[data-visual-id="SOCIAL_PROOF"]')?.hasAttribute("hidden")).toBe(true);
    expect(host.querySelectorAll("blockquote")).toHaveLength(0);
    expect(host.textContent).not.toMatch(/\d[,.]?\d*\s*(pengguna|reviews|bintang)|dipercaya oleh|testimoni palsu/i);
  });
  it("covers all twelve FAQ objections and server-derived PRO device capacity", async () => {
    const plans = officialPlans(); plans[1].activation_limit = 7; await render(plans);
    expect(section("faq").querySelectorAll("details")).toHaveLength(12);
    expect([...section("faq").querySelectorAll("summary")].map(el => el.textContent)).toEqual(faqContent.map(item => item.question));
    expect(section("faq").textContent).toContain("7 perangkat aktif");
  });
  it("states activation, expiry, Lifetime and compatibility limitations honestly", async () => {
    await render(); const faq = section("faq").textContent!;
    for (const phrase of ["bukan saat klaim di Portal", "kembali mengikuti batas FREE", "tidak menghapus data workspace", "tanpa tanggal kedaluwarsa berbasis waktu", "Tidak ada jaminan kompatibilitas", "Chrome Web Store belum didukung", "AKUN yang sama memakai session"]) expect(faq).toContain(phrase);
    expect(host.textContent).not.toMatch(/cloud sync|macOS|Linux|unlimited devices|bypass|farm credits|100x|militer|unhackable|AI integration|TokoTelegram sync|team collaboration/i);
  });
  it("ends with exactly two consistent CTAs", async () => {
    await render(); const links = [...section("final").querySelectorAll("a")];
    expect(links.map(el => [el.textContent, el.getAttribute("href")])).toEqual([["Download Gratis", "/download"], ["Lihat Harga PRO", "/pricing"]]);
  });
});

describe("Phase 13E.1 — customization, performance and accessibility contracts", () => {
  it("allows hero, narrative, CTA, feature and FAQ edits without business-data changes", async () => {
    const plans = officialPlans(), before = JSON.stringify(plans);
    replace(homeContent.hero, "heading", "Judul pilihan owner"); replace(homeContent.hero, "primaryCta", "Unduh pilihan owner");
    replace(homeContent.problem, "heading", "Masalah pilihan owner"); replace(featuresContent.items[0], "title", "Manfaat pilihan owner");
    replace(faqContent[0], "answer", "Jawaban pilihan owner");
    await render(plans);
    for (const text of ["Judul pilihan owner", "Unduh pilihan owner", "Masalah pilihan owner", "Manfaat pilihan owner", "Jawaban pilihan owner", "Rp15.900"]) expect(host.textContent).toContain(text);
    expect(JSON.stringify(plans)).toBe(before);
  });
  it("shares the same benefit copy with the features route", async () => {
    replace(featuresContent.items[0], "title", "Manfaat terpusat"); await render([], <FeaturesPage />);
    expect(host.textContent).toContain("Manfaat terpusat");
  });
  it("keeps numeric commerce values and purchase URLs out of marketing content", () => {
    for (const file of ["homeContent", "faqContent", "featuresContent", "visualContent", "pricingContent"]) {
      const text = read(`web/public/src/content/${file}.ts`);
      expect(text).not.toMatch(/15900|79900|129900|19900|89900|149900|current_price|standard_price|activation_limit|external_purchase_url|founder_purchase_count/);
    }
    expect(pricingContent.products.PRO_YEARLY.badge).toBe("Pilihan tahunan");
  });
  it("keeps homepage marketing strings out of React components", () => {
    const text = read("web/public/src/pages/public/HomePage.tsx");
    for (const phrase of [homeContent.hero.heading, homeContent.problem.heading, homeContent.free.heading, homeContent.final.primaryCta]) expect(text).not.toContain(phrase);
    expect(text).toContain("free.current_price"); expect(text).toContain("monthly.current_price");
  });
  it("preserves every visual ID with local optimized images and no video or embed", async () => {
    await render(); const ids = [...host.querySelectorAll("[data-visual-id]")].map(el => el.getAttribute("data-visual-id"));
    expect(ids).toEqual(expect.arrayContaining(["PRODUCT_HERO", "WORKFLOW_BEFORE_AFTER", "MAIN_PRODUCT_OVERVIEW", "DEVELOPER_COFFEE_NIGHT", "PRESET_DEMO", "EXTENSION_DEMO", "SOCIAL_PROOF"]));
    expect(host.querySelectorAll("img")).toHaveLength(7);
    expect(host.querySelectorAll("video,iframe")).toHaveLength(0);
    for (const img of host.querySelectorAll("img")) expect(img.getAttribute("src")).toMatch(/^\/(marketing|screenshots)\/.+\.webp$/);
    expect(host.textContent).not.toMatch(/PRODUCT_HERO|asset missing|MAIN_PRODUCT_OVERVIEW/);
    expect(read("web/public/src/marketing.css")).not.toContain("url(");
  });
  it("requires accessible alt text and dimensions, defaults future assets to lazy AVIF/WebP", () => {
    const markup = renderToStaticMarkup(<MarketingImage asset="/screenshots/overview" alt="Akun dan tab terpisah" width={1280} height={720} />);
    expect(markup).toContain('loading="lazy"'); expect(markup).toContain('fetchPriority="auto"');
    expect(markup).toContain('type="image/avif"'); expect(markup).toContain('width="1280"'); expect(markup).toContain('height="720"');
    for (const size of [480, 768, 1280]) expect(markup).toContain(`/screenshots/overview-${size}.webp ${size}w`);
    expect(markup).toContain('alt="Akun dan tab terpisah"'); expect(markup).toContain('sizes="(max-width: 640px)');
  });
  it("uses eager/high priority only for explicitly critical future images", () => {
    const markup = renderToStaticMarkup(<MarketingImage asset="/marketing/hero" alt="Workspace" width={1280} height={720} critical />);
    expect(markup).toContain('loading="eager"'); expect(markup).toContain('fetchPriority="high"');
  });
  it("adds no marketing carousel, animation dependency or blocking font fetch", () => {
    const sources = ["web/public/src/pages/public/HomePage.tsx", "web/public/src/components/MarketingVisual.tsx", "web/public/src/marketing.css", "web/public/src/styles.css"].map(read).join("\n");
    expect(sources).not.toMatch(/swiper|slick-carousel|framer-motion|autoPlay|autoplay|fonts.googleapis|@font-face|desktop\/public/);
    expect(read("web/public/src/styles.css")).toContain("system-ui");
    expect(read("web/public/src/components/MarketingVisual.tsx")).toContain('from "lucide-react"');
  });
  it.each(["980px", "640px"])("defines responsive layouts at %s without reordering the narrative", breakpoint => {
    const css = read("web/public/src/marketing.css"); expect(css).toContain(`@media(max-width:${breakpoint})`);
    expect(css).not.toMatch(/\border\s*:|row-reverse|column-reverse/);
    expect(css).toContain("grid-template-columns:1fr");
  });
  it("preserves semantic heading structure and native keyboard controls", async () => {
    await render(); const headings = [...host.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(el => !el.closest("[hidden]"));
    let previous = 0; for (const heading of headings) { const level = Number(heading.tagName.slice(1)); expect(level - previous).toBeLessThanOrEqual(1); previous = level; }
    for (const summary of section("faq").querySelectorAll("summary")) expect(summary.parentElement?.tagName).toBe("DETAILS");
    for (const link of host.querySelectorAll("a")) expect(link.tabIndex).toBe(0);
  });
  it("preserves visible focus, reduced motion and readable body type", () => {
    const css = read("web/public/src/marketing.css");
    expect(css).toContain(":focus-visible"); expect(css).toContain("@media(prefers-reduced-motion:reduce)");
    expect(css).toContain("animation:none!important"); expect(css).toContain("font-size:1rem");
    expect(css).toContain("scroll-margin-top:100px");
  });
  it("does not force a body width wider than the available mobile content viewport", () => {
    const css = read("web/public/src/styles.css");
    expect(css).toMatch(/body\s*\{[^}]*min-width:\s*0;/);
    expect(css).not.toMatch(/body\s*\{[^}]*min-width:\s*320px/);
  });
});
