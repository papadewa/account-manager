# PHASE 14F.1 — ARTIFACT AUTHORITY ALIGNMENT REPORT

Date: 2026-09-06 (Asia/Jakarta)

## Verdict

**LOCAL ALIGNMENT: COMPLETE**  
**LIVE R2 ALIGNMENT: BLOCKED — FINAL FILE NOT YET UPLOADED**  
**PUBLIC RELEASE: NO-GO**

## Root cause and correction

The executable size/hash authority previously lived in `shared/constants.ts`.
That module is compiled into `dist-electron/**` and packaged into the Portable
executable. Updating the expected executable hash therefore changed the
executable bytes on the next build and produced another hash.

Phase 14F.1 moved the authority to the server/deployment-only module:

`web/server/src/config/releaseMetadata.ts`

`shared/constants.ts`, compiled `dist-electron/shared/constants.js`, and the
packaged `app.asar` no longer contain `CANONICAL_RELEASE_METADATA` or the final
artifact hash. Updating server-side release metadata no longer requires or
changes a Desktop rebuild.

## Final local artifact authority

| Field | Value |
|---|---|
| Filename | `Account-Manager-v1.0.0-Windows-x64-Portable.exe` |
| Size | `102191572` bytes |
| SHA-256 | `09731ba841899f1f547ad100fe001227086f5133afa82f5369d4385e4647bff7` |
| Format | Windows x64 Portable |
| Authenticode | UNSIGNED |
| Embedded self-referential metadata | NO |

This is the new canonical build. Do not rebuild it after updating release
metadata. Any later source change requires a new build and a new verification
cycle.

## Current live R2 object

The public object still serves the preceding build:

| Field | Live value |
|---|---|
| HTTP | `200` |
| Size | `102188739` bytes |
| SHA-256 (previous full download) | `e9abf92fbf75e42f3b35c3d335ed007c45e0eb5181cef442335e6baedd2c4fa7` |
| ETag | `"486b2596f8afa2ee4ffb4b6771fac3a2"` |
| Matches final local authority | NO |

No R2 upload was performed because the workspace has no configured R2,
Cloudflare, AWS, or rclone upload client/credentials.

## Publication safety

- Product Owner manual desktop startup, functional, and safety verification:
  **PASS (reported 2026-09-06)**.
- Production `application_versions` metadata remains unpublished.
- `/download` remains unavailable.
- The new final artifact must be uploaded and verified before signing and
  publishing metadata.
- The intended production Ed25519 key remains unverified and the final update
  signature has not been produced.

## Verification

```text
npm run dist:portable: PASS
Desktop Electron TypeScript: PASS
Web server TypeScript: PASS
Updater + Phase 14D targeted regression: 2 files / 21 tests PASS
Final artifact size/hash re-check: PASS
app.asar excludes CANONICAL_RELEASE_METADATA: PASS
app.asar excludes final executable SHA-256: PASS
```

## Required operator sequence

1. Upload the exact local file to:
   `releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe`.
2. Purge or bypass cached R2/Cloudflare content and verify size `102191572`.
3. Download the public object in full and require SHA-256
   `09731ba841899f1f547ad100fe001227086f5133afa82f5369d4385e4647bff7`.
4. Sign the release payload with the approved offline production Ed25519 key.
5. Verify that signature against the embedded public key.
6. Publish `application_versions` last, using values from
   `web/server/src/config/releaseMetadata.ts`.
7. Verify `/download`, the real user-facing download, and its SHA-256.
