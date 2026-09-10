# PERFORMANCE STABILIZATION POST PHASE O — REPORT
## Measure first: v1.1.0 baseline vs current worktree

- **Date:** 2026-09-10 (UTC) · **Status:** NO CONFIRMED REGRESSION — no source changes made · **Version:** 1.1.0 (untouched)
- No commit/push/deploy. No production contact. Owner worktree preserved intact.

## 1. Owner symptom

"The application feels heavier after several updates." Investigated before committing Phase N/O.

## 2. Methodology

Static listener/IPC/timer audit → isolated baseline materialization → identical-procedure live benchmarks (cold start ×5, idle 60s, bundle size) → deterministic lifecycle tests → full regression. Medians reported; noise explicitly called out. No intuition-based edits.

## 3–4. Baseline / worktree identity

Baseline: `a534bab` in a detached temp worktree (+node_modules junction, deleted junction-first afterwards). Current: main worktree with uncommitted Phase N/O (+ theme fix). Data safety: all launches used `NODE_ENV=test` + temp data roots (built-in `ACCOUNT_MANAGER_TEST_DATA_ROOT` isolation with protected-path guard); repo `Data/` never targeted.

## 5. Architecture audit (evidence, not assumption)

- Intervals: exactly 2 in main (`periodicUpdateTimer`, `sleepingTabsCheckTimer`), both single-instance guarded + cleared; zero in renderer.
- Per-tab `webContents` listeners: 18 → 19 (+1 = Phase N `context-menu`, dies with its WebContents).
- `ipcMain.handle`: 122 → 125 (+3 startup registrations: `browser:stop`, `browser:hardReload`, `theme:updateOverlay`).
- Renderer listeners balanced 5/5; effects 16→17 (theme apply, theme-change only); states 98→99 (zoom indicator).
- `tabs.delete(tabId)` + timer cleanup on `wc "destroyed"` intact; zoom timer cleared before re-arm; keydown add/remove symmetric.
- No unbounded maps, no unreleased menus (per-popup build), no duplicate before-input-event/context-menu/zoom handlers.

## 6. Phase N/O impact matrix

Compact Header / Workspace move / search removal / context menu / theme (+mirror/dataset/IPC) / pinch sync / indicator / Alt+Arrows / hard-reload+stop IPCs: all NO_MEANINGFUL_RUNTIME_COST (bounded registrations, branch-only hot paths, user-initiated flows). Nothing classified above EXPECTED_SMALL_COST; zero CONFIRMED_REGRESSION.

## 7. Benchmark environment

Windows sandbox, Electron 43, Node 24, identical launch procedure both trees (built `dist`, temp data root, `did-finish-load` marker). Limitation: dev-fallback load path applies equally to both; no display server needed (log-marker timing).

## 8–10. Cold start / idle / 1-tab

- Cold start median (n=5): baseline 3666ms vs current 3697ms (+0.8%, run spread ±500ms) — equivalent.
- Idle 60s (5 procs each): baseline 2.91% CPU / 524.2 MB vs current 2.88% / 524.6 MB — identical.
- Renderer bundle: 522,561 → 526,395 bytes (+3,834 B, +0.73%).

## 11–14. Multi-tab / switching / lifecycle / settings

Live multi-tab driving needs accounts + network (flaky, non-repeatable here) — covered instead by: per-tab delta of one passive listener + one map lookup; the established real-Electron multi-session smoke (1/5/10, green on current code in the global suite); deterministic lifecycle tests (§23). Settings/theme/context-menu/nav verified via code-path + unit-contract tests, not wall-clock.

## 15–18. Theme / menu / handler / lifecycle analysis

Theme effect fires on theme change only; no webContents traffic; no flash (sync init). Menu is ephemeral native state. Shortcuts dispatch once per layer per focus context (no dual dispatch — test-asserted). Destroyed tabs release everything with their WebContents.

## 19–21. Root causes / changes / before-after

No confirmed regression ⇒ no root cause, no source changes, no before/after deltas to record. SOURCE MODIFIED FOR PERFORMANCE: NO (valid successful result).

## 22. Protected-data verification

Isolated temp roots only (`NODE_ENV=test` guard refuses `<cwd>/Data`). Data/: NO on all checks. platform.db: never opened (NO/NO). Temp worktree + scripts deleted (junction removed before worktree removal — the previously learned safe order).

## 23–24. Targeted + global regression

New `tests/phase-perf-lifecycle.test.ts`: 8/8. Full global: **72 files, 1067 passed, 106 skipped, 0 failed, 0 new skips** (baseline 1059 + 8 new).

## 25. Known limitations

Wall-clock coverage limited to cold start + idle + bundle (multi-tab live driving impractical without accounts/network); Chromium content cost dominates both trees equally and is out of scope; per-run noise documented, not hidden.

## 26. Final assessment

NO CONFIRMED REGRESSION. Current worktree is performance-equivalent to v1.1.0 for Desktop shell operations. The "heavier" feel, if reproducible by the owner, most plausibly comes from website content weight (identical engine both versions) — a site-specific follow-up with URLs would be needed, not a shell change.

## 27. Owner manual QA recommendation

Cold-start feel, idle fan/CPU over minutes, 5–10 heavy tabs, tab switching, theme switching Dark↔Light, right-click menu responsiveness — any site-specific heaviness, note the URL.
