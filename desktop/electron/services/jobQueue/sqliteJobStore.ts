import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import { getDataRoot } from "../../portable.js";
import {
  JobStatus,
  CheckpointStage,
  RecoveryPolicy,
  JobEntity,
  JobCheckpointEntity,
  JobEventEntity,
  CreateJobParams,
  isValidJobTransition,
  sanitizeSensitiveData,
  sanitizeSecretString,
  DatabaseCorruptionReport,
  JobAuthContext,
} from "./types.js";

export class SqliteJobStore {
  private db: Database.Database | null = null;
  private dbPath: string = "";
  private corruptionReport: DatabaseCorruptionReport | null = null;

  constructor(customPath?: string) {
    if (customPath) {
      this.dbPath = customPath;
    } else {
      const dataRoot = getDataRoot();
      const dbDir = path.join(dataRoot, "database");
      fs.mkdirSync(dbDir, { recursive: true });
      this.dbPath = path.join(dbDir, "studio_jobs.db");
    }
    this.init();
  }

  private init() {
    try {
      this.openDatabase();
      this.runMigrations();
    } catch (err: any) {
      console.error("[SqliteJobStore] Database initialization error:", err);
      if (
        err.message &&
        (err.message.includes("malformed") ||
          err.message.includes("corrupt") ||
          err.message.includes("not a database") ||
          err.message.includes("Integrity check failed") ||
          err.message.includes("disk I/O error"))
      ) {
        this.handleCorruption(err.message);
      } else {
        throw err;
      }
    }
  }

  private openDatabase() {
    if (this.db) {
      try { this.db.close(); } catch {}
    }
    this.db = new Database(this.dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");

    // Secure file permissions (POSIX owner read/write)
    try {
      if (this.dbPath !== ":memory:" && fs.existsSync(this.dbPath)) {
        fs.chmodSync(this.dbPath, 0o600);
      }
    } catch {}

    // Verify database integrity on open
    const check = this.runIntegrityCheck();
    if (!check.ok) {
      throw new Error(`Integrity check failed: ${check.errors.join("; ")}`);
    }
  }

  public runIntegrityCheck(): { ok: boolean; errors: string[] } {
    if (!this.db) return { ok: false, errors: ["Database not open"] };
    try {
      const rows = this.db.prepare("PRAGMA integrity_check(10)").all() as Array<{ integrity_check: string }>;
      if (rows.length === 1 && rows[0].integrity_check === "ok") {
        return { ok: true, errors: [] };
      }
      return { ok: false, errors: rows.map((r) => r.integrity_check) };
    } catch (e: any) {
      return { ok: false, errors: [e.message || "Failed to execute integrity check"] };
    }
  }

  public getCorruptionReport(): DatabaseCorruptionReport | null {
    return this.corruptionReport;
  }

  public clearCorruptionReport(): void {
    this.corruptionReport = null;
  }

  private handleCorruption(reason?: string) {
    console.warn(`[SqliteJobStore] Handling database corruption for ${this.dbPath}: ${reason}`);
    try {
      if (this.db) {
        try { this.db.close(); } catch {}
        this.db = null;
      }
      let backupPath: string | null = null;
      let walBackupPath: string | null = null;

      if (this.dbPath !== ":memory:") {
        const timestamp = Date.now();
        if (fs.existsSync(this.dbPath)) {
          backupPath = `${this.dbPath}.corrupt.${timestamp}`;
          fs.renameSync(this.dbPath, backupPath);
          console.warn(`[SqliteJobStore] Corrupt database renamed to ${backupPath}`);
        }
        const walPath = `${this.dbPath}-wal`;
        if (fs.existsSync(walPath)) {
          walBackupPath = `${this.dbPath}.corrupt.${timestamp}.wal`;
          fs.renameSync(walPath, walBackupPath);
          console.warn(`[SqliteJobStore] Corrupt WAL file renamed to ${walBackupPath}`);
        }
        const shmPath = `${this.dbPath}-shm`;
        if (fs.existsSync(shmPath)) {
          try { fs.unlinkSync(shmPath); } catch {}
        }
      }

      this.corruptionReport = {
        occurred: true,
        timestamp: Date.now(),
        corruptBackupPath: backupPath,
        walBackupPath: walBackupPath,
        reason: reason || "Corrupted database or failed integrity check.",
      };

      if (this.dbPath) {
        this.openDatabase();
        this.runMigrations();
      }
    } catch (e) {
      console.error("[SqliteJobStore] Failed to recover from corruption:", e);
      throw e;
    }
  }

  public async createBackup(customDest?: string): Promise<{ success: boolean; backupPath: string; error?: string }> {
    const db = this.getDb();
    const backupDir = path.join(path.dirname(this.dbPath), "backups");
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }
    const dest = customDest || path.join(backupDir, `studio_jobs_backup_${Date.now()}.db`);

    try {
      await db.backup(dest);
      return { success: true, backupPath: dest };
    } catch (e: any) {
      console.error("[SqliteJobStore] Database backup failed:", e);
      return { success: false, backupPath: "", error: e.message || "Backup failed" };
    }
  }

  public restoreFromBackup(backupPath: string): { success: boolean; error?: string } {
    if (!fs.existsSync(backupPath)) {
      return { success: false, error: "Backup file does not exist." };
    }

    try {
      // Test integrity of backup file first
      const testDb = new Database(backupPath, { readonly: true });
      const rows = testDb.prepare("PRAGMA integrity_check(5)").all() as Array<{ integrity_check: string }>;
      testDb.close();

      if (rows.length !== 1 || rows[0].integrity_check !== "ok") {
        return { success: false, error: "Backup file failed integrity check." };
      }

      // Close current db
      if (this.db) {
        try { this.db.close(); } catch {}
        this.db = null;
      }

      // Overwrite main db with backup
      fs.copyFileSync(backupPath, this.dbPath);

      // Clean old WAL/SHM
      const wal = `${this.dbPath}-wal`;
      const shm = `${this.dbPath}-shm`;
      if (fs.existsSync(wal)) try { fs.unlinkSync(wal); } catch {}
      if (fs.existsSync(shm)) try { fs.unlinkSync(shm); } catch {}

      // Reopen
      this.openDatabase();
      this.runMigrations();
      return { success: true };
    } catch (e: any) {
      console.error("[SqliteJobStore] Restore failed:", e);
      return { success: false, error: e.message };
    }
  }

  private runMigrations() {
    if (!this.db) return;

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        appliedAt INTEGER NOT NULL
      );
    `);

    const currentVersionRow = this.db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
    const currentVersion = currentVersionRow?.user_version || 0;

    if (currentVersion < 1) {
      const runV1 = this.db.transaction(() => {
        this.db!.exec(`
          CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY,
            projectId TEXT NOT NULL,
            accountProfileId TEXT NOT NULL,
            jobType TEXT NOT NULL,
            status TEXT NOT NULL,
            currentStage TEXT NOT NULL,
            progress REAL NOT NULL DEFAULT 0,
            createdAt INTEGER NOT NULL,
            updatedAt INTEGER NOT NULL,
            startedAt INTEGER,
            completedAt INTEGER,
            lastError TEXT,
            retryCount INTEGER NOT NULL DEFAULT 0,
            maxRetries INTEGER NOT NULL DEFAULT 3,
            recoveryPolicy TEXT NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            idempotencyKey TEXT UNIQUE,
            nodeId TEXT,
            shotId TEXT,
            shotNumber INTEGER,
            prompt TEXT,
            aspectRatio TEXT,
            durationSeconds REAL,
            provider TEXT,
            flowVideoUrl TEXT,
            downloadedAssetPath TEXT,
            metadata TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs(projectId);
          CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
          CREATE INDEX IF NOT EXISTS idx_jobs_account ON jobs(accountProfileId);
          CREATE INDEX IF NOT EXISTS idx_jobs_idempotency ON jobs(idempotencyKey);

          CREATE TABLE IF NOT EXISTS job_checkpoints (
            id TEXT PRIMARY KEY,
            jobId TEXT NOT NULL,
            stage TEXT NOT NULL,
            checkpointType TEXT NOT NULL,
            checkpointData TEXT NOT NULL,
            createdAt INTEGER NOT NULL,
            FOREIGN KEY(jobId) REFERENCES jobs(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_checkpoints_job ON job_checkpoints(jobId);
          CREATE INDEX IF NOT EXISTS idx_checkpoints_stage ON job_checkpoints(jobId, stage);

          CREATE TABLE IF NOT EXISTS job_events (
            id TEXT PRIMARY KEY,
            jobId TEXT NOT NULL,
            eventType TEXT NOT NULL,
            payload TEXT NOT NULL,
            createdAt INTEGER NOT NULL,
            FOREIGN KEY(jobId) REFERENCES jobs(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_events_job ON job_events(jobId);

          INSERT INTO schema_migrations (version, appliedAt) VALUES (1, ${Date.now()});
          PRAGMA user_version = 1;
        `);
      });
      runV1();
      console.log("[SqliteJobStore] Applied migration v1 successfully.");
    }
  }

  public getDb(): Database.Database {
    if (!this.db) {
      throw new Error("SqliteJobStore: Database is not opened.");
    }
    return this.db;
  }

  /**
   * Merges evidence into a job's metadata without touching its lifecycle
   * status, so a running job can record what the provider actually received.
   */
  public mergeJobMetadata(jobId: string, patch: Record<string, any>): void {
    const db = this.getDb();
    const current = this.getJob(jobId);
    if (!current) return;
    let existing: Record<string, any> = {};
    try {
      existing = current.metadata ? JSON.parse(current.metadata) : {};
    } catch {
      existing = {};
    }
    const merged = { ...existing, ...sanitizeSensitiveData(patch) };
    db.prepare("UPDATE jobs SET metadata = ?, updatedAt = ?, version = version + 1 WHERE id = ?").run(
      JSON.stringify(merged),
      Date.now(),
      jobId
    );
  }

  public createJob(params: CreateJobParams): JobEntity {
    const db = this.getDb();

    // Check Idempotency Key first
    if (params.idempotencyKey) {
      const existing = this.getJobByIdempotencyKey(params.idempotencyKey);
      if (existing) {
        console.log(`[SqliteJobStore] Idempotent request: Job ${existing.id} already exists with key ${params.idempotencyKey}`);
        return existing;
      }
    }

    const now = Date.now();
    const jobId = params.id || `job_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const idempotencyKey = params.idempotencyKey || `idem_${jobId}`;
    const initialPolicy: RecoveryPolicy = params.recoveryPolicy || "SAFE_TO_RETRY";

    const job: JobEntity = {
      id: jobId,
      projectId: params.projectId,
      accountProfileId: params.accountProfileId,
      jobType: params.jobType || "google_flow_video",
      status: "QUEUED",
      currentStage: "JOB_ACCEPTED",
      progress: 0,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      lastError: null,
      retryCount: 0,
      maxRetries: params.maxRetries ?? 3,
      recoveryPolicy: initialPolicy,
      version: 1,
      idempotencyKey,
      nodeId: params.nodeId || null,
      shotId: params.shotId || null,
      shotNumber: params.shotNumber || null,
      prompt: params.prompt ? sanitizeSecretString(params.prompt) : null,
      aspectRatio: params.aspectRatio || "16:9",
      durationSeconds: params.durationSeconds || 5,
      provider: params.provider || "google_flow",
      flowVideoUrl: null,
      downloadedAssetPath: null,
      metadata: params.metadata ? JSON.stringify(sanitizeSensitiveData(params.metadata)) : null,
    };

    const txn = db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO jobs (
          id, projectId, accountProfileId, jobType, status, currentStage,
          progress, createdAt, updatedAt, startedAt, completedAt, lastError,
          retryCount, maxRetries, recoveryPolicy, version, idempotencyKey,
          nodeId, shotId, shotNumber, prompt, aspectRatio, durationSeconds,
          provider, flowVideoUrl, downloadedAssetPath, metadata
        ) VALUES (
          @id, @projectId, @accountProfileId, @jobType, @status, @currentStage,
          @progress, @createdAt, @updatedAt, @startedAt, @completedAt, @lastError,
          @retryCount, @maxRetries, @recoveryPolicy, @version, @idempotencyKey,
          @nodeId, @shotId, @shotNumber, @prompt, @aspectRatio, @durationSeconds,
          @provider, @flowVideoUrl, @downloadedAssetPath, @metadata
        )
      `);
      stmt.run(job);

      // Add initial checkpoint
      const cpId = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      db.prepare(`
        INSERT INTO job_checkpoints (id, jobId, stage, checkpointType, checkpointData, createdAt)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        cpId,
        job.id,
        "JOB_ACCEPTED",
        "INITIAL",
        JSON.stringify(sanitizeSensitiveData({ prompt: job.prompt, aspectRatio: job.aspectRatio, durationSeconds: job.durationSeconds })),
        now
      );

      // Add initial event
      const evtId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      db.prepare(`
        INSERT INTO job_events (id, jobId, eventType, payload, createdAt)
        VALUES (?, ?, ?, ?, ?)
      `).run(evtId, job.id, "JOB_CREATED", JSON.stringify({ status: job.status, policy: job.recoveryPolicy }), now);
    });

    txn();
    return job;
  }

  public getJob(id: string): JobEntity | undefined {
    const db = this.getDb();
    const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    return row as JobEntity | undefined;
  }

  public getJobByIdempotencyKey(key: string): JobEntity | undefined {
    const db = this.getDb();
    const row = db.prepare("SELECT * FROM jobs WHERE idempotencyKey = ?").get(key);
    return row as JobEntity | undefined;
  }

  public listJobs(filter?: { projectId?: string; status?: JobStatus | JobStatus[] }): JobEntity[] {
    const db = this.getDb();
    let query = "SELECT * FROM jobs";
    const conditions: string[] = [];
    const params: any[] = [];

    if (filter?.projectId) {
      conditions.push("projectId = ?");
      params.push(filter.projectId);
    }
    if (filter?.status) {
      if (Array.isArray(filter.status)) {
        conditions.push(`status IN (${filter.status.map(() => "?").join(",")})`);
        params.push(...filter.status);
      } else {
        conditions.push("status = ?");
        params.push(filter.status);
      }
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }
    query += " ORDER BY createdAt ASC";

    return db.prepare(query).all(...params) as JobEntity[];
  }

  public authorizeJob(
    jobId: string,
    context?: JobAuthContext & { requireCompleteContext?: boolean }
  ): { authorized: boolean; job?: JobEntity; error?: string } {
    const job = this.getJob(jobId);
    if (!job) {
      return { authorized: false, error: "Pekerjaan tidak ditemukan." };
    }

    if (!context) {
      return { authorized: true, job };
    }

    if (context.accountProfileId && context.accountProfileId !== job.accountProfileId) {
      return {
        authorized: false,
        error: `UNAUTHORIZED_ACCOUNT_ACCESS: Akun ${context.accountProfileId} tidak memiliki izin mengakses pekerjaan milik akun ${job.accountProfileId}.`,
      };
    }

    if (context.projectId && context.projectId !== job.projectId) {
      return {
        authorized: false,
        error: `UNAUTHORIZED_PROJECT_ACCESS: Proyek ${context.projectId} tidak sesuai dengan pekerjaan milik proyek ${job.projectId}.`,
      };
    }

    if (context.requireCompleteContext && (!context.accountProfileId || !context.projectId)) {
      return {
        authorized: false,
        error: "MISSING_OWNERSHIP_CONTEXT: Konteks kepemilikan proyek dan akun wajib lengkap.",
      };
    }

    return { authorized: true, job };
  }

  public updateJobStatus(
    jobId: string,
    toStatus: JobStatus,
    updates?: Partial<Omit<JobEntity, "id" | "version">>,
    eventPayload?: any
  ): JobEntity {
    const db = this.getDb();
    const current = this.getJob(jobId);
    if (!current) {
      throw new Error(`Job ${jobId} not found in SqliteJobStore.`);
    }

    // Validate state machine transition
    if (!isValidJobTransition(current.status, toStatus)) {
      throw new Error(`Illegal state transition from ${current.status} to ${toStatus} for job ${jobId}.`);
    }

    const now = Date.now();
    const newVersion = current.version + 1;
    let startedAt = current.startedAt;
    let completedAt = current.completedAt;

    if (toStatus === "RUNNING" && !startedAt) {
      startedAt = now;
    }
    if (toStatus === "COMPLETED" || toStatus === "FAILED" || toStatus === "CANCELLED") {
      completedAt = now;
    }

    const sanitizedLastError = updates && "lastError" in updates
      ? (updates.lastError ? sanitizeSensitiveData(updates.lastError) : null)
      : current.lastError;

    let sanitizedMetadata = current.metadata;
    if (updates && "metadata" in updates) {
      if (typeof updates.metadata === "string") {
        try {
          sanitizedMetadata = JSON.stringify(sanitizeSensitiveData(JSON.parse(updates.metadata)));
        } catch {
          sanitizedMetadata = sanitizeSensitiveData(updates.metadata);
        }
      } else if (updates.metadata) {
        sanitizedMetadata = JSON.stringify(sanitizeSensitiveData(updates.metadata));
      } else {
        sanitizedMetadata = null;
      }
    }

    const updatedJob: JobEntity = {
      ...current,
      ...updates,
      lastError: sanitizedLastError,
      metadata: sanitizedMetadata,
      status: toStatus,
      version: newVersion,
      updatedAt: now,
      startedAt,
      completedAt,
    };

    const txn = db.transaction(() => {
      const stmt = db.prepare(`
        UPDATE jobs SET
          status = @status,
          currentStage = @currentStage,
          progress = @progress,
          updatedAt = @updatedAt,
          startedAt = @startedAt,
          completedAt = @completedAt,
          lastError = @lastError,
          retryCount = @retryCount,
          maxRetries = @maxRetries,
          recoveryPolicy = @recoveryPolicy,
          version = @version,
          flowVideoUrl = @flowVideoUrl,
          downloadedAssetPath = @downloadedAssetPath,
          metadata = @metadata
        WHERE id = @id AND version = ${current.version}
      `);

      const res = stmt.run(updatedJob);
      if (res.changes === 0) {
        throw new Error(`Optimistic concurrency conflict updating job ${jobId} (version ${current.version}).`);
      }

      // Record event
      const evtId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const sanitizedPayload = sanitizeSensitiveData(eventPayload);
      db.prepare(`
        INSERT INTO job_events (id, jobId, eventType, payload, createdAt)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        evtId,
        jobId,
        `STATUS_${toStatus}`,
        JSON.stringify({
          from: current.status,
          to: toStatus,
          error: updatedJob.lastError,
          payload: sanitizedPayload,
        }),
        now
      );
    });

    txn();
    return updatedJob;
  }

  public retryJobAtomic(
    jobId: string,
    options?: { maxRetries?: number },
    authContext?: JobAuthContext
  ): { success: boolean; job?: JobEntity; error?: string } {
    const auth = this.authorizeJob(jobId, authContext);
    if (!auth.authorized) {
      return { success: false, error: auth.error };
    }
    const current = auth.job!;

    const db = this.getDb();
    const txn = db.transaction(() => {
      // Prevent duplicate external generation (Must be checked first to protect quota!)
      if (
        current.recoveryPolicy === "VERIFY_WITH_PROVIDER" ||
        current.currentStage === "FLOW_GENERATION_SUBMITTED" ||
        current.currentStage === "PROVIDER_IDENTIFIER_RECEIVED"
      ) {
        return {
          success: false,
          error:
            "CANNOT_RETRY_UNVERIFIED_EXTERNAL_JOB: Pekerjaan ini telah dikirim ke provider eksternal. Lakukan verifikasi provider terlebih dahulu untuk mencegah duplikasi generasi dan pemborosan kuota.",
        };
      }

      // Check max retries
      const effectiveMaxRetries = options?.maxRetries ?? current.maxRetries;
      if (current.retryCount >= effectiveMaxRetries) {
        this.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
          recoveryPolicy: "NEEDS_USER_ACTION",
          lastError: `Batas percobaan ulang maksimum (${effectiveMaxRetries}) telah tercapai.`,
        });
        return {
          success: false,
          error: `Batas percobaan ulang maksimum (${effectiveMaxRetries}) telah tercapai. Pekerjaan membutuhkan tindakan pengguna.`,
        };
      }

      // Check transition legality
      if (!isValidJobTransition(current.status, "RETRYING")) {
        return {
          success: false,
          error: `Transisi status tidak valid dari ${current.status} ke RETRYING.`,
        };
      }

      const updated = this.updateJobStatus(
        jobId,
        "RETRYING",
        {
          retryCount: current.retryCount + 1,
          lastError: null,
        },
        { retryTriggeredAt: Date.now() }
      );

      return { success: true, job: updated };
    });

    return txn();
  }

  public cancelJobAtomic(
    jobId: string,
    authContext?: JobAuthContext
  ): { success: boolean; error?: string } {
    const auth = this.authorizeJob(jobId, authContext);
    if (!auth.authorized) {
      return { success: false, error: auth.error };
    }
    const current = auth.job!;

    if (current.status === "COMPLETED") {
      return { success: false, error: "Pekerjaan yang telah selesai (COMPLETED) tidak dapat dibatalkan." };
    }

    try {
      this.updateJobStatus(jobId, "CANCELLED", {
        lastError: "Dibatalkan oleh pengguna.",
      });
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  }

  public addCheckpoint(
    jobId: string,
    stage: CheckpointStage,
    checkpointType: string,
    checkpointData: any
  ): JobCheckpointEntity {
    const db = this.getDb();
    const current = this.getJob(jobId);
    if (!current) {
      throw new Error(`Job ${jobId} not found when saving checkpoint.`);
    }

    const now = Date.now();
    const cpId = `cp_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const sanitizedData = sanitizeSensitiveData(checkpointData);
    const dataStr = typeof sanitizedData === "string" ? sanitizedData : JSON.stringify(sanitizedData);

    const checkpoint: JobCheckpointEntity = {
      id: cpId,
      jobId,
      stage,
      checkpointType,
      checkpointData: dataStr,
      createdAt: now,
    };

    const txn = db.transaction(() => {
      db.prepare(`
        INSERT INTO job_checkpoints (id, jobId, stage, checkpointType, checkpointData, createdAt)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(cpId, jobId, stage, checkpointType, dataStr, now);

      db.prepare(`
        UPDATE jobs SET currentStage = ?, updatedAt = ?, version = version + 1
        WHERE id = ?
      `).run(stage, now, jobId);

      const evtId = `evt_${now}_${Math.random().toString(36).slice(2, 6)}`;
      db.prepare(`
        INSERT INTO job_events (id, jobId, eventType, payload, createdAt)
        VALUES (?, ?, ?, ?, ?)
      `).run(evtId, jobId, `CHECKPOINT_${stage}`, dataStr, now);
    });

    txn();
    return checkpoint;
  }

  public getCheckpoints(jobId: string): JobCheckpointEntity[] {
    const db = this.getDb();
    return db.prepare("SELECT * FROM job_checkpoints WHERE jobId = ? ORDER BY createdAt ASC, rowid ASC").all(jobId) as JobCheckpointEntity[];
  }

  public getLatestCheckpoint(jobId: string): JobCheckpointEntity | undefined {
    const db = this.getDb();
    const row = db.prepare("SELECT * FROM job_checkpoints WHERE jobId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1").get(jobId);
    return row as JobCheckpointEntity | undefined;
  }

  public addEvent(jobId: string, eventType: string, payload: any): void {
    const db = this.getDb();
    const now = Date.now();
    const evtId = `evt_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const payloadStr = JSON.stringify(sanitizeSensitiveData(payload));
    db.prepare(`
      INSERT INTO job_events (id, jobId, eventType, payload, createdAt)
      VALUES (?, ?, ?, ?, ?)
    `).run(evtId, jobId, eventType, payloadStr, now);
  }

  /**
   * Removes old terminal jobs and their checkpoints/events. Active work is never
   * touched: only completed, cancelled, failed and needs-user-action rows older
   * than the cut-off are deleted. Returns counts for the UI receipt.
   */
  public pruneTerminalJobs(olderThanMs: number): { deleted: number; keptActive: number; cutoff: number } {
    const db = this.getDb();
    const cutoff = Date.now() - Math.max(0, olderThanMs);
    const terminal: JobStatus[] = ["COMPLETED", "CANCELLED", "FAILED", "NEEDS_USER_ACTION"];
    const placeholders = terminal.map(() => "?").join(",");
    const activeCount = (db.prepare(
      `SELECT COUNT(*) AS count FROM jobs WHERE status NOT IN (${placeholders})`
    ).get(...terminal) as { count: number }).count;
    const result = db.prepare(
      `DELETE FROM jobs WHERE status IN (${placeholders}) AND updatedAt < ?`
    ).run(...terminal, cutoff);
    return { deleted: result.changes, keptActive: activeCount, cutoff };
  }

  public getEvents(jobId: string): JobEventEntity[] {
    const db = this.getDb();
    return db.prepare("SELECT * FROM job_events WHERE jobId = ? ORDER BY createdAt ASC, rowid ASC").all(jobId) as JobEventEntity[];
  }

  public close() {
    if (this.db) {
      try {
        this.db.close();
      } catch {}
      this.db = null;
    }
  }
}

export const sqliteJobStore = new SqliteJobStore();
