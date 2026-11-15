/**
 * Pure clip timing math for the Studio Editor.
 *
 * Keeping split/trim math here (rather than inline in the component) lets the
 * exact production logic be unit-tested, including the tricky case of splitting
 * an already-trimmed clip without referencing past the source out-point.
 */

export interface ClipTiming {
  durationSeconds: number;
  trimStart?: number;
  trimEnd?: number;
  sourceDuration?: number;
  ttsAudioPath?: string;
  ttsDuration?: number;
  ttsTrimStart?: number;
}

/**
 * Splits the linked narration window at the same timeline offset as the video.
 * The second half must continue inside the source audio, never restart at 0.
 * If the original audio ends before the split point, the second half is left
 * without an audio path (the narration text is kept for regeneration).
 */
export function splitNarrationTiming(
  shot: ClipTiming,
  firstDuration: number
): { first: Partial<ClipTiming>; second: Partial<ClipTiming> } {
  const audioPath = shot.ttsAudioPath;
  const start = Math.max(0, Number(shot.ttsTrimStart) || 0);
  const total = Number(shot.ttsDuration);

  if (!audioPath) {
    return {
      first: { ttsTrimStart: start },
      second: { ttsTrimStart: start + firstDuration },
    };
  }

  if (!Number.isFinite(total) || total <= 0) {
    return {
      first: { ttsAudioPath: audioPath, ttsTrimStart: start },
      second: { ttsAudioPath: audioPath, ttsTrimStart: start + firstDuration },
    };
  }

  const secondStart = start + firstDuration;
  const secondRemaining = total - secondStart;
  if (secondRemaining <= 0.01) {
    return {
      first: { ttsAudioPath: audioPath, ttsTrimStart: start },
      second: {
        ttsAudioPath: undefined,
        ttsDuration: undefined,
        ttsTrimStart: undefined,
      },
    };
  }

  return {
    first: { ttsAudioPath: audioPath, ttsTrimStart: start },
    second: { ttsAudioPath: audioPath, ttsTrimStart: secondStart },
  };
}

/**
 * Duplicates a clip's visual/media state without cloning the linked voiceover.
 * Reusing the same TTS path on a duplicate would replay the same narration at
 * the next shot boundary, which was the Phase 10 duplication defect. The copy
 * keeps its video/asset fields and can receive a newly generated narration.
 */
export function duplicateShotForVideoOnly<
  T extends ClipTiming & { narration?: string }
>(shot: T): T {
  const copy = { ...shot };
  delete copy.narration;
  delete copy.ttsAudioPath;
  delete copy.ttsDuration;
  delete copy.ttsTrimStart;
  return copy;
}

export function trimShotTiming<T extends ClipTiming>(shot: T, deltaSeconds: number, edge: "left" | "right"): T {
  const currentDur = shot.durationSeconds || 4;
  const currentTrimStart = shot.trimStart || 0;

  if (edge === "left") {
    // Trimming from the left shifts the source in-point forward and reduces duration.
    const maxDelta = currentDur - 0.5;
    const clampedDelta = Math.max(-currentTrimStart, Math.min(maxDelta, deltaSeconds));
    const newTrimStart = Number((currentTrimStart + clampedDelta).toFixed(1));
    const newDur = Math.max(0.5, Number((currentDur - clampedDelta).toFixed(1)));
    return {
      ...shot,
      trimStart: newTrimStart,
      trimEnd: Number((newTrimStart + newDur).toFixed(2)),
      durationSeconds: newDur,
    };
  }

  // Trimming from the right adjusts duration and out-point, clamped to the real source length.
  const srcDur = shot.sourceDuration || currentTrimStart + currentDur;
  const maxRight = Math.max(0.5, srcDur - currentTrimStart);
  const newDur = Math.max(0.5, Math.min(maxRight, Number((currentDur + deltaSeconds).toFixed(1))));
  return {
    ...shot,
    trimEnd: Number((currentTrimStart + newDur).toFixed(2)),
    durationSeconds: newDur,
  };
}

/**
 * Splits a clip at an offset (seconds from the clip's timeline start).
 * Returns null when the split would leave a sub-0.5s half or would exceed the
 * source media bounds.
 */
export function splitShotTiming<T extends ClipTiming>(
  shot: T,
  splitOffset: number
): { first: T; second: T } | null {
  const dur = shot.durationSeconds;
  if (!(dur > 0)) return null;
  if (splitOffset < 0.5 || splitOffset > dur - 0.5) return null;

  const trimStart = shot.trimStart || 0;
  const sourceDur = shot.sourceDuration || trimStart + dur;
  const firstDuration = Number(splitOffset.toFixed(1));
  const maxSecond = Math.max(0, sourceDur - (trimStart + firstDuration));
  const secondDuration = Number(Math.min(dur - splitOffset, maxSecond).toFixed(1));
  if (secondDuration < 0.5) return null;

  const first = {
    ...shot,
    durationSeconds: firstDuration,
    trimStart,
    trimEnd: Number((trimStart + firstDuration).toFixed(2)),
    sourceDuration: shot.sourceDuration || dur,
  } as T;

  const second = {
    ...shot,
    durationSeconds: secondDuration,
    trimStart: Number((trimStart + firstDuration).toFixed(2)),
    trimEnd: Number((trimStart + firstDuration + secondDuration).toFixed(2)),
    sourceDuration: shot.sourceDuration || dur,
  } as T;

  const narration = splitNarrationTiming(shot, firstDuration);
  Object.assign(first, narration.first);
  Object.assign(second, narration.second);

  return { first, second };
}
