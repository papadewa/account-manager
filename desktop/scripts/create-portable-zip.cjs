const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const version = require("../package.json").version || "1.0.0";
const releaseDir = path.join(__dirname, "..", "release");
const portableExeName = `Account-Manager-v${version}-Windows-x64-Portable.exe`;
const portableExePath = path.join(releaseDir, portableExeName);
const zipName = `Account-Manager-v${version}-Windows-x64-Portable.zip`;
const zipPath = path.join(releaseDir, zipName);

// Find portable exe (electron-builder may produce different name case)
let exePath = portableExePath;
if (!fs.existsSync(exePath)) {
  const alt = fs.readdirSync(releaseDir).find(f => f.toLowerCase().includes("portable") && f.endsWith(".exe"));
  if (alt) exePath = path.join(releaseDir, alt);
}

const stagingRoot = path.join(releaseDir, "_staging");
const appFolder = path.join(stagingRoot, "Account Manager");
if (fs.existsSync(stagingRoot)) fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.mkdirSync(appFolder, { recursive: true });

const unpackedDir = path.join(releaseDir, "win-unpacked");
if (fs.existsSync(unpackedDir) && fs.existsSync(path.join(unpackedDir, "Account Manager.exe"))) {
  // True unpacked portable application — copy entire win-unpacked content into "Account Manager" folder in ZIP
  console.log("[zip] Packaging win-unpacked dir into portable zip payload");
  const copyRecursive = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, entry.name);
      const d = path.join(dst, entry.name);
      if (entry.isDirectory()) copyRecursive(s, d);
      else fs.copyFileSync(s, d);
    }
  };
  copyRecursive(unpackedDir, appFolder);
  console.log("[zip] Copied win-unpacked ->", appFolder);
} else if (fs.existsSync(exePath)) {
  // Fallback: single-file portable exe
  const targetExe = path.join(appFolder, "Account Manager.exe");
  fs.copyFileSync(exePath, targetExe);
  console.log("[zip] Copied portable exe:", exePath, "->", targetExe);
} else {
  console.error("[zip] No portable payload found (neither win-unpacked nor portable exe)");
  console.error(fs.readdirSync(releaseDir));
  process.exit(1);
}

// Create empty Data structure (will be auto-created on first launch, but include for spec)
const dataSubdirs = ["database", "profiles", "icons", "cache", "backups", "logs", "settings"];
for (const d of dataSubdirs) {
  fs.mkdirSync(path.join(appFolder, "Data", d), { recursive: true });
  // placeholder to keep empty dirs in zip (some zips ignore empty dirs)
  fs.writeFileSync(path.join(appFolder, "Data", d, ".keep"), "");
}
console.log("[zip] Created Data subdirs");

// Copy README.txt to portable folder
const readmeSrc = path.join(__dirname, "..", "README.txt");
if (fs.existsSync(readmeSrc)) {
  fs.copyFileSync(readmeSrc, path.join(appFolder, "README.txt"));
  console.log("[zip] Copied README.txt");
} else {
  // fallback: generate minimal
  fs.writeFileSync(path.join(appFolder, "README.txt"), "Account Manager Portable\r\nSee README.txt in repo\r\n");
}

// Change log and license if exist
for (const extra of ["CHANGELOG.txt", "LICENSE.txt"]) {
  const src = path.join(__dirname, "..", extra);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(appFolder, extra));
}

// Create ZIP using PowerShell Compress-Archive (Windows)
try {
  // Remove old zip
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const psCmd = `Compress-Archive -Path '${appFolder}' -DestinationPath '${zipPath}' -Force`;
  console.log("[zip] Creating:", zipPath);
  execSync(`powershell -NoProfile -Command "${psCmd}"`, { stdio: "inherit" });
  // Verify
  if (fs.existsSync(zipPath)) {
    const stat = fs.statSync(zipPath);
    console.log(`[zip] Created ${zipName} (${(stat.size/1024/1024).toFixed(1)} MB)`);
  }
} catch (e) {
  console.error("[zip] Compress-Archive failed, trying alternative:", e.message);
  // Try with tar if available
  try {
    const tmpZip = zipPath.replace(".zip", "_tmp.zip");
    execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${appFolder}/*' -DestinationPath '${tmpZip}' -Force"`, { stdio: "inherit" });
  } catch (e2) {
    console.error("[zip] fallback failed", e2.message);
    process.exit(1);
  }
}

// Cleanup staging (keep exe and zip)
console.log("[zip] Done. Output:", zipPath);
