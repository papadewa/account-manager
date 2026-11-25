import { describe, expect, it } from "vitest";
import {
  advanceStudioStreak,
  consecutiveStudioDays,
  StudioQuotaService,
  type StudioDailyUsage,
  type StudioStreak,
  type StudioUsageStore,
} from "../web/server/src/services/studioQuotaService.js";
import {
  STUDIO_DAILY_LIMIT_FREE,
  STUDIO_SESSION_DURATION_MS,
  STUDIO_STREAK_BONUS_UNITS,
  STUDIO_STREAK_TARGET_DAYS,
  getWibDayBucket,
} from "../shared/studioQuota.js";
import { STUDIO_SKINS, findStudioSkin } from "../shared/studioSkins.js";
import {
  UNLOCKABLES,
  isUnlockableUnlocked,
  unlockDaysOf,
  type UnlockTier,
} from "../desktop/src/theme/unlockLadder.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// 10:00 WIB, a comfortable mid-day anchor for every simulated session.
const BASE = Date.UTC(2026, 0, 5, 3, 0, 0);

class MemoryStore implements StudioUsageStore {
  usage = new Map<string, StudioDailyUsage>();
  streaks = new Map<string, StudioStreak>();
  streakWrites = 0;

  getDailyUsage(userId: string, dayBucket: string): StudioDailyUsage | null {
    return this.usage.get(`${userId}:${dayBucket}`) || null;
  }

  upsertDailyUsage(userId: string, dayBucket: string, hoursUsed: number, sessionExpiresAt: number | null): void {
    this.usage.set(`${userId}:${dayBucket}`, { hoursUsed, sessionExpiresAt });
  }

  listUsageDays(userId: string, limit: number): string[] {
    return [...this.usage.keys()]
      .filter((key) => key.startsWith(`${userId}:`))
      .map((key) => key.slice(userId.length + 1))
      .sort()
      .reverse()
      .slice(0, limit);
  }

  getStreak(userId: string): StudioStreak | null {
    return this.streaks.get(userId) || null;
  }

  upsertStreak(userId: string, current: number, longest: number, lastWinDay: string | null, skinUnlocked: boolean): void {
    this.streakWrites += 1;
    this.streaks.set(userId, { current, longest, lastWinDay, skinUnlocked });
  }
}

function makeService() {
  const store = new MemoryStore();
  return { store, service: new StudioQuotaService(store) };
}

describe("Creative Studio winstreak", () => {
  it("credits the first session of a WIB day and consumes one quota hour", async () => {
    const { service } = makeService();
    const result = await service.startOrReuseSession("u1", "FREE", BASE);

    expect(result.status.streak.current).toBe(1);
    expect(result.status.streak.longest).toBe(1);
    expect(result.status.streak.lastWinDay).toBe(getWibDayBucket(BASE));
    expect(result.status.used).toBe(1);
    expect(result.status.limit).toBe(STUDIO_DAILY_LIMIT_FREE);
  });

  it("grows the streak on consecutive days", async () => {
    const { service } = makeService();
    await service.startOrReuseSession("u1", "FREE", BASE);
    await service.startOrReuseSession("u1", "FREE", BASE + DAY_MS);
    const third = await service.startOrReuseSession("u1", "FREE", BASE + 2 * DAY_MS);

    expect(third.status.streak.current).toBe(3);
    expect(third.status.streak.longest).toBe(3);
  });

  it("restarts the streak after a missed day but keeps the longest record", async () => {
    const { service } = makeService();
    await service.startOrReuseSession("u1", "FREE", BASE);
    await service.startOrReuseSession("u1", "FREE", BASE + DAY_MS);
    const afterGap = await service.startOrReuseSession("u1", "FREE", BASE + 3 * DAY_MS);

    expect(afterGap.status.streak.current).toBe(1);
    expect(afterGap.status.streak.longest).toBe(2);
  });

  it("reuses an active session without consuming quota or moving the streak", async () => {
    const { service, store } = makeService();
    const first = await service.startOrReuseSession("u1", "FREE", BASE);
    const writes = store.streakWrites;
    const reused = await service.startOrReuseSession("u1", "FREE", BASE + 10 * 60 * 1000);

    expect(reused.sessionExpiresAt).toBe(first.sessionExpiresAt);
    expect(reused.status.used).toBe(1);
    expect(reused.status.streak.current).toBe(1);
    expect(store.streakWrites).toBe(writes);
  });

  it("adds the streak bonus hours on the target day and unlocks the skin", async () => {
    const { service } = makeService();
    let status = null as any;
    for (let day = 0; day < STUDIO_STREAK_TARGET_DAYS; day += 1) {
      status = (await service.startOrReuseSession("u1", "FREE", BASE + day * DAY_MS)).status;
    }

    expect(status.streak.current).toBe(STUDIO_STREAK_TARGET_DAYS);
    expect(status.limit).toBe(STUDIO_DAILY_LIMIT_FREE + STUDIO_STREAK_BONUS_UNITS);
    expect(status.bonusUnits).toBe(STUDIO_STREAK_BONUS_UNITS);
    expect(status.skinUnlocked).toBe(true);
    expect(status.streakTargetDays).toBe(STUDIO_STREAK_TARGET_DAYS);
    expect(status.streakBonusUnits).toBe(STUDIO_STREAK_BONUS_UNITS);
  });

  it("fails closed with STUDIO_QUOTA_EXCEEDED once the daily hours are spent", async () => {
    const { service } = makeService();
    let now = BASE;
    for (let hour = 0; hour < STUDIO_DAILY_LIMIT_FREE; hour += 1) {
      await service.startOrReuseSession("u1", "FREE", now);
      now += STUDIO_SESSION_DURATION_MS + 1000;
    }

    await expect(service.startOrReuseSession("u1", "FREE", now)).rejects.toMatchObject({
      code: "STUDIO_QUOTA_EXCEEDED",
    });
  });

  it("keeps LIFETIME unlimited while still tracking the streak", async () => {
    const { service } = makeService();
    let now = BASE;
    for (let hour = 0; hour < STUDIO_DAILY_LIMIT_FREE + 2; hour += 1) {
      const result = await service.startOrReuseSession("u1", "LIFETIME", now);
      expect(result.status.limit).toBeNull();
      expect(result.status.remaining).toBeNull();
      now += STUDIO_SESSION_DURATION_MS + 1000;
    }
    const status = await service.getStatus("u1", "LIFETIME", now);
    expect(status.streak.current).toBe(1);
  });
});

describe("winstreak from ordinary app usage", () => {
  it("credits the day's win without consuming studio quota", async () => {
    const { service } = makeService();
    const status = await service.touchStreak("u1", "FREE", BASE);

    expect(status.streak.current).toBe(1);
    expect(status.streak.lastWinDay).toBe(getWibDayBucket(BASE));
    expect(status.used).toBe(0);
    expect(status.remaining).toBe(STUDIO_DAILY_LIMIT_FREE);
  });

  it("counts one win per WIB day and grows on consecutive days", async () => {
    const { service, store } = makeService();
    await service.touchStreak("u1", "FREE", BASE);
    const writes = store.streakWrites;
    const later = await service.touchStreak("u1", "FREE", BASE + 5 * 60 * 60 * 1000);
    expect(later.streak.current).toBe(1);
    expect(store.streakWrites).toBe(writes);

    const tomorrow = await service.touchStreak("u1", "FREE", BASE + DAY_MS);
    expect(tomorrow.streak.current).toBe(2);
    expect(tomorrow.used).toBe(0);
  });

  it("restarts after a gap but keeps the longest streak", async () => {
    const { service } = makeService();
    await service.touchStreak("u1", "FREE", BASE);
    await service.touchStreak("u1", "FREE", BASE + DAY_MS);
    const afterGap = await service.touchStreak("u1", "FREE", BASE + 3 * DAY_MS);

    expect(afterGap.streak.current).toBe(1);
    expect(afterGap.streak.longest).toBe(2);
  });

  it("does not grant Creative Studio bonus hours from app usage alone", async () => {
    const { service } = makeService();
    let status = null as any;
    for (let day = 0; day < STUDIO_STREAK_TARGET_DAYS; day += 1) {
      status = await service.touchStreak("u1", "FREE", BASE + day * DAY_MS);
    }

    // The app-usage streak still unlocks themes/skins, but studio quota keeps
    // its own session streak.
    expect(status.streak.current).toBe(STUDIO_STREAK_TARGET_DAYS);
    expect(status.bonusUnits).toBe(0);
    expect(status.limit).toBe(STUDIO_DAILY_LIMIT_FREE);
    expect(status.used).toBe(0);
  });

  it("keeps the studio bonus independent from app-usage-only days", async () => {
    const { service } = makeService();
    // Six studio days, then one day that only opened the app.
    for (let day = 0; day < STUDIO_STREAK_TARGET_DAYS - 1; day += 1) {
      await service.startOrReuseSession("u1", "FREE", BASE + day * DAY_MS);
    }
    const appOnly = await service.touchStreak("u1", "FREE", BASE + (STUDIO_STREAK_TARGET_DAYS - 1) * DAY_MS);

    expect(appOnly.streak.current).toBe(STUDIO_STREAK_TARGET_DAYS);
    expect(appOnly.bonusUnits).toBe(0);
    expect(appOnly.limit).toBe(STUDIO_DAILY_LIMIT_FREE);
  });
});

describe("consecutiveStudioDays", () => {
  it("counts only unbroken studio days ending today", () => {
    const days = ["2026-01-05", "2026-01-04", "2026-01-02"];
    expect(consecutiveStudioDays(days, "2026-01-05")).toBe(2);
    expect(consecutiveStudioDays(days, "2026-01-06")).toBe(0);
    // Today's session is about to be recorded, so it extends yesterday's chain.
    expect(consecutiveStudioDays(days, "2026-01-06", true)).toBe(3);
    expect(consecutiveStudioDays(["2026-01-02"], "2026-01-06", true)).toBe(1);
    expect(consecutiveStudioDays([], "2026-01-05")).toBe(0);
  });
});

describe("advanceStudioStreak", () => {
  it("is idempotent within the same WIB day", () => {
    const streak: StudioStreak = { current: 4, longest: 6, lastWinDay: "2026-01-05", skinUnlocked: false };
    expect(advanceStudioStreak(streak, "2026-01-05", "2026-01-04")).toBe(streak);
  });

  it("unlocks the winstreak skin exactly at the target", () => {
    const streak: StudioStreak = {
      current: STUDIO_STREAK_TARGET_DAYS - 1,
      longest: STUDIO_STREAK_TARGET_DAYS - 1,
      lastWinDay: "2026-01-04",
      skinUnlocked: false,
    };
    const next = advanceStudioStreak(streak, "2026-01-05", "2026-01-04");
    expect(next.current).toBe(STUDIO_STREAK_TARGET_DAYS);
    expect(next.skinUnlocked).toBe(true);
  });
});

const unlockedSkins = (tier: UnlockTier, streakDays: number) =>
  UNLOCKABLES.filter(
    (item) => item.kind === "skin" && isUnlockableUnlocked(item, tier, streakDays)
  );

describe("winstreak skins", () => {
  it("ships seven distinct skins that are all locked at the start", () => {
    expect(STUDIO_SKINS).toHaveLength(7);
    expect(new Set(STUDIO_SKINS.map((skin) => skin.id)).size).toBe(7);
    expect(unlockedSkins("FREE", 0)).toHaveLength(0);
    expect(unlockedSkins("PRO", 0)).toHaveLength(0);
    expect(STUDIO_SKINS[0].unlockRank).toBe(1);
  });

  it("prices the seven skins at 7 days on FREE and 3 days on PRO", () => {
    STUDIO_SKINS.forEach((skin, index) => {
      const item = { kind: "skin" as const, skin };
      expect(skin.unlockRank).toBe(index + 1);
      expect(unlockDaysOf(item, "FREE")).toBe(7 * (index + 1));
      expect(unlockDaysOf(item, "PRO")).toBe(3 * (index + 1));
    });
    expect(unlockedSkins("FREE", 21)).toHaveLength(3);
    expect(unlockedSkins("PRO", 21)).toHaveLength(7);
  });

  it("opens every skin for LIFETIME without a winstreak", () => {
    expect(unlockedSkins("LIFETIME", 0)).toHaveLength(7);
  });

  it("ignores unknown, missing, or empty skin ids", () => {
    expect(findStudioSkin("safir")?.id).toBe("safir");
    for (const value of ["", "   ", null, undefined, "tidak-ada"]) {
      expect(findStudioSkin(value)).toBeNull();
    }
  });

  it("keeps every skin palette usable as a CSS accent triplet", () => {
    for (const skin of STUDIO_SKINS) {
      for (const palette of [skin.dark, skin.light]) {
        for (const value of [palette.accent, palette.accentHover, palette.accent2]) {
          expect(value).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
          for (const channel of value.split(" ").map(Number)) {
            expect(channel).toBeGreaterThanOrEqual(0);
            expect(channel).toBeLessThanOrEqual(255);
          }
        }
      }
    }
  });
});
