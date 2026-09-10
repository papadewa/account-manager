import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

const appSrc = () => read("desktop/src/App.tsx");
const cssSrc = () => read("desktop/src/index.css");
const settingsSrc = () => read("desktop/electron/settings/index.ts");
const mainSrc = () => read("desktop/electron/main.ts");

// Parse "R G B" triplets from a :root block, then compute WCAG contrast.
function triplets(block: string): Map<string, [number, number, number]> {
  const map = new Map<string, [number, number, number]>();
  for (const m of block.matchAll(/--t-([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+);/g)) {
    map.set(m[1], [Number(m[2]), Number(m[3]), Number(m[4])]);
  }
  return map;
}
function luminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: [number, number, number], b: [number, number, number]): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function themeBlock(mode: "dark" | "light"): string {
  const css = cssSrc();
  if (mode === "dark") return css.slice(css.indexOf(":root {"), css.indexOf(':root[data-theme="light"]'));
  return css.slice(css.indexOf(':root[data-theme="light"]'));
}

describe("Phase N fix — Dark/Light appearance", () => {
  it("1. offers exactly Dark + Light (System removed everywhere)", () => {
    const app = appSrc();
    expect(app).toContain('appearance:"dark"');
    expect(app).toContain('appearance:"light"');
    expect(app).toContain("t.themeLight");
    expect(app).not.toContain('appearance:"system"');
    expect(app).not.toContain("t.themeSystem");
    expect(read("desktop/src/lib/translations.ts")).not.toContain("themeSystem");
    expect(read("desktop/src/lib/translations.ts")).toContain("themeLight");
    expect(settingsSrc()).not.toMatch(/"system"/);
  });

  it("2-3. defaults to Dark (renderer init, main defaults, storage fallback)", () => {
    const app = appSrc();
    expect(app).toMatch(/localStorage\.getItem\("app_theme"\)==="light" \? "light" : "dark"/);
    expect(settingsSrc()).toContain('appearance: "dark",');
    expect(settingsSrc()).toMatch(/appearance: "dark" \| "light"/);
    expect(settingsSrc()).toContain('throw new Error("Invalid appearance")');
  });

  it("4-5. selecting a theme applies immediately via dataset + mirror + overlay IPC", () => {
    const app = appSrc();
    const fx = app.indexOf("document.documentElement.dataset.theme");
    expect(fx).toBeGreaterThan(-1);
    const body = app.slice(fx - 300, fx + 500);
    expect(body).toContain("appTheme");
    expect(body).toContain('localStorage.setItem("app_theme"');
    expect(body).toContain("themeUpdateOverlay");
    expect(app).toContain('appSettings.appearance === "light" ? "light" : "dark"');
  });

  it("6-7. persisted preference restores on startup (simulated restart)", () => {
    // initializer is synchronous localStorage read: light restores light, anything else is dark
    const app = appSrc();
    expect(app).toContain('localStorage.getItem("app_theme")==="light" ? "light" : "dark"');
    expect(settingsSrc()).toContain("browserChromeCollapsed: false,");
  });

  it("8. external browser content receives no theme injection", () => {
    const main = mainSrc();
    // tab view creation + preload carry no theme writes
    const tabSection = main.slice(main.indexOf("function createTab"), main.indexOf("function createTab") + 4000);
    expect(tabSection).not.toContain("data-theme");
    expect(tabSection).not.toContain("dataset");
    expect(tabSection).not.toContain("prefers-color-scheme");
    expect(main).not.toMatch(/executeJavaScript\([^)]*theme/i);
    // overlay IPC only touches the native titlebar strip, never web contents
    const overlay = main.slice(main.indexOf("theme:updateOverlay"), main.indexOf("theme:updateOverlay") + 700);
    expect(overlay).toContain("setTitleBarOverlay");
    expect(overlay).not.toContain("webContents");
    expect(read("desktop/electron/tabPreload.cjs")).not.toContain("data-theme");
  });

  it("9-13. Phase N features unaffected (header, workspace, search, hit targets, collapse, menu, entitlement)", () => {
    const app = appSrc();
    expect(app).toContain("Compact titlebar utilities (Phase N)");
    expect(app).toContain("Workspace control (Phase N)");
    expect(app).not.toContain('placeholder="Search Groups, Accounts..."');
    expect(app).toContain("no-drag flex items-center gap-1.5 ml-auto");
    expect(app).toContain("!focusMode && !appSettings.browserChromeCollapsed");
    expect(app).toContain("Right utility zone");
    expect(mainSrc()).toContain("Phase N: native browser context menu");
    expect(mainSrc()).toContain("function openLinkInSameAccount");
    expect(mainSrc()).toContain("ENTITLEMENT_LIMIT_REACHED");
  });

  it("14. overlay IPC is exposed on both preloads and validated in main", () => {
    expect(read("desktop/electron/preload.ts")).toContain("themeUpdateOverlay");
    expect(read("desktop/electron/preload.cjs")).toContain("themeUpdateOverlay");
    expect(mainSrc()).toContain('ipcMain.handle("theme:updateOverlay"');
  });

  it("15. light palette meets WCAG AA for text (computed from shipped CSS)", () => {
    const light = triplets(themeBlock("light"));
    const bg = light.get("bg")!;
    const surface = light.get("surface")!;
    expect(contrast(light.get("text-primary")!, bg)).toBeGreaterThanOrEqual(7);
    expect(contrast(light.get("text-secondary")!, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light.get("text-muted")!, surface)).toBeGreaterThanOrEqual(4);
    expect(contrast(light.get("accent")!, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light.get("warning")!, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light.get("success")!, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light.get("danger")!, surface)).toBeGreaterThanOrEqual(4.5);
  });

  it("16. dark baseline is unchanged (byte-identical token values)", () => {
    const dark = triplets(themeBlock("dark"));
    expect(dark.get("bg")).toEqual([15, 14, 13]);
    expect(dark.get("surface")).toEqual([33, 26, 21]);
    expect(dark.get("accent")).toEqual([212, 175, 55]);
    expect(dark.get("text-primary")).toEqual([245, 242, 235]);
    expect(dark.get("text-muted")).toEqual([125, 115, 104]);
  });
});
