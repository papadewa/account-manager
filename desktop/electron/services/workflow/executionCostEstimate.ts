import fs from "fs";
import { analyzeCanvasExecution } from "../../../../shared/canvasExecution.js";

/**
 * Internal planner units used to warn before a paid Auto-Pilot run. Google Flow
 * bills by plan and model, so these are estimates, not an invoice.
 */
export const CREDIT_ESTIMATE_PER_GENERATION = {
  video: 20,
  music: 10,
  voiceover: 0,
} as const;

export interface ExecutionCostLine {
  label: string;
  generations: number;
  credits: number;
}

export interface ExecutionCostEstimate {
  projectId?: string;
  /** Shots that will actually be submitted to Google Flow. */
  videoShots: number;
  /** Shots with usable footage that Auto-Pilot reuses instead of resubmitting. */
  reusedShots: number;
  musicRuns: number;
  voiceoverRuns: number;
  /** Total provider generations this run will start. */
  totalProviderGenerations: number;
  /** Sum of the queued shots' requested durations. */
  totalRequestedSeconds: number;
  estimatedCredits: number;
  breakdown: ExecutionCostLine[];
  assumptions: string[];
  warnings: string[];
}

/**
 * Counts what a 1-Click Auto-Pilot run is about to generate, using the same
 * canvas graph analysis the execution contract uses. A shot that already has
 * validated footage is not counted, matching the executor's reuse path.
 */
export function estimateExecutionCost(project: any): ExecutionCostEstimate {
  const warnings: string[] = [];
  const assumptions = [
    `Perkiraan internal: 1 render video Flow = ${CREDIT_ESTIMATE_PER_GENERATION.video} unit, 1 cue musik Flow = ${CREDIT_ESTIMATE_PER_GENERATION.music} unit.`,
    "Angka ini bukan tagihan resmi provider; paket dan kredit akun Google Flow tetap acuan akhir.",
  ];

  let queuedShotIds: string[] = [];
  let musicConnected = false;
  try {
    const analysis = analyzeCanvasExecution(project);
    queuedShotIds = analysis.queuedShotIds;
    musicConnected = analysis.musicConnected;
    warnings.push(...(analysis.warnings || []));
    warnings.push(...(analysis.errors || []));
  } catch (err: any) {
    warnings.push(`Graf canvas tidak dapat dianalisis: ${err?.message || err}`);
    queuedShotIds = (project?.shots || []).map((shot: any) => shot.id);
    musicConnected = !!project?.soundtrack?.prompt;
  }

  const queued = new Set(queuedShotIds);
  const shots = (project?.shots || []).filter((shot: any) => queued.has(shot.id));

  const reusableShots = shots.filter((shot: any) => {
    const videoUrl = typeof shot?.videoUrl === "string" ? shot.videoUrl : "";
    if (!videoUrl) return false;
    try {
      return fs.existsSync(videoUrl);
    } catch {
      return false;
    }
  });
  const shotsToGenerate = shots.length - reusableShots.length;
  assumptions.push(
    "Footage lama dipakai ulang hanya bila durasi dan rasio masih cocok; jika tidak, shot itu dirender ulang dan menambah satu generasi."
  );

  const totalRequestedSeconds = Math.round(
    shots.reduce((sum: number, shot: any) => sum + (Number(shot?.durationSeconds) || 0), 0)
  );

  const hasSoundtrackPrompt = Boolean(project?.soundtrack?.prompt);
  const existingCompletedCues = (project?.musicCues || []).filter(
    (cue: any) => cue?.status === "completed" && Boolean(cue?.audioUrl)
  );
  const musicRuns =
    hasSoundtrackPrompt && musicConnected && existingCompletedCues.length === 0 ? 1 : 0;
  if (hasSoundtrackPrompt && musicConnected && existingCompletedCues.length > 0) {
    assumptions.push("Cue musik yang sudah selesai dipakai ulang, jadi tidak ada generasi musik baru.");
  }

  const voiceoverRuns = project?.voiceover?.voiceName ? 1 : 0;

  const breakdown: ExecutionCostLine[] = [];
  if (shotsToGenerate > 0) {
    breakdown.push({
      label: `Render video Google Flow (${shotsToGenerate} shot)`,
      generations: shotsToGenerate,
      credits: shotsToGenerate * CREDIT_ESTIMATE_PER_GENERATION.video,
    });
  }
  if (reusableShots.length > 0) {
    breakdown.push({
      label: `Shot memakai footage lama (${reusableShots.length} shot)`,
      generations: 0,
      credits: 0,
    });
  }
  if (musicRuns > 0) {
    breakdown.push({
      label: "Cue musik Flow Music",
      generations: musicRuns,
      credits: musicRuns * CREDIT_ESTIMATE_PER_GENERATION.music,
    });
  }
  if (voiceoverRuns > 0) {
    breakdown.push({
      label: "Voiceover TTS (tanpa kredit Flow)",
      generations: voiceoverRuns,
      credits: 0,
    });
  }

  return {
    projectId: typeof project?.id === "string" ? project.id : undefined,
    videoShots: shotsToGenerate,
    reusedShots: reusableShots.length,
    musicRuns,
    voiceoverRuns,
    totalProviderGenerations: shotsToGenerate + musicRuns + voiceoverRuns,
    totalRequestedSeconds,
    estimatedCredits: shotsToGenerate * CREDIT_ESTIMATE_PER_GENERATION.video +
      musicRuns * CREDIT_ESTIMATE_PER_GENERATION.music,
    breakdown,
    assumptions,
    warnings,
  };
}
