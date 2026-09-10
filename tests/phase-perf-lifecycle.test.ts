import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

// Deterministic lifecycle regression tests (no timing assertions):
// recent phases must not multiply permanent listeners, IPC endpoints,
// or timers, and destroyed tabs must release their handlers with the
// WebContents they belong to.

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

const appSrc = () => read("desktop/src/App.tsx");
const mainSrc = () => read("desktop/electron/main.ts");

describe("Phase perf — listener/IPC lifecycle", () => {
  it("context-menu handler is registered once per tab view (no global fanout)", () => {
    const main = mainSrc();
    expect(main.match(/\.on\("context-menu"/g) || []).toHaveLength(1);
    // attached inside per-tab wiring, so it dies with the WebContents
    const wireStart = main.indexOf("function wireTabEvents");
    const ctxAt = main.indexOf('.on("context-menu"');
    expect(ctxAt).toBeGreaterThan(wireStart);
    expect(main).not.toMatch(/sessions\.defaultSession\.on\("context-menu"/);
  });

  it("destroyed tabs release handlers with their WebContents (no stale map growth)", () => {
    const main = mainSrc();
    const destroyed = main.slice(main.indexOf('wc.on("destroyed"'), main.indexOf('wc.on("destroyed"') + 1200);
    expect(destroyed).toContain("tabs.delete(tabId)");
    expect(destroyed).toContain("clearTimeout(updateStateTimer)");
  });

  it("keyboard shortcut IPC surface is narrow and singly registered", () => {
    const main = mainSrc();
    for (const ch of ['"browser:stop"', '"browser:hardReload"', '"browser:zoom"', '"browser:reload"']) {
      expect(main.match(new RegExp(`ipcMain\\.handle\\(${ch.replace(/"/g, '"')}`, "g")) || []).toHaveLength(1);
    }
    expect(main).not.toContain('ipcMain.handle("browser:zoomIndicator"');
  });

  it("theme switch sends no traffic to website contents", () => {
    const app = appSrc();
    const fx = app.indexOf("document.documentElement.dataset.theme");
    expect(fx).toBeGreaterThan(-1);
    const body = app.slice(fx - 200, fx + 400);
    expect(body).not.toMatch(/tabsSetVisible|tabsReload|loadURL|reload\(\)/);
    expect(body).toContain("themeUpdateOverlay");
  });

  it("zoom indicator timer is cleared before re-arm and never persists", () => {
    const app = appSrc();
    expect(app).toContain("if(zoomIndicatorTimerRef.current) clearTimeout(zoomIndicatorTimerRef.current)");
    expect(app).toContain("setTimeout(()=> setZoomIndicator(null), 1500)");
    expect(app).not.toMatch(/setInterval\([^)]*zoomIndicator/i);
  });

  it("renderer keydown listener is added/removed symmetrically", () => {
    const app = appSrc();
    const adds = app.match(/window\.addEventListener\("keydown", handleKeyDown, true\)/g) || [];
    const rems = app.match(/window\.removeEventListener\("keydown", handleKeyDown, true\)/g) || [];
    expect(adds.length).toBeGreaterThan(0);
    expect(rems.length).toBe(adds.length);
  });

  it("no unbounded intervals; guarded timers only", () => {
    const main = mainSrc();
    expect(main.match(/setInterval\(/g) || []).toHaveLength(2);
    expect(main).toContain("if (periodicUpdateTimer) clearInterval(periodicUpdateTimer)");
    expect(main).toContain("if (sleepingTabsCheckTimer) clearInterval(sleepingTabsCheckTimer);");
    expect(appSrc()).not.toMatch(/setInterval\(/);
  });

  it("one shortcut produces one IPC command (no dual dispatch)", () => {
    const app = appSrc();
    // hard reload has exactly one dispatch site
    expect(app.match(/browserHardReload\?\.\(\)/g) || []).toHaveLength(1);
    expect(app.match(/browserStop\?\.\(\)/g) || []).toHaveLength(1);
    // stop/hard-reload are not also sent through generic channels
    expect(app).not.toMatch(/send\("browser:command",\{command:"(stop|hardReload)"/);
  });
});
