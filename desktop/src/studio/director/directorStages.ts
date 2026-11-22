import type { DirectorData, DirectorEpisode, DirectorStageId } from "./types";
import type { DirectorEpisodeSnapshot } from "../../../../shared/directorStage.js";

export interface DirectorStageMeta {
  id: DirectorStageId;
  label: string;
  /** Short hint shown next to the stage name in the stage shell. */
  hint: string;
}

export const DIRECTOR_STAGES: DirectorStageMeta[] = [
  { id: "develop", label: "Develop", hint: "brief & karakter" },
  { id: "write", label: "Naskah", hint: "episode & hook" },
  { id: "storyboard", label: "Storyboard", hint: "shot & kontinuitas" },
  { id: "prompts", label: "Prompt", hint: "prompt per shot" },
  { id: "edit", label: "Edit", hint: "durasi & gerbang handoff" },
];

/**
 * The context a stage call reads: one episode, never the whole series. The
 * per-shot rewrite narrows `scenes` down to the shot it may touch.
 */
export function buildEpisodeSnapshot(episode: DirectorEpisode): DirectorEpisodeSnapshot {
  return {
    number: episode.number,
    title: episode.title,
    logline: episode.logline,
    hook: episode.hook,
    ...(episode.screenplay ? { screenplay: episode.screenplay } : {}),
    ...(episode.handoffState ? { handoffState: episode.handoffState } : {}),
    scenes: episode.scenes.map((scene) => ({
      shotNumber: scene.shotNumber,
      shotType: scene.shotType,
      camera: scene.camera,
      location: scene.location,
      characters: scene.characters,
      action: scene.action,
      ...(scene.dialogue ? { dialogue: scene.dialogue } : {}),
      narration: scene.narration,
      visualPrompt: scene.visualPrompt,
      durationSeconds: scene.durationSeconds,
    })),
  };
}

/** A prompt shorter than this is treated as not production-ready. */
export const MIN_VISUAL_PROMPT_LENGTH = 40;

/** Target episode duration tolerance used by the storyboard/edit gates. */
const DURATION_TOLERANCE = 0.15;

export interface StageReadiness {
  ready: boolean;
  reasons: string[];
}

export function countReadyPrompts(episode: DirectorEpisode | undefined | null): number {
  if (!episode) return 0;
  return episode.scenes.filter(
    (scene) => (scene.visualPrompt || "").trim().length >= MIN_VISUAL_PROMPT_LENGTH
  ).length;
}

function durationReasons(episode: DirectorEpisode, target: number): string[] {
  const total = episode.scenes.reduce((sum, scene) => sum + (scene.durationSeconds || 0), 0);
  const reasons: string[] = [];
  const tolerance = Math.max(1, Math.round(target * DURATION_TOLERANCE));
  if (Math.abs(total - target) > tolerance) {
    reasons.push(`Total durasi ${total} dtk, target ${target} dtk (±${tolerance} dtk).`);
  }
  const tooLong = episode.scenes.find((scene) => (scene.durationSeconds || 0) > target);
  if (tooLong) {
    reasons.push(
      `Shot ${tooLong.shotNumber} lebih panjang (${tooLong.durationSeconds} dtk) dari target episode.`
    );
  }
  return reasons;
}

/**
 * Gate for one stage. It only reads the fields that stage owns, so a stage can
 * be "ready" while a later stage still has work to do.
 */
export function stageReadiness(
  data: DirectorData,
  episode: DirectorEpisode | undefined,
  stage: DirectorStageId
): StageReadiness {
  if (!episode) {
    return { ready: false, reasons: ["Belum ada episode yang dipilih."] };
  }

  const target = Math.max(15, Number(data.targetEpisodeSeconds) || 60);
  const reasons: string[] = [];

  if (stage === "develop") {
    if (!(data.concept || "").trim()) reasons.push("Konsep atau naskah cerita belum diisi.");
    if (!(data.genre || "").trim()) reasons.push("Genre belum ditentukan.");
    if (!(data.visualStyle || "").trim()) reasons.push("Visual style belum ditentukan.");
  } else if (stage === "write") {
    if ((episode.screenplay || "").trim().length < 20) reasons.push("Naskah adegan belum ditulis.");
    if (!(episode.hook || "").trim()) reasons.push("Hook 0–3 detik belum diisi.");
    if (!(episode.logline || "").trim()) reasons.push("Logline episode belum diisi.");
  } else if (stage === "storyboard") {
    if (episode.scenes.length < 8) {
      reasons.push(`Minimal 8 shot; sekarang ${episode.scenes.length} shot.`);
    }
    reasons.push(...durationReasons(episode, target));
  } else if (stage === "prompts") {
    const ready = countReadyPrompts(episode);
    const total = episode.scenes.length;
    if (total === 0) {
      reasons.push("Belum ada shot untuk diberi prompt.");
    } else if (ready < total) {
      reasons.push(
        `${total - ready} dari ${total} shot punya prompt kosong atau di bawah ${MIN_VISUAL_PROMPT_LENGTH} karakter.`
      );
    }
  } else {
    reasons.push(...durationReasons(episode, target));
    const empty = episode.scenes.find((scene) => !(scene.durationSeconds || 0));
    if (empty) reasons.push(`Shot ${empty.shotNumber} belum punya durasi.`);
  }

  return { ready: reasons.length === 0, reasons };
}
