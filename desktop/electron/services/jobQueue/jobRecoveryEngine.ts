import { SqliteJobStore, sqliteJobStore } from "./sqliteJobStore.js";
import {
  JobEntity,
  JobStatus,
  RecoveryPolicy,
  CheckpointStage,
  ProviderVerificationResult,
  ProviderVerificationStatus,
  JobAuthContext,
} from "./types.js";

export interface RecoveryScanSummary {
  totalScanned: number;
  safeToResume: JobEntity[];
  verifyWithProvider: JobEntity[];
  safeToRetry: JobEntity[];
  needsUserAction: JobEntity[];
  unrecoverable: JobEntity[];
  corruptionReport?: any;
}

export class JobRecoveryEngine {
  private store: SqliteJobStore;
  private inFlightVerifications = new Set<string>();

  constructor(customStore?: SqliteJobStore) {
    this.store = customStore || sqliteJobStore;
  }

  /**
   * Scans SQLite Job Store upon application startup (Cold Restart Scan)
   * to classify all in-flight or interrupted jobs.
   */
  public async performStartupScan(): Promise<RecoveryScanSummary> {
    console.log("[JobRecoveryEngine] Starting cold-restart recovery scan...");

    // Find all incomplete jobs (not COMPLETED and not CANCELLED)
    const incompleteJobs = this.store.listJobs({
      status: ["QUEUED", "PREPARING", "RUNNING", "WAITING_EXTERNAL", "RECOVERY_PENDING", "RETRYING", "NEEDS_USER_ACTION", "FAILED"],
    });

    const summary: RecoveryScanSummary = {
      totalScanned: incompleteJobs.length,
      safeToResume: [],
      verifyWithProvider: [],
      safeToRetry: [],
      needsUserAction: [],
      unrecoverable: [],
    };

    for (const job of incompleteJobs) {
      // Already parked for a human: do not re-classify it on every restart.
      // NEEDS_USER_ACTION cannot legally transition to RECOVERY_PENDING, and
      // retrying the same illegal write produced one warning per such job on
      // every launch (63 jobs in the observed workspace).
      if (job.status === "NEEDS_USER_ACTION") {
        summary.needsUserAction.push(job);
        continue;
      }
      const latestCheckpoint = this.store.getLatestCheckpoint(job.id);
      const stage = (latestCheckpoint?.stage || job.currentStage) as CheckpointStage;
      let policy: RecoveryPolicy = "UNRECOVERABLE";
      let nextStatus: JobStatus = "RECOVERY_PENDING";

      // Classification Logic based on durable checkpoints
      if (job.retryCount >= job.maxRetries) {
        policy = "NEEDS_USER_ACTION";
        nextStatus = "NEEDS_USER_ACTION";
        summary.needsUserAction.push(job);
      } else if (job.status === "FAILED") {
        policy = "SAFE_TO_RETRY";
        nextStatus = "FAILED";
        summary.safeToRetry.push(job);
      } else if (stage === "VIDEO_DOWNLOADED" || stage === "MEDIA_VALIDATED" || stage === "MUSIC_ASSET_REGISTERED") {
        // Video/Audio file already on disk; safe to proceed with asset registration / shot assignment
        policy = "SAFE_TO_RESUME";
        summary.safeToResume.push(job);
      } else if (stage === "GENERATION_RESULT_DETECTED") {
        // Video URL resolved from Google Flow; safe to download directly without re-generating
        policy = "SAFE_TO_RESUME";
        summary.safeToResume.push(job);
      } else if (
        stage === "FLOW_GENERATION_SUBMITTED" ||
        stage === "PROVIDER_IDENTIFIER_RECEIVED" ||
        stage === "MUSIC_PROMPT_SUBMITTED"
      ) {
        // Submitted to external provider: MUST VERIFY first, NEVER re-submit automatically!
        policy = "VERIFY_WITH_PROVIDER";
        nextStatus = "WAITING_EXTERNAL";
        summary.verifyWithProvider.push(job);
      } else if (
        stage === "JOB_ACCEPTED" ||
        stage === "ACCOUNT_PREFLIGHT_COMPLETED" ||
        stage === "PROMPT_PREPARED" ||
        stage === "MUSIC_JOB_PREPARED" ||
        job.status === "QUEUED"
      ) {
        // Interrupted before external submission occurred: safe to retry without quota risk
        policy = "SAFE_TO_RETRY";
        summary.safeToRetry.push(job);
      } else {
        policy = "UNRECOVERABLE";
        summary.unrecoverable.push(job);
      }

      // Persist classified recovery policy & status
      try {
        this.store.updateJobStatus(job.id, nextStatus, {
          recoveryPolicy: policy,
          lastError: job.lastError || "Aplikasi ditutup saat pekerjaan sedang berlangsung (Cold Restart).",
        }, { checkpointStage: stage, scanTime: Date.now() });
      } catch (err) {
        console.warn(`[JobRecoveryEngine] Warning updating job ${job.id} during scan:`, err);
      }
    }

    console.log(
      `[JobRecoveryEngine] Recovery scan complete: ${summary.totalScanned} in-flight jobs found ` +
      `(${summary.safeToResume.length} safe to resume, ${summary.verifyWithProvider.length} verify provider, ` +
      `${summary.safeToRetry.length} safe to retry, ${summary.needsUserAction.length} needs user action)`
    );

    summary.corruptionReport = this.store.getCorruptionReport();
    return summary;
  }

  /**
   * Resumes a job that was determined SAFE_TO_RESUME.
   * Enforces authorization and completed job immutability.
   */
  public async resumeJob(
    jobId: string,
    executor?: (job: JobEntity) => Promise<boolean>,
    authContext?: JobAuthContext
  ): Promise<{ success: boolean; error?: string }> {
    const auth = this.store.authorizeJob(jobId, authContext);
    if (!auth.authorized) {
      return { success: false, error: auth.error };
    }
    const job = auth.job!;

    if (job.status === "COMPLETED") {
      return { success: false, error: "Pekerjaan yang telah selesai (COMPLETED) tidak dapat dimodifikasi." };
    }

    if (job.recoveryPolicy !== "SAFE_TO_RESUME") {
      return {
        success: false,
        error: `Pekerjaan ini tidak memenuhi syarat SAFE_TO_RESUME (Policy: ${job.recoveryPolicy}).`,
      };
    }

    this.store.updateJobStatus(jobId, "RUNNING", {
      lastError: null,
    });

    if (executor) {
      try {
        const ok = await executor(job);
        return { success: ok };
      } catch (e: any) {
        this.store.updateJobStatus(jobId, "FAILED", {
          lastError: e.message || "Gagal melanjutkan pekerjaan.",
        });
        return { success: false, error: e.message };
      }
    }

    return { success: true };
  }

  /**
   * Retries a job that was determined SAFE_TO_RETRY.
   * Enforces authorization, atomic transaction, retryCount increment, and maxRetries boundary.
   */
  public async retryJob(
    jobId: string,
    executor?: (job: JobEntity) => Promise<boolean>,
    authContext?: JobAuthContext
  ): Promise<{ success: boolean; error?: string }> {
    const auth = this.store.authorizeJob(jobId, authContext);
    if (!auth.authorized) {
      return { success: false, error: auth.error };
    }
    const job = auth.job!;

    if (job.status === "COMPLETED") {
      return { success: false, error: "Pekerjaan yang telah selesai (COMPLETED) tidak dapat diulang." };
    }

    if (job.recoveryPolicy !== "SAFE_TO_RETRY" && job.status !== "FAILED") {
      return {
        success: false,
        error: `Pekerjaan ini tidak memenuhi syarat SAFE_TO_RETRY (Policy: ${job.recoveryPolicy}).`,
      };
    }

    const atomicRes = this.store.retryJobAtomic(jobId, { maxRetries: job.maxRetries }, authContext);
    if (!atomicRes.success) {
      return { success: false, error: atomicRes.error };
    }

    const retryingJob = atomicRes.job || job;

    if (executor) {
      try {
        const ok = await executor(retryingJob);
        return { success: ok };
      } catch (e: any) {
        this.store.updateJobStatus(jobId, "FAILED", {
          lastError: e.message || "Gagal mengulang pekerjaan.",
        });
        return { success: false, error: e.message };
      }
    }

    return { success: true };
  }

  /**
   * Verifies an in-flight external job with Google Flow session.
   * Supports four explicit outcomes:
   * 1. RESULT_FOUND: video URL resolved, transitions to SAFE_TO_RESUME.
   * 2. STILL_PROCESSING: provider is still rendering, retains WAITING_EXTERNAL state without resubmitting.
   * 3. NOT_FOUND: generation missing or inconclusive, transitions to NEEDS_USER_ACTION without resubmitting.
   * 4. VERIFICATION_FAILED: provider unreachable or error, preserves job, transitions to NEEDS_USER_ACTION.
   * Protected against concurrent duplicate verifications and unauthorized cross-account access.
   */
  public async verifyJobWithProvider(
    jobId: string,
    verifier?: (job: JobEntity) => Promise<ProviderVerificationResult>,
    authContext?: JobAuthContext
  ): Promise<{ status: ProviderVerificationStatus; success: boolean; policy: RecoveryPolicy; videoUrl?: string; error?: string }> {
    const auth = this.store.authorizeJob(jobId, authContext);
    if (!auth.authorized) {
      return {
        status: "VERIFICATION_FAILED",
        success: false,
        policy: "UNRECOVERABLE",
        error: auth.error,
      };
    }
    const job = auth.job!;

    if (job.status === "COMPLETED") {
      return {
        status: "RESULT_FOUND",
        success: true,
        policy: "SAFE_TO_RESUME",
        videoUrl: job.flowVideoUrl || undefined,
        error: "Pekerjaan telah selesai sebelumnya.",
      };
    }

    // Concurrent verification protection (Mutex)
    if (this.inFlightVerifications.has(jobId)) {
      return {
        status: "VERIFICATION_FAILED",
        success: false,
        policy: job.recoveryPolicy,
        error: "CONCURRENT_VERIFICATION_REJECTED: Verifikasi provider untuk pekerjaan ini sedang berlangsung.",
      };
    }

    this.inFlightVerifications.add(jobId);

    try {
      // Record verification attempt
      this.store.updateJobStatus(jobId, "WAITING_EXTERNAL", {
        lastError: null,
      }, {
        verificationAttemptedAt: Date.now(),
        accountProfileId: job.accountProfileId,
        currentStage: job.currentStage,
      });

      if (verifier) {
        try {
          const res = await verifier(job);

          // 1. RESULT_FOUND
          if (res.status === "RESULT_FOUND" || (res.verified && res.resultFound && res.videoUrl)) {
            this.store.addCheckpoint(jobId, "GENERATION_RESULT_DETECTED", "VERIFIED_RESULT", {
              videoUrl: res.videoUrl,
              mediaId: res.mediaId,
              source: res.source || "mock_or_flow_session",
              verifiedAt: Date.now(),
            });

            this.store.updateJobStatus(jobId, "RECOVERY_PENDING", {
              recoveryPolicy: "SAFE_TO_RESUME",
              flowVideoUrl: res.videoUrl,
              lastError: null,
            }, { verificationOutcome: "RESULT_FOUND", videoUrl: res.videoUrl });

            return {
              status: "RESULT_FOUND",
              success: true,
              policy: "SAFE_TO_RESUME",
              videoUrl: res.videoUrl,
            };
          }

          // 2. STILL_PROCESSING
          if (res.status === "STILL_PROCESSING") {
            this.store.updateJobStatus(jobId, "WAITING_EXTERNAL", {
              recoveryPolicy: "VERIFY_WITH_PROVIDER",
              lastError: null,
            }, { verificationOutcome: "STILL_PROCESSING" });

            return {
              status: "STILL_PROCESSING",
              success: true,
              policy: "VERIFY_WITH_PROVIDER",
            };
          }

          // 3a. NOT_FOUND_DEFINITIVE
          if (res.status === "NOT_FOUND_DEFINITIVE" || (res.status === "NOT_FOUND" && res.isDefinitiveNotFound)) {
            const errorMsg = "Pekerjaan generasi tidak ditemukan di Google Flow secara definitif. Diperlukan tindakan manual pengguna.";

            this.store.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
              recoveryPolicy: "NEEDS_USER_ACTION",
              lastError: errorMsg,
            }, {
              verificationOutcome: "NOT_FOUND_DEFINITIVE",
              isDefinitive: true,
            });

            return {
              status: res.status === "NOT_FOUND_DEFINITIVE" ? "NOT_FOUND_DEFINITIVE" : "NOT_FOUND",
              success: false,
              policy: "NEEDS_USER_ACTION",
              error: errorMsg,
            };
          }

          // 3b. NOT_FOUND_INCONCLUSIVE
          if (
            res.status === "NOT_FOUND_INCONCLUSIVE" ||
            res.status === "NOT_FOUND" ||
            (res.verified && !res.resultFound)
          ) {
            const errorMsg = "Hasil generasi di Google Flow tidak ditemukan atau belum selesai. Diperlukan tindakan manual pengguna di tab browser.";

            this.store.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
              recoveryPolicy: "NEEDS_USER_ACTION",
              lastError: errorMsg,
            }, {
              verificationOutcome: "NOT_FOUND_INCONCLUSIVE",
              isDefinitive: false,
              inconclusiveReason: res.inconclusiveReason || res.error || "missing_selector_or_timeout",
            });

            return {
              status: res.status === "NOT_FOUND_INCONCLUSIVE" ? "NOT_FOUND_INCONCLUSIVE" : "NOT_FOUND",
              success: false,
              policy: "NEEDS_USER_ACTION",
              error: errorMsg,
            };
          }

          // 4. VERIFICATION_FAILED
          const failMsg = res.error || "Gagal memverifikasi status pekerjaan pada Google Flow.";
          this.store.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
            recoveryPolicy: "NEEDS_USER_ACTION",
            lastError: failMsg,
          }, { verificationOutcome: "VERIFICATION_FAILED", error: res.error });

          return {
            status: "VERIFICATION_FAILED",
            success: false,
            policy: "NEEDS_USER_ACTION",
            error: failMsg,
          };
        } catch (e: any) {
          const excMsg = `Kesalahan saat memverifikasi provider: ${e.message}`;
          this.store.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
            recoveryPolicy: "NEEDS_USER_ACTION",
            lastError: excMsg,
          }, { verificationOutcome: "EXCEPTION", error: e.message });

          return {
            status: "VERIFICATION_FAILED",
            success: false,
            policy: "NEEDS_USER_ACTION",
            error: excMsg,
          };
        }
      }

      // No verifier configured
      const noVerifierMsg = "Verifier provider tidak tersedia. Periksa status generasi di tab Google Flow secara manual.";
      this.store.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
        recoveryPolicy: "NEEDS_USER_ACTION",
        lastError: noVerifierMsg,
      }, { verificationOutcome: "NO_VERIFIER" });

      return {
        status: "VERIFICATION_FAILED",
        success: false,
        policy: "NEEDS_USER_ACTION",
        error: noVerifierMsg,
      };
    } finally {
      this.inFlightVerifications.delete(jobId);
    }
  }

  /**
   * Dismisses an unrecoverable or failed job from active consideration.
   * Enforces authorization check.
   */
  public async dismissJob(jobId: string, authContext?: JobAuthContext): Promise<{ success: boolean; error?: string }> {
    const auth = this.store.authorizeJob(jobId, authContext);
    if (!auth.authorized) {
      return { success: false, error: auth.error };
    }
    const job = auth.job!;

    if (job.status !== "COMPLETED" && job.status !== "FAILED" && job.status !== "CANCELLED") {
      this.store.updateJobStatus(jobId, "CANCELLED", {
        lastError: "Dibatalkan / diabaikan oleh pengguna.",
      });
    }
    return { success: true };
  }
}

export const jobRecoveryEngine = new JobRecoveryEngine();
