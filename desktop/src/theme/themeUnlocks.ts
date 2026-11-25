/**
 * Winstreak thresholds for theme identities.
 *
 * Themes sit on the same ladder as the accent skins (see `unlockLadder.ts`):
 * the first opens at a 7-day streak and each following multiple of 7 opens
 * another. No identity is free — a fresh install only renders the base palette
 * while no theme is owned, and every tier follows the same rule.
 */
import { DEFAULT_THEME_ID, THEMES, findTheme } from "./themes";

/** Winstreak days between two consecutive theme unlocks. */
export const THEME_UNLOCK_STEP_DAYS = 7;

/** Base palette first, so the first unlock owns the palette already shown. */
const LADDER_ORDER = [
  DEFAULT_THEME_ID,
  ...THEMES.map((theme) => theme.id).filter((id) => id !== DEFAULT_THEME_ID),
];

const THEME_UNLOCK_DAYS: Readonly<Record<string, number>> = Object.fromEntries(
  LADDER_ORDER.map((id, index) => [id, THEME_UNLOCK_STEP_DAYS * (index + 1)])
);

/** Winstreak days needed before the identity can be selected. */
export function themeUnlockDays(themeId: string | null | undefined): number {
  return THEME_UNLOCK_DAYS[findTheme(themeId).id] ?? 0;
}

export function isThemeUnlocked(themeId: string | null | undefined, streakDays: number): boolean {
  return Math.max(0, Number(streakDays) || 0) >= themeUnlockDays(themeId);
}

/** Saved identity when the streak unlocks it, otherwise the base palette. */
export function resolveUnlockedThemeId(themeId: string | null | undefined, streakDays: number): string {
  const id = findTheme(themeId).id;
  return isThemeUnlocked(id, streakDays) ? id : DEFAULT_THEME_ID;
}
