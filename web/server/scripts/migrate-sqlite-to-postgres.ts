#!/usr/bin/env tsx
import dotenv from "dotenv";
import path from "node:path";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { getDefaultDatabasePath } from "../src/database/db.js";
import { PostgresDatabase, postgresConfig } from "../src/db/postgres.js";
import { SqliteToPostgresMigrator, MigrationManifest } from "../src/db/migration/dataMigrator.js";

dotenv.config();

function printHelp(): void {
  console.log(`
Account Manager — SQLite to PostgreSQL Migration CLI

Usage:
  npx tsx web/server/scripts/migrate-sqlite-to-postgres.ts [options]

Options:
  --source <path>       Path to SQLite database file (default: platform.db)
  --target-url <url>    PostgreSQL connection URL (default: process.env.DATABASE_URL)
  --schema <name>       PostgreSQL search_path / schema name (optional)
  --dry-run             Run verification in dry-run mode without committing (default)
  --confirm             Execute real migration and commit to PostgreSQL
  --output-manifest <p> Save migration manifest JSON to specified path
  --help                Show this help message
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    process.exit(0);
  }

  let sourcePath = getDefaultDatabasePath();
  let targetUrl = process.env.DATABASE_URL;
  let schema: string | undefined;
  let dryRun = true;
  let manifestOutputPath: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--source" && i + 1 < args.length) {
      sourcePath = path.resolve(args[++i]);
    } else if (arg === "--target-url" && i + 1 < args.length) {
      targetUrl = args[++i];
    } else if (arg === "--schema" && i + 1 < args.length) {
      schema = args[++i];
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--confirm") {
      dryRun = false;
    } else if (arg === "--output-manifest" && i + 1 < args.length) {
      manifestOutputPath = path.resolve(args[++i]);
    }
  }

  // Fallback to local test cluster if DATABASE_URL not set and local cluster config exists
  const localConnPath = path.resolve(process.cwd(), ".local-postgres/private/connection.json");
  if (!targetUrl && existsSync(localConnPath)) {
    try {
      const conn = JSON.parse(readFileSync(localConnPath, "utf8"));
      targetUrl = `postgres://${conn.user}:${conn.password}@${conn.host}:${conn.port}/${conn.database}`;
      if (!process.env.DATABASE_SSL) {
        process.env.DATABASE_SSL = "false";
      }
    } catch {
      // Ignore if unreadable
    }
  }

  console.log("==================================================================");
  console.log("       ACCOUNT MANAGER — SQLITE TO POSTGRESQL DATA MIGRATOR       ");
  console.log("==================================================================");
  console.log(`Mode:            ${dryRun ? "DRY-RUN (Zero mutations to PostgreSQL)" : "CONFIRM (Will commit to PostgreSQL)"}`);
  console.log(`Source SQLite:   ${sourcePath}`);
  console.log(`Target Engine:   PostgreSQL`);
  if (schema) {
    console.log(`Target Schema:   ${schema}`);
  }
  console.log("------------------------------------------------------------------");

  if (!dryRun) {
    console.warn("ATTENTION: --confirm provided. Authoritative rows will be written to target PostgreSQL.");
  }

  const envConfig = { ...process.env };
  if (targetUrl) {
    envConfig.DATABASE_URL = targetUrl;
  }
  const pgConfig = postgresConfig(envConfig);
  if (schema) {
    (pgConfig as any).options = `-c search_path=${schema} -c timezone=UTC`;
  }

  const postgres = new PostgresDatabase(pgConfig);

  try {
    const migrator = new SqliteToPostgresMigrator({
      sqlitePath: sourcePath,
      postgres,
      dryRun,
      confirm: !dryRun,
      logger: {
        info: (msg, ...rest) => console.log(`[INFO]  ${msg}`, ...rest),
        warn: (msg, ...rest) => console.warn(`[WARN]  ${msg}`, ...rest),
        error: (msg, ...rest) => console.error(`[ERROR] ${msg}`, ...rest),
      },
    });

    const manifest: MigrationManifest = await migrator.run();

    console.log("\n==================================================================");
    console.log("                       MIGRATION SUMMARY                          ");
    console.log("==================================================================");
    console.log(`Status:           ${manifest.status}`);
    console.log(`Source Version:   ${manifest.sourceVersion}`);
    console.log(`Source SHA-256:   ${manifest.sourceFile.sha256Before}`);
    console.log(`Integrity Check:  ${manifest.sourceFile.intact ? "PASSED (Source file byte-identical)" : "FAILED"}`);
    console.log(`Duration:         ${manifest.durationMs} ms`);

    console.log("\n------------------------------------------------------------------");
    console.log("TABLES ACCOUNTED:");
    console.log("------------------------------------------------------------------");
    console.table(
      Object.values(manifest.tables).map((t) => ({
        Table: t.tableName,
        "Source Rows": t.sourceRows,
        "Target Pre": t.targetRowsBefore,
        "Target Post": t.targetRowsAfter,
        Classification: t.classification,
      }))
    );

    console.log("\n------------------------------------------------------------------");
    console.log("FOUNDER PRICING INITIALIZATION:");
    console.log("------------------------------------------------------------------");
    console.log(`Source:           ${manifest.founder.founderRevisionSource}`);
    console.log(`Revision:         ${manifest.founder.targetValue.founder_revision}`);
    console.log(`Purchase Limit:   ${manifest.founder.targetValue.founder_purchase_limit}`);
    console.log(`Purchase Count:   ${manifest.founder.targetValue.founder_purchase_count}`);
    console.log(`Enabled:          ${manifest.founder.targetValue.founder_enabled}`);
    console.log(`Justification:    ${manifest.founder.initializationJustification}`);

    if (manifest.deviceCounterDiscrepancies.length > 0) {
      console.log("\n------------------------------------------------------------------");
      console.log("DEVICE COUNTER DISCREPANCIES (OBSERVABLE / PRESERVED):");
      console.log("------------------------------------------------------------------");
      console.table(manifest.deviceCounterDiscrepancies);
    } else {
      console.log("\nDevice Counters:  100% Consistent with active device records.");
    }

    if (manifestOutputPath) {
      writeFileSync(manifestOutputPath, JSON.stringify(manifest, null, 2), "utf8");
      console.log(`\nManifest written to: ${manifestOutputPath}`);
    }

    console.log("\n==================================================================");
    console.log("                 PHASE 13.5C AUDIT COMPLETE                       ");
    console.log("==================================================================\n");
  } catch (err: any) {
    console.error("\n[FATAL] Migration failed:", err.message);
    if (err.code) {
      console.error(`Error Code: ${err.code}`);
    }
    process.exit(1);
  } finally {
    await postgres.close();
  }
}

main();
