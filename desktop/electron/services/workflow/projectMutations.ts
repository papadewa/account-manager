import type { StudioProject } from "../../../src/studio/types.js";

export interface ValidatedShotReplacement {
  projectId: string;
  executionId: string;
  nodeId: string;
  shotId: string;
  filePath: string;
  assetId: string;
  validatedDuration?: number;
  at?: number;
}

/**
 * Applies a fully downloaded and FFprobe-validated shot asset. The old asset is
 * never removed; it becomes an audit history entry. Callers must only invoke
 * this after validation succeeds, so a failed generation cannot replace the
 * active footage.
 */
export function applyValidatedShotReplacement(
  project: StudioProject,
  replacement: ValidatedShotReplacement
): StudioProject {
  if (project.id !== replacement.projectId) {
    throw new Error(`PROJECT_ISOLATION_VIOLATION: ${project.id} != ${replacement.projectId}`);
  }
  const index = project.shots.findIndex((shot) => shot.id === replacement.shotId);
  if (index < 0) throw new Error(`SHOT_NOT_FOUND: ${replacement.shotId}`);
  const previous = project.shots[index];
  const requestedDuration = previous.durationSeconds || replacement.validatedDuration || 4;
  const effectiveDuration = replacement.validatedDuration
    ? Math.min(requestedDuration, replacement.validatedDuration)
    : requestedDuration;
  const nextShots = [...project.shots];
  nextShots[index] = {
    ...previous,
    videoUrl: replacement.filePath,
    assetId: replacement.assetId,
    status: "completed",
    progressPercent: 100,
    trimEnd: (previous.trimStart || 0) + effectiveDuration,
    sourceDuration:
      replacement.validatedDuration || previous.sourceDuration || requestedDuration,
    validatedDuration: replacement.validatedDuration,
    errorMsg: undefined,
  };

  const history = Array.isArray(project.assetHistory) ? project.assetHistory : [];
  const hasPrevious = Boolean(previous.assetId || previous.videoUrl);
  return {
    ...project,
    shots: nextShots,
    assetHistory: hasPrevious
      ? [
          ...history,
          {
            id: `asset_replace_${replacement.at || Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            projectId: replacement.projectId,
            executionId: replacement.executionId,
            nodeId: replacement.nodeId,
            shotId: replacement.shotId,
            previousAssetId: previous.assetId,
            previousPath: previous.videoUrl,
            newAssetId: replacement.assetId,
            newPath: replacement.filePath,
            at: replacement.at || Date.now(),
          },
        ]
      : history,
    renderState: project.renderState?.masterVideoPath
      ? { ...project.renderState, status: "outdated" }
      : project.renderState,
  };
}

export function markTimelineRevision(
  project: StudioProject,
  timeline: StudioProject["timeline"],
  revision: number
): StudioProject {
  return {
    ...project,
    timeline,
    timelineRevision: revision,
    renderState: project.renderState?.masterVideoPath
      ? { ...project.renderState, status: "outdated" }
      : project.renderState,
  };
}