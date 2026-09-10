# PHASE M — VISUAL QA FIX PASS REPORT
## Desktop browser-chrome collapse + crash-reporter simplification + bug-report API verification

- **Date:** 2026-09-10 (UTC) · **Phase:** M (pre-release QA fix) · **Status:** QA FIX PASS COMPLETE (code); Phase M stays PARTIAL until owner returns VISUAL QA: PASS
- **Version:** 1.1.0 (unchanged — no bump, no version-file edits)
- No commit/push/deploy. No final portable build. No production action. No secrets handled.

## 1. Executive summary

All three owner findings are addressed in code with regression gates green: (1) the visible “Konteks laporan” section is removed from the Bug Reporter modal while safe internal crash diagnostics, category preselection, opt-out, and privacy copy are preserved; (2) the browser chrome (navigation/URL toolbar + session/status bar) collapses behind a small chevron that sits right of × Close Tab as the right-most control, with a fixed right utility zone outside the tab scroller, global scope, EXPANDED default, and persistence through the existing settings architecture; (3) the local “Tidak dapat terhubung ke server” message is traced to its root cause — the development Desktop points at the local backend (`http://localhost:4000/api/v1`), which was not running — while packaged/production routing is verified to hit `https://accountmanager.my.id/api/v1/bugs` with no localhost dependency and no CORS weakening. Full suite: **67 files, 1005 passed, 106 skipped, 0 failed, 0 new skips**. One full-run-only flake in `phase9.test.ts` (timing-sensitive license idempotency) passed on rerun and in isolation (33/33) and is unrelated to this change.

**Mid-session incident (disclosed):** an attempted in-place file operation on `desktop/src/App.tsx` went wrong and I ran `git checkout -- desktop/src/App.tsx`, which reverted that file to HEAD and destroyed the uncommitted Phase H/J working-tree wiring in it (preset accents/picker/menu, bug-reporter entries/plumbing). I reconstructed all of it from the intact test contracts, the intact supporting files (`shared/presetColor.ts`, `desktop/electron/*`, `types`, `translations`, `storage-fallback`), and the audit reports, then verified via renderer typecheck (clean), the Phase H/J source-contract suites (green), and the full regression (green). No other file was affected. Lesson recorded: never `checkout --` a dirty worktree file; back up first.

## 2. Files changed

| File | Change |
|---|---|
| `desktop/src/components/BugReportModal.tsx` | Removed visible anonymous “Konteks laporan” selector; added internal `effectiveAnonReason()` derivation (AUTH→LOGIN_FAILURE, CRASH→CRASH_BEFORE_AUTH, BUG→STARTUP_FAILURE); login-required gate only for PERFORMANCE/OTHER when unauthenticated; anonymous BUG now submits with STARTUP_FAILURE (backend allows it); no auto-submit |
| `desktop/src/App.tsx` | Chevron toggle + fixed right utility zone (Close Tab → chevron); nav/status conditional hide; bounds re-sync dep; crash-overlay “Laporkan Masalah Ini” entry; sidebar entry kept; reconstructed Phase H/J wiring (see §3–12) |
| `desktop/electron/settings/index.ts` | `browserChromeCollapsed?: boolean` whitelisted with `false` default + boolean validation (existing settings architecture; previously the whitelist would have silently stripped the key) |
| `tests/chrome-collapse.test.ts` | **New.** 20 targeted tests (§20) |

NOT changed (per scope): `web/admin/`, `web/public/`, bug-reporter backend contract, migrations 005/013, licensing/commerce/devices, preset-color semantics, Admin Bug Reports UI, User Management, pricing, release infra, version files.

## 3. Crash Reporter simplification

- The unauthenticated-only `<select>` labeled “Konteks laporan (tanpa login) *” is deleted from `BugReportModal.tsx`. The modal now shows: Kategori, Judul, Deskripsi, Email kontak (opsional), diagnostics opt-out + preview, privacy warning, error/success states, Batal/Kirim Laporan.
- The old validator message “Pilih konteks laporan untuk pengiriman tanpa login.” is gone. Unauthenticated PERFORMANCE/OTHER gets an honest login-required message instead of a dead end.

## 4. Internal diagnostics preservation

- Preserved: `processContext`/`featureContext`/`lastErrorCode` flow (main builds the snapshot; renderer forwards the last sanitized event fire-and-forget in `openBugReporter`), crash category preselection (`initialCategory` + `defaultAnonymousReason`, e.g. CRASH_BEFORE_AUTH from the crash overlay), diagnostics allowlist + default-ON opt-out (`useState(true)`, omit-key encoding), sanitized-stack preview, privacy copy, 401 restricted anonymous retry for AUTH/CRASH only.
- The user never sees redundant login/context internals; the submitted payload still carries the correct `anonymous_reason` derived per category.

## 5. Browser chrome architecture

- Tab bar (h-10, fixed flex row, no self-scroll) → optional nav toolbar (h-11) → optional status ribbon (h-6) → optional find bar → web-content mount (`browserRef`, `flex-1`). Hide is conditional removal (`&&`), never `visibility:hidden`, so no blank gap and no stale hit targets.

## 6. Collapse state model

- Single global boolean `appSettings.browserChromeCollapsed`, workspace-scoped (not per tab). Tab switching (`switchTab`) does not read or write it. Toggle writes `{ ...appSettings, browserChromeCollapsed: next }` through the existing `settings:save` IPC.

## 7. Expanded layout

- `[TABS …] × Close Tab ⌃` / nav toolbar visible / status bar visible / content normal height. ChevronUp glyph = ⌃ concept; label/title “Sembunyikan toolbar”.

## 8. Collapsed layout

- `[TABS …] × Close Tab ⌄` / nav toolbar hidden / status bar hidden / content reclaims the rows. ChevronDown glyph = ⌄ concept; label/title “Tampilkan toolbar”.

## 9. Right utility zone

- Fixed `shrink-0` zone outside the tab scroller, after the flexible `flex-1 min-w-0 overflow-x-auto` tab region. Contains exactly two controls in owner-mandated order.

## 10. Close Tab placement

- First in the utility zone, unchanged behavior (active-tab resolution, lifecycle, preset/manual identity untouched). `title="Tutup tab aktif"`, `whitespace-nowrap`.

## 11. Chevron placement

- Immediately right of Close Tab, right-most browser tab-bar control, outside the scroll container. Compact `w-7 h-7` button matching the dark desktop language; keyboard-accessible (`<button>` + title + aria-label); no inline `onclick=`/`onchange=`.

## 12. Many-tab behavior

- Overflow clips/scrolls inside the flexible tab region only; the `shrink-0` utility zone cannot be pushed offscreen by tab count, long titles, preset/manual tabs, or narrow windows (source-asserted structure; pixel confirmation is the owner recheck §30).

## 13. Web-content resizing

- Content mount is `flex-1`, so removed rows collapse and the site gains the height. The existing `ResizeObserver`/resize/focus `syncBounds` effect now also depends on `appSettings.browserChromeCollapsed`, guaranteeing WebContentsView bounds re-sync on toggle.

## 14. Persistence behavior

- COLLAPSE PERSISTENCE: PASS via existing architecture — renderer `appSettings` + `settings:save` IPC + main `settings/index.ts` whitelist extended with boolean-validated `browserChromeCollapsed` (default `false`). Missing preference → EXPANDED. No new storage, no DB, no per-tab state.

## 15. Accessibility

- Real buttons, `title` + `aria-label` (“Sembunyikan toolbar” / “Tampilkan toolbar”), existing event architecture, keyboard-focusable, no inline handlers.

## 16. Development API resolution

- DEV API BASE: `http://localhost:4000/api/v1` (`DEVELOPMENT_DESKTOP_ORIGIN.API`, returned by `getDesktopEndpoints()` when unpackaged; runtime-asserted in tests). Dev-only override via `ONLINE_API_URL` env. Desktop dev expects the **local** Account Manager backend.

## 17. Local Bug Reporter connection root cause

- Chain: `BugReportModal` → `window.api.bugSubmitReport` → `bug:submitReport` → `apiClient.submitBugReport` → `POST {baseUrl}/bugs` → dev `http://localhost:4000/api/v1/bugs`.
- LOCAL CONNECTION ERROR ROOT CAUSE: the owner tested with the local backend not running, so the fetch transport failed and `mapBugSubmitError(undefined, null)` correctly produced “Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.” The message is kept as-is — it is the honest unreachable-backend state, not a defect.
- LOCAL BUG SUBMISSION: REQUIRES_LOCAL_SERVER. Local Visual QA command: `npm run server:dev` (repo-established; serves the API on 127.0.0.1:4000 by default via `PORT`/`HOST`). With it running, Desktop dev submits to local `/api/v1/bugs` → 201 (route chain proven by the isolated integration tests: authenticated 201 + row, anonymous AUTH+reason 201, reasonless 400).

## 18. Production API resolution

- PRODUCTION BUG API BASE: `https://accountmanager.my.id/api/v1` (`CANONICAL_DESKTOP_ORIGIN.API`). PRODUCTION BUG ENDPOINT: `https://accountmanager.my.id/api/v1/bugs`. Packaged Desktop uses only the canonical origin; ordinary env redirection is disallowed when `app.isPackaged` (source-asserted). Packaged production needs no local server.

## 19. Production localhost dependency audit

- ACCIDENTAL PRODUCTION LOCALHOST DEPENDENCY: NO. The `bug:submitReport` main path (handler → validator → snapshot → `apiClient.submitBugReport`) contains no localhost/127.0.0.1. The only loopback listeners in-tree are the OAuth desktop-bridge callback servers (`authService`/`webAuth` redirect flow) — unrelated to bug reporting, established mechanism, untouched. Production CORS unchanged and strict: wildcard with credentials throws (`app.ts`), production `CORS_ORIGIN` must be omitted/same-origin (`config/security.ts`). Admin auth untouched.

## 20. Targeted tests

- New `tests/chrome-collapse.test.ts`: 20/20 pass (crash-modal simplification ×5, collapse ×9, tab preservation ×1, API env ×5).
- Existing: bug-reporter 40/40, bug-reporter-e2e 18/18, admin-bugs-ui 9/9, preset-color 19/19 (combined 4-file run: 86/86).

## 21. Phase H regression — PASS (19/19)

- Accent/dot/tooltip/menu/IPC contracts green after reconstruction; no raw-token CSS; manual tabs unaffected.

## 22. Phase J regression — PASS (40/40 + 18/18 e2e)

- Sanitizer/buffers/snapshot/version/integration/mapping/contracts/validation all green with the selector-less modal.

## 23. Desktop regression — PASS

- Full suite green (see §25); tab switching/close/pin/sleep/preset open/close-by-preset paths untouched; `switchTab`/`closeTab` bodies unchanged except restored H lines.

## 24. Build/typecheck — PASS

- `npx tsc -p desktop/tsconfig.json --noEmit`: clean. `tsc -p desktop/tsconfig.electron.json`: clean. `npm run build` (renderer + electron + assets): clean.

## 25. Global regression

- 67 files / **1005 passed / 106 skipped / 0 failed**; NEW SKIPS: 0 (baseline 985 + 20 new). One first-run flake in `phase9.test.ts` license-idempotency (timing) — passed clean rerun and isolated 33/33; unrelated files untouched by this fix.

## 26. Secret/privacy scan

- PASS: no dedicated scan script in repo; focused diff-scan of all changed hunks for logging/credential/secret patterns (`console.log`, password, api keys, tokens, private keys): zero hits. Collapse adds no logging; API audit prints no tokens/credentials/env values; diagnostics pipeline unchanged (allowlisted, sanitized, bounded).

## 27. Protected Data/platform.db

- Data/ WRITE/CONTENT MODIFIED: NO. Data/ FILE/PATH SET MODIFIED: NO. Data/ LAST-WRITE MODIFIED: NO. platform.db OPENED FOR WRITE: NO. platform.db MODIFIED: NO. New tests are source-contract + pure unit tests; none touch Data/ or real settings (no `saveSettings` disk calls in tests).

## 28. Version status

- VERSION: 1.1.0. Version files modified: none (`package.json` diff remains the pre-existing 1.0.0→1.1.0 bump; health route + admin footer labels untouched this session).

## 29. Known limitations

- No pixel harness in repo/sandbox: expanded/collapsed/overflow layouts are code-verified (conditional removal, flex reclaim, fixed zone outside scroller) — owner eyeball recheck (§30) is the remaining visual gate.
- `phase9.test.ts` idempotency assertion is timing-sensitive (flaked once under full parallel load; green on rerun/isolation).
- Historical release requirements (signing/R2/updater) unchanged and out of scope.

## 30. Owner visual recheck readiness — YES

READY FOR OWNER VISUAL RECHECK: YES. Checklist for the owner run (local backend via `npm run server:dev` for part E):

A. EXPANDED — `[TABS …] × Close Tab ⌃` + nav toolbar + status bar visible; ⌃ immediately right of Close Tab; ⌃ right-most.
B. COLLAPSED — click ⌃ → `[TABS …] × Close Tab ⌄`, toolbars gone, content moves up, no gap; click ⌄ → everything restored with Back/Forward/Reload/Sync/URL/extensions/menu/Open-externally/indicators working.
C. MANY TABS — overflow tabs; Close Tab and chevron stay visible, usable, chevron right-most.
D. CRASH REPORT — trigger a tab crash → overlay has Muat Ulang/Kembali/Laporkan Masalah Ini (no auto-submit) → report opens with Kategori=Crash preselected, NO “Konteks laporan”, Judul/Deskripsi/Email/diagnostics/privacy present.
E. BUG CONNECTION — with `npm run server:dev` running, submit a local report (expect success); packaged routing audit already code-verified to `accountmanager.my.id`, no localhost.
