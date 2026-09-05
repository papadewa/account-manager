import { describe, it, expect } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";

describe("Phase 12 — portable helper and data preservation", () => {
  it("replaces application files and preserves Data without modifying sentinel data", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-update-test-"));
    const appRoot = path.join(tempRoot, "TestApp");
    const dataDir = path.join(appRoot, "Data");
    const sentinelPath = path.join(dataDir, "sentinel-user-data.txt");
    const stagedRoot = path.join(tempRoot, "StagedUpdate");

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(stagedRoot, { recursive: true });
    fs.mkdirSync(path.join(appRoot, "resources"), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, "resources"), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, "Data"), { recursive: true });

    const originalAppFile = path.join(appRoot, "Account Manager.exe.mock");
    const originalAppAsar = path.join(appRoot, "resources", "app.asar.mock");
    const stagedAppFile = path.join(stagedRoot, "Account Manager.exe.mock");
    const stagedAppAsar = path.join(stagedRoot, "resources", "app.asar.mock");

    fs.writeFileSync(originalAppFile, "old app binary\n");
    fs.writeFileSync(originalAppAsar, "old asar\n");
    fs.writeFileSync(sentinelPath, "keep-me\n");

    fs.writeFileSync(stagedAppFile, "new app binary\n");
    fs.writeFileSync(stagedAppAsar, "new asar\n");
    fs.writeFileSync(path.join(stagedRoot, "Data", "from-update.txt"), "must-not-copy\n");

    const helperPath = path.join(process.cwd(), "desktop", "scripts", "portable-updater-helper.cjs");
    const result = spawnSync(process.execPath, [helperPath, JSON.stringify({
      appRoot,
      dataRoot: dataDir,
      packagePath: stagedRoot,
      stageRoot: stagedRoot,
      relaunch: false,
      parentPid: 0,
    })], { encoding: "utf-8" });

    expect(result.status).toBe(0);
    expect(fs.readFileSync(originalAppFile, "utf8")).toBe("new app binary\n");
    expect(fs.readFileSync(originalAppAsar, "utf8")).toBe("new asar\n");
    expect(fs.readFileSync(sentinelPath, "utf8")).toBe("keep-me\n");
    expect(fs.existsSync(path.join(appRoot, "Data", "from-update.txt"))).toBe(false);
    expect(fs.readFileSync(path.join(stagedRoot, "account-manager-update.log"), "utf8")).toContain("SUCCESS");
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("rejects traversal and preserves the original app on failed replacement", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-update-failure-"));
    const appRoot = path.join(tempRoot, "TestApp");
    fs.mkdirSync(appRoot, { recursive: true });
    const targetFile = path.join(appRoot, "Account Manager.exe.mock");
    fs.writeFileSync(targetFile, "original\n");

    const helperPath = path.join(process.cwd(), "desktop", "scripts", "portable-updater-helper.cjs");
    const result = spawnSync(process.execPath, [helperPath, JSON.stringify({
      appRoot,
      dataRoot: path.join(appRoot, "Data"),
      packagePath: path.join(tempRoot, "..", "escape"),
      stageRoot: tempRoot,
      relaunch: false,
      parentPid: 0,
    })], { encoding: "utf-8" });

    expect(result.status).toBe(1);
    expect(fs.readFileSync(targetFile, "utf8")).toBe("original\n");
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("rolls back files already replaced when a later replacement fails", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-update-rollback-"));
    const appRoot = path.join(tempRoot, "TestApp");
    const stagedRoot = path.join(tempRoot, "StagedUpdate");
    fs.mkdirSync(path.join(appRoot, "Data"), { recursive: true });
    fs.mkdirSync(stagedRoot, { recursive: true });
    fs.writeFileSync(path.join(appRoot, "a.mock"), "old-a");
    fs.writeFileSync(path.join(appRoot, "b.mock"), "old-b");
    fs.writeFileSync(path.join(appRoot, "Data", "sentinel-user-data.txt"), "unchanged");
    fs.writeFileSync(path.join(stagedRoot, "a.mock"), "new-a");
    fs.writeFileSync(path.join(stagedRoot, "b.mock"), "new-b");
    fs.mkdirSync(path.join(stagedRoot, "Data"));
    fs.writeFileSync(path.join(stagedRoot, "Data", "sentinel-user-data.txt"), "malicious-update-data");

    const helperPath = path.join(process.cwd(), "desktop", "scripts", "portable-updater-helper.cjs");
    const result = spawnSync(process.execPath, [helperPath, JSON.stringify({
      appRoot,
      dataRoot: path.join(appRoot, "Data"),
      packagePath: stagedRoot,
      stageRoot: stagedRoot,
      relaunch: false,
      parentPid: 0,
    })], { encoding: "utf-8", env: { ...process.env, ACCOUNT_MANAGER_UPDATER_TEST_FAIL: "b.mock" } });

    expect(result.status).toBe(1);
    expect(fs.readFileSync(path.join(appRoot, "a.mock"), "utf8")).toBe("old-a");
    expect(fs.readFileSync(path.join(appRoot, "b.mock"), "utf8")).toBe("old-b");
    expect(fs.readFileSync(path.join(appRoot, "Data", "sentinel-user-data.txt"), "utf8")).toBe("unchanged");
    expect(fs.readFileSync(path.join(stagedRoot, "account-manager-update.log"), "utf8")).toContain("RESTORE SUCCEEDED");
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });
});
