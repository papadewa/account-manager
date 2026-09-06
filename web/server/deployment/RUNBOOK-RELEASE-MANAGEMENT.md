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
