// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import assets from "../web/public/src/content/marketingAssets.generated.json";
import { MarketingVisual, WorkflowImage } from "../web/public/src/components/MarketingVisual";
import { MarketingImage } from "../web/public/src/components/MarketingImage";
import { marketingVisuals } from "../web/public/src/content/marketingVisuals";
import { visualContent } from "../web/public/src/content/visualContent";

const root = path.resolve("web/public");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const parse = (jsx: React.ReactNode) => { const host = document.createElement("div"); host.innerHTML = renderToStaticMarkup(jsx); return host; };
const ids = Object.keys(marketingVisuals) as Array<keyof typeof marketingVisuals>;

describe("Phase 13E.2 — real asset mapping and product truth", () => {
  it.each(ids)("replaces %s with one image and no mock placeholder", id => {
    const dom = parse(<MarketingVisual id={id} />);
    expect(dom.querySelectorAll("img")).toHaveLength(1);
    expect(dom.querySelectorAll(".workspace-mock,.mini-visual,.coffee-symbols")).toHaveLength(0);
    expect(dom.querySelector("figure")?.dataset.visualId).toBe(id);
    expect(dom.querySelector("img")?.alt).toBe(visualContent.real[id].alt);
  });
  it("maps before/after to illustration-only crop then unaltered real product crop", () => {
    expect(assets.before.source).toContain("WORKFLOW_BEFORE_AFTER.png");
    expect(assets.before.crop).toEqual([0, 110, 690, 440]);
    expect(assets.overviewDetail.source).toContain("MAIN_PRODUCT_OVERVIEW.PNG");
    for (const side of ["before", "after"] as const) expect(parse(<WorkflowImage side={side} />).querySelector("img")?.getAttribute("loading")).toBe("lazy");
  });
  it("keeps social proof hidden even if children are accidentally supplied", () => {
    const dom = parse(<MarketingVisual id="SOCIAL_PROOF"><img src="/fake-review.png" /></MarketingVisual>);
    expect(dom.querySelector("[data-visual-id]")?.hasAttribute("hidden")).toBe(true);
    expect(dom.querySelector("img")).toBeNull();
  });
  it("reuses the real overview for hero instead of a retouched UI composition", () => {
    expect(marketingVisuals.PRODUCT_HERO.asset).toBe(assets.overview);
    expect(marketingVisuals.MAIN_PRODUCT_OVERVIEW.asset).toBe(assets.overview);
    expect(assets.overview.source).toContain("MAIN_PRODUCT_OVERVIEW.PNG");
  });
  it("maps Preset to real existing-account UI rather than fabricated accounts", () => {
    expect(assets.preset.source).toContain("PRESET_DEMO.PNG");
    expect(visualContent.real.PRESET_DEMO.caption).toContain("akun yang sudah ada");
  });
  it("maps Extension to real empty-state unpacked management and discloses PRO", () => {
    expect(assets.extension.source).toContain("EXTENSION_DEMO.PNG");
    expect(visualContent.real.EXTENSION_DEMO.alt).toContain("Install Unpacked Extension");
    expect(visualContent.real.EXTENSION_DEMO.caption).toContain("memerlukan PRO");
  });
  it("never publishes rejected combined UI or unoptimized masters", () => {
    for (const file of ["PRODUCT_HERO.png", "WORKFLOW_BEFORE_AFTER.png", "MAIN_PRODUCT_OVERVIEW.PNG", "DEVELOPER_COFFEE_NIGHT.png", "PRESET_DEMO.PNG", "EXTENSION_DEMO.PNG", "Presets Extension visuals.png"]) {
      expect(fs.existsSync(path.join(root, "public", file))).toBe(false);
      expect(fs.existsSync(path.join(root, "asset-sources/phase13e2", file))).toBe(true);
    }
    expect(JSON.stringify(assets)).not.toContain("Presets Extension visuals.png");
  });
  it("retains source checksums and deterministic crop provenance", () => {
    for (const asset of Object.values(assets)) expect(createHash("sha256").update(fs.readFileSync(path.join(root, asset.source))).digest("hex")).toBe(asset.sourceSha256);
  });
});

describe("Phase 13E.2 — transfer, responsive delivery and accessibility", () => {
  it.each(Object.keys(assets) as Array<keyof typeof assets>)("serves verified AVIF/WebP variants for %s without upscaling", key => {
    const asset = assets[key];
    for (const format of ["avif", "webp"] as const) for (const variant of asset[format]) {
      const bytes = fs.readFileSync(path.join(root, "public", variant.src));
      expect(bytes.length).toBe(variant.bytes);
      expect(variant.src).toContain(createHash("sha256").update(bytes).digest("hex").slice(0, 12));
      expect(variant.width).toBeLessThanOrEqual(asset.width);
      expect(variant.height).toBe(Math.round(asset.height * variant.width / asset.width));
      expect(variant.bytes).toBeLessThan(300_000);
      if (format === "webp") expect(bytes.subarray(8, 12).toString()).toBe("WEBP");
      else expect(bytes.subarray(4, 12).toString()).toBe("ftypavif");
    }
  });
  it("sets eager/high on hero alone and lazy/auto on all secondary visuals", () => {
    for (const id of ids) {
      const img = parse(<MarketingVisual id={id} />).querySelector("img")!;
      expect(img.getAttribute("loading")).toBe(id === "PRODUCT_HERO" ? "eager" : "lazy");
      expect(img.getAttribute("fetchPriority")).toBe(id === "PRODUCT_HERO" ? "high" : "auto");
    }
  });
  it("reserves desktop and mobile intrinsic dimensions before image download", () => {
    const dom = parse(<MarketingVisual id="PRODUCT_HERO" />);
    expect(dom.querySelector("img")?.getAttribute("width")).toBe(String(assets.overview.width));
    for (const source of dom.querySelectorAll('source[media]')) {
      expect(source.getAttribute("width")).toBe("840"); expect(source.getAttribute("height")).toBe("850");
    }
    expect(read("src/marketing.css")).toContain("aspect-ratio:840 / 850");
  });
  it("keeps short screenshots at their native size rather than invented 1280 variants", () => {
    expect(assets.preset.webp.map(v => v.width)).toEqual([481]);
    expect(assets.extension.webp.map(v => v.width)).toEqual([480, 785]);
  });
  it("provides AVIF then WebP art direction without duplicate image elements", () => {
    const dom = parse(<MarketingVisual id="PRODUCT_HERO" />);
    expect([...dom.querySelectorAll("source")].map(s => s.type)).toEqual(["image/avif", "image/webp", "image/avif"]);
    expect(dom.querySelectorAll("img")).toHaveLength(1);
    for (const source of dom.querySelectorAll("source")) expect(source.sizes).toContain("max-width");
  });
  it("provides a keyboard-accessible popup trigger without a new-tab link", () => {
    for (const id of ["PRODUCT_HERO", "MAIN_PRODUCT_OVERVIEW", "PRESET_DEMO", "EXTENSION_DEMO"] as const) {
      const dom = parse(<MarketingVisual id={id} />);
      const trigger = dom.querySelector("button")!;
      expect(trigger.tabIndex).toBe(0);
      expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
      expect(trigger.querySelector("img")).not.toBeNull();
      expect(dom.querySelector("a.visual-enlarge")).toBeNull();
      expect(dom.textContent).not.toContain("tab baru");
    }
  });
  it("retains HTML before/after copy and before-first mobile order", () => {
    const source = read("src/pages/public/HomePage.tsx");
    expect(source.indexOf('side="before"')).toBeLessThan(source.indexOf('side="after"'));
    expect(source).toContain("copy.transformation.before.map"); expect(source).toContain("copy.transformation.after.map");
    expect(read("src/marketing.css")).toContain(".transformation-grid,.free-section");
  });
  it("keeps essential coffee messaging in editable HTML with no new image CTA", () => {
    expect(read("src/pages/public/HomePage.tsx")).toContain("copy.coffee.mainCopy");
    expect(parse(<MarketingVisual id="DEVELOPER_COFFEE_NIGHT" />).querySelector("a")).toBeNull();
  });
  it("allows explicitly decorative images to use empty alt without invented text", () => {
    expect(parse(<MarketingImage asset={assets.before} alt="" />).querySelector("img")?.getAttribute("alt")).toBe("");
  });
  it("does not preload below-fold assets or import client-side processing dependencies", () => {
    const source = ["src/components/MarketingVisual.tsx", "src/components/MarketingImage.tsx", "index.html"].map(read).join("\n");
    expect(source).not.toMatch(/rel=["']preload|sharp|pillow|swiper|carousel|<video|<iframe/);
  });
  it("keeps asset mapping separate from authoritative commerce and social metadata", () => {
    const source = ["src/content/marketingVisuals.ts", "src/components/MarketingImage.tsx"].map(read).join("\n");
    expect(source).not.toMatch(/current_price|activation_limit|founder_purchase_count|external_purchase_url|og:image|canonical/);
  });
  it("preserves focus, contrast tokens and reduced-motion constraints", () => {
    const css = read("src/marketing.css");
    expect(css).toContain(":focus-visible"); expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("var(--gold-2)"); expect(css).not.toContain("url(");
  });
});
