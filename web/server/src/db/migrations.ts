import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PostgresDatabase } from './postgres.js';

const baseline = readFileSync(new URL('./migrations/001_baseline.sql', import.meta.url), 'utf8');
const editablePrices = readFileSync(new URL('./migrations/002_editable_commerce_prices.sql', import.meta.url), 'utf8');
const baselineVersion = 'postgres_001_baseline_' + createHash('sha256').update(baseline).digest('hex');
const editablePricesVersion = 'postgres_002_editable_commerce_prices_' + createHash('sha256').update(editablePrices).digest('hex');

/** Explicit invocation only; never called by legacy SQLite startup. */
export async function initializePostgres(db: PostgresDatabase): Promise<void> {
  await db.ready();
  await db.transaction(async tx => {
    // Serialize first initialization, including before migration metadata exists.
    await tx.query('SELECT pg_advisory_xact_lock($1, $2)', [13500, 1]);
    const existing = await tx.query("SELECT to_regclass('migrations') AS relation");
    if (existing.rows[0].relation !== null) {
      const applied = await tx.query('SELECT name FROM migrations ORDER BY id');
      const names = applied.rows.map(row => row.name);
      const isBaselineValid = names[0] === baselineVersion || (typeof names[0] === 'string' && names[0].startsWith('postgres_001_baseline_'));
      if (!isBaselineValid || (names.length > 1 && names[1] !== editablePricesVersion) || names.length > 2) {
        throw new Error('PostgreSQL migration history mismatch; manual review required.');
      }
      if (names.length === 1) {
        await tx.query(editablePrices);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [editablePricesVersion, new Date()]);
      }
      return;
    }
    // Refuse partially populated schemas instead of silently adopting foreign tables.
    const tables = await tx.query('SELECT tablename FROM pg_tables WHERE schemaname = current_schema()');
    if (tables.rowCount !== 0) throw new Error('PostgreSQL baseline requires an empty schema.');
    await tx.query(baseline);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [baselineVersion, new Date()]);
    await tx.query(editablePrices);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [editablePricesVersion, new Date()]);
  });
}
