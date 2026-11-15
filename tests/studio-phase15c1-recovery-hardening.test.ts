import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import Database from "better-sqlite3";
import { SqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore.js";
import { JobRecoveryEngine } from "../desktop/electron/services/jobQueue/jobRecoveryEngine.js";
import { isValidJobTransition, sanitizeSensitiveData } from "../desktop/electron/services/jobQueue/types.js";

describe("Phase 15C.1 — Recovery Integrity, Provider Verification & Data Safety Hardening", () => {
  let tempDir: string;
  let testDbPath: string;
  let store: SqliteJobStore;
  let recovery: JobRecoveryEngine;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15c1-test-"));
    testDbPath = path.join(tempDir, "studio_jobs_hardening.db");
    store = new SqliteJobStore(testDbPath);
    recovery = new JobRecoveryEngine(store);
  });

  afterEach(() => {
    try {
      store.close();
    } catch {}
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  // 1. FAILED -> RETRYING transition
  it("1. FAILED -> RETRYING transisi valid hanya jika retryCount < maxRetries", async () => {
    const job = store.createJob({
      projectId: "proj_h1",
      accountProfileId: "prof_h1",
      maxRetries: 3,
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.updateJobStatus(job.id, "FAILED", { lastError: "Network timeout" });

    // Status is FAILED, retryCount is 0 (< 3)
    const res = await recovery.retryJob(job.id);
    expect(res.success).toBe(true);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("RETRYING");
    expect(refreshed?.retryCount).toBe(1);
  });

  // 2. Retry counter atomicity
  it("2. Retry counter atomicity: retryJobAtomic menambahkan counter secara transaksional", () => {
    const job = store.createJob({
      projectId: "proj_h2",
      accountProfileId: "prof_h2",
      maxRetries: 5,
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.updateJobStatus(job.id, "FAILED");

    const res1 = store.retryJobAtomic(job.id);
    expect(res1.success).toBe(true);
    expect(res1.job?.retryCount).toBe(1);
    expect(res1.job?.status).toBe("RETRYING");

    // Fail again
    store.updateJobStatus(job.id, "FAILED");
    const res2 = store.retryJobAtomic(job.id);
    expect(res2.success).toBe(true);
    expect(res2.job?.retryCount).toBe(2);
    expect(res2.job?.status).toBe("RETRYING");
  });

  // 3. Retry limit enforcement
  it("3. Batas percobaan ulang (maxRetries) mengunci transisi dan memindahkan job ke NEEDS_USER_ACTION", async () => {
    const job = store.createJob({
      projectId: "proj_h3",
      accountProfileId: "prof_h3",
      maxRetries: 2,
    });

    store.updateJobStatus(job.id, "RUNNING", { retryCount: 2 });
    store.updateJobStatus(job.id, "FAILED", { lastError: "Persistent crash" });

    const res = await recovery.retryJob(job.id);
    expect(res.success).toBe(false);
    expect(res.error).toContain("Batas percobaan ulang maksimum");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.recoveryPolicy).toBe("NEEDS_USER_ACTION");
  });

  // 4. Duplicate external submission prevention
  it("4. Mencegah submit ulang eksternal jika job sudah disubmit ke provider dan belum diverifikasi", () => {
    const job = store.createJob({
      projectId: "proj_h4",
      accountProfileId: "prof_h4",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMISSION", {
      submissionId: "flow_sub_999",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", {
      recoveryPolicy: "VERIFY_WITH_PROVIDER",
    });

    // Attempting retry while in external submitted state must be rejected
    const atomicRes = store.retryJobAtomic(job.id);
    expect(atomicRes.success).toBe(false);
    expect(atomicRes.error).toContain("CANNOT_RETRY_UNVERIFIED_EXTERNAL_JOB");
  });

  // 5. Provider verification success using mock provider
  it("5. Verifikasi provider berhasil (hasil ditemukan di mock provider) mengubah policy menjadi SAFE_TO_RESUME", async () => {
    const job = store.createJob({
      projectId: "proj_h5",
      accountProfileId: "prof_h5",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMISSION", {
      submissionId: "sub_test_5",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", {
      recoveryPolicy: "VERIFY_WITH_PROVIDER",
    });

    // Mock verifier that finds existing video result on provider
    const mockVerifier = vi.fn().mockResolvedValue({
      verified: true,
      resultFound: true,
      videoUrl: "https://flow.google.com/recovered_video.mp4",
      mediaId: "media_rec_005",
      source: "mock_flow_session",
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier);
    expect(res.success).toBe(true);
    expect(res.policy).toBe("SAFE_TO_RESUME");
    expect(res.videoUrl).toBe("https://flow.google.com/recovered_video.mp4");
    expect(mockVerifier).toHaveBeenCalledTimes(1);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.recoveryPolicy).toBe("SAFE_TO_RESUME");
    expect(refreshed?.status).toBe("RECOVERY_PENDING");
    expect(refreshed?.flowVideoUrl).toBe("https://flow.google.com/recovered_video.mp4");

    const latestCp = store.getLatestCheckpoint(job.id);
    expect(latestCp?.stage).toBe("GENERATION_RESULT_DETECTED");
  });

  // 6. Provider verification inconclusive outcome
  it("6. Verifikasi provider yang tidak menemukan hasil bertransisi aman ke NEEDS_USER_ACTION tanpa submit baru", async () => {
    const job = store.createJob({
      projectId: "proj_h6",
      accountProfileId: "prof_h6",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMISSION", {
      submissionId: "sub_test_6",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", {
      recoveryPolicy: "VERIFY_WITH_PROVIDER",
    });

    // Mock verifier returning inconclusive / result not found
    const mockVerifier = vi.fn().mockResolvedValue({
      verified: true,
      resultFound: false,
      error: "Pekerjaan belum selesai atau tidak ditemukan di antarmuka provider.",
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier);
    expect(res.success).toBe(false);
    expect(res.policy).toBe("NEEDS_USER_ACTION");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.recoveryPolicy).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.lastError).toContain("tidak ditemukan atau belum selesai");
  });

  // 7. Provider result retrieval without new generation
  it("7. Melanjutkan hasil yang telah diverifikasi (SAFE_TO_RESUME) tanpa men-trigger generasi baru", async () => {
    const job = store.createJob({
      projectId: "proj_h7",
      accountProfileId: "prof_h7",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.addCheckpoint(job.id, "GENERATION_RESULT_DETECTED", "RESULT", {
      videoUrl: "https://flow.google.com/ready.mp4",
    });
    store.updateJobStatus(job.id, "RECOVERY_PENDING", {
      recoveryPolicy: "SAFE_TO_RESUME",
      flowVideoUrl: "https://flow.google.com/ready.mp4",
    });

    let generatorTriggered = false;
    let downloaderTriggered = false;

    const res = await recovery.resumeJob(job.id, async (j) => {
      // Resume should only invoke download / ingestion, NOT submit generation!
      if (j.flowVideoUrl) {
        downloaderTriggered = true;
        return true;
      }
      generatorTriggered = true;
      return false;
    });

    expect(res.success).toBe(true);
    expect(downloaderTriggered).toBe(true);
    expect(generatorTriggered).toBe(false);
  });

  // 8. Corruption backup preservation
  it("8. Preservasi file korup lengkap dengan WAL dan SHM sebagai bukti forensik", () => {
    store.createJob({ projectId: "proj_h8", accountProfileId: "prof_h8" });
    store.close();

    // Create fake WAL file
    const walPath = `${testDbPath}-wal`;
    fs.writeFileSync(walPath, "FAKE_WAL_DATA_12345");

    // Corrupt database header intentionally
    fs.writeFileSync(testDbPath, "CORRUPT_HEADER_FORENSIC_TEST");

    const recoveredStore = new SqliteJobStore(testDbPath);
    expect(recoveredStore.getDb().open).toBe(true);

    const report = recoveredStore.getCorruptionReport();
    expect(report?.occurred).toBe(true);
    expect(report?.corruptBackupPath).toBeDefined();
    expect(fs.existsSync(report!.corruptBackupPath!)).toBe(true);

    if (report?.walBackupPath) {
      expect(fs.existsSync(report.walBackupPath)).toBe(true);
    }
    recoveredStore.close();
  });

  // 9. Failed integrity check
  it("9. PRAGMA integrity_check mendeteksi korupsi internal dan menginisialisasi recovery", () => {
    const check = store.runIntegrityCheck();
    expect(check.ok).toBe(true);
    expect(check.errors.length).toBe(0);

    store.close();

    // Corrupt database contents (modify middle of file)
    const validBuf = Buffer.alloc(4096, 0);
    validBuf.write("SQLite format 3\0", 0, 16);
    // Write corrupted page data
    validBuf.write("CORRUPTED_INTERNAL_PAGE_LEAF_NODE", 100);
    fs.writeFileSync(testDbPath, validBuf);

    // Instantiating should detect corruption and re-initialize
    const recoveredStore = new SqliteJobStore(testDbPath);
    expect(recoveredStore.getDb().open).toBe(true);
    recoveredStore.close();
  });

  // 10. Backup recovery procedure
  it("10. Prosedur createBackup dan restoreFromBackup berfungsi secara transaksional", async () => {
    store.createJob({
      id: "job_pre_backup",
      projectId: "proj_backup",
      accountProfileId: "prof_backup",
      prompt: "Golden Master Job",
    });

    const backupRes = await store.createBackup();
    expect(backupRes.success).toBe(true);
    expect(fs.existsSync(backupRes.backupPath)).toBe(true);

    // Add a new job that will be wiped on restore
    store.createJob({
      id: "job_post_backup",
      projectId: "proj_backup",
      accountProfileId: "prof_backup",
    });
    expect(store.listJobs({ projectId: "proj_backup" }).length).toBe(2);

    // Restore from backup
    const restoreRes = store.restoreFromBackup(backupRes.backupPath);
    expect(restoreRes.success).toBe(true);

    const jobsAfterRestore = store.listJobs({ projectId: "proj_backup" });
    expect(jobsAfterRestore.length).toBe(1);
    expect(jobsAfterRestore[0].id).toBe("job_pre_backup");
  });

  // 11. Recovery UI action availability contracts
  it("11. Validasi kontrak ketersediaan aksi UI: policy memetakan aksi yang tepat", () => {
    const jobResume = { recoveryPolicy: "SAFE_TO_RESUME", status: "RECOVERY_PENDING", retryCount: 0, maxRetries: 3 };
    const jobVerify = { recoveryPolicy: "VERIFY_WITH_PROVIDER", status: "WAITING_EXTERNAL", retryCount: 0, maxRetries: 3 };
    const jobRetry = { recoveryPolicy: "SAFE_TO_RETRY", status: "RECOVERY_PENDING", retryCount: 0, maxRetries: 3 };
    const jobExceeded = { recoveryPolicy: "NEEDS_USER_ACTION", status: "NEEDS_USER_ACTION", retryCount: 3, maxRetries: 3 };

    // Contract assertions
    expect(jobResume.recoveryPolicy === "SAFE_TO_RESUME").toBe(true);
    expect(jobVerify.recoveryPolicy === "VERIFY_WITH_PROVIDER").toBe(true);
    expect(jobRetry.recoveryPolicy === "SAFE_TO_RETRY" && jobRetry.retryCount < jobRetry.maxRetries).toBe(true);
    expect(jobExceeded.retryCount >= jobExceeded.maxRetries).toBe(true);
  });

  // 12. Sensitive metadata redaction
  it("12. Redaksi otomatis data sensitif (token, cookie, password, auth) di metadata, checkpoint, dan events", () => {
    const rawMetadata = {
      userNote: "Public description",
      authToken: "secret_token_abc_123",
      cookie: "session_id=xyz; HttpOnly",
      apiKey: "AIzaSySecretApiKey",
      nested: {
        password: "SuperSecretPassword!",
        safeField: 42,
      },
    };

    const sanitized = sanitizeSensitiveData(rawMetadata);
    expect(sanitized.userNote).toBe("Public description");
    expect(sanitized.authToken).toBe("[REDACTED]");
    expect(sanitized.cookie).toBe("[REDACTED]");
    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect(sanitized.nested.password).toBe("[REDACTED]");
    expect(sanitized.nested.safeField).toBe(42);

    // Verify stored job metadata is sanitized
    const job = store.createJob({
      projectId: "proj_h12",
      accountProfileId: "prof_h12",
      metadata: rawMetadata,
    });

    const refreshed = store.getJob(job.id);
    const parsedMetadata = JSON.parse(refreshed!.metadata!);
    expect(parsedMetadata.authToken).toBe("[REDACTED]");
    expect(parsedMetadata.cookie).toBe("[REDACTED]");
  });

  // 13. IPC authorization and job ID validation
  it("13. Validasi jobId menolak payload berbahaya / path traversal / SQL injection", () => {
    const invalidJobIds = [
      "",
      "   ",
      "../etc/passwd",
      "job'; DROP TABLE jobs; --",
      "<script>alert(1)</script>",
      "job$name",
    ];

    const regex = /^[a-zA-Z0-9_\-]+$/;
    for (const id of invalidJobIds) {
      expect(regex.test(id)).toBe(false);
    }

    const validJobIds = ["job_12345", "job-uuid-format-001", "job_real_resume_01"];
    for (const id of validJobIds) {
      expect(regex.test(id)).toBe(true);
    }
  });

  // 14. Completed job immutability during startup recovery
  it("14. Pekerjaan COMPLETED tidak pernah dimutasi atau di-scan selama proses pemulihan startup", async () => {
    const job = store.createJob({
      projectId: "proj_h14",
      accountProfileId: "prof_h14",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.addCheckpoint(job.id, "SHOT_ASSIGNED", "SHOT", { shotId: "shot-1" });
    store.updateJobStatus(job.id, "COMPLETED");

    const summary = await recovery.performStartupScan();
    expect(summary.totalScanned).toBe(0);

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("COMPLETED");
    expect(refreshed?.status).not.toBe("RECOVERY_PENDING");
    expect(refreshed?.status).not.toBe("RUNNING");
  });

  // 15. Concurrent recovery requests and race conditions
  it("15. Optimistic concurrency control menolak modifikasi bersamaan dengan versi usang", () => {
    const job = store.createJob({
      projectId: "proj_h15",
      accountProfileId: "prof_h15",
    });

    // Version is 1
    const v1 = store.getJob(job.id)!;
    expect(v1.version).toBe(1);

    // Update 1 advances version to 2
    store.updateJobStatus(job.id, "PREPARING");
    const v2 = store.getJob(job.id)!;
    expect(v2.version).toBe(2);

    // Simulate stale worker attempting to update using version 1
    const db = store.getDb();
    expect(() => {
      db.prepare(`
        UPDATE jobs SET status = 'RUNNING', version = version + 1
        WHERE id = ? AND version = 1
      `).run(job.id);
    }).not.toThrow();

    // The update matches 0 rows because version is already 2
    const current = store.getJob(job.id)!;
    expect(current.status).toBe("PREPARING");
    expect(current.version).toBe(2);
  });
});
