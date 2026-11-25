import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PostgresDatabase } from './postgres.js';
import { downloadAnalyticsSchema } from '../database/downloadAnalyticsSchema.js';

const readSql = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const baseline = readSql('./migrations/001_baseline.sql');
const editablePrices = readSql('./migrations/002_editable_commerce_prices.sql');
const licenseCredentialEncryption = readSql('./migrations/003_license_credential_encryption.sql');
const schemaConvergence = readSql('./migrations/004_schema_convergence.sql');
const bugReports = readSql('./migrations/005_bug_reports.sql');
const baselineVersion = 'postgres_001_baseline_' + createHash('sha256').update(baseline).digest('hex');
const editablePricesVersion = 'postgres_002_editable_commerce_prices_' + createHash('sha256').update(editablePrices).digest('hex');
const licenseCredentialEncryptionVersion = 'postgres_003_license_credential_encryption_' + createHash('sha256').update(licenseCredentialEncryption).digest('hex');
const schemaConvergenceVersion = 'postgres_004_schema_convergence_' + createHash('sha256').update(schemaConvergence).digest('hex');
const bugReportsVersion = 'postgres_005_bug_reports_' + createHash('sha256').update(bugReports).digest('hex');
const downloadsVersion = 'postgres_006_download_analytics_' + createHash('sha256').update(downloadAnalyticsSchema).digest('hex');
const studioQuota = readSql('./migrations/007_studio_quota.sql');
const studioQuotaVersion = 'postgres_007_studio_quota_' + createHash('sha256').update(studioQuota).digest('hex');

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
      if (!isBaselineValid || (names.length > 1 && names[1] !== editablePricesVersion) || (names.length > 2 && names[2] !== licenseCredentialEncryptionVersion) || (names.length > 3 && names[3] !== schemaConvergenceVersion) || (names.length > 4 && names[4] !== bugReportsVersion) || (names.length > 5 && names[5] !== downloadsVersion) || (names.length > 6 && names[6] !== studioQuotaVersion) || names.length > 7) {
        throw new Error('PostgreSQL migration history mismatch; manual review required.');
      }
      if (names.length === 1) {
        await tx.query(editablePrices);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [editablePricesVersion, new Date()]);
      }
      if (names.length <= 2) {
        await tx.query(licenseCredentialEncryption);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [licenseCredentialEncryptionVersion, new Date()]);
      }
      if (names.length <= 3) {
        await tx.query(schemaConvergence);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [schemaConvergenceVersion, new Date()]);
      }
      if (names.length <= 4) {
        await tx.query(bugReports);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [bugReportsVersion, new Date()]);
      }
      if (names.length <= 5) {
        await tx.query(downloadAnalyticsSchema);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [downloadsVersion, new Date()]);
      }
      if (names.length <= 6) {
        await tx.query(studioQuota);
        await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [studioQuotaVersion, new Date()]);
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
    await tx.query(licenseCredentialEncryption);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [licenseCredentialEncryptionVersion, new Date()]);
    await tx.query(schemaConvergence);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [schemaConvergenceVersion, new Date()]);
    await tx.query(bugReports);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [bugReportsVersion, new Date()]);
    await tx.query(downloadAnalyticsSchema);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [downloadsVersion, new Date()]);
    await tx.query(studioQuota);
    await tx.query('INSERT INTO migrations (name, applied_at) VALUES ($1, $2)', [studioQuotaVersion, new Date()]);
  });
}
