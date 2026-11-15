import { describe, expect, it } from "vitest";
import type { StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import { buildComposition, normalizeTransition } from "../desktop/src/studio/composition";

/**
 * Phase 4: V1 transitions and the audio fade envelopes for A1/A3.
 *
 * Transition and envelope fields are optional; absent values must reproduce the
 * historical cut-only timeline and the historical BGM fade exactly.
 */

function makeProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_phase4",
    revision: 1,
    title: "Phase 4",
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
        ttsDuration: 3,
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
    ],
    soundtrack: {
      prompt: "Ambient",
      genreOrMood: "Ambient",
      durationSeconds: 7,
      volume: 0.35,
      status: "idle",
      audioUrl: "C:/media/bgm.mp3",
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
    autoDuckingDb: -18,
    burnSubtitles: false,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
    overlays: [],
    sfxClips: [],
    ...overrides,
  };
}

describe("Phase 4 clip transitions", () => {
  it("defaults every V1 clip to a hard cut", () => {
    const composition = buildComposition(makeProject(), { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1.map((clip) => clip.transitionInFrames)).toEqual([0, 0]);
    expect(composition.durationFrames).toBe(210);
  });

  it("normalizes fade values and rejects unknown types", () => {
    expect(normalizeTransition(undefined)).toEqual({ type: "cut", durationSeconds: 0 });
    expect(normalizeTransition({ type: "fade", durationSeconds: 5 })).toEqual({
      type: "fade",
      durationSeconds: 2,
    });
    expect(normalizeTransition({ type: "fade", durationSeconds: 0 })).toEqual({
      type: "fade",
      durationSeconds: 0.1,
    });
  });

  it("carries fade-in frames into the composition without moving the cut", () => {
    const project = makeProject();
    project.shots = project.shots.map((shot) =>
      shot.id === "s2" ? { ...shot, transitionIn: { type: "fade", durationSeconds: 0.5 } } : shot
    );

    const composition = buildComposition(project, { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1[0].transitionInFrames).toBe(0);
    expect(v1[1].transitionInFrames).toBe(15);
    // Transition timing never shifts the canonical cut.
    expect(v1[1].startFrame).toBe(120);
    expect(composition.durationFrames).toBe(210);
  });

  it("never fades longer than the clip itself", () => {
    const project = makeProject();
    project.shots = project.shots.map((shot) =>
      shot.id === "s1" ? { ...shot, transitionIn: { type: "fade", durationSeconds: 2 } } : shot
    );
    const composition = buildComposition(project, { fps: 30 });
    const first = composition.visuals.find((clip) => clip.trackId === "v1")!;
    expect(first.transitionInFrames).toBe(Math.min(first.durationFrames, 60));
  });
});

describe("Phase 4 A1/A3 fade envelopes", () => {
  it("keeps narration silent-fade defaults and applies project fades per clip", () => {
    const defaults = buildComposition(makeProject(), { fps: 30 });
    const defaultVoice = defaults.audios.find((clip) => clip.trackId === "a1")!;
    expect(defaultVoice.fadeInSeconds).toBe(0);
    expect(defaultVoice.fadeOutSeconds).toBe(0);

    const project = makeProject({
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle",
        fadeIn: 0.4,
        fadeOut: 2,
      },
    });
    const voice = buildComposition(project, { fps: 30 }).audios.find((clip) => clip.trackId === "a1")!;
    expect(voice.fadeInSeconds).toBeCloseTo(0.4, 5);
    // Voice clip is 3s, so the fade is clamped to half of it.
    expect(voice.fadeOutSeconds).toBeCloseTo(1.5, 5);
    expect(voice.startFrame).toBe(0);
    expect(voice.durationFrames).toBe(90);
  });

  it("preserves the historical BGM fade when absent and honors explicit values", () => {
    const defaults = buildComposition(makeProject(), { fps: 30 });
    const defaultBgm = defaults.audios.find((clip) => clip.trackId === "a3")!;
    expect(defaultBgm.fadeInSeconds).toBeCloseTo(0.75, 5);
    expect(defaultBgm.fadeOutSeconds).toBeCloseTo(0.75, 5);

    const project = makeProject({
      soundtrack: {
        ...makeProject().soundtrack,
        fadeIn: 1.5,
        fadeOut: 0.5,
      },
    });
    const bgm = buildComposition(project, { fps: 30 }).audios.find((clip) => clip.trackId === "a3")!;
    expect(bgm.fadeInSeconds).toBeCloseTo(1.5, 5);
    expect(bgm.fadeOutSeconds).toBeCloseTo(0.5, 5);
  });
});

describe("Phase 4 persistence", () => {
  it("migrates transitions and clamps persisted track heights", () => {
    const migrated = migrateStudioProject({
      id: "legacy4",
      title: "Legacy 4",
      shots: [
        {
          id: "a",
          shotNumber: 1,
          visualPrompt: "A",
          durationSeconds: 5,
          transitionIn: { type: "fade", durationSeconds: 9 },
        },
        {
          id: "b",
          shotNumber: 2,
          visualPrompt: "B",
          durationSeconds: 4,
          transitionIn: { type: "cut", durationSeconds: 0.4 },
        },
      ],
      trackHeights: { v1: 500, a3: 12, t1: 88, bogus: 44 },
    });

    expect(migrated.shots[0].transitionIn).toEqual({ type: "fade", durationSeconds: 2 });
    expect(migrated.shots[1].transitionIn).toBeUndefined();
    expect(migrated.trackHeights).toEqual({ v1: 140, a3: 32, t1: 88 });
  });
});
