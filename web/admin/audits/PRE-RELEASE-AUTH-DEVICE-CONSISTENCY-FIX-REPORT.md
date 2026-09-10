# Pre-Release Auth / Device Consistency Fix Report

Date: 2026-09-10
Version: 1.2.0
Baseline release-candidate SHA: `814307af36e98262a157aaf031c165ce522e9b48`
Disposition: source fix complete; no commit, push, deployment, release artifact, R2 upload, schema migration, or production-data mutation.

## 1. Embedded navigation root cause

`PublicLayout` already used the public web session as its authentication source and already rendered the required authenticated/unauthenticated choices. The failure was in the Desktop host lifecycle: the iframe was loaded without an explicit embedded marker, could finish its one-time session bootstrap before the Desktop SSO cookie write completed, and was not refreshed after Desktop login/logout. It therefore retained the earlier unauthenticated navbar state.

The Desktop now loads `https://accountmanager.my.id/?embedded=desktop`, waits for the existing `__Host-am_session` cookie bridge before completing login/session restoration, waits for cookie removal on IPC logout, and refreshes the embedded hub after each auth transition. No Desktop boolean or new authentication source was injected into the public navbar.

Verified matrix:

| Context | Session | Login | My Account | Download |
| --- | --- | --- | --- | --- |
| Normal web | Logged out | Visible | Hidden | Visible |
| Normal web | Logged in | Hidden | Visible | Visible |
| Desktop embedded | Logged out | Hidden | Hidden | Hidden |
| Desktop embedded | Logged in | Hidden | Visible | Hidden |

## 2. Device identity architecture

- The installation secret originates in `DeviceIdentityService` and is generated with 32 cryptographically random bytes (256 bits).
- New-install public IDs are deterministically derived as `dev_` plus the first 32 hexadecimal characters of SHA-256 over the private secret.
- The private secret is encrypted by Electron `safeStorage`; on Windows this is protected by the operating-system account context (DPAPI). It is never written as plaintext, sent to the renderer/API/updater, or logged.
- The protected payload is stored at `<settings>/device_identity.enc`. The non-secret display/compatibility value is stored at `<settings>/device_id.txt`.
- Portable mode resolves `<settings>` to `C:\laragon\www\account-manager\Data\settings` for this installation. Development and packaged portable startup use the same portable-root resolution; the implementation does not derive a new ID from build mode.
- Ordinary restart decrypts the same protected payload and returns the same secret and public ID. A different Windows user/machine cannot decrypt a copied payload and is reprovisioned, preserving anti-cloning behavior.

## 3. Persistence defect and migration

The affected installation had a valid legacy `device_id.txt` but no `device_identity.enc`. The previous loader ignored that legacy ID whenever the encrypted file was absent and provisioned a fresh random identity. Repeating that startup condition could therefore emit a different public ID on every restart.

The fix performs a one-time display-only legacy migration only when the encrypted payload is genuinely absent:

1. validate the existing public display ID;
2. preserve it as the server-facing installation ID;
3. create a fresh private 256-bit secret;
4. persist both in a version-2 OS-encrypted migration payload;
5. reuse the same protected secret/public ID on later restarts.

If an encrypted payload exists but cannot be decrypted (different machine/user or corruption), legacy adoption is forbidden and the existing secure reprovision behavior remains. If OS protection is temporarily unavailable before Electron is ready, the legacy public ID remains stable in memory and is encrypted when protection becomes available; the secret is never persisted in plaintext.

## 4. Restart identity result

- Same new installation restart: same private identity and same public device ID.
- Display-only legacy portable installation: same public ID before and after migration/restart.
- New isolated installation: different private identity and different public ID.
- Cross-machine/cross-Windows-user protected payload: cannot be cloned; reprovision remains enforced.

## 5. Backend binding idempotency and capacity

Both SQLite and PostgreSQL implementations already look up by normalized `(user_id, device_identifier)` and use an authorized upsert. A same-device ACTIVE binding on the same license is classified as already occupying the target and is permitted even when active count equals `activation_limit`; only a genuinely different ID requests another slot. Existing rows update `last_seen_at`, name/platform/architecture/version metadata, and retain one binding.

Tests confirm:

- first check-in creates one ACTIVE binding;
- repeated check-in/restart keeps one ACTIVE binding;
- existing device at capacity remains allowed;
- new device at capacity is denied;
- release and reactivation capacity semantics remain unchanged;
- version change updates metadata without allocating a device.

No backend schema or device-limit rule required modification.

## 6. Entitlement restore and FREE-after-restart root cause

Classification: `DEVICE_ID_CHANGED` leading to `CACHE_REJECTED` and potentially `DEVICE_LIMIT_FALSE_POSITIVE` for what was physically the same installation.

The auth session itself remained valid. The unstable public device ID no longer matched the device-bound/HMAC-protected entitlement cache or existing server binding. The server then saw a new device; at capacity it could authoritatively reject that new ID, after which the renderer displayed FREE. Stabilizing/migrating the ID restores the intended lifecycle: session restore, same binding reuse, authoritative verification, and PRO restoration.

The renderer now also shows a neutral `MEMERIKSA` state while an authenticated entitlement is resolving instead of transiently presenting FREE. It does not assume PRO before verification. A monotonic resolution token prevents a late verification response from overwriting logout or a newer resolution. Authoritative denials still clear cached PRO; transient transport/server failures still use only the existing validated 14-day cache policy.

The redundant main-process startup SSO call was removed. Renderer session restoration is the single bounded startup authority for session validation and cookie synchronization.

## 7. App-version metadata root cause

Activation contained a hard-coded `app_version: "1.0.0"`, while restart verification sent no device metadata in its request body. Backend check-in therefore stored or retained its `1.0.0` fallback.

`ApiClient` now obtains the canonical runtime/package version through Electron `app.getVersion()` and sends it for both activation and verification, together with device name, platform, and architecture. Tests inject the version only through the constructor test seam; production contains no hard-coded `1.2.0`. A `1.1.0` to `1.2.0` check-in updates the same row.

## 8. Historical duplicate rows

No production database was queried or mutated. The protected local `platform.db` was opened read-only only for an aggregate audit and currently contains zero device rows, so it cannot establish the reported production duplicates.

Automatic reconciliation is not safe solely from matching user/license plus similar device metadata: two different public IDs cannot cryptographically prove one physical machine. Recommended later production procedure:

1. obtain an owner-approved read-only export of candidate rows;
2. group ACTIVE rows by user and license;
3. compare public IDs, first/last-seen timestamps, device name, platform, architecture, and application version;
4. have the owner identify the retained current ID shown by the fixed Desktop;
5. release (do not delete) explicitly selected obsolete row IDs through an audited administrative operation;
6. verify active count and entitlement after each release.

No cleanup was performed in this phase.

## 9. Source changes

- `desktop/electron/services/deviceIdentityService.ts`: safe one-time adoption of legacy display-only IDs; protected v2 migration payload; corrupt/cross-machine payload remains non-adoptable.
- `desktop/electron/services/apiClient.ts`: canonical runtime version test seam; activation and verification send complete current device metadata.
- `desktop/electron/services/authService.ts`: SSO cookie synchronization is awaited on restore/login; IPC logout can await cookie removal; duplicate save-time sync removed.
- `desktop/electron/main.ts`: logout awaits full web-session cleanup; duplicate startup cookie-sync request removed.
- `desktop/src/App.tsx`: explicit embedded URL, auth-transition iframe refresh, resolving state, and stale entitlement-resolution protection.
- `tests/phase14e_device_licensing.test.ts`: legacy migration/restart, portable pre-ready persistence, same-device capacity, PRO restore, and version-update regression.
- `tests/phase12_5d_portal_ui.test.tsx`: exact four-state navbar matrix and Desktop refresh contract.

`web/public/src/layouts/PublicLayout.tsx` was audited but not changed because its session-derived rendering logic was already correct.

## 10. Verification

- Targeted auth/device/portal/SSO regression: 5 files, 114 tests passed, 0 failed.
- Exact core targeted set: 4 files, 106 tests passed, 0 failed.
- Real Electron isolation gate: 16/16 tests passed; internal real-runtime result 22 checks passed, 0 failed.
- Phase N/O: 3 files, 45 tests passed, 0 failed.
- Final global regression (serialized to avoid Windows unsafe-port allocation races): 72 files passed, 10 environment-dependent files skipped; 1,075 tests passed, 106 pre-existing infrastructure/cloud skips, 0 failed.
- New skips introduced: 0.
- Desktop renderer TypeScript: pass.
- Electron main TypeScript: pass.
- Server TypeScript: pass.
- Public web TypeScript: pass.
- No final artifact/package was built, as explicitly prohibited for this pass.

## 11. Required matrix coverage

All 25 requested areas are covered by the targeted tests plus existing regression suites: stable same/new/portable identities; protected secret and no ordinary fallback regeneration; first/repeated/restart binding; existing/new device capacity; release; version update without allocation; PRO login/restart; non-sticky resolving state; authoritative denial; 14-day offline grace; four navbar states; logout refresh; canonical runtime version and same-row metadata update.

## 12. Protected data

- Tests used isolated operating-system temporary roots through the global isolation guard.
- `Data/` entry count remained 10,523 before and after.
- `web/server/database/platform.db` remained exactly 290,816 bytes, last-write `2026-09-05T03:31:00.4200787Z`, SHA-256 `324b1152207022f457f0a7c5f70344f851e2c820e9bea57e5305e2c458fdddc0`.
- No production database writes or historical-row cleanup occurred.

## 13. Owner manual QA checklist

1. Make a recoverable copy of the portable folder before first QA launch.
2. Start Desktop 1.2.0 using the existing portable `Data/` and sign in if needed.
3. Confirm the embedded navbar hides Login/Download and shows My Account only after authentication.
4. Confirm the Desktop entitlement finishes at PRO, not FREE; a brief `MEMERIKSA` state is expected while authority resolves.
5. Open Portal Devices and record the current device name, ID representation, active count, version, and last-seen time.
6. Close Desktop normally, start it again, and confirm PRO returns.
7. Confirm Portal Devices still has the same active binding count, its last-seen advances, and app version becomes 1.2.0.
8. Sign out in Desktop and confirm embedded Login, Download, and My Account are all hidden.
9. Sign in again and confirm My Account returns without manually refreshing the embedded page.
10. Do not delete duplicate production rows. If obsolete rows remain, use the separately approved audited release plan above.

## 14. Conclusion

The source-level root causes are fixed without changing schema, pricing/commerce, device limits, updater, release signing, public deployment, or production data. The change is ready for Owner manual QA before any commit or publication decision.
