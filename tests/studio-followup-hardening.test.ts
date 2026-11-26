import { describe, expect, it } from "vitest";
import type { StudioProject } from "../desktop/src/studio/types";
import {
  createHistory,
  pushCoalescedHistoryEntry,
  pushHistoryEntry,
  undoHistory,
} from "../desktop/src/studio/historyState";
import { resolveBoundaryTransitions } from "../desktop/src/studio/transitions";
import { buildComposition } from "../desktop/src/studio/composition";
import { findMusicOverlaps, layoutMusicCueRows } from "../desktop/src/studio/musicLanes";
import { collectProjectMedia, summarizeMediaHealth } from "../desktop/src/studio/mediaHealth";
import { buildRenderContract, isRenderContractCurrent } from "../desktop/src/studio/renderContract";
import {
  normalizeV1Transform,
  v1TransformFilters,
  v1TransformGeometry,
} from "../desktop/src/studio/v1Transform";
import { NO_BGM_PROMPT_DIRECTION, SHOT_PROMPT_VERSION, withNoBgmDirection } from "../shared/shotPrompt";

function makeProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_followup",
    revision: 1,
    title: "Followup",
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
        videoUrl: "C:/media/one.mp4",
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
        videoUrl: "C:/media/two.mp4",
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
    timelineRevision: 4,
    ...overrides,
  };
}

describe("undo coalescing", () => {
  it("turns a slider stream into one history entry", () => {
    const project = makeProject();
    let state = createHistory(project);
    state = pushCoalescedHistoryEntry(state, { ...project, updatedAt: 2 }, "v1:x:s1", { now: 100 });
    state = pushCoalescedHistoryEntry(state, { ...project, updatedAt: 3 }, "v1:x:s1", { now: 200 });
    state = pushCoalescedHistoryEntry(state, { ...project, updatedAt: 4 }, "v1:x:s1", { now: 300 });
    expect(state.entries).toHaveLength(2);
    expect(state.entries[1].updatedAt).toBe(4);
    const undone = undoHistory(state);
    expect(undone?.project.updatedAt).toBe(1000);
  });

  it("separates different controls and discrete edits", () => {
    const project = makeProject();
    let state = createHistory(project);
    state = pushCoalescedHistoryEntry(state, { ...project, updatedAt: 2 }, "v1:x:s1", { now: 100 });
    state = pushCoalescedHistoryEntry(state, { ...project, updatedAt: 3 }, "v1:y:s1", { now: 150 });
    state = pushHistoryEntry(state, { ...project, updatedAt: 4 });
    expect(state.entries).toHaveLength(4);
  });
});

describe("single-owner transitions", () => {
  it("lets the incoming clip own the boundary", () => {
    const resolved = resolveBoundaryTransitions([
      { transitionIn: null, transitionOut: { type: "fade", durationSeconds: 0.5 } },
      { transitionIn: { type: "fade", durationSeconds: 0.8 }, transitionOut: null },
    ]);
    expect(resolved[0].out.type).toBe("cut");
    expect(resolved[0].outOwner).toBe("next");
    expect(resolved[1].in.type).toBe("fade");
    expect(resolved[1].in.durationSeconds).toBe(0.8);
  });

  it("keeps an outgoing transition when the next clip cuts", () => {
    const resolved = resolveBoundaryTransitions([
      { transitionIn: null, transitionOut: { type: "slide-left", durationSeconds: 0.4 } },
      { transitionIn: null, transitionOut: null },
    ]);
    expect(resolved[0].out.type).toBe("slide-left");
    expect(resolved[0].outOwner).toBe("self");
    expect(resolved[1].in.type).toBe("cut");
  });

  it("applies the rule inside the canonical composition", () => {
    const project = makeProject();
    project.shots[0].transitionOut = { type: "fade", durationSeconds: 0.5 };
    project.shots[1].transitionIn = { type: "fade", durationSeconds: 0.6 };
    const composition = buildComposition(project, { fps: 30 });
    const v1 = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1[0].transitionOutFrames).toBe(0);
    expect(v1[1].transitionInFrames).toBe(18);
  });
});

describe("music lane layout and crossfade", () => {
  it("stacks overlapping cues and reports the overlap", () => {
    const cues = [
      { id: "a", startTime: 0, duration: 4 },
      { id: "b", startTime: 3, duration: 3 },
      { id: "c", startTime: 10, duration: 2 },
    ];
    const layout = layoutMusicCueRows(cues);
    expect(layout.rowCount).toBe(2);
    expect(layout.rows.get("a")).toBe(0);
    expect(layout.rows.get("b")).toBe(1);
    expect(findMusicOverlaps(cues)).toEqual([{ earlierId: "a", laterId: "b", seconds: 1 }]);
  });

  it("fades the earlier cue out and the later cue in over their overlap", () => {
    const project = makeProject({
      musicCues: [
        {
          id: "cue_a",
          mood: "calm",
          prompt: "calm",
          startTime: 0,
          duration: 4,
          audioUrl: "C:/media/a.mp3",
          status: "completed",
        },
        {
          id: "cue_b",
          mood: "tense",
          prompt: "tense",
          startTime: 3,
          duration: 3,
          audioUrl: "C:/media/b.mp3",
          status: "completed",
        },
      ],
    });
    const composition = buildComposition(project, { fps: 30 });
    const bgm = composition.audios.filter((clip) => clip.kind === "bgm");
    expect(bgm).toHaveLength(2);
    expect(bgm[0].fadeOutSeconds).toBeCloseTo(1, 5);
    expect(bgm[1].fadeInSeconds).toBeCloseTo(1, 5);
  });
});

describe("media health and render contract", () => {
  it("collects unique project media and reports missing files", () => {
    const project = makeProject({
      sfxClips: [
        {
          id: "sfx1",
          title: "Door",
          mediaUrl: "C:/media/door.wav",
          startTime: 0,
          duration: 1,
          sourceDuration: 1,
          trimStart: 0,
          gain: 1,
          fadeIn: 0,
          fadeOut: 0,
          enabled: true,
        },
      ],
      overlays: [
        {
          id: "ov1",
          kind: "video",
          title: "Overlay",
          mediaUrl: "C:/media/one.mp4",
          startTime: 0,
          duration: 1,
          sourceDuration: 1,
          trimStart: 0,
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
        },
      ],
    });
    const refs = collectProjectMedia(project);
    expect(refs.map((ref) => ref.path).sort()).toEqual(
      ["C:/media/door.wav", "C:/media/one.mp4", "C:/media/two.mp4"].sort()
    );
    const report = summarizeMediaHealth(refs, {
      "C:/media/one.mp4": { exists: true, size: 10 },
      "C:/media/two.mp4": { exists: false },
    });
    expect(report.present).toHaveLength(1);
    expect(report.missing).toHaveLength(2);
  });

  it("keeps a contract stable across selection-only edits and invalidates media changes", () => {
    const project = makeProject();
    const contract = buildRenderContract(project);
    expect(contract.promptVersion).toBe(SHOT_PROMPT_VERSION);
    expect(isRenderContractCurrent(contract, { ...project, title: "Renamed" })).toBe(true);
    expect(
      isRenderContractCurrent(contract, {
        ...project,
        shots: project.shots.map((shot, index) =>
          index === 0 ? { ...shot, videoUrl: "C:/media/replaced.mp4" } : shot
        ),
      })
    ).toBe(false);
    expect(
      isRenderContractCurrent(contract, { ...project, timelineRevision: 5 })
    ).toBe(false);
  });
});

describe("V1 transform parity and prompt policy", () => {
  it("clamps and normalises exactly once", () => {
    expect(normalizeV1Transform({ x: 4, y: -4, scale: 9, opacity: 2 })).toEqual({
      x: 1,
      y: -1,
      scale: 2,
      rotation: 0,
      opacity: 1,
    });
  });

  it("builds an FFmpeg chain that matches the preview geometry", () => {
    const geometry = v1TransformGeometry({ x: 0.1, y: -0.05, scale: 0.5 }, 1920, 1080);
    expect(geometry.scaledWidth).toBe(960);
    expect(geometry.scaledHeight).toBe(540);
    expect(geometry.centerX).toBeCloseTo(1152, 5);
    expect(geometry.centerY).toBeCloseTo(486, 5);
    const filters = v1TransformFilters({ x: 0.1, y: -0.05, scale: 0.5 }, 1920, 1080);
    expect(filters).toContain("scale=960:540");
    // The pad canvas is 3x the output, so the window must sit at its centre
    // (5760x3240 -> 1920,1080); cropping at width/2 rendered a corner instead.
    expect(filters).toContain("crop=1920:1080:1920:1080");
    expect(v1TransformFilters(undefined, 1920, 1080)).toBe("");
  });

  it("keeps the anti-BGM direction idempotent", () => {
    const once = withNoBgmDirection("A shot");
    const twice = withNoBgmDirection(once);
    expect(once).toBe(twice);
    expect(once).toContain(NO_BGM_PROMPT_DIRECTION);
  });
});
