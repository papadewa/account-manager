/**
 * One winstreak ladder for every cosmetic unlock.
 *
 * Accent skins and theme identities are not separate systems: they are entries
 * of the same list, ranked by the streak day that opens them, and one predicate
 * decides whether an entry is unlocked. Keeping the rule here means the picker,
 * the sidebar badge and the skin applier can never disagree.
 */
import { STUDIO_SKINS, type StudioSkin } from "../../../shared/studioSkins";
import { THEMES, type ThemeDefinition } from "./themes";
import { themeUnlockDays } from "./themeUnlocks";

export type Unlockable =
  | { kind: "skin"; skin: StudioSkin }
  | { kind: "theme"; theme: ThemeDefinition };

/** Winstreak days needed before the entry can be selected. */
export function unlockDaysOf(item: Unlockable): number {
  return item.kind === "skin" ? item.skin.unlockStreakDays : themeUnlockDays(item.theme.id);
}

/** Streak days that count for unlocks; an unreadable streak counts as 0. */
export function streakCount(streakDays: number | null | undefined): number {
  return Math.max(0, Number(streakDays) || 0);
}

/** The one lock rule: the streak must reach the entry's unlock day. */
export function isUnlockableUnlocked(
  item: Unlockable,
  streakDays: number | null | undefined
): boolean {
  return streakCount(streakDays) >= unlockDaysOf(item);
}

/** Skins first on the same day, so day 7 opens the first accent then a theme. */
const byUnlockDay = (a: Unlockable, b: Unlockable): number => {
  const days = unlockDaysOf(a) - unlockDaysOf(b);
  if (days !== 0) return days;
  return a.kind === b.kind ? 0 : a.kind === "skin" ? -1 : 1;
};

/** Every unlockable, ordered by the day that opens it. */
export const UNLOCKABLES: readonly Unlockable[] = [
  ...STUDIO_SKINS.map((skin): Unlockable => ({ kind: "skin", skin })),
  ...THEMES.map((theme): Unlockable => ({ kind: "theme", theme })),
].sort(byUnlockDay);

/** How many entries the given streak has opened. */
export function unlockedCount(streakDays: number | null | undefined): number {
  return UNLOCKABLES.filter((item) => isUnlockableUnlocked(item, streakDays)).length;
}
