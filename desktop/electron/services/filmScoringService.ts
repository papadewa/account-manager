import type { MusicCue, ShotItem, StudioProject } from "../../src/studio/types.js";
import {
  buildCuePrompt,
  buildMoodRuns,
  computeShotWindows,
  type MoodRun,
  type ShotMood,
} from "../../../shared/musicScoring.js";
import type {
  MusicFXGenerationResult,
  MusicFXPromptPayload,
} from "./flowAutomation/musicAutomationTypes.js";
import {
  findReusableCue,
  markLibraryCueUsed,
  registerLibraryCue,
} from "./musicLibraryService.js";

export interface ScoringProgress {
  phase: "planning" | "reusing" | "generating" | "completed" | "failed";
  message: string;
  runIndex?: number;
  runCount?: number;
  mood?: string;
}

export interface FilmScoringResult {
  cues: MusicCue[];
  runs: MoodRun[];
  generated: number;
  reused: number;
  failed: number;
}

export type MusicGenerator = (
  payload: MusicFXPromptPayload
) => Promise<MusicFXGenerationResult>;

/** Loaded lazily so pure planning/library code does not boot the browser stack. */
async function defaultMusicGenerator(
  payload: MusicFXPromptPayload
): Promise<MusicFXGenerationResult> {
  const { musicAutomationController } = await import(
    "./flowAutomation/musicAutomationController.js"
  );
  return musicAutomationController.generateMusic(payload);
}

function safeVolume(project: StudioProject): number {
  const value = Number(project.soundtrack?.volume);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.35;
}

/**
 * Plans one cue per mood run, reusing a remembered library track when one fits
 * and only asking Flow Music to generate music that has not been produced yet.
 */
export async function buildAutomaticMusicCues(params: {
  project: StudioProject;
  shots: ShotItem[];
  accountId: string;
  profileId: string;
  fps?: number;
  onProgress?: (progress: ScoringProgress) => void;
  generateMusic?: MusicGenerator;
}): Promise<FilmScoringResult> {
  const { project, accountId, profileId } = params;
  const fps = Math.max(1, Math.round(Number(params.fps) || 30));
  const shots = (params.shots || []).filter((shot) => !shot.excludedFromRender);
  const runs = buildMoodRuns(shots as any, fps);
  const windows = computeShotWindows(shots as any, fps);
  const windowById = new Map(windows.map((window) => [window.shotId, window]));
  const cues: MusicCue[] = [];
  let generated = 0;
  let reused = 0;
  let failed = 0;

  if (runs.length === 0) {
    return { cues, runs, generated, reused, failed };
  }

  const report = (progress: ScoringProgress) => {
    try {
      params.onProgress?.(progress);
    } catch {
      /* progress reporting must never break scoring */
    }
  };

  report({
    phase: "planning",
    message: `Menganalisis ${shots.length} shot menjadi ${runs.length} blok mood musik.`,
    runCount: runs.length,
  });

  const volume = safeVolume(project);
  const generateMusic = params.generateMusic || defaultMusicGenerator;
  const projectShotsById = new Map(shots.map((shot) => [shot.id, shot]));

  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    const shotPrompts = run.shotIds
      .map((id) => projectShotsById.get(id)?.visualPrompt)
      .filter((value): value is string => Boolean(value && value.trim()))
      .slice(0, 4);
    const prompt = buildCuePrompt({
      mood: run.mood,
      projectTitle: project.title,
      directorPreset: project.directorPreset,
      visualStyle: project.visualStyle,
      shotPrompts,
    });
    const firstWindow = windowById.get(run.shotIds[0]);
    const lastWindow = windowById.get(run.shotIds[run.shotIds.length - 1]);
    const startTime = firstWindow?.start ?? run.start;
    const duration = Math.max(
      0.5,
      lastWindow ? lastWindow.start + lastWindow.duration - startTime : run.duration
    );

    const cueBase = {
      id: `music_${run.mood}_${Math.round(startTime * 1000)}_${index}`,
      mood: run.mood,
      prompt,
      startTime,
      duration,
      shotIds: [...run.shotIds],
      volume,
      updatedAt: Date.now(),
    };

    const reusable = findReusableCue({
      mood: run.mood,
      durationSeconds: duration,
      prompt,
      excludeProjectId: project.id,
    });

    if (reusable) {
      markLibraryCueUsed(reusable.id, project.id);
      cues.push({
        ...cueBase,
        audioUrl: reusable.filePath,
        assetId: reusable.id,
        source: "library",
        status: "completed",
      });
      reused += 1;
      report({
        phase: "reusing",
        message: `Cue ${index + 1}/${runs.length} (${run.mood}) memakai musik dari library.`,
        runIndex: index + 1,
        runCount: runs.length,
        mood: run.mood,
      });
      continue;
    }

    report({
      phase: "generating",
      message: `Membuat cue ${index + 1}/${runs.length} untuk mood ${run.mood}...`,
      runIndex: index + 1,
      runCount: runs.length,
      mood: run.mood,
    });

    const requestedSeconds = Math.min(60, Math.max(15, Math.ceil(duration)));
    const result = await generateMusic({
      projectId: project.id,
      accountId,
      profileId,
      prompt,
      genreOrMood: run.mood,
      durationSeconds: requestedSeconds,
      persistToSoundtrack: false,
    });

    if (!result.success || !result.audioPath) {
      failed += 1;
      cues.push({
        ...cueBase,
        source: "generated",
        status: "failed",
        error: result.error || "Flow Music tidak menghasilkan audio untuk cue ini.",
      });
      report({
        phase: "failed",
        message: `Cue ${run.mood} gagal dibuat: ${result.error || "tidak ada audio"}`,
        runIndex: index + 1,
        runCount: runs.length,
        mood: run.mood,
      });
      continue;
    }

    const libraryEntry = registerLibraryCue({
      mood: run.mood,
      prompt,
      filePath: result.audioPath,
      durationSeconds: Math.max(0.5, result.durationSeconds || requestedSeconds),
      projectId: project.id,
    });

    const resolvedAudio = libraryEntry?.filePath || result.audioPath;
    const sameAudioCue = cues.find(
      (cue) => cue.status === "completed" && cue.audioUrl === resolvedAudio
    );
    // Flow Music can return the previously completed song when a new
    // generation has not appeared yet. Never label that old track as a
    // different mood; a repeated mood is allowed to reuse its motif.
    const moodMismatch =
      (libraryEntry && libraryEntry.mood !== run.mood) ||
      (sameAudioCue && sameAudioCue.mood !== run.mood);
    if (moodMismatch) {
      failed += 1;
      cues.push({
        ...cueBase,
        source: "generated",
        status: "failed",
        error: "Flow Music mengembalikan lagu yang sama untuk mood berbeda; cue dilewati.",
      });
      report({
        phase: "failed",
        message: `Cue ${run.mood} gagal: Flow Music mengembalikan lagu mood lain.`,
        runIndex: index + 1,
        runCount: runs.length,
        mood: run.mood,
      });
      continue;
    }

    cues.push({
      ...cueBase,
      // Prefer the durable library copy over the disposable cache download.
      audioUrl: resolvedAudio,
      assetId: result.assetId || libraryEntry?.id,
      source: "generated",
      status: "completed",
    });
    generated += 1;
  }

  report({
    phase: "completed",
    message:
      failed > 0
        ? `Scoring selesai: ${generated} dibuat, ${reused} dipakai ulang, ${failed} gagal.`
        : `Scoring selesai: ${generated} dibuat, ${reused} dipakai ulang.`,
    runCount: runs.length,
  });

  return { cues, runs, generated, reused, failed };
}

/**
 * Manual override path used by the editor: regenerate one cue without touching
 * the rest of the score, preferring the library before calling Flow Music.
 */
export async function regenerateMusicCue(params: {
  project: StudioProject;
  cueId: string;
  mood?: ShotMood | string;
  accountId: string;
  profileId: string;
  generateMusic?: MusicGenerator;
}): Promise<MusicCue | null> {
  const project = params.project;
  const cue = (project.musicCues || []).find((item) => item.id === params.cueId);
  if (!cue) return null;
  const mood = (params.mood || cue.mood || "neutral") as ShotMood;
  const duration = Math.max(0.5, Number(cue.duration) || 0);
  const shotById = new Map((project.shots || []).map((shot) => [shot.id, shot]));
  const shotPrompts = (cue.shotIds || [])
    .map((shotId) => shotById.get(shotId)?.visualPrompt)
    .filter((value): value is string => Boolean(value && value.trim()))
    .slice(0, 4);
  const prompt = buildCuePrompt({
    mood,
    projectTitle: project.title,
    directorPreset: project.directorPreset,
    visualStyle: project.visualStyle,
    shotPrompts,
  });

  const candidate = findReusableCue({
    mood,
    durationSeconds: duration,
    prompt,
    excludeProjectId: project.id,
  });
  // A manual "Regenerate" must never hand back the audio the cue already
  // points at: that reports success while the file stays identical. Only a
  // *different* library track may replace the current one.
  const reusable =
    candidate && candidate.id !== cue.assetId && candidate.filePath !== cue.audioUrl
      ? candidate
      : null;
  if (reusable) {
    markLibraryCueUsed(reusable.id, project.id);
    return {
      ...cue,
      mood,
      prompt,
      audioUrl: reusable.filePath,
      assetId: reusable.id,
      source: "manual",
      status: "completed",
      error: undefined,
    };
  }

  const generateMusic = params.generateMusic || defaultMusicGenerator;
  const result = await generateMusic({
    projectId: project.id,
    accountId: params.accountId,
    profileId: params.profileId,
    prompt,
    genreOrMood: mood,
    durationSeconds: Math.min(60, Math.max(15, Math.ceil(duration))),
    persistToSoundtrack: false,
  });
  if (!result.success || !result.audioPath) {
    return { ...cue, mood, prompt, status: "failed", error: result.error || "Gagal membuat ulang cue." };
  }
  const entry = registerLibraryCue({
    mood,
    prompt,
    filePath: result.audioPath,
    durationSeconds: Math.max(0.5, result.durationSeconds || duration),
    projectId: project.id,
  });
  return {
    ...cue,
    mood,
    prompt,
    audioUrl: entry?.filePath || result.audioPath,
    assetId: result.assetId || entry?.id,
    source: "manual",
    status: "completed",
    error: undefined,
  };
}
