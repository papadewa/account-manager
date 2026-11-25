/**
 * Flow Automation Subsystem Types
 * Extension-inspired automation architecture for Google Flow inside Electron.
 * Phase 7F: Granular Lifecycle States, Response Classification & Download Diagnostics.
 */

export type FlowAutomationState =
  | "IDLE"
  | "WEBVIEW_INITIALIZING"
  | "PAGE_LOADING"
  | "PAGE_HOME"
  | "PAGE_PROJECTS"
  | "PAGE_EDITOR"
  | "GENERATOR_LOADING"
  | "GENERATOR_READY"
  | "CONFIGURING"
  | "CONFIGURATION_VERIFIED"
  | "PROMPT_READY"
  | "SUBMITTING"
  | "SUBMISSION_ATTEMPTED"
  | "SUBMISSION_CONFIRMED"
  | "SUBMITTED"
  | "GENERATING"
  | "GENERATION_STARTED"
  | "GENERATION_IN_PROGRESS"
  | "GENERATION_COMPLETED"
  | "RESULT_AVAILABLE"
  | "RESULT_RESOLVED"
  | "DOWNLOADING"
  | "DOWNLOAD_STARTED"
  | "DOWNLOAD_COMPLETED"
  | "VALIDATING"
  | "ASSET_VALIDATED"
  | "ASSET_REGISTERED"
  | "COMPLETED"
  | "GENERATION_FAILED"
  | "DOWNLOAD_FAILED"
  | "VALIDATION_FAILED"
  | "FAILED";

export type FlowPageType =
  | "PAGE_LOADING"
  | "PAGE_AUTH"
  | "PAGE_HOME"
  | "PAGE_PROJECTS"
  | "PAGE_EDITOR"
  | "PAGE_ERROR"
  | "PAGE_UNKNOWN";

export type FlowDownloadClassification =
  | "VIDEO_BINARY"
  | "HTML_DOCUMENT"
  | "JSON_RESPONSE"
  | "REDIRECT"
  | "AUTHENTICATION_ERROR"
  | "ACCESS_DENIED"
  | "EMPTY_RESPONSE"
  | "PARTIAL_TRANSFER"
  | "UNKNOWN";

export interface FlowSelectorEntry {
  readonly id: string;
  readonly description: string;
  readonly selectors: string[];
  readonly shadowRootAware?: boolean;
  readonly textMatcher?: (text: string) => boolean;
}

export interface FlowCapabilities {
  provider: "google_flow";
  supportedModes: string[];
  supportedAspectRatios: string[];
  supportedDurations: number[];
  supportedModels: string[];
  isReady: boolean;
  lastInspectedAt: number;
  details?: string;
  activeModel?: string;
  activeAspectRatio?: string;
  activeDuration?: number;
}

export interface FlowGenerationConfig {
  aspectRatio: "16:9" | "9:16" | "1:1";
  durationSeconds: number;
  /** Omni Flash revision Flow must render with; absent keeps the sheet default. */
  videoModel?: string;
  mode?: "video" | "image";
}

export interface FlowSubmissionEvidence {
  promptSelector: string;
  verifiedInputText: string;
  appliedAspectRatio: string;
  appliedModel?: string;
  appliedDurationSeconds: number;
  clickTimestamp: number;
  preClickButtonDisabled: boolean;
  postClickButtonDisabled: boolean;
  acceptanceEvidence: string;
  /** True only when a post-click DOM acceptance signal was observed. */
  isAccepted: boolean;
  providerOutcome?: "ACCEPTED" | "REJECTED" | "QUOTA" | "AUTH" | "POLICY" | "UNKNOWN";
  verifiedAt: number;
}

export interface FlowMonitoringResult {
  isCompleted: boolean;
  isGenerating?: boolean;
  videoUrl?: string;
  /** Flow canvas renders completed clips as tiles, not <video> elements. */
  thumbnailUrl?: string;
  /** Index of the completed FLOW-VIDEO-TILE used for menu-driven download. */
  completedTileIndex?: number;
  cardId?: string;
  downloadUrl?: string;
  duration?: number;
  progressPercent?: number;
  progressText?: string;
  isError?: boolean;
  errorMessage?: string;
  errorKind?: string;
  statusEvidence?: string;
}

export interface FlowDownloadDiagnostic {
  sourceUrlRedacted: string;
  finalUrlRedacted?: string;
  httpStatus?: number;
  contentType?: string;
  contentLength?: number;
  bytesReceived: number;
  transferCompleted: boolean;
  fileSignature?: string;
  classification: FlowDownloadClassification;
  error?: string;
}

export interface FlowAutomationCheckpoint {
  jobId: string;
  shotId: string;
  correlationId: string;
  state: FlowAutomationState;
  timestamp: number;
  retries: number;
  resolvedVideoUrl?: string;
  error?: string;
}

export interface PageDetectionResult {
  pageType: FlowPageType;
  url: string;
  title: string;
  hasPromptInput: boolean;
  hasGenerateButton: boolean;
  isInputEditable: boolean;
  isGenerateButtonEnabled: boolean;
  projectCount?: number;
  /** True when the discovered prompt field is a project/search field, not a generation field. */
  searchFieldSelected?: boolean;
  /** Flow replaced the Generate control with its "not enough credits" warning. */
  insufficientCredits?: boolean;
  details: string;
}
