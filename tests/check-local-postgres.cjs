// Connectivity probe only: never reads application env or connects to a remote host.
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
async function main() {
  const config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.local-postgres/private/connection.json'), 'utf8'));
  if (config.host !== '127.0.0.1' || config.port !== 55432 || config.database !== 'account_manager_test' || config.user !== 'am_test_owner') throw new Error('Unexpected local test target; refusing connection.');
  const pool = new Pool({ host: '127.0.0.1', port: 55432, database: 'account_manager_test', user: 'am_test_owner', password: config.password, ssl: false, max: 2, connectionTimeoutMillis: 5000 });
  try {
    const result = await pool.query('SELECT current_database() AS database, current_user AS username, current_setting($1) AS version', ['server_version']);
    const role = await pool.query('SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname=current_user');
    if (Object.values(role.rows[0]).some(Boolean)) throw new Error('Test role has unexpected elevated privileges.');
    const settings = await pool.query('SELECT current_setting($1) AS timezone, current_setting($2) AS listen_addresses', ['TimeZone', 'listen_addresses']);
    if (settings.rows[0].timezone !== 'UTC' || settings.rows[0].listen_addresses !== '127.0.0.1') throw new Error('Unexpected local server timezone or listener.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('CREATE TEMP TABLE local_setup_probe (id integer PRIMARY KEY, marker text) ON COMMIT DROP');
      await client.query('INSERT INTO local_setup_probe VALUES ($1,$2)', [1, 'isolated-test']);
      const checked = await client.query('SELECT marker FROM local_setup_probe WHERE id=$1', [1]);
      if (checked.rows[0].marker !== 'isolated-test') throw new Error('Parameterized query probe failed.');
      await client.query('ROLLBACK');
      const rollbackCheck = await client.query('SELECT to_regclass($1) AS table_name', ['pg_temp.local_setup_probe']);
      if (rollbackCheck.rows[0].table_name !== null) throw new Error('Rollback did not remove the test table.');
    } finally { client.release(); }
    console.log(JSON.stringify({ status: 'PASS', ...result.rows[0], ...settings.rows[0], role: 'non-superuser test database owner', checks: ['connection', 'parameterized query', 'transaction rollback', 'role privileges', 'UTC', 'loopback only'] }));
  } finally { await pool.end(); }
}
main().catch(() => { console.error('Local PostgreSQL verification failed; no credentials printed.'); process.exitCode = 1; });
