import { describe, expect, it } from "vitest";
import type { StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import { buildCanonicalTimeline } from "../desktop/src/studio/timelineHelper";
import { buildComposition, evaluateComposition } from "../desktop/src/studio/composition";

/**
 * Phase 0 production guard.
 *
 * These tests pin the invariants the editor, preview and FFmpeg exporter all
 * rely on. Any timeline feature that changes timing must update these
 * deliberately (and the golden snapshot) instead of drifting silently.
 */

function makeProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_invariants",
    revision: 1,
    title: "Invariant Project",
    createdAt: 1000,
    updatedAt: 1000,
    aspectRatio: "16:9",
    directorPreset: "Cinematic",
    scriptPayload: "",
    characters: [],
    shots: [
      {
        id: "s1",
        shotNumber: 1,
        shotType: "Wide",
        characters: [],
        visualPrompt: "First",
        narration: "Narasi satu",
        durationSeconds: 4,
        sourceDuration: 4,
        trimStart: 0,
        trimEnd: 4,
        ttsAudioPath: "C:/media/voice1.mp3",
        ttsDuration: 3.5,
        ttsTrimStart: 0,
        status: "completed",
      },
      {
        id: "s2",
        shotNumber: 2,
        shotType: "Medium",
        characters: [],
        visualPrompt: "Second",
        durationSeconds: 3,
        sourceDuration: 3,
        trimStart: 0,
        trimEnd: 3,
        status: "completed",
      },
      {
        id: "s3",
        shotNumber: 3,
        shotType: "Close-up",
        characters: [],
        visualPrompt: "Third",
        durationSeconds: 2,
        sourceDuration: 2,
        trimStart: 0,
        trimEnd: 2,
        status: "completed",
      },
    ],
    soundtrack: {
      prompt: "Ambient",
      genreOrMood: "Ambient",
      durationSeconds: 20,
      volume: 0.35,
      status: "idle",
      audioUrl: "C:/media/bgm.mp3",
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
    autoDuckingDb: -18,
    burnSubtitles: false,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
    overlays: [
      {
        id: "ov_text",
        kind: "text",
        title: "Title",
        text: "HELLO",
        startTime: 1,
        duration: 2,
        sourceDuration: 2,
        trimStart: 0,
        x: 0,
        y: 0.3,
        scale: 0.8,
        rotation: 0,
        opacity: 1,
        enabled: true,
      },
      {
        id: "ov_media",
        kind: "video",
        title: "B-roll",
        mediaUrl: "C:/media/broll.mp4",
        startTime: 5,
        duration: 100,
        sourceDuration: 100,
        trimStart: 0,
        x: 0.2,
        y: 0,
        scale: 0.5,
        rotation: 0,
        opacity: 1,
        enabled: true,
      },
    ],
    sfxClips: [
      {
        id: "sfx_1",
        title: "Whoosh",
        mediaUrl: "C:/media/whoosh.wav",
        startTime: 2,
        duration: 2,
        sourceDuration: 2,
        trimStart: 0,
        gain: 0.8,
        fadeIn: 0,
        fadeOut: 0,
        enabled: true,
      },
    ],
    timelineMarkers: [0, 4, 7],
    timelineMarkerLabels: { "4.00": "Beat drop" },
    ...overrides,
  };
}

function compositionSignature(project: StudioProject) {
  const composition = buildComposition(project, { fps: 30 });
  return {
    durationFrames: composition.durationFrames,
    durationSeconds: composition.durationSeconds,
    visuals: composition.visuals.map((clip) => ({
      id: clip.id,
      track: clip.trackId,
      start: clip.startFrame,
      duration: clip.durationFrames,
      z: clip.zIndex,
    })),
    audios: composition.audios.map((clip) => ({
      id: clip.id,
      track: clip.trackId,
      start: clip.startFrame,
      duration: clip.durationFrames,
      gain: Number(clip.gain.toFixed(2)),
    })),
  };
}

describe("Studio timeline production invariants", () => {
  it("derives V1 sequentially and exports exactly the composition duration", () => {
    const project = makeProject();
    const composition = buildComposition(project, { fps: 30 });

    // 4 + 3 + 2 seconds at 30fps.
    expect(composition.durationFrames).toBe(270);
    expect(composition.durationSeconds).toBeCloseTo(9, 5);

    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1.map((clip) => clip.shotId)).toEqual(["s1", "s2", "s3"]);
    expect(v1.map((clip) => clip.startFrame)).toEqual([0, 120, 210]);
    expect(v1.map((clip) => clip.durationFrames)).toEqual([120, 90, 60]);
  });

  it("keeps the exporter timeline in parity with the canonical composition", () => {
    const project = makeProject();
    const composition = buildComposition(project, { fps: 30 });
    const timeline = buildCanonicalTimeline(project);

    expect(timeline.totalDurationSeconds).toBeCloseTo(composition.durationSeconds, 2);

    const timelineV1 = timeline.tracks.find((track) => track.id === "v1")!.clips;
    const compositionV1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(timelineV1).toHaveLength(compositionV1.length);
    timelineV1.forEach((clip, index) => {
      expect(clip.startTime).toBeCloseTo(compositionV1[index].startFrame / composition.fps, 2);
      expect(clip.duration).toBeCloseTo(compositionV1[index].durationFrames / composition.fps, 2);
    });
  });

  it("clamps overlays and SFX to the composition duration and orders layers by array position", () => {
    const project = makeProject();
    const composition = buildComposition(project, { fps: 30 });

    const overlay = composition.visuals.find((clip) => clip.id === "ov_media")!;
    expect(overlay.startFrame + overlay.durationFrames).toBeLessThanOrEqual(composition.durationFrames);

    const sfx = composition.audios.find((clip) => clip.id === "sfx_1")!;
    expect(sfx.startFrame + sfx.durationFrames).toBeLessThanOrEqual(composition.durationFrames);

    const zText = composition.visuals.find((clip) => clip.id === "ov_text")!.zIndex;
    const zMedia = composition.visuals.find((clip) => clip.id === "ov_media")!.zIndex;
    expect(zMedia).toBeGreaterThan(zText);
  });

  it("skips excluded shots consistently in editor, preview and timeline", () => {
    const project = makeProject();
    project.shots = project.shots.map((shot) =>
      shot.id === "s2" ? { ...shot, excludedFromRender: true } : shot
    );

    const composition = buildComposition(project, { fps: 30 });
    expect(composition.durationFrames).toBe(180); // 4 + 2 seconds
    expect(composition.visuals.filter((clip) => clip.trackId === "v1").map((clip) => clip.shotId)).toEqual([
      "s1",
      "s3",
    ]);

    const timeline = buildCanonicalTimeline(project);
    expect(timeline.totalDurationSeconds).toBeCloseTo(composition.durationSeconds, 2);

    const atFive = evaluateComposition(composition, 5);
    expect(atFive.visuals.some((clip) => clip.shotId === "s3")).toBe(true);
  });

  it("migrates legacy projects without marker labels or overlays safely", () => {
    const legacy = migrateStudioProject({
      id: "legacy",
      title: "Legacy",
      shots: [{ id: "a", shotNumber: 1, visualPrompt: "A", durationSeconds: 2 }],
    });

    expect(legacy.timelineMarkerLabels).toEqual({});
    expect(legacy.overlays).toEqual([]);
    expect(legacy.sfxClips).toEqual([]);
    expect(buildComposition(legacy).durationSeconds).toBeCloseTo(2, 2);
  });

  it("propagates the SFX fade envelope into the composition without changing timing", () => {
    const project = makeProject();
    project.sfxClips = project.sfxClips!.map((sfx) => ({
      ...sfx,
      fadeIn: 0.4,
      fadeOut: 0.6,
    }));

    const composition = buildComposition(project, { fps: 30 });
    const sfx = composition.audios.find((clip) => clip.id === "sfx_1")!;
    expect(sfx.fadeInSeconds).toBeCloseTo(0.4, 5);
    expect(sfx.fadeOutSeconds).toBeCloseTo(0.6, 5);
    // Envelope changes must never move the clip.
    expect(sfx.startFrame).toBe(60);
    expect(sfx.durationFrames).toBe(60);
  });

  it("carries normalized text styling into the composition", () => {
    const project = makeProject();
    const defaults = buildComposition(project).visuals.find((clip) => clip.id === "ov_text")!;
    expect(defaults.textStyle).toEqual({
      fontScale: 0.055,
      color: "#FFFFFF",
      outlineColor: "#000000",
      outlineWidth: 2,
      align: "center",
      background: "#000000",
      backgroundOpacity: 0,
    });

    project.overlays = project.overlays!.map((overlay) =>
      overlay.id === "ov_text"
        ? {
            ...overlay,
            textStyle: {
              fontScale: 0.3,
              color: "#ff0000",
              align: "left",
              backgroundOpacity: 0.5,
            },
          }
        : overlay
    );
    const styled = buildComposition(project).visuals.find((clip) => clip.id === "ov_text")!;
    expect(styled.textStyle?.fontScale).toBe(0.2);
    expect(styled.textStyle?.color).toBe("#FF0000");
    expect(styled.textStyle?.align).toBe("left");
    expect(styled.textStyle?.backgroundOpacity).toBe(0.5);
  });

  it("keeps captions on T1 so text and media overlays hide independently", () => {
    const project = makeProject();
    const composition = buildComposition(project, { fps: 30 });
    expect(composition.visuals.find((clip) => clip.id === "ov_text")!.trackId).toBe("t1");
    expect(composition.visuals.find((clip) => clip.id === "ov_media")!.trackId).toBe("v2");

    project.trackStates = { t1: { visible: false } };
    const hiddenText = buildComposition(project, { fps: 30 });
    expect(evaluateComposition(hiddenText, 1.5).visuals.some((clip) => clip.id === "ov_text")).toBe(false);
    expect(evaluateComposition(hiddenText, 5.5).visuals.some((clip) => clip.id === "ov_media")).toBe(true);

    project.trackStates = { v2: { visible: false } };
    const hiddenMedia = buildComposition(project, { fps: 30 });
    expect(evaluateComposition(hiddenMedia, 1.5).visuals.some((clip) => clip.id === "ov_text")).toBe(true);
    expect(evaluateComposition(hiddenMedia, 5.5).visuals.some((clip) => clip.id === "ov_media")).toBe(false);
  });

  it("drops a single hidden caption without touching the other overlays", () => {
    const project = makeProject();
    project.overlays = project.overlays!.map((overlay) =>
      overlay.id === "ov_text" ? { ...overlay, enabled: false } : overlay
    );
    const composition = buildComposition(project, { fps: 30 });
    expect(evaluateComposition(composition, 1.5).visuals.some((clip) => clip.id === "ov_text")).toBe(false);
    expect(evaluateComposition(composition, 5.5).visuals.some((clip) => clip.id === "ov_media")).toBe(true);
  });

  it("plays the newest soundtrack instead of a stale automatic cue", () => {
    const project = makeProject();
    project.soundtrack = {
      ...project.soundtrack,
      audioUrl: "C:/media/new-flow-music.mp3",
      updatedAt: 2000,
      duration: 12,
      volume: 0.4,
    };
    project.musicCues = [
      {
        id: "old_cue",
        mood: "calm",
        prompt: "old library cue",
        startTime: 0,
        duration: 15,
        audioUrl: "C:/media/old-library-cue.mp3",
        status: "completed",
        volume: 0.7,
        updatedAt: 1000,
      },
    ];

    const composition = buildComposition(project, { fps: 30 });
    const a3 = composition.audios.filter((clip) => clip.trackId === "a3");
    expect(a3.map((clip) => clip.mediaPath)).toEqual(["C:/media/new-flow-music.mp3"]);
    // The 12s BGM keeps the playhead alive past the 9s video.
    expect(composition.durationFrames).toBe(360);
    // The A3 fader is baked into clip gain so preview and export agree.
    expect(a3[0].gain).toBeCloseTo(0.4, 5);
    expect(composition.tracks.a3.volume).toBe(1);
  });

  it("lets newer automatic cues supersede an older soundtrack bed", () => {
    const project = makeProject();
    project.soundtrack = { ...project.soundtrack, updatedAt: 1000 };
    project.musicCues = [
      {
        id: "new_cue",
        mood: "tense",
        prompt: "newly generated cue",
        startTime: 0,
        duration: 12,
        audioUrl: "C:/media/new-cue.mp3",
        status: "completed",
        volume: 0.35,
        updatedAt: 2000,
      },
    ];

    const composition = buildComposition(project, { fps: 30 });
    const a3 = composition.audios.filter((clip) => clip.trackId === "a3");
    expect(a3.map((clip) => clip.mediaPath)).toEqual(["C:/media/new-cue.mp3"]);
    expect(composition.durationFrames).toBe(360);
  });

  it("matches the golden composition signature", () => {
    const project = makeProject();
    expect(compositionSignature(project)).toMatchSnapshot();
  });
});
