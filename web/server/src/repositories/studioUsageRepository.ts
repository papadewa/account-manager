import type Database from "better-sqlite3";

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

export class StudioUsageRepository {
  constructor(private db: Database.Database) {}

  getDailyUsage(userId: string, dayBucket: string): StudioDailyUsage | null {
    const row = this.db
      .prepare("SELECT hours_used, session_expires_at FROM studio_daily_usage WHERE user_id = ? AND day_bucket = ?")
      .get(userId, dayBucket) as { hours_used: number; session_expires_at: number | null } | undefined;
    if (!row) return null;
    return { hoursUsed: Number(row.hours_used || 0), sessionExpiresAt: row.session_expires_at ?? null };
  }

  upsertDailyUsage(userId: string, dayBucket: string, hoursUsed: number, sessionExpiresAt: number | null, now: number): void {
    this.db
      .prepare(
        `INSERT INTO studio_daily_usage (user_id, day_bucket, hours_used, session_expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, day_bucket) DO UPDATE SET
           hours_used = excluded.hours_used,
           session_expires_at = excluded.session_expires_at,
           updated_at = excluded.updated_at`
      )
      .run(userId, dayBucket, hoursUsed, sessionExpiresAt, now);
  }

  listUsageDays(userId: string, limit: number): string[] {
    const rows = this.db
      .prepare("SELECT day_bucket FROM studio_daily_usage WHERE user_id = ? ORDER BY day_bucket DESC LIMIT ?")
      .all(userId, limit) as Array<{ day_bucket: string }>;
    return rows.map((row) => row.day_bucket);
  }

  getStreak(userId: string): StudioStreak | null {
    const row = this.db
      .prepare("SELECT current_streak, longest_streak, last_win_day, skin_unlocked FROM studio_user_streak WHERE user_id = ?")
      .get(userId) as { current_streak: number; longest_streak: number; last_win_day: string | null; skin_unlocked: number } | undefined;
    if (!row) return null;
    return {
      current: Number(row.current_streak || 0),
      longest: Number(row.longest_streak || 0),
      lastWinDay: row.last_win_day ?? null,
      skinUnlocked: Boolean(row.skin_unlocked),
    };
  }

  upsertStreak(userId: string, current: number, longest: number, lastWinDay: string | null, skinUnlocked: boolean, now: number): void {
    this.db
      .prepare(
        `INSERT INTO studio_user_streak (user_id, current_streak, longest_streak, last_win_day, skin_unlocked, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           current_streak = excluded.current_streak,
           longest_streak = excluded.longest_streak,
           last_win_day = excluded.last_win_day,
           skin_unlocked = excluded.skin_unlocked,
           updated_at = excluded.updated_at`
      )
      .run(userId, current, longest, lastWinDay, skinUnlocked ? 1 : 0, now);
  }
}
