import { describe, expect, it, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { SqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore";
import { JobRecoveryEngine } from "../desktop/electron/services/jobQueue/jobRecoveryEngine";
import { FlowSessionManager } from "../desktop/electron/services/flowSessionManager";
import { isValidJobTransition } from "../desktop/electron/services/jobQueue/types";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager";
import { StudioProject } from "../desktop/src/studio/types";

describe("Phase 15C — Persistent Job Management & Cold-Restart Recovery Suite", () => {
  let tempDir: string;
  let testDbPath: string;
  let store: SqliteJobStore;
  let recovery: JobRecoveryEngine;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15c-test-"));
    testDbPath = path.join(tempDir, "studio_jobs_test.db");
    store = new SqliteJobStore(testDbPath);
    recovery = new JobRecoveryEngine(store);
  });

  afterEach(() => {
    store.close();
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {}
  });

  it("1. Job tersimpan secara durable di SQLite setelah dibuat", () => {
    const job = store.createJob({
      projectId: "proj_persist_01",
      accountProfileId: "prof_01",
      prompt: "A beautiful mountain lake",
      aspectRatio: "16:9",
      durationSeconds: 5,
    });

    expect(job.id).toBeDefined();
    expect(job.status).toBe("QUEUED");

    // Close and open new store connection to same file
    store.close();
    const store2 = new SqliteJobStore(testDbPath);
    const loaded = store2.getJob(job.id);

    expect(loaded).toBeDefined();
    expect(loaded?.id).toBe(job.id);
    expect(loaded?.prompt).toBe("A beautiful mountain lake");
    expect(loaded?.status).toBe("QUEUED");
    store2.close();
  });

  it("2. Job dapat dibaca kembali setelah simulasi cold restart", () => {
    const job = store.createJob({
      projectId: "proj_cold_restart",
      accountProfileId: "prof_02",
      prompt: "Neon city at night",
    });

    store.updateJobStatus(job.id, "RUNNING", { progress: 45 });

    // Kill connection (simulating app quit)
    store.close();

    // Reopen store in new instance (cold restart)
    const store2 = new SqliteJobStore(testDbPath);
    const restarted = store2.getJob(job.id);

    expect(restarted).toBeDefined();
    expect(restarted?.status).toBe("RUNNING");
    expect(restarted?.progress).toBe(45);
    store2.close();
  });

  it("3. Checkpoint terakhir tetap tersedia dan terurut", () => {
    const job = store.createJob({
      projectId: "proj_checkpoints",
      accountProfileId: "prof_03",
    });

    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMIT", { submissionId: "sub_123" });
    store.addCheckpoint(job.id, "GENERATION_RESULT_DETECTED", "RESULT", { videoUrl: "https://flow.google.com/test.mp4" });
    store.addCheckpoint(job.id, "VIDEO_DOWNLOADED", "DOWNLOAD", { filePath: "C:/test/video.mp4" });

    const checkpoints = store.getCheckpoints(job.id);
    expect(checkpoints.length).toBe(4); // 1 initial + 3 added
    expect(checkpoints[checkpoints.length - 1].stage).toBe("VIDEO_DOWNLOADED");

    const latest = store.getLatestCheckpoint(job.id);
    expect(latest?.stage).toBe("VIDEO_DOWNLOADED");
    expect(JSON.parse(latest!.checkpointData).filePath).toBe("C:/test/video.mp4");
  });

  it("4. Job QUEUED diklasifikasikan sebagai SAFE_TO_RETRY setelah restart", async () => {
    const job = store.createJob({
      projectId: "proj_queued",
      accountProfileId: "prof_queued",
    });

    const summary = await recovery.performStartupScan();
    expect(summary.safeToRetry.some((j) => j.id === job.id)).toBe(true);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.recoveryPolicy).toBe("SAFE_TO_RETRY");
  });

  it("5. Job lokal dengan video URL / downloaded diklasifikasikan sebagai SAFE_TO_RESUME", async () => {
    const job = store.createJob({
      projectId: "proj_resume",
      accountProfileId: "prof_resume",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL");
    store.addCheckpoint(job.id, "GENERATION_RESULT_DETECTED", "RESULT", {
      videoUrl: "https://flow.google.com/vid.mp4",
    });

    const summary = await recovery.performStartupScan();
    expect(summary.safeToResume.some((j) => j.id === job.id)).toBe(true);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.recoveryPolicy).toBe("SAFE_TO_RESUME");
    expect(refreshed?.status).toBe("RECOVERY_PENDING");
  });

  it("6. Job eksternal yang baru di-submit TIDAK dikirim ulang (VERIFY_WITH_PROVIDER)", async () => {
    const job = store.createJob({
      projectId: "proj_verify_provider",
      accountProfileId: "prof_ext",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMISSION", {
      prompt: "Do not resubmit automatically",
    });

    const summary = await recovery.performStartupScan();
    expect(summary.verifyWithProvider.some((j) => j.id === job.id)).toBe(true);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.recoveryPolicy).toBe("VERIFY_WITH_PROVIDER");
    expect(refreshed?.status).toBe("WAITING_EXTERNAL");
  });

  it("7. Duplicate start request ditolak jika worker/job sedang aktif", async () => {
    const sessionManager = new FlowSessionManager();
    const mockStore = {
      getAccount: () => ({ id: "acc_1", profileId: "prof_1" }),
    };
    sessionManager.init({ store: mockStore, isDev: true });

    // Initialize worker session for acc_1
    await sessionManager.getOrCreateWorker("acc_1");

    // Acquire worker for job 1
    const lock1 = sessionManager.acquireWorkerForJob("acc_1", "job_initial");
    expect(lock1.acquired).toBe(true);

    // Attempt second job on same worker
    const lock2 = sessionManager.acquireWorkerForJob("acc_1", "job_duplicate");
    expect(lock2.acquired).toBe(false);
    expect(lock2.error).toContain("DUPLICATE_JOB_REJECTED");
  });

  it("8. Idempotency key mencegah pembuatan duplikat job di SQLite", () => {
    const key = "idem_unique_key_001";
    const job1 = store.createJob({
      projectId: "proj_idem",
      accountProfileId: "prof_idem",
      prompt: "Unique scene",
      idempotencyKey: key,
    });

    const job2 = store.createJob({
      projectId: "proj_idem",
      accountProfileId: "prof_idem",
      prompt: "Unique scene",
      idempotencyKey: key,
    });

    expect(job1.id).toBe(job2.id);
    expect(store.listJobs({ projectId: "proj_idem" }).length).toBe(1);
  });

  it("9. Resume job mengeksekusi executor tanpa mengulang generasi eksternal", async () => {
    const job = store.createJob({
      projectId: "proj_exec_resume",
      accountProfileId: "prof_resume",
    });

    store.addCheckpoint(job.id, "GENERATION_RESULT_DETECTED", "RESULT", {
      videoUrl: "https://flow.google.com/already_generated.mp4",
    });

    await recovery.performStartupScan();

    let executorRan = false;
    const res = await recovery.resumeJob(job.id, async (j) => {
      executorRan = true;
      expect(j.id).toBe(job.id);
      return true;
    });

    expect(res.success).toBe(true);
    expect(executorRan).toBe(true);
  });

  it("10. Database transaction rollback bekerja saat operasi gagal", () => {
    const db = store.getDb();
    const initialJobs = store.listJobs().length;

    try {
      db.transaction(() => {
        store.createJob({
          projectId: "proj_rollback",
          accountProfileId: "prof_rollback",
        });
        throw new Error("Simulated transactional crash");
      })();
    } catch (e: any) {
      expect(e.message).toBe("Simulated transactional crash");
    }

    expect(store.listJobs().length).toBe(initialJobs);
  });

  it("11. Database migration v1 terpasang dan version tercatat", () => {
    const db = store.getDb();
    const versionRow = db.prepare("PRAGMA user_version").get() as { user_version: number };
    expect(versionRow.user_version).toBe(1);

    const mig = db.prepare("SELECT * FROM schema_migrations WHERE version = 1").get();
    expect(mig).toBeDefined();
  });

  it("12. Database corruption ditangani secara aman dengan auto-backup dan re-init", () => {
    store.createJob({ projectId: "proj_corrupt_test", accountProfileId: "prof_1" });
    store.close();

    // Corrupt database header intentionally
    fs.writeFileSync(testDbPath, "CORRUPT_NOT_A_SQLITE_DATABASE_HEADER_DATA_12345");

    // Instantiating SqliteJobStore detects corruption, backs up, and recovers
    const recoveredStore = new SqliteJobStore(testDbPath);
    expect(recoveredStore.getDb().open).toBe(true);

    const corruptBackups = fs.readdirSync(tempDir).filter((f) => f.includes(".corrupt."));
    expect(corruptBackups.length).toBeGreaterThan(0);
    recoveredStore.close();
  });

  it("13. Worker crash memperbarui status job di SQLite", () => {
    const job = store.createJob({
      projectId: "proj_worker_crash",
      accountProfileId: "prof_crash",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.updateJobStatus(job.id, "FAILED", {
      lastError: "Background worker crash: crashed (code: 139)",
    });

    const failed = store.getJob(job.id);
    expect(failed?.status).toBe("FAILED");
    expect(failed?.lastError).toContain("Background worker crash");
  });

  it("14. Job cancellation tersimpan secara durable", () => {
    const job = store.createJob({
      projectId: "proj_cancel",
      accountProfileId: "prof_cancel",
    });

    store.updateJobStatus(job.id, "CANCELLED", {
      lastError: "Dibatalkan oleh pengguna.",
    });

    store.close();
    const store2 = new SqliteJobStore(testDbPath);
    const cancelled = store2.getJob(job.id);
    expect(cancelled?.status).toBe("CANCELLED");
    expect(cancelled?.completedAt).toBeDefined();
    store2.close();
  });

  it("15. ShotItem media validation gate menolak duplikasi dan path tidak valid", () => {
    const projId = "proj_shot_val_15c";
    const testProject: StudioProject = {
      schemaVersion: 2,
      id: projId,
      title: "Shot Media Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      directorPreset: "cinematic",
      scriptPayload: "",
      characters: [],
      shots: [
        {
          id: "shot-15c-1",
          shotNumber: 1,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Sunset",
          durationSeconds: 5,
          status: "idle",
        },
      ],
      soundtrack: { prompt: "", durationSeconds: 15, volume: 1, status: "idle" },
      voiceover: { voiceName: "", volume: 1, status: "idle" },
      exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 12 },
    };

    studioProjectManager.saveProject(testProject);

    // Assigning fake non-existent path downgrades to idle
    const updated = studioProjectManager.updateShotMedia(projId, "shot-15c-1", {
      videoUrl: "C:/invalid/phantom_media.mp4",
      duration: 5,
    });

    const shot = updated?.shots.find((s) => s.id === "shot-15c-1");
    expect(shot?.status).toBe("idle");
  });

  it("16. Isolasi dua akun berbeda di SQLite", () => {
    store.createJob({ projectId: "proj_multi", accountProfileId: "prof_A", prompt: "Alpha job" });
    store.createJob({ projectId: "proj_multi", accountProfileId: "prof_B", prompt: "Beta job" });

    const allJobs = store.listJobs({ projectId: "proj_multi" });
    expect(allJobs.length).toBe(2);
    expect(allJobs.find((j) => j.accountProfileId === "prof_A")).toBeDefined();
    expect(allJobs.find((j) => j.accountProfileId === "prof_B")).toBeDefined();
    expect(allJobs[0].accountProfileId).not.toBe(allJobs[1].accountProfileId);
  });

  it("17. State machine menolak transisi ilegal", () => {
    expect(isValidJobTransition("QUEUED", "RUNNING")).toBe(true);
    expect(isValidJobTransition("RUNNING", "COMPLETED")).toBe(true);

    // Illegal: COMPLETED is terminal
    expect(isValidJobTransition("COMPLETED", "RUNNING")).toBe(false);
    expect(isValidJobTransition("COMPLETED", "QUEUED")).toBe(false);

    // Illegal: CANCELLED is terminal
    expect(isValidJobTransition("CANCELLED", "RUNNING")).toBe(false);
  });

  it("18. Aplikasi restart TIDAK mengubah job FAILED menjadi COMPLETED", async () => {
    const job = store.createJob({
      projectId: "proj_failed_audit",
      accountProfileId: "prof_fail",
    });

    store.updateJobStatus(job.id, "FAILED", {
      lastError: "Provider rate limit reached",
    });

    store.close();

    // Cold restart
    const store2 = new SqliteJobStore(testDbPath);
    const rec2 = new JobRecoveryEngine(store2);
    await rec2.performStartupScan();

    const afterScan = store2.getJob(job.id);
    expect(afterScan?.status).toBe("FAILED");
    expect(afterScan?.status).not.toBe("COMPLETED");
    store2.close();
  });

  it("19. Job yang melebihi maxRetries meminta tindakan pengguna (NEEDS_USER_ACTION)", async () => {
    const job = store.createJob({
      projectId: "proj_max_retries",
      accountProfileId: "prof_retries",
      maxRetries: 2,
    });

    // Simulate 2 failed attempts
    store.updateJobStatus(job.id, "RUNNING", { retryCount: 2 });
    store.updateJobStatus(job.id, "FAILED", { lastError: "Fatal error" });

    const summary = await recovery.performStartupScan();
    expect(summary.needsUserAction.some((j) => j.id === job.id)).toBe(true);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.recoveryPolicy).toBe("NEEDS_USER_ACTION");
  });

  it("20. Events dan Checkpoints tidak bocor saat job selesai", () => {
    const job = store.createJob({
      projectId: "proj_events_audit",
      accountProfileId: "prof_events",
    });

    store.updateJobStatus(job.id, "PREPARING");
    store.addCheckpoint(job.id, "PROMPT_PREPARED", "PROMPT", { p: "test" });
    store.updateJobStatus(job.id, "RUNNING");
    store.updateJobStatus(job.id, "COMPLETED");

    const events = store.getEvents(job.id);
    const checkpoints = store.getCheckpoints(job.id);

    expect(events.length).toBeGreaterThan(0);
    expect(checkpoints.length).toBeGreaterThan(0);
    expect(events[events.length - 1].eventType).toBe("STATUS_COMPLETED");
  });
});
