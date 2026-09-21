import type Database from 'better-sqlite3';
import type { SqlClient } from '../db/postgres.js';
import type { ApplicationVersionEntity } from '../../../../shared/api-types.js';
import type { DownloadFilters, DownloadReport, DownloadSource } from '../../../../shared/download-analytics.js';

export const DAY = 86_400_000;
export const JAKARTA_OFFSET = 7 * 3_600_000;
export const localDayStart = (now: number) => Math.floor((now + JAKARTA_OFFSET) / DAY) * DAY - JAKARTA_OFFSET;
export const localDate = (time: number) => new Date(time + JAKARTA_OFFSET).toISOString().slice(0, 10);
type Row = Record<string, any>;
type Query = (sql: string, params: unknown[]) => Promise<Row[]>;

/** Shared parameterized SQL; no event identifiers leave this repository in reports. */
export class DownloadAnalyticsRepository {
  private constructor(private query: Query) {}

  static sqlite(db: Database.Database) {
    return new DownloadAnalyticsRepository(async (sql, params) => {
      const stmt = db.prepare(sql);
      if (stmt.reader) return stmt.all(...params) as Row[];
      stmt.run(...params);
      return [];
    });
  }

  static postgres(db: SqlClient) {
    return new DownloadAnalyticsRepository(async (sql, params) => {
      let index = 0;
      return (await db.query(sql.replace(/\?/g, () => `$${++index}`), params)).rows;
    });
  }

  async record(id: string, release: ApplicationVersionEntity, client: string, source: DownloadSource, now = Date.now()) {
    await this.query(`INSERT INTO download_events
      (id, release_id, release_key, version, platform, architecture, release_channel, published_at, source, anonymous_client_id, downloaded_at, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [id, release.id, release.id, release.version, release.platform, release.architecture, release.release_channel, release.published_at, source, client, now]);
  }

  async report(filters: DownloadFilters, versions: ApplicationVersionEntity[], now = Date.now()): Promise<DownloadReport> {
    const day = localDayStart(now);
    const end = Math.min(filters.to ?? day + DAY, day + DAY);
    const start = filters.from ?? end - 30 * DAY;
    const where = ['downloaded_at < ?'];
    const params: unknown[] = [Math.min(filters.to ?? now + 1, now + 1)];
    if (filters.from !== undefined) { where.push('downloaded_at >= ?'); params.push(filters.from); }
    for (const [field, value] of [['release_key', filters.release], ['platform', filters.platform], ['architecture', filters.architecture], ['source', filters.source]]) {
      if (value) { where.push(`${field} = ?`); params.push(value); }
    }
    const clause = where.join(' AND ');
    const counts = 'COUNT(*) AS total, COUNT(DISTINCT anonymous_client_id) AS unique_count';
    const filtered = `WITH filtered AS (SELECT * FROM download_events WHERE ${clause})`;
    const [totals, daily, releases, sources, platforms, options, first] = await Promise.all([
      this.query(`${filtered} SELECT ${counts},
        COALESCE(SUM(CASE WHEN downloaded_at >= ? THEN 1 ELSE 0 END), 0) AS today,
        COALESCE(SUM(CASE WHEN downloaded_at >= ? THEN 1 ELSE 0 END), 0) AS days7,
        COALESCE(SUM(CASE WHEN downloaded_at >= ? THEN 1 ELSE 0 END), 0) AS days30 FROM filtered`, [...params, day, day - 6 * DAY, day - 29 * DAY]),
      this.query(`${filtered} SELECT CAST((downloaded_at + ${JAKARTA_OFFSET}) / ${DAY} AS BIGINT) AS day_number, ${counts}
        FROM filtered WHERE downloaded_at >= ? AND downloaded_at < ? GROUP BY day_number ORDER BY day_number`, [...params, start, end]),
      this.query(`${filtered} SELECT release_key, version, platform, architecture, release_channel, MIN(published_at) AS published_at, ${counts}
        FROM filtered GROUP BY release_key, version, platform, architecture, release_channel ORDER BY total DESC, release_key LIMIT 1001`, params),
      this.query(`${filtered} SELECT source, ${counts} FROM filtered GROUP BY source ORDER BY total DESC, source`, params),
      this.query(`${filtered} SELECT platform, architecture, ${counts} FROM filtered GROUP BY platform, architecture ORDER BY total DESC, platform, architecture`, params),
      this.query('SELECT DISTINCT release_key, version, platform, architecture, release_channel FROM download_events ORDER BY version, platform, architecture LIMIT 1000', []),
      this.query('SELECT MIN(downloaded_at) AS first_event FROM download_events', []),
    ]);
    const count = (r?: Row) => ({ total: Number(r?.total ?? 0), unique: Number(r?.unique_count ?? 0) });
    const points = new Map(daily.map(row => [Number(row.day_number), count(row)]));
    const days: DownloadReport['daily'] = [];
    for (let time = start; time < end; time += DAY) {
      days.push({ date: localDate(time), ...(points.get(Math.floor((time + JAKARTA_OFFSET) / DAY)) ?? count()) });
    }
    const choices = new Map<string, { id: string; label: string }>();
    const platformChoices = new Set<string>();
    const architectureChoices = new Set<string>();
    for (const row of [...options, ...versions.map(v => ({ ...v, release_key: v.id }))]) {
      choices.set(row.release_key, { id: row.release_key, label: `${row.version} · ${row.platform}/${row.architecture} · ${row.release_channel}` });
      platformChoices.add(row.platform); architectureChoices.add(row.architecture);
    }
    const performance = releases.slice(0, 1000).map(r => ({ releaseKey: r.release_key, version: r.version, platform: r.platform, architecture: r.architecture, channel: r.release_channel, publishedAt: Number(r.published_at), ...count(r) }));
    const seen = new Set(performance.map(r => r.releaseKey));
    for (const v of versions) {
      if (!seen.has(v.id) && (!filters.release || filters.release === v.id) && (!filters.platform || filters.platform === v.platform) && (!filters.architecture || filters.architecture === v.architecture) && performance.length < 1000) {
        performance.push({ releaseKey: v.id, version: v.version, platform: v.platform, architecture: v.architecture, channel: v.release_channel, publishedAt: v.published_at, ...count() });
      }
    }
    return {
      timezone: 'Asia/Jakarta', firstEventAt: first[0].first_event === null ? null : Number(first[0].first_event),
      totals: { ...count(totals[0]), today: Number(totals[0].today), days7: Number(totals[0].days7), days30: Number(totals[0].days30) },
      daily: days, releases: performance,
      sources: sources.map(r => ({ source: r.source, ...count(r) })),
      platforms: platforms.map(r => ({ platform: r.platform, architecture: r.architecture, ...count(r) })),
      options: { releases: [...choices.values()], platforms: [...platformChoices].sort(), architectures: [...architectureChoices].sort() },
      releasesTruncated: releases.length > 1000,
    };
  }
}
