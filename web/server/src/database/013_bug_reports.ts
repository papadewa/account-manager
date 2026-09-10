// Isolated SQLite migration. Never invoke against the frozen platform database.
export const bugReportsMigrationSql = `
CREATE TABLE bug_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  device_id TEXT,
  category TEXT NOT NULL CHECK(category IN ('BUG','CRASH','AUTH','PERFORMANCE','OTHER')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  description TEXT NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 3000),
  contact_email TEXT CHECK(length(contact_email) <= 254),
  app_version TEXT CHECK(length(app_version) <= 50),
  platform TEXT CHECK(length(platform) <= 50),
  os_info TEXT CHECK(length(os_info) <= 200),
  diagnostic_data TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK(status IN ('NEW','IN_PROGRESS','RESOLVED','CLOSED')),
  admin_notes TEXT CHECK(length(admin_notes) <= 2000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_bug_reports_status_created ON bug_reports(status, created_at DESC, id DESC);
CREATE INDEX idx_bug_reports_created ON bug_reports(created_at DESC, id DESC);
`;
