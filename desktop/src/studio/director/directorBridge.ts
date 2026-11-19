import type { StudioProject, CharacterItem, ShotItem } from "../types";
import { defaultCanvasEdges, defaultCanvasPositions } from "../canvasGraph";
import type { DirectorData, DirectorEpisode } from "./types";
import {
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";

function safeToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "character";
}

/**
 * Converts one Director episode into the app's canonical StudioProject model.
 * It deliberately reuses characters/shots/canvasLayout rather than adding a
 * parallel graph type, so Flow Canvas and Auto-Pilot consume it unchanged.
 */
export function buildStudioProjectFromEpisode(
  director: DirectorData,
  episode: DirectorEpisode,
  options: { existingProjectId?: string; targetAccountId?: string; title?: string } = {}
): StudioProject {
  const now = Date.now();
  const characters: CharacterItem[] = [];
  const characterAliases: Array<{ name: string; id: string }> = [];

  const directorCharacters = dedupeCharacterRecords(director.characters || []);

  for (const scene of episode.scenes) {
    for (const rawName of dedupeCharacterNames(scene.characters)) {
      const name = normalizeCharacterName(rawName);
      if (!name) continue;
      if (characterAliases.some((alias) => isSameCharacterName(alias.name, name))) continue;
      const id = `@${safeToken(name)}`;
      characterAliases.push({ name, id });

      const profile = directorCharacters.find((dc) => isSameCharacterName(dc.name, name));
      const descParts = [
        profile?.role,
        profile?.visualAnchor,
        profile?.wardrobe ? `Pakaian: ${profile.wardrobe}` : "",
      ].filter(Boolean);

      characters.push({
        id,
        name,
        description: descParts.length > 0 ? descParts.join(" • ") : `Tokoh dalam ${episode.title}.`,
      });
    }
  }

  const prevEpisode =
    episode.number > 1 ? director.episodes.find((e) => e.number === episode.number - 1) : undefined;
  const handoffRef = episode.lastFrameReference || prevEpisode?.lastFrameReference;

  const shots: ShotItem[] = episode.scenes.map((scene, index) => {
    let prompt = scene.visualPrompt || scene.action;
    if (index === 0 && prevEpisode) {
      const handoffNote = prevEpisode.handoffState || prevEpisode.hook;
      if (handoffNote) {
        prompt = `[Kontinuitas dari Ep ${prevEpisode.number}: ${handoffNote}] ${prompt}`;
      }
    }
    return {
      id: `shot_d${episode.number}_${index + 1}`,
      shotNumber: index + 1,
      shotType: scene.shotType,
      characters: dedupeCharacterNames(scene.characters)
        .map((name) => characterAliases.find((alias) => isSameCharacterName(alias.name, name))?.id)
        .filter((id): id is string => Boolean(id)),
      visualPrompt: prompt,
      narration: scene.narration,
      sfx: scene.sfxCue || undefined,
      videoUrl: index === 0 && handoffRef ? handoffRef : undefined,
      durationSeconds: Math.max(1, scene.durationSeconds || 4),
      trimStart: 0,
      trimEnd: Math.max(1, scene.durationSeconds || 4),
      sourceDuration: Math.max(1, scene.durationSeconds || 4),
      status: "idle",
    };
  });

  const draft: StudioProject = {
    schemaVersion: 2,
    id: options.existingProjectId || `proj_${now}_d${episode.number}`,
    revision: 0,
    title: options.title || `${episode.title} — ${director.genre}`,
    createdAt: now,
    updatedAt: now,
    aspectRatio: "9:16",
    targetAccountId: options.targetAccountId,
    directorPreset: "Short Drama",
    visualStyle: director.visualStyle,
    scriptPayload: [
      `# ${episode.title}`,
      "",
      `Logline: ${episode.logline}`,
      `Hook: ${episode.hook}`,
      episode.handoffState ? `Handoff State: ${episode.handoffState}` : "",
      "",
      ...episode.scenes.flatMap((scene) => [
        `## ${scene.shotNumber}. ${scene.location || "Lokasi"} (${scene.shotType})`,
        scene.action,
        scene.narration ? `VO: ${scene.narration}` : "",
        scene.sfxCue ? `SFX: ${scene.sfxCue}` : "",
        "",
      ]),
    ]
      .filter(Boolean)
      .join("\n"),
    characters,
    shots,
    soundtrack: {
      prompt: `${director.tone}, ${director.genre}, short drama score`,
      genreOrMood: director.tone,
      durationSeconds: Math.max(15, episode.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0)),
      status: "idle",
      volume: 0.55,
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", status: "idle", volume: 1 },
    autoDuckingDb: -18,
    burnSubtitles: true,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
    timelineRevision: 0,
    assets: {},
    assetHistory: [],
    renderState: { status: "none", timelineRevision: 0, history: [] },
    overlays: [],
    sfxClips: [],
    extraTracks: [],
    timelineMarkers: [],
    canvasNodes: [],
    directorData: director,
  };

  draft.canvasLayout = {
    version: 2,
    positions: defaultCanvasPositions(draft),
    edges: defaultCanvasEdges(draft),
  };
  return draft;
}

export function sumEpisodeDuration(episode: DirectorEpisode): number {
  return episode.scenes.reduce((total, scene) => total + (scene.durationSeconds || 0), 0);
}
