import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PostgresDatabase } from './postgres.js';

const baseline = readFileSync(new URL('./migrations/001_baseline.sql', import.meta.url), 'utf8');
const version = 'postgres_001_baseline_' + createHash('sha256').update(baseline).digest('hex');

/** Explicit invocation only; never called by legacy SQLite startup. */
export async function initializePostgres(db: PostgresDatabase): Promise<void> {
  await db.ready();
  await db.transaction(async tx => {
    // Serialize first initialization, including before migration metadata exists.
    await tx.query('SELECT pg_advisory_xact_lock($1, $2)', [13500, 1]);
    const existing = await tx.query("SELECT to_regclass('migrations') AS relation");
    if (existing.rows[0].relation !== null) {
      const applied = await tx.query('SELECT name FROM migrations ORDER BY id');
      if (applied.rows.length !== 1 || applied.rows[0].name !== version) {
        throw new Error('PostgreSQL migration history mismatch; manual review required.');
      }
      return;
    }
    // Refuse partially populated schemas instead of silently adopting foreign tables.
    const tables = await tx.query('SELECT tablename FROM pg_tables WHERE schemaname = current_schema()');
    if (tables.rowCount !== 0) throw new Error('PostgreSQL baseline requires an empty schema.');
    await tx.query(baseline);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [version, new Date()]);
  });
}
