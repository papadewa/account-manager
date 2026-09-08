-- 004_schema_convergence.sql — forward convergence for pre-003 baseline additions.
--
-- Historical 001 was rewritten after production was initialized with the
-- original baseline. This migration re-homes the legitimate additions
-- (licenses.license_key column, feedbacks table and indexes) as a forward,
-- idempotent step instead of keeping them inside rewritten history.
-- It also drops the web_sessions helper index that the rewritten baseline
-- intentionally removed, so repository-described schema and production
-- converge exactly. No data is modified. All statements are safe no-ops
-- where the objects already exist (or, for the dropped index, are absent).
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_key TEXT;

CREATE TABLE IF NOT EXISTS feedbacks (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      device_id TEXT,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT CHECK(comment IS NULL OR length(comment) <= 1000),
      display_name TEXT CHECK(display_name IS NULL OR length(display_name) <= 100),
      app_version TEXT,
      platform TEXT,
      is_featured BOOLEAN NOT NULL DEFAULT FALSE,
      status TEXT NOT NULL DEFAULT 'NEW' CHECK(status IN ('NEW', 'APPROVED', 'REJECTED', 'ARCHIVED')),
      admin_notes TEXT,
      created_at TIMESTAMPTZ(3) NOT NULL,
      updated_at TIMESTAMPTZ(3) NOT NULL
    );

CREATE INDEX IF NOT EXISTS idx_feedbacks_featured ON feedbacks(is_featured, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedbacks_rating ON feedbacks(rating);

DROP INDEX IF EXISTS idx_web_sessions_user_active;
