#!/usr/bin/env node

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const DATA_NAME = "Data";
const LOG_NAME = "account-manager-update.log";

function fail(message) {
  throw new Error(message);
}

function isWithin(root, candidate) {
  const base = path.resolve(root);
  const target = path.resolve(candidate);
  return target === base || target.startsWith(base + path.sep);
}

function validateRoot(root) {
  if (!path.isAbsolute(root) || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    fail("Application root must be an existing absolute directory.");
  }
  return path.resolve(root);
}

function validateChild(root, candidate, label) {
  if (!path.isAbsolute(candidate) || !isWithin(root, candidate) || path.resolve(candidate) === path.resolve(root)) {
    fail(`${label} escapes its trusted root.`);
  }
  return path.resolve(candidate);
}

function assertSafeTree(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) fail(`Symbolic links are not allowed in staged updates: ${entry.name}`);
    const child = validateChild(root, path.join(root, entry.name), "Staged entry");
    if (entry.isDirectory()) assertSafeTree(child);
  }
}

function copyTree(source, target) {
  const stat = fs.statSync(source);
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source)) copyTree(path.join(source, entry), path.join(target, entry));
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

function removeTree(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function extractZip(zipPath, destination) {
  if (process.platform !== "win32") fail("ZIP extraction is only supported by the Windows portable updater.");
  fs.mkdirSync(destination, { recursive: true });
  const escapedZip = zipPath.replace(/'/g, "''");
  const escapedDestination = destination.replace(/'/g, "''");
  const script = [
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `$zip=[IO.Compression.ZipFile]::OpenRead('${escapedZip}')`,
    `try { $root=[IO.Path]::GetFullPath('${escapedDestination}' + [IO.Path]::DirectorySeparatorChar); foreach($entry in $zip.Entries) { $target=[IO.Path]::GetFullPath((Join-Path '${escapedDestination}' $entry.FullName)); if(-not $target.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) { throw 'Archive traversal rejected' } }; [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip,'${escapedDestination}', $true) } finally { $zip.Dispose() }`,
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) fail(`Unable to extract staged update: ${(result.stderr || result.stdout || "unknown error").trim()}`);
}

function waitForExit(pid) {
  if (!pid || pid === process.pid) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 5 * 60 * 1000;
    const poll = () => {
      try {
        process.kill(pid, 0);
        if (Date.now() >= deadline) return reject(new Error("Timed out waiting for Account Manager to exit."));
        setTimeout(poll, 250);
      } catch {
        resolve();
      }
    };
    poll();
  });
}

async function run(context) {
  const appRoot = validateRoot(String(context.appRoot || ""));
  const dataRoot = validateChild(appRoot, String(context.dataRoot || path.join(appRoot, DATA_NAME)), "Data root");
  if (path.basename(dataRoot).toLowerCase() !== DATA_NAME.toLowerCase()) fail("Data root is not the protected portable Data directory.");

  const packagePath = path.resolve(String(context.packagePath || ""));
  const stageRoot = path.resolve(String(context.stageRoot || path.dirname(packagePath)));
  if (!path.isAbsolute(String(context.packagePath || "")) || !path.isAbsolute(String(context.stageRoot || path.dirname(packagePath)))) fail("Stage paths must be absolute.");
  if (!isWithin(stageRoot, packagePath)) fail("Package path escapes the trusted staging root.");
  if (isWithin(appRoot, stageRoot) || isWithin(stageRoot, appRoot) || isWithin(dataRoot, stageRoot)) fail("Staging root overlaps the portable application root.");
  if (!fs.existsSync(packagePath)) fail("Verified staged update does not exist.");

  await waitForExit(Number(context.parentPid || 0));

  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-replace-"));
  const extractedRoot = path.join(workRoot, "payload");
  const backupRoot = path.join(workRoot, "backup");
  const created = [];
  const replaced = [];
  let payloadRoot = packagePath;

  try {
    if (fs.statSync(packagePath).isFile()) {
      const ext = path.extname(packagePath).toLowerCase();
      if (ext === ".zip") {
        extractZip(packagePath, extractedRoot);
        payloadRoot = extractedRoot;
      } else if (ext === ".exe") {
        fs.mkdirSync(extractedRoot, { recursive: true });
        const targetExeName = context.executablePath ? path.basename(context.executablePath) : "Account Manager.exe";
        fs.copyFileSync(packagePath, path.join(extractedRoot, targetExeName));
        payloadRoot = extractedRoot;
      } else {
        fail("Staged package must be a ZIP, EXE, or an extracted directory.");
      }
    }
    if (!fs.statSync(payloadRoot).isDirectory()) fail("Staged payload is not a directory.");
    assertSafeTree(payloadRoot);

    const payloadEntries = fs.readdirSync(payloadRoot, { withFileTypes: true });
    if (!payloadEntries.length) fail("Staged payload is empty.");
    for (const entry of payloadEntries) {
      if (entry.name.toLowerCase() === DATA_NAME.toLowerCase()) continue;
      const source = validateChild(payloadRoot, path.join(payloadRoot, entry.name), "Staged entry");
      const target = validateChild(appRoot, path.join(appRoot, entry.name), "Application target");
      if (isWithin(dataRoot, target)) fail("Replacement attempted to enter Data/.");

      if (fs.existsSync(target)) {
        const backup = path.join(backupRoot, entry.name);
        copyTree(target, backup);
        replaced.push({ target, backup });
      } else {
        created.push(target);
      }
      removeTree(target);
      copyTree(source, target);
      if (process.env.ACCOUNT_MANAGER_UPDATER_TEST_FAIL === entry.name) fail("Injected replacement failure.");
    }

    let relaunchTarget = "";
    if (context.relaunch) {
      const requested = context.executablePath ? path.resolve(String(context.executablePath)) : path.join(appRoot, "Account Manager.exe");
      relaunchTarget = validateChild(appRoot, requested, "Relaunch executable");
      if (!fs.existsSync(relaunchTarget)) fail("Relaunch executable is missing after replacement.");
      // Await spawn outcome: a detached child that fails to start must NOT
      // be reported as SUCCESS. Failure here rolls back to the old build.
      const launched = await new Promise((resolve) => {
        let child;
        try {
          child = spawn(relaunchTarget, [], { cwd: appRoot, detached: true, stdio: "ignore", windowsHide: false });
        } catch {
          resolve(false);
          return;
        }
        child.once("error", () => resolve(false));
        child.once("spawn", () => resolve(true));
        setTimeout(() => resolve(true), 2000);
      });
      try {
        if (launched && child && typeof child.unref === "function") child.unref();
      } catch {}
      if (!launched) fail("Relaunched application failed to start.");
    }

    fs.writeFileSync(path.join(stageRoot, LOG_NAME), `SUCCESS\nrelaunch=${relaunchTarget || "ready"}\n`, "utf8");
    removeTree(workRoot);
  } catch (error) {
    let restoreError = null;
    try {
      for (const target of created.reverse()) removeTree(target);
      for (const item of replaced.reverse()) {
        removeTree(item.target);
        copyTree(item.backup, item.target);
      }
    } catch (restoreFailure) {
      restoreError = restoreFailure;
    }
    try {
      fs.writeFileSync(path.join(stageRoot, LOG_NAME), `FAILED\n${error.message}\n${restoreError ? `RESTORE FAILED: ${restoreError.message}\n` : "RESTORE SUCCEEDED\n"}`, "utf8");
    } catch {}
    removeTree(workRoot);
    if (restoreError) fail(`${error.message} Restore also failed: ${restoreError.message}`);
    throw error;
  }
}

let context;
try {
  context = JSON.parse(process.argv[2] || "{}");
} catch {
  console.error("[helper] invalid JSON context");
  process.exit(1);
}

run(context).then(() => process.exit(0)).catch((error) => {
  console.error(`[helper] ${error && error.message ? error.message : error}`);
  process.exit(1);
});
