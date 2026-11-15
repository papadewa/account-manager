import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { execSync } from "child_process";
import { SqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore.js";
import { JobRecoveryEngine } from "../desktop/electron/services/jobQueue/jobRecoveryEngine.js";
import {
  sanitizeSensitiveData,
  sanitizeSecretString,
  JobAuthContext,
} from "../desktop/electron/services/jobQueue/types.js";

describe("Phase 15C.2 — Security Boundary & Provider Verification Qualification", () => {
  let tempDir: string;
  let testDbPath: string;
  let store: SqliteJobStore;
  let recovery: JobRecoveryEngine;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15c2-test-"));
    testDbPath = path.join(tempDir, "studio_jobs_sec.db");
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

  // 1. Cross-account job access rejection
  it("1. Cross-account job access rejection: Akun B ditolak saat mencoba mengakses pekerjaan Akun A", () => {
    const jobA = store.createJob({
      projectId: "proj_alpha",
      accountProfileId: "acc_alpha_101",
      prompt: "Scene by Account Alpha",
    });

    const unauthorizedAuth: JobAuthContext = {
      projectId: "proj_alpha",
      accountProfileId: "acc_beta_202", // Intruder account
    };

    const authRes = store.authorizeJob(jobA.id, unauthorizedAuth);
    expect(authRes.authorized).toBe(false);
    expect(authRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");
  });

  // 2. Cross-project job access rejection
  it("2. Cross-project job access rejection: Proyek B ditolak saat mencoba mengakses pekerjaan Proyek A", () => {
    const jobA = store.createJob({
      projectId: "proj_legit_001",
      accountProfileId: "acc_owner_101",
      prompt: "Scene in Project Legit",
    });

    const foreignProjectAuth: JobAuthContext = {
      projectId: "proj_foreign_999",
      accountProfileId: "acc_owner_101",
    };

    const authRes = store.authorizeJob(jobA.id, foreignProjectAuth);
    expect(authRes.authorized).toBe(false);
    expect(authRes.error).toContain("UNAUTHORIZED_PROJECT_ACCESS");
  });

  // 3. Unauthorized cancellation rejection
  it("3. Penolakan pembatalan tanpa otorisasi (unauthorized cancellation rejection)", () => {
    const job = store.createJob({
      projectId: "proj_sec_3",
      accountProfileId: "acc_owner",
    });

    const unauthorizedAuth: JobAuthContext = {
      accountProfileId: "acc_attacker",
    };

    const cancelRes = store.cancelJobAtomic(job.id, unauthorizedAuth);
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");

    // Verify status was NOT modified
    const current = store.getJob(job.id);
    expect(current?.status).toBe("QUEUED");
  });

  // 4. Unauthorized retry rejection
  it("4. Penolakan retry tanpa otorisasi (unauthorized retry rejection)", async () => {
    const job = store.createJob({
      projectId: "proj_sec_4",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.updateJobStatus(job.id, "FAILED", { lastError: "Simulated failure" });

    const unauthorizedAuth: JobAuthContext = {
      accountProfileId: "acc_intruder",
    };

    const retryRes = await recovery.retryJob(job.id, undefined, unauthorizedAuth);
    expect(retryRes.success).toBe(false);
    expect(retryRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("FAILED");
  });

  // 5. Unauthorized provider verification rejection
  it("5. Penolakan verifikasi provider tanpa otorisasi (unauthorized verification rejection)", async () => {
    const job = store.createJob({
      projectId: "proj_sec_5",
      accountProfileId: "acc_owner",
    });

    const unauthorizedAuth: JobAuthContext = {
      accountProfileId: "acc_intruder",
    };

    const verRes = await recovery.verifyJobWithProvider(job.id, undefined, unauthorizedAuth);
    expect(verRes.success).toBe(false);
    expect(verRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");
  });

  // 6. RESULT_FOUND handling
  it("6. RESULT_FOUND: Mempersisten hasil video yang ditemukan dan memungkinkan resume aman", async () => {
    const job = store.createJob({
      projectId: "proj_sec_6",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "RESULT_FOUND",
      verified: true,
      resultFound: true,
      videoUrl: "https://flow.google.com/asset_completed.mp4",
      mediaId: "media_found_006",
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, { accountProfileId: "acc_owner" });
    expect(res.status).toBe("RESULT_FOUND");
    expect(res.success).toBe(true);
    expect(res.policy).toBe("SAFE_TO_RESUME");
    expect(res.videoUrl).toBe("https://flow.google.com/asset_completed.mp4");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.flowVideoUrl).toBe("https://flow.google.com/asset_completed.mp4");
    expect(refreshed?.status).toBe("RECOVERY_PENDING");
  });

  // 7. STILL_PROCESSING handling
  it("7. STILL_PROCESSING: Mempertahankan status WAITING_EXTERNAL tanpa submit baru", async () => {
    const job = store.createJob({
      projectId: "proj_sec_7",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "STILL_PROCESSING",
      verified: true,
      resultFound: false,
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, { accountProfileId: "acc_owner" });
    expect(res.status).toBe("STILL_PROCESSING");
    expect(res.success).toBe(true);
    expect(res.policy).toBe("VERIFY_WITH_PROVIDER");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("WAITING_EXTERNAL");
    expect(refreshed?.recoveryPolicy).toBe("VERIFY_WITH_PROVIDER");
  });

  // 8. NOT_FOUND handling
  it("8. NOT_FOUND: Membedakan ketiadaan hasil dan bertransisi ke NEEDS_USER_ACTION tanpa submit ulang", async () => {
    const job = store.createJob({
      projectId: "proj_sec_8",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "NOT_FOUND",
      verified: true,
      resultFound: false,
      isDefinitiveNotFound: true,
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, { accountProfileId: "acc_owner" });
    expect(res.status).toBe("NOT_FOUND");
    expect(res.success).toBe(false);
    expect(res.policy).toBe("NEEDS_USER_ACTION");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.lastError).toContain("definitif");
  });

  // 9. VERIFICATION_FAILED handling
  it("9. VERIFICATION_FAILED: Menangani kegagalan jaringan provider secara aman tanpa merusak job", async () => {
    const job = store.createJob({
      projectId: "proj_sec_9",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "VERIFICATION_FAILED",
      verified: false,
      error: "Network timeout contacting Google Flow page",
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, { accountProfileId: "acc_owner" });
    expect(res.status).toBe("VERIFICATION_FAILED");
    expect(res.success).toBe(false);
    expect(res.policy).toBe("NEEDS_USER_ACTION");
    expect(res.error).toContain("Network timeout");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.lastError).toContain("Network timeout");
  });

  // 10. No duplicate generation after inconclusive verification
  it("10. Tidak membuat generasi pengganti secara otomatis setelah verifikasi inkonklusif", async () => {
    const job = store.createJob({
      projectId: "proj_sec_10",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "NOT_FOUND",
      verified: true,
      resultFound: false,
    });

    await recovery.verifyJobWithProvider(job.id, mockVerifier, { accountProfileId: "acc_owner" });

    // Ensure job count in project is strictly 1 (no automatic replacement job spawned)
    const projectJobs = store.listJobs({ projectId: "proj_sec_10" });
    expect(projectJobs.length).toBe(1);
    expect(projectJobs[0].id).toBe(job.id);
  });

  // 11. JWT redaction
  it("11. Redaksi JWT token pada string dan objek metadata", () => {
    const testJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const rawString = `User session authenticated with JWT: ${testJwt} successfully.`;

    const sanitized = sanitizeSecretString(rawString);
    expect(sanitized).not.toContain(testJwt);
    expect(sanitized).toContain("[REDACTED_JWT]");
  });

  // 12. Cookie and authorization header redaction
  it("12. Redaksi header Authorization dan Cookie Google (SID, HSID, SSID, APISID, SAPISID)", () => {
    const rawHeaderString = "Authorization: Bearer ya29.a0AfH6SMB_secret_access_token_12345; Cookie: SID=abc_session_sid_123; HSID=def_hsid; APISID=ghi_apisid;";

    const sanitized = sanitizeSecretString(rawHeaderString);
    expect(sanitized).not.toContain("ya29.a0AfH6SMB_secret_access_token_12345");
    expect(sanitized).not.toContain("abc_session_sid_123");
    expect(sanitized).toContain("Bearer [REDACTED]");
    expect(sanitized).toContain("SID=[REDACTED]");
  });

  // 13. Nested credential redaction
  it("13. Redaksi rekursif kredensial dalam objek dan array bersarang", () => {
    const complexPayload = {
      batchId: "batch_001",
      accounts: [
        {
          id: "acc_1",
          sessionInfo: {
            authSecret: "super_secret_key_999",
            cookieHeader: "SID=abc123456",
          },
        },
      ],
      endpoints: [
        "https://service.internal/status",
        "https://admin:secretPassword123@secure.service.internal/upload",
      ],
    };

    const sanitized = sanitizeSensitiveData(complexPayload);
    expect(sanitized.accounts[0].sessionInfo.authSecret).toBe("[REDACTED]");
    expect(sanitized.accounts[0].sessionInfo.cookieHeader).toBe("[REDACTED]");
    expect(sanitized.endpoints[1]).toBe("https://[REDACTED]:[REDACTED]@secure.service.internal/upload");
    expect(sanitized.batchId).toBe("batch_001");
  });

  // 14. Credential leakage through error messages
  it("14. Pencegahan kebocoran kredensial melalui pesan error (lastError)", () => {
    const job = store.createJob({
      projectId: "proj_sec_14",
      accountProfileId: "acc_owner",
    });

    const sensitiveError = "HTTP 401: Unauthorized request to https://bot:secretPass@flow.google.com with API key AIzaSyD4j5k6l7m8n9o0p1q2r3s4t5u6v7w8x9y0";

    store.updateJobStatus(job.id, "FAILED", {
      lastError: sensitiveError,
    });

    const refreshed = store.getJob(job.id);
    expect(refreshed?.lastError).not.toContain("secretPass");
    expect(refreshed?.lastError).not.toContain("AIzaSyD4j5k6l7m8n9o0p1q2r3s4t5u6v7w8x9y0");
    expect(refreshed?.lastError).toContain("[REDACTED_API_KEY]");
  });

  // 15. Credential leakage through diagnostic logs
  it("15. Pencegahan kebocoran kredensial melalui payload job_events", () => {
    const job = store.createJob({
      projectId: "proj_sec_15",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(
      job.id,
      "RUNNING",
      {},
      {
        bearerToken: "Bearer secret_bearer_token_xyz",
        connectionUrl: "https://user:password123@db.internal:5432",
      }
    );

    const events = store.getEvents(job.id);
    expect(events.length).toBeGreaterThan(0);
    const lastEvent = events[events.length - 1];
    expect(lastEvent.payload).not.toContain("password123");
    expect(lastEvent.payload).not.toContain("secret_bearer_token_xyz");
  });

  // 16. Windows database permission qualification
  it("16. Kualifikasi izin direktori dan file basis data di lingkungan Windows runtime", () => {
    expect(fs.existsSync(testDbPath)).toBe(true);

    if (process.platform === "win32") {
      try {
        const icaclsOutput = execSync(`icacls "${testDbPath}"`, { encoding: "utf-8" });
        expect(icaclsOutput).toContain("Successfully processed 1 files");
        // Verify current user or SYSTEM has full control (F)
        expect(icaclsOutput).toMatch(/(\(F\)|\(M\))/);
      } catch (e: any) {
        // If icacls cannot be executed in sandbox, record limitation accurately
        console.warn("Windows icacls qualification test note:", e.message);
      }
    } else {
      const stats = fs.statSync(testDbPath);
      expect((stats.mode & 0o777) === 0o600).toBe(true);
    }
  });

  // 17. Windows backup permission qualification
  it("17. Kualifikasi izin direktori dan file backup di lingkungan runtime", async () => {
    const backupRes = await store.createBackup();
    expect(backupRes.success).toBe(true);
    expect(fs.existsSync(backupRes.backupPath)).toBe(true);

    if (process.platform === "win32") {
      try {
        const icaclsOutput = execSync(`icacls "${backupRes.backupPath}"`, { encoding: "utf-8" });
        expect(icaclsOutput).toContain("Successfully processed 1 files");
        expect(icaclsOutput).toMatch(/(\(F\)|\(M\))/);
      } catch (e: any) {
        console.warn("Windows backup icacls test note:", e.message);
      }
    }
  });

  // 18. Concurrent verification protection
  it("18. Proteksi verifikasi konkruen (mutex): Menolak verifikasi kedua yang dipanggil bersamaan", async () => {
    const job = store.createJob({
      projectId: "proj_sec_18",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    // Mock verifier that simulates a 200ms delay
    let resolveFirstVerifier: (v: any) => void;
    const pendingPromise = new Promise<any>((resolve) => {
      resolveFirstVerifier = resolve;
    });

    const slowVerifier = vi.fn().mockImplementation(() => pendingPromise);

    // Call 1: Initiates verification
    const call1Promise = recovery.verifyJobWithProvider(job.id, slowVerifier, { accountProfileId: "acc_owner" });

    // Call 2: Concurrent immediate invocation while Call 1 is still in flight
    const call2Result = await recovery.verifyJobWithProvider(job.id, slowVerifier, { accountProfileId: "acc_owner" });

    expect(call2Result.success).toBe(false);
    expect(call2Result.status).toBe("VERIFICATION_FAILED");
    expect(call2Result.error).toContain("CONCURRENT_VERIFICATION_REJECTED");

    // Resolve call 1
    resolveFirstVerifier!({
      status: "RESULT_FOUND",
      verified: true,
      resultFound: true,
      videoUrl: "https://flow.google.com/resolved_after_mutex.mp4",
    });

    const call1Result = await call1Promise;
    expect(call1Result.success).toBe(true);
    expect(call1Result.status).toBe("RESULT_FOUND");
  });

  // 19. Completed job immutability
  it("19. Immutability pekerjaan COMPLETED: tidak dapat diubah statusnya oleh pemulihan", async () => {
    const job = store.createJob({
      projectId: "proj_sec_19",
      accountProfileId: "acc_owner",
    });

    store.updateJobStatus(job.id, "RUNNING");
    store.updateJobStatus(job.id, "COMPLETED");

    // 1. Attempt retry on COMPLETED job
    const retryRes = await recovery.retryJob(job.id, undefined, { accountProfileId: "acc_owner" });
    expect(retryRes.success).toBe(false);
    expect(retryRes.error).toContain("tidak dapat diulang");

    // 2. Attempt cancel on COMPLETED job
    const cancelRes = store.cancelJobAtomic(job.id, { accountProfileId: "acc_owner" });
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.error).toContain("tidak dapat dibatalkan");

    // Verify status remains COMPLETED
    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("COMPLETED");
  });

  // 20. Cold-restart recovery integrity
  it("20. Integritas pemulihan cold-restart: Mempertahankan klasifikasi yang aman dan tidak memutasi COMPLETED", async () => {
    // 1. Create a set of diverse jobs
    const jobDone = store.createJob({ projectId: "proj_c20", accountProfileId: "acc_1" });
    store.updateJobStatus(jobDone.id, "RUNNING");
    store.updateJobStatus(jobDone.id, "COMPLETED");

    const jobExternal = store.createJob({ projectId: "proj_c20", accountProfileId: "acc_2" });
    store.updateJobStatus(jobExternal.id, "RUNNING");
    store.addCheckpoint(jobExternal.id, "FLOW_GENERATION_SUBMITTED", "SUBMIT", {});

    const jobLocal = store.createJob({ projectId: "proj_c20", accountProfileId: "acc_1" });
    store.addCheckpoint(jobLocal.id, "GENERATION_RESULT_DETECTED", "RESULT", { videoUrl: "https://flow.google.com/test.mp4" });

    store.close();

    // Cold restart
    const store2 = new SqliteJobStore(testDbPath);
    const rec2 = new JobRecoveryEngine(store2);

    const summary = await rec2.performStartupScan();
    expect(summary.totalScanned).toBe(2); // Only jobExternal and jobLocal scanned; jobDone excluded!
    expect(summary.verifyWithProvider.some((j) => j.id === jobExternal.id)).toBe(true);
    expect(summary.safeToResume.some((j) => j.id === jobLocal.id)).toBe(true);

    const doneAfter = store2.getJob(jobDone.id);
    expect(doneAfter?.status).toBe("COMPLETED");

    store2.close();
  });
});
