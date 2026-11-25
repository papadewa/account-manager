import fs from "fs";
import path from "path";
import { getDataRoot } from "../portable.js";
import { sqliteJobStore, SqliteJobStore } from "./jobQueue/sqliteJobStore.js";
import { jobRecoveryEngine, JobRecoveryEngine, RecoveryScanSummary } from "./jobQueue/jobRecoveryEngine.js";
import {
  JobStatus,
  CheckpointStage,
  RecoveryPolicy,
  JobEntity,
  JobCheckpointEntity,
  JobEventEntity,
  JobAuthContext,
  ProviderVerificationStatus,
} from "./jobQueue/types.js";

export type FlowJobStatus =
  | "DRAFT"
  | "VALIDATING"
  | "QUEUED"
  | "CHECKING_PROVIDER_CAPABILITIES"
  | "CONFIGURING"
  | "VERIFYING_CONFIGURATION"
  | "PREPARING_PROMPT"
  | "SUBMITTING"
  | "VERIFYING_SUBMISSION"
  | "SUBMITTED"
  | "GENERATING"
  | "VERIFYING_RESULT"
  | "COMPLETED"
  | "DOWNLOADING"
  | "DOWNLOADED"
  | "VALIDATING_ASSET"
  | "READY"
  | "FAILED"
  | "CANCELLED"
  | "AUTH_REQUIRED"
  | "TIMEOUT";

export type FlowGenerationStage =
  | "WEBVIEW_CREATED"
  | "PAGE_LOADING"
  | "PAGE_LOADED"
  | "AUTHENTICATING"
  | "AUTHENTICATED"
  | "PROVIDER_READY"
  | "GENERATION_READY"
  | "GENERATION_SUBMITTING"
  | "SUBMISSION_ATTEMPTED"
  | "SUBMISSION_CONFIRMED"
  | "GENERATION_ACCEPTED"
  | "GENERATION_STARTED"
  | "GENERATION_RUNNING"
  | "GENERATION_IN_PROGRESS"
  | "WAITING_FOR_RESULT"
  | "GENERATION_STATUS_UNKNOWN"
  | "GENERATION_COMPLETED"
  | "RESULT_AVAILABLE"
  | "RESULT_RESOLVED"
  | "DOWNLOADING"
  | "DOWNLOAD_STARTED"
  | "DOWNLOAD_COMPLETED"
  | "ASSET_VALIDATED"
  | "ASSET_REGISTERED"
  | "COMPLETED"
  | "GENERATION_FAILED"
  | "DOWNLOAD_FAILED"
  | "VALIDATION_FAILED"
  | "FAILED";

export type SubmissionState = "UNSUBMITTED" | "SUBMITTING" | "SUBMITTED" | "FAILED";
export type ProviderState = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "UNKNOWN";
export type ResultState = "UNRESOLVED" | "RESOLVED";
export type DownloadState = "IDLE" | "DOWNLOADING" | "DOWNLOADED" | "FAILED";
export type ValidationState = "UNVALIDATED" | "VALIDATING" | "VALID" | "INVALID";
export type RegistrationState = "UNREGISTERED" | "REGISTERED";

export interface ReferenceImageAttachment {
  /** Position in the requested reference order (0 = primary reference). */
  index: number;
  /** Local path, or `inline:<mime>` for a base64 reference. */
  source: string;
  sha256?: string;
  fileName?: string;
  method?: string;
  applied: boolean;
  chipCountBefore?: number;
  chipCountAfter?: number;
  chipImageSrc?: string;
  thumbnailConfirmed?: boolean;
  warning?: string;
  verifiedAt: number;
}

/**
 * Auditable receipt of what the Google Flow prompt column actually received.
 * Persisted with the job so a paid render can be explained after the fact.
 */
export interface ReferenceImageEvidence {
  requestedCount: number;
  attachedCount: number;
  attachments: ReferenceImageAttachment[];
  verifiedAt: number;
  warning?: string;
}

/** Reference-vs-render comparison sheet a person can judge in one glance. */
export interface CharacterReferenceSheetRecord {
  path: string;
  frames: number[];
  createdAt: number;
}

export interface FlowGenerationJob {
  jobId: string;
  projectId: string;
  nodeId?: string;
  shotId?: string;
  accountId: string;
  profileId: string;
  provider?: string;
  prompt: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  durationSeconds: number;
  /** Omni Flash revision this job was configured with. */
  videoModel?: string;
  shotNumber?: number;
  referenceImagePath?: string;
  /** Verified attached as a chip in Flow's prompt column, not just requested. */
  referenceImageApplied?: boolean;
  referenceImageEvidence?: ReferenceImageEvidence;
  characterReferenceSheet?: CharacterReferenceSheetRecord;
  stage?: FlowGenerationStage;
  submissionState?: SubmissionState;
  providerState?: ProviderState;
  resultState?: ResultState;
  downloadState?: DownloadState;
  validationState?: ValidationState;
  registrationState?: RegistrationState;
  startedAt?: number;
  lastProgressAt?: number;
  timeoutAt?: number;
  errorCode?: string;
  errorMessage?: string;
  retryCount?: number;
  correlationId?: string;
  idempotencyKey?: string;
  recoveryPolicy?: RecoveryPolicy;
  providerEvidence?: {
    promptSelector?: string;
    verifiedInputText?: string;
    appliedAspectRatio?: string;
    appliedDurationSeconds?: number;
    clickTimestamp?: number;
    acceptanceEvidence?: string;
    generationStatus?: string;
    resultVideoUrl?: string;
    verifiedAt?: number;
  };
  status: FlowJobStatus;
  /** Local pipeline/stage indicator. Undefined means no determinate value is available. */
  progressPercent?: number;
  /** "indeterminate" while the provider exposes no real progress (show elapsed time instead). */
  progressMode?: "determinate" | "indeterminate";
  /** Seconds elapsed since generation start, shown separately from any percentage. */
  elapsedSeconds?: number;
  progress?: number;
  statusMessage?: string;
  flowTaskId?: string;
  flowVideoUrl?: string;
  downloadedAssetPath?: string;
  requestedConfig?: any;
  appliedConfig?: any;
  verifiedConfig?: {
    aspectRatio?: string;
    durationSeconds?: number;
    videoModel?: string;
    mode?: string;
    verifiedAt?: number;
    /** Config re-read from the live settings pill after the prompt was typed. */
    reverifiedAfterPrompt?: boolean;
    /** Duration options the provider settings sheet exposed for this run. */
    availableDurations?: number[];
  };
  actualOutputConfig?: any;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

function mapFlowStatusToJobStatus(flowStatus?: FlowJobStatus): JobStatus {
  switch (flowStatus) {
    case "COMPLETED":
    case "READY":
      return "COMPLETED";
    case "FAILED":
    case "TIMEOUT":
      return "FAILED";
    case "CANCELLED":
      return "CANCELLED";
    case "AUTH_REQUIRED":
      return "NEEDS_USER_ACTION";
    case "DOWNLOADING":
    case "VALIDATING_ASSET":
    case "DOWNLOADED":
      return "RUNNING";
    case "GENERATING":
      return "WAITING_EXTERNAL";
    case "SUBMITTING":
    case "VALIDATING":
    case "PREPARING_PROMPT":
    case "CONFIGURING":
    case "VERIFYING_CONFIGURATION":
    case "CHECKING_PROVIDER_CAPABILITIES":
      return "PREPARING";
    case "QUEUED":
    case "DRAFT":
    default:
      return "QUEUED";
  }
}

function mapStageToCheckpoint(stage?: FlowGenerationStage): CheckpointStage | null {
  if (!stage) return null;
  switch (stage) {
    case "SUBMISSION_ATTEMPTED":
    case "SUBMISSION_CONFIRMED":
    case "GENERATION_ACCEPTED":
    case "GENERATION_STARTED":
    case "GENERATION_RUNNING":
    case "GENERATION_IN_PROGRESS":
      return "FLOW_GENERATION_SUBMITTED";
    case "RESULT_AVAILABLE":
    case "RESULT_RESOLVED":
    case "GENERATION_COMPLETED":
      return "GENERATION_RESULT_DETECTED";
    case "DOWNLOAD_COMPLETED":
      return "VIDEO_DOWNLOADED";
    case "ASSET_VALIDATED":
      return "MEDIA_VALIDATED";
    case "ASSET_REGISTERED":
      return "ASSET_PERSISTED";
    case "COMPLETED":
      return "SHOT_ASSIGNED";
    case "AUTHENTICATED":
    case "PROVIDER_READY":
    case "GENERATION_READY":
      return "ACCOUNT_PREFLIGHT_COMPLETED";
    case "PAGE_LOADING":
    case "PAGE_LOADED":
    case "WEBVIEW_CREATED":
      return "JOB_ACCEPTED";
    default:
      return null;
  }
}

class StudioJobManager {
  private jobs: Map<string, FlowGenerationJob> = new Map();
  private filePath: string = "";
  private sqliteStore: SqliteJobStore;
  private recovery: JobRecoveryEngine;

  constructor(customStore?: SqliteJobStore) {
    this.sqliteStore = customStore || sqliteJobStore;
    this.recovery = new JobRecoveryEngine(this.sqliteStore);
    this.initStorage();
  }

  private initStorage() {
    try {
      const dataRoot = getDataRoot();
      const cacheDir = path.join(dataRoot, "cache");
      fs.mkdirSync(cacheDir, { recursive: true });
      this.filePath = path.join(cacheDir, "studio_jobs.json");
      this.load();
    } catch (e) {
      console.warn("[StudioJobManager] Failed to init storage:", e);
    }
  }

  /** Re-reads jobs after the on-disk migration moved their media files. */
  public reloadJobs(): void {
    this.jobs.clear();
    this.load();
  }

  private load() {
    try {
      // 1. Primary: Load all durable jobs from SQLite
      const sqliteJobs = this.sqliteStore.listJobs();
      this.jobs.clear();

      for (const row of sqliteJobs) {
        let meta: any = {};
        try {
          if (row.metadata) meta = JSON.parse(row.metadata);
        } catch {}

        const job: FlowGenerationJob = {
          jobId: row.id,
          projectId: row.projectId,
          nodeId: row.nodeId || undefined,
          shotId: row.shotId || undefined,
          accountId: row.accountProfileId,
          profileId: row.accountProfileId,
          provider: row.provider || "google_flow",
          prompt: row.prompt || "",
          aspectRatio: (row.aspectRatio as any) || "16:9",
          durationSeconds: row.durationSeconds || 5,
          shotNumber: row.shotNumber || undefined,
          stage: row.currentStage as any,
          status: row.status as any,
          progressPercent: row.progress || 0,
          startedAt: row.startedAt || undefined,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          lastProgressAt: row.updatedAt,
          errorCode: row.lastError ? "RECOVERY_CLASSIFIED" : undefined,
          errorMessage: row.lastError || undefined,
          retryCount: row.retryCount,
          idempotencyKey: row.idempotencyKey || undefined,
          recoveryPolicy: row.recoveryPolicy,
          flowVideoUrl: row.flowVideoUrl || undefined,
          downloadedAssetPath: row.downloadedAssetPath || undefined,
          ...meta,
        };
        this.jobs.set(job.jobId, job);
      }

      // 2. Migration: If SQLite was empty but legacy studio_jobs.json has data, migrate it!
      if (this.jobs.size === 0 && this.filePath && fs.existsSync(this.filePath)) {
        try {
          const raw = fs.readFileSync(this.filePath, "utf-8");
          const legacyList: FlowGenerationJob[] = JSON.parse(raw);
          console.log(`[StudioJobManager] Migrating ${legacyList.length} legacy jobs to SQLite...`);
          for (const leg of legacyList) {
            this.createJob(leg);
          }
        } catch (migErr) {
          console.warn("[StudioJobManager] Legacy migration warning:", migErr);
        }
      }
    } catch (e) {
      console.warn("[StudioJobManager] Failed to load jobs from SQLite:", e);
    }
  }

  private persistLegacyJson() {
    if (!this.filePath) return;
    try {
      const list = Array.from(this.jobs.values());
      fs.writeFileSync(this.filePath, JSON.stringify(list, null, 2), "utf-8");
    } catch (e) {
      console.warn("[StudioJobManager] Failed to persist legacy backup JSON:", e);
    }
  }

  public createJob(
    params: Omit<FlowGenerationJob, "jobId" | "status" | "progressPercent" | "createdAt" | "updatedAt"> & { jobId?: string }
  ): FlowGenerationJob {
    const promptSnippet = (params.prompt || "").trim().slice(0, 32);
    let idempotencyKey =
      params.idempotencyKey ||
      params.correlationId ||
      `idem_${params.projectId}_${params.shotId || "shot"}_${params.shotNumber || 0}_${encodeURIComponent(promptSnippet)}`;

    // 0. Idempotency Check: prevent duplicate job generation
    const existing = this.sqliteStore.getJobByIdempotencyKey(idempotencyKey);
    if (existing && (existing.status === "FAILED" || existing.status === "CANCELLED")) {
      // A retry must get a fresh row. Reusing the failed row's ID causes illegal
      // lifecycle transitions and leaves the new provider job untracked.
      idempotencyKey = `${idempotencyKey}_retry_${Date.now()}`;
    }
    if (existing && existing.status !== "FAILED" && existing.status !== "CANCELLED") {
      console.log(`[StudioJobManager] Returning existing idempotent job ${existing.id} (key: ${idempotencyKey})`);
      const cached = this.jobs.get(existing.id);
      if (cached) return cached;
    }

    const jobId = params.jobId || `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();

    // 1. Create in SQLite Store
    const row = this.sqliteStore.createJob({
      id: jobId,
      projectId: params.projectId,
      accountProfileId: params.profileId || params.accountId,
      jobType: "google_flow_video",
      nodeId: params.nodeId,
      shotId: params.shotId,
      shotNumber: params.shotNumber,
      prompt: params.prompt,
      aspectRatio: params.aspectRatio,
      durationSeconds: params.durationSeconds,
      provider: params.provider || "google_flow",
      idempotencyKey,
      metadata: {
        requestedConfig: params.requestedConfig,
        providerEvidence: params.providerEvidence,
      },
    });

    const job: FlowGenerationJob = {
      ...params,
      jobId: row.id,
      status: "DRAFT",
      progressPercent: 0,
      createdAt: now,
      updatedAt: now,
      idempotencyKey,
      recoveryPolicy: row.recoveryPolicy,
    };

    this.jobs.set(jobId, job);
    this.persistLegacyJson();
    return job;
  }

  public updateJob(jobId: string, updates: Partial<FlowGenerationJob>): FlowGenerationJob | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;

    const now = Date.now();
    const updated: FlowGenerationJob = {
      ...job,
      ...updates,
      updatedAt: now,
    };
    this.jobs.set(jobId, updated);

    // Evidence must survive a restart: the legacy JSON is a cache, while the
    // SQLite metadata column is what load() restores from.
    if (
      updates.referenceImageEvidence !== undefined ||
      updates.characterReferenceSheet !== undefined
    ) {
      try {
        this.sqliteStore.mergeJobMetadata(jobId, {
          referenceImageEvidence: updated.referenceImageEvidence,
          characterReferenceSheet: updated.characterReferenceSheet,
        });
      } catch (metaErr) {
        console.warn(`[StudioJobManager] Warning saving evidence metadata for ${jobId}:`, metaErr);
      }
    }

    // 1. Checkpoint Synchronization
    if (updates.stage) {
      const cpStage = mapStageToCheckpoint(updates.stage);
      if (cpStage) {
        try {
          this.sqliteStore.addCheckpoint(jobId, cpStage, "AUTOMATION_STAGE", {
            stage: updates.stage,
            flowVideoUrl: updates.flowVideoUrl || job.flowVideoUrl,
            downloadedAssetPath: updates.downloadedAssetPath || job.downloadedAssetPath,
            timestamp: now,
          });
        } catch (cpErr) {
          console.warn(`[StudioJobManager] Warning saving checkpoint for ${jobId}:`, cpErr);
        }
      }
    }

    // 2. Status & SQLite Update. Progress-only updates must not invent a
    // QUEUED transition, which is illegal once a job is already running.
    if (updates.status !== undefined) try {
      const targetJobStatus = mapFlowStatusToJobStatus(updates.status);
      this.sqliteStore.updateJobStatus(jobId, targetJobStatus, {
        currentStage: updates.stage || job.stage || "IN_PROGRESS",
        progress: updates.progressPercent !== undefined ? updates.progressPercent : job.progressPercent || 0,
        lastError: updates.errorMessage || updates.error || job.errorMessage,
        flowVideoUrl: updates.flowVideoUrl || job.flowVideoUrl,
        downloadedAssetPath: updates.downloadedAssetPath || job.downloadedAssetPath,
      }, { flowStatus: updates.status, statusMessage: updates.statusMessage });
    } catch (sqlErr) {
      console.warn(`[StudioJobManager] Warning updating SQLite status for ${jobId}:`, sqlErr);
    }

    this.persistLegacyJson();
    return updated;
  }

  public getJob(jobId: string, authContext?: JobAuthContext): FlowGenerationJob | undefined {
    const auth = this.sqliteStore.authorizeJob(jobId, authContext);
    if (!auth.authorized) return undefined;
    return this.jobs.get(jobId);
  }

  public listJobs(projectId?: string, authContext?: JobAuthContext): FlowGenerationJob[] {
    let all = Array.from(this.jobs.values()).sort((a, b) => a.createdAt - b.createdAt);
    if (authContext?.projectId) {
      all = all.filter((j) => j.projectId === authContext.projectId);
    } else if (projectId) {
      all = all.filter((j) => j.projectId === projectId);
    }
    if (authContext?.accountProfileId) {
      all = all.filter((j) => j.accountId === authContext.accountProfileId);
    }
    return all;
  }

  public cancelJob(jobId: string, authContext?: JobAuthContext): { success: boolean; error?: string } {
    const cancelRes = this.sqliteStore.cancelJobAtomic(jobId, authContext);
    if (!cancelRes.success) {
      return cancelRes;
    }

    const job = this.jobs.get(jobId);
    if (job) {
      job.status = "CANCELLED";
      job.statusMessage = "Dibatalkan oleh pengguna.";
      job.updatedAt = Date.now();
      this.persistLegacyJson();
    }

    return { success: true };
  }

  public getJobCheckpoints(jobId: string, authContext?: JobAuthContext): JobCheckpointEntity[] {
    const auth = this.sqliteStore.authorizeJob(jobId, authContext);
    if (!auth.authorized) return [];
    return this.sqliteStore.getCheckpoints(jobId);
  }

  public getJobEvents(jobId: string, authContext?: JobAuthContext): JobEventEntity[] {
    const auth = this.sqliteStore.authorizeJob(jobId, authContext);
    if (!auth.authorized) return [];
    return this.sqliteStore.getEvents(jobId);
  }

  public async scanAndRecoverJobs(authContext?: JobAuthContext): Promise<RecoveryScanSummary> {
    const summary = await this.recovery.performStartupScan();
    // Reload memory map from SQLite
    this.load();
    if (authContext) {
      const filterJob = (j: JobEntity) => {
        if (authContext.projectId && j.projectId !== authContext.projectId) return false;
        if (authContext.accountProfileId && j.accountProfileId !== authContext.accountProfileId) return false;
        return true;
      };
      const safeToResume = summary.safeToResume.filter(filterJob);
      const verifyWithProvider = summary.verifyWithProvider.filter(filterJob);
      const safeToRetry = summary.safeToRetry.filter(filterJob);
      const needsUserAction = summary.needsUserAction.filter(filterJob);
      const unrecoverable = summary.unrecoverable.filter(filterJob);

      return {
        totalScanned: safeToResume.length + verifyWithProvider.length + safeToRetry.length + needsUserAction.length + unrecoverable.length,
        safeToResume,
        verifyWithProvider,
        safeToRetry,
        needsUserAction,
        unrecoverable,
        corruptionReport: summary.corruptionReport,
      };
    }
    return summary;
  }

  public async resumeJob(
    jobId: string,
    executor?: (job: JobEntity) => Promise<boolean>,
    authContext?: JobAuthContext
  ): Promise<{ success: boolean; error?: string }> {
    const res = await this.recovery.resumeJob(jobId, executor, authContext);
    this.load();
    return res;
  }

  public async retryJob(
    jobId: string,
    executor?: (job: JobEntity) => Promise<boolean>,
    authContext?: JobAuthContext
  ): Promise<{ success: boolean; error?: string }> {
    const res = await this.recovery.retryJob(jobId, executor, authContext);
    this.load();
    return res;
  }

  public async dismissJob(jobId: string, authContext?: JobAuthContext): Promise<{ success: boolean; error?: string }> {
    const res = await this.recovery.dismissJob(jobId, authContext);
    this.load();
    return res;
  }

  public async verifyJobWithProvider(
    jobId: string,
    verifier?: (job: JobEntity) => Promise<any>,
    authContext?: JobAuthContext
  ): Promise<{ status: ProviderVerificationStatus; success: boolean; policy: RecoveryPolicy; videoUrl?: string; error?: string }> {
    const res = await this.recovery.verifyJobWithProvider(jobId, verifier, authContext);
    this.load();
    return res;
  }

  public getCorruptionReport() {
    return this.sqliteStore.getCorruptionReport();
  }

  public runIntegrityCheck() {
    return this.sqliteStore.runIntegrityCheck();
  }
}

export const studioJobManager = new StudioJobManager();
