import { SqlClient } from "../postgres.js";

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

export class PostgresStudioUsageRepository {
  constructor(private db: SqlClient) {}

  async getDailyUsage(userId: string, dayBucket: string): Promise<StudioDailyUsage | null> {
    const res = await this.db.query("SELECT hours_used, session_expires_at FROM studio_daily_usage WHERE user_id = $1 AND day_bucket = $2", [userId, dayBucket]);
    if (!res.rows.length) return null;
    const row = res.rows[0] as any;
    return { hoursUsed: Number(row.hours_used || 0), sessionExpiresAt: row.session_expires_at === null ? null : Number(row.session_expires_at) };
  }

  async upsertDailyUsage(userId: string, dayBucket: string, hoursUsed: number, sessionExpiresAt: number | null, now: number): Promise<void> {
    await this.db.query(
      `INSERT INTO studio_daily_usage (user_id, day_bucket, hours_used, session_expires_at, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, day_bucket) DO UPDATE SET
         hours_used = EXCLUDED.hours_used,
         session_expires_at = EXCLUDED.session_expires_at,
         updated_at = EXCLUDED.updated_at`,
      [userId, dayBucket, hoursUsed, sessionExpiresAt, now]
    );
  }

  async listUsageDays(userId: string, limit: number): Promise<string[]> {
    const res = await this.db.query(
      "SELECT day_bucket FROM studio_daily_usage WHERE user_id = $1 ORDER BY day_bucket DESC LIMIT $2",
      [userId, limit]
    );
    return res.rows.map((row: any) => String(row.day_bucket));
  }

  async getStreak(userId: string): Promise<StudioStreak | null> {
    const res = await this.db.query("SELECT current_streak, longest_streak, last_win_day, skin_unlocked FROM studio_user_streak WHERE user_id = $1", [userId]);
    if (!res.rows.length) return null;
    const row = res.rows[0] as any;
    return {
      current: Number(row.current_streak || 0),
      longest: Number(row.longest_streak || 0),
      lastWinDay: row.last_win_day ?? null,
      skinUnlocked: Boolean(row.skin_unlocked),
    };
  }

  async upsertStreak(userId: string, current: number, longest: number, lastWinDay: string | null, skinUnlocked: boolean, now: number): Promise<void> {
    await this.db.query(
      `INSERT INTO studio_user_streak (user_id, current_streak, longest_streak, last_win_day, skin_unlocked, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         current_streak = EXCLUDED.current_streak,
         longest_streak = EXCLUDED.longest_streak,
         last_win_day = EXCLUDED.last_win_day,
         skin_unlocked = EXCLUDED.skin_unlocked,
         updated_at = EXCLUDED.updated_at`,
      [userId, current, longest, lastWinDay, skinUnlocked, now]
    );
  }
}
