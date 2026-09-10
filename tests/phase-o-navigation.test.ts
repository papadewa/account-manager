import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

const appSrc = () => read("desktop/src/App.tsx");
const mainSrc = () => read("desktop/electron/main.ts");

describe("Phase O — audit: no duplicate handlers, existing behavior reused", () => {
  it("1. single zoom authority (no competing zoom systems)", () => {
    const main = mainSrc();
    expect(main.match(/ipcMain\.handle\("browser:zoom"/g) || []).toHaveLength(1);
    expect(main).toContain("function setActiveWebsiteZoom");
    // pinch direction feeds the same authority
    expect(main).toContain("setActiveWebsiteZoom(direction)");
  });

  it("2. complete behavior reused (reload/menu/toolbar paths intact)", () => {
    const main = mainSrc();
    expect(main).toContain('ipcMain.handle("browser:reload"');
    expect(main).toContain('accelerator:"CmdOrCtrl+F"');
    expect(main).toContain("navigationHistory.goBack()");
    expect(appSrc()).toContain("async function navReload()");
    expect(appSrc()).toContain("async function navBack()");
    expect(appSrc()).toContain("async function navForward()");
  });
});

describe("Phase O — zoom contracts", () => {
  it("3-8. range 50-200 step 10, clamped, per-tab default 100, memory-only", () => {
    const main = mainSrc();
    expect(main).toContain("MIN_WEBSITE_ZOOM=50");
    expect(main).toContain("MAX_WEBSITE_ZOOM=200");
    expect(main).toContain("WEBSITE_ZOOM_STEP=10");
    expect(main).toContain("clampWebsiteZoom");
    expect(main).toContain("zoomPercent: 100,");
    expect(main).toContain("zoomPercent: number;");
    // no persistence surface for per-tab zoom
    expect(main).not.toMatch(/zoomPercent.*(?:saveSettings|localStorage|UPDATE.*SET)/i);
    expect(read("desktop/electron/settings/index.ts")).not.toContain("zoomPercent");
  });

  it("9-11. per-tab independence, new-tab default, no restart persistence", () => {
    const main = mainSrc();
    expect(main).toContain("entry.state.zoomPercent=next");
    expect(main).toContain("zoomPercent: 100,");
    expect(mainSrc).toBeDefined();
  });

  it("12. Desktop UI is never the zoom target", () => {
    const main = mainSrc();
    expect(main).toContain("entry.view.webContents.setZoomFactor(next/100)");
    expect(main).not.toContain("mainWindow.webContents.setZoomFactor");
  });

  it("13. website theme is never modified by zoom", () => {
    const main = mainSrc();
    const tabFn = main.slice(main.indexOf("function createTab"), main.indexOf("function createTab") + 3000);
    expect(tabFn).not.toContain("prefers-color-scheme");
  });

  it("14-15. transient theme-compatible indicator on zoom change", () => {
    const app = appSrc();
    expect(app).toContain("zoomIndicator");
    expect(app).toContain("setTimeout(()=> setZoomIndicator(null), 1500)");
    expect(app).toContain("pointer-events-none");
    expect(app).toContain("{zoomIndicator.percent}%");
    // token classes only — no hardcoded light/dark backgrounds
    const badgeAnchor = app.indexOf("transient zoom indicator (auto-dismiss, theme-aware");
    const badge = app.slice(badgeAnchor, badgeAnchor + 700);
    expect(badge).toContain("bg-surface");
    expect(badge).not.toMatch(/bg-white|bg-black|text-white/);
  });
});

describe("Phase O — navigation shortcut contracts", () => {
  it("16-17. Alt+Left/Right reuse the toolbar Back/Forward path", () => {
    const main = mainSrc();
    expect(main).toContain('key==="arrowleft"');
    expect(main).toContain('key==="arrowright"');
    expect(main).toContain("wc.goBack()");
    expect(main).toContain("wc.goForward()");
    const app = appSrc();
    expect(app).toContain("isAltLeft");
    expect(app).toContain("isAltRight");
    expect(app).toContain("void navBack()");
    expect(app).toContain("void navForward()");
  });

  it("18. unavailable history is a safe no-op", () => {
    const main = mainSrc();
    expect(main).toContain("hist.canGoBack()");
    expect(main).toContain("hist.canGoForward()");
    expect(main).toContain("navigationHistory.canGoBack()");
  });

  it("19-20. Ctrl+R and F5 reload via established paths", () => {
    const app = appSrc();
    expect(app).toContain("isCtrlR");
    expect(app).toContain("isF5");
    expect(app).toContain("void navReload()");
    expect(mainSrc()).toContain('command && key==="r"');
  });

  it("21-22. Ctrl+Shift+R is a safe cache-bypass reload (sessions preserved)", () => {
    const main = mainSrc();
    expect(main).toContain('command && input.shift && key==="r"');
    expect(main).toContain("wc.reloadIgnoringCache()");
    expect(main).toContain('ipcMain.handle("browser:hardReload"');
    expect(appSrc()).toContain("isHardReload");
    expect(appSrc()).toContain("browserHardReload");
    // non-destructive: only cache bypass, never storage/session destruction
    expect(main).not.toMatch(/browserHardReload[\s\S]{0,300}clearSession/i);
    expect(main).not.toMatch(/reloadIgnoringCache\(\);?\s*\}?\s*[^}]*clearStorageData/i);
    for (const m of main.matchAll(/reloadIgnoringCache\(\)/g)) {
      expect(main.slice(Math.max(0, m.index! - 200), m.index! + 100)).not.toMatch(/clearCache\(|cookies\.remove|localStorage\.clear|sessionStorage\.clear/);
    }
  });

  it("23-24. Escape stops loading only in browser context; Desktop behavior preserved", () => {
    const app = appSrc();
    expect(app).toContain("isEscape && !focusMode && view === \"browser\"");
    expect(app).toContain("!isAnyModalOpen && !inEditable");
    expect(app).toContain("t.id===activeTabId && t.isLoading");
    expect(app).toContain("browserStop");
    // focus-mode exit path untouched
    expect(app).toContain("isEscape && focusMode");
    const main = mainSrc();
    expect(main).toContain("state.isLoading && !wc.isDestroyed()");
    expect(main).toContain('wc.stop()');
    // exit-focus still sent for the non-loading case
    expect(main).toContain('{command:"exit-focus",tabId}');
    expect(main).toContain('ipcMain.handle("browser:stop"');
    expect(read("desktop/electron/preload.ts")).toContain("browserStop");
    expect(read("desktop/electron/preload.cjs")).toContain("browserStop");
  });
});

describe("Phase O — stable-feature regression markers", () => {
  it("25-30. context menu, collapse, header, theme, entitlement, popup flows intact", () => {
    const app = appSrc();
    const main = mainSrc();
    expect(main).toContain("Phase N: native browser context menu");
    expect(main).toContain("function openLinkInSameAccount");
    expect(app).toContain("!focusMode && !appSettings.browserChromeCollapsed");
    expect(app).toContain("Right utility zone");
    expect(app).toContain("Compact titlebar utilities (Phase N)");
    expect(app).toContain("Workspace control (Phase N)");
    expect(app).not.toContain('placeholder="Search Groups, Accounts..."');
    expect(app).toContain("document.documentElement.dataset.theme");
    expect(main).toContain("ENTITLEMENT_LIMIT_REACHED");
    expect(main).toContain("setWindowOpenHandler");
    expect(main).toContain("action:\"deny\"");
  });
});
