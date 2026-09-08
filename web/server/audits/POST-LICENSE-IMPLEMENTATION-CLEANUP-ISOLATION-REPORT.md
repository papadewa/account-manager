# Post-License Implementation Cleanup & Test Isolation Report

**Date:** 2026-09-07  
**Scope:** cleanup of confirmed test residue and prevention of future writes to protected runtime storage  
**Status:** COMPLETE  
**Production license migration:** NOT EXECUTED

## 1. Executive summary

The 33 entries attributed to the earlier regression run and the repository-root
`test_license_phase9.sqlite` file were removed after their provenance and exact
paths were verified. No unknown or pre-existing user/runtime item was deleted.

Vitest now creates a unique run directory below the operating-system temporary
directory, creates a distinct suite workspace below it, passes explicit Desktop
and server database paths, and removes the complete run directory in global
teardown. Desktop and server path resolvers fail before opening or creating a
protected runtime path in test mode.

After cleanup, the targeted license suite and the full regression suite did not
change any root `Data/` file, content, or recorded metadata. `platform.db` also
remained byte- and metadata-identical. Public preview and build verification
passed. No PostgreSQL/Supabase or production license migration was run.

## 2. Exact root cause of Data/ modification

The dependency chain was:

```text
Vitest suite
  -> Desktop store/extension helper
  -> desktop/electron/portable.ts
  -> no explicit test data override
  -> development fallback <project>/Data
  -> fixture/profile/staging/database write
```

The server-side equivalent risk was:

```text
test calling the default SQLite resolver
  -> web/server/src/database/db.ts
  -> no test-only fail-safe
  -> web/server/database/platform.db
```

Most server tests already supplied `:memory:` explicitly, so the second chain
did not modify `platform.db`; it nevertheless lacked the required defensive
guard. Two Phase 9 tests separately constructed SQLite paths from
`process.cwd()`, which placed their generated files at repository root.

## 3. Files/test harnesses responsible

- `tests/persistence_resilience.test.ts`: backup/corruption recovery fixtures
  and `prof_sync_*` profile creation through the Desktop store.
- `tests/phase12_2_isolation.test.ts`: `test_unique_*` profile creation through
  the Desktop store and a direct assumption about root `Data/`.
- Phase 12.2 extension import/provisioning/registry tests: staging fixtures
  through portable extension path helpers.
- `tests/license.test.ts`: `test_license_phase9.sqlite` at repository root.
- `tests/phase9.test.ts`: the same unsafe repository-root path pattern for its
  Phase 9 SQLite fixture (it happened to clean up successfully).
- `tests/run-real-electron-isolation.cjs`: generated its result JSON inside the
  repository when invoked by Vitest.
- `tests/setup.ts` and `vitest.config.ts`: previously provided no global storage
  isolation lifecycle.

## 4. Artifacts found

Exactly 33 entries were verified:

- 3 synthetic corrupted database files:
  - `Data/database/workspace-db.json.corrupted.1788768109811`
  - `Data/database/workspace-db.json.corrupted.1788768169132`
  - `Data/database/workspace-db.json.corrupted.1788768528060`
- 3 staging directories, each containing 5 known extension fixture files
  (`background.js`, `content.js`, `manifest.json`, `popup.html`, `popup.js`):
  - `Data/extensions/staging/stage_3704cadda505dbb5`
  - `Data/extensions/staging/stage_49ea54129dacb231`
  - `Data/extensions/staging/stage_6c0e8d42ebee036b`
- 3 empty `prof_sync_*` profile directories from the same recorded runs.
- 9 empty `test_unique_*` profile directories from the same recorded runs.
- Repository-root `test_license_phase9.sqlite` (307,200 bytes).

The three staging directories count as 18 entries including their children;
combined with the other 15 entries, the verified total is 33.

## 5. Artifact classification

### Confirmed test artifacts

All 33 exact entries above and repository-root `test_license_phase9.sqlite`.
Their names, contents, creation times, and generating test code matched the
three recorded legacy regression runs.

### Pre-existing user/runtime data retained

- `Data/database/workspace-db.json`
- `Data/database/workspace-db.backup.json`
- `Data/settings/device_id.txt`
- `Data/settings/settings.json`
- all other browser profiles, settings, caches, and runtime directories

These were not deleted or rewritten during cleanup.

### Unknown items retained

Older entries with names that can resemble generated profile/staging names but
were not part of the verified 33-entry set were treated as UNKNOWN and retained.
Name similarity alone was not considered deletion authority.

## 6. Cleanup performed

The 18 exact top-level targets representing all 33 entries were resolved to
absolute paths and verified to be children of root `Data/` before deletion.
The exact repository-root SQLite fixture path was independently validated before
deletion. Post-cleanup checks found none of those targets and no
`test_license_phase9.sqlite`.

Twenty empty OS-temporary run directories created while refining teardown were
also removed after confirming their prefix, resolved location under OS temp,
and emptiness. No runtime/user data was involved.

## 7. Isolation changes

- `tests/globalSetup.ts` creates one unique OS-temporary root for each Vitest run
  and removes it only after all suites/workers finish.
- `tests/setup.ts` creates an explicit unique suite workspace inside that run
  root and exports separate Desktop data and server SQLite paths.
- `PORTABLE_EXECUTABLE_DIR` is also isolated for test subprocess inheritance.
- Phase 9 SQLite fixtures now live inside the explicit suite workspace.
- the Electron isolation result JSON now lives inside the temporary workspace
  when run from Vitest.
- the persistence recovery test explicitly creates its isolated database
  directory instead of depending on an existing production directory.

Production/default runtime behavior is unchanged outside test mode.

## 8. Guard/fail-safe changes

`desktop/electron/portable.ts` now requires an absolute
`ACCOUNT_MANAGER_TEST_DATA_ROOT` in test mode and rejects root `Data/` or any
descendant before a write helper can resolve there.

`web/server/src/database/db.ts` now requires an absolute
`ACCOUNT_MANAGER_TEST_PLATFORM_DB_PATH` for its test-mode default. Both the
default and custom-path entry points reject real `platform.db` and root `Data/`
descendants before directory creation or SQLite open. `:memory:` remains allowed.

`tests/test_isolation_guard.test.ts` verifies both successful isolated
resolution and rejection of all protected paths. Result: **4/4 PASS**.

## 9. Targeted test results

Final isolated command covered encrypted recovery, Phase 9 licensing, device
enforcement, inventory/batch, portal claim, commerce/TokoTelegram, operational
backup/restore, and hardened Desktop device/offline licensing.

**Result: 9 files PASS, 161 tests PASS.**

Covered outcomes include encryption, hash verification, Reveal and rate limits,
legacy hash-only behavior, claim, activation, device enforcement, entitlement,
batch generation, TokoTelegram flow, and backup semantics.

## 10. Global regression results

Final regression was executed outside the restricted sandbox so the real
Electron GPU/session gate could run normally.

**Result: 57 files PASS, 10 skipped; 794 tests PASS, 90 skipped.**

The increase from the earlier 56/790 baseline is the new isolation guard file
and its four tests. Skipped tests are the repository's configured external/live
integration gates, not new failures.

Real Electron isolation: **22/22 PASS**. The earlier sandbox-only attempt failed
with GPU process `ERR_FAILED`; the identical harness passed outside the sandbox,
classifying that attempt as an environment restriction rather than a product
failure.

## 11. Public runtime regression

`npm run public:dev` started:

- site: `http://127.0.0.1:4173`
- isolated in-memory preview API: `http://127.0.0.1:4000`

HTTP 200 was verified for `/`, `/features`, `/pricing`, `/download`, `/health`,
`/api/v1/public/plans`, `/api/v1/public/releases/latest`, and
`/api/v1/public/language`.

Browser rendering verified:

- Home: FREE price (`Rp0`) and limits render.
- Features: page content renders.
- Pricing: all prices render and all three TokoTelegram purchase links are live.
- Download: the release link and minimum/optimal system requirements render.
- Localization: initial English rendered; manual switch to Indonesian updated
  the complete UI. Automated tests verify trusted-country selection, safe
  fallback, ID/EN resource parity, and manual preference priority.

One development-only Vite HMR WebSocket warning was observed in the Codex in-app
browser transport; page/API rendering and navigation were unaffected. No
product/runtime exception or broken UI state was observed.

`npm run public:build`: **PASS**.  
`npm run server:typecheck`: **PASS**.  
Electron TypeScript: **PASS**.

## 12. Data/ before/after verification

Post-cleanup baseline:

- child entries: `5831`
- metadata manifest SHA-256:
  `f218ae3fa62009e95c45a6373847023774addd63ee3abdaf6d589d9f04cd7f5a`
- root last-write UTC: `2026-09-06T18:42:15.8010390Z`

The manifest includes every root/descendant path, entry type, length, creation
timestamp, and last-write timestamp. It was identical after the isolation guard,
the targeted license run, the full regression run, public verification, builds,
and the final targeted rerun. No active Account Manager Node/Electron test
process remained, and no `account-manager-vitest-*` directory remained.

`platform.db` final verification:

- size: `290816` bytes
- last-write UTC: `2026-09-05T03:31:00.4200787Z`
- SHA-256:
  `324b1152207022f457f0a7c5f70344f851e2c820e9bea57e5305e2c458fdddc0`

These values match the recorded pre-phase baseline exactly.

## 13. Remaining limitations

- Exact restoration of every historical pre-contamination `Data/` creation and
  last-write timestamp is **UNVERIFIABLE** because the earlier baseline did not
  retain a complete per-entry timestamp manifest. No timestamp was fabricated.
- Similar-looking older entries without proven provenance remain intentionally
  untouched.
- The Codex in-app browser can report a development HMR WebSocket warning even
  while HTTP/API/render behavior is healthy.
- Existing legacy hash-only license credentials remain non-recoverable by design.

## 14. Production migration readiness

The repository is ready for a separately authorized, controlled production
license credential migration: isolation is enforced, cleanup is complete, and
license/global/public regressions pass without touching protected local state.

This report does **not** authorize or execute that migration. Production secret
provisioning, PostgreSQL/Supabase transformation, validation, and rollback gates
remain explicit operator-controlled steps in the existing runbook.
