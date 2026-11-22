/**
 * Director stage contract shared by the renderer and Electron.
 *
 * A stage call only ever returns the fields that stage owns (see the ownership
 * table in proposals/asds-director-ui/RENCANA-PORT-DESKTOP.md). Keeping the
 * types here stops the renderer and the Electron service from drifting apart,
 * and lets the deterministic local generator be sliced into a patch for tests.
 */

export type DirectorStageId = "develop" | "write" | "storyboard" | "prompts" | "edit";

export const DIRECTOR_STAGE_IDS: DirectorStageId[] = [
  "develop",
  "write",
  "storyboard",
  "prompts",
  "edit",
];

export function isDirectorStageId(value: unknown): value is DirectorStageId {
  return typeof value === "string" && (DIRECTOR_STAGE_IDS as string[]).includes(value);
}

export interface DirectorStageCharacterPatch {
  id?: string;
  name: string;
  role?: string;
  visualAnchor?: string;
  wardrobe?: string;
  personality?: string;
}

export interface DirectorStageScenePatch {
  shotNumber: number;
  id?: string;
  shotType?: string;
  camera?: string;
  location?: string;
  characters?: string[];
  action?: string;
  /** Explicit character dialogue spoken in the shot (`NAMA: "..."`). */
  dialogue?: string;
  /** Narrator voiceover (TTS) only; never the words the actor speaks. */
  narration?: string;
  visualPrompt?: string;
  durationSeconds?: number;
  sfxCue?: string;
  bgmCue?: string;
}

export interface DirectorStageEpisodePatch {
  title?: string;
  logline?: string;
  hook?: string;
  screenplay?: string;
  handoffState?: string;
}

export interface DirectorStagePatch {
  stage: DirectorStageId;
  develop?: {
    genre?: string;
    tone?: string;
    audience?: string;
    visualStyle?: string;
    characters?: DirectorStageCharacterPatch[];
  };
  episode?: DirectorStageEpisodePatch;
  scenes?: DirectorStageScenePatch[];
  targetEpisodeSeconds?: number;
}

/** Context the agent reads for a stage call: one episode, never the whole series. */
export interface DirectorEpisodeSnapshot {
  number: number;
  title: string;
  logline: string;
  hook: string;
  screenplay?: string;
  handoffState?: string;
  scenes: Array<{
    shotNumber: number;
    shotType?: string;
    camera?: string;
    location?: string;
    characters?: string[];
    action?: string;
    dialogue?: string;
    narration?: string;
    visualPrompt?: string;
    durationSeconds?: number;
  }>;
}

/** Structural shape of the data a stage patch can be sliced from. */
export interface DirectorStageDataLike {
  genre?: string;
  tone?: string;
  audience?: string;
  visualStyle?: string;
  targetEpisodeSeconds?: number;
  characters?: DirectorStageCharacterPatch[];
  episodes?: Array<{
    number?: number;
    title?: string;
    logline?: string;
    hook?: string;
    screenplay?: string;
    handoffState?: string;
    scenes?: Array<{
      shotNumber?: number;
      id?: string;
      shotType?: string;
      camera?: string;
      location?: string;
      characters?: string[];
      action?: string;
      dialogue?: string;
      narration?: string;
      visualPrompt?: string;
      durationSeconds?: number;
      sfxCue?: string;
      bgmCue?: string;
    }>;
  }>;
}

/**
 * Cuts the owned fields of one stage out of a full `DirectorData`-shaped value.
 * Used by the deterministic local generator path (tests) and never by the UI.
 */
export function sliceStagePatch(
  stage: DirectorStageId,
  full: DirectorStageDataLike,
  episodeNumber: number
): DirectorStagePatch {
  const episodes = Array.isArray(full?.episodes) ? full.episodes : [];
  const episode =
    episodes.find((item) => Number(item?.number) === Number(episodeNumber)) || episodes[0];
  const scenes = Array.isArray(episode?.scenes) ? episode.scenes : [];

  if (stage === "develop") {
    return {
      stage,
      develop: {
        ...(typeof full?.genre === "string" ? { genre: full.genre } : {}),
        ...(typeof full?.tone === "string" ? { tone: full.tone } : {}),
        ...(typeof full?.audience === "string" ? { audience: full.audience } : {}),
        ...(typeof full?.visualStyle === "string" ? { visualStyle: full.visualStyle } : {}),
        ...(Array.isArray(full?.characters) ? { characters: full.characters } : {}),
      },
    };
  }

  if (stage === "write") {
    return {
      stage,
      episode: {
        ...(typeof episode?.title === "string" ? { title: episode.title } : {}),
        ...(typeof episode?.logline === "string" ? { logline: episode.logline } : {}),
        ...(typeof episode?.hook === "string" ? { hook: episode.hook } : {}),
        ...(typeof episode?.screenplay === "string" ? { screenplay: episode.screenplay } : {}),
        ...(typeof episode?.handoffState === "string" ? { handoffState: episode.handoffState } : {}),
      },
    };
  }

  if (stage === "storyboard") {
    return {
      stage,
      scenes: scenes.map((scene, index) => ({
        shotNumber: Number(scene?.shotNumber) || index + 1,
        ...(typeof scene?.shotType === "string" ? { shotType: scene.shotType } : {}),
        ...(typeof scene?.camera === "string" ? { camera: scene.camera } : {}),
        ...(typeof scene?.location === "string" ? { location: scene.location } : {}),
        ...(Array.isArray(scene?.characters) ? { characters: scene.characters } : {}),
        ...(typeof scene?.action === "string" ? { action: scene.action } : {}),
        ...(typeof scene?.dialogue === "string" ? { dialogue: scene.dialogue } : {}),
        ...(typeof scene?.narration === "string" ? { narration: scene.narration } : {}),
        ...(typeof scene?.sfxCue === "string" ? { sfxCue: scene.sfxCue } : {}),
        ...(typeof scene?.bgmCue === "string" ? { bgmCue: scene.bgmCue } : {}),
      })),
    };
  }

  if (stage === "prompts") {
    return {
      stage,
      scenes: scenes.map((scene, index) => ({
        shotNumber: Number(scene?.shotNumber) || index + 1,
        ...(typeof scene?.visualPrompt === "string" ? { visualPrompt: scene.visualPrompt } : {}),
      })),
    };
  }

  return {
    stage,
    ...(Number.isFinite(Number(full?.targetEpisodeSeconds))
      ? { targetEpisodeSeconds: Number(full.targetEpisodeSeconds) }
      : {}),
    scenes: scenes.map((scene, index) => ({
      shotNumber: Number(scene?.shotNumber) || index + 1,
      ...(Number.isFinite(Number(scene?.durationSeconds))
        ? { durationSeconds: Number(scene.durationSeconds) }
        : {}),
    })),
  };
}

/** True when a patch actually carries something worth merging. */
export function hasStagePatchContent(patch: DirectorStagePatch | undefined | null): boolean {
  if (!patch) return false;
  if (patch.develop) {
    const develop = patch.develop;
    if (
      develop.genre ||
      develop.tone ||
      develop.audience ||
      develop.visualStyle ||
      (Array.isArray(develop.characters) && develop.characters.length > 0)
    ) {
      return true;
    }
  }
  if (patch.episode && Object.keys(patch.episode).length > 0) return true;
  if (Array.isArray(patch.scenes) && patch.scenes.length > 0) return true;
  if (Number.isFinite(Number(patch.targetEpisodeSeconds))) return true;
  return false;
}
