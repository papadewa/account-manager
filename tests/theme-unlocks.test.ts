import { describe, expect, it } from "vitest";
import { DEFAULT_THEME_ID, THEMES } from "../desktop/src/theme/themes.js";
import {
  THEME_UNLOCK_STEP_DAYS,
  isThemeUnlocked,
  resolveUnlockedThemeId,
  themeUnlockDays,
} from "../desktop/src/theme/themeUnlocks.js";
import {
  UNLOCKABLES,
  unlockDaysOf,
  unlockedCount,
} from "../desktop/src/theme/unlockLadder.js";

describe("winstreak theme unlocks", () => {
  it("puts every theme on the same seven-day ladder with no free theme", () => {
    expect(THEMES).toHaveLength(10);
    expect(themeUnlockDays(DEFAULT_THEME_ID)).toBe(THEME_UNLOCK_STEP_DAYS);
    THEMES.forEach((theme) => {
      const days = themeUnlockDays(theme.id);
      expect(days).toBeGreaterThan(0);
      expect(days % THEME_UNLOCK_STEP_DAYS).toBe(0);
    });
    expect(new Set(THEMES.map((theme) => themeUnlockDays(theme.id))).size).toBe(THEMES.length);
  });

  it("opens each theme exactly on its step", () => {
    THEMES.forEach((theme) => {
      const threshold = themeUnlockDays(theme.id);
      expect(isThemeUnlocked(theme.id, threshold - 1)).toBe(false);
      expect(isThemeUnlocked(theme.id, threshold)).toBe(true);
    });
  });

  it("falls back to the base palette while a saved identity is still locked", () => {
    const laterTheme = THEMES.find((theme) => theme.id !== DEFAULT_THEME_ID)!;
    const threshold = themeUnlockDays(laterTheme.id);

    expect(resolveUnlockedThemeId(laterTheme.id, threshold - 1)).toBe(DEFAULT_THEME_ID);
    expect(resolveUnlockedThemeId(laterTheme.id, threshold)).toBe(laterTheme.id);
    expect(resolveUnlockedThemeId("theme-yang-tidak-ada", threshold)).toBe(DEFAULT_THEME_ID);
  });
});

describe("single winstreak ladder", () => {
  it("lists skins and themes together, ordered by unlock day", () => {
    expect(UNLOCKABLES).toHaveLength(17);
    expect(UNLOCKABLES[0]).toMatchObject({ kind: "skin" });
    for (let index = 1; index < UNLOCKABLES.length; index += 1) {
      expect(unlockDaysOf(UNLOCKABLES[index])).toBeGreaterThanOrEqual(
        unlockDaysOf(UNLOCKABLES[index - 1])
      );
    }
  });

  it("locks every entry at a 0-day streak and opens them all at 70 days", () => {
    expect(unlockedCount(0)).toBe(0);
    expect(unlockedCount(null)).toBe(0);
    expect(unlockedCount(1)).toBe(0);
    expect(unlockedCount(THEME_UNLOCK_STEP_DAYS)).toBe(2);
    expect(unlockedCount(THEME_UNLOCK_STEP_DAYS * 10)).toBe(17);
  });
});
