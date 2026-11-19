import fs from "fs";

export interface TimelineClipModel {
  id: string;
  shotId?: string;
  trackId: string;
  title: string;
  startTime: number;
  duration: number;
  sourceDuration: number;
  trimStart: number;
  trimEnd: number;
  type: "video" | "audio" | "image" | "text";
  mediaUrl?: string;
  color?: string;
  volume?: number;
  metadata?: Record<string, any>;
}

export interface TimelineTrackModel {
  id: string;
  type: "video" | "audio" | "overlay";
  name: string;
  isMuted: boolean;
  isLocked: boolean;
  isSolo: boolean;
  isVisible: boolean;
  volume: number;
  clips: TimelineClipModel[];
}

export interface MultitrackTimelineModel {
  version: number;
  tracks: TimelineTrackModel[];
  totalDurationSeconds: number;
}

/**
 * Builds a canonical multitrack timeline from validated shots, narration, and soundtrack.
 * Respects real validated media durations, trim in-points, and media asset paths.
 */
export function buildMultitrackTimeline(project: {
  id: string;
  title: string;
  shots: Array<{
    id: string;
    shotNumber: number;
    shotType?: string;
    visualPrompt: string;
    narration?: string;
    sfx?: string;
    durationSeconds: number;
    trimStart?: number;
    trimEnd?: number;
    sourceDuration?: number;
    ttsAudioPath?: string;
    ttsDuration?: number;
    videoUrl?: string;
    validatedDuration?: number;
    musicMood?: string;
  }>;
  musicCues?: Array<{
    id: string;
    mood: string;
    prompt: string;
    startTime?: number;
    duration?: number;
    audioUrl?: string;
    assetId?: string;
    source?: "library" | "generated" | "manual";
    status?: "idle" | "rendering" | "completed" | "failed";
    volume?: number;
    shotIds?: string[];
    excludedFromRender?: boolean;
  }>;
  soundtrack?: {
    prompt?: string;
    genreOrMood?: string;
    audioUrl?: string;
    durationSeconds?: number;
    volume?: number;
  };
  voiceover?: {
    voiceName?: string;
  };
  overlays?: Array<any>;
  sfxClips?: Array<any>;
  exportSettings?: { fps?: number };
}): { timeline: MultitrackTimelineModel; updatedShots: any[] } {
  // Durations are quantized to whole frames at the project fps. The canonical
  // composition is frame-based, so without this the editor ends at 16.0667s
  // while the exported master ends at 16.08s for the same 8.04s shots.
  const timelineFps = Math.max(1, Math.round(Number(project.exportSettings?.fps) || 30));
  const v1Clips: TimelineClipModel[] = [];
  const v2Clips: TimelineClipModel[] = [];
  const a1Clips: TimelineClipModel[] = [];
  const a2Clips: TimelineClipModel[] = [];
  const a3Clips: TimelineClipModel[] = [];

  let currentTimelineCursor = 0;
  // Match the canonical composition: shots excluded by the canvas gate are not
  // part of the rendered master, so the timeline must not include them either.
  const renderableShots = (project.shots || []).filter(
    (shot: any) => !shot.excludedFromRender
  );
  const updatedShots = [...renderableShots];
  const shotWindowById = new Map<string, { start: number; duration: number }>();

  for (let i = 0; i < updatedShots.length; i++) {
    const shot = updatedShots[i];
    const trimStart = shot.trimStart || 0;
    const requestedDuration = Number(
      (shot.durationSeconds || shot.validatedDuration || 5).toFixed(2)
    );
    const sourceDuration = shot.sourceDuration || shot.validatedDuration || requestedDuration;
    // A trim/duration longer than the validated source is clamped exactly like
    // buildComposition, otherwise the editor lane would be longer than the
    // footage that FFmpeg actually produced.
    const available = Number(sourceDuration) - trimStart;
    const clampedSeconds = Math.max(
      0.5,
      available > 0 ? Math.min(requestedDuration, available) : requestedDuration
    );
    const actualDuration = Math.round(clampedSeconds * timelineFps) / timelineFps;

    updatedShots[i] = {
      ...shot,
      durationSeconds: actualDuration,
      trimStart,
      trimEnd: trimStart + actualDuration,
      sourceDuration,
    };
    shotWindowById.set(shot.id, {
      start: currentTimelineCursor,
      duration: actualDuration,
    });

    // V1 Clip: Main Video Footage
    v1Clips.push({
      id: `clip_v1_${shot.id}`,
      shotId: shot.id,
      trackId: "v1",
      title: `Shot #${shot.shotNumber} (${shot.shotType || "Scene"})`,
      startTime: currentTimelineCursor,
      duration: actualDuration,
      sourceDuration,
      trimStart,
      trimEnd: trimStart + actualDuration,
      type: "video",
      mediaUrl: shot.videoUrl,
      color: "#D4AF37",
      volume: 1,
      metadata: {
        visualPrompt: shot.visualPrompt,
        shotNumber: shot.shotNumber,
      },
    });

    // A1 Clip: Narration Audio (TTS)
    if (shot.narration && shot.narration.trim()) {
      const voiceDur = shot.ttsDuration && shot.ttsDuration > 0 ? shot.ttsDuration : actualDuration;
      a1Clips.push({
        id: `clip_a1_${shot.id}`,
        shotId: shot.id,
        trackId: "a1",
        title: `Voice: "${shot.narration.slice(0, 30)}..."`,
        startTime: currentTimelineCursor,
        duration: voiceDur,
        sourceDuration: voiceDur,
        trimStart: 0,
        trimEnd: voiceDur,
        type: "audio",
        mediaUrl: shot.ttsAudioPath,
        color: "#10B981",
        volume: 1,
        metadata: {
          narrationText: shot.narration,
        },
      });
    }

    // A2 Clip: SFX Foley (if tagged)
    if (shot.sfx && shot.sfx.trim()) {
      a2Clips.push({
        id: `clip_a2_${shot.id}`,
        shotId: shot.id,
        trackId: "a2",
        title: `SFX: ${shot.sfx}`,
        startTime: currentTimelineCursor,
        duration: Math.min(actualDuration, 3),
        sourceDuration: 3,
        trimStart: 0,
        trimEnd: Math.min(actualDuration, 3),
        type: "audio",
        color: "#F59E0B",
        volume: 0.8,
        metadata: {
          sfxTag: shot.sfx,
        },
      });
    }

    currentTimelineCursor += actualDuration;
  }

  const totalDuration = currentTimelineCursor;

  // V2 overlay clips (shared composition model)
  for (const [index, ov] of (project.overlays || []).entries()) {
    v2Clips.push({
      id: ov.id,
      trackId: "v2",
      title: ov.title || `Overlay ${index + 1}`,
      startTime: ov.startTime,
      duration: ov.duration,
      sourceDuration: ov.sourceDuration || ov.duration,
      trimStart: ov.trimStart || 0,
      trimEnd: (ov.trimStart || 0) + ov.duration,
      type: ov.kind === "text" ? "text" : ov.kind,
      mediaUrl: ov.mediaUrl,
      color: "#38BDF8",
      volume: 1,
      metadata: {
        kind: ov.kind,
        text: ov.text,
        x: ov.x,
        y: ov.y,
        scale: ov.scale,
        rotation: ov.rotation,
        opacity: ov.opacity,
        zIndex: 10 + index,
        enabled: ov.enabled,
      },
    });
  }

  // A2 SFX clips with real media
  for (const sfx of project.sfxClips || []) {
    a2Clips.push({
      id: sfx.id,
      trackId: "a2",
      title: `SFX: ${sfx.title}`,
      startTime: sfx.startTime,
      duration: sfx.duration,
      sourceDuration: sfx.sourceDuration || sfx.duration,
      trimStart: sfx.trimStart || 0,
      trimEnd: (sfx.trimStart || 0) + sfx.duration,
      type: "audio",
      mediaUrl: sfx.mediaUrl,
      color: "#F59E0B",
      volume: sfx.gain ?? 0.8,
      metadata: { sfx: true, fadeIn: sfx.fadeIn, fadeOut: sfx.fadeOut, enabled: sfx.enabled },
    });
  }

  // A3 Clips: one continuous cue per mood run. This is the key difference from
  // the old single-bed model: the music changes only when the mood changes.
  const completedCues = (project.musicCues || []).filter(
    (cue) =>
      Boolean(cue.audioUrl) &&
      cue.status !== "failed" &&
      !cue.excludedFromRender &&
      (project.soundtrack as any)?.excludedFromRender !== true
  );

  if (completedCues.length > 0) {
    for (const cue of completedCues) {
      const cueWindows = (cue.shotIds || [])
        .map((shotId) => shotWindowById.get(shotId))
        .filter((window): window is { start: number; duration: number } => Boolean(window));
      const derivedStart = cueWindows.length > 0 ? cueWindows[0].start : 0;
      const derivedEnd =
        cueWindows.length > 0
          ? cueWindows[cueWindows.length - 1].start + cueWindows[cueWindows.length - 1].duration
          : derivedStart + Math.max(0.5, Number(cue.duration) || 0);
      const storedStart = Number(cue.startTime);
      const startTime = Math.max(
        0,
        Number.isFinite(storedStart) && storedStart > 0 ? storedStart : derivedStart
      );
      const duration = Math.max(0.5, derivedEnd - startTime);
      a3Clips.push({
        id: `clip_a3_${cue.id}`,
        trackId: "a3",
        title: `BGM: ${cue.mood} • ${cue.prompt.split(",")[0] || "Cinematic score"}`,
        startTime,
        duration,
        sourceDuration: duration,
        trimStart: 0,
        trimEnd: duration,
        type: "audio",
        mediaUrl: cue.audioUrl,
        color: cue.mood === "tension" || cue.mood === "action" ? "#EF4444" : "#8B5CF6",
        volume: cue.volume ?? project.soundtrack?.volume ?? 0.35,
        metadata: {
          musicCueId: cue.id,
          mood: cue.mood,
          prompt: cue.prompt,
          source: cue.source,
          assetId: cue.assetId,
          volume: cue.volume ?? project.soundtrack?.volume ?? 0.35,
        },
      });
    }
  } else if (project.soundtrack && !(project.soundtrack as any).excludedFromRender) {
    a3Clips.push({
      id: `clip_a3_bgm`,
      trackId: "a3",
      title: `BGM: ${project.soundtrack.prompt || "Flow Music Cinematic Soundtrack"}`,
      startTime: 0,
      duration: totalDuration,
      sourceDuration: totalDuration,
      trimStart: 0,
      trimEnd: totalDuration,
      type: "audio",
      mediaUrl: project.soundtrack.audioUrl,
      color: "#8B5CF6",
      volume: project.soundtrack.volume ?? 0.35,
      metadata: {
        genreOrMood: project.soundtrack.genreOrMood,
        volume: project.soundtrack.volume ?? 0.35,
      },
    });
  }

  const tracks: TimelineTrackModel[] = [
    {
      id: "v1",
      type: "video",
      name: "V1 • Google Flow Video",
      isMuted: false,
      isLocked: false,
      isSolo: false,
      isVisible: true,
      volume: 1,
      clips: v1Clips,
    },
    {
      id: "v2",
      type: "overlay",
      name: "V2 • Overlay & Titles",
      isMuted: false,
      isLocked: false,
      isSolo: false,
      isVisible: true,
      volume: 1,
      clips: v2Clips,
    },
    {
      id: "a1",
      type: "audio",
      name: "A1 • Voiceover Narration",
      isMuted: false,
      isLocked: false,
      isSolo: false,
      isVisible: true,
      volume: 1,
      clips: a1Clips,
    },
    {
      id: "a2",
      type: "audio",
      name: "A2 • SFX Foley",
      isMuted: false,
      isLocked: false,
      isSolo: false,
      isVisible: true,
      volume: 0.8,
      clips: a2Clips,
    },
    {
      id: "a3",
      type: "audio",
      name: "A3 • Background Music",
      isMuted: false,
      isLocked: false,
      isSolo: false,
      isVisible: true,
      volume: project.soundtrack?.volume ?? 0.35,
      clips: a3Clips,
    },
  ];

  return {
    timeline: {
      version: 2,
      tracks,
      totalDurationSeconds: totalDuration,
    },
    updatedShots,
  };
}

export type TimelineIssueCode =
  | "UNSUPPORTED_LEGACY"
  | "MISSING_CLIP"
  | "DUPLICATE_CLIP"
  | "SHOT_MISMATCH"
  | "STALE_TIMELINE"
  | "INVALID_ASSET_REF";

export interface TimelineIssue {
  code: TimelineIssueCode;
  message: string;
}

export interface TimelineReconciliation {
  timeline: MultitrackTimelineModel;
  rebuilt: boolean;
  issues: TimelineIssue[];
}

/**
 * Resolves the single canonical timeline for export.
 *
 * The Studio Editor is shot-centric: every edit mutates shots and rewrites
 * project.timeline deterministically. Export therefore prefers the persisted
 * timeline only when it is consistent with the shots; otherwise it rebuilds
 * from shots (the editor's source of truth) and reports the conflict instead
 * of silently rendering stale data. The rebuild is never persisted here, so
 * user edits are not overwritten by a render.
 */
export function reconcileTimeline(project: {
  id: string;
  title: string;
  shots: any[];
  musicCues?: any[];
  soundtrack?: any;
  voiceover?: any;
  timeline?: MultitrackTimelineModel;
}): TimelineReconciliation {
  const { timeline: derived } = buildMultitrackTimeline(project as any);
  const issues: TimelineIssue[] = [];
  const persisted = project.timeline;

  if (!persisted) {
    return { timeline: derived, rebuilt: true, issues };
  }
  if (!Array.isArray(persisted.tracks)) {
    issues.push({ code: "UNSUPPORTED_LEGACY", message: "Persisted timeline has no tracks array." });
    return { timeline: derived, rebuilt: true, issues };
  }

  const persistedV1 = persisted.tracks.find((t) => t.id === "v1")?.clips || [];
  const derivedV1 = derived.tracks.find((t) => t.id === "v1")?.clips || [];

  const seenIds = new Set<string>();
  for (const c of persistedV1) {
    if (seenIds.has(c.id)) {
      issues.push({ code: "DUPLICATE_CLIP", message: `Duplicate clip id ${c.id}.` });
    }
    seenIds.add(c.id);
  }

  const persistedShotIds = new Set(persistedV1.map((c) => c.shotId).filter(Boolean) as string[]);
  const renderableShots = project.shots.filter((shot: any) => !shot.excludedFromRender);
  for (const shot of renderableShots) {
    if (!persistedShotIds.has(shot.id)) {
      issues.push({ code: "MISSING_CLIP", message: `Shot ${shot.id} has no clip in persisted timeline.` });
    }
  }
  for (const c of persistedV1) {
    if (c.shotId && !renderableShots.some((s) => s.id === c.shotId)) {
      issues.push({ code: "SHOT_MISMATCH", message: `Clip ${c.id} references missing shot ${c.shotId}.` });
    }
  }

  if (persistedV1.length !== derivedV1.length) {
    issues.push({ code: "STALE_TIMELINE", message: `V1 clip count ${persistedV1.length} != shots ${derivedV1.length}.` });
  }
  for (let i = 0; i < Math.min(persistedV1.length, derivedV1.length); i++) {
    const a = persistedV1[i];
    const b = derivedV1[i];
    if (
      a.shotId !== b.shotId ||
      Math.abs((a.duration || 0) - (b.duration || 0)) > 0.05 ||
      Math.abs((a.trimStart || 0) - (b.trimStart || 0)) > 0.05 ||
      (a.mediaUrl || "") !== (b.mediaUrl || "")
    ) {
      issues.push({ code: "STALE_TIMELINE", message: `V1 clip ${i + 1} differs from shot-derived timeline.` });
    }
  }

  for (const c of persistedV1) {
    if (c.mediaUrl && !fs.existsSync(c.mediaUrl)) {
      issues.push({ code: "INVALID_ASSET_REF", message: `Clip ${c.id} media file is missing: ${c.mediaUrl}` });
    }
  }

  // A3 is derived from automatic mood cues. A persisted single bed would
  // silently drop the cue changes during export, so treat it as stale too.
  const derivedA3 = derived.tracks.find((track) => track.id === "a3")?.clips || [];
  const persistedA3 = persisted.tracks.find((track) => track.id === "a3")?.clips || [];
  const derivedA3Ids = derivedA3.map((clip) => clip.id).join("|");
  const persistedA3Ids = persistedA3.map((clip) => clip.id).join("|");
  if (derivedA3Ids !== persistedA3Ids) {
    issues.push({
      code: "STALE_TIMELINE",
      message: "A3 music cues differ from the current automatic score; rebuilding for export.",
    });
  }

  if (issues.length > 0) {
    return { timeline: derived, rebuilt: true, issues };
  }
  return { timeline: persisted, rebuilt: false, issues };
}
