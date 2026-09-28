# RUNBOOK: Desktop Release Management, Deployment & Rollback

**System**: Account Manager Desktop Packaging & Distribution Pipeline  
**Target Format**: Windows x64 Portable Executable Only (`Account-Manager-v<semver>-Windows-x64-Portable.exe`)  
**CDN Endpoint**: `https://downloads.accountmanager.my.id`  
**Classification**: Operational Runbook  
**Last Updated**: 2026-09-05 (Phase 14D)  

---

## 1. Release Lifecycle Overview

Account Manager has locked its Windows distribution to **one single format**:
`Account-Manager-v<version>-Windows-x64-Portable.exe`.

There is **no installer (NSIS)**, no MSI, and no setup executable.

```
Build Portable Binary
  └── Audit Checksum & Size
        └── Upload to Cloudflare R2
              └── Sign Update Manifest (Ed25519)
                    └── Register Version in PostgreSQL (application_versions)
                          └── Release Live on /download & Auto-Updater
```

---

## 2. Standard Step-by-Step Release Procedure

### Step 1: Clean Build & Package
1. Ensure working tree is clean and on `main` branch.
2. Run packaging command:
   ```bash
   npm run dist:portable
   ```
3. Artifact is generated at:
   `release/Account-Manager-v<version>-Windows-x64-Portable.exe`

### Step 2: Local Verification Audit
Run the packaging audit script to verify binary integrity, file allowlist, and zero credential leaks:
```bash
node scratch/audit_portable_package.cjs
```
Verify:
- Artifact size in bytes.
- SHA-256 hash.
- Zero installer artifacts in `release/`.
- Embedded Ed25519 public key in resources: `e2d06318deebc6827bd485dce5d1c10b91445aaa9c064f8a3e909fbac2a09ef0`.

### Step 2b: Real Packaged Startup Smoke Gate (MANDATORY)
> [!IMPORTANT]
> **A green build/test suite alone is NO LONGER SUFFICIENT.**
> EVERY future Desktop release MUST include real packaged startup smoke testing on the exact generated binary before publication.
> 
> **Required Sequence**:
> 1. Build actual Portable EXE (`npm run dist:portable`).
> 2. Launch exact generated EXE in an isolated test folder (outside production Data/).
> 3. Verify main process survives (no early process exit / crash).
> 4. Verify main window appears and responds.
> 5. Verify renderer loads completely.
> 6. Verify zero module loader errors (`ERR_MODULE_NOT_FOUND`, `ERR_REQUIRE_ESM`, dev-module leakage).
> 7. Verify `app.getVersion()` equals the target release version.
> 8. Verify basic UI features (Dashboard, Group/Akun, Multi View, Storage Manager, Update UI).

### Step 3: Cloudflare R2 Upload
Upload the executable to Cloudflare R2 under canonical object key:
```
releases/<version>/Account-Manager-v<version>-Windows-x64-Portable.exe
```
Ensure Content-Type header is set to:
`application/vnd.microsoft.portable-executable` (or `application/octet-stream`).

Verify upload via curl:
```bash
curl -I https://downloads.accountmanager.my.id/releases/<version>/Account-Manager-v<version>-Windows-x64-Portable.exe
```
Confirm `HTTP/1.1 200 OK` and that `Content-Length` matches the exact local byte size.

### Step 4: Sign Release Manifest (Ed25519)
Sign the release payload with the operator's offline Ed25519 private key:
```json
{
  "version": "<VERSION>",
  "releaseDate": "<ISO_8601_RELEASE_DATE>",
  "url": "<CANONICAL_HTTPS_DOWNLOAD_URL>",
  "sha256": "<ARTIFACT_SHA256>",
  "size": <ARTIFACT_SIZE_BYTES>,
  "channel": "stable",
  "mandatory": false,
  "signature": "<BASE64_ED25519_SIGNATURE>"
}
```

### Step 5: Publish Release Record in PostgreSQL
PostgreSQL table `application_versions` is the authoritative source for the auto-updater and web `/download` page.
Register the release via authenticated Admin API:
```bash
curl -X POST https://accountmanager.my.id/api/v1/admin/versions \
  -H "Authorization: Bearer [ADMIN_TOKEN]" \
  -H "Content-Type: application/json" \
  -d '{
    "version": "<VERSION>",
    "platform": "win32",
    "architecture": "x64",
    "release_channel": "STABLE",
    "download_url": "<CANONICAL_HTTPS_DOWNLOAD_URL>",
    "package_hash": "<ARTIFACT_SHA256>",
    "package_size": <ARTIFACT_SIZE_BYTES>,
    "release_notes": "<RELEASE_NOTES>",
    "mandatory": false,
    "signature": "<SIGNATURE>"
  }'
```

Once registered, the `/download` page automatically transitions from "Download belum tersedia" to active release download.

### Download analytics rollout

Build troubleshooting: if `npm ci` fails in `better-sqlite3` with a `node-gyp` network timeout while obtaining Node headers, the Dockerfile now points node-gyp at `/usr/local`, using the matching headers already supplied by the official Node image. Both build and runtime stages inherit this setting. The base stage checks that the headers exist; the runtime stage opens an in-memory SQLite database before packaging completes. Install scripts remain enabled. This avoids the extra header download, but package registry and Alpine package downloads still require network access. Do not treat a successful Windows check as validation of the Linux image; confirm the Render build and startup logs.

Apply the new migration before serving the updated API: SQLite `014_download_analytics`, PostgreSQL `postgres_006_download_analytics` (through the existing checksum-verified migration runner). PostgreSQL initialization remains explicit. Deploy the API before the public website/Admin, then purge cached `/api/v1/public/releases/latest` metadata so clients receive release IDs. The updater retains its existing artifact URLs and signature behavior.

Public and portal installer links now use `GET /api/v1/releases/download/:releaseId?source=landing-page` (portal links use `source=portal`). The backend checks the release URL, writes the anonymous event, then returns 302 with `Cache-Control: no-store`. Configure CDN/proxy cache bypass for `/api/v1/releases/download/*`; do not cache its redirects or strip `Set-Cookie`. Set `RELEASE_DOWNLOAD_ORIGIN` to the approved HTTPS artifact origin. Downloads continue from storage/CDN; the API never proxies installer bytes.

Admin reporting is at **Rilis Aplikasi → Application Downloads**, backed by the ADMIN-only `/api/v1/admin/downloads` endpoint. Optional filters: `release` (stable release ID), `platform`, `architecture`, `source`, and paired `from`/`to` dates (`YYYY-MM-DD`, inclusive calendar dates in Asia/Jakarta, at most 366 days). Without dates, totals cover all recorded history and the chart covers the last 30 days. Today/7/30 cards intersect the selected filters, including dates. No pre-rollout history is fabricated.

The first-party anonymous cookie lasts 365 days since the last download; events have no automatic expiry. No raw IP, IP hash, fingerprint, or login token is stored in analytics. `user_id` is currently always NULL. Deleting a release nulls its event relation but retains a stable release key and metadata snapshots for historical reporting. Review storage size during normal database maintenance; do not prune events while continuing to label the remaining data as complete all-time history.

An event-write failure logs `[download-analytics] Event write failed; download redirected without counting.` and still serves the redirect. Alert on this message and disclose possible undercount during the incident. Missing/unavailable releases do not redirect. HEAD and recognized prefetch requests do not count. A download event proves only a request, not successful transfer, installation, first launch, or an active user.

Local verification: `npm exec vitest run tests/download_analytics.test.ts tests/download_analytics_ui.test.tsx`. Set `RUN_LOCAL_POSTGRES_TESTS=1` to run both database paths against the guarded local test database; the test creates and removes its own schema. Production data must never be used for these tests.

---

## 3. Safe Release Rollback Strategy

> [!IMPORTANT]
> **NO FORCED CLIENT DOWNGRADE**:
> The desktop auto-updater client is designed to only accept higher SemVer versions (`semver.gt(remoteVersion, currentVersion)`).
> If a published release contains a critical defect:
> 1. **DO NOT attempt to force clients to downgrade** to an earlier SemVer number (clients will reject it as older).
> 2. **IMMEDIATE CONTAINMENT (Step 1)**:
>    Remove or mark the faulty version row in `application_versions`:
>    ```sql
>    DELETE FROM application_versions WHERE version = '1.0.1';
>    ```
>    This immediately stops the `/download` page and auto-updater from serving the faulty version.
> 3. **FORWARD PATCH ROLLBACK (Step 2)**:
>    Revert the faulty commits in the code, increment the version to a new patch release (e.g. `v1.0.2`), package, test, and publish `v1.0.2`.
>    Existing users on `v1.0.1` will cleanly auto-update forward to `v1.0.2`.
