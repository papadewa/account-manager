import dotenv from "dotenv";
import { getDb } from "./database/db.js";
import { createApp } from "./app.js";
import { assertProductionSecurityConfig, validateRuntimeDatabaseConfig } from "./config/security.js";
import { PostgresDatabase, postgresConfig } from "./db/postgres.js";
import { initializePostgres } from "./db/migrations.js";
import { initializePostgresReferenceData } from "./db/referenceData.js";

// Local development may use the repository .env. Production is configured by
// the process manager/hosting platform so an ambiguous checkout file cannot
// silently become the deployment authority.
if (process.env.NODE_ENV !== "production") dotenv.config();

async function startServer() {
  assertProductionSecurityConfig();

  const port = parseInt(process.env.PORT || "4000", 10);
  const defaultHost = process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1";
  const host = process.env.HOST?.trim() || defaultHost;
  const engine = validateRuntimeDatabaseConfig(process.env);

  let db: ReturnType<typeof getDb> | undefined;
  let postgres: PostgresDatabase | undefined;

  if (engine === "postgres") {
    const config = postgresConfig(process.env);
    postgres = new PostgresDatabase(config);
    await initializePostgres(postgres);
    await initializePostgresReferenceData(postgres);
  } else {
    db = getDb();
  }

  const app = createApp({
    db,
    postgres,
    dbEngine: engine === "postgres" ? "postgres" : "sqlite",
  });

  if (engine === "postgres" && app.locals._pgServices?.planRepo) {
    await app.locals._pgServices.planRepo.list();
  }

  const server = app.listen(port, host, () => {
    console.log(`[online-platform] Account Manager Platform API (${engine}) listening on ${host}:${port}`);
    console.log(`[online-platform] Liveness: /api/v1/health; readiness: /api/v1/health/ready`);
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;

  const shutdown = async () => {
    console.log("[online-platform] Shutting down gracefully...");
    server.close(async () => {
      if (db) db.close();
      if (postgres) await postgres.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startServer().catch(err => {
  const safeCode = err instanceof Error && /^[A-Z0-9_]{2,64}$/.test((err as any).code || "") ? (err as any).code : "STARTUP_FAILED";
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[online-platform] Failed to start server (${safeCode}): ${message}`);
  if (err instanceof Error && err.stack) {
    console.error(`[online-platform] Stack trace:\n${err.stack}`);
  }
  process.exit(1);
});
