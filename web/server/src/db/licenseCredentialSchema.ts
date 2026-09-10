import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import type { PostgresDatabase, SqlClient } from "./postgres.js";
import { credentialColumns } from "../services/licenseMigrationPreflight.js";
const readSql = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const files = ["001_baseline", "002_editable_commerce_prices", "003_license_credential_encryption"];
const sql = files.map(file => readSql(`./migrations/${file}.sql`));
export const credentialMigrationHistory = files.map((file, i) => `postgres_${file}_${createHash('sha256').update(sql[i]).digest('hex')}`);
export const requiredCredentialMigration = credentialMigrationHistory[2];
const convergenceSql = readSql('./migrations/004_schema_convergence.sql');
export const schemaConvergenceVersion = 'postgres_004_schema_convergence_' + createHash('sha256').update(convergenceSql).digest('hex');
function availableMigrations() {
  return readdirSync(new URL("./migrations/", import.meta.url)).filter(name => /^\d+_[a-z0-9_]+\.sql$/.test(name)).map(name =>
    `postgres_${name.slice(0, -4)}_${createHash("sha256").update(readSql(`./migrations/${name}`)).digest("hex")}`);
}
/** Additive bug-reports migration version (005); undefined only if the SQL file is absent. */
export const bugReportsVersion: string | undefined =
  availableMigrations().find(name => name.startsWith("postgres_005_bug_reports_"));
export async function inspectCredentialSchema(tx: SqlClient, catalog = availableMigrations()) {
  const relation = (await tx.query("SELECT to_regclass('migrations') AS migrations, to_regclass('licenses') AS licenses")).rows[0];
  const blocked = { REQUIRED_MIGRATION: requiredCredentialMigration, STATUS: "BLOCKED", UNRELATED_PENDING_MIGRATIONS: [] as string[] };
  if (!relation.migrations || !relation.licenses) return blocked;
  const names = (await tx.query("SELECT name FROM migrations ORDER BY id")).rows.map(r => r.name);
  // 005 is deliberately NOT in `known`: when recorded it is simply applied;
  // when absent from history it must surface as a pending migration.
  const known = [...credentialMigrationHistory, schemaConvergenceVersion];
  const unrelated = catalog.filter(name => !known.includes(name) && !names.includes(name));
  blocked.UNRELATED_PENDING_MIGRATIONS = unrelated;
    if (names[0] !== credentialMigrationHistory[0] || names[1] !== credentialMigrationHistory[1] || names.length > 5 || (names.length >= 3 && names[2] !== requiredCredentialMigration) || (names.length === 4 && names[3] !== schemaConvergenceVersion) || (names.length === 5 && (!bugReportsVersion || names[4] !== bugReportsVersion))) return blocked;
  const cols = (await tx.query("SELECT attname, format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = 'licenses'::regclass AND attnum > 0 AND NOT attisdropped")).rows;
  // Base shape follows the restored original 001: license_key itself is a 004
  // convergence addition, so its absence must not deadlock the narrow path.
  if (!['id', 'license_key_hash'].every(c => cols.some(r => r.attname === c))) return blocked;
  const encryptionCols = cols.filter(r => credentialColumns.includes(r.attname));
  const constraints = (await tx.query("SELECT conname, convalidated, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'licenses'::regclass")).rows;
  const constraintNames = ["licenses_encrypted_credential_complete", "licenses_encryption_version_positive"];
  const normalize = (value: string) => value.toLowerCase().replace(/[\s()]/g, "");
  const expectedDefinitions = [
    `CHECK ((${credentialColumns.map(c => `${c} IS NULL`).join(" AND ")}) OR (${credentialColumns.map(c => `${c} IS NOT NULL`).join(" AND ")}))`,
    "CHECK (license_key_encryption_version IS NULL OR license_key_encryption_version > 0)",
  ].map(normalize);
  const applied = names.length === 3 || names.length === 4 || names.length === 5;
  if (applied) {
    if (encryptionCols.length !== 4 || encryptionCols.some(r => r.type !== (r.attname === "license_key_encryption_version" ? "integer" : "text")) || !constraintNames.every((name, i) => constraints.some(r => r.conname === name && r.convalidated && normalize(r.definition) === expectedDefinitions[i]))) return blocked;
  } else if (encryptionCols.length || constraints.some(r => constraintNames.includes(r.conname))) return blocked;
  return { REQUIRED_MIGRATION: requiredCredentialMigration, STATUS: applied ? "APPLIED" : "PENDING", UNRELATED_PENDING_MIGRATIONS: unrelated };
}
/** Applies the reviewed 004 convergence file only; requires 003 already recorded. */
export async function applyConvergenceOnly(db: PostgresDatabase) {
  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1, $2)", [13500, 1]);
    const before = await inspectCredentialSchema(tx);
    if (before.STATUS === "BLOCKED") throw new Error("CREDENTIAL_SCHEMA_PREREQUISITE_FAILED");
    const names = (await tx.query<{ name: string }>("SELECT name FROM migrations ORDER BY id")).rows.map(r => r.name);
    if (names.length === 4 || names.length === 5) return "ALREADY_APPLIED";
    if (names.length !== 3) throw new Error("CREDENTIAL_SCHEMA_PREREQUISITE_FAILED");
    await tx.query(convergenceSql);
    await tx.query("INSERT INTO migrations (name, applied_at) VALUES ($1, $2)", [schemaConvergenceVersion, new Date()]);
    const converged = (await tx.query("SELECT to_regclass('feedbacks') AS feedbacks")).rows[0];
    if (!converged.feedbacks || (await inspectCredentialSchema(tx)).STATUS !== "APPLIED") throw new Error("CREDENTIAL_SCHEMA_VERIFY_FAILED");
    return "APPLIED";
  });
}
/** Applies exactly one reviewed SQL file; never invokes application initialization. */
export async function applyCredentialSchemaOnly(db: PostgresDatabase) {
  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1, $2)", [13500, 1]);
    const before = await inspectCredentialSchema(tx);
    if (before.STATUS === "BLOCKED") throw new Error("CREDENTIAL_SCHEMA_PREREQUISITE_FAILED");
    if (before.STATUS === "APPLIED") return "ALREADY_APPLIED";
    await tx.query(sql[2]);
    await tx.query("INSERT INTO migrations (name, applied_at) VALUES ($1, $2)", [requiredCredentialMigration, new Date()]);
    if ((await inspectCredentialSchema(tx)).STATUS !== "APPLIED") throw new Error("CREDENTIAL_SCHEMA_VERIFY_FAILED");
    return "APPLIED";
  });
}
