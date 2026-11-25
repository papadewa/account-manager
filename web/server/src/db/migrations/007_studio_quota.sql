-- Creative Studio daily session quota
CREATE TABLE studio_daily_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_bucket TEXT NOT NULL,
  hours_used INTEGER NOT NULL DEFAULT 0,
  session_expires_at BIGINT,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, day_bucket)
);

CREATE TABLE studio_user_streak (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_win_day TEXT,
  skin_unlocked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at BIGINT NOT NULL
);
