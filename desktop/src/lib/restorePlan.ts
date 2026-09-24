/**
 * Phase P lazy restore plan (pure, UI-framework free for unit testing).
 *
 * Given persisted tab metadata, decide which single entry materializes
 * immediately (the persisted active tab, else first pinned, else first)
 * while the rest restore as sleeping metadata woken on click through the
 * existing sleeping-tab pipeline (view = null, wakeTab on showTab).
 */
export interface SavedTabMeta {
  id: string;
  accountId: string;
  groupId: string;
  pinned?: boolean;
  url?: string;
  title?: string;
}

export interface RestorePlan {
  active: SavedTabMeta | undefined;
  rest: SavedTabMeta[];
}

export const MAX_RESTORED_TABS = 10;

export type StartupBehavior = "dashboard" | "restore";

/**
 * Phase P QA fix: single authoritative startup decision.
 * - "dashboard" (default, incl. unknown values): no runtime restoration.
 * - "restoreTabs" / "restoreTabsNoLaunch": lazy restore plan applies
 *   (NoLaunch additionally suppresses launching; decided downstream).
 */
export function resolveStartupBehavior(startup: unknown): StartupBehavior {
  return startup === "restoreTabs" || startup === "restoreTabsNoLaunch" ? "restore" : "dashboard";
}

export interface RestoreAttemptInput {
  settingsLoaded: boolean;
  decisionDone: boolean;
  restoreTabs: boolean;
  startup: unknown;
  savedCount: number;
  runtimeTabCount: number;
  groupsCount: number;
  accountsCount: number;
}

/**
 * Pure startup-restore decision table (unit-tested, cases 1–11, 13).
 * Attempt ONLY when settings are known, no decision was made yet this
 * launch, the mode is restore, a snapshot exists, runtime is empty, and
 * workspace data is loaded. Never time-based, never duplicated.
 */
export function shouldAttemptRestore(input: RestoreAttemptInput): boolean {
  if (!input.settingsLoaded) return false;
  if (input.decisionDone) return false;
  if (!input.restoreTabs) return false;
  if (resolveStartupBehavior(input.startup) !== "restore") return false;
  if (input.savedCount <= 0) return false;
  if (input.runtimeTabCount !== 0) return false;
  if (input.groupsCount === 0 || input.accountsCount === 0) return false;
  return true;
}

export interface PersistGuardInput {
  restoreTabs: boolean;
  settingsLoaded: boolean;
  decisionDone: boolean;
}

/**
 * Session snapshot may only be overwritten after the startup decision ran.
 * This prevents the mount-time empty tab list from wiping the persisted
 * snapshot before the restore reader sees it.
 */
export function shouldPersistTabs(input: PersistGuardInput): boolean {
  if (!input.restoreTabs) return false;
  if (!input.settingsLoaded) return false;
  if (!input.decisionDone) return false;
  return true;
}

export function pickRestorePlan(
  saved: SavedTabMeta[],
  savedActiveId: string | null | undefined,
  max: number = MAX_RESTORED_TABS,
): RestorePlan {
  const toRestore = [...saved].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)).slice(0, max);
  if (toRestore.length === 0) return { active: undefined, rest: [] };
  const active =
    toRestore.find((s) => s.id === savedActiveId) ||
    toRestore.find((s) => s.pinned) ||
    toRestore[0];
  return { active, rest: toRestore.filter((s) => s !== active) };
}
