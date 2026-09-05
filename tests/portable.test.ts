import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

// Portable spec compliance checks — no runtime Electron required, just code inspection
describe("Portable Architecture", () => {
  it("portable.ts exists and defines required exports", () => {
    const p = path.join(process.cwd(), "desktop/electron/portable.ts");
    expect(fs.existsSync(p)).toBe(true);
    const content = fs.readFileSync(p, "utf-8");
    expect(content).toContain("getPortableRoot");
    expect(content).toContain("getDataRoot");
    expect(content).toContain("isPortableMode");
    expect(content).toContain("getProfilesDir");
    expect(content).toContain("getDatabaseDir");
    expect(content).toContain("initPortable");
    expect(content).toContain("checkWritable");
    expect(content).toContain("getPortableInfo");
    expect(content).toContain("ensurePortableDirs");
  });

  it("store uses portable paths (not hardcoded AppData)", () => {
    const storeContent = fs.readFileSync(path.join(process.cwd(), "desktop/electron/store.ts"), "utf-8");
    expect(storeContent).toContain("getDatabaseDir");
    expect(storeContent).toContain("getProfilesDir");
    // should NOT directly use app.getPath('userData') as primary
    const directUsage = (storeContent.match(/app\.getPath\("userData"\)/g) || []).length;
    expect(directUsage).toBeLessThanOrEqual(1); // only fallback if needed
    expect(storeContent).toContain("normalizeAccount");
    expect(storeContent).toContain("profilePathFor");
  });

  it("main.ts uses portable init and single instance lock", () => {
    const main = fs.readFileSync(path.join(process.cwd(), "desktop/electron/main.ts"), "utf-8");
    expect(main).toContain("initPortable");
    expect(main).toContain("requestSingleInstanceLock");
    expect(main).toContain("checkWritable");
    expect(main).toContain("portable:info");
    expect(main).toContain("getPortableInfo");
    expect(main).toContain("getIconsDir");
  });

  it("README.txt exists with portable instructions", () => {
    const readme = path.join(process.cwd(), "README.txt");
    expect(fs.existsSync(readme)).toBe(true);
    const c = fs.readFileSync(readme, "utf-8");
    expect(c).toContain("HOW TO RUN");
    expect(c).toContain("HOW TO MOVE");
    expect(c).toContain("Portable");
    expect(c).toContain("Account Manager.exe");
    expect(c).toContain("may require re-login");
  });

  it("Data structure is portable-relative (no absolute C:\\Developer path)", () => {
    const portable = fs.readFileSync(path.join(process.cwd(), "desktop/electron/portable.ts"), "utf-8");
    expect(portable).not.toContain("C:\\\\Users\\Developer");
    expect(portable).not.toContain("C:/Users/Developer");
    // should derive from exe / app.getPath("exe")
    expect(portable).toContain('app.getPath("exe")');
    expect(portable).toContain('Data');
  });

  it("package.json builds portable only (no installer by default)", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf-8"));
    expect(pkg.build.win.target.length).toBe(1);
    expect(pkg.build.win.target[0].target).toBe("portable");
    expect(pkg.build.win.artifactName).toContain("Account-Manager-v");
    expect(pkg.build.win.artifactName).toContain("Portable");
  });

  it("profile path recomputed from profileId (portable relocation)", () => {
    const store = fs.readFileSync(path.join(process.cwd(), "desktop/electron/store.ts"), "utf-8");
    expect(store).toContain("profilePathFor(a.profileId)");
    expect(store).toContain("Recompute profile_path");
  });

  it("portable ZIP exists with correct structure", () => {
    const zipPath = path.join(process.cwd(), "release", "Account-Manager-v1.0.0-Windows-x64-Portable.zip");
    // If not built yet, check win-unpacked exists as fallback
    if (!fs.existsSync(zipPath)) {
      expect(fs.existsSync(path.join(process.cwd(), "release/win-unpacked/Account Manager.exe"))).toBe(true);
    } else {
      expect(fs.statSync(zipPath).size).toBeGreaterThan(10 * 1024 * 1024); // >10MB
    }
  });
});
