import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PostgresDatabase } from '../web/server/src/db/postgres.js';
import { initializePostgres } from '../web/server/src/db/migrations.js';
import { PostgresWebSessionRepository } from '../web/server/src/db/repositories/webSessionRepository.js';
import { PostgresWebOAuthStateRepository } from '../web/server/src/db/repositories/webOAuthStateRepository.js';

describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== '1')('PostgreSQL audited baseline', () => {
  let db: PostgresDatabase;
  let admin: PostgresDatabase;
  const schema = 'am_test_' + randomUUID().replaceAll('-', '');
  beforeAll(async () => {
    const config = JSON.parse(readFileSync(new URL('../.local-postgres/private/connection.json', import.meta.url), 'utf8'));
    if (config.host !== '127.0.0.1' || config.port !== 55432 || config.database !== 'account_manager_test' || config.user !== 'am_test_owner') throw new Error('Unsafe test target.');
    const connection = { host: '127.0.0.1', port: 55432, database: 'account_manager_test', user: 'am_test_owner', password: config.password, ssl: false as const, max: 2, connectionTimeoutMillis: 5000 };
    admin = new PostgresDatabase(connection);
    if (!/^am_test_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema.');
    await admin.query(`CREATE SCHEMA "${schema}"`);
    db = new PostgresDatabase({ ...connection, options: `-c search_path=${schema} -c timezone=UTC` });
    await initializePostgres(db);
  });
  afterAll(async () => {
    await db?.close();
    if (admin) {
      try {
        if (!/^am_test_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe cleanup.');
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally { await admin.close(); }
    }
  });
  it('contains all 16 tables and exactly the audited 158 columns', async () => {
    const audit = JSON.parse(readFileSync(new URL('../web/server/audits/PHASE13_5A-INVENTORY.json', import.meta.url), 'utf8'));
    const columns = (await db.query('SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=$1', [schema])).rows;
    expect(columns).toHaveLength(158);
    expect([...new Set(columns.map(c => c.table_name))].sort()).toEqual(audit.startupTables);
    for (const table of audit.schema) expect(columns.filter(c => c.table_name === table.name).map(c => c.column_name).sort()).toEqual(table.columns.map((c: {name: string}) => c.name).sort());
  });
  it('creates all 22 explicit indexes and 49 total including PostgreSQL identity PK', async () => {
    const indexes = (await db.query('SELECT indexname FROM pg_indexes WHERE schemaname=$1', [schema])).rows;
    expect(indexes.filter(i => i.indexname.startsWith('idx_'))).toHaveLength(22);
    expect(indexes).toHaveLength(49);
  });
  it('has native booleans and timezone timestamps', async () => {
    const columns = (await db.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1', [schema])).rows;
    expect(columns.filter(c => c.data_type === 'boolean')).toHaveLength(7);
    expect(columns.filter(c => c.column_name.endsWith('_at')).every(c => c.data_type === 'timestamp with time zone')).toBe(true);
  });
  it('is idempotent under concurrent initialization', async () => {
    await Promise.all([initializePostgres(db), initializePostgres(db)]);
    expect((await db.query('SELECT COUNT(*)::integer AS count FROM migrations')).rows[0].count).toBe(1);
  });
  it('enforces foreign keys', async () => {
    await expect(db.query('INSERT INTO user_resources VALUES ($1,$2,$3,$4,$5)', ['resource', 'absent', 'account', 'test', new Date()])).rejects.toMatchObject({ code: 'DATABASE_REFERENCE' });
  });
  it('enforces safe enum checks', async () => {
    await expect(db.query('INSERT INTO sales_channels VALUES ($1,$2,$3,$4,$5,$5)', ['channel', 'TEST', 'Test', 'INVALID', new Date()])).rejects.toMatchObject({ code: 'DATABASE_ERROR' });
  });
  it('does not add a unique unstarted-claim predicate', async () => {
    const indexes = await db.query("SELECT indexdef FROM pg_indexes WHERE schemaname=$1 AND tablename='licenses'", [schema]);
    expect(indexes.rows.some(row => /WHERE/i.test(row.indexdef))).toBe(false);
  });
  it('enforces allocation uniqueness unconditionally', async () => {
    const constraints = await db.query("SELECT pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname=$1 AND c.contype='u'", [schema]);
    expect(constraints.rows.some(row => row.definition === 'UNIQUE (license_id)')).toBe(true);
  });
  it('consumes OAuth state only once under real concurrent requests', async () => {
    const states = new PostgresWebOAuthStateRepository(db);
    await states.create({ id: 'state', state_hash: 'state-hash', encrypted_pkce_verifier: 'synthetic-ciphertext', return_to: '/portal', created_at: 0, expires_at: 10000, used_at: null });
    const outcomes = await Promise.all([states.consume('state-hash', 1000), states.consume('state-hash', 1000)]);
    expect(outcomes.map(r => r.status).sort()).toEqual(['used', 'valid']);
    expect(outcomes.find(r => r.status === 'valid')).toMatchObject({ record: { created_at: 0, used_at: 1000, expires_at: 10000 } });
    expect(await states.consume('missing', 1000)).toEqual({ status: 'missing' });
    expect(await states.cleanup(1000)).toBe(1);
  });
  it('persists and revokes sessions without altering epoch/null contracts', async () => {
    await db.query(`INSERT INTO users (id,provider_user_id,email,display_name,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$5)`, ['session-user','synthetic-google-id','test@example.invalid','Test',new Date(0)]);
    const sessions = new PostgresWebSessionRepository(db);
    const input = { id: 'session', user_id: 'session-user', token_hash: 'synthetic-hash', csrf_secret_hash: 'csrf-hash', created_at: 0, last_used_at: 0, expires_at: 10000, revoked_at: null };
    expect(await sessions.create(input)).toEqual(input);
    expect(await sessions.findByTokenHash(input.token_hash)).toEqual(input);
    await sessions.updateLastUsed(input.id, 1234);
    await sessions.updateCsrfHash(input.id, 'rotated-hash');
    expect(await sessions.findById(input.id)).toMatchObject({ last_used_at: 1234, csrf_secret_hash: 'rotated-hash' });
    expect(await sessions.revokeAllForUser(input.user_id, 2000)).toBe(1);
    await sessions.updateLastUsed(input.id, 3000);
    await sessions.updateCsrfHash(input.id, 'must-not-rotate');
    expect(await sessions.findById(input.id)).toMatchObject({ revoked_at: 2000, last_used_at: 1234, csrf_secret_hash: 'rotated-hash' });
    expect(await sessions.revoke(input.id, 4000)).toBe(true);
    expect((await sessions.findById(input.id))?.revoked_at).toBe(2000);
    expect(await sessions.cleanup(10001)).toBe(1);
  });
});
