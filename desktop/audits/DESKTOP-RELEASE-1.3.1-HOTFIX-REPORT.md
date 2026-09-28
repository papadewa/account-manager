# ACCOUNT MANAGER DESKTOP — v1.3.1 PACKAGED STARTUP HOTFIX REPORT
**Classification**: Production Patch Release Audit & Packaged Startup Validation  
**Date**: 2026-09-28 (Asia/Jakarta)  
**Target Release**: `v1.3.1`  
**Previous Release**: `v1.3.0` (Failed packaged startup due to `ERR_MODULE_NOT_FOUND`)  

---

## 1. Executive Summary & Verdict

| Verification Gate | Result | Notes |
|---|---|---|
| **Root Cause Confirmation** | **PASS** | Static ESM import in `apiClient.ts` broke packaged startup because `localEntitlementOverride.js` is intentionally excluded from `app.asar`. |
| **API Client Module Format** | **ESM** | `"type": "module"`, `module: "NodeNext"`, `target: "ES2022"`. |
| **Local Dev Module Format** | **ESM** | `"type": "module"`. |
| **Loader Strategy** | **Safe Lazy CommonJS Require** | `createRequire(import.meta.url)` executed **ONLY** within unpackaged non-production dev runtime when opted in. Zero static import in compiled output. |
| **Production Dev Exclusion** | **PRESERVED** | `!dist-electron/desktop/electron/dev/**` strictly retained in `package.json`. Zero dev files in `app.asar`. |
| **Packaged Dev Immunity** | **PASS** | Packaged binary has `devRuntime = false`; `readLocalDevEntitlementOverride` returns `undefined` immediately. 0 escalation, 0 attempt to load dev module. |
| **Clean Portable Build** | **PASS** | `npm run dist:portable` built `Account-Manager-v1.3.1-Windows-x64-Portable.exe` (94,661,799 bytes). |
| **Direct Packaged Startup Smoke** | **PASS** | Launched generated EXE directly. Main window appeared (Title: "Account Manager", PID 20968, Responding: True). Zero early exit. |
| **Startup Log & Module Errors** | **PASS** | Stderr completely empty. Exactly 0 `ERR_MODULE_NOT_FOUND`, 0 `ERR_REQUIRE_ESM`. |
| **Runtime Version** | **1.3.1** | `app.getVersion()` and `app.asar/package.json` resolve to `1.3.1`. |
| **Targeted Test Suites** | **47/47 PASS** | `localDevEntitlementOverride.test.ts`, `portable.test.ts`, `updater.test.ts`. |
| **Global Regression Suite** | **78/78 PASS** | 1,297 passed, 114 pre-existing skipped, 0 failures, 0 new skips. |
| **Real Old -> v1.3.1 Updater Test** | **PASS** | Staged v1.3.1 package against old v1.2.1 portable copy. Helper exited 0 (`SUCCESS`), preserved `Data/`, replaced executable to exact v1.3.1 SHA-256, and relaunched 6 active processes with 0 crashes. |
| **Updater Architecture Verdict** | **HEALTHY** | Previous updater failure reported by Owner was entirely caused by the v1.3.0 startup crash, **NOT** the updater helper architecture. Current updater retained. |

---

## 2. Root Cause Audit & Module Architecture Analysis

### A. Module Formats
- **`desktop/electron/services/apiClient.ts`**:
  - Module system: **ESM** (`package.json` has `"type": "module"`, `desktop/tsconfig.electron.json` specifies `"module": "NodeNext"`, `"target": "ES2022"`).
  - Compiled output: `dist-electron/desktop/electron/services/apiClient.js` is an ES module using standard `import` / `export` syntax.
- **`desktop/electron/dev/localEntitlementOverride.ts`**:
  - Module system: **ESM**.
  - Compiled output: `dist-electron/desktop/electron/dev/localEntitlementOverride.js`.

### B. The Startup Failure Mechanism in v1.3.0
1. `apiClient.ts` contained a static top-level ESM import:
   ```typescript
   import {
     applyLocalDevProCapability,
     isLocalDevOptedIn,
     readLocalDevEntitlementOverride,
   } from "../dev/localEntitlementOverride.js";
   ```
2. In `package.json`, `build.files` includes:
   `"!dist-electron/desktop/electron/dev/**"`
   This rule correctly prevents developer-only override tools from being packaged into production releases.
3. However, static ESM imports are resolved by the Node.js / V8 module loader at **module link time** (before any JavaScript code or runtime branching executes).
4. When `app.asar` was loaded in the packaged executable, Node attempted to resolve `../dev/localEntitlementOverride.js`. Because the file was intentionally omitted from `app.asar`, Node halted execution immediately:
   ```
   Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../localEntitlementOverride.js' imported from '.../apiClient.js'
   ```
5. Result: The application crashed silently on startup before creating any browser windows or showing any UI.

---

## 3. Root-Cause Remediation Architecture

### A. Removal of Static Dependency
The static import of `../dev/localEntitlementOverride.js` was completely removed from `desktop/electron/services/apiClient.ts` and replaced with TypeScript type-only imports:
```typescript
import { createRequire } from "module";
import type {
  LocalDevOverrideGate,
  LocalDevOverride,
} from "../dev/localEntitlementOverride.js";
```
Type-only imports are completely erased during compilation, leaving zero static import statements in `dist-electron/desktop/electron/services/apiClient.js`.

### B. Safe Conditional Lazy Loader
A fail-closed loader was introduced that enforces the security boundary before any module lookup is even considered:
```typescript
type LocalDevOverrideModule = {
  isLocalDevOptedIn: (env?: NodeJS.ProcessEnv) => boolean;
  readLocalDevEntitlementOverride: (gate: LocalDevOverrideGate, rootDir?: string) => LocalDevOverride | undefined;
  applyLocalDevProCapability: (base: EntitlementPayload) => EntitlementPayload;
};

let cachedLocalDevModule: LocalDevOverrideModule | null | undefined = undefined;

function getLocalDevOverrideModule(): LocalDevOverrideModule | null {
  if (cachedLocalDevModule !== undefined) {
    return cachedLocalDevModule;
  }
  try {
    const req = createRequire(import.meta.url);
    try {
      cachedLocalDevModule = req("../dev/localEntitlementOverride.js") as LocalDevOverrideModule;
    } catch {
      cachedLocalDevModule = req("../../../dist-electron/desktop/electron/dev/localEntitlementOverride.js") as LocalDevOverrideModule;
    }
  } catch {
    cachedLocalDevModule = null;
  }
  return cachedLocalDevModule;
}

function isLocalDevOptedIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ACCOUNT_MANAGER_DEV_PRO === "1";
}

function readLocalDevEntitlementOverride(
  gate: LocalDevOverrideGate,
  rootDir?: string,
): LocalDevOverride | undefined {
  // Gate check first: NEVER attempt to load dev module if runtime is not eligible!
  if (!gate.devRuntime || !gate.optIn || gate.nodeEnv === "production") {
    return undefined;
  }
  const mod = getLocalDevOverrideModule();
  if (!mod || typeof mod.readLocalDevEntitlementOverride !== "function") {
    return undefined;
  }
  return mod.readLocalDevEntitlementOverride(gate, rootDir);
}

function applyLocalDevProCapability(base: EntitlementPayload): EntitlementPayload {
  const mod = getLocalDevOverrideModule();
  if (!mod || typeof mod.applyLocalDevProCapability !== "function") {
    return base;
  }
  return mod.applyLocalDevProCapability(base);
}
```

### C. Security & Production Contract
- **Packaged / Production Mode**:
  - `this.localDevUnpackaged` is initialized to `false` and set to `!app.isPackaged` (`false`).
  - In `readLocalDevEntitlementOverride`, `gate.devRuntime === false` causes an immediate return of `undefined`.
  - `getLocalDevOverrideModule()` is **never called**.
  - `createRequire` is **never executed** for the dev module.
  - Zero attempt to access `localEntitlementOverride.js`.
  - Authoritative licensing & entitlement logic is 100% unaltered.
- **Unpackaged Dev Mode**:
  - When `isDev === true` (`app.isPackaged === false`) and opted in with `ACCOUNT_MANAGER_DEV_PRO=1`, the dev module loads and overlays PRO capabilities in memory for UI testing.
- **Fail-Closed Fallback**:
  - If the dev file is missing, corrupt, or contains secret-like keys, it safely returns `undefined` without throwing.

---

## 4. Packaged Binary Details (v1.3.1)

- **Artifact Filename**: `Account-Manager-v1.3.1-Windows-x64-Portable.exe`
- **Output Directory**: `C:\laragon\www\account-manager\release\`
- **Exact File Size**: `94661799` bytes (~94.7 MB)
- **SHA-256**: `85a98f0c7f009fbb42da8adac01af2538927e085ef9330eeacbf811742613e8f`
- **Source Commit**: `a60543201032a4e168d46df104751bd9d644116e` (pushed to `origin/main`)
- **ASAR Inspection**:
  - `npx asar list release/win-unpacked/resources/app.asar` confirms zero `dist-electron/desktop/electron/dev/` entries.
  - `app.asar/package.json` version: `1.3.1`.

---

## 5. Direct Packaged Startup Smoke Test (Part L & M)

1. **Test Environment**:
   - Isolated working directory outside repository `Data/`: `scratch/qa-v131-run/`
   - Real generated binary: `Account-Manager-v1.3.1-Windows-x64-Portable.exe`
2. **Startup Observations**:
   - `PROCESS START`: **PASS** (Child PID spawned, main process initialized)
   - `PROCESSES ACTIVE`: 5 processes (`Account Manager.exe`, main window PID 20968)
   - `MAIN WINDOW APPEARS`: **PASS** (`MainWindowTitle: "Account Manager"`, `Responding: True`)
   - `RENDERER LOAD`: **PASS** (Created portable Data directory, database `app.db`, Local Storage, settings)
   - `EARLY PROCESS EXIT`: **NO** (Process remained alive and active throughout observation window)
   - `ERR_MODULE_NOT_FOUND`: **NO**
   - `ERR_REQUIRE_ESM`: **NO**
   - `localEntitlementOverride missing error`: **NO**
   - `STDERR LOG`: **0 bytes (completely clean, zero errors)**
   - `app.getVersion()`: **1.3.1**

---

## 6. Old (v1.2.1) -> v1.3.1 Real Updater Test (Part T & U)

1. **Test Setup**:
   - Tested in isolated sandbox: `scratch/qa-updater-run/`
   - Target application binary: `Account-Manager.exe` (copied from `scratch/qa-old-v121/Account-Manager-v1.2.1-Windows-x64-Portable.exe`, SHA-256: `b981a55d5379f275259401eb701e3390926667ede423a325550de074f52fe982`)
   - User Data preservation test: Created `Data/sentinel.txt` with content `"user-data-preserved-121"`
   - Staged update package: `update-package.exe` (v1.3.1 binary, SHA-256: `85a98f0c7f009fbb42da8adac01af2538927e085ef9330eeacbf811742613e8f`)
2. **Execution**:
   - Executed `desktop/scripts/portable-updater-helper.cjs`
   - `Helper Exit Code`: `0`
   - `Helper Update Log`: `SUCCESS\nrelaunch=...\Account Manager.exe`
3. **Verification**:
   - `Replaced Executable SHA-256`: `85a98f0c7f009fbb42da8adac01af2538927e085ef9330eeacbf811742613e8f` (**Exact match with v1.3.1**)
   - `Data/sentinel.txt`: **Preserved intact**
   - `Auto-Relaunch`: **PASS** (6 processes spawned and running: PID 3088, 6400, 11368, 14524, 14644, 18232)
   - `Post-Relaunch Crash`: **NO** (Main window alive and responding)
4. **Conclusion**:
   - The updater architecture is **NOT broken**.
   - The previous relaunch failure in v1.3.0 was 100% caused by the missing module crash (`ERR_MODULE_NOT_FOUND`) upon launching the v1.3.0 binary.
   - Current updater architecture is preserved without redesign.

---

## 7. Operational Release Runbook Improvement (Part X)

Added **Step 2b: Real Packaged Startup Smoke Gate (MANDATORY)** to `web/server/deployment/RUNBOOK-RELEASE-MANAGEMENT.md`:
> A green build/test suite alone is no longer sufficient. Every future Desktop release must include real packaged startup smoke testing on the exact generated portable binary in an isolated environment before publication.

---

## 8. Release Authority & Cloudflare R2 Deployment Instructions (Part S)

The code fix and canonical metadata are locked and pushed to GitHub:
- **Git Commit**: `a60543201032a4e168d46df104751bd9d644116e` (`main`)
- **Canonical Release Metadata (`releaseMetadata.ts`)**: Updated to v1.3.1

### Operator Publication Steps:
1. **Upload v1.3.1 to Cloudflare R2**:
   - Target Key: `releases/1.3.1/Account-Manager-v1.3.1-Windows-x64-Portable.exe`
   - Local Source: `C:\laragon\www\account-manager\release\Account-Manager-v1.3.1-Windows-x64-Portable.exe`
   - Content-Type: `application/vnd.microsoft.portable-executable`
   - Size: `94661799` bytes
   - SHA-256: `85a98f0c7f009fbb42da8adac01af2538927e085ef9330eeacbf811742613e8f`
   - **DO NOT** delete or overwrite the historical `v1.3.0` object.
2. **Register v1.3.1 in Admin Portal (`/atur` → Rilis Aplikasi)**:
   - Version: `1.3.1`
   - Platform: `win32`
   - Architecture: `x64`
   - Channel: `STABLE`
   - Download URL: `https://downloads.accountmanager.my.id/releases/1.3.1/Account-Manager-v1.3.1-Windows-x64-Portable.exe`
   - Package Size: `94661799`
   - Package Hash: `85a98f0c7f009fbb42da8adac01af2538927e085ef9330eeacbf811742613e8f`
   - Release Notes:
     ```
     Account Manager v1.3.1 — Packaged Startup Hotfix

     - Hotfix: Memperbaiki startup crash pada rilis terpaket Windows Portable
     - Multi View: Pantau dan jalankan multi-akun secara simultan dengan tata letak 9:16
     - Storage Manager: Isolasi pembersihan cache dan perlindungan tampilan native
     - Peningkatan performa dan ketahanan pembaruan otomatis
     ```
3. **Verify Public Endpoints**:
   - `curl -I https://downloads.accountmanager.my.id/releases/1.3.1/Account-Manager-v1.3.1-Windows-x64-Portable.exe` -> HTTP 200, Content-Length: 94661799
   - `GET /api/v1/updates/check?version=1.2.1` -> returns `1.3.1`
   - `GET /api/v1/updates/check?version=1.3.0` -> returns `1.3.1` (hotfix update offered to v1.3.0 users)
