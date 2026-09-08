import { PostgresDatabase, postgresConfig } from "../src/db/postgres.js";
import { inspectCredentialSchema, applyCredentialSchemaOnly, applyConvergenceOnly } from "../src/db/licenseCredentialSchema.js";
import { migratePostgresPlaintextLicenseCredentials } from "../src/services/licenseCredentialMigrationService.js";
import { inspectLicenseInventory } from "../src/services/licenseMigrationPreflight.js";
import { requireMigrationWriteIntent, validateMigrationTarget, verifyMigrationIdentity } from "../src/services/licenseMigrationGates.js";

// No dotenv: require an explicitly supplied server environment.
async function main() {
  const args = new Set(process.argv.slice(2));
  const modes = ["--preflight", "--dry-run", "--apply-schema", "--apply-convergence", "--execute"].filter(a => args.has(a));
  const permitted = ["--preflight", "--dry-run", "--apply-schema", "--apply-convergence", "--execute", "--scope=test", "--scope=production", "--confirm-key-recovery-ready", "--confirm-production-license-migration"];
  if (modes.length !== 1 || [...args].some(a => !permitted.includes(a))) throw new Error("EXPLICIT_SINGLE_MODE_REQUIRED");
  const mode = modes[0];
  const write = mode === "--execute" || mode === "--apply-schema" || mode === "--apply-convergence";
  validateMigrationTarget(process.env);
  if (write) requireMigrationWriteIntent(args, process.env);
  const db = new PostgresDatabase(postgresConfig(process.env));
  try {
    const preflight = await db.transaction(async tx => {
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
      const identity = await verifyMigrationIdentity(tx, process.env);
      const schema = await inspectCredentialSchema(tx);
      if (schema.STATUS === "BLOCKED") return { DATABASE_IDENTITY: identity, SCHEMA: schema, EXECUTION_ALLOWED: "NO" };
      const inventory = await inspectLicenseInventory(tx, process.env.LICENSE_ENCRYPTION_KEY, mode !== "--preflight");
      return { ...inventory, DATABASE_IDENTITY: identity, SCHEMA: schema,
        EXECUTION_ALLOWED: inventory.EXECUTION_ALLOWED === "YES" && schema.STATUS === "APPLIED" ? "YES" : "NO" };
    });
    console.log(JSON.stringify(preflight));
    if (mode === "--apply-schema") {
      if (preflight.SCHEMA.STATUS === "BLOCKED" || !("STATUS" in preflight) || preflight.STATUS !== "PASS") throw new Error("PREFLIGHT_BLOCKED");
      console.log(JSON.stringify({ SCHEMA: await applyCredentialSchemaOnly(db) }));
    } else if (mode === "--apply-convergence") {
      if (preflight.SCHEMA.STATUS === "BLOCKED" || !("STATUS" in preflight) || preflight.STATUS !== "PASS") throw new Error("PREFLIGHT_BLOCKED");
      console.log(JSON.stringify({ SCHEMA: await applyConvergenceOnly(db) }));
    } else if (mode === "--execute") {
      if (preflight.EXECUTION_ALLOWED !== "YES") throw new Error("PREFLIGHT_BLOCKED");
      const summary = await migratePostgresPlaintextLicenseCredentials(db);
      console.log(JSON.stringify(summary));
      if (summary.failures.length) process.exitCode = 1;
    } else if (preflight.EXECUTION_ALLOWED !== "YES") process.exitCode = 1;
  } finally { await db.close(); }
}
const safeCodes = new Set(["PRODUCTION_IDENTITY_VERIFICATION_FAILED", "EXPLICIT_SINGLE_MODE_REQUIRED", "EXPLICIT_WRITE_MODE_REQUIRED", "EXPLICIT_SCOPE_REQUIRED", "KEY_RECOVERY_ACKNOWLEDGEMENT_REQUIRED", "LICENSE_ENCRYPTION_KEY_INVALID", "PRODUCTION_CONFIRMATION_REQUIRED", "LICENSE_KEY_SEPARATION_FAILED", "PREFLIGHT_BLOCKED", "CREDENTIAL_SCHEMA_PREREQUISITE_FAILED", "CREDENTIAL_SCHEMA_VERIFY_FAILED"]);
main().catch(error => {
  const code = error instanceof Error && safeCodes.has(error.message) ? error.message : "MIGRATION_GATE_OR_EXECUTION_FAILED";
  console.error(JSON.stringify({ STATUS: "BLOCKED", ERROR: code }));
  process.exitCode = 1;
});
