# Portable Self-Updater & Overlay Lock Report

Date: 2026-09-24 (Asia/Jakarta). No commit, push, deploy, version bump,
or release publication (per phase boundary).

## 1. Current updater root cause

The pipeline up to READY was already sound (tmpdir staging, SHA-256 +
optional Ed25519, detached helper with backup/rollback, Data/ guards).
Three gaps explained the owner symptoms:

1. **No outcome reporting.** The helper logged only into its per-download
   tmpdir and the parent quit blindly; a failed/stalled install was
   indistinguishable from success, and manual relaunch showed the old
   build with the same popup.
2. **No persisted pending state.** Staged verification lived only in
   memory, so closing the app before "Restart & Update" discarded the
   verified download; reopening required a full re-download.
3. **Spawn outcome never observed.** `spawn()` without error capture plus
   immediate quit meant a stillborn relaunch still read as success.

## 2. Current downloaded artifact behavior

Unchanged: `os.tmpdir()/account-manager-updates/<id>/update-package.{zip,exe}`,
never written over the running EXE, SHA-256 enforced, signature enforced
when the manifest carries one, mismatches/partial files deleted with
their stage dir.

## 3. Restart root cause

`app.quit()` cascade is clean (no close-prevention found), but nothing
verified the quit completed, the helper ran, or the relaunch started.
Fixed by: persisted pending state written before handoff, spawn-outcome
await (1.5 s) before quit with fail-closed on spawn error, and
boot-time reconcile that classifies the outcome from version + artifact
+ helper log instead of trusting "download completed".

## 4. Executable path audit

`PORTABLE_EXECUTABLE_DIR` (or exe directory, or app path fallback) is
the application root; `Data/` its sibling; staging is always an
absolute tmpdir root rejected on any overlap with app/Data roots;
relaunch targets the exact running executable path (validated inside
the app root). Live metadata corroborates the model: latest 1.2.1 is a
versioned portable EXE served over HTTPS with a 64-hex hash and no
signature (SHA-256 path enforced; documented limitation, not weakened).

## 5. Filename policy

MODEL 2 (versioned names) RETAINED: server metadata, download URLs, and
user expectations are all versioned. Safety comes from the helper
normalizing staged content onto the CURRENT executable basename
(in-place replacement), so shortcuts keep working and the relaunch path
is stable. Runtime version (app.getVersion), never the filename, proves
success.

## 6. Staging architecture

Unchanged on disk layout; strengthened with pre-spawn re-verification
(tmpdir is shared space — earlier checks are never trusted across the
gap) and bounded stale cleanup (only downloader-pattern dirs, only
payload/log filenames, referenced dir optionally kept).

## 7. Integrity verification

Unchanged primitives (SHA-256 mandatory, Ed25519 when advertised),
refactored into `verifyStagedPackageFile()` reused by download,
resume-adoption, and pre-handoff paths. Empty/partial/outside-root
payloads rejected with sanitized errors.

## 8. Helper architecture

Unchanged responsibilities plus one fix: relaunch spawn outcome is now
awaited (spawn event vs error, bounded wait); a failed start fails the
run and rolls back instead of reporting SUCCESS. No new capabilities,
no shell strings, same path validation.

## 9. Replacement algorithm

Unchanged: backup-then-replace per entry, `Data/` entries skipped and
`Data/`-entering targets rejected, rollback (remove created, restore
replaced) on any failure. Versioned-name payloads normalize onto the
running basename.

## 10. Rollback behavior

Unchanged and re-proven by harness (injected mid-loop failure and
failed-relaunch cases both restore byte-identical originals with
`RESTORE SUCCEEDED` in the log).

## 11. Relaunch behavior

Spawn is now outcome-observed; relaunch target is the validated running
path. Live-spawn proven in harness (fixture binary executed and
observed via marker file).

## 12. Post-update version verification

New: boot reconcile marks COMPLETED only on exact
`app.getVersion() === expectedVersion`. Popup then shows
Installed == Latest with no repeat prompt (existing auto-open logic
keys off `updateAvailable`).

## 13. Repeated-popup prevention

COMPLETED clears pending + stale stage and resets state to NO_UPDATE
with equal versions; the next periodic check independently confirms
NO_UPDATE from the server.

## 14. Data preservation

Helper never enters `Data/` (validated skip + guard); harness asserts
device identity, device id, settings, and profile sentinels
byte-identical after success AND after rollback. `local-dev/` (when
present in a fixture root) is untouched by construction — replacement
only follows payload-named paths.

## 15. Device identity preservation

Covered by Section 14 assertions; update changes only executable bytes,
so device binding, auth session, entitlement cache, and activation
counts persist. App version metadata updates naturally on next check-in.

## 16. Overlay lock architecture

`appOverlayLock` (main process) + `setAppOverlayLock()` (hides on
engage) + `isAppOverlayLocked()` guards. Renderer drives it through
`appOverlay:set` IPC around the Update popover open/close. No CSS-only
approach (proven insufficient: native views paint above all DOM).

## 17. All visibility call paths audited

`showTab` (all 12+ callers: switch, close-next, fullscreen, F5, preset,
duplicate, restore), `wakeTab` (sole caller: showTab), `createTab`
(delegates to sleeping creation while locked), `tabs:setVisible`,
`ensureRepaint`, focus-restore (already attachment-checked). Legacy
separate-window path intentionally unguarded (OS-level window, fallback
only) and documented.

## 18. Tests

New: `updateOverlayLock.test.ts` (12: gate membership, current-tab
restore, no-destroy/reload/partition-touch, sleeping untouched,
switch/resize semantics, markup stability, context menu, lazy/collapse/
zoom intact) and `updaterPendingState.test.ts` (10: pending roundtrip +
shape rejection, outcome matrix incl. old-version-never-completes,
helper-log parsing, bounded purge, equal-version rejection, adopt
ok/bad/partial, replacement+Data preservation+exact relaunch path,
rollback on injected failure, relaunch-failure rollback, live spawn).
Existing updater/helper suites untouched and green.

## 19. Isolated packaged integration result

Fixture portable roots in OS temp (never real `Data/`): old→new
replacement byte-exact, Data/device/profile sentinels identical,
SUCCESS log with exact relaunch path, marker-file proof of executed
relaunch, rollback paths byte-exact with FAILED + RESTORE SUCCEEDED
logs. Live OS relaunch of the real portable EXE remains owner QA
(checklist §23).

## 20. Global regression

76 files passed, 10 skipped (gated suites); **1162 passed, 98 skipped,
0 failed**. REAL FAILURES: 0. NEW SKIPS: 0. (Two server suites flaked
once each under full-parallel load across runs and pass in isolation
and on rerun; the portable-ZIP artifact check stays environmental.)

## 21. Protected data

Fixtures confined to OS-temp roots; real `Data/` never enumerated,
read, or written by tooling or tests in this phase; `platform.db`
never opened. Data/ CONTENT/FILE-PATH/LAST-WRITE MODIFIED: NO.
platform.db MODIFIED: NO.

## 22. Known limitations

- Live end-to-end relaunch of the real signed portable EXE is owner QA
  (cannot be automated safely here).
- Server serves SHA-256-only manifests (no signature); enforced as-is,
  reported, not weakened.
- Legacy separate-window fallback path is outside the overlay lock
  (documented, effectively unused with WebContentsView present).
- A concurrent unrelated workspace activity was observed during this
  phase window (foreign scratch files; the prior synthetic PG cluster
  vanished and was recreated byte-equivalently for testing).

## 23. Owner QA checklist

1. On v1.2.0 portable with network: open Update popup over an active
   website tab → whole card visible, browser hidden behind it.
2. While open: click Akun, switch tabs, resize/maximize, collapse
   browser → nothing covers the popup; tabs strip still follows clicks.
3. Close popup → the CURRENT active tab returns instantly, same URL,
   no reload; sleeping tabs stay asleep.
4. Download 1.2.1 → READY → Restart & Update → app closes, reinstalls,
   relaunches itself as 1.2.1 with popup silent (Installed == Latest).
5. Manual-close variant: download → close app via window X before
   applying → reopen → popup offers install WITHOUT re-downloading.
6. Confirm Data/, logins, devices, and license state identical after.
