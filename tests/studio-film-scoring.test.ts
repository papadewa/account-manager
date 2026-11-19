import { describe, expect, it } from "vitest";
import type { StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import { buildCanonicalTimeline } from "../desktop/src/studio/timelineHelper";

function makeProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_scoring",
    revision: 1,
    title: "Scoring Project",
    createdAt: 1000,
    updatedAt: 1000,
    aspectRatio: "16:9",
    directorPreset: "Cinematic",
    scriptPayload: "",
    characters: [],
    shots: [
      { id: "s1", shotNumber: 1, shotType: "Wide", characters: [], visualPrompt: "A", durationSeconds: 4, sourceDuration: 4, trimStart: 0, trimEnd: 4, status: "completed" },
      { id: "s2", shotNumber: 2, shotType: "Medium", characters: [], visualPrompt: "B", durationSeconds: 3, sourceDuration: 3, trimStart: 0, trimEnd: 3, status: "completed" },
    ],
    soundtrack: {
      prompt: "Ambient",
      genreOrMood: "Ambient",
      durationSeconds: 7,
      volume: 0.35,
      status: "idle",
      audioUrl: "C:/media/bgm.mp3",
      updatedAt: 1000,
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

describe("Film scoring persistence & timeline", () => {
  it("migrates musicCues while preserving updatedAt (and soundtrack.updatedAt)", () => {
    const migrated = migrateStudioProject({
      id: "legacy_scoring",
      title: "Legacy Scoring",
      shots: [{ id: "a", shotNumber: 1, visualPrompt: "A", durationSeconds: 2 }],
      soundtrack: { prompt: "Ambient", genreOrMood: "Ambient", durationSeconds: 5, volume: 0.4, status: "completed", audioUrl: "C:/media/bgm.mp3", updatedAt: 12345 },
      musicCues: [
        { id: "cue1", mood: "tension", prompt: "tense", startTime: 0, duration: 2, audioUrl: "C:/media/cue1.mp3", status: "completed", updatedAt: 999 },
        { id: "cue2", mood: "calm", prompt: "calm", startTime: 2, duration: 3, status: "idle" },
      ],
    });

    expect(migrated.soundtrack.updatedAt).toBe(12345);
    expect(migrated.musicCues).toHaveLength(2);
    expect(migrated.musicCues![0].updatedAt).toBe(999);
    expect(migrated.musicCues![1].updatedAt).toBeUndefined();
  });

  it("builds one A3 clip per completed music cue (multi-cue) and no ghost strip", () => {
    const project = makeProject({
      musicCues: [
        { id: "cue_a", mood: "tension", prompt: "tense cue", startTime: 0, duration: 4, audioUrl: "C:/media/cue_a.mp3", status: "completed", updatedAt: 2000, volume: 0.4 },
        { id: "cue_b", mood: "calm", prompt: "calm cue", startTime: 4, duration: 3, audioUrl: "C:/media/cue_b.mp3", status: "completed", updatedAt: 2000, volume: 0.35 },
      ],
    });
    // cues newer than soundtrack → soundtrack inactive
    project.soundtrack = { ...project.soundtrack, updatedAt: 1000 };

    const timeline = buildCanonicalTimeline(project);
    const a3 = timeline.tracks.find((t) => t.id === "a3")!.clips;
    expect(a3).toHaveLength(2);
    expect(a3.map((c) => c.id)).toEqual(["clip_a3_cue_a", "clip_a3_cue_b"]);
    expect(a3.every((c) => Boolean(c.mediaUrl))).toBe(true);
    expect(a3.map((c) => c.mediaUrl)).toEqual(["C:/media/cue_a.mp3", "C:/media/cue_b.mp3"]);
  });

  it("emits no A3 clip when soundtrack has no audioUrl and there are no cues", () => {
    const project = makeProject({
      soundtrack: { ...makeProject().soundtrack, audioUrl: undefined },
      musicCues: undefined,
    });
    const timeline = buildCanonicalTimeline(project);
    const a3 = timeline.tracks.find((t) => t.id === "a3")!.clips;
    expect(a3).toHaveLength(0);
  });
});