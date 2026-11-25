import type {
  DirectorEpisodeSnapshot,
  DirectorStageId,
  DirectorStagePatch,
} from "../../../../shared/directorStage.js";

export type { DirectorStageId, DirectorStagePatch } from "../../../../shared/directorStage.js";

export type DirectorSkillId =
  | "short-drama-develop"
  | "short-drama-write"
  | "short-drama-storyboard"
  | "short-drama-video-prompts"
  | "short-drama-edit";

export type DirectorShotType = "Wide" | "Close-up" | "Medium" | "Drone" | "POV" | "Over-the-shoulder";

export interface DirectorCharacter {
  id: string;
  name: string;
  role: string;
  visualAnchor: string;
  wardrobe: string;
  personality?: string;
  portraitUrl?: string;
  voiceBinding?: string;
}

export interface DirectorScene {
  id: string;
  shotNumber: number;
  shotType: DirectorShotType;
  camera: string;
  location: string;
  characters: string[];
  action: string;
  /** Explicit character dialogue spoken in the shot (`NAMA: "..."`). */
  dialogue?: string;
  /** Narrator voiceover (TTS) only; never spoken by the on-screen actor. */
  narration: string;
  visualPrompt: string;
  durationSeconds: number;
  sfxCue?: string;
  bgmCue?: string;
  referenceImage?: string;
}

export interface DirectorEpisode {
  id: string;
  number: number;
  title: string;
  logline: string;
  hook: string;
  screenplay?: string;
  handoffState?: string;
  lastFrameReference?: string;
  /** Studio project this episode was handed to; keeps the handoff idempotent. */
  studioProjectId?: string;
  scenes: DirectorScene[];
}

export interface DirectorData {
  schemaVersion: 1;
  concept: string;
  genre: string;
  audience: string;
  tone: string;
  visualStyle: string;
  /** Narrator voice preset id from NARRATION_STYLES. */
  narrationStyle: string;
  /** Omni Flash revision this storyboard's durations are written for. */
  videoModel?: string;
  targetEpisodeSeconds: number;
  activeEpisodeId: string;
  characters?: DirectorCharacter[];
  episodes: DirectorEpisode[];
  skills: DirectorSkillId[];
  lastGeneration?: {
    engine: "browser-session" | "local-rules";
    at: number;
    sessionError?: string;
    provider?: string;
    stage?: DirectorStageId;
  };
}

export interface DirectorGenerateInput {
  concept: string;
  genre: string;
  audience: string;
  tone: string;
  visualStyle: string;
  narrationStyle?: string;
  videoModel?: string;
  episodeCount: number;
  targetEpisodeSeconds: number;
  skills: DirectorSkillId[];
  accountId?: string;
  mode?: "local" | "session";
  /** Present only for a targeted stage revision; absent keeps the full generate. */
  stage?: DirectorStageId;
  episodeId?: string;
  episodeSnapshot?: DirectorEpisodeSnapshot;
}

export interface DirectorGenerateResult {
  /** Full blueprint; omitted when the call was a stage revision. */
  data?: DirectorData;
  engine: "browser-session" | "local-rules";
  sessionError?: string;
  sessionProvider?: string;
  patch?: DirectorStagePatch;
  stage?: DirectorStageId;
}
