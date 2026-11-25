import { describe, expect, it } from "vitest";

// Minimal device storage so the "unlock stays open" rule can be exercised here;
// the ladder reads `window.localStorage` and falls back to an empty set without it.
const memory = new Map<string, string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, value);
    },
    removeItem: (key: string) => {
      memory.delete(key);
    },
  },
};

import { DEFAULT_THEME_ID, THEMES } from "../desktop/src/theme/themes.js";
import { themeUnlockRank } from "../desktop/src/theme/themeUnlocks.js";
import {
  UNLOCKABLES,
  UNLOCK_STEP_DAYS,
  isUnlockableUnlocked,
  rememberUnlocked,
  resolveUnlockedThemeId,
  unlockDaysOf,
  unlockedCount,
} from "../desktop/src/theme/unlockLadder.js";
import { STUDIO_SKINS } from "../shared/studioSkins.js";

describe("tier unlock pricing", () => {
  it("prices each rank at 7 streak days on FREE", () => {
    expect(UNLOCK_STEP_DAYS.FREE).toBe(7);
    expect(unlockDaysOf(UNLOCKABLES[0], "FREE")).toBe(7);
    expect(unlockDaysOf(UNLOCKABLES[UNLOCKABLES.length - 1], "FREE")).toBe(70);
  });

  it("prices each rank at 3 streak days on PRO", () => {
    expect(UNLOCK_STEP_DAYS.PRO).toBe(3);
    expect(unlockDaysOf(UNLOCKABLES[0], "PRO")).toBe(3);
    expect(unlockDaysOf(UNLOCKABLES[UNLOCKABLES.length - 1], "PRO")).toBe(30);
  });

  it("charges nothing on LIFETIME", () => {
    UNLOCKABLES.forEach((item) => expect(unlockDaysOf(item, "LIFETIME")).toBe(0));
  });

  it("ranks themes on the same ladder as skins", () => {
    expect(themeUnlockRank(DEFAULT_THEME_ID)).toBe(1);
    expect(themeUnlockRank(THEMES[THEMES.length - 1].id)).toBe(THEMES.length);
    expect(UNLOCKABLES[0]).toMatchObject({ kind: "skin" });
    for (let index = 1; index < UNLOCKABLES.length; index += 1) {
      expect(unlockDaysOf(UNLOCKABLES[index], "FREE")).toBeGreaterThanOrEqual(
        unlockDaysOf(UNLOCKABLES[index - 1], "FREE")
      );
    }
  });
});

describe("tier lock rule", () => {
  it("locks every entry at a 0-day streak on FREE and PRO", () => {
    expect(unlockedCount("FREE", 0)).toBe(0);
    expect(unlockedCount("PRO", 0)).toBe(0);
    expect(unlockedCount("FREE", null)).toBe(0);
  });

  it("opens everything for LIFETIME even without a readable streak", () => {
    expect(unlockedCount("LIFETIME", 0)).toBe(UNLOCKABLES.length);
    expect(unlockedCount("LIFETIME", null)).toBe(UNLOCKABLES.length);
    UNLOCKABLES.forEach((item) => {
      expect(isUnlockableUnlocked(item, "LIFETIME", null)).toBe(true);
    });
  });

  it("opens more of the ladder at the same streak on PRO", () => {
    expect(unlockedCount("FREE", 7)).toBe(2);
    expect(unlockedCount("PRO", 7)).toBe(4);
    expect(unlockedCount("FREE", 21)).toBe(6);
    expect(unlockedCount("PRO", 21)).toBe(14);
  });

  it("keeps a winstreak unlock after the tier drops", () => {
    const firstSkin = UNLOCKABLES.find((item) => item.kind === "skin" && item.skin.id === "tembaga")!;
    const lastSkin = UNLOCKABLES.find((item) => item.kind === "skin" && item.skin.id === "mawar")!;

    expect(isUnlockableUnlocked(firstSkin, "FREE", 0)).toBe(false);
    rememberUnlocked("PRO", 9);
    expect(isUnlockableUnlocked(firstSkin, "FREE", 0)).toBe(true);
    // Only what the PRO streak actually opened is kept.
    expect(isUnlockableUnlocked(lastSkin, "FREE", 0)).toBe(false);
  });
});

describe("theme resolution", () => {
  it("falls back to the base palette while the identity is still locked", () => {
    // The last rank, so nothing remembered by the downgrade test is in play.
    const laterTheme = THEMES[THEMES.length - 1];
    const threshold = unlockDaysOf({ kind: "theme", theme: laterTheme }, "FREE");

    expect(resolveUnlockedThemeId(laterTheme.id, "FREE", threshold - 1)).toBe(DEFAULT_THEME_ID);
    expect(resolveUnlockedThemeId(laterTheme.id, "FREE", threshold)).toBe(laterTheme.id);
    expect(resolveUnlockedThemeId(laterTheme.id, "LIFETIME", 0)).toBe(laterTheme.id);
    expect(resolveUnlockedThemeId("theme-yang-tidak-ada", "LIFETIME", 0)).toBe(DEFAULT_THEME_ID);
  });

  it("ships seven skins on ranks 1-7", () => {
    expect(STUDIO_SKINS).toHaveLength(7);
    expect(STUDIO_SKINS.map((skin) => skin.unlockRank)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
