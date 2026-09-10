# PHASE N — DESKTOP UX PRODUCTIVITY PASS REPORT
## Compact Header + Native Browser Context Menu

- **Date:** 2026-09-10 (UTC) · **Phase:** N (desktop-only, post-v1.1.0) · **Status:** COMPLETE (code + QA; owner visual recheck pending)
- Phase M is CLOSED and untouched. No commit/push/deploy. No version bump (stays 1.1.0 during QA).

## 1. Architecture audit

- Window: frameless custom titlebar (`titleBarStyle: "hidden"` + `titleBarOverlay` height 36, accent symbols); `.drag-window` = drag region, `.no-drag` = interactive; `pr-[140px]` reserves native Windows-control space. Established pattern reused as-is.
- Rendering: one `WebContentsView` per tab (main process), sandboxed, account-partitioned (`persist:account_*`), tab preload; no `webview` tag. Context-menu surface: per-tab `webContents 'context-menu'` event — previously unhandled. Native `Menu` API already imported in main.
- Old header: 56px bar with sidebar-collapse button + static "Workspace" label, global search input (no keyboard shortcut; filters sidebar/dashboard via shared `search` state), right utilities (update widget+panel, help, settings, user dropdown+panel, "N tabs open").
- Tab creation pipeline: `createTab(account, group, bounds?, initialUrl?, activate?, presetOrigin?)` with locked-account + FREE 1-tab/account enforcement; `duplicateTab` same-account pattern; `validateUrl` allows http/https only (localhost tolerated); downloads flow through `will-download` → native Save As with safe names + remembered dir.

## 2. Files changed

| File | Change |
|---|---|
| `desktop/src/App.tsx` | Titlebar utility zone (tab count, update widget, help, settings, profile); 56px header bar deleted; Workspace control moved to sidebar; search input removed |
| `desktop/electron/main.ts` | `clipboard` import; per-tab native `context-menu` handler in `wireTabEvents`; `openLinkInSameAccount` helper reusing `createTab` |
| `tests/phase-n-desktop-ux.test.ts` | **New.** 23 targeted tests |

NOT changed: `web/admin/`, `web/public/`, `web/server/`, migrations, licensing/commerce/devices, User Management, Bug Reporter backend, release infra, pricing, tab/session/preset architectures, FREE/PRO rules, popup auth.

## 3. Compact Header implementation

56px bar removed entirely (~11.9 KB JSX deleted, no blank gap — body flex reclaims the height). Titlebar (36px) now carries identity + utilities; sidebar carries Workspace.

## 4. Workspace relocation

Collapse button + "Workspace / Groups & Accounts" block moved below the sidebar brand identity, above group navigation; same toggle handler/titles (single `setCollapsedSidebar` call site); icon-only when the sidebar is collapsed so it stays reachable. No new terminology (no Client/Environment/Browser Profile).

## 5. Titlebar utilities

Tab count (compacted "N tabs" with full-text tooltip), update button + full update panel, help, settings, profile button + user dropdown (or Google login when signed out) — all existing handlers/state/panels reused, resized to 28px controls with `top-9` panel offsets. Focus-mode titlebar blocks untouched.

## 6. Responsive behavior

Priority enforced by breakpoints: identity + profile always visible; tab count md+; update/help sm+; login label md+; plan badge lg+; GROUP•ACCOUNT•ISOLATED SESSION text xl-only (may-hide tier). Window-control reserve `pr-[140px]` preserved at all widths.

## 7. Search removal

Visible input deleted; no placeholder, spacing, or layout residue; no keyboard shortcut existed (verified: global handler only has F5/Ctrl+R/F11/Esc/zoom; Ctrl+F routes to page find). `search` state + filter logic retained for other surfaces (dashboard results render only when non-empty, so inert).

## 8. Titlebar drag-region safety

Utility zone wrapped in `no-drag`; dropdown panels inherit it; all buttons keyboard-focusable with titles/aria-labels; no inline handlers. Window controls never overlapped (reserve kept).

## 9. Native Context Menu architecture

Main-process `wc.on('context-menu')` per tab view using Electron `params` + `Menu.buildFromTemplate().popup()` — no HTML fake menu, no page injection, no website cooperation needed. Menu is built per-popup and discarded (no registry, no orphans).

## 10. Page menu

Back / Forward / Reload with live `canGoBack`/`canGoForward` enablement from tab state; Inspect only when `isDev` (existing DevTools-off-in-prod policy).

## 11. Link menu

Open Link in New Tab, Copy Link Address, Open Link Externally (consistent with the existing menu-bar action). Link/image gates require `^https?:`.

## 12. Image menu

Open Image in New Tab, Save Image As... (via `downloadURL` → established Save As pipeline: safe names, remembered dir, cancel/failure paths), Copy Image Address, Copy Image (native `copyImageAt`). No Lens.

## 13. Editable menu

Cut/Copy/Paste/Select All gated by `editFlags`, plus Undo/Redo — standard browser behavior, no site interference beyond native editing.

## 14. Selected-text menu

Copy (+ Select All) for non-editable selections; nothing sent anywhere.

## 15. Same-Akun new-tab behavior

`openLinkInSameAccount` resolves account/group from the originating tab's state and calls the shared `createTab(acc, grp, undefined, url)` — same partition, metadata, lifecycle, preset semantics (no origin = manual tab, correct).

## 16. FREE/PRO entitlement compliance

No bypass path: menu goes only through `createTab`, whose locked-account throw and FREE existing-tab fallback apply; no parallel `WebContentsView`/`BrowserWindow` creation in the helper.

## 17. Save Image behavior

Native Save As dialog (user path respected), cancel/failure handled in the existing `done`-state branches, no silent writes, no credential exposure (URL never logged with errors — generic message only).

## 18. URL/protocol safety

`^https?:` gate at menu build + `validateUrl` (http/https-only, hostname rules) inside creation; `javascript:`/`file:`/`data:`/`vbscript:` rejected; Open Externally reuses the validated `browser:openExternal` policy.

## 19. Context menu privacy/security

Label inventory audited: zero cookie/session/token/credential/path actions; clipboard carries only user-visible URLs/text; no storage/license/profile access. preventDefault sites still get the menu (Chromium-level event — verified by architecture, no counter-script injected).

## 20. Targeted tests

`tests/phase-n-desktop-ux.test.ts`: 23/23 pass (header 10 + menu 13, incl. `validateUrl` unit checks for unsafe protocols).

## 21. Regression

Relevant suites 135/135 (preset-color, collapse, bug-reporter ×2, SSO, web-auth, desktop bridge). Full global: **69 files, 1037 passed, 106 skipped, 0 failed, 0 new skips** (baseline 1005 + 9 SSO + 23 N). Renderer + electron typechecks clean. No existing test weakened.

## 22. Protected data

Tests use source-contract + pure-unit only (no disk writes). Data/: NO on all checks. platform.db: NO/NO (never opened).

## 23. Known limitations

- Pixel-level confirmation needs owner eyeball (checklist §25); headless sandbox has no display server.
- Fallback separate-window path (no-WebContentsViewCtor) has no context menu (degraded legacy path only).
- `search` state retained (inert when empty) rather than a wider filter-architecture removal — deliberate minimal diff.
- Dashboard "tabs open"/"ALL WORKSPACES" wording untouched (separate surfaces, out of scope).

## 24. Recommended next version

**1.2.0** (new user-facing features, fully backward-compatible: no migration, no contract break, no settings change).

## 25. Owner visual QA readiness — YES (initial pass; fix pass below adds Dark/Light)

---

# PHASE N — VISUAL QA FIX PASS
# DARK / LIGHT APPEARANCE

- **Date:** 2026-09-10 (UTC) · **Status:** COMPLETE (code + automated QA; owner visual inspection pending) · **Version:** 1.1.0 (unchanged)
- Original issue: Settings → General → Appearance offered Dark/System, but selecting System produced no visible change.

## A. Theme architecture audit (root cause)

`appSettings.appearance` was stored + persisted but never applied: colors were static Tailwind values, with no theme context, no dataset/class switch, and no Electron `nativeTheme` usage anywhere. "System" did nothing because nothing did anything. Renderer receives no system theme info; none was needed for the owner-locked Dark/Light policy.

## B. System removal

Settings → General → Appearance now shows [ Dark ] [ Light ] (same card structure). `themeSystem` key replaced by `themeLight` in id/en/zh; settings union is `"dark" | "light"` (main defaults + validator; legacy `"system"` values safely resolve to Dark at render).

## C. Token architecture

Centralized CSS triplets in `index.css` (`:root` = dark, `[data-theme="light"]` = overrides), consumed via Tailwind `rgb(var(--t-*) / <alpha-value>)` so every opacity modifier keeps working (build-verified in compiled CSS). `sidebar`/`border` tokens stay fixed (gold-ink text + gold-tinted borders identical both themes); new `chrome` token drives titlebar/sidebar backgrounds; `shadow-card` uses a theme shadow variable. No per-component theme branching.

## D–E. Dark preserved / Light implemented

Dark triplets are byte-identical to the pre-fix palette (test-asserted). Light is warm ivory (`#FAF7F0` bg, white surfaces, cream elevations, dark-brown text) with deepened antique-gold/semantic tokens so text contrast holds; gold gradients, glows, batik, and bronze `accent-2` unchanged in both themes.

## F–G. Coverage

All token-driven surfaces switch automatically (titlebar, sidebar, Workspace, groups, akun, presets, tab bar, toolbars, modals incl. Settings + Bug Reporter, menus, inputs, scrollbars, states). Native overlay strip follows via `theme:updateOverlay` IPC (gold symbols kept). Settings General verified by contract; no stranded dark bands by construction.

## H–I. Persistence + startup

Existing `appSettings`/Electron store (whitelisted `appearance`, default Dark). First paint reads a `localStorage` mirror synchronously (same pattern as language/startup prefs), so saved Light applies before async settings load — no Dark flash. Select → immediate apply → survives Settings close + restart, both directions.

## J. External isolation

Theme touches only the renderer document dataset + native overlay strip. No CSS/script injected into `WebContentsView` pages, no `prefers-color-scheme` interference, no session change (test-asserted over tab creation paths and tab preload).

## K–M. Regressions

Native context menu: untouched code path, OS-drawn (no recolor attempted), all items operational in both themes. Compact Header + collapse + chevron + utility zone: intact (existing suites green). FREE/PRO, tabs, presets, SSO, popup auth: green.

## N. Contrast

Computed from shipped CSS (test-enforced): light primary ≥7:1, secondary/accent/warning/success/danger ≥4.5:1 on their surfaces; muted ≥4:1. No gold-on-pale, gray-on-white, or white-on-white pairs.

## Tests / regression / data

`tests/phase-n-theme.test.ts`: 9/9 (16 required items). Full global: **70 files, 1046 passed, 106 skipped, 0 failed, 0 new skips**. Renderer + electron typechecks + production build clean. Data/: NO on all checks. platform.db: NO/NO.

## Known limitations

Pixel eyeball still required (checklist below); legacy no-`WebContentsViewCtor` fallback path has no theme-dependent code (degraded path only); `GroupSidebar.tsx` is dead code, left untouched.

## Owner visual QA checklist

(1) Settings → General → Appearance shows Dark + Light, no System. (2) Light: ivory surfaces, readable text everywhere (sidebar, groups, akun, presets, tabs, toolbar, status, modals, Settings cards, Bug Reporter). (3) Gold identity present in both. (4) Switch applies instantly; survives restart both ways. (5) Dark looks unchanged. (6) Websites in tabs keep their own appearance. (7) Collapse/menu/header behavior identical in both themes.

Checklist: (A) wide/medium/narrow widths — identity, profile, Windows controls always reachable; info text hides on narrow; (B) update/help/settings/profile clickable (no window-drag); dropdowns open below the bar; (C) sidebar shows Workspace block; collapse/expand works incl. collapsed-icon mode; (D) no search box, no gap; browser area taller; (E) collapse ⌃/⌄ + Close Tab order/behavior unchanged; (F) right-click page/link/image/selected-text/editable shows the documented menus; (G) link/image new tabs open under the SAME account; (H) FREE second-tab via menu falls back to existing tab (no bypass); (I) production build shows no Inspect item.
