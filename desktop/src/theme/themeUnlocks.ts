/**
 * Winstreak thresholds for theme identities.
 *
 * A theme's position on the ladder is fixed (base palette first, then catalog
 * order); how many streak days that position costs depends on the tier, which
 * lives with the rest of the unlock rule in `unlockLadder.ts`.
 */
import { DEFAULT_THEME_ID, THEMES, findTheme } from "./themes";

/** Base palette first, so the first unlock owns the palette already shown. */
const LADDER_ORDER = [
  DEFAULT_THEME_ID,
  ...THEMES.map((theme) => theme.id).filter((id) => id !== DEFAULT_THEME_ID),
];

const THEME_RANKS: Readonly<Record<string, number>> = Object.fromEntries(
  LADDER_ORDER.map((id, index) => [id, index + 1])
);

/** Position of the identity on the ladder; an unknown id resolves to the base. */
export function themeUnlockRank(themeId: string | null | undefined): number {
  return THEME_RANKS[findTheme(themeId).id] ?? 1;
}
