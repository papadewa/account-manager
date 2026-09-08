import type { SqlClient } from "../db/postgres.js";
import { licenseEncryptionKeyReadiness } from "../security/licenseCredentialCrypto.js";
const identityFailure = () => new Error("PRODUCTION_IDENTITY_VERIFICATION_FAILED");
export function validateMigrationTarget(env: NodeJS.ProcessEnv) {
  let url: URL;
  try { url = new URL(env.DATABASE_URL || ""); } catch { throw identityFailure(); }
  if (env.DB_ENGINE !== "postgres" || !["postgres:", "postgresql:"].includes(url.protocol) || url.search || url.hash) throw identityFailure();
  if (!env.LICENSE_MIGRATION_EXPECTED_HOST || !env.LICENSE_MIGRATION_EXPECTED_DATABASE || !env.LICENSE_MIGRATION_EXPECTED_USER || url.hostname !== env.LICENSE_MIGRATION_EXPECTED_HOST || decodeURIComponent(url.pathname.slice(1)) !== env.LICENSE_MIGRATION_EXPECTED_DATABASE || decodeURIComponent(url.username) !== env.LICENSE_MIGRATION_EXPECTED_USER) throw identityFailure();
  if (env.DB_SCOPE === "production") {
    if (env.NODE_ENV !== "production" || env.DATABASE_SSL !== "true" || env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "true") throw identityFailure();
  } else if (env.DB_SCOPE !== "test" || env.NODE_ENV !== "test" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw identityFailure();
  return { DATABASE_ENGINE: "postgres", SCOPE: env.DB_SCOPE, EXPECTED_TARGET_MATCH: "YES" };
}
export async function verifyMigrationIdentity(tx: SqlClient, env: NodeJS.ProcessEnv) {
  const configured = validateMigrationTarget(env);
  const identity = (await tx.query("SELECT current_database() AS database, session_user AS role, current_schema() AS schema, (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls")).rows[0];
  if (!env.LICENSE_MIGRATION_EXPECTED_ROLE || identity.database !== env.LICENSE_MIGRATION_EXPECTED_DATABASE || identity.role !== env.LICENSE_MIGRATION_EXPECTED_ROLE || identity.schema !== "public") throw identityFailure();
  if (env.DB_SCOPE !== "production") return { ...configured, SERVER_IDENTITY_MATCH: "YES", TLS_VERIFIED: "TEST_ONLY" };
  if (identity.tls === true) return { ...configured, SERVER_IDENTITY_MATCH: "YES", TLS_VERIFIED: "YES" };
  // Supabase pooler (Supavisor) reports per-session TLS state as false/NULL
  // even over client-verified TLS, so a bare `tls !== true` check can never
  // pass there. Accept the pooler representation ONLY with corroboration:
  // client-enforced verified TLS is mandatory on this path (validateMigrationTarget
  // rejects production without NODE_ENV=production, DATABASE_SSL=true and
  // DATABASE_SSL_REJECT_UNAUTHORIZED=true, and node-postgres fails closed when
  // the server refuses SSL, so a plaintext session can never reach this query),
  // AND the server endpoint must report TLS enabled. Anything else fails.
  if (env.DATABASE_SSL !== "true" || env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "true") throw identityFailure();
  let serverTls = "";
  try {
    serverTls = String((await tx.query("SHOW ssl")).rows[0]?.ssl ?? "").toLowerCase();
  } catch { throw identityFailure(); }
  if (serverTls !== "on") throw identityFailure();
  return { ...configured, SERVER_IDENTITY_MATCH: "YES", TLS_VERIFIED: "YES" };
}
export function requireMigrationWriteIntent(args: Set<string>, env: NodeJS.ProcessEnv) {
  if (!["--execute", "--apply-schema", "--apply-convergence"].some(a => args.has(a))) throw new Error("EXPLICIT_WRITE_MODE_REQUIRED");
  if (!args.has(`--scope=${env.DB_SCOPE}`)) throw new Error("EXPLICIT_SCOPE_REQUIRED");
  if (!args.has("--confirm-key-recovery-ready")) throw new Error("KEY_RECOVERY_ACKNOWLEDGEMENT_REQUIRED");
  if (licenseEncryptionKeyReadiness(env.LICENSE_ENCRYPTION_KEY).FORMAT_VALID !== "YES") throw new Error("LICENSE_ENCRYPTION_KEY_INVALID");
  if (env.DB_SCOPE === "production" && !args.has("--confirm-production-license-migration")) throw new Error("PRODUCTION_CONFIRMATION_REQUIRED");
  const key = env.LICENSE_ENCRYPTION_KEY!.trim();
  if ([env.BACKUP_ENCRYPTION_KEY, env.JWT_SECRET, env.WEB_SESSION_SECRET].some(other => other?.trim() === key)) throw new Error("LICENSE_KEY_SEPARATION_FAILED");
}
