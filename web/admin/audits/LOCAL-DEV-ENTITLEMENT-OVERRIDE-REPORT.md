# Local Dev Entitlement Override Report

Date: 2026-09-24 (Asia/Jakarta). Developer-only capability testing.
No commit, no push, no deploy, no version bump (per phase boundary).

## 0. Post-review fix: real-dev activation bug + per-launch opt-in

Owner QA found PRO capabilities still locked via START-DEV.bat despite a
valid override file. Root cause (a real bug, invisible to unit tests):
the loader read `app.isPackaged` through a dynamic `require("electron")`
call, but the compiled ESM main process has no bare `require` — the
lookup always threw into the fail-closed default, so the override could
never activate in a real dev run. (Vitest provides `require`, which is
why the suite stayed green.)

Fixed by removing all Electron API access from the loader. The gate is
now explicit inputs only: `devRuntime` (set once at startup by the main
process from its existing static `app` import + unpackaged check),
per-launch opt-in `ACCOUNT_MANAGER_DEV_PRO=1`, and `NODE_ENV` backstop.
`ApiClient` carries a default-deny `setLocalDevUnpackaged()` setter;
`main.ts` enables it from `isDev` at startup.

Per owner request the two shortcuts are now differentiated:
- `START-DEV.bat` (unchanged): truthful business/feature testing.
- `START-DEV-PRO.bat` (new, gitignored): sets the opt-in env for PRO
  capability testing. File present without this shortcut still yields
  FREE behavior.

Also clarified: Settings → License keeps showing the truthful server
state (never faked); the override unlocks capabilities/limits, which is
what development testing needs. Re-verified: targeted suites green,
compiled-code packaged immunity PASS in both envs, global 1131/1
(portable-ZIP environmental only).

This report contains no secret values. All secret comparisons used
redacted (boolean/presence-only) checks.

## 1. Purpose

Let an unpackaged local development runtime expose PRO-only UI and
capabilities without a real PRO account, for capability testing only.
The override must be incapable of affecting any packaged, production,
or server-side state.

## 2. Entitlement architecture audit

- Canonical function: `ApiClient.getEffectiveEntitlement()`
  (`desktop/electron/services/apiClient.ts`): HMAC-verified offline
  cache record if valid, else the standard FREE fallback. Every local
  feature gate (tab/account/preset limits in main process, renderer UI
  via the `platform:getCachedEntitlement` IPC) consumes exactly this.
- Persistence lives elsewhere: `saveCachedEntitlement()` is called only
  from server-response paths (`verifyLicense` / `activateLicense`
  success), never from gating reads.
- Backend request bodies (`/licenses/verify`, `/licenses/activate`,
  `/licenses/release`, bugs, feedback) carry only
  device identifiers, license keys, and platform metadata — never
  limits, plans, or effective-entitlement content.
- Offline cache (`entitlement_cache.json`) is HMAC-bound to user +
  device + generation + server time; the overlay path never writes it.

## 3. Canonical authority / effective-capability separation

`authoritative = cached ?? FREE-fallback` is resolved first, unchanged.
The override is a pure return-value overlay:
`effective = overrideActive ? proCapability(authoritative) : authoritative`.
User/device identity, `verified_at`, cache records, and server state
pass through untouched; only license/limits/features flip in the
returned in-memory object.

## 4. Dev activation gate

ALL required, evaluated in order: main-process-supplied unpackaged flag
(`apiClient.setLocalDevUnpackaged(isDev)` once at startup, reusing the
existing static `app.isPackaged` check — the loader itself performs no
Electron API access) AND explicit per-launch opt-in
(`ACCOUNT_MANAGER_DEV_PRO=1`, set only by START-DEV-PRO.bat) AND
`NODE_ENV !== "production"` AND repo-root
`local-dev/entitlement.override.json` present AND strict schema valid.
A fail-closed default denies when the flag was never enabled. The
normal shortcut therefore always yields truthful FREE/business
behavior even with the file present.

## 5. Schema

Exactly `{ "plan": "PRO" }`. Only `PRO` activates. FREE, LIFETIME,
SUBSCRIPTION, wrong casing, empty, non-object, oversized (>1 KB), and
malformed inputs all fall back silently. Unknown benign keys are
ignored; any sensitive-looking key (secret/token/password/key/URL/JWT
and family) invalidates the file — secret smuggling can never activate
it.

## 6. Loader architecture

`desktop/electron/dev/localEntitlementOverride.ts` (new, clearly marked
DEV-ONLY / NEVER AUTHORITATIVE): explicit gate evaluation, strict file
read + validation, and the pure PRO-capability applier. No Electron API
access inside the loader by design. `getEffectiveEntitlement()` calls
it at return; unpackaged state arrives via `setLocalDevUnpackaged()`
(default deny; tests set it directly). One subtle dev-only console
notice, logged once per process.

## 7. Gitignore behavior

`local-dev/` appended to root `.gitignore` (local-development section).
Verified: `git check-ignore` matches and `git status` shows nothing
under `local-dev/` with the real override file present.

## 8. Packaging behavior

`electron-builder.files` is an allowlist (`desktop/dist/**`,
`dist-electron/**`, `package.json`); `local-dev/` is not listed and is
therefore excluded by construction (asserted by test). `extraResources`
ships only the update public key plus desktop scripts. No config change
was needed.

## 9. Scanner behavior

No scanner change was needed: the hardened scanner already walks
`local-dev/` (only node_modules/Data/.local-postgres/.git are
excluded), so the benign override passes naturally (no URI, key, or
live-secret match) while secret-like content is still flagged —
proven end-to-end by planting a synthetic live-secret match inside
`local-dev/` and observing the `CONFIGURED_SECRET_MATCH` finding
(artifact removed afterwards).

## 10. Offline cache safety

With the override active across repeated reads, no
`entitlement_cache.json` is created (tested with an isolated settings
dir). Removing the file restores normal FREE resolution on the next
call — nothing PRO is retained anywhere.

## 11. Device / license safety

Device identity is byte-identical before/during/after override
(test asserts `getDeviceId()` stability and device-field pass-through).
No activation, release, claim, or verify call changes shape; no
license-table, expiry, revocation, or limit state is touched (all
server-side and untouched by this phase).

## 12. Backend-request safety

By construction (Section 2) plus a structural test pinning that the
override branch of `getEffectiveEntitlement()` contains no fetch, no
cache write, and no credential/device payload material. Authoritative
denial paths (cache purge on 4xx/revocation) are unmodified.

## 13. Dev-runtime test

Hermetic integration (temp cwd + temp settings dir, real loader):
no file → FREE; valid file → PRO with null limits; file removed →
FREE again; cache never written. 20/20 suite green.

## 14. Packaged-runtime test

Unit level (injected gate combinations incl. packaged/dev/prod-env):
ignored as specified. Compiled code level (`tsc` electron build, valid
override file present, setter never enabled): effective stays FREE in
production AND development envs, no cache written — PACKAGED_IMMUNITY
PASS (re-verified after the Section 0 refactor). No full release
packaging was performed (out of scope); immunity additionally rests on
the allowlist exclusion (Section 8).

## 15. Malformed-file tests

Empty, non-JSON, array, null, scalar, `{}`, every unsupported plan,
wrong casing, oversized, and sensitive-key variants: all fall back
silently with no crash and no implicit PRO.

## 16. Phase P regression

Startup-behavior matrix, storage snapshot, sleeping tabs, persistence,
presets, phase12_1/3f suites green; global run: 72 files passed,
10 skipped, 1127 passed, 98 skipped, 1 failed — the single failure is
the pre-existing environment-dependent `portable ZIP exists` check (no
`release/` distributable on this host; packaging forbidden this
phase). Two server suites flaked once under full-parallel load and pass
in isolation and on rerun. REAL FAILURES attributable here: 0.
NEW SKIPS: 0.

## 17. Global regression

Covered by Section 16 (full `vitest run` with the isolated PG cluster).

## 18. Protected data

All fixtures under OS-temp isolated roots; real `Data/` never
enumerated, read, or written by tooling or tests in this phase;
`platform.db` never opened. Data/ CONTENT/FILE-PATH/LAST-WRITE
MODIFIED: NO. platform.db MODIFIED: NO.

## 19. Known limitations

- The override intentionally also elevates logged-out dev sessions
  (local_user base) — desired for UI testing without login.
- `extension_management` flag is set true in the PRO overlay although
  the extension feature was removed in Phase P (flag retained for
  contract shape fidelity; no UI consumes it).
- Full release-packaging proof was not run (out of scope); immunity is
  established by gate tests + compiled-harness proof + allowlist audit.
- A concurrent unrelated workspace activity was observed during this
  phase window (foreign scratch files); no Phase deliverable depends on
  it.

## 20. Final release-readiness recommendation

The mechanism is release-immune by construction (triple-proven), but
release hygiene still requires: keep `local-dev/` gitignored and out of
any future packaging allowlist additions; never copy the folder beside
packaged artifacts (harmless but pointless — the gate ignores it);
re-run the packaged-immunity harness if the gate file is ever touched.
No further code work is needed before commit/build decisions.
