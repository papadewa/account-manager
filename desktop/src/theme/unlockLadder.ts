/**
 * One winstreak ladder for every cosmetic unlock.
 *
 * Accent skins and theme identities are not separate systems: they are entries
 * of the same ranked list, and one predicate decides whether an entry is
 * unlocked. The tier only changes the price of a rank — FREE pays 7 streak days
 * per rank, PRO pays 3, LIFETIME pays nothing. Keeping the rule here means the
 * picker, the sidebar badge and the skin applier can never disagree.
 *
 * Unlocks earned with a winstreak are remembered on the device, so a PRO → FREE
 * downgrade never re-locks an accent or identity the user already opened.
 */
import { STUDIO_SKINS, type StudioSkin } from "../../../shared/studioSkins";
import { DEFAULT_THEME_ID, THEMES, findTheme, type ThemeDefinition } from "./themes";
import { themeUnlockRank } from "./themeUnlocks";

export type UnlockTier = "FREE" | "PRO" | "LIFETIME";

/** Streak days each ladder rank costs on the paid-by-streak tiers. */
export const UNLOCK_STEP_DAYS: Readonly<Record<Exclude<UnlockTier, "LIFETIME">, number>> = {
  FREE: 7,
  PRO: 3,
};

/** Streak days between two unlocks on this tier; LIFETIME costs none. */
export function unlockStepDays(tier: UnlockTier): number {
  return tier === "LIFETIME" ? 0 : UNLOCK_STEP_DAYS[tier] ?? UNLOCK_STEP_DAYS.FREE;
}

export type Unlockable =
  | { kind: "skin"; skin: StudioSkin }
  | { kind: "theme"; theme: ThemeDefinition };

/** Fixed position of the entry on the ladder; the tier prices it. */
export function unlockRankOf(item: Unlockable): number {
  return item.kind === "skin" ? item.skin.unlockRank : themeUnlockRank(item.theme.id);
}

/** Winstreak days needed before the entry can be selected on this tier. */
export function unlockDaysOf(item: Unlockable, tier: UnlockTier): number {
  return unlockStepDays(tier) * unlockRankOf(item);
}

/** Streak days that count for unlocks; an unreadable streak counts as 0. */
export function streakCount(streakDays: number | null | undefined): number {
  return Math.max(0, Number(streakDays) || 0);
}

/** The one lock rule: the streak must reach the entry's price on this tier. */
export function isUnlockedByRule(
  item: Unlockable,
  tier: UnlockTier,
  streakDays: number | null | undefined
): boolean {
  if (tier === "LIFETIME") return true;
  return streakCount(streakDays) >= unlockDaysOf(item, tier);
}

/** Stable storage identity for an entry. */
export function unlockKeyOf(item: Unlockable): string {
  return item.kind === "skin" ? `skin:${item.skin.id}` : `theme:${item.theme.id}`;
}

/** Ranks first, so skins and themes open in lockstep. */
const byUnlockRank = (a: Unlockable, b: Unlockable): number => {
  const ranks = unlockRankOf(a) - unlockRankOf(b);
  if (ranks !== 0) return ranks;
  return a.kind === b.kind ? 0 : a.kind === "skin" ? -1 : 1;
};

/** Every unlockable, ordered by the rank that opens it. */
export const UNLOCKABLES: readonly Unlockable[] = [
  ...STUDIO_SKINS.map((skin): Unlockable => ({ kind: "skin", skin })),
  ...THEMES.map((theme): Unlockable => ({ kind: "theme", theme })),
].sort(byUnlockRank);

const UNLOCK_STORAGE_KEY = "studio_unlocks";
/** Fired when a new entry is persisted, so open views can refresh their count. */
export const UNLOCK_CHANGE_EVENT = "studio:unlocks-changed";

let cachedKeys: Set<string> | null = null;

function deviceStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Entries already earned with a winstreak on this device. */
export function readUnlockedKeys(): ReadonlySet<string> {
  if (cachedKeys) return cachedKeys;
  const keys = new Set<string>();
  try {
    const raw = deviceStorage()?.getItem(UNLOCK_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list)) {
      list.forEach((key) => {
        if (typeof key === "string") keys.add(key);
      });
    }
  } catch {}
  cachedKeys = keys;
  return keys;
}

/**
 * Persists every entry this tier/streak opens. Called wherever the streak is
 * read, so a later downgrade still finds the entry unlocked.
 */
export function rememberUnlocked(
  tier: UnlockTier,
  streakDays: number | null | undefined
): void {
  const store = deviceStorage();
  if (!store) return;
  const known = readUnlockedKeys();
  const opened = UNLOCKABLES.filter((item) => isUnlockedByRule(item, tier, streakDays));
  const added = opened.filter((item) => !known.has(unlockKeyOf(item)));
  if (added.length === 0) return;

  const next = [...known, ...added.map(unlockKeyOf)];
  cachedKeys = new Set(next);
  try {
    store.setItem(UNLOCK_STORAGE_KEY, JSON.stringify(next));
    if (typeof CustomEvent !== "undefined" && typeof window?.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(UNLOCK_CHANGE_EVENT));
    }
  } catch {}
}

/** Rule-based unlock, or one earned earlier with a winstreak. */
export function isUnlockableUnlocked(
  item: Unlockable,
  tier: UnlockTier,
  streakDays: number | null | undefined
): boolean {
  if (isUnlockedByRule(item, tier, streakDays)) return true;
  return readUnlockedKeys().has(unlockKeyOf(item));
}

/** How many entries are available on this tier and streak. */
export function unlockedCount(tier: UnlockTier, streakDays: number | null | undefined): number {
  return UNLOCKABLES.filter((item) => isUnlockableUnlocked(item, tier, streakDays)).length;
}

/** Saved identity when it is unlocked, otherwise the base palette. */
export function resolveUnlockedThemeId(
  themeId: string | null | undefined,
  tier: UnlockTier,
  streakDays: number | null | undefined
): string {
  const theme = findTheme(themeId);
  return isUnlockableUnlocked({ kind: "theme", theme }, tier, streakDays)
    ? theme.id
    : DEFAULT_THEME_ID;
}
