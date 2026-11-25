import {
  STUDIO_DAILY_LIMIT_FREE,
  STUDIO_DAILY_LIMIT_PRO,
  STUDIO_SESSION_DURATION_MS,
  STUDIO_STREAK_TARGET_DAYS,
  STUDIO_STREAK_BONUS_UNITS,
  getWibDayBucket,
  nextWibMidnight,
  isLifetimePlan,
  previousWibDayBucket,
} from "../../../../shared/studioQuota.js";
import type { StudioQuotaStatus, StudioStreakState } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";

export interface StudioDailyUsage {
  hoursUsed: number;
  sessionExpiresAt: number | null;
}

export interface StudioStreak {
  current: number;
  longest: number;
  lastWinDay: string | null;
  skinUnlocked: boolean;
}

export interface StudioUsageStore {
  getDailyUsage(userId: string, dayBucket: string): StudioDailyUsage | null | Promise<StudioDailyUsage | null>;
  upsertDailyUsage(userId: string, dayBucket: string, hoursUsed: number, sessionExpiresAt: number | null, now: number): void | Promise<void>;
  getStreak(userId: string): StudioStreak | null | Promise<StudioStreak | null>;
  upsertStreak(userId: string, current: number, longest: number, lastWinDay: string | null, skinUnlocked: boolean, now: number): void | Promise<void>;
  /** WIB day buckets with recorded studio usage, newest first. */
  listUsageDays(userId: string, limit: number): string[] | Promise<string[]>;
}

/** How far back the studio-session streak is reconstructed from usage rows. */
const STUDIO_STREAK_LOOKBACK_DAYS = 120;

function consecutiveDaysEndingAt(days: Set<string>, endDay: string): number {
  let count = 0;
  let cursor = endDay;
  while (days.has(cursor)) {
    count += 1;
    cursor = previousWibDayBucket(cursor);
  }
  return count;
}

/**
 * Consecutive WIB days with recorded Creative Studio usage. Quota bonuses are
 * earned by studio sessions only, while themes and skins follow the app-usage
 * winstreak kept in `studio_user_streak`.
 *
 * `assumeToday` lets the session start count the day it is about to record.
 */
export function consecutiveStudioDays(days: string[], today: string, assumeToday = false): number {
  const unique = new Set(days.filter(Boolean));
  if (unique.has(today)) return consecutiveDaysEndingAt(unique, today);
  if (!assumeToday) return 0;
  return 1 + consecutiveDaysEndingAt(unique, previousWibDayBucket(today));
}

/**
 * Pure winstreak transition: one win per WIB day, consecutive days grow the
 * streak, a missed day restarts it at 1. `longest` is never lowered, and the
 * winstreak skin unlocks permanently once the streak reaches the target.
 */
export function advanceStudioStreak(
  streak: StudioStreak,
  dayBucket: string,
  yesterdayBucket: string,
  targetDays = STUDIO_STREAK_TARGET_DAYS
): StudioStreak {
  if (streak.lastWinDay === dayBucket) return streak;
  const current = streak.lastWinDay === yesterdayBucket ? streak.current + 1 : 1;
  const longest = Math.max(streak.longest, current);
  const skinUnlocked = streak.skinUnlocked || (targetDays > 0 && current >= targetDays);
  return { current, longest, lastWinDay: dayBucket, skinUnlocked };
}

export class StudioQuotaService {
  constructor(private store: StudioUsageStore) {}

  private baseLimit(planCode: string): number {
    if (String(planCode).toUpperCase() === "PRO") return STUDIO_DAILY_LIMIT_PRO;
    return STUDIO_DAILY_LIMIT_FREE;
  }

  resolveLimit(planCode: string, streakDay: number): number | null {
    if (isLifetimePlan(planCode)) return null;
    let limit = this.baseLimit(planCode);
    if (STUDIO_STREAK_TARGET_DAYS > 0 && streakDay > 0 && streakDay % STUDIO_STREAK_TARGET_DAYS === 0) {
      limit += STUDIO_STREAK_BONUS_UNITS;
    }
    return limit;
  }

  async getStatus(userId: string, planCode: string, now = Date.now()): Promise<StudioQuotaStatus> {
    const dayBucket = getWibDayBucket(now);
    const resetAt = nextWibMidnight(now);
    const usage = (await this.store.getDailyUsage(userId, dayBucket)) || { hoursUsed: 0, sessionExpiresAt: null };
    const streak = (await this.store.getStreak(userId)) || { current: 0, longest: 0, lastWinDay: null, skinUnlocked: false };
    const isUnlimited = isLifetimePlan(planCode);
    const activeSessionExpiresAt = usage.sessionExpiresAt && usage.sessionExpiresAt > now ? usage.sessionExpiresAt : null;
    const studioDays = consecutiveStudioDays(
      await this.store.listUsageDays(userId, STUDIO_STREAK_LOOKBACK_DAYS),
      dayBucket
    );
    const limit = this.resolveLimit(planCode, studioDays);
    const remaining = isUnlimited ? null : Math.max(0, (limit ?? 0) - usage.hoursUsed);
    const bonusUnits = isUnlimited ? 0 : Math.max(0, (limit ?? 0) - this.baseLimit(planCode));
    const streakState: StudioStreakState = {
      current: streak.current,
      longest: streak.longest,
      lastWinDay: streak.lastWinDay,
    };
    return {
      planCode: planCode as any,
      isUnlimited,
      dayBucket,
      limit,
      used: usage.hoursUsed,
      remaining,
      resetAt,
      activeSessionExpiresAt,
      streak: streakState,
      streakTargetDays: STUDIO_STREAK_TARGET_DAYS,
      streakBonusUnits: STUDIO_STREAK_BONUS_UNITS,
      bonusUnits,
      skinUnlocked: streak.skinUnlocked,
    };
  }

  /**
   * Credits today's winstreak from ordinary app usage for the WIB day.
   *
   * Creative Studio no longer owns the winstreak: simply opening Account
   * Manager counts as the day's win, and no studio quota hour is consumed.
   * `advanceStudioStreak` is idempotent, so later calls on the same day only
   * read the current status back.
   */
  async touchStreak(userId: string, planCode: string, now = Date.now()): Promise<StudioQuotaStatus> {
    const dayBucket = getWibDayBucket(now);
    const streak = (await this.store.getStreak(userId)) || { current: 0, longest: 0, lastWinDay: null, skinUnlocked: false };
    const yesterday = getWibDayBucket(now - 24 * 60 * 60 * 1000);
    const nextStreak = advanceStudioStreak(streak, dayBucket, yesterday);

    if (nextStreak.lastWinDay !== streak.lastWinDay) {
      await this.store.upsertStreak(
        userId,
        nextStreak.current,
        nextStreak.longest,
        nextStreak.lastWinDay,
        nextStreak.skinUnlocked,
        now
      );
    }

    return this.getStatus(userId, planCode, now);
  }

  async startOrReuseSession(userId: string, planCode: string, now = Date.now()): Promise<{ allowed: true; sessionExpiresAt: number | null; status: StudioQuotaStatus }> {
    const dayBucket = getWibDayBucket(now);
    const resetAt = nextWibMidnight(now);
    const usage = (await this.store.getDailyUsage(userId, dayBucket)) || { hoursUsed: 0, sessionExpiresAt: null };
    const streak = (await this.store.getStreak(userId)) || { current: 0, longest: 0, lastWinDay: null, skinUnlocked: false };
    const isUnlimited = isLifetimePlan(planCode);

    // Reuse active session without consuming.
    if (usage.sessionExpiresAt && usage.sessionExpiresAt > now) {
      const status = await this.getStatus(userId, planCode, now);
      return { allowed: true, sessionExpiresAt: usage.sessionExpiresAt, status };
    }

    // One streak win per WIB day. `advanceStudioStreak` is idempotent, so the
    // later sessions of a day neither grow the streak nor rewrite it.
    const yesterday = getWibDayBucket(now - 24 * 60 * 60 * 1000);
    const nextStreak = advanceStudioStreak(streak, dayBucket, yesterday);

    // The bonus is a studio-session reward: count the days about to include today.
    const studioDays = consecutiveStudioDays(
      await this.store.listUsageDays(userId, STUDIO_STREAK_LOOKBACK_DAYS),
      dayBucket,
      true
    );
    const limit = this.resolveLimit(planCode, studioDays);
    if (!isUnlimited && usage.hoursUsed + 1 > (limit ?? 0)) {
      throw new AppError(403, "STUDIO_QUOTA_EXCEEDED", "Kuota Creative Studio harian habis.");
    }

    const newHours = usage.hoursUsed + 1;
    const sessionExpiresAt = now + STUDIO_SESSION_DURATION_MS;
    await this.store.upsertDailyUsage(userId, dayBucket, newHours, sessionExpiresAt, now);

    if (nextStreak.lastWinDay !== streak.lastWinDay) {
      await this.store.upsertStreak(
        userId,
        nextStreak.current,
        nextStreak.longest,
        nextStreak.lastWinDay,
        nextStreak.skinUnlocked,
        now
      );
    }

    const status = await this.getStatus(userId, planCode, now);
    return { allowed: true, sessionExpiresAt, status };
  }
}
