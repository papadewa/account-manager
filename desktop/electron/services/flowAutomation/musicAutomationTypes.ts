/**
 * musicAutomationTypes.ts
 *
 * Phase 15E: Google Flow Music / MusicFX Automation Types & Contracts.
 */

export type MusicGenerationState =
  | "SESSION_REQUIRED"
  | "PREPARING"
  | "SUBMITTED"
  | "GENERATING"
  | "RESULT_AVAILABLE"
  | "DOWNLOADING"
  | "VALIDATING"
  | "COMPLETED"
  | "FAILED"
  | "NEEDS_USER_ACTION"
  | "CANCELLED";

export interface MusicFXPromptPayload {
  projectId: string;
  accountId: string;
  profileId: string;
  prompt: string;
  genreOrMood?: string;
  durationSeconds?: number;
  bpm?: number;
  seed?: number;
  /** Film-scoring cues must not overwrite the project's fallback soundtrack. */
  persistToSoundtrack?: boolean;
}

export interface MusicValidationResult {
  isValid: boolean;
  format?: string;
  durationSeconds?: number;
  bitrateKbps?: number;
  fileSizeBytes?: number;
  error?: string;
}

export type MusicAutomationSurface = "canvas" | "worker" | "mock";

export interface MusicFXGenerationResult {
  success: boolean;
  state: MusicGenerationState;
  jobId: string;
  assetId?: string;
  audioPath?: string;
  durationSeconds?: number;
  surface?: MusicAutomationSurface;
  error?: string;
  needsUserActionReason?: string;
}
