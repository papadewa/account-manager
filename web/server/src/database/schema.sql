-- Canonical schema through migration 007 (Phase 13B).
-- Runtime migrations in migrations.ts remain authoritative.
CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL DEFAULT 'google', provider_user_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'USER' CHECK(role IN ('USER','ADMIN')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','SUSPENDED','DISABLED')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_login_at INTEGER
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, description TEXT NOT NULL,
  max_devices INTEGER NOT NULL DEFAULT 1, max_groups INTEGER NOT NULL DEFAULT 5,
  max_accounts INTEGER NOT NULL DEFAULT 10, max_presets INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INACTIVE')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sales_channels (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(code=UPPER(code)), display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','DISABLED')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS license_batches (
  id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  license_type TEXT NOT NULL CHECK(license_type IN ('SUBSCRIPTION','LIFETIME')),
  billing_cycle TEXT CHECK(billing_cycle IN ('MONTHLY','YEARLY') OR billing_cycle IS NULL),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100), activation_limit INTEGER NOT NULL CHECK(activation_limit BETWEEN 1 AND 999),
  sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
  created_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL, completed_at INTEGER,
  CHECK((license_type='SUBSCRIPTION' AND billing_cycle IN ('MONTHLY','YEARLY')) OR (license_type='LIFETIME' AND billing_cycle IS NULL))
);
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY, license_key_hash TEXT NOT NULL UNIQUE, key_prefix TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  license_type TEXT NOT NULL DEFAULT 'FREE' CHECK(license_type IN ('FREE','SUBSCRIPTION','LIFETIME')),
  billing_cycle TEXT CHECK(billing_cycle IN ('MONTHLY','YEARLY')),
  status TEXT NOT NULL DEFAULT 'INACTIVE' CHECK(status IN ('UNUSED','INACTIVE','ACTIVE','EXPIRED','SUSPENDED','REVOKED')),
  activation_limit INTEGER NOT NULL DEFAULT 1, activated_devices INTEGER NOT NULL DEFAULT 0,
  activated_at INTEGER, starts_at INTEGER, expires_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  generation_batch_id TEXT REFERENCES license_batches(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS license_allocations (
  id TEXT PRIMARY KEY, license_id TEXT NOT NULL UNIQUE REFERENCES licenses(id) ON DELETE RESTRICT,
  sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
  batch_id TEXT NOT NULL REFERENCES license_batches(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'ALLOCATED' CHECK(status IN ('ALLOCATED','ACTIVATED','RELEASED')),
  allocated_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT, allocated_at INTEGER NOT NULL,
  released_by_admin_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT, released_at INTEGER,
  release_note TEXT CHECK(release_note IS NULL OR length(release_note)<=500), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  CHECK((status='RELEASED' AND released_by_admin_user_id IS NOT NULL AND released_at IS NOT NULL)
    OR (status IN ('ALLOCATED','ACTIVATED') AND released_by_admin_user_id IS NULL AND released_at IS NULL))
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL, device_identifier TEXT NOT NULL,
  device_name TEXT NOT NULL, platform TEXT NOT NULL, architecture TEXT NOT NULL, application_version TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','DEACTIVATED','BLOCKED')), deactivated_at INTEGER,
  UNIQUE(user_id,device_identifier)
);
CREATE TABLE IF NOT EXISTS application_versions (
  id TEXT PRIMARY KEY, version TEXT NOT NULL, platform TEXT NOT NULL, architecture TEXT NOT NULL,
  release_channel TEXT NOT NULL DEFAULT 'STABLE' CHECK(release_channel IN ('STABLE','BETA','NIGHTLY')),
  download_url TEXT NOT NULL, package_hash TEXT NOT NULL, package_size INTEGER NOT NULL, release_notes TEXT NOT NULL,
  mandatory INTEGER NOT NULL DEFAULT 0, signature TEXT, signing_key_id TEXT, signature_algorithm TEXT,
  published_at INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(version,platform,architecture,release_channel)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY, admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT, metadata TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS commerce_settings (
  id TEXT PRIMARY KEY, order_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK(order_mode IN ('MANUAL','SCHEDULED')),
  is_ordering_open INTEGER NOT NULL DEFAULT 1, scheduled_open_time TEXT, scheduled_close_time TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta', closed_message TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, description TEXT,
  discount_type TEXT NOT NULL CHECK(discount_type IN ('PERCENTAGE','FIXED')), discount_value REAL NOT NULL,
  applicable_plans TEXT NOT NULL DEFAULT 'ALL', status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INACTIVE')),
  start_at INTEGER, end_at INTEGER, usage_limit INTEGER, per_user_limit INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_notification_settings (
  id TEXT PRIMARY KEY, recipient_emails TEXT NOT NULL DEFAULT '', notify_on_payment_proof INTEGER NOT NULL DEFAULT 1,
  notify_on_license_alert INTEGER NOT NULL DEFAULT 1, notify_on_system_alert INTEGER NOT NULL DEFAULT 1,
  is_enabled INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS web_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
  csrf_secret_hash TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS web_oauth_states (
  id TEXT PRIMARY KEY, state_hash TEXT NOT NULL UNIQUE, encrypted_pkce_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_uid ON users(provider,provider_user_id);
CREATE INDEX IF NOT EXISTS idx_licenses_user_id ON licenses(user_id);
CREATE INDEX IF NOT EXISTS idx_licenses_hash ON licenses(license_key_hash);
CREATE INDEX IF NOT EXISTS idx_licenses_generation_batch ON licenses(generation_batch_id);
CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
CREATE INDEX IF NOT EXISTS idx_devices_license_id ON devices(license_id);
CREATE INDEX IF NOT EXISTS idx_app_versions ON application_versions(platform,architecture,release_channel);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_id ON audit_logs(admin_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_promotions_code ON promotions(code);
CREATE UNIQUE INDEX IF NOT EXISTS idx_web_sessions_token_hash ON web_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_web_sessions_user_active ON web_sessions(user_id,revoked_at);
CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry ON web_sessions(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_web_oauth_states_hash ON web_oauth_states(state_hash);
CREATE INDEX IF NOT EXISTS idx_web_oauth_states_expiry ON web_oauth_states(expires_at);
CREATE INDEX IF NOT EXISTS idx_sales_channels_status ON sales_channels(status);
CREATE INDEX IF NOT EXISTS idx_license_batches_variant ON license_batches(license_type,billing_cycle);
CREATE INDEX IF NOT EXISTS idx_license_batches_channel ON license_batches(sales_channel_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_license_allocations_batch ON license_allocations(batch_id);
CREATE INDEX IF NOT EXISTS idx_license_allocations_channel_status ON license_allocations(sales_channel_id,status);
