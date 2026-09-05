import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { statSync, readFileSync } from "node:fs";
import { PostgresDatabase, SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";

export type SupportedSourceVersion = "006" | "007" | "008";

export interface MigrationOptions {
  sqlitePath: string;
  postgres: PostgresDatabase;
  dryRun?: boolean;
  confirm?: boolean;
  logger?: {
    info: (msg: string, ...args: unknown[]) => void;
    warn: (msg: string, ...args: unknown[]) => void;
    error: (msg: string, ...args: unknown[]) => void;
  };
  _injectFailureAt?: "users" | "licenses" | "devices" | "allocations";
}

export type TableClassification =
  | "SOURCE PRESENT"
  | "SOURCE ABSENT BY VERSION"
  | "REFERENCE INITIALIZED"
  | "DEFAULTED BY OFFICIAL MIGRATION SEMANTICS";

export interface TableReport {
  tableName: string;
  sourceRows: number;
  targetRowsBefore: number;
  targetRowsAfter: number;
  classification: TableClassification;
  notes?: string;
}

export interface FounderReport {
  founderRevisionSource: string;
  sourceVersion: string;
  targetValue: {
    founder_revision: number;
    founder_enabled: boolean;
    founder_purchase_limit: number;
    founder_purchase_count: number;
    founder_started_at: string | null;
    founder_closed_at: string | null;
    founder_last_reconciled_at: string | null;
  };
  initializationJustification: string;
}

export interface DeviceCounterDiscrepancy {
  licenseId: string;
  activatedDevicesCounter: number;
  activeDeviceCount: number;
}

export interface MigrationManifest {
  sourceVersion: SupportedSourceVersion;
  sourceMigrations: string[];
  sourceFile: {
    path: string;
    sizeBytes: number;
    mtime: string;
    sha256Before: string;
    sha256After: string;
    intact: boolean;
  };
  dryRun: boolean;
  startTime: string;
  endTime: string;
  durationMs: number;
  tables: Record<string, TableReport>;
  founder: FounderReport;
  deviceCounterDiscrepancies: DeviceCounterDiscrepancy[];
  status: "SUCCESS" | "FAILED" | "DRY_RUN_SUCCESS";
  error?: string;
}

export class MigrationError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = "MigrationError";
  }
}

export class TargetDirtyError extends MigrationError {
  constructor(message: string) {
    super(message, "TARGET_DIRTY");
  }
}

export class UnsupportedSourceVersionError extends MigrationError {
  constructor(message: string) {
    super(message, "UNSUPPORTED_SOURCE_VERSION");
  }
}

// 15 target application tables (excluding PostgreSQL 'migrations' tracking table)
export const TARGET_APPLICATION_TABLES = [
  "users",
  "plans",
  "sales_channels",
  "license_batches",
  "licenses",
  "devices",
  "application_versions",
  "audit_logs",
  "commerce_settings",
  "promotions",
  "admin_notification_settings",
  "web_sessions",
  "web_oauth_states",
  "license_allocations",
  "user_resources",
] as const;

export class SqliteToPostgresMigrator {
  private readonly options: MigrationOptions;
  private readonly logger: NonNullable<MigrationOptions["logger"]>;

  constructor(options: MigrationOptions) {
    this.options = options;
    this.logger = options.logger || {
      info: (msg, ...args) => console.log(`[migrator:info] ${msg}`, ...args),
      warn: (msg, ...args) => console.warn(`[migrator:warn] ${msg}`, ...args),
      error: (msg, ...args) => console.error(`[migrator:error] ${msg}`, ...args),
    };
  }

  private calculateFileSha256(filePath: string): string {
    const buffer = readFileSync(filePath);
    return createHash("sha256").update(buffer).digest("hex");
  }

  public async run(): Promise<MigrationManifest> {
    const startTime = new Date();
    const startTimeStr = startTime.toISOString();
    const dryRun = this.options.dryRun ?? true;

    this.logger.info(`Starting SQLite to PostgreSQL migration (dryRun=${dryRun})...`);

    // 1. Source File Integrity: Stat & SHA-256 Before
    const statBefore = statSync(this.options.sqlitePath);
    const sha256Before = this.calculateFileSha256(this.options.sqlitePath);
    this.logger.info(`Source file checked: size=${statBefore.size} bytes, sha256=${sha256Before}`);

    // 2. Open SQLite in Readonly Mode with Snapshot Transaction
    const sqlite = new Database(this.options.sqlitePath, { readonly: true, fileMustExist: true });
    let sourceVersion: SupportedSourceVersion;
    let appliedMigrations: string[] = [];
    let sourceTables: string[] = [];

    try {
      // Execute within read transaction for cross-table snapshot consistency
      sqlite.prepare("BEGIN DEFERRED").run();

      // Check migration table exists
      const hasMigrations = sqlite
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='migrations'")
        .get();
      if (!hasMigrations) {
        throw new UnsupportedSourceVersionError("Source SQLite database has no 'migrations' table.");
      }

      const migrationRows = sqlite
        .prepare("SELECT name FROM migrations ORDER BY id ASC")
        .all() as { name: string }[];
      appliedMigrations = migrationRows.map((r) => r.name);

      // Version Detection
      if (appliedMigrations.includes("008_commerce_founder_pricing")) {
        sourceVersion = "008";
      } else if (appliedMigrations.includes("007_license_inventory")) {
        sourceVersion = "007";
      } else if (appliedMigrations.includes("006_portal_model_normalization")) {
        sourceVersion = "006";
      } else {
        throw new UnsupportedSourceVersionError(
          `Unsupported source SQLite migration state. Found migrations: [${appliedMigrations.join(", ")}]. Must be at least 006.`
        );
      }

      // Read physical source tables
      const tableRows = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[];
      sourceTables = tableRows.map((r) => r.name);

      this.logger.info(
        `Source SQLite verified: version=${sourceVersion}, physicalTables=${sourceTables.length} (${sourceTables.join(", ")})`
      );

      // 3. Target Cleanliness Check
      const pg = this.options.postgres;
      const targetPreCounts = await this.verifyTargetCleanliness(pg);

      // 4. Run Migration inside a PostgreSQL Transaction
      let founderReport: FounderReport;
      const deviceCounterDiscrepancies: DeviceCounterDiscrepancy[] = [];
      const tableReports: Record<string, TableReport> = {};

      await pg.transaction(async (tx) => {
        // Plan & Channel FK Maps
        const planIdMap = new Map<string, string>();
        const channelIdMap = new Map<string, string>();

        // A. Users
        await this.migrateUsers(sqlite, tx, tableReports, targetPreCounts);
        if (this.options._injectFailureAt === "users") {
          throw new MigrationError("Injected failure at users step", "INJECTED_FAILURE");
        }

        // B. Plans (Reference Identity Reconciliation)
        await this.migratePlans(sqlite, tx, planIdMap, tableReports, targetPreCounts);

        // C. Sales Channels (Reference Identity Reconciliation)
        await this.migrateSalesChannels(sqlite, tx, sourceVersion, channelIdMap, tableReports, targetPreCounts);

        // D. Commerce Settings & Founder Initialization
        founderReport = await this.migrateCommerceSettings(sqlite, tx, sourceVersion, tableReports, targetPreCounts);

        // E. Admin Notification Settings
        await this.migrateAdminNotificationSettings(sqlite, tx, tableReports, targetPreCounts);

        // F. Promotions
        await this.migratePromotions(sqlite, tx, tableReports, targetPreCounts);

        // G. Application Versions
        await this.migrateApplicationVersions(sqlite, tx, tableReports, targetPreCounts);

        // H. Web OAuth States (Exclude expired, migrate unexpired valid states)
        await this.migrateWebOAuthStates(sqlite, tx, tableReports, targetPreCounts);

        // I. License Batches
        await this.migrateLicenseBatches(sqlite, tx, sourceVersion, planIdMap, channelIdMap, tableReports, targetPreCounts);

        // J. User Resources
        await this.migrateUserResources(sqlite, tx, tableReports, targetPreCounts);

        // K. Audit Logs
        await this.migrateAuditLogs(sqlite, tx, tableReports, targetPreCounts);

        // L. Web Sessions
        await this.migrateWebSessions(sqlite, tx, tableReports, targetPreCounts);

        // M. Licenses (with remapped plan_id and generation_batch_id)
        await this.migrateLicenses(sqlite, tx, sourceVersion, planIdMap, tableReports, targetPreCounts);
        if (this.options._injectFailureAt === "licenses") {
          throw new MigrationError("Injected failure at licenses step", "INJECTED_FAILURE");
        }

        // N. Devices & Derivative Device Counter Check
        await this.migrateDevices(sqlite, tx, tableReports, targetPreCounts, deviceCounterDiscrepancies);
        if (this.options._injectFailureAt === "devices") {
          throw new MigrationError("Injected failure at devices step", "INJECTED_FAILURE");
        }

        // O. License Allocations
        await this.migrateLicenseAllocations(sqlite, tx, sourceVersion, channelIdMap, tableReports, targetPreCounts);
        if (this.options._injectFailureAt === "allocations") {
          throw new MigrationError("Injected failure at allocations step", "INJECTED_FAILURE");
        }

        // Verify post-migration invariants within the transaction
        await this.verifyPostMigrationParity(sqlite, tx, sourceVersion, planIdMap, tableReports);

        // If Dry-Run, throw to force rollback or let transaction rollback intentionally
        if (dryRun) {
          this.logger.info("Dry-run complete. Forcing transaction rollback.");
          throw new MigrationError("DRY_RUN_ROLLBACK", "DRY_RUN_ROLLBACK");
        }
      }).catch((err) => {
        if (err instanceof MigrationError && err.code === "DRY_RUN_ROLLBACK") {
          // Expected in dryRun mode
          return;
        }
        throw err;
      });

      // End SQLite read transaction
      sqlite.prepare("COMMIT").run();

      // 5. Source File Integrity: Stat & SHA-256 After
      const statAfter = statSync(this.options.sqlitePath);
      const sha256After = this.calculateFileSha256(this.options.sqlitePath);
      const intact =
        statBefore.size === statAfter.size &&
        sha256Before === sha256After;

      if (!intact) {
        throw new MigrationError(
          "FATAL: Source SQLite database file was modified during migration!",
          "SOURCE_CORRUPTED"
        );
      }
      this.logger.info("Source SQLite file verified UNCHANGED after migration.");

      // Verify final target counts
      const targetPostCounts = await this.getCurrentTableCounts(pg);
      for (const table of TARGET_APPLICATION_TABLES) {
        if (tableReports[table]) {
          tableReports[table].targetRowsAfter = targetPostCounts[table] ?? 0;
        }
      }

      const endTime = new Date();
      const manifest: MigrationManifest = {
        sourceVersion,
        sourceMigrations: appliedMigrations,
        sourceFile: {
          path: this.options.sqlitePath,
          sizeBytes: statBefore.size,
          mtime: statBefore.mtime.toISOString(),
          sha256Before,
          sha256After,
          intact: true,
        },
        dryRun,
        startTime: startTimeStr,
        endTime: endTime.toISOString(),
        durationMs: endTime.getTime() - startTime.getTime(),
        tables: tableReports,
        founder: founderReport!,
        deviceCounterDiscrepancies,
        status: dryRun ? "DRY_RUN_SUCCESS" : "SUCCESS",
      };

      return manifest;
    } finally {
      sqlite.close();
    }
  }

  /**
   * Target Cleanliness:
   * 1. Schema initialized & PostgreSQL migration metadata present.
   * 2. Zero customer/business rows.
   * 3. Only approved baseline/reference bootstrap rows in plans, sales_channels, commerce_settings, admin_notification_settings.
   */
  public async verifyTargetCleanliness(pg: SqlClient): Promise<Record<string, number>> {
    // 1. Check migrations table
    const regClass = await pg.query<{ relation: string | null }>(
      "SELECT to_regclass('migrations') AS relation"
    );
    if (!regClass.rows[0]?.relation) {
      throw new MigrationError(
        "PostgreSQL target schema is not initialized. Run initializePostgres first.",
        "TARGET_SCHEMA_UNINITIALIZED"
      );
    }

    const migrationRes = await pg.query<{ name: string }>("SELECT name FROM migrations");
    if (migrationRes.rows.length !== 1 || !migrationRes.rows[0].name.startsWith("postgres_001_baseline_")) {
      throw new MigrationError(
        "PostgreSQL target does not have valid 13.5B baseline migration metadata.",
        "TARGET_MIGRATION_MISMATCH"
      );
    }

    const counts = await this.getCurrentTableCounts(pg);

    // Business tables that must strictly be 0
    const strictZeroTables = [
      "users",
      "licenses",
      "devices",
      "application_versions",
      "audit_logs",
      "promotions",
      "web_sessions",
      "web_oauth_states",
      "license_batches",
      "license_allocations",
      "user_resources",
    ] as const;

    for (const table of strictZeroTables) {
      if ((counts[table] ?? 0) > 0) {
        throw new TargetDirtyError(
          `Target PostgreSQL is not clean: table '${table}' contains ${counts[table]} authoritative business rows.`
        );
      }
    }

    // Reference tables checks:
    // plans: only plan_free_default and plan_pro_default (or 0)
    if (counts.plans > 2) {
      throw new TargetDirtyError(
        `Target PostgreSQL contains unexpected rows in 'plans' (${counts.plans} rows).`
      );
    }
    // sales_channels: only channel_tokotelegram (or 0)
    if (counts.sales_channels > 1) {
      throw new TargetDirtyError(
        `Target PostgreSQL contains unexpected rows in 'sales_channels' (${counts.sales_channels} rows).`
      );
    }
    // commerce_settings: only default_settings (or 0)
    if (counts.commerce_settings > 1) {
      throw new TargetDirtyError(
        `Target PostgreSQL contains unexpected rows in 'commerce_settings' (${counts.commerce_settings} rows).`
      );
    }
    // admin_notification_settings: only default_notification_settings (or 0)
    if (counts.admin_notification_settings > 1) {
      throw new TargetDirtyError(
        `Target PostgreSQL contains unexpected rows in 'admin_notification_settings' (${counts.admin_notification_settings} rows).`
      );
    }

    return counts;
  }

  public async getCurrentTableCounts(pg: SqlClient): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const table of TARGET_APPLICATION_TABLES) {
      const res = await pg.query<{ count: string }>(`SELECT COUNT(*) AS count FROM "${table}"`);
      counts[table] = parseInt(res.rows[0].count, 10);
    }
    return counts;
  }

  // -------------------------------------------------------------
  // Table-specific migration handlers
  // -------------------------------------------------------------

  private async migrateUsers(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM users").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO users (id, provider, provider_user_id, email, display_name, avatar_url, role, status, created_at, updated_at, last_login_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          r.id,
          r.provider,
          r.provider_user_id,
          r.email,
          r.display_name,
          r.avatar_url,
          r.role,
          r.status,
          toTimestamp(r.created_at),
          toTimestamp(r.updated_at),
          toTimestamp(r.last_login_at),
        ]
      );
    }
    reports.users = {
      tableName: "users",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.users,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migratePlans(
    sqlite: Database.Database,
    tx: SqlClient,
    planIdMap: Map<string, string>,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const sourceRows = sqlite.prepare("SELECT * FROM plans").all() as any[];
    const targetRowsRes = await tx.query<{ id: string; code: string }>("SELECT id, code FROM plans");
    const targetPlansByCode = new Map<string, string>();
    for (const p of targetRowsRes.rows) {
      targetPlansByCode.set(p.code.toUpperCase(), p.id);
    }

    for (const r of sourceRows) {
      const codeUpper = r.code.toUpperCase();
      const existingTargetId = targetPlansByCode.get(codeUpper);

      if (existingTargetId) {
        // Reconcile stable reference identity
        planIdMap.set(r.id, existingTargetId);
        // Update attributes to match source
        await tx.query(
          `UPDATE plans SET name=$1, description=$2, max_devices=$3, max_groups=$4, max_accounts=$5, max_presets=$6, status=$7, created_at=$8, updated_at=$9
           WHERE id=$10`,
          [
            r.name,
            r.description,
            r.max_devices,
            r.max_groups,
            r.max_accounts,
            r.max_presets,
            r.status,
            toTimestamp(r.created_at),
            toTimestamp(r.updated_at),
            existingTargetId,
          ]
        );
      } else {
        // New plan code: insert directly
        planIdMap.set(r.id, r.id);
        await tx.query(
          `INSERT INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            r.id,
            r.name,
            r.code,
            r.description,
            r.max_devices,
            r.max_groups,
            r.max_accounts,
            r.max_presets,
            r.status,
            toTimestamp(r.created_at),
            toTimestamp(r.updated_at),
          ]
        );
        targetPlansByCode.set(codeUpper, r.id);
      }
    }

    const currentCountRes = await tx.query<{ count: string }>("SELECT COUNT(*) AS count FROM plans");
    reports.plans = {
      tableName: "plans",
      sourceRows: sourceRows.length,
      targetRowsBefore: preCounts.plans,
      targetRowsAfter: parseInt(currentCountRes.rows[0].count, 10),
      classification: "REFERENCE INITIALIZED",
      notes: `Reconciled ${sourceRows.length} source plans with target reference rows by unique code.`,
    };
  }

  private async migrateSalesChannels(
    sqlite: Database.Database,
    tx: SqlClient,
    sourceVersion: SupportedSourceVersion,
    channelIdMap: Map<string, string>,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    if (sourceVersion === "006") {
      // Absent by version: target retains baseline reference row ('channel_tokotelegram')
      const targetRowsRes = await tx.query<{ id: string; code: string }>("SELECT id, code FROM sales_channels");
      for (const ch of targetRowsRes.rows) {
        channelIdMap.set(ch.code.toUpperCase(), ch.id);
      }
      reports.sales_channels = {
        tableName: "sales_channels",
        sourceRows: 0,
        targetRowsBefore: preCounts.sales_channels,
        targetRowsAfter: preCounts.sales_channels,
        classification: "SOURCE ABSENT BY VERSION",
        notes: "Source version 006 does not have sales_channels table. Target retains reference bootstrap channel.",
      };
      return;
    }

    const sourceRows = sqlite.prepare("SELECT * FROM sales_channels").all() as any[];
    const targetRowsRes = await tx.query<{ id: string; code: string }>("SELECT id, code FROM sales_channels");
    const targetChannelsByCode = new Map<string, string>();
    for (const c of targetRowsRes.rows) {
      targetChannelsByCode.set(c.code.toUpperCase(), c.id);
    }

    for (const r of sourceRows) {
      const codeUpper = r.code.toUpperCase();
      const existingTargetId = targetChannelsByCode.get(codeUpper);

      if (existingTargetId) {
        channelIdMap.set(r.id, existingTargetId);
        await tx.query(
          `UPDATE sales_channels SET display_name=$1, status=$2, created_at=$3, updated_at=$4 WHERE id=$5`,
          [r.display_name, r.status, toTimestamp(r.created_at), toTimestamp(r.updated_at), existingTargetId]
        );
      } else {
        channelIdMap.set(r.id, r.id);
        await tx.query(
          `INSERT INTO sales_channels (id, code, display_name, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [r.id, r.code, r.display_name, r.status, toTimestamp(r.created_at), toTimestamp(r.updated_at)]
        );
        targetChannelsByCode.set(codeUpper, r.id);
      }
    }

    const currentCountRes = await tx.query<{ count: string }>("SELECT COUNT(*) AS count FROM sales_channels");
    reports.sales_channels = {
      tableName: "sales_channels",
      sourceRows: sourceRows.length,
      targetRowsBefore: preCounts.sales_channels,
      targetRowsAfter: parseInt(currentCountRes.rows[0].count, 10),
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateCommerceSettings(
    sqlite: Database.Database,
    tx: SqlClient,
    sourceVersion: SupportedSourceVersion,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<FounderReport> {
    const source = sqlite.prepare("SELECT * FROM commerce_settings LIMIT 1").get() as any;
    if (!source) {
      throw new MigrationError("Source database missing commerce_settings row", "MISSING_COMMERCE_SETTINGS");
    }

    let founderRevision = 0;
    let founderEnabled = true;
    let founderPurchaseLimit = 100;
    let founderPurchaseCount = 0;
    let founderStartedAt: Date | null = toTimestamp(source.updated_at);
    let founderClosedAt: Date | null = null;
    let founderLastReconciledAt: Date | null = null;
    let justification: string;

    if (sourceVersion === "008" && "founder_revision" in source) {
      founderRevision = source.founder_revision;
      founderEnabled = Boolean(source.founder_enabled);
      founderPurchaseLimit = source.founder_purchase_limit ?? 100;
      founderPurchaseCount = source.founder_purchase_count ?? 0;
      founderStartedAt = toTimestamp(source.founder_started_at);
      founderClosedAt = toTimestamp(source.founder_closed_at);
      founderLastReconciledAt = toTimestamp(source.founder_last_reconciled_at);
      justification = "Source version 008 contains authoritative founder state; copied verbatim.";
    } else {
      // Official migration 008 semantics:
      // revision=0, enabled=1, limit=100, count=0, started_at=updated_at, closed_at=null, last_reconciled=null
      justification =
        "Source version " +
        sourceVersion +
        " lacks founder pricing columns. Initialized using exact official migration 008 semantics.";
    }

    // Overwrite singleton in target
    await tx.query("DELETE FROM commerce_settings");
    await tx.query(
      `INSERT INTO commerce_settings (
         id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time,
         timezone, closed_message, updated_at, founder_enabled, founder_purchase_limit,
         founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        source.id,
        source.order_mode,
        Boolean(source.is_ordering_open),
        source.scheduled_open_time,
        source.scheduled_close_time,
        source.timezone,
        source.closed_message,
        toTimestamp(source.updated_at),
        founderEnabled,
        founderPurchaseLimit,
        founderPurchaseCount,
        founderStartedAt,
        founderClosedAt,
        founderLastReconciledAt,
        founderRevision,
      ]
    );

    reports.commerce_settings = {
      tableName: "commerce_settings",
      sourceRows: 1,
      targetRowsBefore: preCounts.commerce_settings,
      targetRowsAfter: 1,
      classification: sourceVersion === "008" ? "SOURCE PRESENT" : "DEFAULTED BY OFFICIAL MIGRATION SEMANTICS",
      notes: justification,
    };

    return {
      founderRevisionSource: sourceVersion === "008" ? "SOURCE_SQLITE" : "MIGRATION_008_SEMANTICS",
      sourceVersion,
      targetValue: {
        founder_revision: founderRevision,
        founder_enabled: founderEnabled,
        founder_purchase_limit: founderPurchaseLimit,
        founder_purchase_count: founderPurchaseCount,
        founder_started_at: founderStartedAt ? founderStartedAt.toISOString() : null,
        founder_closed_at: founderClosedAt ? founderClosedAt.toISOString() : null,
        founder_last_reconciled_at: founderLastReconciledAt ? founderLastReconciledAt.toISOString() : null,
      },
      initializationJustification: justification,
    };
  }

  private async migrateAdminNotificationSettings(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const source = sqlite.prepare("SELECT * FROM admin_notification_settings LIMIT 1").get() as any;
    if (source) {
      await tx.query("DELETE FROM admin_notification_settings");
      await tx.query(
        `INSERT INTO admin_notification_settings (
           id, recipient_emails, notify_on_payment_proof, notify_on_license_alert,
           notify_on_system_alert, is_enabled, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          source.id,
          source.recipient_emails || "",
          Boolean(source.notify_on_payment_proof),
          Boolean(source.notify_on_license_alert),
          Boolean(source.notify_on_system_alert),
          Boolean(source.is_enabled),
          toTimestamp(source.updated_at),
        ]
      );
    }
    reports.admin_notification_settings = {
      tableName: "admin_notification_settings",
      sourceRows: source ? 1 : 0,
      targetRowsBefore: preCounts.admin_notification_settings,
      targetRowsAfter: 1,
      classification: "SOURCE PRESENT",
    };
  }

  private async migratePromotions(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM promotions").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO promotions (id, code, description, discount_type, discount_value, applicable_plans, status, start_at, end_at, usage_limit, per_user_limit, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          r.id,
          r.code,
          r.description,
          r.discount_type,
          r.discount_value,
          r.applicable_plans || "ALL",
          r.status,
          toTimestamp(r.start_at),
          toTimestamp(r.end_at),
          r.usage_limit,
          r.per_user_limit,
          toTimestamp(r.created_at),
          toTimestamp(r.updated_at),
        ]
      );
    }
    reports.promotions = {
      tableName: "promotions",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.promotions,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateApplicationVersions(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM application_versions").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO application_versions (
           id, version, platform, architecture, release_channel, download_url, package_hash,
           package_size, release_notes, mandatory, signature, signing_key_id, signature_algorithm,
           published_at, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          r.id,
          r.version,
          r.platform,
          r.architecture,
          r.release_channel,
          r.download_url,
          r.package_hash,
          r.package_size,
          r.release_notes,
          Boolean(r.mandatory),
          r.signature,
          r.signing_key_id,
          r.signature_algorithm,
          toTimestamp(r.published_at),
          toTimestamp(r.created_at),
        ]
      );
    }
    reports.application_versions = {
      tableName: "application_versions",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.application_versions,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateWebOAuthStates(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    // Policy: Exclude expired/used states; migrate only unexpired valid in-flight states
    const now = Date.now();
    const allRows = sqlite.prepare("SELECT * FROM web_oauth_states").all() as any[];
    const validRows = allRows.filter((r) => r.expires_at > now && r.used_at === null);

    for (const r of validRows) {
      await tx.query(
        `INSERT INTO web_oauth_states (id, state_hash, encrypted_pkce_verifier, return_to, created_at, expires_at, used_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          r.id,
          r.state_hash,
          r.encrypted_pkce_verifier,
          r.return_to,
          toTimestamp(r.created_at),
          toTimestamp(r.expires_at),
          toTimestamp(r.used_at),
        ]
      );
    }

    reports.web_oauth_states = {
      tableName: "web_oauth_states",
      sourceRows: allRows.length,
      targetRowsBefore: preCounts.web_oauth_states,
      targetRowsAfter: validRows.length,
      classification: "SOURCE PRESENT",
      notes: `Excluded ${allRows.length - validRows.length} expired/used ephemeral states. Migrated ${validRows.length} valid states.`,
    };
  }

  private async migrateLicenseBatches(
    sqlite: Database.Database,
    tx: SqlClient,
    sourceVersion: SupportedSourceVersion,
    planIdMap: Map<string, string>,
    channelIdMap: Map<string, string>,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    if (sourceVersion === "006") {
      reports.license_batches = {
        tableName: "license_batches",
        sourceRows: 0,
        targetRowsBefore: preCounts.license_batches,
        targetRowsAfter: 0,
        classification: "SOURCE ABSENT BY VERSION",
        notes: "Source version 006 does not have license_batches. Zero rows imported.",
      };
      return;
    }

    const rows = sqlite.prepare("SELECT * FROM license_batches").all() as any[];
    for (const r of rows) {
      const targetPlanId = planIdMap.get(r.plan_id) || r.plan_id;
      const targetChannelId = channelIdMap.get(r.sales_channel_id) || r.sales_channel_id;

      await tx.query(
        `INSERT INTO license_batches (id, plan_id, license_type, billing_cycle, quantity, activation_limit, sales_channel_id, created_by_admin_user_id, created_at, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          r.id,
          targetPlanId,
          r.license_type,
          r.billing_cycle,
          r.quantity,
          r.activation_limit,
          targetChannelId,
          r.created_by_admin_user_id,
          toTimestamp(r.created_at),
          toTimestamp(r.completed_at),
        ]
      );
    }

    reports.license_batches = {
      tableName: "license_batches",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.license_batches,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateUserResources(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const hasTable = sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_resources'")
      .get();
    if (!hasTable) {
      reports.user_resources = {
        tableName: "user_resources",
        sourceRows: 0,
        targetRowsBefore: preCounts.user_resources,
        targetRowsAfter: 0,
        classification: "SOURCE ABSENT BY VERSION",
      };
      return;
    }

    const rows = sqlite.prepare("SELECT * FROM user_resources").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO user_resources (id, user_id, type, name, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [r.id, r.user_id, r.type, r.name, toTimestamp(r.created_at)]
      );
    }

    reports.user_resources = {
      tableName: "user_resources",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.user_resources,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateAuditLogs(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM audit_logs").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO audit_logs (id, admin_user_id, action, target_type, target_id, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [r.id, r.admin_user_id, r.action, r.target_type, r.target_id, r.metadata, toTimestamp(r.created_at)]
      );
    }
    reports.audit_logs = {
      tableName: "audit_logs",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.audit_logs,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateWebSessions(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM web_sessions").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO web_sessions (id, user_id, token_hash, csrf_secret_hash, created_at, last_used_at, expires_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          r.id,
          r.user_id,
          r.token_hash,
          r.csrf_secret_hash,
          toTimestamp(r.created_at),
          toTimestamp(r.last_used_at),
          toTimestamp(r.expires_at),
          toTimestamp(r.revoked_at),
        ]
      );
    }
    reports.web_sessions = {
      tableName: "web_sessions",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.web_sessions,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateLicenses(
    sqlite: Database.Database,
    tx: SqlClient,
    sourceVersion: SupportedSourceVersion,
    planIdMap: Map<string, string>,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM licenses").all() as any[];
    for (const r of rows) {
      const targetPlanId = planIdMap.get(r.plan_id) || r.plan_id;
      // In 006, generation_batch_id column does not exist
      const generationBatchId = sourceVersion === "006" ? null : r.generation_batch_id ?? null;

      await tx.query(
        `INSERT INTO licenses (
           id, license_key_hash, key_prefix, user_id, plan_id, license_type, billing_cycle,
           status, activation_limit, activated_devices, activated_at, starts_at, expires_at,
           created_at, updated_at, generation_batch_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          r.id,
          r.license_key_hash,
          r.key_prefix,
          r.user_id,
          targetPlanId,
          r.license_type,
          r.billing_cycle,
          r.status,
          r.activation_limit,
          r.activated_devices,
          toTimestamp(r.activated_at),
          toTimestamp(r.starts_at),
          toTimestamp(r.expires_at),
          toTimestamp(r.created_at),
          toTimestamp(r.updated_at),
          generationBatchId,
        ]
      );
    }

    reports.licenses = {
      tableName: "licenses",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.licenses,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
      notes:
        sourceVersion === "006"
          ? "generation_batch_id defaulted to NULL per official migration 007 semantics."
          : undefined,
    };
  }

  private async migrateDevices(
    sqlite: Database.Database,
    tx: SqlClient,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>,
    discrepancies: DeviceCounterDiscrepancy[]
  ): Promise<void> {
    const rows = sqlite.prepare("SELECT * FROM devices").all() as any[];
    for (const r of rows) {
      await tx.query(
        `INSERT INTO devices (
           id, user_id, license_id, device_identifier, device_name, platform,
           architecture, application_version, first_seen_at, last_seen_at, status, deactivated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          r.id,
          r.user_id,
          r.license_id,
          r.device_identifier,
          r.device_name,
          r.platform,
          r.architecture,
          r.application_version,
          toTimestamp(r.first_seen_at),
          toTimestamp(r.last_seen_at),
          r.status,
          toTimestamp(r.deactivated_at),
        ]
      );
    }

    // Check derivative device counters vs active device rows
    const licenseRows = sqlite.prepare("SELECT id, activated_devices FROM licenses").all() as {
      id: string;
      activated_devices: number;
    }[];

    for (const lic of licenseRows) {
      const activeCountRow = sqlite
        .prepare("SELECT COUNT(*) as count FROM devices WHERE license_id = ? AND status = 'ACTIVE'")
        .get(lic.id) as { count: number };
      const activeCount = activeCountRow?.count ?? 0;

      if (lic.activated_devices !== activeCount) {
        this.logger.warn(
          `Derivative device counter discrepancy detected for license ${lic.id}: ` +
            `counter=${lic.activated_devices}, actual active devices=${activeCount}. ` +
            `Historical source value preserved without silent mutation.`
        );
        discrepancies.push({
          licenseId: lic.id,
          activatedDevicesCounter: lic.activated_devices,
          activeDeviceCount: activeCount,
        });
      }
    }

    reports.devices = {
      tableName: "devices",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.devices,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  private async migrateLicenseAllocations(
    sqlite: Database.Database,
    tx: SqlClient,
    sourceVersion: SupportedSourceVersion,
    channelIdMap: Map<string, string>,
    reports: Record<string, TableReport>,
    preCounts: Record<string, number>
  ): Promise<void> {
    if (sourceVersion === "006") {
      reports.license_allocations = {
        tableName: "license_allocations",
        sourceRows: 0,
        targetRowsBefore: preCounts.license_allocations,
        targetRowsAfter: 0,
        classification: "SOURCE ABSENT BY VERSION",
        notes: "Source version 006 does not have license_allocations. Zero rows imported.",
      };
      return;
    }

    const rows = sqlite.prepare("SELECT * FROM license_allocations").all() as any[];
    for (const r of rows) {
      const targetChannelId = channelIdMap.get(r.sales_channel_id) || r.sales_channel_id;

      await tx.query(
        `INSERT INTO license_allocations (
           id, license_id, sales_channel_id, batch_id, status, allocated_by_admin_user_id,
           allocated_at, released_by_admin_user_id, released_at, release_note, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          r.id,
          r.license_id,
          targetChannelId,
          r.batch_id,
          r.status,
          r.allocated_by_admin_user_id,
          toTimestamp(r.allocated_at),
          r.released_by_admin_user_id,
          toTimestamp(r.released_at),
          r.release_note,
          toTimestamp(r.created_at),
          toTimestamp(r.updated_at),
        ]
      );
    }

    reports.license_allocations = {
      tableName: "license_allocations",
      sourceRows: rows.length,
      targetRowsBefore: preCounts.license_allocations,
      targetRowsAfter: rows.length,
      classification: "SOURCE PRESENT",
    };
  }

  // -------------------------------------------------------------
  // Post-migration Parity Verification
  // -------------------------------------------------------------

  private async verifyPostMigrationParity(
    sqlite: Database.Database,
    tx: SqlClient,
    sourceVersion: SupportedSourceVersion,
    planIdMap: Map<string, string>,
    reports: Record<string, TableReport>
  ): Promise<void> {
    // 1. Users Parity (Row count, PKs, hashes, timestamps)
    const sqliteUsers = sqlite.prepare("SELECT * FROM users ORDER BY id ASC").all() as any[];
    const pgUsers = (
      await tx.query("SELECT * FROM users ORDER BY id ASC")
    ).rows as any[];

    if (sqliteUsers.length !== pgUsers.length) {
      throw new MigrationError(
        `Users row count mismatch: SQLite=${sqliteUsers.length}, PG=${pgUsers.length}`,
        "PARITY_FAILED_USERS"
      );
    }

    for (let i = 0; i < sqliteUsers.length; i++) {
      const su = sqliteUsers[i];
      const pu = pgUsers[i];
      if (su.id !== pu.id || su.email !== pu.email || su.role !== pu.role) {
        throw new MigrationError(
          `Users row parity failed for user ${su.id}`,
          "PARITY_FAILED_USERS"
        );
      }
      if (fromTimestamp(pu.created_at) !== su.created_at) {
        throw new MigrationError(
          `User created_at timestamp mismatch for ${su.id}`,
          "PARITY_FAILED_TIMESTAMP"
        );
      }
    }

    // 2. Licenses Parity
    const sqliteLicenses = sqlite.prepare("SELECT * FROM licenses ORDER BY id ASC").all() as any[];
    const pgLicenses = (
      await tx.query("SELECT * FROM licenses ORDER BY id ASC")
    ).rows as any[];

    if (sqliteLicenses.length !== pgLicenses.length) {
      throw new MigrationError(
        `Licenses count mismatch: SQLite=${sqliteLicenses.length}, PG=${pgLicenses.length}`,
        "PARITY_FAILED_LICENSES"
      );
    }

    for (let i = 0; i < sqliteLicenses.length; i++) {
      const sl = sqliteLicenses[i];
      const pl = pgLicenses[i];
      if (sl.id !== pl.id) {
        throw new MigrationError(`License PK mismatch: ${sl.id} vs ${pl.id}`, "PARITY_FAILED_PK");
      }
      if (sl.license_key_hash !== pl.license_key_hash) {
        throw new MigrationError(`License key hash mismatch for ${sl.id}`, "PARITY_FAILED_HASH");
      }
      const expectedPlanId = planIdMap.get(sl.plan_id) || sl.plan_id;
      if (pl.plan_id !== expectedPlanId) {
        throw new MigrationError(
          `License plan_id remapping failed for ${sl.id}: expected ${expectedPlanId}, got ${pl.plan_id}`,
          "PARITY_FAILED_PLAN_REMAPPING"
        );
      }
      if (sl.activated_devices !== pl.activated_devices) {
        throw new MigrationError(
          `License activated_devices parity mismatch for ${sl.id}`,
          "PARITY_FAILED_DEVICE_COUNTER"
        );
      }
      // Nullability / Lifetime check
      if (pl.license_type === "LIFETIME" && pl.expires_at !== null) {
        throw new MigrationError(
          `LIFETIME license ${pl.id} has non-null expires_at in target!`,
          "PARITY_FAILED_LIFETIME_EXPIRY"
        );
      }
    }

    // 3. Devices Parity
    const sqliteDevices = sqlite.prepare("SELECT * FROM devices ORDER BY id ASC").all() as any[];
    const pgDevices = (
      await tx.query("SELECT * FROM devices ORDER BY id ASC")
    ).rows as any[];

    if (sqliteDevices.length !== pgDevices.length) {
      throw new MigrationError(
        `Devices count mismatch: SQLite=${sqliteDevices.length}, PG=${pgDevices.length}`,
        "PARITY_FAILED_DEVICES"
      );
    }

    for (let i = 0; i < sqliteDevices.length; i++) {
      const sd = sqliteDevices[i];
      const pd = pgDevices[i];
      if (sd.id !== pd.id || sd.user_id !== pd.user_id || sd.device_identifier !== pd.device_identifier) {
        throw new MigrationError(`Device parity mismatch for ${sd.id}`, "PARITY_FAILED_DEVICES");
      }
      if (sd.license_id !== pd.license_id) {
        throw new MigrationError(`Device license_id mismatch for ${sd.id}`, "PARITY_FAILED_DEVICES");
      }
    }

    // 4. FK Integrity: verify all devices have valid license and user references
    const danglingDevices = await tx.query(
      `SELECT d.id FROM devices d
       LEFT JOIN users u ON u.id = d.user_id
       LEFT JOIN licenses l ON l.id = d.license_id
       WHERE u.id IS NULL OR (d.license_id IS NOT NULL AND l.id IS NULL)`
    );
    if (danglingDevices.rows.length > 0) {
      throw new MigrationError(
        `FK Integrity violation: dangling device references found`,
        "PARITY_FAILED_FK"
      );
    }

    // 5. Check licenses device count invariant does not exceed activation_limit for active devices
    const overlimit = await tx.query(
      `SELECT l.id FROM licenses l
       JOIN devices d ON d.license_id = l.id AND d.status = 'ACTIVE'
       GROUP BY l.id
       HAVING COUNT(*) > l.activation_limit`
    );
    if (overlimit.rows.length > 0) {
      throw new MigrationError(
        `Device activation limit invariant exceeded in target!`,
        "PARITY_FAILED_ACTIVATION_LIMIT"
      );
    }

    this.logger.info("Post-migration parity assertions passed.");
  }
}
