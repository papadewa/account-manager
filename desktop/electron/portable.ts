import * as electronModule from "electron";
const app: any = (electronModule as any)?.app || (electronModule as any)?.default?.app;
import fs from "fs";
import path from "path";

/**
 * Portable Mode — Final Release v1.0
 *
 * Principle: Application + User Data = Self-contained Portable Workspace
 *
 * Portable root = directory containing the executable (when packaged)
 *                 or project root (when dev)
 * Data root     = <portableRoot>/Data
 *
 * Structure:
 *   Account Manager/
 *   ├── Account Manager.exe
 *   ├── Data/
 *   │   ├── database/
 *   │   ├── profiles/
 *   │   ├── icons/
 *   │   ├── cache/
 *   │   ├── backups/
 *   │   ├── logs/
 *   │   └── settings/
 *   └── Resources/
 */

let _portableRoot: string | null = null;
let _dataRoot: string | null = null;
let _isPortable: boolean = false;

function isTestRuntime(): boolean {
  return process.env.NODE_ENV === "test" || process.env.VITEST === "true";
}

function isSameOrWithin(candidate: string, parent: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function assertSafeTestDataRoot(candidate: string): string {
  if (!candidate || !path.isAbsolute(candidate)) {
    throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_DATA_ROOT must be an absolute path");
  }

  const resolvedCandidate = path.resolve(candidate);
  const protectedDataRoot = path.resolve(process.cwd(), "Data");
  if (isSameOrWithin(resolvedCandidate, protectedDataRoot)) {
    throw new Error(`Test isolation violation: refusing protected runtime Data path: ${resolvedCandidate}`);
  }

  return resolvedCandidate;
}

export function getPortableRoot(): string {
  if (_portableRoot) return _portableRoot;
  try {
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
      // Electron-builder portable launcher sets this to the folder containing the .exe
      _portableRoot = process.env.PORTABLE_EXECUTABLE_DIR;
    } else if (app?.isPackaged) {
      // Unpacked portable app (e.g. from ZIP) — exe is directly inside <PortableRoot>
      _portableRoot = path.dirname(app.getPath("exe"));
    } else {
      // dev: project root (where package.json lives) — use app.getAppPath() or cwd
      const appPath = app?.getAppPath ? app.getAppPath() : process.cwd();
      _portableRoot = appPath || process.cwd();
      if (!fs.existsSync(path.join(_portableRoot || process.cwd(), "package.json"))) {
        _portableRoot = process.cwd();
      }
    }
  } catch {
    _portableRoot = process.cwd();
  }
  return _portableRoot || process.cwd();
}

export function getDataRoot(): string {
  if (_dataRoot) return _dataRoot;
  if (isTestRuntime()) {
    const isolatedRoot = process.env.ACCOUNT_MANAGER_TEST_DATA_ROOT;
    if (!isolatedRoot) {
      throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_DATA_ROOT is required in test mode");
    }
    _dataRoot = assertSafeTestDataRoot(isolatedRoot);
    return _dataRoot;
  }
  _dataRoot = path.join(getPortableRoot(), "Data");
  return _dataRoot;
}

export function isPortableMode(): boolean {
  return _isPortable;
}

export function getDatabaseDir(): string {
  return path.join(getDataRoot(), "database");
}

export function getProfilesDir(): string {
  return path.join(getDataRoot(), "profiles");
}

export function getIconsDir(): string {
  return path.join(getDataRoot(), "icons");
}

export function getCacheDir(): string {
  return path.join(getDataRoot(), "cache");
}

export function getBackupsDir(): string {
  return path.join(getDataRoot(), "backups");
}

export function getLogsDir(): string {
  return path.join(getDataRoot(), "logs");
}

export function getSettingsDir(): string {
  return path.join(getDataRoot(), "settings");
}

export function getExtensionsDir(): string {
  return path.join(getDataRoot(), "extensions");
}

export function getExtensionsStagingDir(): string {
  return path.join(getExtensionsDir(), "staging");
}

export function getExtensionsInstalledDir(): string {
  return path.join(getExtensionsDir(), "installed");
}

// Legacy favicons dir (now icons) — keep alias for migration
export function getFaviconsDir(): string {
  return getIconsDir();
}

export function getDatabasePath(): string {
  // Canonical only — legacy handled via one-time migration in migrateLegacyData()
  return path.join(getDatabaseDir(), "workspace-db.json");
}

export function getSettingsPath_(): string {
  return path.join(getSettingsDir(), "settings.json");
}

/**
 * Initialize portable mode — MUST be called before app.whenReady, before any store init.
 * Overrides app.getPath('userData') to point to <PortableRoot>/Data
 */
export function initPortable(): { portableRoot: string; dataRoot: string; isPortable: boolean } {
  const portableRoot = getPortableRoot();
  const dataRoot = getDataRoot();

  // Portable mode is ALWAYS true for packaged builds
  // For dev, also treat as portable (so dev data goes to ./Data)
  _isPortable = true;

  // Override Electron's userData to portable Data directory
  // This must happen before any code calls app.getPath('userData')
  try {
    const currentUserData = app.getPath("userData");
    // Only override if not already pointing to our Data root
    const resolvedCurrent = path.resolve(currentUserData);
    const resolvedData = path.resolve(dataRoot);
    if (resolvedCurrent !== resolvedData) {
      app.setPath("userData", dataRoot);
      console.log(`[portable] userData overridden: ${currentUserData} -> ${dataRoot}`);
    }
  } catch (e: any) {
    console.warn("[portable] failed to set userData", e?.message);
  }

  // Also override appData-adjacent paths if needed (cache, logs)
  try {
    // Ensure Data subdirectories exist
    ensurePortableDirs();
  } catch {}

  console.log(`[portable] Portable Mode: ${_isPortable}`);
  console.log(`[portable] Portable Root: ${portableRoot}`);
  console.log(`[portable] Data Root: ${dataRoot}`);

  return { portableRoot, dataRoot, isPortable: _isPortable };
}

export function ensurePortableDirs() {
  const dirs = [
    getDataRoot(),
    getDatabaseDir(),
    getProfilesDir(),
    getIconsDir(),
    getCacheDir(),
    getBackupsDir(),
    getLogsDir(),
    getSettingsDir(),
    getExtensionsDir(),
    getExtensionsStagingDir(),
    getExtensionsInstalledDir(),
  ];
  for (const d of dirs) {
    try {
      fs.mkdirSync(d, { recursive: true });
    } catch (e: any) {
      console.warn(`[portable] failed to create dir ${d}:`, e?.message);
    }
  }
  // Migration: move legacy flat files into new structure if needed
  try {
    migrateLegacyData();
  } catch {}
}

function migrateLegacyData() {
  const dataRoot = getDataRoot();
  const canonicalDb = path.join(getDatabaseDir(), "workspace-db.json");
  const canonicalSettings = path.join(getSettingsDir(), "settings.json");
  const migrations: Array<{ from: string; to: string; isDir?: boolean }> = [
    { from: path.join(dataRoot, "workspace-db.json"), to: canonicalDb },
    { from: path.join(dataRoot, "workspace.db"), to: path.join(getDatabaseDir(), "workspace.db") },
    { from: path.join(dataRoot, "settings.json"), to: canonicalSettings },
    { from: path.join(dataRoot, "favicons"), to: getIconsDir(), isDir: true },
  ];
  for (const m of migrations) {
    try {
      if (!fs.existsSync(m.from)) continue;
      const stat = fs.statSync(m.from);
      const isDir = m.isDir || stat.isDirectory();
      if (isDir) {
        if (!fs.existsSync(m.to)) fs.mkdirSync(m.to, { recursive: true });
        const entries = fs.readdirSync(m.from);
        for (const e of entries) {
          const src = path.join(m.from, e);
          const dst = path.join(m.to, e);
          if (!fs.existsSync(dst)) {
            try { fs.renameSync(src, dst); } catch { try { fs.copyFileSync(src, dst); } catch {} }
          }
        }
        // Remove empty legacy dir after successful migration
        try {
          if (fs.readdirSync(m.from).length === 0) fs.rmdirSync(m.from);
          else {
            // Move remaining files then leave .bak marker
            const bak = m.from + ".bak";
            if (!fs.existsSync(bak)) try { fs.renameSync(m.from, bak); } catch {}
          }
        } catch {}
        console.log(`[portable] migrated dir ${m.from} -> ${m.to}`);
      } else {
        // File — migrate once, then delete legacy to prevent dual-path confusion
        if (fs.existsSync(m.to)) {
          // Both exist — canonical wins, delete legacy (keep backup)
          const canonicalStat = fs.statSync(m.to);
          const legacyStat = stat;
          if (canonicalStat.size > 0) {
            const bak = m.from + ".migrated.bak";
            try { if (!fs.existsSync(bak)) fs.renameSync(m.from, bak); else fs.unlinkSync(m.from); } catch { try { fs.unlinkSync(m.from); } catch {} }
            console.log(`[portable] both exist, kept canonical, removed legacy ${m.from}`);
          } else if (legacyStat.size > 0) {
            // Canonical empty, overwrite with legacy
            fs.copyFileSync(m.from, m.to);
            try { fs.unlinkSync(m.from); } catch {}
            console.log(`[portable] overwrote empty canonical with legacy ${m.from} -> ${m.to}`);
          }
        } else {
          fs.mkdirSync(path.dirname(m.to), { recursive: true });
          fs.copyFileSync(m.from, m.to);
          try { fs.unlinkSync(m.from); } catch {}
          console.log(`[portable] migrated ${m.from} -> ${m.to}`);
        }
      }
    } catch (e: any) {
      console.warn(`[portable] migration failed ${m.from}:`, e?.message);
    }
  }
}

export function checkWritable(): { writable: boolean; dataRoot: string; error?: string } {
  const dataRoot = getDataRoot();
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    const testFile = path.join(dataRoot, ".writetest");
    fs.writeFileSync(testFile, "test", "utf-8");
    fs.unlinkSync(testFile);
    return { writable: true, dataRoot };
  } catch (e: any) {
    return { writable: false, dataRoot, error: e?.message || "Unknown write error" };
  }
}

export function getPortableInfo() {
  return {
    mode: "Portable" as const,
    portableRoot: getPortableRoot(),
    dataRoot: getDataRoot(),
    workspaceLocation: getDataRoot() + path.sep,
    isPortable: isPortableMode(),
    databaseDir: getDatabaseDir(),
    profilesDir: getProfilesDir(),
    iconsDir: getIconsDir(),
    backupsDir: getBackupsDir(),
    logsDir: getLogsDir(),
    settingsDir: getSettingsDir(),
  };
}
