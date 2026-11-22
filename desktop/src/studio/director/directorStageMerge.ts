import type {
  DirectorCharacter,
  DirectorData,
  DirectorEpisode,
  DirectorScene,
  DirectorShotType,
} from "./types";
import type { DirectorStagePatch, DirectorStageScenePatch } from "../../../../shared/directorStage.js";
import { sliceStagePatch } from "../../../../shared/directorStage.js";
import {
  dedupeCharacterNames,
  isRoleLabelName,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";

export { sliceStagePatch };

const SHOT_TYPES: DirectorShotType[] = [
  "Wide",
  "Close-up",
  "Medium",
  "Drone",
  "POV",
  "Over-the-shoulder",
];

export interface StageMergeResult {
  /** The same reference when nothing was applied, so callers can skip a commit. */
  data: DirectorData;
  /** Number of field/shot updates actually written (used for the UI notice). */
  applied: number;
  /** Human-readable reasons for anything the patch asked for but was refused. */
  dropped: string[];
}

function clipText(value: unknown, max = 2000): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function clampDuration(value: unknown): number | undefined {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  return Math.round(Math.max(1, Math.min(10, numeric)) * 10) / 10;
}

function sameCharacters(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a || [];
  const right = b || [];
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function findEpisode(data: DirectorData, episodeId: string): DirectorEpisode | undefined {
  const episodes = Array.isArray(data.episodes) ? data.episodes : [];
  return (
    episodes.find((episode) => episode.id === episodeId) ||
    episodes.find((episode) => episode.id === data.activeEpisodeId) ||
    episodes[0]
  );
}

/**
 * Merges one stage patch into the local Director data.
 *
 * Contracts (see RENCANA-PORT-DESKTOP.md):
 * - only the fields that stage owns are written; every other field keeps the
 *   local value the user may have typed since the patch was requested;
 * - shots are matched by `shotNumber`, then by `id`; a shot is never removed and
 *   a patch for an unknown shot is refused and reported;
 * - `activeEpisodeId` and every episode identity stay untouched.
 */
export function applyStagePatch(
  data: DirectorData,
  patch: DirectorStagePatch,
  episodeId: string
): StageMergeResult {
  const dropped: string[] = [];
  let applied = 0;

  if (!data || !patch) return { data, applied, dropped };

  const base: DirectorData = { ...data };
  let nextEpisode: DirectorEpisode | undefined;

  const resolveEpisode = (): DirectorEpisode | undefined => {
    if (nextEpisode) return nextEpisode;
    const current = findEpisode(base, episodeId);
    nextEpisode = current ? { ...current } : undefined;
    return nextEpisode;
  };

  if (patch.stage === "develop") {
    const develop = patch.develop;
    if (develop) {
      if (typeof develop.genre === "string" && develop.genre.trim()) {
        base.genre = clipText(develop.genre, 120);
        applied += 1;
      }
      if (typeof develop.tone === "string" && develop.tone.trim()) {
        base.tone = clipText(develop.tone, 200);
        applied += 1;
      }
      if (typeof develop.audience === "string" && develop.audience.trim()) {
        base.audience = clipText(develop.audience, 120);
        applied += 1;
      }
      if (typeof develop.visualStyle === "string" && develop.visualStyle.trim()) {
        base.visualStyle = clipText(develop.visualStyle, 500);
        applied += 1;
      }

      if (Array.isArray(develop.characters) && develop.characters.length > 0) {
        const characters: DirectorCharacter[] = [...(data.characters || [])];
        for (const incoming of develop.characters) {
          const name = normalizeCharacterName(incoming?.name);
          if (!name) continue;
          if (isRoleLabelName(name)) {
            dropped.push(`Karakter "${name}" diabaikan: itu label peran, bukan tokoh.`);
            continue;
          }
          // Same person under a different spelling must not become a second card.
          const index = characters.findIndex((character) => isSameCharacterName(character.name, name));
          if (index >= 0) {
            const existing = characters[index];
            characters[index] = {
              // Uploaded assets and voice bindings survive a text revision.
              id: existing.id,
              name: existing.name,
              role: clipText(incoming.role, 100) || existing.role,
              visualAnchor: clipText(incoming.visualAnchor, 500) || existing.visualAnchor,
              wardrobe: clipText(incoming.wardrobe, 300) || existing.wardrobe,
              personality: clipText(incoming.personality, 500) || existing.personality || "",
              portraitUrl: existing.portraitUrl,
              voiceBinding: existing.voiceBinding,
            };
          } else {
            const candidateId =
              typeof incoming.id === "string" && incoming.id.trim()
                ? incoming.id.trim().slice(0, 50)
                : `char-${characters.length + 1}`;
            const uniqueId = characters.some((character) => character.id === candidateId)
              ? `${candidateId}-${characters.length + 1}`
              : candidateId;
            characters.push({
              id: uniqueId,
              name,
              role: clipText(incoming.role, 100) || "Pendukung",
              visualAnchor: clipText(incoming.visualAnchor, 500),
              wardrobe: clipText(incoming.wardrobe, 300),
              personality: clipText(incoming.personality, 500),
            });
          }
          applied += 1;
        }
        base.characters = characters;
      }
    }
    return { data: applied > 0 ? base : data, applied, dropped };
  }

  if (patch.stage === "write") {
    const episode = resolveEpisode();
    if (!episode) return { data, applied, dropped };
    const write = patch.episode;
    if (write) {
      const fields: Array<["title" | "logline" | "hook" | "screenplay" | "handoffState", number]> = [
        ["title", 160],
        ["logline", 1000],
        ["hook", 1000],
        ["screenplay", 15000],
        ["handoffState", 1000],
      ];
      for (const [field, max] of fields) {
        const value = write[field];
        if (typeof value !== "string") continue;
        const text = clipText(value, max);
        if (!text) {
          dropped.push(`${field} kosong, tidak ditulis.`);
          continue;
        }
        if (episode[field] === text) continue;
        (episode as any)[field] = text;
        applied += 1;
      }
    }
    if (applied === 0) return { data, applied, dropped };
    base.episodes = (data.episodes || []).map((item) => (item.id === episode.id ? episode : item));
    return { data: base, applied, dropped };
  }

  // Scene stages: storyboard, prompts, edit.
  const episode = resolveEpisode();
  if (!episode) return { data, applied, dropped };
  const patchScenes = Array.isArray(patch.scenes) ? patch.scenes : [];
  if (patchScenes.length === 0) return { data, applied, dropped };

  const scenes: DirectorScene[] = (episode.scenes || []).map((scene) => ({ ...scene }));
  let touchedEpisode = false;

  const applyScene = (scene: DirectorScene, incoming: DirectorStageScenePatch, label: string): boolean => {
    let changed = false;

    if (patch.stage === "prompts") {
      const visualPrompt = clipText(incoming.visualPrompt, 2000);
      if (!visualPrompt) {
        dropped.push(`${label}: visualPrompt kosong, tidak ditulis.`);
        return false;
      }
      if (scene.visualPrompt !== visualPrompt) {
        scene.visualPrompt = visualPrompt;
        changed = true;
      }
      return changed;
    }

    if (patch.stage === "edit") {
      const durationSeconds = clampDuration(incoming.durationSeconds);
      if (durationSeconds === undefined) {
        dropped.push(`${label}: durationSeconds tidak valid.`);
        return false;
      }
      if (scene.durationSeconds !== durationSeconds) {
        scene.durationSeconds = durationSeconds;
        changed = true;
      }
      return changed;
    }

    // storyboard: never touches durationSeconds, visualPrompt, or referenceImage.
    if (typeof incoming.shotType === "string") {
      if (SHOT_TYPES.includes(incoming.shotType as DirectorShotType)) {
        const shotType = incoming.shotType as DirectorShotType;
        if (scene.shotType !== shotType) {
          scene.shotType = shotType;
          changed = true;
        }
      } else {
        dropped.push(`${label}: shotType "${incoming.shotType}" tidak dikenal.`);
      }
    }
    const textFields: Array<
      ["camera" | "location" | "action" | "dialogue" | "narration" | "sfxCue" | "bgmCue", number]
    > = [
      ["camera", 200],
      ["location", 200],
      ["action", 2000],
      ["dialogue", 500],
      ["narration", 1000],
      ["sfxCue", 200],
      ["bgmCue", 200],
    ];
    for (const [field, max] of textFields) {
      const value = incoming[field];
      if (typeof value !== "string") continue;
      const text = clipText(value, max);
      if (!text) continue;
      if (scene[field] !== text) {
        scene[field] = text;
        changed = true;
      }
    }
    if (Array.isArray(incoming.characters)) {
      const characters = dedupeCharacterNames(
        incoming.characters.filter((name) => typeof name === "string" && name.trim())
      ).slice(0, 8);
      if (!sameCharacters(scene.characters, characters)) {
        scene.characters = characters;
        changed = true;
      }
    }
    return changed;
  };

  for (const incoming of patchScenes) {
    const shotNumber = Number(incoming?.shotNumber);
    const byNumber = Number.isFinite(shotNumber)
      ? scenes.findIndex((scene) => Number(scene.shotNumber) === shotNumber)
      : -1;
    const index =
      byNumber >= 0
        ? byNumber
        : incoming?.id
          ? scenes.findIndex((scene) => scene.id === incoming.id)
          : -1;
    if (index < 0) {
      dropped.push(
        `Shot ${Number.isFinite(shotNumber) ? shotNumber : incoming?.id || "?"}: tidak ada di episode ini.`
      );
      continue;
    }
    const label = `Shot ${scenes[index].shotNumber}`;
    if (applyScene(scenes[index], incoming, label)) {
      applied += 1;
      touchedEpisode = true;
    }
  }

  if (patch.stage === "edit" && Number.isFinite(Number(patch.targetEpisodeSeconds))) {
    const target = Math.max(
      15,
      Math.min(600, Math.round(Number(patch.targetEpisodeSeconds)))
    );
    if (base.targetEpisodeSeconds !== target) {
      base.targetEpisodeSeconds = target;
      applied += 1;
    }
  }

  if (touchedEpisode) {
    base.episodes = (data.episodes || []).map((item) =>
      item.id === episode.id ? { ...episode, scenes } : item
    );
  }
  return { data: applied > 0 ? base : data, applied, dropped };
}
