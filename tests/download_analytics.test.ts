import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { beforeAll, beforeEach, afterAll, afterEach, describe, it, expect, vi } from 'vitest';
import { createApp } from '../web/server/src/app.js';
import { runMigrations } from '../web/server/src/database/migrations.js';
import { initializePostgres } from '../web/server/src/db/migrations.js';
import { PostgresDatabase } from '../web/server/src/db/postgres.js';
import { VersionRepository } from '../web/server/src/repositories/versionRepository.js';
import { PostgresVersionRepository } from '../web/server/src/db/repositories/versionRepository.js';
import { UserRepository } from '../web/server/src/repositories/userRepository.js';
import { PostgresUserRepository } from '../web/server/src/db/repositories/userRepository.js';
import { DownloadAnalyticsRepository, DAY, localDayStart } from '../web/server/src/repositories/downloadAnalyticsRepository.js';
import { parseDownloadFilters } from '../web/server/src/routes/downloadAnalytics.routes.js';
import { generateToken } from '../web/server/src/middleware/auth.js';

for (const engine of ['sqlite', 'postgres'] as const) {
  describe.skipIf(engine === 'postgres' && process.env.RUN_LOCAL_POSTGRES_TESTS !== '1')(`Download analytics (${engine})`, () => {
    let sqlite: Database.Database;
    let pg: PostgresDatabase;
    let adminPg: PostgresDatabase;
    let versions: VersionRepository | PostgresVersionRepository;
    let events: DownloadAnalyticsRepository;
    let server: Server;
    let base: string;
    let token: string;
    let userToken: string;
    const schema = 'am_download_' + randomUUID().replaceAll('-', '');
    const sample = (id = 'release-one', version = '1.2.0', overrides = {}) => ({
      id, version, platform: 'win32', architecture: 'x64', release_channel: 'STABLE' as const,
      download_url: 'https://downloads.example.invalid/releases/' + version + '.exe',
      package_hash: 'a'.repeat(64), package_size: 1024, release_notes: 'Test release', mandatory: false,
      published_at: Date.UTC(2026, 0, 1), ...overrides,
    });
    beforeAll(async () => {
      vi.stubEnv('JWT_SECRET', 'download-analytics-test-secret-at-least-32-chars');
      vi.stubEnv('RELEASE_DOWNLOAD_ORIGIN', 'https://downloads.example.invalid');
      if (engine === 'sqlite') {
        sqlite = new Database(':memory:'); sqlite.pragma('foreign_keys = ON'); runMigrations(sqlite);
        versions = new VersionRepository(sqlite); events = DownloadAnalyticsRepository.sqlite(sqlite);
      } else {
        const config = JSON.parse(readFileSync(new URL('../.local-postgres/private/connection.json', import.meta.url), 'utf8'));
        if (config.host !== '127.0.0.1' || config.port !== 55432 || config.database !== 'account_manager_test' || config.user !== 'am_test_owner') throw new Error('Unsafe local test target.');
        const connection = { host: config.host, port: config.port, database: config.database, user: config.user, password: config.password, ssl: false as const, max: 2, connectionTimeoutMillis: 5000 };
        adminPg = new PostgresDatabase(connection);
        await adminPg.query(`CREATE SCHEMA "${schema}"`);
        pg = new PostgresDatabase({ ...connection, options: `-c search_path=${schema} -c timezone=UTC` });
        await initializePostgres(pg);
        versions = new PostgresVersionRepository(pg); events = DownloadAnalyticsRepository.postgres(pg);
      }
      const users = engine === 'sqlite' ? new UserRepository(sqlite) : new PostgresUserRepository(pg);
      for (const role of ['ADMIN', 'USER'] as const) {
        const user = await users.create({ id: role, provider: 'google', provider_user_id: role, email: `${role}@example.invalid`, display_name: role, avatar_url: null, role, status: 'ACTIVE', last_login_at: Date.now() });
        const jwt = generateToken({ id: user.id, email: user.email, role, status: 'ACTIVE' });
        if (role === 'ADMIN') token = jwt; else userToken = jwt;
      }
      const app = engine === 'sqlite' ? createApp({ db: sqlite }) : createApp({ postgres: pg });
      server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
      base = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;
    });
    beforeEach(async () => {
      if (engine === 'sqlite') sqlite.exec('DELETE FROM download_events; DELETE FROM application_versions;');
      else { await pg.query('DELETE FROM download_events'); await pg.query('DELETE FROM application_versions'); }
      await versions.create(sample());
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      if (server) await new Promise<void>(resolve => server.close(() => resolve()));
      sqlite?.close(); await pg?.close();
      if (adminPg) {
        try { if (/^am_download_[a-f0-9]{32}$/.test(schema)) await adminPg.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
        finally { await adminPg.close(); }
      }
      vi.unstubAllEnvs();
    });
    const get = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: 'manual', ...init });
    const report = () => get('/admin/downloads', { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json());

    it('counts repeats as total, deduplicates browser IDs across releases, and redirects without serving bytes', async () => {
      const first = await get('/releases/download/release-one?source=landing-page');
      expect(first.status).toBe(302);
      expect(first.headers.get('location')).toBe(sample().download_url);
      expect(first.headers.get('cache-control')).toBe('no-store');
      const cookie = first.headers.get('set-cookie')!;
      expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Lax/);
      const headers = { cookie: cookie.split(';')[0] };
      await get('/releases/download/release-one?source=landing-page', { headers });
      await versions.create(sample('release-two', '1.3.0', { platform: 'darwin', architecture: 'arm64' }));
      await get('/releases/download/release-two?source=portal', { headers });
      const { data } = await report();
      expect(data.totals).toMatchObject({ total: 3, unique: 1, today: 3, days7: 3, days30: 3 });
      expect(data.releases.map((r: any) => [r.total, r.unique])).toEqual([[2, 1], [1, 1]]);
      expect(data.platforms).toHaveLength(2); expect(data.sources).toHaveLength(2);
      expect(JSON.stringify(data)).not.toContain(headers.cookie.split('=')[1]);
      expect(JSON.stringify(data)).not.toMatch(/anonymous_client_id|user_id|127\.0\.0\.1/);
      await get('/releases/download/release-one');
      expect((await report()).data.totals.unique).toBe(2);
    });

    it('does not count HEAD, prefetch, metadata, missing releases, unsafe URLs, or unpublished releases', async () => {
      expect((await get('/releases/download/release-one', { method: 'HEAD' })).status).toBe(302);
      expect((await get('/releases/download/release-one', { headers: { 'Sec-Purpose': 'prefetch;prerender' } })).status).toBe(204);
      await get('/public/releases/latest');
      expect((await get('/releases/download/missing')).status).toBe(404);
      await versions.create(sample('unsafe', '2.0.0', { download_url: 'https://attacker.invalid/file.exe' }));
      expect((await get('/releases/download/unsafe')).status).toBe(404);
      await versions.create(sample('future', '3.0.0', { published_at: Date.now() + DAY }));
      expect((await get('/releases/download/future')).status).toBe(404);
      expect((await report()).data.totals.total).toBe(0);
    });

    it('ignores untrusted attribution and user data and rotates malformed anonymous IDs', async () => {
      const res = await get('/releases/download/release-one?source=https://private.invalid/email&user_id=ADMIN&version=fake', { headers: { cookie: 'am_download_client=not-valid', 'x-forwarded-for': '198.51.100.23' } });
      expect(res.headers.get('set-cookie')).not.toContain('not-valid');
      const rows = engine === 'sqlite' ? sqlite.prepare('SELECT * FROM download_events').all() : (await pg.query('SELECT * FROM download_events')).rows;
      expect(rows[0]).toMatchObject({ user_id: null, version: '1.2.0', source: 'direct' });
      expect(JSON.stringify(rows)).not.toContain('198.51.100.23');
    });

    it('keeps download working when event persistence fails and emits no private error data', async () => {
      vi.spyOn(DownloadAnalyticsRepository.prototype, 'record').mockRejectedValueOnce(new Error('private database detail'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect((await get('/releases/download/release-one')).status).toBe(302);
      expect(warn).toHaveBeenCalledOnce();
      expect(JSON.stringify(warn.mock.calls)).not.toContain('private database detail');
      expect((await report()).data.totals.total).toBe(0);
    });

    it('protects aggregation and validates filter inputs', async () => {
      expect((await get('/admin/downloads')).status).toBe(401);
      expect((await get('/admin/downloads', { headers: { Authorization: `Bearer ${userToken}` } })).status).toBe(403);
      for (const query of ['from=2026-02-30&to=2026-03-01', 'source=bad', 'platform=x&platform=y', 'from=2026-01-01', 'to=2099-01-01&from=2098-12-01', 'release=x%27%20OR%201%3D1&bad=x']) {
        expect((await get('/admin/downloads?' + query, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(400);
      }
      expect((await get('/admin/downloads', { headers: { Authorization: `Bearer ${token}` } })).headers.get('cache-control')).toBe('no-store');
    });

    it('uses Jakarta calendar days, inclusive start/exclusive end, distinct uniques and zero-filled dates', async () => {
      const now = Date.parse('2026-09-21T18:00:00+07:00');
      const day = localDayStart(now);
      const v = (await versions.findById('release-one'))!;
      for (const [i, time] of [day - 30 * DAY, day - 29 * DAY, day - 6 * DAY, day - 1, day, now].entries()) {
        await events.record('event' + i, v, 'same-client', 'promo', time);
      }
      const data = await events.report({}, await versions.listAll(), now);
      expect(data.totals).toEqual({ total: 6, unique: 1, today: 2, days7: 4, days30: 5 });
      expect(data.daily).toHaveLength(30);
      expect(data.daily.at(-1)).toEqual({ date: '2026-09-21', total: 2, unique: 1 });
      expect(data.daily.at(-2)).toEqual({ date: '2026-09-20', total: 1, unique: 1 });
      expect(data.daily.at(-3)?.total).toBe(0);
      const filters = parseDownloadFilters({ from: '2026-09-20', to: '2026-09-20', source: 'promo' }, now);
      expect((await events.report(filters, await versions.listAll(), now)).totals).toEqual({ total: 1, unique: 1, today: 0, days7: 1, days30: 1 });
      expect((await events.report({ source: 'portal' }, await versions.listAll(), now)).totals.total).toBe(0);
    });

    it('preserves release snapshots on deletion and supports historical release filters', async () => {
      await get('/releases/download/release-one');
      await versions.delete('release-one');
      const data = await events.report({ release: 'release-one' }, []);
      expect(data.totals.total).toBe(1);
      expect(data.releases[0]).toMatchObject({ releaseKey: 'release-one', version: '1.2.0' });
      const row = engine === 'sqlite' ? sqlite.prepare('SELECT release_id FROM download_events').get() : (await pg.query('SELECT release_id FROM download_events')).rows[0];
      expect(row).toEqual({ release_id: null });
    });

    it('publishes stable release IDs and applies migrations idempotently', async () => {
      const metadata = await (await get('/public/releases/latest')).json();
      expect(metadata.data.release.id).toBe('release-one');
      await get('/releases/download/release-one');
      if (engine === 'sqlite') expect(runMigrations(sqlite).applied).toEqual([]);
      else await initializePostgres(pg);
      expect((await report()).data.totals.total).toBe(1);
    });
  });
}
