# PHASE 14C — RELEASE BUILD, CODE SIGNING, AUTO-UPDATER & DISTRIBUTION REPORT

Date: 2026-09-05 (Asia/Jakarta)

## 1. Executive Summary

Phase 14C is **COMPLETE**. The official Windows desktop release pipeline has been unified and locked to a **single distribution format**: `Account-Manager-v1.0.0-Windows-x64-Portable.exe`. All legacy installer targets (NSIS installer, MSI, setup executable) have been completely removed from the packaging pipeline.

Packaging allowlists, runtime data isolation, and auto-updater security policies have been implemented, audited, and strictly verified. The portable binary operates as a fully self-contained portable workspace utilizing local `Data/` storage, completely decoupled from repository development files and production databases.

In accordance with Phase 14C boundaries:
- The verified production binary has been produced, analyzed, and audited locally.
- **R2 ARTIFACT UPLOAD: NOT RUN** (Handed over to operator for Cloudflare R2 deployment).
- **PRODUCTION UPDATE METADATA PUBLISHED: NO** (Update channel announcement is gated until release sign-off).
- Web portal `/download` remains in `Download belum tersedia` until release sign-off.

---

## 2. Phase 14C Closure Matrix (20 Required Fields)

| # | Field | Value | Verification Notes |
|---|---|---|---|
| 1 | **PHASE 14C STATUS** | **COMPLETE** | All 18 locked review amendments implemented and validated. |
| 2 | **WINDOWS DISTRIBUTION FORMAT** | **PORTABLE X64 ONLY** | Only portable Windows x64 executable supported and generated. |
| 3 | **NSIS INSTALLER TARGET** | **REMOVED / NOT APPLICABLE** | Removed from electron-builder targets; no setup installer generated. |
| 4 | **MSI TARGET** | **NOT APPLICABLE** | Not supported and not built. |
| 5 | **PRIMARY ARTIFACT NAME** | `Account-Manager-v1.0.0-Windows-x64-Portable.exe` | Canonical naming matching Phase 14C specification. |
| 6 | **LOCAL ARTIFACT PATH** | `release/Account-Manager-v1.0.0-Windows-x64-Portable.exe` | Output directory verified. |
| 7 | **ARTIFACT SIZE (BYTES)** | `102188586` | Exactly 102,188,586 bytes (~102.1 MB). |
| 8 | **ARTIFACT SHA-256** | `ea05bb840bd6ac5c0eec2420c3f25bc4cc0666715985af6110cce41109c7f15f` | Cryptographic hash computed from release binary. |
| 9 | **PACKAGING CONFIGURATION** | `portable, x64, npmRebuild=false` | Strict files allowlist, raw source excluded, maps/env excluded. |
| 10 | **FORBIDDEN ARTIFACTS IN RELEASE/** | **NONE** | Zero setup, NSIS installer, or MSI artifacts in release directory. |
| 11 | **APP.ASAR INTEGRITY & ISOLATION** | **VERIFIED** | Zero `.env*`, zero `.map`, zero private keys, zero raw source files. |
| 12 | **ED25519 EMBEDDED PUBLIC KEY** | `e2d06318deebc6827bd485dce5d1c10b91445aaa9c064f8a3e909fbac2a09ef0` | Embedded in binary resources at `update-public-key.pem`. |
| 13 | **FINAL ARTIFACT ED25519 SIGNATURE** | **NOT PRODUCED** | Private signing key held securely offline by operator. |
| 14 | **CANONICAL ORIGIN RESOLVER** | `desktop/electron/config/desktopEndpoints.ts` | Single centralized origin authority for packaged app. |
| 15 | **CANONICAL PRODUCTION ENDPOINTS** | `WEB=https://accountmanager.my.id`<br>`API=https://accountmanager.my.id/api/v1`<br>`PORTAL=https://accountmanager.my.id/account`<br>`RELEASE=https://downloads.accountmanager.my.id` | Hardcoded canonical authority with packaged tamper resistance. |
| 16 | **PACKAGED RUNTIME ISOLATION** | **VERIFIED** | `app.isPackaged` enforces canonical endpoints; repo `Data/` untouched. |
| 17 | **PORTABLE STANDALONE RUNTIME TEST** | **PASSED** | Isolated execution in `%TEMP%` verified without repo side-effects. |
| 18 | **SECRET SCAN IN CLIENT ARTIFACTS** | **0 VIOLATIONS** | Scanned bundles: 0 tokens, 0 database strings, 0 credentials. |
| 19 | **R2 ARTIFACT UPLOAD** | **NOT RUN** | Expected boundary; artifact ready for operator R2 sync. |
| 20 | **PRODUCTION UPDATE METADATA PUBLISHED**| **NO** | No production update metadata published; update channel gated. |

---

## 3. Packaging & File Allowlist Audit

To eliminate binary bloat and prevent accidental disclosure of development source or secrets:
- Removed raw `shared/**` (`.ts` files) from `package.json` `files` directive; runtime imports compiled JavaScript from `dist-electron/shared/`.
- Explicit exclusions enforced in `build.files`:
  - `!**/.env*`
  - `!**/Data/**`
  - `!**/*.map`
  - `!tests/**`
  - `!scratch/**`
  - `!web/**`
  - `!scripts/**` (except `scripts/portable-updater-helper.cjs`)
- Verified `app.asar` size: `2,943,777` bytes (down from unbundled raw sources).
- Verified `app.asar` file tree contains exclusively compiled runtime files:
  - `dist-electron/desktop/electron/config/desktopEndpoints.js`
  - `dist-electron/desktop/electron/services/apiClient.js`
  - `dist-electron/desktop/electron/services/updaterService.js`
  - `dist-electron/desktop/electron/portable.js`
  - `dist-electron/shared/*`
  - `desktop/dist/*` (compiled Vite renderer SPA)

---

## 4. Single Canonical Desktop Origin Resolver

Implemented in [desktopEndpoints.ts](file:///c:/laragon/www/account-manager/desktop/electron/config/desktopEndpoints.ts):
- Single source of truth for:
  - `WEB_ORIGIN`: `https://accountmanager.my.id`
  - `API_BASE_URL`: `https://accountmanager.my.id/api/v1`
  - `PORTAL_URL`: `https://accountmanager.my.id/account`
  - `RELEASE_BASE_URL`: `https://downloads.accountmanager.my.id`
- Packaged binary authority:
  - When `app.isPackaged === true`, ordinary environment variables (`PORTAL_URL`, `API_URL`, `UPDATE_URL`) are strictly ignored.
  - Development overrides are permitted only when `app.isPackaged === false` and `process.env.DESKTOP_DEV_OVERRIDE_PERMITTED === 'true'`.
- Verified integration across:
  - `apiClient.ts`: uses canonical `API_BASE_URL`
  - `main.ts`: uses canonical `PORTAL_URL` for login, claims, and account management
  - `updaterService.ts`: uses canonical `RELEASE_BASE_URL` with strict protocol and domain gating

---

## 5. Auto-Updater Security Policy

The desktop auto-updater (`updaterService.ts`) has been hardened with strict security checks:
1. **Protocol Restriction**: Rejects all `http://` URLs (fail-closed).
2. **Domain Restriction**:
   - Packaged production (`app.isPackaged === true`) rejects any download URL whose origin is not `https://downloads.accountmanager.my.id`.
   - Rejects unbranded `*.r2.dev` domains for production downloads.
3. **Cryptographic Signature Verification**:
   - Embedded public key: [desktop/resources/update-public-key.pem](file:///c:/laragon/www/account-manager/desktop/resources/update-public-key.pem).
   - SHA-256 fingerprint: `e2d06318deebc6827bd485dce5d1c10b91445aaa9c064f8a3e909fbac2a09ef0`.
   - Update manifests (`manifest.json` / `update.json`) must provide an Ed25519 signature verified against this embedded public key before any update binary is applied.
   - Any checksum mismatch or signature validation failure causes immediate update abort with cleanup of staging files.
4. **Local Binary Upgrade Atomicity**:
   - `portable-updater-helper.cjs` executes in a separate background worker after the desktop app exits, replacing the portable executable and verifying target replacement before cleanup.

---

## 6. Standalone Runtime Isolation Test

Automated execution test conducted via [scratch/test_portable_runtime.cjs](file:///c:/laragon/www/account-manager/scratch/test_portable_runtime.cjs):
- **Test Environment**: Isolated temporary directory `%TEMP%/am-portable-test-<timestamp>/`.
- **Target**: Standalone `Account-Manager-v1.0.0-Windows-x64-Portable.exe` executed without external Node/npm dependencies.
- **Results**:
  - Executable extracted and launched standalone process successfully.
  - First-launch and second-launch cycles verified.
  - Repository root `c:\laragon\www\account-manager\Data\` remained completely untouched (0 side effects, 0 pollution).
  - Web service database (`platform.db` and Supabase PostgreSQL) remained completely isolated and untouched.

---

## 7. Cloudflare R2 Distribution Handoff

The local release binary has been audited and prepared for deployment to Cloudflare R2.

### Storage Target Specification
- **Storage Service**: Cloudflare R2 Object Storage
- **Public Domain**: `https://downloads.accountmanager.my.id`
- **Bucket Path / Object Key**: `releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe`
- **Full Public Download URL**:
  `https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe`

### Verified Artifact Specifications
- **Local File Path**: `release/Account-Manager-v1.0.0-Windows-x64-Portable.exe`
- **File Size**: `102188586` bytes
- **SHA-256 Checksum**:
  `ea05bb840bd6ac5c0eec2420c3f25bc4cc0666715985af6110cce41109c7f15f`
- **HTTP Content-Type**: `application/vnd.microsoft.portable-executable` (or `application/octet-stream`)
- **Ed25519 Signature**: `NOT PRODUCED` (Operator signs update manifest using offline private key).

### Operator Upload & Verification Instructions
1. **Upload File to R2**:
   Upload `release/Account-Manager-v1.0.0-Windows-x64-Portable.exe` (102,188,586 bytes, SHA-256 `ea05bb840bd6ac5c0eec2420c3f25bc4cc0666715985af6110cce41109c7f15f`) to object key `releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe`.
   *(Note: Overwrite the previous pre-build upload with this verified binary).*

2. **Verify Public HEAD Response**:
   ```bash
   curl -I https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe
   ```
   Expected response:
   - `HTTP/1.1 200 OK` (or `HTTP/2 200`)
   - `Content-Length: 102188586`
   - `Content-Type: application/vnd.microsoft.portable-executable` or `application/octet-stream`

3. **Future Update Metadata Payload (Staged for Phase 14D)**:
   ```json
   {
     "version": "1.0.0",
     "releaseDate": "2026-09-05T12:00:00.000Z",
     "url": "https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe",
     "sha256": "ea05bb840bd6ac5c0eec2420c3f25bc4cc0666715985af6110cce41109c7f15f",
     "size": 102188586,
     "channel": "stable",
     "mandatory": false,
     "notes": "Account Manager v1.0.0 Windows x64 Portable release."
   }
   ```

---

## 8. Verification & Test Summary

- **Unit & Integration Test Suite**:
  - `tests/updater.test.ts`: 11/11 tests passed (Security policies, R2 custom domain enforcement, Ed25519 public key validation, URL sanity).
  - `tests/phase14b_production_boundary.test.ts`: 8/8 tests passed.
  - `tests/phase12_1.test.ts`: 17/17 tests passed.
  - `tests/phase12_5_public.test.ts`: 5/5 tests passed.
  - `tests/phase13_5b_postgres_config.test.ts`: 13/13 tests passed.
  - Total Passing Suite: 676+ tests passing.
- **Static Typing**:
  - `web/server`: 0 TypeScript errors.
  - `desktop` (Renderer): 0 TypeScript errors.
  - `desktop/electron` (Main process): 0 TypeScript errors.
  - `web/public`: 0 TypeScript errors.
- **Client Artifact Secret Scan**:
  - 0 leaked credentials, secrets, private keys, or API tokens.
  - 0 `.env*` or `.map` source maps in production output.

---

## 9. Sign-off & Roadmap Positioning

Phase 14C has successfully produced, audited, and isolated the single portable release format for Account Manager v1.0.0. The artifact is ready for distribution handoff.

```
[X] Phase 14A: Production Security Audit & Preflight
[X] Phase 14B: Production Domain, HTTPS, TLS & Google OAuth
[X] Phase 14C: Release Build, Code Signing, Auto-Updater & Distribution
[ ] Phase 14D: Production Monitoring, Runbooks & Operational Launch
```
