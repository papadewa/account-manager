import {
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isSameCharacterName,
} from "../../../../shared/directorCharacters.js";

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

const SHOT_TYPES: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];

export function createDefaultDirectorData(concept = ""): DirectorData {
  return {
    schemaVersion: 1,
    concept,
    genre: "Drama pendek",
    audience: "18-34",
    tone: "Tegang, emosional, cepat",
    visualStyle: "Sinematik realistis, kontras hangat, gerak kamera terkendali",
    targetEpisodeSeconds: 60,
    activeEpisodeId: "ep-1",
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
          scenes: Array.isArray(episode.scenes)
            ? episode.scenes
                .filter((scene: any) => scene && typeof scene === "object")
                .map((scene: any, sceneIndex: number) => ({
                  id: typeof scene.id === "string" && scene.id ? scene.id : `sc-${index + 1}-${sceneIndex + 1}`,
                  shotNumber: Number.isFinite(Number(scene.shotNumber)) ? Number(scene.shotNumber) : sceneIndex + 1,
                  shotType: SHOT_TYPES.includes(scene.shotType) ? scene.shotType : "Medium",
                  camera: typeof scene.camera === "string" ? scene.camera : "Fixed",
                  location: typeof scene.location === "string" ? scene.location : "",
                  characters: Array.isArray(scene.characters)
                    ? dedupeCharacterNames(scene.characters.filter((value: any) => typeof value === "string"))
                    : [],
                  action: typeof scene.action === "string" ? scene.action : "",
                  narration: typeof scene.narration === "string" ? scene.narration : "",
                  visualPrompt: typeof scene.visualPrompt === "string" ? scene.visualPrompt : "",
                  sfxCue: typeof scene.sfxCue === "string" ? scene.sfxCue : "",
                  bgmCue: typeof scene.bgmCue === "string" ? scene.bgmCue : "",
                  referenceImage: typeof scene.referenceImage === "string" ? scene.referenceImage : undefined,
                  durationSeconds:
                    Number.isFinite(Number(scene.durationSeconds)) && Number(scene.durationSeconds) > 0
                      ? Number(scene.durationSeconds)
                      : 5,
                }))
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

  return {
    schemaVersion: 1,
    concept: typeof raw.concept === "string" ? raw.concept : "",
    genre: typeof raw.genre === "string" ? raw.genre : fallback.genre,
    audience: typeof raw.audience === "string" ? raw.audience : fallback.audience,
    tone: typeof raw.tone === "string" ? raw.tone : fallback.tone,
    visualStyle: typeof raw.visualStyle === "string" ? raw.visualStyle : fallback.visualStyle,
    targetEpisodeSeconds:
      Number.isFinite(Number(raw.targetEpisodeSeconds)) && Number(raw.targetEpisodeSeconds) > 0
        ? Number(raw.targetEpisodeSeconds)
        : fallback.targetEpisodeSeconds,
    activeEpisodeId: safeEpisodes.some((episode) => episode.id === requestedActiveId)
      ? requestedActiveId
      : safeEpisodes[0].id,
    characters: uniqueCharacters,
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
          }
        : undefined,
  };
}
