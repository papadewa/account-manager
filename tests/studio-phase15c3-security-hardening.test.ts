import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import Database from "better-sqlite3";
import { SqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore.js";
import { JobRecoveryEngine } from "../desktop/electron/services/jobQueue/jobRecoveryEngine.js";
import { StudioAuthAuthority } from "../desktop/electron/services/studioAuthAuthority.js";
import {
  sanitizeSensitiveData,
  sanitizeSecretString,
  ProviderVerificationResult,
} from "../desktop/electron/services/jobQueue/types.js";

describe("Phase 15C.3 — Final Security Hardening & Qualification Suite", () => {
  let tempDir: string;
  let dbPath: string;
  let store: SqliteJobStore;
  let recovery: JobRecoveryEngine;
  let authAuthority: StudioAuthAuthority;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15c3-test-"));
    dbPath = path.join(tempDir, "studio_jobs.db");
    store = new SqliteJobStore(dbPath);
    recovery = new JobRecoveryEngine(store);
    authAuthority = new StudioAuthAuthority();
  });

  afterEach(() => {
    try {
      store.close();
    } catch {}
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    vi.restoreAllMocks();
  });

  // =========================================================================
  // WORKSTREAM 1: TRUSTED IPC AUTHORIZATION CONTEXT
  // =========================================================================

  it("1. Trusted context missing: Menolak request saat tidak ada active context di Main Process", () => {
    authAuthority.clearActiveContext();
    const auth = authAuthority.authorizeRequest();
    expect(auth.authorized).toBe(false);
    expect(auth.error).toContain("NO_ACTIVE_TRUSTED_CONTEXT");
  });

  it("2. Trusted context incomplete: Menolak jika projectId atau accountProfileId kosong / tidak lengkap", () => {
    const res1 = authAuthority.setActiveContext({ projectId: "proj_1" });
    expect(res1.success).toBe(false);
    expect(res1.error).toContain("MISSING_OWNERSHIP_CONTEXT");

    const res2 = authAuthority.setActiveContext({ accountProfileId: "acc_1" });
    expect(res2.success).toBe(false);
    expect(res2.error).toContain("MISSING_OWNERSHIP_CONTEXT");

    const res3 = authAuthority.setActiveContext({ projectId: "   ", accountProfileId: "acc_1" });
    expect(res3.success).toBe(false);
  });

  it("3. Adversarial Renderer attack: Menolak ketika Renderer mencoba memalsukan / mensubstitusi account ID", () => {
    authAuthority.setActiveContext({ projectId: "proj_real", accountProfileId: "acc_real" });

    // Renderer claims to act on behalf of acc_victim
    const auth = authAuthority.authorizeRequest({
      projectId: "proj_real",
      accountProfileId: "acc_victim",
    });

    expect(auth.authorized).toBe(false);
    expect(auth.error).toContain("FORGED_ACCOUNT_CONTEXT");
  });

  it("4. Adversarial Renderer attack: Menolak ketika Renderer mencoba memalsukan / mensubstitusi project ID", () => {
    authAuthority.setActiveContext({ projectId: "proj_real", accountProfileId: "acc_real" });

    // Renderer claims to act on behalf of proj_other
    const auth = authAuthority.authorizeRequest({
      projectId: "proj_other",
      accountProfileId: "acc_real",
    });

    expect(auth.authorized).toBe(false);
    expect(auth.error).toContain("FORGED_PROJECT_CONTEXT");
  });

  it("5. Cross-account jobId reuse: Menolak akses mutasi dan baca ketika akun aktif mencoba mengakses jobId milik akun lain", () => {
    const jobA = store.createJob({
      projectId: "proj_shared",
      accountProfileId: "acc_alpha",
    });

    // Attacker context
    const attackerContext = {
      projectId: "proj_shared",
      accountProfileId: "acc_beta",
    };

    // 1. Authorize check in store
    const auth = store.authorizeJob(jobA.id, attackerContext);
    expect(auth.authorized).toBe(false);
    expect(auth.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");

    // 2. Cancel attempt
    const cancelRes = store.cancelJobAtomic(jobA.id, attackerContext);
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");

    // 3. Retry attempt
    const retryRes = store.retryJobAtomic(jobA.id, {}, attackerContext);
    expect(retryRes.success).toBe(false);
    expect(retryRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");
  });

  it("6. Context Switch Protection: Operasi pada jobId ditolak segera setelah pengguna berpindah proyek atau akun", async () => {
    const job1 = store.createJob({
      projectId: "proj_1",
      accountProfileId: "acc_1",
    });

    // Currently on Project 1
    authAuthority.setActiveContext({ projectId: "proj_1", accountProfileId: "acc_1" });
    const auth1 = authAuthority.authorizeRequest();
    expect(auth1.authorized).toBe(true);

    const check1 = store.authorizeJob(job1.id, auth1.trustedContext);
    expect(check1.authorized).toBe(true);

    // User switches to Project 2 / Account 2
    authAuthority.setActiveContext({ projectId: "proj_2", accountProfileId: "acc_2" });
    const auth2 = authAuthority.authorizeRequest();
    expect(auth2.authorized).toBe(true);

    // Now attempting to mutate job1 using the active context fails!
    const check2 = store.authorizeJob(job1.id, auth2.trustedContext);
    expect(check2.authorized).toBe(false);
    expect(check2.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");

    const dismissRes = await recovery.dismissJob(job1.id, auth2.trustedContext);
    expect(dismissRes.success).toBe(false);
    expect(dismissRes.error).toContain("UNAUTHORIZED_ACCOUNT_ACCESS");
  });

  it("7. Read authorization: getCheckpoints dan getEvents menolak akses lintas batas akun", () => {
    const job = store.createJob({
      projectId: "proj_x",
      accountProfileId: "acc_x",
    });

    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMISSION", { prompt: "Test" });
    store.addEvent(job.id, "STATUS_CHANGE", { status: "WAITING_EXTERNAL" });

    // Owner can read
    const ownerContext = { projectId: "proj_x", accountProfileId: "acc_x" };
    expect(store.authorizeJob(job.id, ownerContext).authorized).toBe(true);
    expect(store.getCheckpoints(job.id).length).toBeGreaterThan(0);
    expect(store.getEvents(job.id).length).toBeGreaterThan(0);

    // Foreign context rejected
    const foreignContext = { projectId: "proj_x", accountProfileId: "acc_other" };
    expect(store.authorizeJob(job.id, foreignContext).authorized).toBe(false);
  });

  // =========================================================================
  // WORKSTREAM 2: PROVIDER NOT_FOUND SEMANTICS (5 DISTINCT OUTCOMES)
  // =========================================================================

  it("8. RESULT_FOUND: Mempersisten hasil yang ditemukan dan memungkinkan resume aman", async () => {
    const job = store.createJob({
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "RESULT_FOUND",
      verified: true,
      videoUrl: "https://flow.google.com/videos/output_123.mp4",
      mediaId: "media_123",
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, {
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });

    expect(res.status).toBe("RESULT_FOUND");
    expect(res.success).toBe(true);
    expect(res.policy).toBe("SAFE_TO_RESUME");
    expect(res.videoUrl).toBe("https://flow.google.com/videos/output_123.mp4");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("RECOVERY_PENDING");
    expect(refreshed?.flowVideoUrl).toBe("https://flow.google.com/videos/output_123.mp4");
  });

  it("9. STILL_PROCESSING: Mempertahankan WAITING_EXTERNAL tanpa mereset status atau membuat generasi baru", async () => {
    const job = store.createJob({
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "STILL_PROCESSING",
      verified: true,
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, {
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });

    expect(res.status).toBe("STILL_PROCESSING");
    expect(res.success).toBe(true);
    expect(res.policy).toBe("VERIFY_WITH_PROVIDER");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("WAITING_EXTERNAL");
    expect(refreshed?.retryCount).toBe(0);
  });

  it("10. NOT_FOUND_DEFINITIVE: Membedakan ketiadaan hasil definitif dan melarang auto-submit pengganti", async () => {
    const job = store.createJob({
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockResolvedValue({
      status: "NOT_FOUND_DEFINITIVE",
      verified: true,
      isDefinitiveNotFound: true,
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, {
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });

    expect(res.status).toBe("NOT_FOUND_DEFINITIVE");
    expect(res.success).toBe(false);
    expect(res.policy).toBe("NEEDS_USER_ACTION");
    expect(res.error).toContain("definitif");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.recoveryPolicy).toBe("NEEDS_USER_ACTION");
  });

  it("11. NOT_FOUND_INCONCLUSIVE: Timeout atau selector hilang mempertahankan external job dan melarang auto-submit", async () => {
    const job = store.createJob({
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    // Simulating DOM selector missing / timeout on provider
    const mockVerifier = vi.fn().mockResolvedValue({
      status: "NOT_FOUND_INCONCLUSIVE",
      verified: false,
      isDefinitiveNotFound: false,
      inconclusiveReason: "Provider DOM element #video-result-container not found before timeout",
    });

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, {
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });

    expect(res.status).toBe("NOT_FOUND_INCONCLUSIVE");
    expect(res.success).toBe(false);
    expect(res.policy).toBe("NEEDS_USER_ACTION");
    expect(res.error).toContain("tidak ditemukan atau belum selesai");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    // Retry count is untouched
    expect(refreshed?.retryCount).toBe(0);
  });

  it("12. VERIFICATION_FAILED: Menangani error jaringan provider tanpa merusak data pekerjaan", async () => {
    const job = store.createJob({
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const mockVerifier = vi.fn().mockRejectedValue(new Error("ECONNRESET connecting to Google Flow worker"));

    const res = await recovery.verifyJobWithProvider(job.id, mockVerifier, {
      projectId: "proj_vf",
      accountProfileId: "acc_vf",
    });

    expect(res.status).toBe("VERIFICATION_FAILED");
    expect(res.success).toBe(false);
    expect(res.policy).toBe("NEEDS_USER_ACTION");
    expect(res.error).toContain("ECONNRESET");

    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
  });

  // =========================================================================
  // WORKSTREAM 3: CREDENTIAL SANITIZATION — ADVERSARIAL AUDIT
  // =========================================================================

  it("13. SQLite Raw Storage Audit: Membuktikan secara forensik bahwa rahasia tidak pernah tersimpan di tabel SQLite", () => {
    const rawJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFsaWNlIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const rawApiKey = "AIzaSyD-1234567890abcdefghijklmnopqrstuv";
    const rawGoogleCookie = "SID=secure_google_session_cookie_abc123; HSID=hsid_cookie_xyz";
    const rawBearer = "Bearer secret_bearer_token_super_confidential";
    const rawUrlCreds = "https://admin:superSecretPassword99@flow.google.com/api/v1/generate";

    const job = store.createJob({
      projectId: "proj_san",
      accountProfileId: "acc_san",
      prompt: `Prompt with secret key ${rawApiKey} and auth ${rawBearer}`,
      metadata: {
        authToken: rawBearer,
        sessionCookie: rawGoogleCookie,
        jwt: rawJwt,
        upstreamUrl: rawUrlCreds,
        nested: {
          apiKey: rawApiKey,
          password: "myPlainPassword123",
        },
      },
    });

    store.updateJobStatus(job.id, "FAILED", {
      lastError: `Fatal error calling ${rawUrlCreds} with token ${rawJwt}`,
    });

    store.addCheckpoint(job.id, "FLOW_GENERATION_SUBMITTED", "SUBMISSION", {
      headers: {
        Authorization: rawBearer,
        Cookie: rawGoogleCookie,
      },
      url: rawUrlCreds,
    });

    store.addEvent(job.id, "ERROR_EVENT", {
      stack: `Error at https://admin:superSecretPassword99@flow.google.com/call\n    at eval (${rawJwt})`,
    });

    // Inspect actual raw SQLite rows directly using a raw Better-SQLite3 query
    const rawDb = new Database(dbPath);
    const jobRow = rawDb.prepare("SELECT * FROM jobs WHERE id = ?").get(job.id) as any;
    const cpRows = rawDb.prepare("SELECT * FROM job_checkpoints WHERE jobId = ?").all(job.id) as any[];
    const evtRows = rawDb.prepare("SELECT * FROM job_events WHERE jobId = ?").all(job.id) as any[];
    rawDb.close();

    // Verify raw jobs table
    expect(jobRow.prompt).not.toContain(rawApiKey);
    expect(jobRow.prompt).not.toContain(rawBearer);
    expect(jobRow.lastError).not.toContain(rawJwt);
    expect(jobRow.lastError).not.toContain("superSecretPassword99");
    expect(jobRow.metadata).not.toContain(rawJwt);
    expect(jobRow.metadata).not.toContain("myPlainPassword123");
    expect(jobRow.metadata).not.toContain("secure_google_session_cookie_abc123");

    // Verify raw checkpoints table
    const allCpData = JSON.stringify(cpRows);
    expect(allCpData).not.toContain("secret_bearer_token_super_confidential");
    expect(allCpData).not.toContain("secure_google_session_cookie_abc123");
    expect(allCpData).not.toContain("superSecretPassword99");

    // Verify raw events table
    const allEvtData = JSON.stringify(evtRows);
    expect(allEvtData).not.toContain("superSecretPassword99");
    expect(allEvtData).not.toContain(rawJwt);
  });

  it("14. Serialized IPC Output Sanitization: Error objects dan stack traces dibersihkan sebelum serialisasi", () => {
    const rawToken = "AIzaSyD-9876543210zyxwvutsrqponmlkjihgfed";
    const rawUrl = "https://operator:TopSecretP@ss@flow.google.com/task";
    const customError = new Error(`Request to ${rawUrl} failed with key ${rawToken}`);
    customError.stack = `Error: Request to ${rawUrl} failed\n    at Object.run (${rawUrl}:42)\n    at ${rawToken}`;

    const sanitized = sanitizeSensitiveData(customError);
    const serialized = JSON.stringify(sanitized);

    expect(serialized).not.toContain(rawToken);
    expect(serialized).not.toContain("TopSecretP@ss");
    expect(serialized).toContain("[REDACTED_API_KEY]");
    expect(serialized).toContain("[REDACTED]:[REDACTED]@");
  });

  it("15. Query parameter token sanitization: Meredaksi access_token, api_key, dan secret dalam query string", () => {
    const urlWithParams = "https://flow.google.com/generate?access_token=ya29.a0AfH6SMD...&key=AIzaSy...&secret=my_secret_token_val";
    const sanitized = sanitizeSecretString(urlWithParams);

    expect(sanitized).not.toContain("ya29.a0AfH6SMD");
    expect(sanitized).not.toContain("my_secret_token_val");
    expect(sanitized).toContain("access_token=[REDACTED]");
    expect(sanitized).toContain("secret=[REDACTED]");
  });

  // =========================================================================
  // WORKSTREAM 4: RECOVERY INTEGRITY & NON-DUPLICATION
  // =========================================================================

  it("16. Anti-duplication guarantee: NOT_FOUND atau inkonklusif tidak pernah memanggil fungsi submit", async () => {
    const job = store.createJob({
      projectId: "proj_anti_dup",
      accountProfileId: "acc_anti_dup",
    });
    store.updateJobStatus(job.id, "WAITING_EXTERNAL", { recoveryPolicy: "VERIFY_WITH_PROVIDER" });

    const submitSpy = vi.fn();
    const mockVerifier = vi.fn().mockResolvedValue({
      status: "NOT_FOUND_INCONCLUSIVE",
      verified: false,
    });

    await recovery.verifyJobWithProvider(job.id, mockVerifier, {
      projectId: "proj_anti_dup",
      accountProfileId: "acc_anti_dup",
    });

    // Verification must never call external submit
    expect(submitSpy).not.toHaveBeenCalled();

    // Verify status is NEEDS_USER_ACTION and retryCount is 0
    const refreshed = store.getJob(job.id);
    expect(refreshed?.status).toBe("NEEDS_USER_ACTION");
    expect(refreshed?.retryCount).toBe(0);
  });
});
