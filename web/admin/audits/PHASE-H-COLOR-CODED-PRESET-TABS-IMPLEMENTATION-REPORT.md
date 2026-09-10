# PHASE H — COLOR-CODED PRESET TABS — IMPLEMENTATION REPORT

- **Date:** 2026-09-09 (UTC) · **Phase:** H (desktop-only) · **Status:** COMPLETE
- No commit/push/deploy. No version bump. No production action.

## 1. Executive summary

Color-coded preset tabs implemented per locked decisions: token storage, deterministic defaults, snapshot metadata, dot accent + tooltip, close-by-`presetId` menu + IPC. No data migration; legacy presets safe. Full suite **62 files, 856 passed, 0 failed** (837 baseline + 19 new). Scans clean, protected data untouched.

## 2. Files changed

| File | Change |
|---|---|
| `shared/presetColor.ts` | **New.** Token type, 8-token palette + styles, FNV-1a deterministic default, allowlist validation, effective resolver |
| `desktop/electron/presetTabs.ts` | **New.** Pure helpers: `assertPresetId`, `assertPresetColor`, `buildPresetSnapshot`, `matchPresetTabIds` |
| `desktop/electron/store.ts` | `Preset.color?`, create/update allowlist validation, `getPresetEffectiveColor` export |
| `desktop/electron/main.ts` | `TabState` snapshot fields, `createTab(..., presetOrigin?)`, `preset:open` snapshot, `closeTabsByPreset` + `tabs:closeByPreset` IPC, color-aware preset IPC |
| `desktop/electron/preload.ts`, `preload.cjs` | `presetCreate(name,items,color?)`, `tabsCloseByPreset` (placed by convention) |
| `desktop/src/types/index.ts` | `Preset.color?`, re-export token type, typed preset IPC |
| `desktop/src/App.tsx` | Color state + picker (radiogroup, 8 swatches), save paths, tab dot + `title` tooltip, conditional menu item, preset-card dot |
| `desktop/src/lib/storage-fallback.ts` | Web-fallback create/update accept color |
| `desktop/src/lib/translations.ts` | `closePresetTabs` ID/EN/ZH |
| `tests/preset-color.test.ts` | **New.** 19 tests (18 required + UI source contract) |

NOT changed: web/admin, web/public, web/server, licensing/pricing/devices, OAuth, version files, migrations.

## 3. Reconfirmation

Preset model (`store.ts:44`, `types/index.ts:36`), CRUD validation, `preset:open` (`main.ts:2183`) → `createTab` (`:774`) → `tabs` map → renderer bar/menu/close — all as audited; no drift.

## 4. Token contract

`PresetColorToken` in `shared/presetColor.ts` — single definition compiled into both Electron-main and renderer toolchains (both already include root `shared/`); renderer re-exports it. No duplicate contracts.

## 5. Palette mapping

One `PRESET_COLOR_STYLES` map (muted jewel tones, dark-gold compatible). Renderers map through it; raw tokens never reach CSS (source-asserted).

## 6. Deterministic default algorithm

- New preset (no id yet): `PRESET_COLOR_TOKENS[presets.length % 8]` — stable for the same workspace state.
- Legacy/effective resolution: `defaultPresetColorFor(id)` = FNV-1a(id) mod 8 — stable per id, no randomness, no I/O.
- No write-on-read: resolution happens at use sites (`getPresetEffectiveColor`, snapshot build, UI).

## 7. Create/Edit UI

Eight swatches with dot fill, selected ring + check, `radiogroup` + keyboard support, dark-gold styling. Create defaults per §6; edit preselects stored token or legacy effective default. Save validates token client-side before IPC.

## 8. Persistence validation

IPC `preset:create/update` strict-allowlist (throw on invalid, consistent with existing guards); store re-validates; whole-patch rejection leaves disk unchanged (tested). Coercion-on-read via resolver for hand-edited records.

## 9. Legacy compatibility — PASS

`{id,name,items}` records load, list, open, and render; `color` undefined; effective default resolves everywhere. No migration, no rewrite, no crash (tested).

## 10–11. Runtime metadata + open flow

`TabState.presetId/presetName/presetColor?`; `preset:open` builds one snapshot and passes it to every `createTab` call. Manual `tabs:create` passes none. Session-restore path re-creates via `tabsCreate` → correctly snapshot-free (restart clears origin, consistent).

## 12. Snapshot semantics — PASS (tested)

Emerald open → recolor rose → old tabs emerald, new tabs rose; rename Work→Work 2 likewise. No live subscription exists.

## 13. Visual design

8px dot before favicon + `title="Preset: <name>"` on pill and dot; card-level dot on preset cards. No height change, no label occlusion, active-state styling untouched, sleeping/pinned states compose.

## 14. Manual tabs — PASS

No `presetId` → no dot, no tooltip, no menu item (helper returns null; source-asserted).

## 15. Tooltip

React `title` attribute (auto-escaped), snapshot name with preset-record fallback then id; long names truncate via pill CSS; deleted presets keep last-known name.

## 16–18. Menu + IPC + authority — PASS

Menu item renders only when `tab.presetId` exists, dispatches `tabsCloseByPreset(tab.presetId)`; IPC validates `pst_[A-Za-z0-9_]{1,64}`; `closeTabsByPreset` closes `matchPresetTabIds` results via existing `closeTab` (active fallback preserved); returns `{success, closedCount}`. Minimal exposure: one invoke, no state mutation API.

## 19. Active-tab fallback — PASS (preserved)

Unchanged `closeTab` selection logic; matching test proves active id included in close set; existing desktop suites cover close behavior.

## 20–24. Edge cases — PASS (tested)

Duplicate names independent; same colors independent; deleted-preset tabs matchable + tooltip safe; rename snapshot; multi-open shares id (intended).

## 25–26. Entitlement/tab-limit — UNCHANGED

No new gates; capacity checks untouched; `createPreset` maxPresets + FREE 1-tab dedup paths byte-identical. Covered by existing entitlement/preset suites (38/38 in targeted files) + new combined test.

## 27. Persistence safety — PASS

Writes limited to preset records; isolated test storage with snapshot/restore (existing pattern); no profile/session/group/settings writes.

## 28–29. IPC/UI security — PASS

Validated inputs, minimal surface, `contextIsolation` intact; tooltip/menu React-escaped; allowlist-mapped CSS; translations static strings.

## 30–32. Tests / visual limits

19/19 new tests. Visual: no pixel harness in repo → source-contract assertions + logic verification; limitation documented (owner eyeball recommended before release).

## 33–35. Build / regression / baselines

Renderer + electron typechecks clean; `npm run build` clean; desktop targeted 38/38; global 856/0; admin/public baselines untouched (no web changes; related suites green in full run).

## 36. Scans / data / version

Secret scan: 17 pre-existing findings only, none in Phase H files, zero secret matches/keys. `Data/` + `platform.db` untouched (not in diff). Version files untouched; candidate stays 1.1.0.

## 37. Limitations

Pixel-level visual QA outstanding; `createTab` window-level flows (snapshot attach, close fallback under live Chromium) covered by code path + helpers, not headless tests; pg N/A (desktop-local feature).

## 38. Ready for Phase I — YES
