import type { ClipTransitionType, StudioProject, TextOverlayStyle } from "./types.js";
import { normalizeTransition, resolveBoundaryTransitions } from "./transitions.js";
import { normalizeV1Transform } from "./v1Transform.js";

export { normalizeTransition } from "./transitions.js";

/**
 * Single canonical composition evaluator shared by:
 *  - Studio Editor (timeline lanes, inspector)
 *  - Preview compositor + preview audio engine
 *  - FFmpeg export
 *
 * All timing is expressed in integer frames so that editing, persistence,
 * preview and export cannot drift apart through floating point rounding.
 */

/** T1 carries text captions so they can be hidden independently of
 *  V2 media overlays while sharing the same visual layering rules. */
export type VisualTrackId = string;
export type AudioTrackId = string;

export interface CompositionTransform {
  /** Horizontal offset from canvas centre, as a fraction of canvas width (-1..1). */
  x: number;
  /** Vertical offset from canvas centre, as a fraction of canvas height (-1..1). */
  y: number;
  /** 1 = native size relative to the composition canvas. */
  scale: number;
  /** Rotation in degrees. */
  rotation: number;
  /** 0..1 */
  opacity: number;
}

export interface CompositionVisualClip {
  id: string;
  trackId: VisualTrackId;
  kind: "video" | "image" | "text";
  title: string;
  shotId?: string;
  mediaPath?: string;
  text?: string;
  startFrame: number;
  durationFrames: number;
  sourceInFrame: number;
  transform: CompositionTransform;
  zIndex: number;
  enabled: boolean;
  /** Present for text overlays; defaults match the legacy caption look. */
  textStyle?: TextOverlayStyle;
  /** Frames of the entering V1 transition (0 = hard cut). */
  transitionInFrames?: number;
  /** Entering transition kind, so the preview can mirror the export filter. */
  transitionInType?: ClipTransitionType;
  /** Frames of the leaving V1 transition (0 = hard cut). */
  transitionOutFrames?: number;
  /** Leaving transition kind. */
  transitionOutType?: ClipTransitionType;
}

export interface CompositionAudioClip {
  id: string;
  trackId: AudioTrackId;
  kind: "narration" | "sfx" | "bgm";
  title: string;
  mediaPath?: string;
  startFrame: number;
  durationFrames: number;
  sourceInFrame: number;
  gain: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  loop: boolean;
  duck: boolean;
  enabled: boolean;
}

export interface CompositionTrackState {
  muted: boolean;
  visible: boolean;
  solo: boolean;
  volume: number;
}

export interface Composition {
  width: number;
  height: number;
  fps: number;
  durationFrames: number;
  durationSeconds: number;
  duckDb: number;
  visuals: CompositionVisualClip[];
  audios: CompositionAudioClip[];
  tracks: Record<string, CompositionTrackState>;
}

export interface CompositionOptions {
  width?: number;
  height?: number;
  fps?: number;
}

const DEFAULT_TRANSFORM: CompositionTransform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };

export const DEFAULT_TEXT_STYLE: TextOverlayStyle = {
  fontScale: 0.055,
  color: "#FFFFFF",
  outlineColor: "#000000",
  outlineWidth: 2,
  align: "center",
  background: "#000000",
  backgroundOpacity: 0,
};

function safeColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toUpperCase() : fallback;
}

export function normalizeTextStyle(style?: Partial<TextOverlayStyle> | null): TextOverlayStyle {
  const input = style || {};
  return {
    fontScale: Math.max(0.02, Math.min(0.2, num(input.fontScale, DEFAULT_TEXT_STYLE.fontScale))),
    color: safeColor(input.color, DEFAULT_TEXT_STYLE.color),
    outlineColor: safeColor(input.outlineColor, DEFAULT_TEXT_STYLE.outlineColor),
    outlineWidth: Math.max(0, Math.min(12, num(input.outlineWidth, DEFAULT_TEXT_STYLE.outlineWidth))),
    align: input.align === "left" || input.align === "right" ? input.align : "center",
    background: safeColor(input.background, DEFAULT_TEXT_STYLE.background),
    backgroundOpacity: Math.max(0, Math.min(1, num(input.backgroundOpacity, DEFAULT_TEXT_STYLE.backgroundOpacity))),
    ...(typeof input.bold === "boolean" ? { bold: input.bold } : {}),
  };
}

/**
 * Clip transitions default to a hard cut so legacy projects keep their exact
 * timing; fade lengths are clamped to a usable, frame-roundable range.
 */

function transitionFrames(value: { type: ClipTransitionType; durationSeconds: number }, durationFrames: number, fps: number): number {
  if (value.type === "cut") return 0;
  return Math.min(durationFrames, secondsToFrames(value.durationSeconds, fps));
}

export function resolutionFor(project: StudioProject): { width: number; height: number } {
  if (project.aspectRatio === "9:16") return { width: 1080, height: 1920 };
  if (project.aspectRatio === "1:1") return { width: 1080, height: 1080 };
  if (project.aspectRatio === "2.39:1") return { width: 2560, height: 1080 };
  return { width: 1920, height: 1080 };
}

export function secondsToFrames(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(0, Math.round(seconds * fps));
}

export function framesToSeconds(frames: number, fps: number): number {
  return frames / fps;
}

function num(value: any, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function trackState(project: StudioProject, id: string, defaults: Partial<CompositionTrackState>): CompositionTrackState {
  const persisted = (project as any).trackStates?.[id] || {};
  return {
    muted: Boolean(persisted.muted ?? defaults.muted ?? false),
    visible: Boolean(persisted.visible ?? defaults.visible ?? true),
    solo: Boolean(persisted.solo ?? defaults.solo ?? false),
    volume: Math.max(0, Math.min(1, num(persisted.volume ?? defaults.volume, 1))),
  };
}

/**
 * Chooses the A3 music source without guessing: a soundtrack and automatic mood
 * cues can both exist after a re-run, and the most recently produced one is the
 * one the project expects to hear. Missing timestamps count as oldest, with the
 * single soundtrack winning the tie for projects created before timestamps.
 */
export function isSoundtrackActive(project: StudioProject): boolean {
  if (!project.soundtrack?.audioUrl || project.soundtrack.excludedFromRender === true) return false;
  const latestCue = (project.musicCues || [])
    .filter(
      (cue) =>
        Boolean(cue.audioUrl) &&
        cue.status === "completed" &&
        !cue.excludedFromRender
    )
    .reduce((latest, cue) => Math.max(latest, Number(cue.updatedAt) || 0), 0);
  return (Number(project.soundtrack.updatedAt) || 0) >= latestCue;
}

export function buildComposition(project: StudioProject, options: CompositionOptions = {}): Composition {
  const { width, height } = resolutionFor(project);
  const compWidth = Math.max(2, options.width ?? width);
  const compHeight = Math.max(2, options.height ?? height);
  const fps = Math.max(1, Math.round(num(options.fps ?? project.exportSettings?.fps, 30)));
  const tracks: Record<string, CompositionTrackState> = {
    v1: trackState(project, "v1", { visible: true, volume: 1 }),
    v2: trackState(project, "v2", { visible: true, volume: 1 }),
    t1: trackState(project, "t1", { visible: true, volume: 1 }),
    a1: trackState(project, "a1", { volume: 1 }),
    a2: trackState(project, "a2", { volume: 1 }),
    // A3 is kept at unity here; the BGM fader is baked into each clip's gain
    // below so the preview mixer and the FFmpeg export use the same value.
    a3: trackState(project, "a3", { volume: 1 }),
  };
  for (const extra of project.extraTracks || []) {
    if (!tracks[extra.id]) {
      tracks[extra.id] = trackState(project, extra.id, { volume: 1 });
    }
  }

  const visuals: CompositionVisualClip[] = [];
  const audios: CompositionAudioClip[] = [];

  let cursor = 0;
  let previousDurationFrames = 0;
  const shotFrameWindows = new Map<string, { start: number; duration: number }>();
  // The canvas gate marks disconnected shots as excluded; the editor, preview
  // and export all derive from this same list so they show the rendered master.
  const renderShots = (project.shots || []).filter((shot) => !shot.excludedFromRender);
  // One transition per boundary: the incoming clip owns it, so a fade-out on
  // the previous clip cannot stack with a fade-in on this one.
  const boundaryTransitions = resolveBoundaryTransitions(renderShots);
  for (let shotIndex = 0; shotIndex < renderShots.length; shotIndex += 1) {
    const shot = renderShots[shotIndex];
    const shotDurationFrames = secondsToFrames(num(shot.durationSeconds, 5), fps);
    const sourceInFrame = secondsToFrames(num(shot.trimStart, 0), fps);
    const sourceFrames = secondsToFrames(num(shot.sourceDuration, num(shot.trimStart, 0) + num(shot.durationSeconds, 5)), fps);
    const maxFrames = Math.max(1, sourceFrames - sourceInFrame);
    const durationFrames = Math.max(1, Math.min(shotDurationFrames || 1, maxFrames));
    const transition = boundaryTransitions[shotIndex]?.in || normalizeTransition(shot.transitionIn);
    const transitionOut = boundaryTransitions[shotIndex]?.out || normalizeTransition(shot.transitionOut);
    const requestedInFrames = transitionFrames(transition, durationFrames, fps);
    // A crossfade is a real overlap: the incoming clip starts before the previous
    // one ends, both stay fully visible, and the timeline shortens by the overlap.
    // Each window is capped at half of both neighbours so neither clip is buried.
    const isFirstClip = previousDurationFrames === 0;
    const overlapFrames =
      transition.type === "crossfade"
        ? Math.max(
            0,
            Math.min(requestedInFrames, Math.floor(previousDurationFrames / 2), Math.floor(durationFrames / 2))
          )
        : 0;
    // A crossfade on the very first clip has nothing to blend with, so it reads
    // as a fade-in from black instead of silently doing nothing.
    const inWindowFrames =
      transition.type === "crossfade" ? (isFirstClip ? requestedInFrames : overlapFrames) : requestedInFrames;
    const startFrame = Math.max(0, cursor - overlapFrames);

    const shotTransform = shot.transform;
    visuals.push({
      id: `clip_v1_${shot.id}`,
      trackId: "v1",
      kind: "video",
      title: `Shot #${shot.shotNumber} (${shot.shotType || "Scene"})`,
      shotId: shot.id,
      mediaPath: shot.videoUrl,
      startFrame,
      durationFrames,
      sourceInFrame,
      transform: shotTransform ? normalizeV1Transform(shotTransform) : { ...DEFAULT_TRANSFORM },
      zIndex: 0,
      enabled: true,
      transitionInFrames: inWindowFrames,
      transitionInType: transition.type,
      transitionOutFrames: transitionFrames(transitionOut, durationFrames, fps),
      transitionOutType: transitionOut.type,
    });

    if (shot.ttsAudioPath && (shot.narration || "").trim()) {
      const narrationOffsetFrames = secondsToFrames(num(shot.narrationStartOffset, 0), fps);
      const narrationTrimStart = num(shot.narrationTrimStart, num(shot.ttsTrimStart, 0));
      const narrationIn = Math.max(0, secondsToFrames(narrationTrimStart, fps));
      const narrationSourceSeconds = num(
        shot.narrationDuration,
        num(shot.ttsDuration, num(shot.durationSeconds, 5))
      );
      const narrationSource = Math.max(narrationIn + 1, secondsToFrames(narrationSourceSeconds, fps));
      const requestedVoiceFrames = Math.max(1, narrationSource - narrationIn);
      // The offset is local to the shot; clamping it against the absolute
      // timeline position pushed narration on later shots backwards (and could
      // collapse it to a single frame).
      const localOffsetFrames = Math.max(0, Math.min(durationFrames - 1, narrationOffsetFrames));
      const startFrameWithOffset = startFrame + localOffsetFrames;
      const voiceFrames = Math.max(1, Math.min(requestedVoiceFrames, durationFrames - localOffsetFrames));
      const voiceSeconds = framesToSeconds(voiceFrames, fps);
      audios.push({
        id: `clip_a1_${shot.id}`,
        trackId: "a1",
        kind: "narration",
        title: `Narasi: ${(shot.narration || "").slice(0, 24)}`,
        mediaPath: shot.ttsAudioPath,
        startFrame: startFrameWithOffset,
        durationFrames: voiceFrames,
        sourceInFrame: narrationIn,
        gain: Math.max(0, Math.min(2, num(shot.narrationGain, 1))),
        // A per-clip fade wins over the project-wide narration envelope.
        fadeInSeconds: Math.min(
          voiceSeconds / 2,
          Math.max(0, num(shot.narrationFadeIn, num(project.voiceover?.fadeIn, 0)))
        ),
        fadeOutSeconds: Math.min(
          voiceSeconds / 2,
          Math.max(0, num(shot.narrationFadeOut, num(project.voiceover?.fadeOut, 0)))
        ),
        loop: false,
        duck: false,
        enabled: true,
      });
    }

    shotFrameWindows.set(shot.id, { start: startFrame, duration: durationFrames });
    previousDurationFrames = durationFrames;
    cursor = startFrame + durationFrames;
  }

  // Timeline length is the longest strip on any lane, not just the video. A
  // long BGM/overlay/SFX strip used to be clamped to the video end, which is
  // why the playhead stopped while a visibly longer strip was still on screen.
  const videoDurationFrames = Math.max(1, cursor);
  const soundtrackReady = isSoundtrackActive(project);
  // A soundtrack with audio is the BGM the user generated or imported. Only
  // fall back to automatic mood cues when no single bed exists; otherwise an
  // old library cue could play while the timeline stored the new Flow Music.
  const cueClips = soundtrackReady
    ? []
    : (project.musicCues || []).filter(
        (cue) =>
          Boolean(cue.audioUrl) &&
          cue.status !== "failed" &&
          !cue.excludedFromRender &&
          project.soundtrack?.excludedFromRender !== true
      );
  const cueWindows = cueClips.map((cue) => {
    const windows = (cue.shotIds || [])
      .map((shotId) => shotFrameWindows.get(shotId))
      .filter((window): window is { start: number; duration: number } => Boolean(window));
    const derivedStart = windows.length > 0 ? windows[0].start : 0;
    const derivedEnd =
      windows.length > 0
        ? windows[windows.length - 1].start + windows[windows.length - 1].duration
        : derivedStart + secondsToFrames(num(cue.duration, 1), fps);
    const storedStartSeconds = num(cue.startTime, 0);
    const startFrame = Math.max(
      0,
      secondsToFrames(storedStartSeconds > 0 ? storedStartSeconds : derivedStart / fps, fps)
    );
    const storedDuration = num(cue.duration, 0);
    const endFrame =
      storedDuration > 0
        ? startFrame + Math.max(1, secondsToFrames(storedDuration, fps))
        : Math.max(startFrame + 1, derivedEnd);
    return { cue, startFrame, endFrame };
  });
  const sfxEndFrames = (project.sfxClips || []).map((sfx) =>
    secondsToFrames(Math.max(0, num(sfx.startTime, 0)) + Math.max(1, num(sfx.duration, 2)), fps)
  );
  const soundtrackStartFrame = Math.max(0, secondsToFrames(num(project.soundtrack?.startTime, 0), fps));
  const soundtrackDurationSeconds = num(project.soundtrack?.duration, 0);
  const soundtrackEndFrame =
    soundtrackReady && soundtrackDurationSeconds > 0
      ? soundtrackStartFrame + Math.max(1, secondsToFrames(soundtrackDurationSeconds, fps))
      : 0;
  const durationFrames = Math.max(
    1,
    videoDurationFrames,
    ...sfxEndFrames,
    ...cueWindows.map((cue) => cue.endFrame),
    soundtrackEndFrame
  );

  const overlays = project.overlays || [];
  overlays.forEach((ov, index) => {
    const startFrame = Math.max(0, Math.min(durationFrames - 1, secondsToFrames(num(ov.startTime, 0), fps)));
    const requested = Math.max(1, secondsToFrames(num(ov.duration, 2), fps));
    const duration = Math.max(1, Math.min(requested, durationFrames - startFrame));
    visuals.push({
      id: ov.id,
      // Captions live on T1 so hiding the text track never hides V2 media
      // overlays, and vice versa.
      trackId: ov.trackId || (ov.kind === "text" ? "t1" : "v2"),
      kind: ov.kind,
      title: ov.title || `Overlay ${index + 1}`,
      mediaPath: ov.mediaUrl,
      text: ov.text,
      startFrame,
      durationFrames: duration,
      sourceInFrame: secondsToFrames(num(ov.trimStart, 0), fps),
      transform: {
        x: num(ov.x, 0),
        y: num(ov.y, 0),
        scale: Math.max(0.02, num(ov.scale, 1)),
        rotation: num(ov.rotation, 0),
        opacity: Math.max(0, Math.min(1, num(ov.opacity, 1))),
      },
      zIndex: 10 + index,
      enabled: ov.enabled !== false,
      ...(ov.kind === "text" ? { textStyle: normalizeTextStyle(ov.textStyle) } : {}),
    });
  });

  (project.sfxClips || []).forEach((sfx) => {
    const startFrame = Math.max(0, secondsToFrames(num(sfx.startTime, 0), fps));
    const duration = Math.max(1, secondsToFrames(num(sfx.duration, 2), fps));
    audios.push({
      id: sfx.id,
      trackId: sfx.trackId || "a2",
      kind: "sfx",
      title: sfx.title || "SFX",
      mediaPath: sfx.mediaUrl,
      startFrame,
      durationFrames: duration,
      sourceInFrame: secondsToFrames(num(sfx.trimStart, 0), fps),
      gain: Math.max(0, num(sfx.gain, 0.8)),
      fadeInSeconds: Math.max(0, num(sfx.fadeIn, 0)),
      fadeOutSeconds: Math.max(0, num(sfx.fadeOut, 0)),
      loop: false,
      duck: false,
      enabled: sfx.enabled !== false,
    });
  });

  if (cueClips.length > 0) {
    for (const { cue, startFrame, endFrame } of cueWindows) {
      const requestedFrames = Math.max(1, endFrame - startFrame);
      const cueFrames = Math.max(1, Math.min(requestedFrames, durationFrames - startFrame));
      const cueSeconds = framesToSeconds(cueFrames, fps);
      const defaultFade = Math.min(0.6, cueSeconds / 4);
      audios.push({
        id: `clip_a3_${cue.id}`,
        trackId: cue.trackId || "a3",
        kind: "bgm",
        title: `BGM: ${cue.mood} • ${cue.prompt.split(",")[0] || "Cinematic score"}`,
        mediaPath: cue.audioUrl,
        startFrame,
        durationFrames: cueFrames,
        // A split cue keeps playing from where the first half ended instead of
        // restarting its bed.
        sourceInFrame: secondsToFrames(num(cue.trimStart, 0), fps),
        gain: Math.max(0, Math.min(1, num(cue.volume, num(project.soundtrack?.volume, 0.35)))),
        fadeInSeconds: Math.max(0, Math.min(cueSeconds / 2, num(cue.fadeIn, defaultFade))),
        fadeOutSeconds: Math.max(0, Math.min(cueSeconds / 2, num(cue.fadeOut, defaultFade))),
        loop: true,
        duck: cue.duck !== false,
        enabled: true,
      });
    }
  }

  const bgmPath = project.soundtrack?.audioUrl;
  if (cueClips.length === 0 && bgmPath && !project.soundtrack?.excludedFromRender) {
    const bgmStartSeconds = num(project.soundtrack?.startTime, 0);
    const bgmTrimStartSeconds = num(project.soundtrack?.trimStart, 0);
    const bgmStartFrame = Math.max(0, Math.min(durationFrames - 1, secondsToFrames(bgmStartSeconds, fps)));
    const bgmDurationSeconds =
      soundtrackDurationSeconds > 0
        ? soundtrackDurationSeconds
        : framesToSeconds(Math.max(1, durationFrames - bgmStartFrame), fps);
    const bgmDurationFrames = Math.max(1, Math.min(secondsToFrames(bgmDurationSeconds, fps), durationFrames - bgmStartFrame));
    const bgmSeconds = framesToSeconds(bgmDurationFrames, fps);
    const defaultFade = Math.min(0.75, bgmSeconds / 4);
    audios.push({
      id: "clip_a3_bgm",
      trackId: project.soundtrack?.trackId || "a3",
      kind: "bgm",
      title: `BGM: ${project.soundtrack?.prompt || "Soundtrack"}`,
      mediaPath: bgmPath,
      startFrame: bgmStartFrame,
      durationFrames: bgmDurationFrames,
      sourceInFrame: secondsToFrames(bgmTrimStartSeconds, fps),
      gain: Math.max(0, Math.min(1, num(project.soundtrack?.volume, 0.35))),
      fadeInSeconds: Math.max(0, Math.min(bgmSeconds / 2, num(project.soundtrack?.fadeIn, defaultFade))),
      fadeOutSeconds: Math.max(0, Math.min(bgmSeconds / 2, num(project.soundtrack?.fadeOut, defaultFade))),
      loop: true,
      duck: project.soundtrack?.duck !== false,
      enabled: true,
    });
  }

  applyBgmCrossfades(audios, fps);
  visuals.sort((a, b) => a.zIndex - b.zIndex || a.startFrame - b.startFrame);

  return {
    width: compWidth,
    height: compHeight,
    fps,
    durationFrames,
    durationSeconds: framesToSeconds(durationFrames, fps),
    duckDb: num(project.autoDuckingDb, -18),
    visuals,
    audios,
    tracks,
  };
}

/**
 * Overlapping music cues are a real audio overlap, not just a lane drawing
 * problem. The earlier cue fades out over the overlap and the later one fades
 * in, so the master and the preview crossfade instead of stacking two beds at
 * full level. Values are capped at half of each cue so a tiny cue keeps body.
 */
export function applyBgmCrossfades(audios: CompositionAudioClip[], fps: number): void {
  const byTrack = new Map<string, CompositionAudioClip[]>();
  for (const clip of audios) {
    if (clip.kind !== "bgm" || !clip.enabled) continue;
    const list = byTrack.get(clip.trackId) || [];
    list.push(clip);
    byTrack.set(clip.trackId, list);
  }
  const safeFps = Math.max(1, fps);
  for (const clips of byTrack.values()) {
    clips.sort((a, b) => a.startFrame - b.startFrame);
    for (let index = 1; index < clips.length; index += 1) {
      const previous = clips[index - 1];
      const current = clips[index];
      const previousEnd = previous.startFrame + previous.durationFrames;
      const overlapFrames = previousEnd - current.startFrame;
      if (overlapFrames <= 0) continue;
      const overlapSeconds = overlapFrames / safeFps;
      const previousMax = previous.durationFrames / safeFps / 2;
      const currentMax = current.durationFrames / safeFps / 2;
      const fadeSeconds = Math.max(0.01, Math.min(overlapSeconds, previousMax, currentMax));
      previous.fadeOutSeconds = Math.max(previous.fadeOutSeconds, fadeSeconds);
      current.fadeInSeconds = Math.max(current.fadeInSeconds, fadeSeconds);
    }
  }
}

export function isTrackAudible(comp: Composition, trackId: AudioTrackId): boolean {
  const state = comp.tracks[trackId] || { muted: false, visible: true, solo: false, volume: 1 };
  if (state.muted) return false;
  const anySolo = Object.values(comp.tracks).some((track) => track.solo);
  return anySolo ? state.solo : true;
}

export function isTrackVisible(comp: Composition, trackId: VisualTrackId): boolean {
  return comp.tracks[trackId]?.visible !== false;
}

export function evaluateComposition(comp: Composition, timeSeconds: number): {
  frame: number;
  visuals: CompositionVisualClip[];
  audios: CompositionAudioClip[];
} {
  const frame = Math.max(0, Math.min(comp.durationFrames - 1, Math.round(timeSeconds * comp.fps)));
  const visuals = comp.visuals.filter(
    (clip) =>
      clip.enabled &&
      isTrackVisible(comp, clip.trackId) &&
      frame >= clip.startFrame &&
      frame < clip.startFrame + clip.durationFrames
  );
  const audios = comp.audios.filter(
    (clip) =>
      clip.enabled &&
      isTrackAudible(comp, clip.trackId) &&
      frame >= clip.startFrame &&
      frame < clip.startFrame + clip.durationFrames
  );
  return { frame, visuals, audios };
}
