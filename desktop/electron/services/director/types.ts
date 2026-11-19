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
  scenes: DirectorScene[];
}

export interface DirectorData {
  schemaVersion: 1;
  concept: string;
  genre: string;
  audience: string;
  tone: string;
  visualStyle: string;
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
  };
}

export interface DirectorGenerateInput {
  concept: string;
  genre: string;
  audience: string;
  tone: string;
  visualStyle: string;
  episodeCount: number;
  targetEpisodeSeconds: number;
  skills: DirectorSkillId[];
  accountId?: string;
  mode?: "local" | "session";
}

export interface DirectorGenerateResult {
  data: DirectorData;
  engine: "browser-session" | "local-rules";
  sessionError?: string;
  sessionProvider?: string;
}
