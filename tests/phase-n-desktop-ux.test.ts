import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { validateUrl } from "../desktop/electron/security/validation.js";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

const appSrc = () => read("desktop/src/App.tsx");
const mainSrc = () => read("desktop/electron/main.ts");

function menuLabels(src: string): string[] {
  return [...src.matchAll(/label:"([^"]+)"/g)].map(m => m[1]);
}

describe("Phase N — Compact Header", () => {
  it("1. removes the visible Search Groups/Accounts input (shared filter logic stays)", () => {
    const app = appSrc();
    expect(app).not.toContain('placeholder="Search Groups, Accounts..."');
    expect(app).not.toContain("Global Search");
    expect(app).not.toContain("setSearch(e.target.value)");
    // shared filtering logic remains for other surfaces
    expect(app).toContain("filteredGroups");
    expect(app).not.toContain("h-[56px]");
  });

  it("2. places Workspace inside the left sidebar hierarchy", () => {
    const app = appSrc();
    const brand = app.indexOf("Brand Identity Header in Sidebar");
    const ws = app.indexOf("Workspace control (Phase N)");
    const groups = app.indexOf("Groups List with Drag");
    expect(brand).toBeGreaterThan(-1);
    expect(ws).toBeGreaterThan(brand);
    if (groups > -1) expect(ws).toBeLessThan(groups);
    expect(app).toContain(">Workspace</div>");
  });

  it("3. Workspace no longer occupies the old top header position", () => {
    const app = appSrc();
    expect(app).not.toContain("Main App Header");
    expect(app).not.toContain("h-[56px]");
    // collapse behavior preserved exactly once: the sidebar Workspace control
    expect(app.match(/setCollapsedSidebar\(!collapsedSidebar\)/g) || []).toHaveLength(1);
  });

  it("4. utility controls live in the titlebar after the identity block", () => {
    const app = appSrc();
    const titlebar = app.indexOf("Window Titlebar");
    const utils = app.indexOf("Compact titlebar utilities (Phase N)");
    expect(utils).toBeGreaterThan(titlebar);
    const zone = app.slice(utils, utils + 9000);
    expect(zone).toContain("{tabs.length} tabs");
    expect(zone).toContain("Check for Updates");
    expect(zone).toContain("Help / Guide");
    expect(zone).toContain("Settings");
  });

  it("5. titlebar interactive controls are non-draggable", () => {
    const app = appSrc();
    const utils = app.indexOf("Compact titlebar utilities (Phase N)");
    const zone = app.slice(utils, utils + 1200);
    expect(zone).toContain("no-drag");
    expect(app).not.toMatch(/[^A-Za-z]onclick=/);
    expect(app).not.toMatch(/[^A-Za-z]onchange=/);
  });

  it("6. window controls stay reachable (overlay padding + height preserved)", () => {
    const app = appSrc();
    expect(app).toContain("pr-[140px]");
    expect(app).toContain("drag-window h-9");
    const main = mainSrc();
    expect(main).toContain('titleBarStyle: "hidden"');
    expect(main).toContain("titleBarOverlay");
  });

  it("7. tab count uses the compact form", () => {
    const app = appSrc();
    expect(app).toContain("{tabs.length} tabs</span>");
  });

  it("8. narrow widths degrade gracefully via responsive breakpoints", () => {
    const app = appSrc();
    const utils = app.indexOf("Compact titlebar utilities (Phase N)");
    const zone = app.slice(utils, utils + 4000);
    expect(zone).toMatch(/hidden (md|sm|lg):/);
    // informational session text only shows on wide windows
    expect(app).toContain("hidden xl:flex");
  });

  it("9. browser chrome collapse contract is untouched", () => {
    const app = appSrc();
    expect(app).toContain("!focusMode && !appSettings.browserChromeCollapsed");
    expect(app).toContain("Right utility zone");
  });

  it("10. Close Tab stays left of the right-most chevron", () => {
    const app = appSrc();
    const util = app.indexOf("Right utility zone");
    const zone = app.slice(util, util + 2500);
    const close = zone.indexOf("Close Tab");
    expect(close).toBeGreaterThan(-1);
    expect(Math.max(zone.indexOf("ChevronDown"), zone.indexOf("ChevronUp"))).toBeGreaterThan(close);
  });
});

describe("Phase N — Native browser context menu", () => {
  it("11. page background offers Back/Forward/Reload honoring nav state", () => {
    const labels = menuLabels(mainSrc());
    for (const l of ["Back", "Forward", "Reload"]) expect(labels).toContain(l);
    expect(mainSrc()).toContain("enabled: Boolean(state.canGoBack)");
    expect(mainSrc()).toContain("enabled: Boolean(state.canGoForward)");
  });

  it("12. links offer new-tab, copy address, and external open", () => {
    const labels = menuLabels(mainSrc());
    expect(labels).toContain("Open Link in New Tab");
    expect(labels).toContain("Copy Link Address");
    expect(labels).toContain("Open Link Externally");
    expect(mainSrc()).toContain("clipboard.writeText(linkUrl)");
  });

  it("13. images offer new-tab, save-as, copy address, and copy image", () => {
    const labels = menuLabels(mainSrc());
    expect(labels).toContain("Open Image in New Tab");
    expect(labels).toContain("Save Image As...");
    expect(labels).toContain("Copy Image Address");
    expect(labels).toContain("Copy Image");
    // save reuses the established native Save As download pipeline
    expect(mainSrc()).toContain("targetWc.downloadURL(srcUrl)");
    expect(mainSrc()).toContain("Save As dialog");
  });

  it("14. selected text offers Copy (+ Select All)", () => {
    const main = mainSrc();
    expect(main).toContain("clipboard.writeText(String(params.selectionText))");
    expect(menuLabels(main)).toContain("Select All");
  });

  it("15. editable fields offer gated Cut/Copy/Paste/Select All (+Undo/Redo)", () => {
    const main = mainSrc();
    expect(main).toContain("flags.canCut");
    expect(main).toContain("flags.canCopy");
    expect(main).toContain("flags.canPaste");
    expect(main).toContain("flags.canSelectAll");
    expect(main).toContain("flags.canUndo");
    expect(main).toContain("flags.canRedo");
  });

  it("16-17. link/image new tabs resolve the SAME account and use the shared pipeline", () => {
    const main = mainSrc();
    const fn = main.slice(main.indexOf("function openLinkInSameAccount"), main.indexOf("function openLinkInSameAccount") + 900);
    expect(fn).toContain("entry.state.accountId");
    expect(fn).toContain("entry.state.groupId");
    expect(fn).toContain("createTab(acc, grp, undefined, targetUrl)");
  });

  it("18. session partition is preserved (account profile flows into tab creation)", () => {
    expect(mainSrc()).toContain("partitionFor(account.profileId)");
  });

  it("19. FREE tab limits cannot be bypassed via right-click", () => {
    const main = mainSrc();
    expect(main).toContain("ENTITLEMENT_LIMIT_REACHED");
    // no parallel tab-creation path: menu goes through createTab only
    const fn = main.slice(main.indexOf("function openLinkInSameAccount"), main.indexOf("function openLinkInSameAccount") + 900);
    expect(fn).not.toContain("new WebContentsViewCtor");
    expect(fn).not.toContain("new BrowserWindow");
  });

  it("20-21. copy/save actions are safe (cancel flows through established handler)", () => {
    const main = mainSrc();
    expect(main).toContain("cancelled by user");
    expect(main).not.toMatch(/clipboard\.writeText\((params\.srcURL|linkUrl)[^)]*catch[^}]*token/i);
  });

  it("22. unsafe protocols are rejected before any navigation", () => {
    expect(() => validateUrl("javascript:alert(1)")).toThrow();
    expect(() => validateUrl("file:///etc/passwd")).toThrow();
    expect(() => validateUrl("data:text/html,x")).toThrow();
    expect(validateUrl("https://example.com/a")).toContain("https://example.com/a");
    const main = mainSrc();
    expect(main).toContain("/^https?:/i.test");
  });

  it("23. menu exposes no credential/session/secret actions", () => {
    const labels = menuLabels(mainSrc());
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      expect(l).not.toMatch(/cookie|session|token|password|credential|secret|profile|path|key/i);
    }
    expect(mainSrc()).not.toMatch(/label:"(Copy Cookie|Copy Session|View Token|Export Session)"/);
  });

  it("24. Inspect follows existing policy (dev only, never production default)", () => {
    const main = mainSrc();
    const ctx = main.indexOf('label:"Inspect"');
    expect(ctx).toBeGreaterThan(-1);
    expect(main.slice(ctx - 200, ctx)).toContain("isDev");
  });

  it("25. menu is ephemeral native state (built per popup, no orphan registry)", () => {
    const main = mainSrc();
    expect(main).toContain("Menu.buildFromTemplate(items).popup()");
    expect(main).toContain("const items:any[] = [];");
    expect(main).not.toContain("let contextMenu");
    expect(main).not.toContain("contextMenuByTab");
  });
});
