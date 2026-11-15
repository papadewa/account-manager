export type JobStatus =
  | "QUEUED"
  | "PREPARING"
  | "RUNNING"
  | "WAITING_EXTERNAL"
  | "RECOVERY_PENDING"
  | "RETRYING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "NEEDS_USER_ACTION";

export type CheckpointStage =
  | "JOB_ACCEPTED"
  | "ACCOUNT_PREFLIGHT_COMPLETED"
  | "PROMPT_PREPARED"
  | "FLOW_GENERATION_SUBMITTED"
  | "PROVIDER_IDENTIFIER_RECEIVED"
  | "GENERATION_RESULT_DETECTED"
  | "VIDEO_DOWNLOADED"
  | "MEDIA_VALIDATED"
  | "ASSET_PERSISTED"
  | "SHOT_ASSIGNED"
  | "MUSIC_JOB_PREPARED"
  | "MUSIC_PROMPT_SUBMITTED"
  | "MUSIC_ASSET_REGISTERED";

export type RecoveryPolicy =
  | "SAFE_TO_RESUME"
  | "VERIFY_WITH_PROVIDER"
  | "SAFE_TO_RETRY"
  | "NEEDS_USER_ACTION"
  | "UNRECOVERABLE";

export interface JobEntity {
  id: string;
  projectId: string;
  accountProfileId: string;
  jobType: string;
  status: JobStatus;
  currentStage: string;
  progress: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number | null;
  completedAt?: number | null;
  lastError?: string | null;
  retryCount: number;
  maxRetries: number;
  recoveryPolicy: RecoveryPolicy;
  version: number;
  idempotencyKey?: string | null;
  nodeId?: string | null;
  shotId?: string | null;
  shotNumber?: number | null;
  prompt?: string | null;
  aspectRatio?: string | null;
  durationSeconds?: number | null;
  provider?: string | null;
  flowVideoUrl?: string | null;
  downloadedAssetPath?: string | null;
  metadata?: string | null; // JSON string
}

export interface JobCheckpointEntity {
  id: string;
  jobId: string;
  stage: CheckpointStage;
  checkpointType: string;
  checkpointData: string; // JSON string
  createdAt: number;
}

export interface JobEventEntity {
  id: string;
  jobId: string;
  eventType: string;
  payload: string; // JSON string
  createdAt: number;
}

export interface CreateJobParams {
  id?: string;
  projectId: string;
  accountProfileId: string;
  jobType?: string;
  nodeId?: string;
  shotId?: string;
  shotNumber?: number;
  prompt?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  provider?: string;
  idempotencyKey?: string;
  recoveryPolicy?: RecoveryPolicy;
  maxRetries?: number;
  metadata?: any;
}

const VALID_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  QUEUED: ["PREPARING", "CANCELLED", "FAILED", "RUNNING", "WAITING_EXTERNAL", "RECOVERY_PENDING"],
  PREPARING: ["RUNNING", "WAITING_EXTERNAL", "CANCELLED", "FAILED", "NEEDS_USER_ACTION", "QUEUED", "RECOVERY_PENDING"],
  RUNNING: ["WAITING_EXTERNAL", "COMPLETED", "FAILED", "CANCELLED", "NEEDS_USER_ACTION", "RECOVERY_PENDING"],
  WAITING_EXTERNAL: ["RUNNING", "COMPLETED", "FAILED", "CANCELLED", "RECOVERY_PENDING", "NEEDS_USER_ACTION"],
  RECOVERY_PENDING: ["RETRYING", "RUNNING", "CANCELLED", "FAILED", "NEEDS_USER_ACTION", "WAITING_EXTERNAL"],
  RETRYING: ["PREPARING", "RUNNING", "WAITING_EXTERNAL", "CANCELLED", "FAILED", "NEEDS_USER_ACTION"],
  NEEDS_USER_ACTION: ["RETRYING", "RUNNING", "CANCELLED", "FAILED", "PREPARING", "WAITING_EXTERNAL"],
  FAILED: ["RETRYING", "CANCELLED", "RECOVERY_PENDING", "NEEDS_USER_ACTION"],
  CANCELLED: [],
  COMPLETED: [],
};

export type ProviderVerificationStatus =
  | "RESULT_FOUND"
  | "STILL_PROCESSING"
  | "NOT_FOUND_DEFINITIVE"
  | "NOT_FOUND_INCONCLUSIVE"
  | "NOT_FOUND"
  | "VERIFICATION_FAILED";

export interface ProviderVerificationResult {
  status: ProviderVerificationStatus;
  verified: boolean;
  resultFound?: boolean;
  videoUrl?: string;
  mediaId?: string;
  error?: string;
  source?: string;
  isDefinitiveNotFound?: boolean;
  inconclusiveReason?: string;
}

export interface JobAuthContext {
  projectId?: string;
  accountProfileId?: string;
}

export interface DatabaseCorruptionReport {
  occurred: boolean;
  timestamp?: number;
  corruptBackupPath?: string | null;
  walBackupPath?: string | null;
  reason?: string;
}

const SENSITIVE_KEY_REGEX = /(token|cookie|auth|secret|password|passwd|bearer|credential|authorization|apikey|api_key|jwt|apisid|sapisid|ssid|hsid|sidcc)/i;

const JWT_REGEX = /eyJ[a-zA-Z0-9_\-]{8,}\.eyJ[a-zA-Z0-9_\-]{8,}\.[a-zA-Z0-9_\-]+/g;
const BEARER_REGEX = /Bearer\s+[a-zA-Z0-9_\-\.]+/gi;
const BASIC_AUTH_REGEX = /Basic\s+[a-zA-Z0-9=+/]+/gi;
const URL_CREDS_REGEX = /(https?:\/\/)([^:\s]+):([^@\s]+)@/gi;
const API_KEY_REGEX = /(AIzaSy[a-zA-Z0-9_\-]{33}|sk-[a-zA-Z0-9]{20,})/g;
const GOOGLE_COOKIE_REGEX = /(?:^|[;\s])(?:SID|HSID|SSID|APISID|SAPISID|__Secure-[a-zA-Z0-9_\-]+|SIDCC)=([^;]+)/gi;
const SESSION_PARAM_REGEX = /(?:session|token|auth|password|passwd|apiKey|api_key|secret|access_token|refresh_token|client_secret)=([^&\s;]+)/gi;

export function sanitizeSecretString(str: string): string {
  if (typeof str !== "string") return str;
  let out = str;
  out = out.replace(URL_CREDS_REGEX, "$1[REDACTED]:[REDACTED]@");
  out = out.replace(JWT_REGEX, "[REDACTED_JWT]");
  out = out.replace(BEARER_REGEX, "Bearer [REDACTED]");
  out = out.replace(BASIC_AUTH_REGEX, "Basic [REDACTED]");
  out = out.replace(API_KEY_REGEX, "[REDACTED_API_KEY]");
  out = out.replace(GOOGLE_COOKIE_REGEX, (match, p1) => match.replace(p1, "[REDACTED]"));
  out = out.replace(SESSION_PARAM_REGEX, (match, p1) => match.replace(p1, "[REDACTED]"));
  return out;
}

export function sanitizeSensitiveData(input: any): any {
  if (input === null || input === undefined) return input;
  if (typeof input === "string") {
    return sanitizeSecretString(input);
  }
  if (input instanceof Error) {
    const cleanErr: Record<string, any> = {
      name: input.name,
      message: sanitizeSecretString(input.message),
    };
    if (input.stack) {
      cleanErr.stack = sanitizeSecretString(input.stack);
    }
    return cleanErr;
  }
  if (typeof input !== "object") return input;

  if (Array.isArray(input)) {
    return input.map((item) => sanitizeSensitiveData(item));
  }

  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      sanitized[key] = "[REDACTED]";
    } else if (typeof value === "object" && value !== null) {
      sanitized[key] = sanitizeSensitiveData(value);
    } else if (typeof value === "string") {
      sanitized[key] = sanitizeSecretString(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export function isValidJobTransition(from: JobStatus, to: JobStatus): boolean {
  if (from === to) return true; // Idempotent same-state
  const allowed = VALID_TRANSITIONS[from];
  return allowed ? allowed.includes(to) : false;
}
