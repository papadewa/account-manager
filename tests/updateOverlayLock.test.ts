import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const read = (relativePath: string) => fs.readFileSync(path.join(process.cwd(), relativePath), "utf8").replace(/\r\n/g, "\n");
const mainSrc = () => read("desktop/electron/main.ts");
const appSrc = () => read("desktop/src/App.tsx");

function mainFnBody(name: string): string {
  const src = mainSrc();
  const start = src.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  // Balanced-brace scan for the function extent.
  let depth = 0;
  let i = src.indexOf("{", start);
  const bodyStart = i;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(bodyStart, i + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

describe("Update overlay native lock (main process)", () => {
  it("1. lock state defaults to unlocked and hides views when engaged", () => {
    const src = mainSrc();
    expect(src).toContain("let appOverlayLock = false;");
    const setter = mainFnBody("setAppOverlayLock");
    expect(setter).toContain("hideAllTabs();");
  });

  it("2. showTab while locked updates selection but shows nothing", () => {
    const body = mainFnBody("showTab");
    const guardAt = body.indexOf("isAppOverlayLocked()");
    expect(guardAt).toBeGreaterThan(-1);
    // Guard precedes every native-visibility action in showTab.
    const firstShow = Math.min(
      ...["addChildView", "setVisible(true)", "wakeTab("].map((t) => {
        const i = body.indexOf(t);
        return i === -1 ? Number.MAX_SAFE_INTEGER : i;
      }),
    );
    expect(guardAt).toBeLessThan(firstShow);
    expect(body.slice(guardAt, guardAt + 600)).toContain("activeTabId = tabId");
  });

  it("3. wakeTab is unreachable while locked (no hidden materialization)", () => {
    const body = mainFnBody("showTab");
    // The locked branch returns before the sleeping/wake branch.
    const guardAt = body.indexOf("isAppOverlayLocked()");
    const wakeAt = body.indexOf("wakeTab(entry, bounds)");
    expect(wakeAt).toBeGreaterThan(guardAt);
  });

  it("4. createTab while locked delegates to sleeping creation", () => {
    const body = mainFnBody("createTab");
    expect(body).toContain("isAppOverlayLocked()");
    expect(body).toContain("createSleepingTab(account, group");
    // The locked branch (short, bounded window) builds no native view.
    const at = body.indexOf("if (isAppOverlayLocked()) {");
    expect(at).toBeGreaterThan(-1);
    const branch = body.slice(at, at + 800);
    expect(branch).not.toContain("new WebContentsView");
    expect(branch).not.toContain("loadURL(validatedUrl)");
    expect(branch).not.toContain("setupProfileSession");
  });

  it("5. tab switch while locked stays hidden (logical selection only)", () => {
    const body = mainFnBody("showTab");
    // Same guard governs switch-driven showTab calls; no second path exists.
    expect(body.match(/isAppOverlayLocked\(\)/g)?.length).toBeGreaterThanOrEqual(1);
    expect(body).toContain('sendTabStateToRenderer(entry, tabId)');
  });

  it("6. unlock restores the CURRENT active tab only", () => {
    const src = mainSrc();
    const handlerAt = src.indexOf('ipcMain.handle("appOverlay:set"');
    expect(handlerAt).toBeGreaterThan(-1);
    const handler = src.slice(handlerAt, handlerAt + 1200);
    expect(handler).toContain("setAppOverlayLock(next)");
    expect(handler).toContain("showTab(activeTabId)");
    expect(handler).not.toContain("wakeTab(");
  });

  it("7. no WebContents recreation or reload in lock paths", () => {
    const src = mainSrc();
    const at = src.indexOf("function showTab(tabId");
    expect(at).toBeGreaterThan(-1);
    const branchAt = src.indexOf("if (isAppOverlayLocked()) {", at);
    expect(branchAt).toBeGreaterThan(-1);
    const branch = src.slice(branchAt, branchAt + 600);
    expect(branch).not.toContain("new WebContentsView");
    expect(branch).not.toContain(".reload(");
    expect(branch).not.toContain("loadURL(");
    expect(branch).not.toContain(".destroy(");
  });

  it("8. repaint/focus-restore paths respect the lock", () => {
    const src = mainSrc();
    expect(src).toContain("if (isAppOverlayLocked()) return;");
  });

  it("tabs:setVisible(true) is suppressed while locked", () => {
    const src = mainSrc();
    const handlerAt = src.indexOf('ipcMain.handle("tabs:setVisible"');
    const handler = src.slice(handlerAt, handlerAt + 900);
    expect(handler).toContain("suppressedByOverlayLock");
  });
});

describe("Update overlay wiring (renderer + preload)", () => {
  it("toggle, close, and auto-open drive the native lock", () => {
    const app = appSrc();
    expect(app).toContain("api?.appOverlaySet?.(open)");
    expect(app).toContain("setUpdatePanelOpen(!showUpdatePanel)");
    expect(app).toContain("setUpdatePanelOpen(false)");
    expect(app).toContain("void setUpdatePanelOpen(true)");
  });

  it("preload bridges expose appOverlaySet in both builds", () => {
    expect(read("desktop/electron/preload.ts")).toContain('appOverlaySet: (locked:boolean) => ipcRenderer.invoke("appOverlay:set", locked)');
    expect(read("desktop/electron/preload.cjs")).toContain('appOverlaySet: (locked) => ipcRenderer.invoke("appOverlay:set", locked)');
  });

  it("no overlay path destroys sessions or touches partitions", () => {
    const src = mainSrc();
    const start = src.indexOf("let appOverlayLock = false;");
    const region = src.slice(start, start + 6000);
    expect(region).not.toMatch(/\.destroy\(\)|session\.clearStorageData|deleteProfile|clearCache/);
  });
});
