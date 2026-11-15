import { describe, expect, it } from "vitest";
import type { ShotItem, StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import {
  addShotEdgeRecords,
  buildCanvasLayout,
  defaultCanvasEdges,
  defaultCanvasPositions,
  normalizeCanvasEdges,
  removeShotEdgeRecords,
  resolveCanvasEdges,
  resolveCanvasPositions,
  shotNodeId,
  soundtrackNodeId,
} from "../desktop/src/studio/canvasGraph";
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistoryEntry,
  redoHistory,
  undoHistory,
} from "../desktop/src/studio/historyState";
import {
  hydrateTracks,
  isTrackLocked,
  persistSingleTrackState,
  toggleTrack,
} from "../desktop/src/studio/trackState";
import {
  duplicateShotForVideoOnly,
  splitShotTiming,
} from "../desktop/src/studio/editMath";
import { buildComposition } from "../desktop/src/studio/composition";
import { buildCanonicalTimeline } from "../desktop/src/studio/timelineHelper";

function shot(id: string, n: number, extra: Partial<ShotItem> = {}): ShotItem {
  return {
    id,
    shotNumber: n,
    shotType: "Wide",
    characters: [],
    visualPrompt: `Shot ${n}`,
    narration: "",
    durationSeconds: 4,
    trimStart: 0,
    trimEnd: 4,
    sourceDuration: 4,
    status: "idle",
    ...extra,
  };
}

function project(shots = [shot("a", 1), shot("b", 2)]): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_phase11",
    title: "Phase 11 Test",
    createdAt: 1,
    updatedAt: 1,
    aspectRatio: "16:9",
    directorPreset: "Cinematic",
    scriptPayload: "",
    characters: [{ id: "@hero", name: "Hero" }],
    shots,
    soundtrack: {
      prompt: "test",
      genreOrMood: "test",
      durationSeconds: 15,
      volume: 0.8,
      status: "idle",
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
    autoDuckingDb: -18,
    burnSubtitles: true,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
  };
}

describe("CAN-10-02/03/04 — Canvas graph persistence", () => {
  it("leaves a free slot for a new shot instead of placing it on the soundtrack", () => {
    const p = project();
    const positions = defaultCanvasPositions(p);
    const lastShotX = positions[shotNodeId("b")].x;
    const soundtrackX = positions[soundtrackNodeId()].x;
    expect(soundtrackX).toBeGreaterThan(lastShotX);
    expect(soundtrackX - lastShotX).toBeGreaterThanOrEqual(340);
  });

  it("builds a layout that survives serialization and reopen", () => {
    const p = project();
    const positions = defaultCanvasPositions(p);
    positions[shotNodeId("a")] = { x: 467.231, y: 197.231 };
    const edges = defaultCanvasEdges(p);
    edges.push({
      id: "custom-edge",
      source: "char-@hero",
      target: shotNodeId("b"),
      sourceHandle: "char-out",
      targetHandle: "shot-in",
    });

    const layout = buildCanvasLayout(
      p,
      Object.entries(positions).map(([id, position]) => ({ id, position })),
      edges
    );
    const reopened = migrateStudioProject({ ...p, canvasLayout: layout });

    expect(reopened.canvasLayout?.positions[shotNodeId("a")]).toEqual({
      x: 467,
      y: 197,
    });
    expect(resolveCanvasEdges(reopened, reopened.canvasLayout).some((e) => e.id === "custom-edge")).toBe(true);
  });

  it("adds the predecessor and soundtrack edges for a new shot", () => {
    const base = project();
    const newShot = shot("c", 3);
    const next = { ...base, shots: [...base.shots, newShot] };
    const edges = addShotEdgeRecords(next, defaultCanvasEdges(base), "c");

    expect(
      edges.some((e) => e.source === shotNodeId("b") && e.target === shotNodeId("c"))
    ).toBe(true);
    expect(
      edges.some((e) => e.source === shotNodeId("c") && e.target === soundtrackNodeId())
    ).toBe(true);
    expect(
      edges.some((e) => e.source === shotNodeId("b") && e.target === soundtrackNodeId())
    ).toBe(false);
  });

  it("repairs the sequence after deleting a middle shot", () => {
    const base = project([shot("a", 1), shot("b", 2), shot("c", 3)]);
    const remaining = { ...base, shots: [shot("a", 1), shot("c", 3)] };
    const edges = removeShotEdgeRecords(remaining, defaultCanvasEdges(base), "b");

    expect(edges.some((e) => e.source === shotNodeId("a") && e.target === shotNodeId("c"))).toBe(true);
    expect(edges.some((e) => e.source === shotNodeId("c") && e.target === soundtrackNodeId())).toBe(true);
    expect(edges.some((e) => e.source === shotNodeId("b") || e.target === shotNodeId("b"))).toBe(false);
  });

  it("drops edges pointing at removed nodes and deduplicates routes", () => {
    const p = project();
    const edges = normalizeCanvasEdges(p, [
      ...defaultCanvasEdges(p),
      ...defaultCanvasEdges(p),
      { id: "dead", source: "shot-gone", target: shotNodeId("a") },
    ]);
    expect(edges.length).toBe(defaultCanvasEdges(p).length);
    expect(edges.some((e) => e.source === "shot-gone")).toBe(false);
  });

  it("keeps saved positions over defaults but supplies defaults for new nodes", () => {
    const p = project();
    p.canvasLayout = {
      version: 1,
      positions: { [shotNodeId("a")]: { x: 900, y: 300 } },
      edges: [],
    };
    const positions = resolveCanvasPositions(p, p.canvasLayout);
    expect(positions[shotNodeId("a")]).toEqual({ x: 900, y: 300 });
    expect(positions[shotNodeId("b")]).toBeDefined();
    expect(positions[soundtrackNodeId()]).toBeDefined();
  });
});

describe("EDT-10-01 — atomic history", () => {
  it("keeps entries and index synchronized under rapid pushes", () => {
    const p = project();
    let state = createHistory(p);
    for (let i = 0; i < 100; i++) {
      state = pushHistoryEntry(state, { ...p, title: `Edit ${i}` });
    }
    expect(state.entries.length).toBe(101);
    expect(state.index).toBe(100);
    expect(state.entries[state.index].title).toBe("Edit 99");
  });

  it("undoes and redoes complete snapshots without ever yielding undefined", () => {
    const p = project();
    let state = createHistory(p);
    state = pushHistoryEntry(state, { ...p, title: "Trim 1" });
    state = pushHistoryEntry(state, { ...p, title: "Trim 2" });

    for (let i = 0; i < 10; i++) {
      const result = undoHistory(state);
      if (!result) break;
      state = result.state;
      expect(result.project.id).toBe(p.id);
      expect(result.project.title).toBeTruthy();
    }
    expect(state.index).toBe(0);
    expect(canUndo(state)).toBe(false);
    expect(canRedo(state)).toBe(true);

    const redo = redoHistory(state);
    expect(redo?.project.title).toBe("Trim 1");
  });

  it("rejects invalid project snapshots instead of poisoning history", () => {
    const state = createHistory(project());
    const next = pushHistoryEntry(state, { id: "" } as StudioProject);
    expect(next).toEqual(state);
  });
});

describe("EDT-10-02/03 — track state", () => {
  it("hydrates mute and lock from project.trackStates", () => {
    const p = project();
    p.trackStates = { a2: { muted: true }, v1: { locked: true } };
    const tracks = hydrateTracks(p);
    expect(tracks.find((t) => t.id === "a2")?.isMuted).toBe(true);
    expect(isTrackLocked(tracks, "v1")).toBe(true);
    expect(isTrackLocked(tracks, "a2")).toBe(false);
  });

  it("writes only the toggled track and includes lock", () => {
    const p = project();
    p.trackStates = { a2: { muted: true, visible: true, solo: false, locked: false } };
    let tracks = hydrateTracks(p);
    tracks = toggleTrack(tracks, "v1", "isLocked");
    const v1 = tracks.find((t) => t.id === "v1")!;

    const next = persistSingleTrackState(p, v1);
    expect(next.a2).toEqual({ muted: true, visible: true, solo: false, locked: false });
    expect(next.v1).toEqual({ muted: false, visible: true, solo: false, locked: true });
  });
});

describe("EDT-10-04 — narration split continuity", () => {
  it("continues the second half from the source offset instead of restarting", () => {
    const voiced = shot("voiced", 1, {
      durationSeconds: 6,
      trimStart: 0,
      trimEnd: 6,
      sourceDuration: 6,
      narration: "Narasi uji.",
      ttsAudioPath: "C:/tmp/voice.mp3",
      ttsDuration: 6,
      ttsTrimStart: 0,
    });
    const split = splitShotTiming(voiced, 3.1);
    expect(split).not.toBeNull();
    expect(split!.second.ttsTrimStart).toBeCloseTo(3.1, 3);
    const second = { ...split!.second, id: "voiced-part-2" };

    const p = project([split!.first, second]);
    const composition = buildComposition(p, { fps: 30 });
    const secondAudio = composition.audios.find(
      (a) => a.id === `clip_a1_${second.id}`
    );
    expect(secondAudio?.sourceInFrame).toBe(93);
  });

  it("does not replay audio that has already ended at the split point", () => {
    const voiced = shot("short-voice", 1, {
      durationSeconds: 6,
      narration: "Narasi pendek.",
      ttsAudioPath: "C:/tmp/short.mp3",
      ttsDuration: 2,
      ttsTrimStart: 0,
    });
    const split = splitShotTiming(voiced, 3.1);
    expect(split).not.toBeNull();
    expect(split!.second.ttsAudioPath).toBeUndefined();
  });

  it("duplicates video state without replaying the linked narration", () => {
    const voiced = shot("voiced", 1, {
      durationSeconds: 3.6,
      narration: "Narasi uji.",
      ttsAudioPath: "C:/tmp/voice.mp3",
      ttsDuration: 3,
      ttsTrimStart: 1.6,
      videoUrl: "C:/tmp/video.mp4",
      status: "completed",
    });
    const copied = {
      ...duplicateShotForVideoOnly(voiced),
      id: "voiced-copy",
      shotNumber: 2,
    };
    expect(copied.videoUrl).toBe("C:/tmp/video.mp4");
    expect(copied.narration).toBeUndefined();
    expect(copied.ttsAudioPath).toBeUndefined();
    expect(copied.ttsTrimStart).toBeUndefined();
    const a1 = buildComposition(project([voiced, copied])).audios.filter(
      (a) => a.trackId === "a1"
    );
    expect(a1).toHaveLength(1);
  });

  it("keeps timeline A1 and composition A1 source windows consistent", () => {
    const voiced = shot("voiced", 1, {
      durationSeconds: 6,
      narration: "Narasi uji.",
      ttsAudioPath: "C:/tmp/voice.mp3",
      ttsDuration: 6,
      ttsTrimStart: 3.1,
    });
    const p = project([voiced]);
    const timelineClip = buildCanonicalTimeline(p).tracks
      .find((t) => t.id === "a1")!
      .clips[0];
    const compositionClip = buildComposition(p, { fps: 30 }).audios.find(
      (a) => a.trackId === "a1"
    );
    expect(timelineClip.trimStart).toBeCloseTo(3.1, 3);
    expect(compositionClip?.sourceInFrame).toBe(93);
  });
});

describe("Schema compatibility", () => {
  it("migrates canvas layout, narration trim, and track lock without data loss", () => {
    const raw = {
      ...project(),
      canvasLayout: {
        version: 1,
        positions: { "shot-a": { x: 1, y: 2 } },
        edges: [{ id: "e1", source: "shot-a", target: "shot-b" }],
      },
      shots: [
        {
          ...shot("a", 1),
          ttsAudioPath: "voice.mp3",
          ttsDuration: 5,
          ttsTrimStart: 1.5,
        },
      ],
      trackStates: { v1: { locked: true, muted: true } },
    };
    const migrated = migrateStudioProject(raw);
    expect(migrated.canvasLayout?.positions["shot-a"]).toEqual({ x: 1, y: 2 });
    expect(migrated.shots[0].ttsTrimStart).toBe(1.5);
    expect(migrated.trackStates?.v1?.locked).toBe(true);
  });
});
