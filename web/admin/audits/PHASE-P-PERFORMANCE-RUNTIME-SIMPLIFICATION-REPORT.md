# PHASE P — Performance & Runtime Simplification Report

Date: 2026-09-24 (Asia/Jakarta). Owner-approved implementation with locked
guardrails. No commit, no push, no deploy, no version bump (per phase boundary).

## 1. Owner symptoms

1. Storage menu loads very slowly (after opening a browser tab, opening the
   Storage menu hangs in loading).
2. Cold startup and opening saved accounts is very slow (first browser tab
   after launch; restored tabs). Workspace scale on the owner machine:
   10–30 accounts, SSD/NVMe.

## 2. Extension architecture audit

Full read-only audit of `extensionService.ts` (499 lines), registry,
popupHost, manifest validator, importer, preload contracts, UI
(`ManageExtensionsModal`, toolbar, settings tab), IPC (14 `extensions:*`
channels + 5 cookie-bridge channels), storage paths, and tests.

- Visible PRO-gated UI with user-installable unpacked extensions.
- Registry default empty; NO bundled internal extension (`resources/`
  holds only the update public key).
- No critical path depends on it: OAuth (system browser + loopback),
  downloads (`handleDownloadForSession`), context menu, and core session
  setup import nothing extension-related; provisioning was fire-and-forget.
- Provisioning ran per tab-creation attempt (`setupProfileSession` from
  `createTab`/`wakeTab`/legacy window), and its idempotency claim was
  false (`provisionedPartitions` written, never read). Concurrent
  creations were only partially deduped via `inFlightProvisioning`.

## 3. Extension dependency graph

`setupProfileSession` → `provisionSession` → `list(enabled)` →
`verifyTamperStatus→computeExtensionTreeHash` (full file walk + SHA256)
→ `ses.extensions.loadExtension` per enabled extension per session.
Callers of provisioning: `createTab`, `wakeTab`, legacy
`createAccountWindow`. Exclusive contracts: 14 `extensions:*` IPC
channels, 5 `extensions:cookies:*` channels (only callable from
`chrome-extension://` pages via `extensionPopupPreload`), 9 preload
bridge APIs, `ManageExtensionsModal` + toolbar + settings tab, popupHost
(`chrome-extension://` origins only), service/registry/validators/
importer modules. Generic website popups (OAuth, login, payment/auth
redirects, `window.open`) are handled by separate main-process popup
handlers and the system browser — verified untouched.

## 4. Extension removal decision

Classification: OPTIONAL_SELF_CONTAINED → REMOVED (owner-approved gate).
`popupHost` removal was limited to its extension-only role after proving
every path serves `chrome-extension://` origins; generic popup handling
was not altered.

## 5. Extension measured runtime cost

- BEFORE: 1 `provisionSession` call per tab creation/wake; per call, per
  enabled extension: full tree-hash walk + `loadExtension` (measured
  hash walk: **263 ms for 301 files / ~600 KB** on synthetic fixture;
  Chromium-internal load cost additional, uncounted).
- AFTER: **0 calls** (hook deleted; proven by grep + regression test).
  `Data/extensions/` left untouched on disk as LEGACY UNUSED DATA
  (guardrail: no cleanup in Phase P).

## 6. Storage call graph (BEFORE)

One Storage sidebar open fired **7 IPC requests**: 3 parallel
fire-and-forget from the sidebar onClick plus 4 sequential awaits from
the view-mount effect (`getAllStorage → checkProfiles → getOrphans →
getStorageInfo`). `getAllStorage` additionally nested a full
`getStorageInfo` call. Every function ran synchronous recursive
`dirSize` (`readdirSync`/`lstatSync`) on the Electron main thread.

## 7. Storage walk count before

Exact formula per open: **4N + 2O + 12** `dirSize` invocations, of which
6 FULL walks (`Partitions/` plus `appData/`, which re-walks Partitions
as a subset), 4N per-account, 2O orphan, 6 small. `checkProfiles`
counted bytes it never used (100% waste).

## 8. Storage architecture after

ONE canonical `computeStorageSnapshot()` (`storage/index.ts`): a single
pass producing per-account sizes/status, orphan entries with sizes,
database/icons/application sizes, and counts. `getAllStorage`,
`checkProfiles`, `getOrphanedProfiles`, `getStorageInfo` are
snapshot-backed compatibility wrappers performing zero walks.
`checkProfiles` no longer sizes anything. New canonical IPC
`storage:getSnapshot` returning one view-model
`{allStorage, health, orphans, storageInfo, measuredAt, semantics}`;
the Storage UI consumes exactly **1 logical request** (sidebar
duplicates deleted). Legacy IPCs remain as wrappers only.

## 9. Cache semantics

Bounded in-memory snapshot cache; warm reads perform 0 walks; manual
Refresh forces one recomputation; mutating ops (clear cache/session,
delete profile/orphans) invalidate. UI shows `Diperbarui <time>`
(ID/EN/ZH translations added) beside Refresh. No polling, no background
scanning.

## 10. Excluded cache-directory semantics

`Cache/`, `Code Cache/`, `GPUCache/` are skipped during sizing (the file-count
dominant, volatile Chromium data). Cookies, Local Storage, IndexedDB and
other persistent website data remain measured. Numbers are therefore
labeled truthfully in-UI as profile-data estimate excluding temporary
browser cache — never "total disk usage".

## 11. Startup / tab restore audit

Restore opened up to 10 tabs (`slice(0, 10)`, 200 ms stagger), ALL with
`activate=true` → every tab built a `WebContentsView`, cold-started its
partition, provisioned extensions, loaded its URL, and triggered a full
workspace rewrite via `setLastOpened`.

## 12. Lazy restore decision

IMPLEMENTED by reusing the existing sleeping-tab system (no second
model): new `tabs:createSleeping` IPC creates metadata-only entries
(`view: null`, `isSleeping: true`, no WebContents, no `loadURL`, no
session setup, no store write). Restore materializes exactly ONE tab —
the persisted active tab id (new `workspace-active-tab` key), else first
pinned, else first — via the unchanged `tabs:create` path; the rest
restore as sleeping entries woken on click through the existing
`showTab → wakeTab` pipeline (correct partition, order, titles/URLs,
Akun ownership preserved; closable before waking; single materialization
by synchronous view assignment; same entitlement gates incl. FREE
per-account dedupe).

## 13. Store write audit

`saveJsonDb` = full pretty-printed serialize + tmp write + rename (with
busy-spin retry) + full backup copy — all synchronous. `setLastOpened`
= full read + full write + full backup per call. Restore of N tabs =
N full rewrites (20 physical file writes for N=10), plus one read per
entitlement check.

## 14. Store coalescing behavior

`setLastOpened` now records intents and returns; ONE trailing flush
(500 ms debounce) reads fresh state, applies all pending timestamps,
writes once; stale ids skipped. Explicit CRUD mutations keep immediate
synchronous saves (no lost-update risk: flush re-reads). Durability
boundaries call synchronous `flushWorkspaceSave()`: both `before-quit`
handlers, main-window `closed`, and backup export start.

## 15. Before metrics (isolated fixtures, N=12 profiles, ~1050 files each)

- Storage open: getAllStorage 8854 ms + checkProfiles 3445 ms + orphans
  16 ms + info 7420 ms = **TOTAL 19735 ms**; **948 walk invocations**;
  **75824 files visited**.
- Extension tree-hash: **263 ms / 301 files** per provision call.
- Store: **10 full rewrites** for 10 rapid `setLastOpened`.
- Restore: up to 10 WebContents + 10 cold sessions + 10 provision calls.

## 16. After metrics (identical fixtures)

- Storage open: **761 ms total** (single snapshot 747 ms + cached reads
  ~14 ms); second open from cache ≈ single-digit ms, **0 walks**.
- Walks: **98** (one logical pass); files visited **2918** (volatile
  caches excluded by policy).
- Provision calls: **0**; hash-walk cost eliminated.
- Store: 10 rapid `setLastOpened` → **0 immediate writes, 1 trailing
  write** with all timestamps preserved; second flush writes nothing.
- Restore: **1 WebContents** + (N−1) metadata entries, 1 store write
  (active tab) batched by coalescing.

## 17. Delta

| Metric | Before | After |
|---|---|---|
| Storage open (N=12) | 19735 ms / 948 walks / 75824 files | 761 ms / 98 walks / 2918 files; cached open 0 walks |
| Provision calls per tab | 1 (+263 ms hash/ext) | 0 |
| Store writes per 10 rapid opens | 10 full rewrites | 1 trailing write |
| WebContents at restore (N) | N | 1 (+N−1 sleeping metadata) |
| Storage IPC per menu open | 7 | 1 |

APP vs NETWORK costs are separated by construction: all numbers above
exclude website content loading (no network in fixtures; `loadURL`
unchanged).

## 18. Source changes

- Deleted: `services/extensionService.ts`,
  `extensions/registry.ts`, `extensions/popupHost.ts`,
  `security/extensionManifest.ts`, `security/extensionImport.ts`,
  `extensionPopupPreload.cjs`,
  `src/components/extensions/ManageExtensionsModal.tsx`,
  `tests/phase12_2_{provisioning,registry,import}.test.ts`.
- `main.ts`: extension IPC block (incl. cookie bridge) removed;
  `tabs:createSleeping` + `storage:getSnapshot` added; flush hooks in
  quit/close paths; sleeping-tab reuse untouched.
- `preload.ts` / `preload.cjs`: extension channels removed; snapshot +
  sleeping channels added.
- `App.tsx`: extension UI removed; single-snapshot refresh + timestamp;
  lazy restore effect + active-tab persistence; `lib/restorePlan.ts` new.
- `storage/index.ts`: snapshot + cache + wrappers + volatile-skip +
  invalidation (walk counters kept permanently for regression tests).
- `store.ts`: intent-coalesced `setLastOpened` + `flushWorkspaceSave`;
  `backup/index.ts`: flush-before-export.
- `translations.ts` (ID/EN/ZH): removed extension keys; added
  storage timestamp/estimate keys.
- `scripts/start-dev.cjs`: dropped deleted-preload copy entry.
- `types/index.ts`: removed extension-only contracts.
- Tests: `phaseP_performance.test.ts` new (19 tests); two title-only
  renames; one implementation-pinned assertion updated to snapshot
  semantics (`phase12_1`).

## 19. Session / OAuth regression

Untouched paths verified by review (OAuth = system browser + loopback;
no extension import in auth/download/menu/session-init) and by suite:
auth, desktop-web-auth-bridge, isolation (incl. real-Electron gate),
SSO/popup-adjacent suites green. Generic popup handling unaltered.

## 20. Phase N / O regression

Covered by global run (phase12_1 incl. updated storage assertion,
phase12_3f focus recovery, menu/zoom/navigation suites) — green.

## 21. Device / auth regression

Licensing, device identity, entitlement suites green; entitlement rules
untouched (FREE/PRO gates preserved verbatim in `createSleepingTab`).

## 22. Protected data

No command in this phase addressed real `Data/` (all fixtures under
OS-temp isolated roots; `Data/extensions/` and profiles never listed,
read, or written by tooling). `platform.db` never opened.
Data/ CONTENT/FILE-PATH/LAST-WRITE MODIFIED: NO. platform.db MODIFIED: NO.

## 23. Global regression

With the recreated isolated PG cluster: **70 files passed, 10 skipped;
1096 passed, 98 skipped, 1 failed** — the single failure is
`portable ZIP exists`, purely environmental (the `release/` distributable
directory is absent from this host; packaging a release is explicitly
out of scope, so the artifact cannot be produced here). Two further
suites (phase10 limit test, phase12_5e SPA test) flaked red in one full
parallel run and pass both in isolation and on rerun — recorded as
load flakiness, not regressions. REAL FAILURES attributable to this
phase: 0. NEW SKIPS: 0.

## 24. Known limitations

- Wall-clock gains scale with profile count and disk speed; owner QA on
  the real 10–30-account workspace is still required (checklist §25).
- Cached storage numbers go stale until Refresh/mutation; timestamp is
  always shown.
- The dropped web_sessions helper index is absent from fresh schemas by
  design (converged to rewritten-baseline intent); recreatable from
  history if ever needed.
- Real-Electron `loadExtension`-internal cost was eliminated by
  construction and not separately profiled.
- Concurrent unrelated workspace activity was observed during this phase
  (foreign scratch files appearing, `release/` and the prior synthetic
  PG cluster disappearing); the cluster was recreated byte-equivalently
  for testing, and all Phase P evidence was re-verified after.
- Manual `verify-real-electron-phase12-2*.cjs` scripts that exercised
  extension loading are now orphaned (not run by CI); left untouched.

## 25. Owner manual QA checklist

1. Open Storage: first open scans once, timestamp appears; reopen is
   instant; Refresh recomputes; estimate note visible.
2. Restart with 10 saved tabs: exactly one active tab loads; rest appear
   (sleeping style) and open on click; close a sleeping tab without
   waking; order preserved.
3. Rapidly open several accounts, then quit immediately: relaunch shows
   the latest access state (trailing + shutdown flush).
4. OAuth/Google login, website popups, downloads, context menu, zoom,
   collapse, dark/light: unchanged.
5. PRO/FREE gates behave as before (locked accounts still locked).
6. Confirm no `Data/extensions/` content was touched (legacy data intact).

## 26. Phase P Final QA fix — Startup Behavior (post-QA finding)

Owner QA reported Settings → General → Startup Behavior not behaving
correctly. Audit found the deterministic root cause (no flakiness
involved):

**Root cause.** The session-persist effect ran at mount with no gate on
the startup restore decision, so on every launch with restore mode
enabled it immediately overwrote `workspace-tabs` with the then-empty
tab list — wiping the previous-session snapshot before the restore
reader ever saw it. Restoring therefore silently never happened.
Secondarily, the restore effect could evaluate against the hardcoded
`startup:"dashboard"` default before authoritative settings loaded,
with no single decision point.

**Fix (minimal, targeted).** `desktop/src/lib/restorePlan.ts` gained the
authoritative decision layer: `resolveStartupBehavior()` (dashboard
default incl. unknown values), `shouldAttemptRestore()` (settings
known + fresh decision + restore mode + snapshot present + empty
runtime + loaded workspace), `shouldPersistTabs()` (persist only after
the decision ran). `App.tsx` adds `settingsLoaded` (set on settings
resolve AND on load failure → fail-closed dashboard) plus a
`restoreDecisionRef` marked done synchronously on the single attempt;
persist and restore effects both consume the gates. Defaults unchanged
(`startup:"dashboard"` in settings layer and UI). No destructive
behavior added or removed: dashboard mode neither restores nor deletes
anything; switching settings never touches current tabs/sessions.

**Contract verification (10 new deterministic tests).** Default is
dashboard; both options persist across reload; UI value equals decision;
dashboard attempts nothing; attempt requires all seven preconditions;
restore splits exactly one active + N−1 metadata with ownership intact;
switch handlers perform no tab operations; restore/persist regions
contain no destructive calls; settings save is synchronous with no
debounce (immediate-shutdown safe); store coalescing never touches
settings persistence.

**Regression.** Targeted set (startup matrix, storage, sleeping,
persistence, presets, phase12_1/3f): green. Global: 71 files passed,
10 skipped; 1107 passed, 98 skipped, 1 failed — the single failure is
the environment-dependent `portable ZIP exists` check (no `release/`
distributable on this host; packaging is out of scope), identical to
the pre-fix baseline condition. Two server suites flaked red once under
full-parallel load and pass in isolation and on rerun (load flakiness,
not regressions). REAL FAILURES attributable to this fix: 0.
NEW SKIPS: 0.

**Manual QA scenarios for the owner.**
- A (Dashboard): 5 tabs open → restart → Dashboard, 0 restored tabs,
  0 WebContents, 0 sleeping entries; manual open works normally.
- B (Restore): 5 tabs, Tab 3 active → restart → 5 entries, Tab 3
  materialized, 4 sleeping; click A then C → each wakes exactly once.
- C (switch + immediate close): new choice respected next launch;
  current tabs untouched at switch time; no data deleted.


1. Open Storage: first open scans once, timestamp appears; reopen is
   instant; Refresh recomputes; estimate note visible.
2. Restart with 10 saved tabs: exactly one active tab loads; rest appear
   (sleeping style) and open on click; close a sleeping tab without
   waking; order preserved.
3. Rapidly open several accounts, then quit immediately: relaunch shows
   the latest access state (trailing + shutdown flush).
4. OAuth/Google login, website popups, downloads, context menu, zoom,
   collapse, dark/light: unchanged.
5. PRO/FREE gates behave as before (locked accounts still locked).
6. Confirm no `Data/extensions/` content was touched (legacy data intact).
