import { describe, expect, it } from "vitest";
import type { StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import { buildComposition } from "../desktop/src/studio/composition";
import { crossfadeProgress, normalizeTransition } from "../desktop/src/studio/transitions";
import { buildCrossfadeStitchPlan } from "../desktop/src/studio/crossfade";

/**
 * Phase 6: crossfade/dissolve is a real overlap. The incoming clip starts early,
 * both clips stay fully visible, and the program gets shorter by the overlap.
 * The export stitch must consume exactly the same overlap.
 */

function makeProject(): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_crossfade",
    revision: 1,
    title: "Crossfade",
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
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
    autoDuckingDb: -18,
    burnSubtitles: false,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
    overlays: [],
    sfxClips: [],
  };
}

describe("crossfade overlap in the canonical composition", () => {
  it("starts the incoming clip early and shortens the program", () => {
    const project = makeProject();
    project.shots[1] = { ...project.shots[1], transitionIn: { type: "crossfade", durationSeconds: 0.5 } };

    const composition = buildComposition(project, { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1[0].startFrame).toBe(0);
    expect(v1[1].startFrame).toBe(105); // 120 - 15 overlapping frames
    expect(v1[1].transitionInFrames).toBe(15);
    expect(v1[1].transitionInType).toBe("crossfade");
    // Both clips are fully shown, the program loses exactly the overlap.
    expect(v1[0].durationFrames).toBe(120);
    expect(v1[1].durationFrames).toBe(90);
    expect(composition.durationFrames).toBe(195);
  });

  it("clamps the overlap to half of both neighbours", () => {
    const project = makeProject();
    project.shots[1] = { ...project.shots[1], transitionIn: { type: "crossfade", durationSeconds: 2 } };
    const composition = buildComposition(project, { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    // 3s incoming clip -> at most 1.5s, which is also less than half of 4s.
    expect(v1[1].transitionInFrames).toBe(45);
    expect(composition.durationFrames).toBe(165);
  });

  it("turns a first-clip crossfade into a fade-in instead of a no-op", () => {
    const project = makeProject();
    project.shots[0] = { ...project.shots[0], transitionIn: { type: "crossfade", durationSeconds: 0.8 } };
    const composition = buildComposition(project, { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1[0].startFrame).toBe(0);
    expect(v1[0].transitionInFrames).toBe(24);
    // Nothing to overlap with, so the program keeps its full length.
    expect(composition.durationFrames).toBe(210);
    expect(crossfadeProgress(v1[0], 0)).toBe(0);
    expect(crossfadeProgress(v1[0], 24)).toBe(1);
  });

  it("moves narration with its clip start", () => {
    const project = makeProject();
    project.shots[1] = {
      ...project.shots[1],
      narration: "Narasi dua",
      ttsAudioPath: "C:/media/voice2.mp3",
      ttsDuration: 3,
      ttsTrimStart: 0,
      transitionIn: { type: "crossfade", durationSeconds: 0.5 },
    };
    const composition = buildComposition(project, { fps: 30 });
    const voice2 = composition.audios.find((clip) => clip.id === "clip_a1_s2")!;
    expect(voice2.startFrame).toBe(105);
  });

  it("keeps the alpha ramp at both ends of the window", () => {
    const clip = { startFrame: 105, transitionInType: "crossfade" as const, transitionInFrames: 15 };
    expect(crossfadeProgress(clip, 105)).toBe(0);
    expect(crossfadeProgress(clip, 112)).toBeCloseTo(7 / 15, 5);
    expect(crossfadeProgress(clip, 120)).toBe(1);
    expect(crossfadeProgress({ ...clip, transitionInType: "fade" }, 106)).toBe(1);
  });

  it("accepts crossfade through normalization and migration", () => {
    expect(normalizeTransition({ type: "crossfade", durationSeconds: 0.6 })).toEqual({
      type: "crossfade",
      durationSeconds: 0.6,
    });
    const migrated = migrateStudioProject({
      id: "legacy6",
      title: "Legacy 6",
      shots: [
        { id: "a", shotNumber: 1, visualPrompt: "A", durationSeconds: 4 },
        {
          id: "b",
          shotNumber: 2,
          visualPrompt: "B",
          durationSeconds: 4,
          transitionIn: { type: "crossfade", durationSeconds: 0.7 },
        },
      ],
    });
    expect(migrated.shots[1].transitionIn).toEqual({ type: "crossfade", durationSeconds: 0.7 });
  });
});

describe("export stitch plan", () => {
  it("joins a crossfade boundary with xfade/acrossfade at the right offset", () => {
    const plan = buildCrossfadeStitchPlan(
      [
        { durationSeconds: 4 },
        { durationSeconds: 3, crossfadeSeconds: 0.5 },
      ],
      30
    );
    expect(plan.hasCrossfade).toBe(true);
    expect(plan.durationSeconds).toBeCloseTo(6.5, 5);
    expect(plan.videoLabel).toBe("v1");
    expect(plan.audioLabel).toBe("a1");
    expect(plan.parts.join(";")).toContain("xfade=transition=fade:duration=0.5:offset=3.5");
    expect(plan.parts.join(";")).toContain("acrossfade=d=0.5");
  });

  it("keeps hard cuts as a plain concat", () => {
    const plan = buildCrossfadeStitchPlan(
      [
        { durationSeconds: 2 },
        { durationSeconds: 3 },
      ],
      30
    );
    expect(plan.hasCrossfade).toBe(false);
    expect(plan.durationSeconds).toBe(5);
    expect(plan.parts.join(";")).toContain("concat=n=2:v=1:a=1");
  });

  it("mixes cut and crossfade boundaries in one chain", () => {
    const plan = buildCrossfadeStitchPlan(
      [
        { durationSeconds: 2 },
        { durationSeconds: 2 },
        { durationSeconds: 2, crossfadeSeconds: 0.4 },
      ],
      30
    );
    expect(plan.hasCrossfade).toBe(true);
    // First join concatenates, second crossfades: 2 + 2 + 2 - 0.4.
    expect(plan.durationSeconds).toBeCloseTo(5.6, 5);
    const graph = plan.parts.join(";");
    expect(graph).toContain("concat=n=2:v=1:a=1[v1][a1]");
    expect(graph).toContain("[v1]");
    expect(graph).toContain("offset=3.6");
  });

  it("never fades deeper than the clips allow", () => {
    const plan = buildCrossfadeStitchPlan(
      [
        { durationSeconds: 0.2 },
        { durationSeconds: 0.2, crossfadeSeconds: 5 },
      ],
      30
    );
    // Overlap capped just below the shorter clip so one frame survives.
    expect(plan.durationSeconds).toBeGreaterThan(0.2);
    expect(plan.durationSeconds).toBeLessThanOrEqual(0.4);
  });
});
