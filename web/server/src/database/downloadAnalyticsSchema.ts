// Millisecond UTC timestamps keep the aggregation contract identical on both engines.
export const downloadAnalyticsSchema = `
CREATE TABLE download_events (
  id TEXT PRIMARY KEY,
  release_id TEXT REFERENCES application_versions(id) ON DELETE SET NULL,
  release_key TEXT NOT NULL,
  version TEXT NOT NULL,
  platform TEXT NOT NULL,
  architecture TEXT NOT NULL,
  release_channel TEXT NOT NULL,
  published_at BIGINT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('landing-page', 'promo', 'direct', 'portal')),
  anonymous_client_id TEXT NOT NULL,
  downloaded_at BIGINT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_download_time ON download_events(downloaded_at);
CREATE INDEX idx_download_release_time ON download_events(release_key, downloaded_at);
CREATE INDEX idx_download_client_time ON download_events(anonymous_client_id, downloaded_at);
`;
