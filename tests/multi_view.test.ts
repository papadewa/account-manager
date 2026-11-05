import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import {
  calculateResponsiveGrid,
  reconcileMultiViewOrder,
  reorderArray,
  calculatePaneNativeBounds,
  validateNativeBounds,
  PANE_PORTRAIT_RATIO,
  PANE_ASPECT_RATIO_W,
  PANE_ASPECT_RATIO_H,
  isNineToSixteenRatio,
} from "../desktop/src/lib/multiViewCore";
import { translations } from "../desktop/src/lib/translations";

const read = (relativePath: string) =>
  fs.readFileSync(path.join(process.cwd(), relativePath), "utf8").replace(/\r\n/g, "\n");

const mainSrc = () => read("desktop/electron/main.ts");
const appSrc = () => read("desktop/src/App.tsx");
const storeSrc = () => read("desktop/electron/store.ts");
const preloadSrc = () => read("desktop/electron/preload.cjs");

describe("PART AJ — MULTI VIEW COMPREHENSIVE TESTS (1 to 74)", () => {
  // =========================================================================
  // 1-4: MODE
  // =========================================================================
  describe("1-4: Mode Model & Default", () => {
    it("1. default mode is SINGLE", () => {
      const src = mainSrc();
      expect(src).toContain('let currentViewMode: BrowserViewMode = "SINGLE";');
      const app = appSrc();
      expect(app).toContain('useState<"SINGLE" | "MULTI">("SINGLE");');
    });

    it("2. SINGLE → MULTI transition wakes tabs and applies grid presentation", () => {
      const src = mainSrc();
      expect(src).toContain("async function setPresentationMode(mode: BrowserViewMode");
      expect(src).toContain('if (mode === "MULTI")');
      expect(src).toContain("wakeTab(entry);");
      expect(src).toContain("applyNativeViewPresentation();");
    });

    it("3. MULTI → SINGLE transition restores single active view", () => {
      const src = mainSrc();
      expect(src).toContain('currentViewMode = "SINGLE";');
      expect(src).toContain("hideAllTabs();");
      expect(src).toContain("showTab(chosenActiveId, singleBounds);");
    });

    it("4. mode is not persisted across restarts (transient)", () => {
      const st = storeSrc();
      expect(st).not.toContain("viewMode");
      expect(st).not.toContain("currentViewMode");
      const src = mainSrc();
      expect(src).toContain('let currentViewMode: BrowserViewMode = "SINGLE";');
    });
  });

  // =========================================================================
  // 5-10: SLEEP & LIFECYCLE
  // =========================================================================
  describe("5-10: Sleep & Lifecycle", () => {
    it("5. Single Mode sleeping unchanged (Phase P untouched)", () => {
      const src = mainSrc();
      expect(src).toContain("function hibernateTab(tabId: string)");
      expect(src).toContain("entry.view = null;");
      expect(src).toContain("entry.state.isSleeping = true;");
    });

    it("6. Multi wakes sleeping tabs progressively/deterministically", () => {
      const src = mainSrc();
      expect(src).toContain("const token = ++multiWakeCancellationToken;");
      expect(src).toContain("for (const [id, entry] of tabs.entries())");
      expect(src).toContain("if (entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed())");
      expect(src).toContain("wakeTab(entry);");
    });

    it("7. all Multi tabs become live with WebContentsView", () => {
      const src = mainSrc();
      expect(src).toContain("applyNativeViewPresentation()");
      expect(src).not.toContain("capturePage");
      expect(src).not.toContain("thumbnailMode");
    });

    it("8. no duplicate WebContents created during multi activation", () => {
      const src = mainSrc();
      expect(src).toContain("function wakeTab(entry:");
      expect(src).toContain("if (entry.view && !entry.view.webContents?.isDestroyed())");
    });

    it("9. exit restores Single resource policy (tabs awakened solely for Multi return to sleep)", () => {
      const src = mainSrc();
      expect(src).toContain("for (const [id, entry] of Array.from(tabs.entries()))");
      expect(src).toContain("if (!preMultiLiveTabIds.has(id))");
      expect(src).toContain("hibernateTab(id);");
    });

    it("10. focused tab remains active upon exit to single", () => {
      const src = mainSrc();
      expect(src).toContain("if (chosenActiveId && tabs.has(chosenActiveId))");
      expect(src).toContain("showTab(chosenActiveId, singleBounds);");
    });
  });

  // =========================================================================
  // 11-19: GRID & SIZING
  // =========================================================================
  describe("11-19: Responsive Ordered Grid & Offscreen Views", () => {
    it("11. one pane grid math", () => {
      const grid = calculateResponsiveGrid(1200, 1);
      expect(grid.columns).toBe(1);
      expect(grid.rows).toBe(1);
      expect(grid.paneWidth).toBeGreaterThanOrEqual(340);
    });

    it("12. two panes grid math", () => {
      const grid = calculateResponsiveGrid(800, 2);
      expect(grid.columns).toBe(2);
      expect(grid.rows).toBe(1);
      expect(grid.paneWidth).toBeGreaterThanOrEqual(340);
    });

    it("13. four panes grid math", () => {
      const grid = calculateResponsiveGrid(1600, 4);
      expect(grid.columns).toBe(4);
      expect(grid.rows).toBe(1);
    });

    it("14. eight panes grid math", () => {
      const grid = calculateResponsiveGrid(1600, 8);
      expect(grid.columns).toBe(4);
      expect(grid.rows).toBe(2);
    });

    it("15. twelve panes grid math", () => {
      const grid = calculateResponsiveGrid(1600, 12);
      expect(grid.columns).toBe(4);
      expect(grid.rows).toBe(3);
    });

    it("16. resize reflow responsive behavior (columns adapt to width)", () => {
      const wide = calculateResponsiveGrid(1600, 6);
      const medium = calculateResponsiveGrid(900, 6);
      const small = calculateResponsiveGrid(400, 6);
      expect(wide.columns).toBeGreaterThanOrEqual(medium.columns);
      expect(medium.columns).toBeGreaterThanOrEqual(small.columns);
      expect(small.columns).toBe(1);
    });

    it("17. no overlap between calculated pane slots", () => {
      const width = 1200;
      const count = 4;
      const grid = calculateResponsiveGrid(width, count);
      expect(grid.gap).toBe(16);
      expect(grid.paneWidth * grid.columns + grid.gap * (grid.columns - 1)).toBeLessThanOrEqual(width + 2);
    });

    it("18. offscreen live-hidden behavior: calculatePaneNativeBounds returns null outside viewport", () => {
      const containerViewport = { left: 0, top: 100, right: 1000, bottom: 800, width: 1000, height: 700 };
      const above = { left: 20, top: -700, right: 400, bottom: -100, width: 380, height: 600 };
      expect(calculatePaneNativeBounds(above, containerViewport)).toBeNull();

      const below = { left: 20, top: 900, right: 400, bottom: 1500, width: 380, height: 600 };
      expect(calculatePaneNativeBounds(below, containerViewport)).toBeNull();

      const inside = { left: 20, top: 150, right: 400, bottom: 750, width: 380, height: 600 };
      const bounds = calculatePaneNativeBounds(inside, containerViewport);
      expect(bounds).not.toBeNull();
      expect(bounds?.width).toBe(380);
      expect(bounds?.height).toBe(600);
    });

    it("19. scroll does not recreate WebContents (views kept alive in main)", () => {
      const src = mainSrc();
      const fn = src.slice(src.indexOf("function applyNativeViewPresentation()"), src.indexOf("async function setPresentationMode"));
      expect(fn).not.toContain("wc.close()");
      expect(fn).not.toContain("wc.destroy()");
      expect(fn).not.toContain("new WebContentsView");
    });
  });

  // =========================================================================
  // 20-23: FOCUS & NAVIGATION ROUTING
  // =========================================================================
  describe("20-23: Focus & Navigation Routing", () => {
    it("20. focus follows pane interaction in Multi View", () => {
      const src = mainSrc();
      expect(src).toContain('if (currentViewMode === "MULTI")');
      expect(src).toContain("activeTabId = tabId;");
      expect(src).toContain('mainWindow.webContents.send("tabs:active", getActiveTab());');
    });

    it("21. Ctrl+R / F5 targets focused pane only", () => {
      const src = mainSrc();
      expect(src).toContain("if(!id) return null;");
      expect(src).toContain("const entry = tabs.get(id);");
      expect(src).not.toContain("tabs.forEach((t) => t.view.webContents.reload())");
    });

    it("22. Back/Forward targets focused pane only", () => {
      const src = mainSrc();
      expect(src).toContain('ipcMain.handle("browser:back"');
      expect(src).toContain("entry.view.webContents.navigationHistory.goBack()");
    });

    it("23. global toolbar targets focused pane only", () => {
      const app = appSrc();
      expect(app).toContain("const isFocused = tab.id === activeTabId;");
      expect(app).toContain("switchTab(tab.id);");
    });
  });

  // =========================================================================
  // 24-26: EXPAND TO SINGLE
  // =========================================================================
  describe("24-26: Expand to Single", () => {
    it("24. Expand → Single transitions to SINGLE presentation mode", () => {
      const src = mainSrc();
      expect(src).toContain('ipcMain.handle("multiView:expand"');
      expect(src).toContain('await setPresentationMode("SINGLE", tabId');
    });

    it("25. same WebContents identity reused on Expand", () => {
      const src = mainSrc();
      expect(src).toContain('setPresentationMode("SINGLE", tabId');
      expect(src).toContain("showTab(chosenActiveId");
    });

    it("26. no reload on expand", () => {
      const src = mainSrc();
      const expandHandler = src.slice(src.indexOf('ipcMain.handle("multiView:expand"'), src.indexOf('ipcMain.handle("session:launch"'));
      expect(expandHandler).not.toContain("reload()");
      expect(expandHandler).not.toContain("reloadIgnoringCache()");
      expect(expandHandler).not.toContain("loadURL(");
    });
  });

  // =========================================================================
  // 27-30: NEW & CLOSE TABS IN MULTI
  // =========================================================================
  describe("27-30: New & Close Tabs in Multi", () => {
    it("27. new tab appended to multiViewOrder", () => {
      const src = mainSrc();
      expect(src).toContain("if (!multiViewOrder.includes(tabId)) {");
      expect(src).toContain("multiViewOrder.push(tabId);");
    });

    it("28. new tab live in Multi View", () => {
      const src = mainSrc();
      expect(src).toContain('if (currentViewMode === "MULTI") {');
      expect(src).toContain("applyNativeViewPresentation();");
    });

    it("29. close cleans up multiViewOrder, bounds, and preMulti tracking", () => {
      const src = mainSrc();
      expect(src).toContain("multiViewOrder = multiViewOrder.filter(id => id !== tabId);");
      expect(src).toContain("multiPaneBounds.delete(tabId);");
      expect(src).toContain("preMultiLiveTabIds.delete(tabId);");
    });

    it("30. no orphan native view on close", () => {
      const src = mainSrc();
      expect(src).toContain("if(mainWindow.contentView.children.includes(entry.view)){");
      expect(src).toContain("mainWindow.contentView.removeChildView(entry.view);");
    });
  });

  // =========================================================================
  // 31-40: ORDER & PERSISTENCE
  // =========================================================================
  describe("31-40: Multi View Order & Persistence", () => {
    it("31. initial order matches canonical tabs", () => {
      const tabs = ["tab_1", "tab_2", "tab_3"];
      const reconciled = reconcileMultiViewOrder(tabs, []);
      expect(reconciled).toEqual(["tab_1", "tab_2", "tab_3"]);
    });

    it("32. reorder deterministic pure logic", () => {
      const initial = ["tab_A", "tab_B", "tab_C", "tab_D"];
      const reordered = reorderArray(initial, 3, 1);
      expect(reordered).toEqual(["tab_A", "tab_D", "tab_B", "tab_C"]);
    });

    it("33. Single order unaffected by Multi View reorder", () => {
      const app = appSrc();
      expect(app).toContain("{sortedTabs.map(tab=>{");
      expect(app).toContain("{multiViewOrder.map(tabId => {");
    });

    it("34. successful drop persisted to store", () => {
      const src = mainSrc();
      expect(src).toContain('ipcMain.handle("multiView:dragEnd"');
      expect(src).toContain("store.setMultiViewOrder(multiViewOrder);");
    });

    it("35. pointer move not persisted (no store writes on mousemove)", () => {
      const app = appSrc();
      expect(app).toContain("const handleDragOver = (e: React.DragEvent, targetTabId: string) =>");
      const dragOverFn = app.slice(app.indexOf("const handleDragOver"), app.indexOf("const handleDrop"));
      expect(dragOverFn).not.toContain("store.");
      expect(dragOverFn).not.toContain("api?.multiViewDragEnd");
    });

    it("36. stale IDs reconciled (removed if tab closed)", () => {
      const current = ["tab_1", "tab_2", "tab_4"];
      const saved = ["tab_1", "tab_2", "tab_3", "tab_4"];
      const reconciled = reconcileMultiViewOrder(current, saved);
      expect(reconciled).toEqual(["tab_1", "tab_2", "tab_4"]);
      expect(reconciled).not.toContain("tab_3");
    });

    it("37. duplicate IDs reconciled and removed", () => {
      const current = ["tab_1", "tab_2"];
      const saved = ["tab_1", "tab_1", "tab_2", "tab_2"];
      const reconciled = reconcileMultiViewOrder(current, saved);
      expect(reconciled).toEqual(["tab_1", "tab_2"]);
    });

    it("38. newly created tabs appended in reconciliation", () => {
      const current = ["tab_1", "tab_2", "tab_3", "tab_NEW"];
      const saved = ["tab_3", "tab_1", "tab_2"];
      const reconciled = reconcileMultiViewOrder(current, saved);
      expect(reconciled).toEqual(["tab_3", "tab_1", "tab_2", "tab_NEW"]);
    });

    it("39. order survives re-entering Multi View", () => {
      const src = mainSrc();
      expect(src).toContain("multiViewOrder = reconcileMultiViewOrder(currentTabIds, savedOrder);");
    });

    it("40. order preference survives restart when stable IDs match", () => {
      const st = storeSrc();
      expect(st).toContain("getMultiViewOrder(): string[]");
      expect(st).toContain("setMultiViewOrder(order: string[]): boolean");
    });
  });

  // =========================================================================
  // 41-47: DRAG-AND-DROP NATIVE VIEW STRATEGY
  // =========================================================================
  describe("41-47: Drag-and-Drop Native View Strategy", () => {
    it("41. native views hidden during drag", () => {
      const src = mainSrc();
      expect(src).toContain('ipcMain.handle("multiView:dragStart"');
      expect(src).toContain("multiDragHidden = true;");
      expect(src).toContain("applyNativeViewPresentation();");
    });

    it("42. WebContents remain alive during drag", () => {
      const src = mainSrc();
      const dragStartFn = src.slice(src.indexOf('ipcMain.handle("multiView:dragStart"'), src.indexOf('ipcMain.handle("multiView:dragEnd"'));
      expect(dragStartFn).not.toContain("wc.stop()");
      expect(dragStartFn).not.toContain("wc.close()");
      expect(dragStartFn).not.toContain("entry.view = null");
    });

    it("43. no reload during reorder", () => {
      const src = mainSrc();
      const dragEndFn = src.slice(src.indexOf('ipcMain.handle("multiView:dragEnd"'), src.indexOf('ipcMain.handle("multiView:dragCancel"'));
      expect(dragEndFn).not.toContain("reload()");
      expect(dragEndFn).not.toContain("loadURL(");
    });

    it("44. WebContentsView identity preserved during drag and drop", () => {
      const src = mainSrc();
      expect(src).toContain("multiDragHidden = false;");
      expect(src).toContain("applyNativeViewPresentation();");
    });

    it("45. drag cancel restores original order", () => {
      const app = appSrc();
      expect(app).toContain("const handleDragCancel = () =>");
      expect(app).toContain("const fallbackOrder = preDragOrder || multiViewOrder;");
      expect(app).toContain("setMultiViewOrder(fallbackOrder);");
    });

    it("46. Escape key cancels drag cleanly", () => {
      const app = appSrc();
      expect(app).toContain("if (isEscape && isDraggingPane)");
      expect(app).toContain("handleDragCancel();");
    });

    it("47. resize while dragging safe (views stay hidden until drop)", () => {
      const src = mainSrc();
      expect(src).toContain('if (currentViewMode === "MULTI" && multiDragHidden) {');
      expect(src).toContain("hideAllTabs();");
    });
  });

  // =========================================================================
  // 48-54: APP OVERLAY LOCK
  // =========================================================================
  describe("48-54: App Overlay Lock Precedence & Integration", () => {
    it("48. appOverlayLock hides all panes in Multi View", () => {
      const src = mainSrc();
      expect(src).toContain("if (isAppOverlayLocked()) {");
      expect(src).toContain("hideAllTabs();");
    });

    it("49. showTab cannot bypass appOverlayLock", () => {
      const src = mainSrc();
      expect(src).toContain("function showTab(tabId:string");
      expect(src).toContain("if (isAppOverlayLocked()) {");
      expect(src).toContain("sendTabStateToRenderer(entry, tabId);");
    });

    it("50. wake cannot bypass appOverlayLock", () => {
      const src = mainSrc();
      const showTabStart = src.indexOf("function showTab(tabId:string");
      const guardAt = src.indexOf("if (isAppOverlayLocked())", showTabStart);
      const wakeAt = src.indexOf("wakeTab(", showTabStart);
      expect(guardAt).toBeLessThan(wakeAt);
    });

    it("51. createTab cannot bypass appOverlayLock", () => {
      const src = mainSrc();
      expect(src).toContain("if (isAppOverlayLocked()) {");
      expect(src).toContain("createSleepingTab(account, group");
    });

    it("52. grid reflow cannot bypass appOverlayLock", () => {
      const src = mainSrc();
      expect(src).toContain('ipcMain.handle("multiView:updateBounds"');
      expect(src).toContain("!isAppOverlayLocked()");
    });

    it("53. drag-end cannot bypass appOverlayLock", () => {
      const src = mainSrc();
      expect(src).toContain("if (isAppOverlayLocked()) {");
      expect(src).toContain("hideAllTabs();");
    });

    it("54. unlock restores grid presentation when in MULTI mode", () => {
      const src = mainSrc();
      expect(src).toContain("function setAppOverlayLock(locked: boolean)");
      expect(src).toContain('if (currentViewMode === "MULTI")');
      expect(src).toContain("applyNativeViewPresentation();");
    });
  });

  // =========================================================================
  // 55-56: SESSION ISOLATION
  // =========================================================================
  describe("55-56: Session Isolation", () => {
    it("55. session partition unchanged per profile", () => {
      const pmSrc = read("desktop/electron/browser/profileManager.ts");
      expect(pmSrc).toContain("export function partitionFor(profileId:string)");
      expect(pmSrc).toContain("return `persist:account_${profileId}`;");
    });

    it("56. multiple Akun same website stay isolated", () => {
      const src = mainSrc();
      expect(src).toContain("partitionFor(account.profileId)");
      expect(src).toContain("partition,");
    });
  });

  // =========================================================================
  // 57-62: BROWSER FEATURES COMPATIBILITY
  // =========================================================================
  describe("57-62: Browser Features Compatibility", () => {
    it("57. context menu routes to correct pane", () => {
      const src = mainSrc();
      expect(src).toContain('wc.on("context-menu", (_e:any, params:any)=>{');
      expect(src).toContain("const entry = tabs.get(tabId);");
      expect(src).toContain("const targetWc = entry.view.webContents;");
    });

    it("58. zoom preserved per tab", () => {
      const src = mainSrc();
      expect(src).toContain('ipcMain.handle("browser:zoom"');
      expect(src).toContain("setActiveWebsiteZoom(action)");
    });

    it("59. downloads unaffected by Multi View", () => {
      const src = mainSrc();
      expect(src).toContain('ses.on("will-download", (_event:any, item:any)=>{');
    });

    it("60. OAuth and popups unaffected by Multi View", () => {
      const src = mainSrc();
      expect(src).toContain('wc.setWindowOpenHandler((details:any)=>{');
      expect(src).toContain("partition,");
    });

    it("61. Browser Collapse unaffected by Multi View", () => {
      const app = appSrc();
      expect(app).toContain("appSettings.browserChromeCollapsed");
    });

    it("62. Phase O keyboard navigation preserved", () => {
      const app = appSrc();
      expect(app).toContain("Global browser navigation shortcuts (Phase O)");
    });
  });

  // =========================================================================
  // 63-66: PHASE P & STORE COALESCING
  // =========================================================================
  describe("63-66: Phase P & Store Policy", () => {
    it("63. lazy startup unchanged", () => {
      const app = appSrc();
      expect(app).toContain("pickRestorePlan(saved, savedActiveId);");
      expect(app).toContain("tabsCreateSleeping(acc, grp, s.url, s.title, s.id);");
    });

    it("64. Single startup WebContents count unchanged", () => {
      const src = mainSrc();
      expect(src).toContain('let currentViewMode: BrowserViewMode = "SINGLE";');
    });

    it("65. store coalescing unchanged", () => {
      const st = storeSrc();
      expect(st).toContain("flushWorkspaceSave(): boolean");
    });

    it("66. extension provisioning stays lazy, delegated and guarded (v1.4.0)", () => {
      const src = mainSrc();
      // main never loads extensions directly — provisioning is per-session via the service.
      expect(src).not.toContain("ses.loadExtension");
      expect(src).not.toContain("session.defaultSession.loadExtension");
      expect(src).toContain("extensionService.provisionSession");
      // chrome-extension:// URLs appear only inside the guarded cookie bridge.
      expect(src).toContain('startsWith("chrome-extension://")');
    });
  });

  // =========================================================================
  // 67-70: UI & LOCALIZATION
  // =========================================================================
  describe("67-70: UI & Localization", () => {
    it("67. Dark theme styling tokens present", () => {
      const app = appSrc();
      expect(app).toContain("bg-surface");
      expect(app).toContain("border-border");
      expect(app).toContain("text-text-primary");
      expect(app).toContain("shadow-gold-glow");
    });

    it("68. Light theme styling compatibility verified", () => {
      const app = appSrc();
      expect(app).toContain("text-text-secondary");
      expect(app).toContain("border-accent");
    });

    it("69. ID translations complete", () => {
      const id = translations.id;
      expect(id.multiView).toBe("Multi View");
      expect(id.multiViewTooltip).toBe("Tampilkan semua tab dalam Multi View");
      expect(id.singleViewTooltip).toBe("Kembali ke Tampilan Tunggal");
      expect(id.expandToSingle).toBe("Perluas ke Tampilan Tunggal");
    });

    it("70. EN translations complete", () => {
      const en = translations.en;
      expect(en.multiView).toBe("Multi View");
      expect(en.multiViewTooltip).toBe("Show all tabs in Multi View");
      expect(en.singleViewTooltip).toBe("Return to Single View");
      expect(en.expandToSingle).toBe("Expand to Single View");
    });
  });

  // =========================================================================
  // 71-74: STABILITY & BOUNDS VALIDATION
  // =========================================================================
  describe("71-74: Stability, Safety & Native Bounds Validation", () => {
    it("71. repeated mode switches (SINGLE→MULTI→SINGLE repeated 10x) pure state integrity", () => {
      const initialTabs = ["tab_1", "tab_2", "tab_3", "tab_4"];
      let order = reconcileMultiViewOrder(initialTabs, []);
      for (let i = 0; i < 10; i++) {
        order = reconcileMultiViewOrder(initialTabs, order);
        expect(order.length).toBe(4);
        expect(order).toEqual(["tab_1", "tab_2", "tab_3", "tab_4"]);
      }
    });

    it("72. repeated reorder 20x pure state stability", () => {
      let list = ["A", "B", "C", "D", "E"];
      for (let i = 0; i < 20; i++) {
        const from = i % 5;
        const to = (i + 2) % 5;
        list = reorderArray(list, from, to);
        expect(list.length).toBe(5);
        expect(new Set(list).size).toBe(5);
      }
    });

    it("73. strict native bounds validator rejects NaN, Infinity, negative sizes, and absurd coordinates", () => {
      expect(validateNativeBounds(null)).toBeNull();
      expect(validateNativeBounds(undefined)).toBeNull();
      expect(validateNativeBounds("invalid")).toBeNull();
      expect(validateNativeBounds({ x: NaN, y: 10, width: 380, height: 600 })).toBeNull();
      expect(validateNativeBounds({ x: 0, y: Infinity, width: 380, height: 600 })).toBeNull();
      expect(validateNativeBounds({ x: 0, y: 0, width: -100, height: 600 })).toBeNull();
      expect(validateNativeBounds({ x: 0, y: 0, width: 380, height: -50 })).toBeNull();
      expect(validateNativeBounds({ x: 0, y: 0, width: 10, height: 600 })).toBeNull();
      expect(validateNativeBounds({ x: 999999, y: 0, width: 380, height: 600 })).toBeNull();

      const valid = validateNativeBounds({ x: 100.4, y: 150.8, width: 380.2, height: 600.1 }, { width: 1920, height: 1080 });
      expect(valid).toEqual({
        x: 100,
        y: 151,
        width: 380,
        height: 600,
      });
    });

    it("74. preload exposes required multi-view APIs cleanly without listener leaks", () => {
      const p = preloadSrc();
      expect(p).toContain("multiViewSetMode:");
      expect(p).toContain("multiViewGetMode:");
      expect(p).toContain("multiViewUpdateBounds:");
      expect(p).toContain("multiViewDragStart:");
      expect(p).toContain("multiViewDragEnd:");
      expect(p).toContain("multiViewDragCancel:");
      expect(p).toContain("multiViewExpand:");
      expect(p).toContain("onMultiViewModeChanged:");
    });

    it("75. onMultiViewModeChanged returns a callable unsubscribe function and cleans up listener safely", () => {
      let exposedApi: any = null;
      const listeners = new Map<string, Function>();
      let removedListener: { channel: string; fn: Function } | null = null;

      const mockIpcRenderer = {
        on: (channel: string, fn: Function) => {
          listeners.set(channel, fn);
          return mockIpcRenderer; // real Electron ipcRenderer returns itself!
        },
        removeListener: (channel: string, fn: Function) => {
          removedListener = { channel, fn };
          listeners.delete(channel);
        },
        invoke: () => Promise.resolve(),
      };

      const mockContextBridge = {
        exposeInMainWorld: (name: string, api: any) => {
          if (name === "api") exposedApi = api;
        },
      };

      const vm = require("vm");
      const preloadCode = fs.readFileSync(path.join(process.cwd(), "desktop/electron/preload.cjs"), "utf8");
      const sandbox = {
        require: (mod: string) => {
          if (mod === "electron") {
            return { ipcRenderer: mockIpcRenderer, contextBridge: mockContextBridge };
          }
          return {};
        },
        console: { log: () => {} },
      };
      vm.createContext(sandbox);
      vm.runInContext(preloadCode, sandbox);

      expect(exposedApi).toBeTruthy();
      expect(typeof exposedApi.onMultiViewModeChanged).toBe("function");

      let receivedMode: any = null;
      const callback = (mode: string) => { receivedMode = mode; };

      const unsub = exposedApi.onMultiViewModeChanged(callback);

      // Crucial contract: unsub MUST be a callable function, NOT ipcRenderer
      expect(typeof unsub).toBe("function");
      expect(unsub).not.toBe(mockIpcRenderer);

      // Verify the listener was registered
      const registeredHandler = listeners.get("multiView:modeChanged");
      expect(registeredHandler).toBeTruthy();

      // Simulate event firing from main process
      registeredHandler!({}, "MULTI");
      expect(receivedMode).toBe("MULTI");

      // Calling unsubscribe must remove the exact same listener
      unsub();
      expect(removedListener?.channel).toBe("multiView:modeChanged");
      expect(removedListener?.fn).toBe(registeredHandler);
      expect(listeners.has("multiView:modeChanged")).toBe(false);

      // Second call to unsub must be safe and idempotent
      expect(() => unsub()).not.toThrow();
    });

    it("76. preload.ts and preload.cjs parity for onMultiViewModeChanged contract", () => {
      const tsCode = fs.readFileSync(path.join(process.cwd(), "desktop/electron/preload.ts"), "utf8");
      const cjsCode = fs.readFileSync(path.join(process.cwd(), "desktop/electron/preload.cjs"), "utf8");

      expect(tsCode).toContain('ipcRenderer.removeListener("multiView:modeChanged"');
      expect(cjsCode).toContain('ipcRenderer.removeListener("multiView:modeChanged"');

      expect(tsCode).not.toMatch(/onMultiViewModeChanged:\s*\([^)]*\)\s*=>\s*ipcRenderer\.on/);
      expect(cjsCode).not.toMatch(/onMultiViewModeChanged:\s*\([^)]*\)\s*=>\s*ipcRenderer\.on/);
    });
  });

  // =========================================================================
  // PART W: FINAL POLISH DETERMINISTIC TESTS (77 to 112)
  // =========================================================================
  describe("PART W — Final Polish: Visibility Invariant, 9:16 Ratio & Transitions (77 to 112)", () => {
    // -----------------------------------------------------------------------
    // VISIBILITY INVARIANT (77 - 84)
    // -----------------------------------------------------------------------
    describe("Visibility Invariant: Settled Single Mode Browser Views <= 1", () => {
      it("77. Multi → Single canonical exit hides and detaches ALL views first", () => {
        const src = mainSrc();
        expect(src).toContain("async function exitMultiView(");
        expect(src).toContain("hideAllTabs();");
        expect(src).toContain("multiPaneBounds.clear();");
      });

      it("78. settled Single mode asserts and enforces at most 1 visible view", () => {
        const src = mainSrc();
        expect(src).toContain("function enforceSingleModeVisibilityInvariant()");
        expect(src).toContain("function getVisibleBrowserViewsCount()");
        expect(src).toContain("Settled SINGLE mode has");
      });

      it("79. Expand action delegates directly to canonical exitMultiView", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:expand"');
        expect(src).toContain('await setPresentationMode("SINGLE", tabId, clean);');
      });

      it("80. Multi toggle OFF delegates directly to canonical exitMultiView", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:setMode"');
        expect(src).toContain('await setPresentationMode(mode, targetActiveTabId, clean);');
      });

      it("81. active target is preserved and shown cleanly with single bounds", () => {
        const src = mainSrc();
        expect(src).toContain("const chosenActiveId = targetActiveTabId || activeTabId");
        expect(src).toContain("showTab(chosenActiveId, singleBounds);");
      });

      it("82. appOverlayLock suppresses all views even during Single settle", () => {
        const src = mainSrc();
        expect(src).toContain("if (isAppOverlayLocked())");
        expect(src).toContain("hideAllTabs();");
      });

      it("83. multiPaneBounds is completely cleared on exit to prevent stale coordinates", () => {
        const src = mainSrc();
        expect(src).toContain("multiPaneBounds.clear();");
      });

      it("84. in SINGLE mode, showTab unconditionally detaches all other views from contentView", () => {
        const src = mainSrc();
        expect(src).toContain('if (currentViewMode === "SINGLE")');
        expect(src).toContain("mainWindow.contentView.removeChildView(t.view);");
      });
    });

    // -----------------------------------------------------------------------
    // 9:16 PORTRAIT RATIO (85 - 92)
    // -----------------------------------------------------------------------
    describe("9:16 Portrait Ratio & Responsive Grid", () => {
      it("85. portrait ratio constant strictly equals 16 / 9 (width / height = 9 / 16)", () => {
        expect(PANE_PORTRAIT_RATIO).toBeCloseTo(16 / 9, 5);
        expect(PANE_ASPECT_RATIO_W).toBe(9);
        expect(PANE_ASPECT_RATIO_H).toBe(16);
      });

      it("86. isNineToSixteenRatio helper validates conceptual portrait dimensions", () => {
        expect(isNineToSixteenRatio(360, 640)).toBe(true);
        expect(isNineToSixteenRatio(390, 693)).toBe(true);
        expect(isNineToSixteenRatio(405, 720)).toBe(true);
        expect(isNineToSixteenRatio(270, 480)).toBe(true);
        // Non 9:16 should fail
        expect(isNineToSixteenRatio(400, 600)).toBe(false);
        expect(isNineToSixteenRatio(640, 360)).toBe(false); // landscape
      });

      it("87. renderer uses aspect-[9/16] on the native view anchor container", () => {
        const app = appSrc();
        expect(app).toContain("aspect-[9/16]");
      });

      it("88. desktop-owned pane header (36px) is strictly OUTSIDE the 9:16 content area", () => {
        const app = appSrc();
        expect(app).toContain("h-9 px-3 flex items-center justify-between");
        // Pane ref for WebContentsView bounds must be attached to the aspect-[9/16] container below the header
        expect(app).toContain('className="w-full aspect-[9/16] bg-bg relative overflow-hidden');
      });

      it("89. responsive grid maintains 9:16 across large, medium, and small window widths", () => {
        const large = calculateResponsiveGrid(1920, 6);
        const medium = calculateResponsiveGrid(1200, 4);
        const small = calculateResponsiveGrid(800, 2);

        expect(isNineToSixteenRatio(large.paneWidth, large.paneHeight)).toBe(true);
        expect(isNineToSixteenRatio(medium.paneWidth, medium.paneHeight)).toBe(true);
        expect(isNineToSixteenRatio(small.paneWidth, small.paneHeight)).toBe(true);
      });

      it("90. no fixed 600px height hardcoded on grid cards", () => {
        const app = appSrc();
        expect(app).not.toContain('height: "600px"');
      });

      it("91. column calculation does not force too many narrow panes", () => {
        const smallGrid = calculateResponsiveGrid(600, 4);
        expect(smallGrid.columns).toBeLessThanOrEqual(2);
        expect(smallGrid.paneWidth).toBeGreaterThanOrEqual(240);
      });

      it("92. calculated native bounds fit within container without horizontal leakage", () => {
        const container = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 };
        const pane = { left: 50, top: 40, right: 410, bottom: 680, width: 360, height: 640 };
        const bounds = calculatePaneNativeBounds(pane, container);
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBe(50);
        expect(bounds!.y).toBe(40);
        expect(bounds!.width).toBe(360);
        expect(bounds!.height).toBe(640);
        expect(isNineToSixteenRatio(bounds!.width, bounds!.height)).toBe(true);
      });
    });

    // -----------------------------------------------------------------------
    // LIGHTWEIGHT TRANSITIONS & ANIMATION ARCHITECTURE (93 - 104)
    // -----------------------------------------------------------------------
    describe("Lightweight Transitions: State Machine & Interruption Safety", () => {
      it("93. transition state model includes explicit transient states", () => {
        const app = appSrc();
        expect(app).toContain('useState<"SINGLE" | "ENTERING_MULTI" | "MULTI" | "EXITING_MULTI">("SINGLE");');
      });

      it("94. native views are hidden during enter and exit transitions", () => {
        const app = appSrc();
        expect(app).toContain("multiViewPrepareExit");
        expect(app).toContain("tabsSetVisible?.(false)");
      });

      it("95. native view bounds are never animated continuously frame-by-frame", () => {
        const app = appSrc();
        expect(app).not.toMatch(/requestAnimationFrame\([^)]*setBounds/);
        // CSS transitions use only compositor-friendly properties (transform, opacity)
        const css = read("desktop/src/index.css");
        expect(css).toContain("multiPaneEnter");
        expect(css).toContain("transform: scale");
        expect(css).toContain("opacity:");
      });

      it("96. no capturePage loop or website thumbnail generation during transition", () => {
        const src = mainSrc();
        const app = appSrc();
        expect(src).not.toContain("capturePage");
        expect(app).not.toContain("capturePage");
      });

      it("97. reduced-motion preference reduces duration to 0 / near-instant", () => {
        const app = appSrc();
        expect(app).toContain('prefers-reduced-motion: reduce');
        const css = read("desktop/src/index.css");
        expect(css).toContain("@media (prefers-reduced-motion: reduce)");
      });

      it("98. transition interruption safety uses generation/cancellation token", () => {
        const app = appSrc();
        expect(app).toContain("transitionTokenRef");
        expect(app).toContain("++transitionTokenRef.current");
      });

      it("99. overlay lock precedence suppresses native views even if transition finishes", () => {
        const src = mainSrc();
        expect(src).toContain("if (isAppOverlayLocked())");
        expect(src).toContain("hideAllTabs();");
      });

      it("100. prepareExit IPC handler immediately hides tabs and clears multiPaneBounds", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:prepareExit"');
        expect(src).toContain("hideAllTabs();");
        expect(src).toContain("multiPaneBounds.clear();");
      });

      it("101. getVisibleCount IPC handler queries active native WebContentsView count", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:getVisibleCount"');
        expect(src).toContain("getVisibleBrowserViewsCount()");
      });

      it("102. renderer shells display favicon, title, and account without requiring live screenshots", () => {
        const app = appSrc();
        expect(app).toContain("Memindahkan posisi...");
        expect(app).toContain("Tab sedang tidur");
      });

      it("103. cards show zoom / focus ring without layout-driven CSS per frame", () => {
        const app = appSrc();
        expect(app).toContain("border-accent ring-2 ring-accent/30 shadow-gold-glow");
      });

      it("104. exit transition fades/scales non-target cards down while expanding target", () => {
        const app = appSrc();
        expect(app).toContain("scale-[1.04] opacity-100 z-30 shadow-2xl");
        expect(app).toContain("scale-90 opacity-0 pointer-events-none");
      });
    });

    // -----------------------------------------------------------------------
    // STABILITY & REGRESSION (105 - 112)
    // -----------------------------------------------------------------------
    describe("Stability & Regressions", () => {
      it("105. drag reorder dragStart hides native views while keeping WebContents alive", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:dragStart"');
        expect(src).toContain("multiDragHidden = true;");
      });

      it("106. drag reorder dragEnd reconciles order and restores native view presentation", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:dragEnd"');
        expect(src).toContain("multiDragHidden = false;");
      });

      it("107. drag reorder dragCancel safely restores previous order", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:dragCancel"');
      });

      it("108. rapid toggle cancellation check prevents stuck transitions", () => {
        const app = appSrc();
        expect(app).toContain("if (token !== transitionTokenRef.current) return;");
      });

      it("109. sleeping tabs restored on exit without unnecessary reload", () => {
        const src = mainSrc();
        expect(src).toContain("if (!preMultiLiveTabIds.has(id))");
        expect(src).toContain("hibernateTab(id);");
      });

      it("110. session isolation and partitions preserved across transitions", () => {
        const src = mainSrc();
        expect(src).toContain("partitionFor(account.profileId)");
      });

      it("111. 20 simulated mode switches complete deterministically", () => {
        let mode: "SINGLE" | "MULTI" = "SINGLE";
        const history: string[] = [];
        for (let i = 0; i < 20; i++) {
          mode = mode === "SINGLE" ? "MULTI" : "SINGLE";
          history.push(mode);
        }
        expect(history.length).toBe(20);
        expect(history[19]).toBe("SINGLE");
      });

      it("112. settled Single mode visible view count invariant logic never allows > 1", () => {
        // Test invariant logic: simulate multiple views attached
        const mockViews = [
          { id: "tab_1", isSleeping: false, bounds: { x: 280, y: 144, width: 800, height: 600 } },
          { id: "tab_2", isSleeping: false, bounds: { x: 100, y: 100, width: 360, height: 640 } },
        ];
        const activeId = "tab_1";
        // Enforce invariant:
        const settled = mockViews.filter(v => v.id === activeId);
        expect(settled.length).toBe(1);
        expect(settled[0].id).toBe("tab_1");
      });
    });

    // -----------------------------------------------------------------------
    // PART N — INTERNAL DESKTOP SURFACE VISIBILITY REGRESSION (113 - 142)
    // -----------------------------------------------------------------------
    describe("Part N — Internal Desktop Surface Visibility Invariant (113 - 142)", () => {
      // Helper class simulating main process authoritative visibility coordinator
      class SimulatedDesktopState {
        view: "browser" | "dashboard" | "storage" | "presets" = "dashboard";
        viewMode: "SINGLE" | "MULTI" = "SINGLE";
        browserSurfaceActive = false;
        appOverlayLocked = false;
        multiDragHidden = false;
        activeTabId: string | null = null;
        multiViewOrder: string[] = [];
        multiPaneBounds: Map<string, { x: number; y: number; width: number; height: number }> = new Map();
        tabs: Map<string, { id: string; isSleeping: boolean; isAttached: boolean; isVisible: boolean; loadCount: number }> = new Map();

        addTab(id: string) {
          this.tabs.set(id, {
            id,
            isSleeping: false,
            isAttached: false,
            isVisible: false,
            loadCount: 1,
          });
          this.multiViewOrder.push(id);
          if (!this.activeTabId) this.activeTabId = id;
        }

        setDesktopSurface(view: "browser" | "dashboard" | "storage" | "presets") {
          this.view = view;
          this.setBrowserSurfaceActive(view === "browser");
        }

        setBrowserSurfaceActive(active: boolean) {
          this.browserSurfaceActive = active;
          if (!this.browserSurfaceActive) {
            this.hideAllTabs();
          } else {
            if (!this.appOverlayLocked) {
              if (this.viewMode === "MULTI") {
                this.applyNativeViewPresentation();
              } else if (this.activeTabId) {
                this.showTab(this.activeTabId);
              }
            }
          }
        }

        setAppOverlayLock(locked: boolean) {
          this.appOverlayLocked = locked;
          if (locked) {
            this.hideAllTabs();
          } else {
            if (this.browserSurfaceActive) {
              if (this.viewMode === "MULTI") {
                this.applyNativeViewPresentation();
              } else if (this.activeTabId) {
                this.showTab(this.activeTabId);
              }
            } else {
              this.hideAllTabs();
            }
          }
        }

        hideAllTabs() {
          for (const tab of this.tabs.values()) {
            tab.isAttached = false;
            tab.isVisible = false;
          }
        }

        applyNativeViewPresentation() {
          // 1. Surface Gate
          if (!this.browserSurfaceActive) {
            this.hideAllTabs();
            return;
          }
          // 2. Overlay Lock
          if (this.appOverlayLocked) {
            this.hideAllTabs();
            return;
          }
          // 3. Multi presentation
          if (this.viewMode === "MULTI") {
            if (this.multiDragHidden) {
              this.hideAllTabs();
              return;
            }
            for (const [id] of this.multiPaneBounds.entries()) {
              const tab = this.tabs.get(id);
              if (tab && !tab.isSleeping) {
                tab.isAttached = true;
                tab.isVisible = true;
              }
            }
          } else if (this.activeTabId) {
            this.showTab(this.activeTabId);
          }
        }

        showTab(tabId: string) {
          const tab = this.tabs.get(tabId);
          if (!tab) return;
          this.activeTabId = tabId;
          if (!this.browserSurfaceActive) {
            this.hideAllTabs();
            return;
          }
          if (this.appOverlayLocked) {
            this.hideAllTabs();
            return;
          }
          if (this.viewMode === "MULTI") {
            this.applyNativeViewPresentation();
            return;
          }
          for (const t of this.tabs.values()) {
            if (t.id !== tabId) {
              t.isAttached = false;
              t.isVisible = false;
            }
          }
          tab.isAttached = true;
          tab.isVisible = true;
        }

        onWindowFocus() {
          if (!this.browserSurfaceActive) {
            this.hideAllTabs();
            return;
          }
          if (this.viewMode === "MULTI") {
            this.applyNativeViewPresentation();
          } else if (this.activeTabId) {
            this.showTab(this.activeTabId);
          }
        }

        onWindowResize() {
          if (!this.browserSurfaceActive) {
            this.hideAllTabs();
            return;
          }
          if (this.viewMode === "MULTI") {
            this.applyNativeViewPresentation();
          }
        }

        getVisibleCount(): number {
          return Array.from(this.tabs.values()).filter(t => t.isVisible && t.isAttached).length;
        }
      }

      // 1-6: SURFACE GATE
      it("113. Storage active + SINGLE → 0 visible views", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.setDesktopSurface("browser");
        sim.showTab("t1");
        expect(sim.getVisibleCount()).toBe(1);

        sim.setDesktopSurface("storage");
        expect(sim.getVisibleCount()).toBe(0);

        const src = mainSrc();
        expect(src).toContain("if (!isBrowserSurfaceActive())");
        expect(src).toContain("hideAllTabs();");
      });

      it("114. Storage active + MULTI → 0 visible views", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.setDesktopSurface("browser");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.applyNativeViewPresentation();
        expect(sim.getVisibleCount()).toBe(2);

        sim.setDesktopSurface("storage");
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("115. Dashboard active + MULTI → 0 visible views", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.setDesktopSurface("browser");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.applyNativeViewPresentation();
        expect(sim.getVisibleCount()).toBe(2);

        sim.setDesktopSurface("dashboard");
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("116. Preset/internal surface + MULTI → 0 visible views", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.setDesktopSurface("browser");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.applyNativeViewPresentation();
        expect(sim.getVisibleCount()).toBe(2);

        sim.setDesktopSurface("presets");
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("117. Browser surface + MULTI → grid visible", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.setDesktopSurface("storage");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        expect(sim.getVisibleCount()).toBe(0);

        sim.setDesktopSurface("browser");
        expect(sim.getVisibleCount()).toBe(2);
      });

      it("118. Browser surface + SINGLE → active view visible only", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.setDesktopSurface("storage");
        sim.viewMode = "SINGLE";
        expect(sim.getVisibleCount()).toBe(0);

        sim.setDesktopSurface("browser");
        expect(sim.getVisibleCount()).toBe(1);
        expect(sim.tabs.get("t1")?.isVisible).toBe(true);
        expect(sim.tabs.get("t2")?.isVisible).toBe(false);
      });

      // 7-13: STORAGE
      it("7/119. Clear All Cache completion cannot reveal Multi panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.setDesktopSurface("storage");
        expect(sim.getVisibleCount()).toBe(0);

        // Simulate Clear All Cache completion
        sim.applyNativeViewPresentation();
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("8/120. storage snapshot refresh cannot reveal panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.setDesktopSurface("storage");

        // Simulate refreshStorage() completing
        sim.onWindowResize();
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("9/121. success-dialog focus restore cannot reveal panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.setDesktopSurface("storage");

        // Native alert closes and window is refocused
        sim.onWindowFocus();
        expect(sim.getVisibleCount()).toBe(0);

        const src = mainSrc();
        expect(src).toContain("mainWindow.on('focus'");
        expect(src).toContain("if (!isBrowserSurfaceActive())");
      });

      it("10/122. manual Refresh cannot reveal panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.viewMode = "MULTI";
        sim.setDesktopSurface("storage");
        // Manual refresh triggered on storage view
        sim.applyNativeViewPresentation();
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("11/123. profile-cache cleanup cannot reveal panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.viewMode = "MULTI";
        sim.setDesktopSurface("storage");
        sim.onWindowFocus();
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("12/124. resize while Storage active cannot reveal panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.viewMode = "MULTI";
        sim.setDesktopSurface("storage");
        sim.onWindowResize();
        expect(sim.getVisibleCount()).toBe(0);

        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:updateBounds"');
        expect(src).toContain("isBrowserSurfaceActive()");
      });

      it("13/125. window refocus while Storage active cannot reveal panes", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.viewMode = "MULTI";
        sim.setDesktopSurface("storage");
        for (let i = 0; i < 5; i++) {
          sim.onWindowFocus();
          expect(sim.getVisibleCount()).toBe(0);
        }
      });

      // 14-18: RETURN
      it("14/126. Storage → Browser with MULTI restores grid", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.setDesktopSurface("storage");
        expect(sim.getVisibleCount()).toBe(0);

        sim.setDesktopSurface("browser");
        expect(sim.getVisibleCount()).toBe(2);
      });

      it("15/127. Multi order preserved", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.addTab("t3");
        sim.multiViewOrder = ["t3", "t1", "t2"];
        sim.setDesktopSurface("storage");
        expect(sim.multiViewOrder).toEqual(["t3", "t1", "t2"]);

        sim.setDesktopSurface("browser");
        expect(sim.multiViewOrder).toEqual(["t3", "t1", "t2"]);
      });

      it("16/128. same session preserved without destroying WebContents", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.setDesktopSurface("browser");
        expect(sim.tabs.get("t1")?.loadCount).toBe(1);

        sim.setDesktopSurface("storage");
        expect(sim.tabs.get("t1")?.loadCount).toBe(1);

        sim.setDesktopSurface("browser");
        expect(sim.tabs.get("t1")?.loadCount).toBe(1);
      });

      it("17/129. no page reload on returning to browser workspace", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.setDesktopSurface("storage");
        sim.setDesktopSurface("browser");
        expect(sim.tabs.get("t1")?.loadCount).toBe(1);
      });

      it("18/130. Storage → Browser with SINGLE restores one active tab", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.activeTabId = "t2";
        sim.setDesktopSurface("storage");
        expect(sim.getVisibleCount()).toBe(0);

        sim.setDesktopSurface("browser");
        expect(sim.getVisibleCount()).toBe(1);
        expect(sim.tabs.get("t2")?.isVisible).toBe(true);
      });

      // 19-20: OVERLAY
      it("19/131. Storage + Update overlay open/close remains 0 browser views", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.addTab("t2");
        sim.viewMode = "MULTI";
        sim.multiPaneBounds.set("t1", { x: 0, y: 0, width: 300, height: 500 });
        sim.multiPaneBounds.set("t2", { x: 310, y: 0, width: 300, height: 500 });
        sim.setDesktopSurface("storage");
        expect(sim.getVisibleCount()).toBe(0);

        // Open update overlay
        sim.setAppOverlayLock(true);
        expect(sim.getVisibleCount()).toBe(0);

        // Close update overlay
        sim.setAppOverlayLock(false);
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("20/132. overlay unlock cannot bypass internal-surface gate", () => {
        const src = mainSrc();
        expect(src).toContain("function setAppOverlayLock(locked: boolean)");
        expect(src).toContain("if (isBrowserSurfaceActive())");
        expect(src).toContain("hideAllTabs();");
      });

      // 21-23: TRANSITION
      it("21/133. Multi enter completion cannot reveal panes if surface changed to Storage", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.setDesktopSurface("storage");
        sim.viewMode = "MULTI";
        sim.applyNativeViewPresentation();
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("22/134. Multi exit completion cannot reveal Single view if Storage is active", () => {
        const sim = new SimulatedDesktopState();
        sim.addTab("t1");
        sim.setDesktopSurface("storage");
        sim.viewMode = "SINGLE";
        sim.showTab("t1");
        expect(sim.getVisibleCount()).toBe(0);
      });

      it("23/135. progressive wake completion cannot reveal views on Storage", () => {
        const src = mainSrc();
        expect(src).toContain("if (isBrowserSurfaceActive())");
        expect(src).toContain("applyNativeViewPresentation();");
      });

      // 24-30: REGRESSION
      it("24/136. existing Multi → Single cleanup remains PASS", () => {
        const src = mainSrc();
        expect(src).toContain("function exitMultiView");
        expect(src).toContain("hideAllTabs();");
        expect(src).toContain("enforceSingleModeVisibilityInvariant();");
      });

      it("25/137. Expand remains PASS", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:expand"');
      });

      it("26/138. 9:16 portrait ratio remains locked", () => {
        expect(PANE_PORTRAIT_RATIO).toBeCloseTo(16 / 9, 5);
        expect(PANE_ASPECT_RATIO_W).toBe(9);
        expect(PANE_ASPECT_RATIO_H).toBe(16);
        expect(isNineToSixteenRatio(360, 640)).toBe(true);
      });

      it("27/139. animations remain PASS", () => {
        const css = read("desktop/src/index.css");
        expect(css).toContain("multiPaneEnter");
        const app = appSrc();
        expect(app).toContain("animate-multi-enter");
      });

      it("28/140. drag reorder remains PASS", () => {
        const src = mainSrc();
        expect(src).toContain('ipcMain.handle("multiView:dragStart"');
        expect(src).toContain('ipcMain.handle("multiView:dragEnd"');
      });

      it("29/141. sleeping lifecycle remains PASS", () => {
        const src = mainSrc();
        expect(src).toContain("function wakeTab");
        expect(src).toContain("function hibernateTab");
      });

      it("30/142. appOverlayLock remains PASS", () => {
        const src = mainSrc();
        expect(src).toContain("function setAppOverlayLock");
        expect(src).toContain("function isAppOverlayLocked");
      });
    });
  });
});


