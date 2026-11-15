import { describe, expect, it } from "vitest";
import type { StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import { buildComposition } from "../desktop/src/studio/composition";
import {
  TRANSITION_OPTIONS,
  normalizeTransition,
  slideFilterChain,
  transitionInOffset,
  transitionLabel,
  transitionOutOffset,
} from "../desktop/src/studio/transitions";

/**
 * Phase 5: the standard transition set (fade + four slide directions), their
 * frame windows on V1, and the preview/export parity helpers.
 */

function makeProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_t5",
    revision: 1,
    title: "Transitions 5",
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
        durationSeconds: 4,
        sourceDuration: 4,
        trimStart: 0,
        trimEnd: 4,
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

describe("transition catalogue", () => {
  it("offers cut, fade, four slide directions and crossfade", () => {
    expect(TRANSITION_OPTIONS.map((option) => option.type)).toEqual([
      "cut",
      "fade",
      "slide-right",
      "slide-left",
      "slide-down",
      "slide-up",
      "crossfade",
    ]);
    expect(transitionLabel("slide-up")).toBe("Geser Atas");
    expect(transitionLabel("crossfade")).toBe("Crossfade");
  });

  it("normalizes every supported type and clamps the duration", () => {
    expect(normalizeTransition({ type: "slide-left", durationSeconds: 5 })).toEqual({
      type: "slide-left",
      durationSeconds: 2,
    });
    expect(normalizeTransition({ type: "slide-down", durationSeconds: 0 })).toEqual({
      type: "slide-down",
      durationSeconds: 0.1,
    });
    expect(normalizeTransition({ type: "spin" as any, durationSeconds: 1 })).toEqual({
      type: "cut",
      durationSeconds: 0,
    });
  });
});

describe("transition frame windows on V1", () => {
  it("carries entering and leaving windows without moving the cut", () => {
    const project = makeProject();
    project.shots = project.shots.map((shot) =>
      shot.id === "s1"
        ? { ...shot, transitionIn: { type: "slide-right", durationSeconds: 0.5 } }
        : { ...shot, transitionOut: { type: "fade", durationSeconds: 0.3 } }
    );

    const composition = buildComposition(project, { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1[0].transitionInFrames).toBe(15);
    expect(v1[0].transitionInType).toBe("slide-right");
    expect(v1[0].transitionOutFrames).toBe(0);
    expect(v1[1].transitionOutFrames).toBe(9);
    expect(v1[1].transitionOutType).toBe("fade");
    // Timing is untouched by transitions.
    expect(v1[1].startFrame).toBe(120);
    expect(composition.durationFrames).toBe(210);
  });

  it("defaults legacy clips to cut on both edges", () => {
    const composition = buildComposition(makeProject(), { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1.map((clip) => [clip.transitionInFrames, clip.transitionOutFrames])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(v1.every((clip) => clip.transitionInType === "cut")).toBe(true);
  });

  it("never lets a window exceed the clip", () => {
    const project = makeProject();
    project.shots = project.shots.map((shot) =>
      shot.id === "s2"
        ? {
            ...shot,
            transitionIn: { type: "slide-up", durationSeconds: 2 },
            transitionOut: { type: "slide-down", durationSeconds: 2 },
          }
        : shot
    );
    const composition = buildComposition(project, { fps: 30 });
    const second = composition.visuals.filter((clip) => clip.trackId === "v1")[1];
    expect(second.durationFrames).toBe(90);
    expect(second.transitionInFrames).toBe(60);
    expect(second.transitionOutFrames).toBe(60);
  });
});

describe("preview offsets mirror the export filter", () => {
  it("fades and slides the entering clip into place", () => {
    expect(transitionInOffset("fade", 0).veil).toBe(1);
    expect(transitionInOffset("fade", 1).veil).toBe(0);
    expect(transitionInOffset("slide-right", 0).translateX).toBe(-100);
    expect(transitionInOffset("slide-right", 1).translateX).toBe(0);
    expect(transitionInOffset("slide-left", 0).translateX).toBe(100);
    expect(transitionInOffset("slide-down", 0).translateY).toBe(-100);
    expect(transitionInOffset("slide-up", 0).translateY).toBe(100);
    expect(transitionInOffset("cut", 0)).toEqual({ veil: 0, translateX: 0, translateY: 0 });
  });

  it("moves the leaving clip along the same axis", () => {
    expect(transitionOutOffset("fade", 1).veil).toBe(1);
    expect(transitionOutOffset("slide-right", 1).translateX).toBe(100);
    expect(transitionOutOffset("slide-left", 1).translateX).toBe(-100);
    expect(transitionOutOffset("slide-up", 1).translateY).toBe(-100);
    expect(transitionOutOffset("cut", 1).translateY).toBe(0);
  });

  it("builds pad/crop chains only for slide types", () => {
    expect(slideFilterChain("in", "fade", 0.4, 5, 1920, 1080)).toEqual([]);
    expect(slideFilterChain("in", "cut", 0.4, 5, 1920, 1080)).toEqual([]);

    const right = slideFilterChain("in", "slide-right", 0.4, 5, 1920, 1080);
    expect(right[0]).toBe("pad=3840:1080:0:0:black");
    expect(right[1]).toContain("crop=1920:1080:x='1920*(1-min(t/0.400\\,1))'");

    const leftOut = slideFilterChain("out", "slide-left", 0.5, 4, 1920, 1080);
    expect(leftOut[0]).toBe("pad=3840:1080:0:0:black");
    expect(leftOut[1]).toContain("min(max((t-3.500)/0.500\\,0)\\,1)");

    const up = slideFilterChain("in", "slide-up", 0.4, 5, 1080, 1920);
    expect(up[0]).toBe("pad=1080:3840:0:1920:black");
    expect(up[1]).toContain("y='1920*min(t/0.400\\,1)'");
  });
});

describe("transition persistence", () => {
  it("migrates both edges and drops cuts/unknown types", () => {
    const migrated = migrateStudioProject({
      id: "legacy5",
      title: "Legacy 5",
      shots: [
        {
          id: "a",
          shotNumber: 1,
          visualPrompt: "A",
          durationSeconds: 5,
          transitionIn: { type: "slide-left", durationSeconds: 9 },
          transitionOut: { type: "fade", durationSeconds: 0.5 },
        },
        {
          id: "b",
          shotNumber: 2,
          visualPrompt: "B",
          durationSeconds: 4,
          transitionOut: { type: "cut", durationSeconds: 1 },
        },
      ],
    });

    expect(migrated.shots[0].transitionIn).toEqual({ type: "slide-left", durationSeconds: 2 });
    expect(migrated.shots[0].transitionOut).toEqual({ type: "fade", durationSeconds: 0.5 });
    expect(migrated.shots[1].transitionOut).toBeUndefined();
  });
});
