import { describe, expect, it, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { pickRestorePlan, MAX_RESTORED_TABS, resolveStartupBehavior, shouldAttemptRestore, shouldPersistTabs } from "../desktop/src/lib/restorePlan.js";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/mock_userData", getAppPath: () => "/tmp/mock_app" },
  session: { fromPartition: () => ({}) },
  shell: {},
  BrowserWindow: class {},
}));

const read = (relativePath: string) => fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
const exists = (relativePath: string) => fs.existsSync(path.join(process.cwd(), relativePath));

describe("Phase P — extension provisioning stays lazy (restored for v1.4.0)", () => {
  // v1.4.0 reverses the Phase P removal decision: the extension system is restored.
  // The Phase P performance contract still holds in modified form: provisioning is
  // per-session and lazy — never at app startup.
  it("main process wires the extension runtime through the service (lazy per-session)", () => {
    const main = read("desktop/electron/main.ts");
    for (const token of [
      "extensionService",
      "extensionRegistry",
      "extensionPopupHost",
      "extensionService.provisionSession",
      'handle("extensions:',
      "extensions:cookies:",
    ]) {
      expect(main).toContain(token);
    }
    // No direct loadExtension in main — provisioning is delegated per session.
    expect(main).not.toContain("loadExtension");
  });

  it("extension modules are present again", () => {
    for (const f of [
      "desktop/electron/services/extensionService.ts",
      "desktop/electron/extensions/registry.ts",
      "desktop/electron/extensions/popupHost.ts",
      "desktop/electron/security/extensionManifest.ts",
      "desktop/electron/security/extensionImport.ts",
      "desktop/electron/extensionPopupPreload.cjs",
      "desktop/src/components/extensions/ManageExtensionsModal.tsx",
    ]) {
      expect(exists(f)).toBe(true);
    }
  });

  it("preload bridges expose extension channels", () => {
    for (const f of ["desktop/electron/preload.ts", "desktop/electron/preload.cjs"]) {
      expect(read(f)).toContain('invoke("extensions:');
    }
  });

  it("renderer exposes the extension UI and API usage", () => {
    const app = read("desktop/src/App.tsx");
    for (const token of [
      "ManageExtensionsModal",
      "extensionsOpenPopup",
      "extensionsList",
      "showManageExtensions",
      "installedExtensions",
    ]) {
      expect(app).toContain(token);
    }
  });

  it("generic popup flows do not depend on extension code", () => {
    const main = read("desktop/electron/main.ts");
    // OAuth uses the system browser via authService; website window.open
    // flows use the tab popup handlers — neither references extensions.
    expect(main).toContain("startGoogleLogin");
    expect(main).toContain("setWindowOpenHandler");
  });
});

describe("Phase P — lazy restore plan", () => {
  const mk = (id: string, pinned = false) => ({ id, accountId: `acc_${id}`, groupId: "g", pinned, url: `https://x/${id}`, title: id });
  it("materializes the persisted active tab", () => {
    const saved = [mk("a"), mk("b", true), mk("c")];
    const plan = pickRestorePlan(saved, "c");
    expect(plan.active?.id).toBe("c");
    expect(plan.rest.map((s) => s.id).sort()).toEqual(["a", "b"]);
  });
  it("falls back to first pinned, then first", () => {
    const saved = [mk("a"), mk("b", true), mk("c")];
    expect(pickRestorePlan(saved, "zzz").active?.id).toBe("b");
    expect(pickRestorePlan(saved, null).active?.id).toBe("b");
    expect(pickRestorePlan([mk("a"), mk("c")], null).active?.id).toBe("a");
  });
  it("caps at MAX_RESTORED_TABS and preserves order", () => {
    const saved = Array.from({ length: 15 }, (_, i) => mk(`t${i}`, i === 14));
    const plan = pickRestorePlan(saved, null);
    expect(plan.active?.id).toBe("t14");
    expect(plan.rest.length).toBe(MAX_RESTORED_TABS - 1);
    expect(plan.rest[0].id).toBe("t0");
  });
  it("empty input yields no active tab", () => {
    expect(pickRestorePlan([], "x")).toEqual({ active: undefined, rest: [] });
  });
});

describe("Phase P — store write coalescing", () => {
  async function fixtureDb() {
    const { getDatabaseDir } = await import("../desktop/electron/portable.js");
    const { store } = await import("../desktop/electron/store.js");
    const dbDir = getDatabaseDir();
    fs.mkdirSync(dbDir, { recursive: true });
    const accounts = [0, 1, 2].map((i) => ({
      id: `c${i}`, groupId: "g1", name: `C${i}`, profileId: `cprof${i}`,
      createdAt: 1, updatedAt: 1, lastAccessedAt: 1, lastOpenedAt: 1,
    }));
    fs.writeFileSync(path.join(dbDir, "workspace-db.json"), JSON.stringify({ groups: [], accounts, presets: [] }));
    return { store, dbPath: path.join(dbDir, "workspace-db.json") };
  }
  const digest = (p: string) => {
    let h = 0;
    const s = fs.readFileSync(p, "utf8");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h;
  };

  it("coalesces rapid setLastOpened into one trailing write without losing state", async () => {
    const { store, dbPath } = await fixtureDb();
    const before = digest(dbPath);
    const t0 = Date.now();
    for (let i = 0; i < 10; i++) store.setLastOpened(`c${i % 3}`);
    // Nothing written synchronously: durability moves to the trailing flush.
    expect(digest(dbPath)).toBe(before);
    expect(store.flushWorkspaceSave()).toBe(true);
    const after = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    expect(digest(dbPath)).not.toBe(before);
    for (const a of after.accounts) {
      expect(a.lastAccessedAt).toBeGreaterThanOrEqual(t0);
      expect(a.lastOpenedAt).toBe(a.lastAccessedAt);
    }
    // Second flush with nothing pending writes nothing.
    expect(store.flushWorkspaceSave()).toBe(false);
    expect(digest(dbPath)).not.toBe(before);
  });

  it("trailing timer flushes without an explicit call", async () => {
    vi.useFakeTimers();
    try {
      const { store, dbPath } = await fixtureDb();
      const before = digest(dbPath);
      store.setLastOpened("c0");
      expect(digest(dbPath)).toBe(before);
      await vi.advanceTimersByTimeAsync(2000);
      expect(digest(dbPath)).not.toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shutdown and export boundaries flush coalesced state", () => {
    const main = read("desktop/electron/main.ts");
    const matches = main.match(/store\.flushWorkspaceSave\(\)/g) || [];
    // 2x before-quit + 1x window closed.
    expect(matches.length).toBeGreaterThanOrEqual(3);
    expect(read("desktop/electron/backup/index.ts")).toContain("store.flushWorkspaceSave()");
  });

  it("rapid close scenario: latest state restored next startup", async () => {
    const { store, dbPath } = await fixtureDb();
    store.setLastOpened("c0");
    store.setLastOpened("c1");
    store.setLastOpened("c2");
    // Simulate immediate application close: synchronous shutdown flush.
    expect(store.flushWorkspaceSave()).toBe(true);
    const after = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    const ids = after.accounts.map((a: any) => a.id).sort();
    expect(ids).toEqual(["c0", "c1", "c2"]);
    for (const a of after.accounts) {
      expect(a.lastAccessedAt).toBeGreaterThan(1);
    }
  });
});

describe("Phase P — storage snapshot structure", () => {
  async function mods() {
    const storage = await import("../desktop/electron/storage/index.js");
    const portable = await import("../desktop/electron/portable.js");
    const { store } = await import("../desktop/electron/store.js");
    return { storage, portable, store };
  }
  async function fixture() {
    const { storage, portable, store } = await mods();
    const dataRoot = portable.getDataRoot();
    const parts = path.join(dataRoot, "Partitions");
    const dbDir = portable.getDatabaseDir();
    fs.mkdirSync(dbDir, { recursive: true });
    const pids = ["sp0", "sp1", "sp2"];
    const accounts = pids.map((pid, i) => ({
      id: `sp-acc-${i}`, groupId: "g1", name: `SP${i}`, profileId: pid,
      createdAt: 1, updatedAt: 1,
    }));
    fs.writeFileSync(path.join(dbDir, "workspace-db.json"), JSON.stringify({
      groups: [{ id: "g1", name: "G", url: "https://example.com", description: "", sort_order: 0, createdAt: 1, updatedAt: 1 }],
      accounts, presets: [],
    }));
    for (const pid of pids) {
      const base = path.join(parts, `account_${pid}`);
      fs.mkdirSync(path.join(base, "Default"), { recursive: true });
      fs.writeFileSync(path.join(base, "Default", "data.bin"), Buffer.alloc(1024, 3));
      // Volatile caches (excluded from sizes by policy) + persistent data (measured).
      fs.mkdirSync(path.join(base, "Cache"), { recursive: true });
      fs.writeFileSync(path.join(base, "Cache", "bulk.bin"), Buffer.alloc(8192, 4));
      fs.mkdirSync(path.join(base, "Code Cache", "js"), { recursive: true });
      fs.writeFileSync(path.join(base, "Code Cache", "js", "bulk.bin"), Buffer.alloc(8192, 5));
      fs.mkdirSync(path.join(base, "GPUCache"), { recursive: true });
      fs.writeFileSync(path.join(base, "GPUCache", "bulk.bin"), Buffer.alloc(8192, 6));
      fs.mkdirSync(path.join(base, "IndexedDB"), { recursive: true });
      fs.writeFileSync(path.join(base, "IndexedDB", "kept.bin"), Buffer.alloc(2048, 7));
    }
    storage.invalidateStorageSnapshot();
    return { storage, portable, store };
  }

  it("one refresh performs a single logical walk; warm reads walk nothing", async () => {
    const { storage } = await fixture();
    let s = storage.startWalkStats();
    const vm = storage.getStorageViewModel(true);
    const firstWalks = s.walks;
    storage.stopWalkStats();
    expect(firstWalks).toBeGreaterThan(0);
    expect(vm.allStorage.accountStorages.length).toBe(3);
    expect(vm.health.healthy).toBe(3);
    s = storage.startWalkStats();
    storage.getStorageViewModel(false);
    storage.getAllStorage();
    storage.checkProfiles();
    storage.getOrphanedProfiles();
    storage.getStorageInfo();
    storage.stopWalkStats();
    expect(s.walks).toBe(0);
    expect(s.files).toBe(0);
  });

  it("checkProfiles performs no recursive sizing and orphans carry sizes", async () => {
    const { storage } = await fixture();
    storage.getStorageViewModel(true);
    const s = storage.startWalkStats();
    const h = storage.checkProfiles();
    storage.stopWalkStats();
    expect(s.walks).toBe(0);
    expect(h.healthy).toBe(3);
    expect(h.orphan).toBe(0);
  });

  it("excludes volatile cache dirs with truthful semantics", async () => {
    const { storage } = await fixture();
    const vm = storage.getStorageViewModel(true);
    expect(vm.semantics).toContain("excludes-volatile-cache");
    expect(vm.volatileCacheExcluded).toEqual(expect.arrayContaining(["Cache", "Code Cache", "GPUCache"]));
    // Per account: 1024 (Default) + 2048 (IndexedDB) = 3072 measured;
    // 3x8192 volatile bytes excluded.
    for (const a of vm.allStorage.accountStorages) {
      expect(a.bytes).toBe(3072);
    }
  });

  it("manual refresh recomputes after filesystem change", async () => {
    const { storage, portable } = await fixture();
    const before = storage.getStorageViewModel(true);
    expect(before.health.orphan).toBe(0);
    fs.mkdirSync(path.join(portable.getDataRoot(), "Partitions", "account_orphan9", "Default"), { recursive: true });
    fs.writeFileSync(path.join(portable.getDataRoot(), "Partitions", "account_orphan9", "Default", "x.bin"), Buffer.alloc(512, 1));
    const cached = storage.getStorageViewModel(false);
    expect(cached.health.orphan).toBe(0);
    const fresh = storage.getStorageViewModel(true);
    expect(fresh.health.orphan).toBe(1);
    expect(fresh.orphans[0].bytes).toBe(512);
  });
});

describe("Phase P QA — startup behavior contract", () => {
  const base = { settingsLoaded: true, decisionDone: false, restoreTabs: true, startup: "restoreTabs", savedCount: 3, runtimeTabCount: 0, groupsCount: 1, accountsCount: 3 };
  it("1. default is Open Dashboard", async () => {
    const { loadSettings } = await import("../desktop/electron/settings/index.js");
    // Isolated settings dir starts empty (per-file temp root) → default applies.
    expect(loadSettings().startup).toBe("dashboard");
    expect(resolveStartupBehavior(undefined)).toBe("dashboard");
    expect(resolveStartupBehavior("bogus")).toBe("dashboard");
  });
  it("2-3. Dashboard and Restore options persist across reload", async () => {
    const { loadSettings, saveSettings } = await import("../desktop/electron/settings/index.js");
    const current = loadSettings();
    saveSettings({ ...current, startup: "dashboard" });
    expect(loadSettings().startup).toBe("dashboard");
    saveSettings({ ...current, startup: "restoreTabs" });
    expect(loadSettings().startup).toBe("restoreTabs");
  });
  it("4. saved UI value matches the startup decision", () => {
    expect(resolveStartupBehavior("dashboard")).toBe("dashboard");
    expect(resolveStartupBehavior("restoreTabs")).toBe("restore");
    expect(resolveStartupBehavior("restoreTabsNoLaunch")).toBe("restore");
  });
  it("5-7. dashboard startup restores nothing", () => {
    expect(shouldAttemptRestore({ ...base, startup: "dashboard" })).toBe(false);
    expect(shouldAttemptRestore({ ...base, restoreTabs: false })).toBe(false);
  });
  it("5-7b. attempt requires known settings, fresh decision, snapshot, empty runtime, loaded workspace", () => {
    expect(shouldAttemptRestore(base)).toBe(true);
    expect(shouldAttemptRestore({ ...base, settingsLoaded: false })).toBe(false);
    expect(shouldAttemptRestore({ ...base, decisionDone: true })).toBe(false);
    expect(shouldAttemptRestore({ ...base, savedCount: 0 })).toBe(false);
    expect(shouldAttemptRestore({ ...base, runtimeTabCount: 2 })).toBe(false);
    expect(shouldAttemptRestore({ ...base, groupsCount: 0 })).toBe(false);
    expect(shouldAttemptRestore({ ...base, accountsCount: 0 })).toBe(false);
  });
  it("8-11. restore plan restores metadata with exactly one active entry", () => {
    const saved = [
      { id: "a", accountId: "aa", groupId: "g" },
      { id: "b", accountId: "ab", groupId: "g", pinned: true },
      { id: "c", accountId: "ac", groupId: "g" },
    ];
    const plan = pickRestorePlan(saved, "c");
    expect(plan.active?.id).toBe("c");
    expect(plan.rest.map((s) => s.id).sort()).toEqual(["a", "b"]);
    // Every rest entry retains ownership + metadata for lazy wake.
    for (const s of plan.rest) {
      expect(s.accountId).toBeTruthy();
      expect(s.groupId).toBe("g");
    }
  });
  it("13. switching setting performs no tab operations", () => {
    const app = read("desktop/src/App.tsx").replace(/\r\n/g, "\n");
    const i = app.indexOf('checked={appSettings.startup==="dashboard"}');
    expect(i).toBeGreaterThan(-1);
    const block = app.slice(i, i + 2500);
    expect(block).not.toMatch(/tabsCreate|tabsClose|closeTab|deleteProfile|clearCache|clearSession/);
  });
  it("14. dashboard selection deletes no profile/session data", () => {
    const app = read("desktop/src/App.tsx").replace(/\r\n/g, "\n");
    // Restore + persist regions must contain no destructive calls.
    const r = app.indexOf("Phase P QA fix: ONE authoritative decision");
    expect(r).toBeGreaterThan(-1);
    const region = app.slice(r, r + 4500);
    expect(region).not.toMatch(/deleteProfile|clearCache|clearSession|clearStorageData|rmSync|removeChildView/);
    const p = app.indexOf("never overwrite the snapshot");
    expect(p).toBeGreaterThan(-1);
  });
  it("15-16. setting survives shutdown: save is synchronous with no debounce", async () => {
    const { loadSettings, saveSettings } = await import("../desktop/electron/settings/index.js");
    const src = read("desktop/electron/settings/index.ts");
    expect(src).not.toMatch(/setTimeout|debounce|queueMicrotask/);
    const current = loadSettings();
    saveSettings({ ...current, startup: "restoreTabs" });
    // Immediate reload (as after an instant quit) sees the new value.
    expect(loadSettings().startup).toBe("restoreTabs");
    saveSettings({ ...current, startup: "dashboard" });
    expect(loadSettings().startup).toBe("dashboard");
  });
  it("17. store coalescing never touches settings persistence", () => {
    const src = read("desktop/electron/settings/index.ts");
    expect(src).not.toContain("from \"../store.js\"");
    expect(src).not.toContain("pendingLastOpened");
    expect(src).not.toContain("flushWorkspaceSave");
  });
});

describe("Phase P — sleeping creation creates no WebContents", () => {
  it("createSleepingTab body never constructs browser views", () => {
    const main = read("desktop/electron/main.ts").replace(/\r\n/g, "\n");
    const start = main.indexOf("function createSleepingTab(");
    expect(start).toBeGreaterThan(-1);
    const end = main.indexOf("\n}\n\n", start);
    expect(end).toBeGreaterThan(start);
    const body = main.slice(start, end);
    expect(body).not.toContain("WebContentsView");
    expect(body).not.toContain("loadURL");
    expect(body).not.toContain("setupProfileSession");
    expect(body).not.toContain("provisionSession");
    expect(body).toContain("isSleeping: true");
    expect(body).toContain("view: null");
  });
  it("sleeping tabs wake through the existing pipeline and close safely", () => {
    const main = read("desktop/electron/main.ts");
    // showTab routes sleeping/viewless entries into wakeTab (no second model).
    expect(main).toContain("if(entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed())");
    // closeTab guards null views: closable before ever waking.
    expect(main).toContain("if(entry.view && !entry.view.webContents?.isDestroyed()){");
    expect(main).toContain('ipcMain.handle("tabs:createSleeping"');
  });
});
