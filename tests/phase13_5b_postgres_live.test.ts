import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PostgresDatabase, PersistenceError, fromTimestamp } from '../web/server/src/db/postgres.js';

// Explicit opt-in; never reads DATABASE_URL or application data.
describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== '1')('isolated PostgreSQL transaction boundary', () => {
  it('commits, rolls back, preserves types and sanitizes constraint errors', async () => {
    const config = JSON.parse(readFileSync(new URL('../.local-postgres/private/connection.json', import.meta.url), 'utf8'));
    if (config.host !== '127.0.0.1' || config.port !== 55432 || config.database !== 'account_manager_test' || config.user !== 'am_test_owner') {
      throw new Error('Unexpected test database; refusing connection.');
    }
    const db = new PostgresDatabase({ host: '127.0.0.1', port: 55432, database: 'account_manager_test',
      user: 'am_test_owner', password: config.password, ssl: false, max: 1, connectionTimeoutMillis: 5000 });
    try {
      await db.ready();
      // Session-local temporary table: cannot collide with or modify persistent tables.
      await db.query('CREATE TEMP TABLE persistence_probe (id text PRIMARY KEY, enabled boolean, clock timestamptz(3), marker text)');
      const marker = "'; DROP TABLE users; --";
      await db.transaction(async tx => {
        await tx.query('INSERT INTO persistence_probe VALUES ($1,$2,$3,$4)', ['kept', true, new Date(0), marker]);
      });
      const row = (await db.query('SELECT * FROM persistence_probe WHERE id=$1', ['kept'])).rows[0];
      expect(row.enabled).toBe(true);
      expect(fromTimestamp(row.clock)).toBe(0);
      expect(row.marker).toBe(marker);
      await expect(db.transaction(async tx => {
        await tx.query('INSERT INTO persistence_probe VALUES ($1,$2,$3,$4)', ['rolled-back', false, null, 'test']);
        throw new Error('business denial');
      })).rejects.toThrow('business denial');
      expect((await db.query('SELECT * FROM persistence_probe WHERE id=$1', ['rolled-back'])).rowCount).toBe(0);
      let failure: unknown;
      try {
        await db.transaction(async tx => {
          await tx.query('INSERT INTO persistence_probe (id) VALUES ($1)', ['kept']);
        });
      } catch (error) { failure = error; }
      expect(failure).toBeInstanceOf(PersistenceError);
      expect(failure).toMatchObject({ code: 'DATABASE_CONFLICT' });
      expect(String(failure)).not.toMatch(/persistence_probe|secret|23505/);
      await db.ready();
      expect((await db.query('SELECT COUNT(*)::integer AS total FROM persistence_probe')).rows[0].total).toBe(1);
    } finally { await db.close(); }
  });
});
