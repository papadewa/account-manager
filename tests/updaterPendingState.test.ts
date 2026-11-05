import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { spawnSync } from "child_process";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/mock_userData", getAppPath: () => "/tmp/mock_app" },
  session: { fromPartition: () => ({}) },
  shell: {},
  BrowserWindow: class {},
}));

import {
  PortableUpdateManager,
  decidePendingUpdateOutcome,
  readPendingUpdateState,
  writePendingUpdateState,
  clearPendingUpdateState,
  readHelperLogOutcome,
  purgeAbandonedStageDirs,
  isValidManifestForPlatform,
} from "../desktop/electron/services/updaterService.js";

function fakeApp(version = "1.2.0") {
  return { getVersion: () => version, getAppPath: () => "/tmp/mock_app", quit: () => undefined, relaunch: () => undefined };
}

function validPending(over: Record<string, unknown> = {}) {
  return {
    expectedVersion: "1.2.1",
    stagedPath: path.join(os.tmpdir(), "x", "update-package.exe"),
    stageDir: path.join(os.tmpdir(), "x"),
    packageHash: "a".repeat(64),
    downloadUrl: "https://example.invalid/r.exe",
    signature: "",
    signingKeyId: "embedded-public-key",
    signatureAlgorithm: "ed25519",
    createdAt: Date.now(),
    ...over,
  };
}

describe("pending update state + boot reconcile decisions", () => {
  it("round-trips valid state and rejects malformed shapes", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "am-pending-"));
    const state = validPending({ stagedPath: path.join(root, "p.exe"), stageDir: root });
    writePendingUpdateState(root, state);
    expect(readPendingUpdateState(root)).toEqual(state);
    clearPendingUpdateState(root);
    expect(readPendingUpdateState(root)).toBeNull();
    expect(readPendingUpdateState(path.join(root, "missing"))).toBeNull();
    for (const bad of [{}, { expectedVersion: "" }, { ...state, packageHash: "zz" }, { ...state, createdAt: NaN }, [], "x"]) {
      expect(() => writePendingUpdateState(root, bad as never)).toThrow();
    }
    expect(readPendingUpdateState(root)).toBeNull();
  });

  it("decides NONE/COMPLETED/READY_RESUME/FAILED without guessing", () => {
    const p = validPending();
    expect(decidePendingUpdateOutcome({ runningVersion: "1.2.0", pending: null, artifactIntact: false, helperLog: null }).kind).toBe("NONE");
    expect(decidePendingUpdateOutcome({ runningVersion: "1.2.1", pending: p, artifactIntact: true, helperLog: "SUCCESS" }).kind).toBe("COMPLETED");
    expect(decidePendingUpdateOutcome({ runningVersion: "1.2.1", pending: p, artifactIntact: false, helperLog: null }).kind).toBe("COMPLETED");
    expect(decidePendingUpdateOutcome({ runningVersion: "1.2.0", pending: p, artifactIntact: true, helperLog: null }).kind).toBe("READY_RESUME");
    expect(decidePendingUpdateOutcome({ runningVersion: "1.2.0", pending: p, artifactIntact: true, helperLog: "FAILED" }).kind).toBe("FAILED");
    expect(decidePendingUpdateOutcome({ runningVersion: "1.2.0", pending: p, artifactIntact: false, helperLog: null }).kind).toBe("FAILED");
    // Old version can never mark complete.
    const d = decidePendingUpdateOutcome({ runningVersion: "1.2.0", pending: p, artifactIntact: true, helperLog: "SUCCESS" });
    expect(d.kind).not.toBe("COMPLETED");
  });

  it("reads helper log outcome strictly", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "am-helplog-"));
    expect(readHelperLogOutcome(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, "account-manager-update.log"), "SUCCESS\nrelaunch=x\n");
    expect(readHelperLogOutcome(dir)).toBe("SUCCESS");
    fs.writeFileSync(path.join(dir, "account-manager-update.log"), "FAILED\nboom\n");
    expect(readHelperLogOutcome(dir)).toBe("FAILED");
    fs.writeFileSync(path.join(dir, "account-manager-update.log"), "garbage\n");
    expect(readHelperLogOutcome(dir)).toBeNull();
  });

  it("purges only abandoned downloader-shaped stage dirs", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "am-stagepurge-"));
    const keep = path.join(root, "1700000000000-abc123");
    const drop = path.join(root, "1700000000001-def456");
    fs.mkdirSync(keep, { recursive: true });
    fs.writeFileSync(path.join(keep, "update-package.exe"), "k");
    fs.mkdirSync(drop, { recursive: true });
    fs.writeFileSync(path.join(drop, "update-package.exe"), "d");
    fs.writeFileSync(path.join(drop, "account-manager-update.log"), "SUCCESS");
    const weird = path.join(root, "not-a-stage");
    fs.mkdirSync(weird, { recursive: true });
    fs.writeFileSync(path.join(weird, "update-package.exe"), "w");
    const res = purgeAbandonedStageDirs(root, keep);
    expect(res.removed).toBe(1);
    expect(fs.existsSync(keep)).toBe(true);
    expect(fs.existsSync(drop)).toBe(false);
    expect(fs.existsSync(weird)).toBe(true);
  });

  it("rejects equal-version manifests as non-updates", () => {
    expect(
      isValidManifestForPlatform(
        { latest_version: "1.2.0", download_url: "https://example.invalid/r.exe", package_hash: "b".repeat(64) },
        "1.2.0",
        "win32",
        "x64",
      ),
    ).toBe(false);
  });
});

describe("staged adoption re-verifies before use", () => {
  it("adopts intact payloads and rejects bad/partial ones", async () => {
    const mgr = new PortableUpdateManager(fakeApp() as never);
    const updatesRoot = path.join(os.tmpdir(), "account-manager-updates");
    fs.mkdirSync(updatesRoot, { recursive: true });
    const stage = fs.mkdtempSync(path.join(updatesRoot, `${Date.now()}-adopt1`));
    const file = path.join(stage, "update-package.exe");
    const bytes = crypto.randomBytes(2048);
    fs.writeFileSync(file, bytes);
    const hash = crypto.createHash("sha256").update(bytes).digest("hex");
    const ok = await mgr.adoptStagedPackage(file, { package_hash: hash, latest_version: "1.2.1" });
    expect(ok.ok).toBe(true);
    expect(mgr.getState().status).toBe("READY");
    const bad = await mgr.adoptStagedPackage(file, { package_hash: "0".repeat(64), latest_version: "9.9.9" });
    expect(bad.ok).toBe(false);
    fs.writeFileSync(file, Buffer.alloc(0));
    const partial = await mgr.adoptStagedPackage(file, { package_hash: hash, latest_version: "1.2.1" });
    expect(partial.ok).toBe(false);
    fs.rmSync(stage, { recursive: true, force: true });
  }, 60000);
});

describe("portable helper replacement harness (isolated fixture roots)", () => {
  const helper = path.join(process.cwd(), "desktop/scripts/portable-updater-helper.cjs");

  function fixtureAppRoot(tag: string) {
    const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), `am-fixture-app-${tag}-`));
    const dataRoot = path.join(appRoot, "Data");
    fs.mkdirSync(path.join(dataRoot, "profiles"), { recursive: true });
    fs.mkdirSync(path.join(dataRoot, "settings"), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, "device_identity.enc"), "device-secret-sentinel");
    fs.writeFileSync(path.join(dataRoot, "device_id.txt"), "dev-id-sentinel");
    fs.writeFileSync(path.join(dataRoot, "settings", "settings.json"), "{}");
    fs.writeFileSync(path.join(dataRoot, "profiles", "cookie-sentinel.bin"), "cookies");
    // Legacy dev-only dir must never be touched by replacement.
    fs.mkdirSync(path.join(appRoot, "local-dev"), { recursive: true });
    fs.writeFileSync(path.join(appRoot, "local-dev", "entitlement.override.json"), JSON.stringify({ plan: "PRO" }));
    return { appRoot, dataRoot };
  }
  function stageExe(content: string) {
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-fixture-stage-"));
    const packagePath = path.join(stageDir, "update-package.exe");
    fs.writeFileSync(packagePath, content);
    return { stageDir, packagePath };
  }
  function runHelper(context: Record<string, unknown>, extraEnv: Record<string, string> = {}) {
    return spawnSync(process.execPath, [helper, JSON.stringify(context)], {
      encoding: "utf8",
      timeout: 120000,
      env: { ...process.env, ...extraEnv },
    });
  }

  it("replaces the old executable, keeps Data byte-identical, logs SUCCESS with exact relaunch path", () => {
    const { appRoot, dataRoot } = fixtureAppRoot("ok");
    const oldName = "Account-Manager-v9.9.8-Windows-x64-Portable.exe";
    const oldExe = path.join(appRoot, oldName);
    fs.writeFileSync(oldExe, "OLD-APP-BYTES-v9.9.8");
    const { stageDir, packagePath } = stageExe("NEW-APP-BYTES-v9.9.9");
    const res = runHelper({
      appRoot, dataRoot, packagePath, stageDir, executablePath: oldExe, relaunch: false, parentPid: 0,
    });
    expect(res.status).toBe(0);
    expect(fs.readFileSync(oldExe, "utf-8")).toBe("NEW-APP-BYTES-v9.9.9");
    expect(fs.readFileSync(path.join(dataRoot, "device_identity.enc"), "utf-8")).toBe("device-secret-sentinel");
    expect(fs.readFileSync(path.join(dataRoot, "device_id.txt"), "utf-8")).toBe("dev-id-sentinel");
    expect(fs.readFileSync(path.join(dataRoot, "profiles", "cookie-sentinel.bin"), "utf-8")).toBe("cookies");
    expect(fs.readFileSync(path.join(appRoot, "local-dev", "entitlement.override.json"), "utf-8")).toContain("PRO");
    const log = fs.readFileSync(path.join(stageDir, "account-manager-update.log"), "utf-8");
    expect(log.startsWith("SUCCESS")).toBe(true);
  }, 120000);

  it("relaunch spawns the exact replaced executable path", () => {
    // Deterministic live-spawn proof: compile a tiny sleeper that writes a
    // marker beside itself, stage it as the update, and observe the marker.
    const csc = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";
    expect(fs.existsSync(csc)).toBe(true);
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-sleeper-src-"));
    const sleeperCs = path.join(srcDir, "sleeper.cs");
    fs.writeFileSync(
      sleeperCs,
      'using System; using System.IO; using System.Threading;\n' +
        "class AmRelaunchProbe { static void Main() { try { File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, \"relaunched.marker\"), \"started\"); } catch {} Thread.Sleep(20000); } }\n",
    );
    const sleeperExe = path.join(srcDir, "am-relaunch-target.exe");
    const compiled = spawnSync(csc, ["/nologo", `/out:${sleeperExe}`, sleeperCs], { encoding: "utf8", timeout: 120000 });
    expect(compiled.status).toBe(0);
    expect(fs.existsSync(sleeperExe)).toBe(true);
    const { appRoot, dataRoot } = fixtureAppRoot("spawn-ok");
    const oldExe = path.join(appRoot, "am-relaunch-target.exe");
    fs.writeFileSync(oldExe, "OLD-BYTES");
    const { stageDir, packagePath } = stageExe("PLACEHOLDER");
    fs.writeFileSync(packagePath, fs.readFileSync(sleeperExe));
    const res = runHelper({
      appRoot, dataRoot, packagePath, stageDir, executablePath: oldExe, relaunch: true, parentPid: 0,
    });
    expect(res.status).toBe(0);
    const log = fs.readFileSync(path.join(stageDir, "account-manager-update.log"), "utf-8");
    expect(log.startsWith("SUCCESS")).toBe(true);
    expect(log).toContain(`relaunch=${oldExe}`);
    // The spawned copy proves execution by writing its marker file.
    const marker = path.join(appRoot, "relaunched.marker");
    let executed = fs.existsSync(marker);
    for (let i = 0; i < 20 && !executed; i++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      executed = fs.existsSync(marker);
    }
    try {
      spawnSync("taskkill.exe", ["/F", "/IM", "am-relaunch-target.exe"], { encoding: "utf8", timeout: 30000 });
    } catch {}
    expect(executed).toBe(true);
  }, 180000);

  it("rolls back and reports FAILED when a later replacement fails", () => {
    const { appRoot, dataRoot } = fixtureAppRoot("rb");
    const oldExe = path.join(appRoot, "app.exe");
    fs.writeFileSync(oldExe, "OLD-BYTES");
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-fixture-stage-"));
    const pkg2 = path.join(stageDir, "update-package.exe");
    fs.writeFileSync(pkg2, "NEW-BYTES");
    // The staged exe is renamed to the running basename ("app.exe") before
    // the loop, so the injected failure triggers right after replacement.
    const res = runHelper(
      { appRoot, dataRoot, packagePath: pkg2, stageDir, executablePath: oldExe, relaunch: false, parentPid: 0 },
      { ACCOUNT_MANAGER_UPDATER_TEST_FAIL: "app.exe" },
    );
    expect(res.status).not.toBe(0);
    // Rollback preserved the original executable and Data.
    expect(fs.readFileSync(oldExe, "utf-8")).toBe("OLD-BYTES");
    expect(fs.readFileSync(path.join(dataRoot, "device_identity.enc"), "utf-8")).toBe("device-secret-sentinel");
    const log = fs.readFileSync(path.join(stageDir, "account-manager-update.log"), "utf-8");
    expect(log.startsWith("FAILED")).toBe(true);
    expect(log).toContain("RESTORE SUCCEEDED");
  }, 120000);

  it("failed relaunch target rolls back and reports FAILED", () => {
    const { appRoot, dataRoot } = fixtureAppRoot("spawn");
    const oldExe = path.join(appRoot, "app.exe");
    fs.writeFileSync(oldExe, "OLD-BYTES");
    // A non-executable target exists (passes path checks) but cannot spawn:
    // staged content is installed over it, then launch fails deterministically.
    const fakeTarget = path.join(appRoot, "not-really.exe");
    fs.writeFileSync(fakeTarget, "this is not executable code");
    const { stageDir, packagePath } = stageExe("NEW-BYTES");
    const res = runHelper({
      appRoot, dataRoot, packagePath, stageDir, executablePath: fakeTarget, relaunch: true, parentPid: 0,
    });
    expect(res.status).not.toBe(0);
    const log = fs.readFileSync(path.join(stageDir, "account-manager-update.log"), "utf-8");
    expect(log.startsWith("FAILED")).toBe(true);
    expect(log).toContain("RESTORE SUCCEEDED");
    // Rollback restored the replaced target; the unrelated old exe is intact.
    expect(fs.readFileSync(fakeTarget, "utf-8")).toBe("this is not executable code");
    expect(fs.readFileSync(oldExe, "utf-8")).toBe("OLD-BYTES");
  }, 120000);
});
