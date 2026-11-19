import { StudioProject, MultitrackTimelineModel, TimelineTrackModel, TimelineClipModel } from "./types";

export function buildCanonicalTimeline(project: StudioProject): MultitrackTimelineModel {
  const v1Clips: TimelineClipModel[] = [];
  const v2Clips: TimelineClipModel[] = [];
  const a1Clips: TimelineClipModel[] = [];
  const a2Clips: TimelineClipModel[] = [];
  const a3Clips: TimelineClipModel[] = [];

  let currentCursor = 0;

  // Match the canonical composition and the FFmpeg timeline builder: shots the
  // canvas gate excluded are not part of the rendered master.
  const renderableShots = project.shots.filter((shot) => !shot.excludedFromRender);
  for (let i = 0; i < renderableShots.length; i++) {
    const shot = renderableShots[i];
    const dur = Math.max(0.5, shot.durationSeconds || 5);
    const trimStart = shot.trimStart || 0;
    const sourceDur = shot.sourceDuration || dur;

    // V1 Main Video Clip
    v1Clips.push({
      id: `clip_v1_${shot.id}`,
      shotId: shot.id,
      trackId: "v1",
      title: `Shot #${shot.shotNumber} (${shot.shotType})`,
      startTime: currentCursor,
      duration: dur,
      sourceDuration: sourceDur,
      trimStart,
      trimEnd: trimStart + dur,
      type: "video",
      mediaUrl: shot.videoUrl,
      color: "#D4AF37",
      volume: 1,
      metadata: {
        visualPrompt: shot.visualPrompt,
        shotNumber: shot.shotNumber,
      },
    });

    // A1 Narration Clip
    if (shot.narration && shot.narration.trim()) {
      const ttsTrimStart = Math.max(0, shot.ttsTrimStart || 0);
      const sourceDur = shot.ttsDuration && shot.ttsDuration > 0 ? shot.ttsDuration : ttsTrimStart + dur;
      const voiceDur = Math.max(0.05, Math.min(dur, sourceDur - ttsTrimStart));
      a1Clips.push({
        id: `clip_a1_${shot.id}`,
        shotId: shot.id,
        trackId: "a1",
        title: `Voice: "${shot.narration.slice(0, 30)}..."`,
        startTime: currentCursor,
        duration: voiceDur,
        sourceDuration: sourceDur,
        trimStart: ttsTrimStart,
        trimEnd: ttsTrimStart + voiceDur,
        type: "audio",
        mediaUrl: shot.ttsAudioPath,
        color: "#10B981",
        volume: 1,
        metadata: {
          narrationText: shot.narration,
        },
      });
    }

    // A2 SFX Clip
    if (shot.sfx && shot.sfx.trim()) {
      a2Clips.push({
        id: `clip_a2_${shot.id}`,
        shotId: shot.id,
        trackId: "a2",
        title: `SFX: ${shot.sfx}`,
        startTime: currentCursor,
        duration: Math.min(dur, 3),
        sourceDuration: 3,
        trimStart: 0,
        trimEnd: Math.min(dur, 3),
        type: "audio",
        color: "#F59E0B",
        volume: 0.8,
        metadata: {
          sfxTag: shot.sfx,
        },
      });
    }

    currentCursor += dur;
  }

  let totalDuration = Number(currentCursor.toFixed(2));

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

  // A3 BGM Clips: derive from automatic mood cues when present (multi-cue),
  // otherwise fall back to the single soundtrack bed. Never emit a clip
  // without an audioUrl (no ghost strip).
  const completedCues = (project.musicCues || []).filter(
    (cue: any) =>
      Boolean(cue?.audioUrl) &&
      cue.status !== "failed" &&
      !cue.excludedFromRender &&
      (project as any).soundtrack?.excludedFromRender !== true
  );
  const cueMaxEnd = completedCues.reduce(
    (max: number, cue: any) =>
      Math.max(max, (Number(cue.startTime) || 0) + (Number(cue.duration) || 0)),
    0
  );
  if (cueMaxEnd > totalDuration) totalDuration = Number(cueMaxEnd.toFixed(2));

  if (completedCues.length > 0) {
    for (const cue of completedCues) {
      const cueStart = Number.isFinite(Number(cue.startTime)) ? Number(cue.startTime) : 0;
      const cueDur = Math.max(0.5, Number(cue.duration) || 0.5);
      a3Clips.push({
        id: `clip_a3_${cue.id}`,
        trackId: "a3",
        title: `BGM: ${cue.mood || "Cue"} • ${(cue.prompt || "").split(",")[0] || "Cinematic score"}`,
        startTime: cueStart,
        duration: cueDur,
        sourceDuration: cueDur,
        trimStart: 0,
        trimEnd: cueDur,
        type: "audio",
        mediaUrl: cue.audioUrl,
        color: "#8B5CF6",
        volume: cue.volume ?? project.soundtrack?.volume ?? 0.35,
        metadata: {
          musicCueId: cue.id,
          mood: cue.mood,
          volume: cue.volume ?? project.soundtrack?.volume ?? 0.35,
        },
      });
    }
  } else if (project.soundtrack?.audioUrl && !project.soundtrack?.excludedFromRender) {
    a3Clips.push({
      id: "clip_a3_bgm",
      trackId: "a3",
      title: `BGM: ${project.soundtrack.prompt || "Flow Music Soundtrack"}`,
      startTime: project.soundtrack.startTime || 0,
      duration: totalDuration,
      sourceDuration: totalDuration,
      trimStart: project.soundtrack.trimStart || 0,
      trimEnd: (project.soundtrack.trimStart || 0) + totalDuration,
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
    version: 2,
    tracks,
    totalDurationSeconds: totalDuration,
  };
}
