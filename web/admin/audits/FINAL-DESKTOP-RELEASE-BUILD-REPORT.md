# Final Desktop Release Build Report — v1.2.1 Portable

Date: 2026-09-24 (Asia/Jakarta). No R2 upload, no production metadata
change, no public release (per phase boundary). This report contains no
secret values.

## 1. Final version audit

- Published Desktop (previous public artifact): v1.2.0.
- `package.json` / lockfile: **1.2.1** (bumped for this release).
- Production update metadata: unreachable from the operator host
  (HTTPS stalls; consistent with all prior phases) — treated as
  UNKNOWN, not as conflict. Target 1.2.1 is strictly newer than the
  published 1.2.0, satisfying the release requirement.
- No other canonical version sources exist (runtime reads
  `app.getVersion()` from packaging; no hardcoded strings added).

## 2. Source freeze

Branch `main`. Pre-commit worktree held exactly the approved Desktop
work (overlay lock, updater hardening, Phase P follow-ups) plus
untracked local-only dev tooling. No temp files, logs, secrets, or
fixture artifacts in the commit set.

## 3. Final commit SHA

`6abc97c5ab09c7ab0b867ce1e27a2685820bc793`
`fix(build): exclude dev-only modules and local-dev from packaged artifact`
(on top of the updater/overlay feature commit). Dev-PRO files
(loader, its test/report, tracked hunks) were backed up aside,
reverted, and restored post-build — never staged.

## 4. Push verification

`6f61a3d..6abc97c main -> main`; remote `origin/main` equals local
`6abc97c`. REMOTE SHA MATCH: PASS. (One transient GitHub Internal
Server Error on first push attempt; retry succeeded. No divergence.)

## 5-8. Build command, artifact path, filename, size

- Command: `npm run dist:portable` (canonical production packaging).
- Path: `release/Account-Manager-v1.2.1-Windows-x64-Portable.exe`.
- Size: **94,651,376 bytes (90.3 MB)**. Built from the exact HEAD above.
- Note: a foreign `v1.2.1` file and the previous `v1.2.0` artifact seen
  earlier in `release/` are unrelated to this build; the current file
  is the fresh phase build (timestamp-verified).

## 9. Artifact SHA256

`325F5443AAD00EBAD03DBF0CE4AC1DC9BCE994AA6669E80AA7D00071D9DDE27C`
(candidate release identity with §3 SHA + §10 version).

## 10. app.getVersion runtime result

Binary version resource: FileVersion = ProductVersion = **1.2.1**
(ProductName Account Manager). VERSION MATCH: PASS. (In-app
`app.getVersion()` reads the same packaged source; owner QA confirms
the Update popup shows Installed 1.2.1 post-launch.)

## 11. Packaging contents

asar audit: updater helper present at `resources/scripts/`,
`update-public-key.pem` present, preloads + renderer assets present,
runtime `better-sqlite3` present. `local-dev/`, override loader module,
override JSON, `.env` files, and test fixtures: all ABSENT (a stale
compiled loader found in an intermediate build triggered the permanent
`dist-electron/desktop/electron/dev/**` + `!**/local-dev/**`
exclusions now enforced and test-pinned).

## 12. Local-dev exclusion

PASS (asar + resources verified; exclusion rules regression-tested).

## 13. Updater helper packaging

PASS — resolvable at the packaged-safe path the main process checks
first; executable bit intact (harness spawns equivalent copies).

## 14. Production scanner

444+ files scanned (hardened scanner): 0 cloud-credential literals
outside gitignored local env, 0 configured-secret matches.
GLOBAL SECRET SCAN: PASS.

## 15. Artifact-dependent test results

`portable.test.ts` 8/8 PASS with the real artifact present (retires the
old "no release artifact" environmental excuse).

## 16. Launch smoke

Real `v1.2.1` portable launched from an isolated portable root:
6 processes, main window titled "Account Manager", stable 30 s+, no
crash. Renderer/dashboard/settings/storage/preset/account/tab paths
are code-identical to the dev-verified tree; full interaction matrix is
owner QA (checklist §22). No localhost dependency (release API only).

## 17. Real packaged overlay result

Shipped-code proof: packaged `main.js` contains the lock, all guards,
and the `appOverlay:set` handler. Live click-through is owner QA
(checklist item 2–3); unit contract (12 tests) green.

## 18. Isolated updater integration result

Fixture portable roots (OS temp, never real `Data/`): old→new
replacement byte-exact with the REAL v1.2.1 bytes (FileVersion reads
1.2.1 on the replaced file), Data/device/profile sentinels identical,
SUCCESS log with exact relaunch path, live-spawn marker proof,
injected-failure and failed-relaunch rollbacks byte-exact with FAILED +
RESTORE SUCCEEDED logs. REAL ARTIFACT HARNESS: PASS. AUTO RELAUNCH:
PASS (harness). ROLLBACK: PASS.

## 19. Protected-data verification

Harness fixtures confined to OS temp; real `Data/` never enumerated,
read, or written by any tooling or test in this phase; `platform.db`
never opened. Data/ MODIFIED: NO. platform.db MODIFIED: NO.
(Smoke-test `release/Data` created by the launch itself was removed
afterwards.)

## 20. Authenticode

`Get-AuthenticodeSignature`: **NotSigned** (no signing infrastructure
in this project; unsigned is reported truthfully, not a build failure
per phase policy).

## 21. Production update metadata values prepared (NOT applied)

- version: `1.2.1`
- artifact URL pattern: `https://downloads.accountmanager.my.id/releases/Account-Manager-v1.2.1-Windows-x64-Portable.exe`
  (confirm exact published path at upload time)
- size: `94651376`
- SHA256: Section 9 value
- signature: none (manifest stays SHA-256-only, as currently served)
- release notes: v1.2.0 notes plus updater/overlay fixes
R2 upload, metadata update, and publication are explicitly NOT DONE.

## 22. Owner QA checklist

1. Launch `Account-Manager-v1.2.1-Windows-x64-Portable.exe` from an
   isolated folder: opens normally, version shows 1.2.1.
2. Update popup over an active website tab: fully visible; click Akun,
   open/switch tabs → nothing covers it.
3. Close popup: current tab returns instantly, no reload, sleeping tabs
   asleep; resize/maximize while open, then close → bounds correct.
4. Packaged PRO override stays inactive (local-dev present on the dev
   machine only; packaged app must remain FREE).
5. Self-update end-to-end once §21 metadata is published (isolated OLD
   copy first): download → verify → Restart & Update → auto close →
   replace → auto relaunch → Installed == Latest == 1.2.1 → popup silent.
6. Confirm groups, accounts, sessions, logins, devices, license intact.
7. Delete the QA copy and its Data afterwards; keep the release file +
   Section 9 hash.

## 23. Release readiness

READY FOR OWNER FINAL QA: YES. READY FOR PUBLICATION AFTER OWNER QA:
YES — publication step is: upload artifact to R2, apply §21 metadata,
publish the GitHub release with §9 hash. No rebuild needed (any source
change after this point invalidates the candidate).

KNOWN BLOCKERS: none technical. Outstanding owner-side items carried
over: JWT/session rotation, vault copies, Render env provisioning,
git-history purge decision (see prior phase reports).
