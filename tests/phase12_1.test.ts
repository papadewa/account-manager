import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import {
  allocateGeneratedAccountName,
  deriveAccountNameSequence,
  type Account,
  type Group,
} from "../desktop/electron/store";

const read = (relativePath:string) => fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
const group = (patch:Partial<Group> = {}):Group => ({
  id:"group_1", name:"Google", url:"https://google.com", sort_order:0,
  createdAt:1, updatedAt:1, accountNameSequence:0, ...patch,
});
const account = (name:string, groupId="group_1"):Account => ({
  id:`account_${name.replace(/\W/g,"_")}`, groupId, name,
  profileId:`profile_${Math.random().toString(36).slice(2,10)}`, createdAt:1,
});

describe("Phase 12.1 — desktop UX and browser controls", () => {
  describe("monotonic automatic account naming", () => {
    it("starts at Group 1 and increments from persisted metadata", () => {
      expect(allocateGeneratedAccountName(group(), [])).toEqual({ name:"Google 1", sequence:1 });
      expect(allocateGeneratedAccountName(group({accountNameSequence:7}), [])).toEqual({ name:"Google 8", sequence:8 });
    });

    it("migrates legacy groups from the highest matching suffix", () => {
      const accounts=[account("Google 1"), account("Custom"), account("google 12")];
      expect(deriveAccountNameSequence("Google", accounts)).toBe(12);
      expect(allocateGeneratedAccountName(group({accountNameSequence:undefined}),accounts)).toEqual({name:"Google 13",sequence:13});
    });

    it("does not reuse a deleted number", () => {
      const persisted=group({accountNameSequence:3});
      const remaining=[account("Google 1")];
      expect(allocateGeneratedAccountName(persisted,remaining).name).toBe("Google 4");
    });

    it("keeps the sequence through group rename and serialized restart", () => {
      const restored=JSON.parse(JSON.stringify(group({name:"Workspace",accountNameSequence:4}))) as Group;
      expect(allocateGeneratedAccountName(restored,[])).toEqual({name:"Workspace 5",sequence:5});
    });

    it("skips collisions across all existing account names", () => {
      const accounts=[account("Google 1","another_group"),account("Google 2","another_group")];
      expect(allocateGeneratedAccountName(group(),accounts)).toEqual({name:"Google 3",sequence:3});
    });
  });

  it("renders overview only with no selected group and filters selected-group results", () => {
    const app=read("desktop/src/App.tsx");
    expect(app).toContain("sel === null && <div className=\"grid");
    expect(app).toContain("sel ? filteredAccts.filter(a=>a.groupId===sel) : filteredAccts");
  });

  it("allows blank create names while retaining required edit names", () => {
    const app=read("desktop/src/App.tsx");
    expect(app).toContain("if(editA && !aName.trim())");
    expect(app).toContain('Account Name {editA ? "*" : "(optional)"}');
    expect(app).toContain('1 (automatic)`}');
  });

  it("uses canonical Electron partition directories for storage reporting and cleanup", () => {
    const storage=read("desktop/electron/storage/index.ts");
    expect(storage).toContain('path.join(getDataRoot(),"Partitions")');
    expect(storage).toContain('`account_${profileId}`');
    expect(storage).toContain("const p=getAccountPartitionPath(profileId)");
    expect(storage).not.toContain("const root=getProfilesDir()");
  });

  it("keeps storage categories non-overlapping and total exact", () => {
    const storage=read("desktop/electron/storage/index.ts");
    // Phase P: ONE canonical snapshot walk derives every category; the total
    // is the exact sum of non-overlapping parts (no repeated full appData walk).
    expect(storage).toContain("export function computeStorageSnapshot()");
    expect(storage).toContain("totalBytes: profilesBytes + databaseBytes + iconBytes + applicationBytes");
    expect(storage).toContain("applicationData: { bytes: t.applicationBytes");
    expect(storage).toContain("VOLATILE_CACHE_DIR_NAMES");
  });

  it("keeps safe cache cleanup session-preserving", () => {
    const storage=read("desktop/electron/storage/index.ts");
    const safeBlock=storage.slice(storage.indexOf("export async function clearCacheSafe"),storage.indexOf("export async function clearSessionSafe"));
    expect(safeBlock).toContain("await ses.clearCache()");
    expect(safeBlock).not.toContain("clearStorageData");
  });

  it("routes zoom, find, and print only through the active internal website", () => {
    const main=read("desktop/electron/main.ts");
    expect(main).toContain("function activeWebsiteEntry()");
    expect(main).toContain('ipcMain.handle("browser:zoom"');
    expect(main).toContain('ipcMain.handle("browser:find"');
    expect(main).toContain('ipcMain.handle("browser:print"');
    expect(main).toContain("entry.view.webContents.findInPage");
    expect(main).toContain("entry.view.webContents.print");
  });

  it("enforces 50–200% website zoom in 10% steps", () => {
    const main=read("desktop/electron/main.ts");
    expect(main).toContain("MIN_WEBSITE_ZOOM=50");
    expect(main).toContain("MAX_WEBSITE_ZOOM=200");
    expect(main).toContain("WEBSITE_ZOOM_STEP=10");
  });

  it("reserves renderer layout for find UI instead of covering the page", () => {
    const app=read("desktop/src/App.tsx");
    expect(app).toContain("findInputRef");
    expect(app).toContain("h-10 bg-bg-2 border-b");
    expect(app).toContain("browserStopFind");
  });

  it("supports Ctrl/Cmd+F and Ctrl/Cmd+P on the active website", () => {
    const main=read("desktop/electron/main.ts");
    expect(main).toContain('wc.on("before-input-event"');
    expect(main).toContain('key==="f"');
    expect(main).toContain('key==="p"');
    expect(main).toContain("activeTabId!==tabId");
    expect(main).not.toContain("globalShortcut");
  });

  it("provides Focus Mode with an always-visible exit control", () => {
    const app=read("desktop/src/App.tsx");
    expect(app).toContain("const [focusMode,setFocusMode]");
    expect(app).toMatch(/>(?:Exit Focus|.*Keluar Full Screen)/);
    expect(app).toContain("!focusMode && tabs.length > 0");
  });

  it("keeps the browser menu scoped and extension-free", () => {
    const main=read("desktop/electron/main.ts");
    const menu=main.slice(main.indexOf('ipcMain.handle("browser:showMenu"'),main.indexOf('ipcMain.handle("browser:updateBounds"'));
    expect(menu).toContain('label:"Find in Page"');
    expect(menu).toContain('label:"Print"');
    expect(menu).toContain("Focus Mode");
    expect(menu).not.toContain("Extension");
  });

  it("keeps TypeScript and CommonJS preload bridges synchronized", () => {
    const ts=read("desktop/electron/preload.ts");
    const cjs=read("desktop/electron/preload.cjs");
    for(const api of ["browserZoom","browserFind","browserStopFind","browserPrint","browserShowMenu","onBrowserCommand"]){
      expect(ts).toContain(api);
      expect(cjs).toContain(api);
    }
  });
});
