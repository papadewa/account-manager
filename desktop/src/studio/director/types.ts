import {
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isSameCharacterName,
} from "../../../../shared/directorCharacters.js";
import type {
  DirectorEpisodeSnapshot,
  DirectorStageId,
  DirectorStagePatch,
} from "../../../../shared/directorStage.js";
import { isDirectorStageId } from "../../../../shared/directorStage.js";
import { DEFAULT_NARRATION_STYLE_ID } from "../../../../shared/narration.js";
import type { OmniFlashModelId } from "../../../../shared/omniFlash.js";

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

/**
 * A place the shots keep returning to. The photo is the visual lock, the same
 * way a character portrait locks a face, so the environment does not drift
 * between shots or after the handoff to Flow Canvas.
 */
export interface DirectorLocation {
  id: string;
  name: string;
  description: string;
  referenceImage?: string;
}

/** An object or asset the characters use (ring, contract, car, weapon). */
export interface DirectorProp {
  id: string;
  name: string;
  description: string;
  referenceImage?: string;
}

export interface DirectorScene {
  id: string;
  shotNumber: number;
  shotType: DirectorShotType;
  camera: string;
  location: string;
  characters: string[];
  action: string;
  /** Explicit character dialogue that the video generator must speak. */
  dialogue?: string;
  /** Narrator voiceover (TTS) only; it is never part of the video prompt. */
  narration: string;
  visualPrompt: string;
  durationSeconds: number;
  /** Prop bible names explicitly assigned to this shot. */
  props?: string[];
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
  /** Omni Flash revision the storyboard durations are written for. */
  videoModel?: OmniFlashModelId;
  targetEpisodeSeconds: number;
  activeEpisodeId: string;
  characters?: DirectorCharacter[];
  locations?: DirectorLocation[];
  props?: DirectorProp[];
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
  videoModel?: OmniFlashModelId;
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

const SHOT_TYPES: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];

export function createDefaultDirectorData(concept = ""): DirectorData {
  return {
    schemaVersion: 1,
    concept,
    genre: "Drama pendek",
    audience: "18-34",
    tone: "Tegang, emosional, cepat",
    visualStyle: "Sinematik realistis, kontras hangat, gerak kamera terkendali",
    narrationStyle: DEFAULT_NARRATION_STYLE_ID,
    targetEpisodeSeconds: 60,
    activeEpisodeId: "ep-1",
    locations: [],
    props: [],
    episodes: [
      {
        id: "ep-1",
        number: 1,
        title: "Episode 1",
        logline: "Konflik pembuka yang memaksa tokoh utama memilih.",
        hook: "Mulai dari tindakan yang sudah berjalan, bukan eksposisi.",
        scenes: [],
      },
    ],
    skills: [
      "short-drama-develop",
      "short-drama-write",
      "short-drama-storyboard",
      "short-drama-video-prompts",
      "short-drama-edit",
    ],
  };
}

export function migrateDirectorData(raw: any): DirectorData | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const fallback = createDefaultDirectorData(typeof raw.concept === "string" ? raw.concept : "");
  const episodes: DirectorEpisode[] = Array.isArray(raw.episodes)
    ? raw.episodes
        .filter((episode: any) => episode && typeof episode === "object")
        .map((episode: any, index: number) => ({
          id: typeof episode.id === "string" && episode.id ? episode.id : `ep-${index + 1}`,
          number: Number.isFinite(Number(episode.number)) ? Number(episode.number) : index + 1,
          title: typeof episode.title === "string" ? episode.title : `Episode ${index + 1}`,
          logline: typeof episode.logline === "string" ? episode.logline : "",
          hook: typeof episode.hook === "string" ? episode.hook : "",
          screenplay: typeof episode.screenplay === "string" ? episode.screenplay : "",
          handoffState: typeof episode.handoffState === "string" ? episode.handoffState : "",
          lastFrameReference: typeof episode.lastFrameReference === "string" ? episode.lastFrameReference : undefined,
          studioProjectId:
            typeof episode.studioProjectId === "string" && episode.studioProjectId
              ? episode.studioProjectId
              : undefined,
          scenes: Array.isArray(episode.scenes)
            ? (() => {
                const seenSceneIds = new Set<string>();
                return episode.scenes
                  .filter((scene: any) => scene && typeof scene === "object")
                  .map((scene: any, sceneIndex: number) => {
                    let sceneId = typeof scene.id === "string" && scene.id ? scene.id : `sc-${index + 1}-${sceneIndex + 1}`;
                    if (seenSceneIds.has(sceneId)) {
                      sceneId = `${sceneId}_${sceneIndex + 1}`;
                    }
                    seenSceneIds.add(sceneId);
                    return {
                      id: sceneId,
                      shotNumber: Number.isFinite(Number(scene.shotNumber)) ? Number(scene.shotNumber) : sceneIndex + 1,
                      shotType: SHOT_TYPES.includes(scene.shotType) ? scene.shotType : "Medium",
                      camera: typeof scene.camera === "string" ? scene.camera : "Fixed",
                      location: typeof scene.location === "string" ? scene.location : "",
                      characters: Array.isArray(scene.characters)
                        ? dedupeCharacterNames(scene.characters.filter((value: any) => typeof value === "string"))
                        : [],
                      action: typeof scene.action === "string" ? scene.action : "",
                      // Projects saved before the field existed have no dialogue;
                      // narration is deliberately not carried over into it.
                      dialogue: typeof scene.dialogue === "string" ? scene.dialogue : "",
                      narration: typeof scene.narration === "string" ? scene.narration : "",
                      visualPrompt: typeof scene.visualPrompt === "string" ? scene.visualPrompt : "",
                      sfxCue: typeof scene.sfxCue === "string" ? scene.sfxCue : "",
                      bgmCue: typeof scene.bgmCue === "string" ? scene.bgmCue : "",
                      referenceImage: typeof scene.referenceImage === "string" ? scene.referenceImage : undefined,
                      durationSeconds:
                        Number.isFinite(Number(scene.durationSeconds)) && Number(scene.durationSeconds) > 0
                          ? Number(scene.durationSeconds)
                          : 5,
                      // Absent means "not curated yet" (auto-detect by mention);
                      // an explicit list, even empty, is the user's decision.
                      ...(Array.isArray(scene.props)
                        ? {
                            props: scene.props
                              .filter((value: any) => typeof value === "string")
                              .map((value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim())
                              .filter(Boolean),
                          }
                        : {}),
                    };
                  });
              })()
            : [],
        }))
    : fallback.episodes;
  const safeEpisodes = episodes.length ? episodes : fallback.episodes;
  const requestedActiveId = typeof raw.activeEpisodeId === "string" ? raw.activeEpisodeId : "";
  const characters: DirectorCharacter[] = Array.isArray(raw.characters)
    ? raw.characters
        .filter((c: any) => c && typeof c === "object" && typeof c.name === "string" && c.name.trim())
        .map((c: any, i: number) => ({
          id: typeof c.id === "string" && c.id ? c.id : `char-${i + 1}`,
          name: c.name.trim(),
          role: typeof c.role === "string" ? c.role : "Protagonis",
          visualAnchor: typeof c.visualAnchor === "string" ? c.visualAnchor : "",
          wardrobe: typeof c.wardrobe === "string" ? c.wardrobe : "",
          personality: typeof c.personality === "string" ? c.personality : "",
          portraitUrl: typeof c.portraitUrl === "string" ? c.portraitUrl : undefined,
          voiceBinding: typeof c.voiceBinding === "string" ? c.voiceBinding : undefined,
        }))
    : [];
  // Same person under two spellings (or a role label) must never become two cards.
  const uniqueCharacters = dedupeCharacterRecords(characters);
  // Shot tags follow the saved spelling so the chips and the cards never disagree.
  const canonicalName = (name: string) =>
    uniqueCharacters.find((character) => isSameCharacterName(character.name, name))?.name || name;
  const canonicalEpisodes = safeEpisodes.map((episode) => ({
    ...episode,
    scenes: episode.scenes.map((scene) => ({
      ...scene,
      characters: dedupeCharacterNames(scene.characters.map(canonicalName)),
    })),
  }));

  // Locations are referenced by the free-text `location` label on each shot, so
  // the bible is keyed by a normalized name (case/space-insensitive) and keeps
  // the spelling the user edited.
  const locationKey = (value: unknown) =>
    typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase() : "";
  const locations: DirectorLocation[] = [];
  if (Array.isArray(raw.locations)) {
    for (const entry of raw.locations) {
      if (!entry || typeof entry !== "object") continue;
      const name = typeof entry.name === "string" ? entry.name.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
      const key = locationKey(name);
      if (!key || locations.some((known) => locationKey(known.name) === key)) continue;
      locations.push({
        id: typeof entry.id === "string" && entry.id ? entry.id : `loc-${locations.length + 1}`,
        name,
        description: typeof entry.description === "string" ? entry.description : "",
        referenceImage: typeof entry.referenceImage === "string" ? entry.referenceImage : undefined,
      });
    }
  }

  const propKey = (value: unknown) =>
    typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase() : "";
  const props: DirectorProp[] = [];
  if (Array.isArray(raw.props)) {
    for (const entry of raw.props) {
      if (!entry || typeof entry !== "object") continue;
      const name = typeof entry.name === "string" ? entry.name.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
      const key = propKey(name);
      if (!key || props.some((known) => propKey(known.name) === key)) continue;
      props.push({
        id: typeof entry.id === "string" && entry.id ? entry.id : `prop-${props.length + 1}`,
        name,
        description: typeof entry.description === "string" ? entry.description : "",
        referenceImage: typeof entry.referenceImage === "string" ? entry.referenceImage : undefined,
      });
    }
  }

  return {
    schemaVersion: 1,
    concept: typeof raw.concept === "string" ? raw.concept : "",
    genre: typeof raw.genre === "string" ? raw.genre : fallback.genre,
    audience: typeof raw.audience === "string" ? raw.audience : fallback.audience,
    tone: typeof raw.tone === "string" ? raw.tone : fallback.tone,
    visualStyle: typeof raw.visualStyle === "string" ? raw.visualStyle : fallback.visualStyle,
    narrationStyle: typeof raw.narrationStyle === "string" ? raw.narrationStyle : fallback.narrationStyle,
    targetEpisodeSeconds:
      Number.isFinite(Number(raw.targetEpisodeSeconds)) && Number(raw.targetEpisodeSeconds) > 0
        ? Number(raw.targetEpisodeSeconds)
        : fallback.targetEpisodeSeconds,
    activeEpisodeId: safeEpisodes.some((episode) => episode.id === requestedActiveId)
      ? requestedActiveId
      : safeEpisodes[0].id,
    characters: uniqueCharacters,
    locations,
    props,
    episodes: canonicalEpisodes,
    skills: Array.isArray(raw.skills)
      ? raw.skills.filter((id: any): id is DirectorSkillId =>
          [
            "short-drama-develop",
            "short-drama-write",
            "short-drama-storyboard",
            "short-drama-video-prompts",
            "short-drama-edit",
          ].includes(id)
        )
      : fallback.skills,
    lastGeneration:
      raw.lastGeneration && typeof raw.lastGeneration === "object"
        ? {
            engine: raw.lastGeneration.engine === "browser-session" ? "browser-session" : "local-rules",
            at: Number(raw.lastGeneration.at) || Date.now(),
            sessionError:
              typeof raw.lastGeneration.sessionError === "string" ? raw.lastGeneration.sessionError : undefined,
            provider:
              typeof raw.lastGeneration.provider === "string" ? raw.lastGeneration.provider : undefined,
            stage: isDirectorStageId(raw.lastGeneration.stage) ? raw.lastGeneration.stage : undefined,
          }
        : undefined,
  };
}
