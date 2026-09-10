# PHASE O — BROWSER NAVIGATION ESSENTIALS REPORT
## Zoom + Standard Navigation Shortcuts (audit-first)

- **Date:** 2026-09-10 (UTC) · **Phase:** O (desktop-only) · **Status:** COMPLETE (code + QA; owner manual QA pending)
- Phase N is CLOSED and untouched. No commit/push/deploy. Version stays 1.1.0.

## 1. Existing browser architecture

One sandboxed `WebContentsView` per tab (account-partitioned, tab preload), driven by main-process tab registry (`tabs`, `activeTabId`) with renderer sync IPC (`tabs:updated/active`, `browser:state`). Keyboard architecture: renderer capture-phase `keydown` (Desktop-chrome focus) + main `before-input-event` per tab view (website focus) + menu accelerators — no layer sees the other's keys, so per-action single-layer handling never duplicates.

## 2. Pre-change capability audit

Zoom, keyboard, and toolbar paths were audited in `main.ts`, both preloads, and `App.tsx` before any edit.

## 3. EXISTING_COMPLETE / PARTIAL / MISSING matrix

- Chromium pinch-to-zoom: EXISTING_NATIVE (`setVisualZoomLevelLimits` 50–200%; `zoom-changed` feeds the single zoom authority).
- Ctrl+Plus/Minus/0, menu accelerators, 50–200 clamp/step-10, per-tab state (default 100, memory-only, Desktop UI never zoomed): EXISTING_COMPLETE.
- Toolbar Back/Forward/Reload, Ctrl+R, F5: EXISTING_COMPLETE.
- Temporary zoom indicator: MISSING → implemented.
- Alt+Left/Right: MISSING → implemented.
- Ctrl+Shift+R safe hard reload: MISSING → implemented.
- Escape stop-loading (+ toolbar Stop toggle): MISSING shortcut; toolbar redesign declined per scope → shortcut wired to existing stop capability.
- CONFLICTING / UNSAFE_TO_CHANGE: none encountered.

## 4. Files expected to change

`desktop/electron/main.ts`, `desktop/electron/preload.ts`, `desktop/electron/preload.cjs`, `desktop/src/App.tsx`, `tests/phase-o-navigation.test.ts` (new).

## 5. Files actually changed

Exactly the 5 above — no drift, no formatting churn, no generated-file rewrite.

## 6. Zoom implementation

Single authority `setActiveWebsiteZoom` (unchanged); only addition is the indicator. No second system.

## 7. Pinch-to-zoom behavior

Native Chromium pinch within the preset 50–200 limits; direction events update per-tab state + indicator + status text. Two-finger scroll unaffected (no gesture code added, no DOM injection, no website scripts).

## 8. Keyboard zoom

Unchanged existing handlers (both layers, all layouts incl. `=`/Numpad).

## 9. Per-tab state

`state.zoomPercent` per entry; tab switch re-syncs via `browser:getZoom`; new tabs start 100%; restart resets (no storage added — verified by absence).

## 10. Zoom indicator

`browser:zoom-changed` → badge `{percent}%`, bottom-center of browser content, `pointer-events-none`, token-only styling (Dark/Light safe), auto-dismiss 1.5s (timer reset on repeat), cleared on tab switch; reset-to-100 also shows it.

## 11–13. Back / Forward / Reload shortcuts

Alt+Left/Right: main layer (website focus) calls `goBack/goForward` guarded by live `navigationHistory`; renderer layer (Desktop focus) calls existing `navBack/navForward`, gated on browser view + active tab + no modal + non-editable target. Ctrl+R/F5 reuse `navReload` untouched. Unavailable history = safe no-op.

## 14. Hard reload implementation/safety

Ctrl+Shift+R (both layers; previously plain reload) → `reloadIgnoringCache` on the active tab only (new narrow `browser:hardReload` IPC). Non-destructive by construction: no cookie/session/storage/partition/cache-global operations exist on these paths (test-asserted around every call site).

## 15. Stop loading behavior

New narrow `browser:stop` IPC. Renderer: non-focusMode browser view + loading active tab + no modal + non-editable target. Main: non-fullscreen + `state.isLoading` → `wc.stop()` + tabs refresh; fullscreen toggle and `exit-focus` fallback preserved verbatim (focusMode mirrors fullscreen, so no Desktop handler regresses).

## 16. Keyboard event architecture

One layer per focus context (renderer = chrome focus, main = website focus); no action handled twice. Typing `+`/`-`/`0` without Ctrl unaffected; Alt+Arrows skip editable targets; Ctrl/DevTools/system shortcuts untouched.

## 17. Session/security preservation

Partitions, cookies, auth, storage, popups, presets, tab metadata unchanged; entitlement checks untouched; no URLs logged by new code (generic warn only); no new IPC surface beyond `browser:stop`/`browser:hardReload`.

## 18. Dark/Light regression

Indicator is token-only (verified in compiled classes); theme switch touches no zoom/nav state; websites unaffected (no content styling changes).

## 19. Context menu regression

Untouched file regions; all menu labels/actions/helpers present (test-asserted); shortcuts do not interact with menu popup flow.

## 20. Browser collapse regression

Collapse conditionals, utility zone order, persistence, and bounds re-sync untouched (existing suites green).

## 21. Entitlement regression

Locked-account throw + FREE 1-tab fallback intact; no gates added/removed (zoom/nav available to all plans).

## 22. Targeted tests

`tests/phase-o-navigation.test.ts`: 13/13 (audit/shape/unit-contract coverage per §J items 1–30).

## 23. Global regression

**71 files, 1059 passed, 106 skipped, 0 failed, 0 new skips** (baseline 1046 + 13 new). Renderer + electron typechecks clean.

## 24. Protected data verification

Tests are source-contract only (zero disk writes). Data/: NO on all checks. platform.db: NO/NO.

## 25. Known limitations

Pixel/behavior confirmation needs owner hands (checklist §26); legacy no-`WebContentsViewCtor` fallback windows have no new shortcuts (degraded path); no toolbar Stop button by design (shortcut-only, no toolbar redesign).

## 26. Owner manual QA checklist

Zoom: fresh tab 100% → Ctrl++ up / Ctrl+- down / Ctrl+0 reset → clamp at 50/200 → Tab B independent → switch restores → restart resets → indicator readable Dark + Light → pinch works, two-finger scroll normal. Nav: Alt+Left/Right (+disabled-at-boundary no-op) → Ctrl+R / F5 → Ctrl+Shift+R keeps login → Escape stops loading spinner only → Escape in Settings/modals/inputs unchanged.

## 27. Recommended next version

**1.2.0** (with Phase N; additive UX, no migration, no contract break). Version field untouched in this phase.
