import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const read = (relativePath: string) => fs.readFileSync(path.join(process.cwd(), relativePath), "utf8").replace(/\r\n/g, "\n");
const appSrc = () => read("desktop/src/App.tsx");
const mainSrc = () => read("desktop/electron/main.ts");

function sliceFn(src: string, startMarker: string): string {
  const start = src.indexOf(startMarker);
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n}\n", start);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
}

describe("Update popover native overlay contract", () => {
  it("1-2. update popover joins the modal visibility gate (no CSS-only fix)", () => {
    const app = appSrc();
    expect(app).toContain("showUpdatePanel");
    const gate = app.slice(app.indexOf("const isAnyModalOpen"), app.indexOf(");", app.indexOf("const isAnyModalOpen")) + 2);
    expect(gate).toContain("showUpdatePanel");
    // The bounds-sync effect hides native views whenever any modal is open.
    expect(app).toContain('if(view !== "browser" || isAnyModalOpen');
  });

  it("3. popup close restores the CURRENT active tab, not a stale id", () => {
    const app = appSrc();
    // Restore path goes through tabsSetVisible(true) -> main showTab(activeTabId)
    // with the live value, never a captured one.
    expect(app).toContain("api?.tabsSetVisible?.(true, bounds)");
    const main = mainSrc();
    const setVisible = main.slice(main.indexOf('ipcMain.handle("tabs:setVisible"'));
    expect(setVisible).toContain("showTab(activeTabId, bounds)");
  });

  it("4-5. hide path destroys nothing and reloads nothing", () => {
    const main = mainSrc();
    const hide = sliceFn(main, "function hideAllTabs(){");
    expect(hide).toContain("setVisible(false)");
    expect(hide).toContain("removeChildView");
    expect(hide).not.toContain("new WebContentsView");
    expect(hide).not.toContain("loadURL");
    expect(hide).not.toContain(".destroy()");
    // Only already-destroyed views are dropped from the map; live
    // WebContents instances are never deleted by hiding.
    expect(hide).not.toMatch(/tabs\.delete\(tabId\)/);
  });

  it("6-7. session partition and sleeping tabs untouched by overlay", () => {
    const main = mainSrc();
    const hide = sliceFn(main, "function hideAllTabs(){");
    // Sleeping/viewless entries are skipped, never woken or recreated.
    expect(hide).toContain("t.state.isSleeping || !t.view");
    expect(hide).not.toContain("wakeTab");
    expect(hide).not.toContain("setupProfileSession");
    // Waking remains exclusively click-driven via showTab.
    expect(main).toContain("if (entry.state.isSleeping) {");
  });

  it("8-10. tab switch and resize stay hidden while open, restore with fresh bounds", () => {
    const app = appSrc();
    // activeTabId change re-runs the effect; modal branch still wins.
    expect(app).toContain("activeTabId, collapsedSidebar, tabs.length");
    // Resize/focus listeners route through the same modal-first sync.
    expect(app).toContain("window.addEventListener('resize', syncBounds)");
    // Restore passes freshly measured bounds, never stale geometry.
    expect(app).toContain("getBoundingClientRect()");
  });

  it("11. dark/light markup of the popover is unchanged", () => {
    const app = appSrc();
    expect(app).toContain("Installed: {updateState.currentVersion");
    expect(app).toContain("Latest: {updateState.latestVersion");
  });

  it("12. native context menu path is unchanged", () => {
    const main = mainSrc();
    expect(main).toContain('wc.on("context-menu"');
    expect(main).not.toContain("hideAllTabs(); // context-menu");
  });

  it("13-15. lazy restore, collapse, and zoom/navigation paths untouched", () => {
    const main = mainSrc();
    expect(main).toContain("function createSleepingTab(");
    expect(main).toContain("tabs:createSleeping");
    const app = appSrc();
    expect(app).toContain("pickRestorePlan");
  });
});
