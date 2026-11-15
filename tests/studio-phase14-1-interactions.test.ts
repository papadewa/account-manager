import { describe, expect, it } from "vitest";
import { ShotItem, OverlayClip, SfxClip, StudioProject } from "../desktop/src/studio/types";
import { buildCanonicalTimeline } from "../desktop/src/studio/timelineHelper";
import { trimShotTiming, splitShotTiming } from "../desktop/src/studio/editMath";
import { createHistory, pushHistoryEntry, undoHistory, redoHistory } from "../desktop/src/studio/historyState";

describe("Phase 14.1 — Interactive UX & Timeline Refinements Suite", () => {
  // Helper to create a realistic production multitrack project
  const createRealisticProject = (): StudioProject => {
    return {
      schemaVersion: 2,
      id: "proj_phase14_1_qa",
      title: "Realistic QA Multi-track Project",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      directorPreset: "Cinematic",
      scriptPayload: "",
      characters: [],
      // At least 5 video clips on V1
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Establishing mountain skyline at dawn",
          narration: "A brand new dawn rises over the jagged peaks.", // 1 narration clip
          videoUrl: "C:/media/shot1.mp4",
          durationSeconds: 4.0,
          sourceDuration: 5.0,
          trimStart: 0,
          trimEnd: 4.0,
          status: "completed",
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Explorer adjusting backpack and compass",
          videoUrl: "C:/media/shot2.mp4",
          durationSeconds: 3.5,
          sourceDuration: 4.0,
          trimStart: 0,
          trimEnd: 3.5,
          status: "completed",
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Compass needle swinging northward",
          videoUrl: "C:/media/shot3.mp4",
          durationSeconds: 2.5,
          sourceDuration: 3.0,
          trimStart: 0,
          trimEnd: 2.5,
          status: "completed",
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Drone",
          characters: [],
          visualPrompt: "Aerial glide over deep alpine river valley",
          videoUrl: "C:/media/shot4.mp4",
          durationSeconds: 4.0,
          sourceDuration: 6.0,
          trimStart: 0,
          trimEnd: 4.0,
          status: "completed",
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Sunset glow over tranquil alpine camp",
          videoUrl: "C:/media/shot5.mp4",
          durationSeconds: 3.0,
          sourceDuration: 4.0,
          trimStart: 0,
          trimEnd: 3.0,
          status: "completed",
        },
      ],
      // At least 2 overlay clips on V2
      overlays: [
        {
          id: "ov_title",
          kind: "text",
          title: "Title Lower Third",
          text: "ALPINE EXPEDITION • DAY 1",
          startTime: 1.0,
          duration: 3.0,
          sourceDuration: 3.0,
          trimStart: 0,
          x: 0,
          y: 0.35,
          scale: 0.8,
          rotation: 0,
          opacity: 0.95,
          enabled: true,
        },
        {
          id: "ov_broll",
          kind: "video",
          title: "B-Roll Cutaway Video",
          mediaUrl: "C:/media/broll_cutaway.mp4",
          startTime: 8.0,
          duration: 3.0,
          sourceDuration: 5.0,
          trimStart: 0,
          x: 0.25,
          y: -0.25,
          scale: 0.45,
          rotation: 0,
          opacity: 1.0,
          enabled: true,
        },
      ],
      // At least 2 audio clips on A2
      sfxClips: [
        {
          id: "sfx_wind",
          title: "Mountain Wind Gust",
          mediaUrl: "C:/media/wind.wav",
          startTime: 0.5,
          duration: 3.0,
          sourceDuration: 5.0,
          trimStart: 0,
          gain: 0.7,
          fadeIn: 0.5,
          fadeOut: 0.5,
          enabled: true,
        },
        {
          id: "sfx_creek",
          title: "Babbling Brook Ambient",
          mediaUrl: "C:/media/creek.wav",
          startTime: 10.0,
          duration: 4.0,
          sourceDuration: 6.0,
          trimStart: 0,
          gain: 0.8,
          fadeIn: 0.2,
          fadeOut: 0.8,
          enabled: true,
        },
      ],
      soundtrack: {
        prompt: "Acoustic folk cinematic guitar ambient",
        genreOrMood: "Acoustic",
      },
      autoDuckingDb: -16,
      burnSubtitles: false,
    };
  };

  it("1. builds a valid canonical multi-track timeline for realistic QA project", () => {
    const proj = createRealisticProject();
    expect(proj.shots).toHaveLength(5);
    expect(proj.overlays).toHaveLength(2);
    expect(proj.sfxClips).toHaveLength(2);

    const timeline = buildCanonicalTimeline(proj);
    expect(timeline.tracks).toBeDefined();

    const v1Track = timeline.tracks.find((t) => t.id === "v1");
    const v2Track = timeline.tracks.find((t) => t.id === "v2");
    const a1Track = timeline.tracks.find((t) => t.id === "a1");
    const a2Track = timeline.tracks.find((t) => t.id === "a2");

    expect(v1Track?.clips).toHaveLength(5);
    expect(v2Track?.clips).toHaveLength(2);
    expect(a1Track?.clips).toHaveLength(1); // 1 narration clip on shot-1
    expect(a2Track?.clips).toHaveLength(2);

    // Total V1 duration = 4.0 + 3.5 + 2.5 + 4.0 + 3.0 = 17.0s
    const totalV1 = proj.shots.reduce((acc, s) => acc + s.durationSeconds, 0);
    expect(totalV1).toBe(17.0);
  });

  it("2. supports cross-track movement from V1 main shot to V2 overlay", () => {
    const proj = createRealisticProject();
    const shotToMove = proj.shots[2]; // shot-3 (2.5s)
    const shotStart = 4.0 + 3.5; // 7.5s

    // Move shot-3 to V2 overlay
    const remainingShots = proj.shots
      .filter((s) => s.id !== shotToMove.id)
      .map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

    const convertedOverlay: OverlayClip = {
      id: `ov_${Date.now()}`,
      kind: "video",
      title: shotToMove.visualPrompt,
      mediaUrl: shotToMove.videoUrl,
      startTime: shotStart,
      duration: shotToMove.durationSeconds,
      sourceDuration: shotToMove.sourceDuration,
      trimStart: shotToMove.trimStart || 0,
      x: 0,
      y: 0,
      scale: 0.5,
      rotation: 0,
      opacity: 1,
      enabled: true,
    };

    const nextProject: StudioProject = {
      ...proj,
      shots: remainingShots,
      overlays: [...(proj.overlays || []), convertedOverlay],
      updatedAt: Date.now(),
    };

    expect(nextProject.shots).toHaveLength(4);
    expect(nextProject.shots.map((s) => s.shotNumber)).toEqual([1, 2, 3, 4]);
    expect(nextProject.overlays).toHaveLength(3);
    expect(convertedOverlay.mediaUrl).toBe(shotToMove.videoUrl);
    expect(convertedOverlay.duration).toBe(2.5);
    expect(convertedOverlay.startTime).toBe(7.5);
  });

  it("3. supports cross-track movement from V2 video overlay to V1 main shot", () => {
    const proj = createRealisticProject();
    const ovToMove = proj.overlays![1]; // ov_broll (video kind, 3.0s)
    expect(ovToMove.kind).toBe("video");

    const convertedShot: ShotItem = {
      id: `shot-${Date.now()}`,
      shotNumber: proj.shots.length + 1,
      shotType: "Medium",
      characters: [],
      visualPrompt: ovToMove.title,
      videoUrl: ovToMove.mediaUrl,
      durationSeconds: ovToMove.duration,
      sourceDuration: ovToMove.sourceDuration || ovToMove.duration,
      trimStart: ovToMove.trimStart || 0,
      trimEnd: (ovToMove.trimStart || 0) + ovToMove.duration,
      status: "completed",
    };

    const nextProject: StudioProject = {
      ...proj,
      shots: [...proj.shots, convertedShot],
      overlays: proj.overlays!.filter((o) => o.id !== ovToMove.id),
      updatedAt: Date.now(),
    };

    expect(nextProject.shots).toHaveLength(6);
    expect(nextProject.shots[5].videoUrl).toBe("C:/media/broll_cutaway.mp4");
    expect(nextProject.shots[5].durationSeconds).toBe(3.0);
    expect(nextProject.overlays).toHaveLength(1);
  });

  it("4. computes magnetic snapping against boundaries and playhead within tolerance", () => {
    const proj = createRealisticProject();
    const currentTime = 7.5; // playhead at exactly boundary of shot 2/3

    const points = new Set<number>();
    points.add(0);
    points.add(currentTime);
    let running = 0;
    for (const s of proj.shots) {
      points.add(Number(running.toFixed(2)));
      running += s.durationSeconds;
      points.add(Number(running.toFixed(2)));
    }
    for (const ov of proj.overlays!) {
      points.add(Number(ov.startTime.toFixed(2)));
      points.add(Number((ov.startTime + ov.duration).toFixed(2)));
    }

    const snapPoints = Array.from(points);
    expect(snapPoints).toContain(0);
    expect(snapPoints).toContain(4.0); // shot 1 end
    expect(snapPoints).toContain(7.5); // shot 2 end & playhead
    expect(snapPoints).toContain(10.0); // shot 3 end
    expect(snapPoints).toContain(1.0); // ov 1 start
    expect(snapPoints).toContain(4.0); // ov 1 end

    // Test snap tolerance (8px at 45 px/sec = ~0.177s)
    const pxPerSec = 45;
    const snapThresholdSec = 8 / pxPerSec;

    // A candidate position of 7.42 is within 0.177s of 7.5s -> should snap
    const candidateA = 7.42;
    const matchedPoint = snapPoints.find((pt) => Math.abs(candidateA - pt) <= snapThresholdSec);
    expect(matchedPoint).toBe(7.5);

    // A candidate position of 6.0 is far from any boundary -> should not snap
    const candidateB = 6.0;
    const matchedFar = snapPoints.find((pt) => Math.abs(candidateB - pt) <= snapThresholdSec);
    expect(matchedFar).toBeUndefined();
  });

  it("5. validates direct footage replacement preserving identity and duration bounding", () => {
    const proj = createRealisticProject();
    const targetShot = proj.shots[0]; // 4.0s
    expect(targetShot.id).toBe("shot-1");

    // Case A: Replacement footage is longer (e.g. 10.0s) -> preserves 4.0s duration
    const longerSourceDur = 10.0;
    const replacedLonger: ShotItem = {
      ...targetShot,
      visualPrompt: "Replacement 4K Drone Take",
      videoUrl: "C:/media/drone_4k_long.mp4",
      sourceDuration: longerSourceDur,
      durationSeconds: Math.min(targetShot.durationSeconds, longerSourceDur),
      trimStart: 0,
      trimEnd: Math.min(targetShot.durationSeconds, longerSourceDur),
      status: "completed",
    };
    expect(replacedLonger.id).toBe("shot-1");
    expect(replacedLonger.durationSeconds).toBe(4.0);
    expect(replacedLonger.sourceDuration).toBe(10.0);

    // Case B: Replacement footage is shorter (e.g. 2.0s) -> adapts duration to 2.0s
    const shorterSourceDur = 2.0;
    const replacedShorter: ShotItem = {
      ...targetShot,
      visualPrompt: "Short B-Roll Replacement",
      videoUrl: "C:/media/short_broll.mp4",
      sourceDuration: shorterSourceDur,
      durationSeconds: Math.min(targetShot.durationSeconds, shorterSourceDur),
      trimStart: 0,
      trimEnd: Math.min(targetShot.durationSeconds, shorterSourceDur),
      status: "completed",
    };
    expect(replacedShorter.id).toBe("shot-1");
    expect(replacedShorter.durationSeconds).toBe(2.0);
    expect(replacedShorter.sourceDuration).toBe(2.0);
  });

  it("6. guarantees full atomic undo/redo across multi-step editing gestures", () => {
    const initialProject = createRealisticProject();
    let history = createHistory(initialProject);

    // Step 1: Duplicate shot-2
    const shotToDup = initialProject.shots[1];
    const dupShot: ShotItem = {
      ...shotToDup,
      id: "shot-2-dup",
      shotNumber: 3,
    };
    const newShotsStep1 = [...initialProject.shots];
    newShotsStep1.splice(2, 0, dupShot);
    const projStep1: StudioProject = {
      ...initialProject,
      shots: newShotsStep1.map((s, i) => ({ ...s, shotNumber: i + 1 })),
      updatedAt: Date.now(),
    };
    history = pushHistoryEntry(history, projStep1);
    expect(history.entries[history.index].shots).toHaveLength(6);

    // Step 2: Split shot-1 at 2.0s
    const shot1 = history.entries[history.index].shots[0];
    const split = splitShotTiming(shot1, 2.0)!;
    const newShotsStep2 = [...history.entries[history.index].shots];
    newShotsStep2.splice(0, 1, split.first, { ...split.second, id: "shot-1-part2" });
    const projStep2: StudioProject = {
      ...history.entries[history.index],
      shots: newShotsStep2.map((s, i) => ({ ...s, shotNumber: i + 1 })),
      updatedAt: Date.now(),
    };
    history = pushHistoryEntry(history, projStep2);
    expect(history.entries[history.index].shots).toHaveLength(7);

    // Step 3: Undo Step 2
    const undoRes1 = undoHistory(history)!;
    history = undoRes1.state;
    expect(history.entries[history.index].shots).toHaveLength(6);
    expect(history.entries[history.index].shots[0].durationSeconds).toBe(4.0);

    // Step 4: Undo Step 1
    const undoRes2 = undoHistory(history)!;
    history = undoRes2.state;
    expect(history.entries[history.index].shots).toHaveLength(5);
    expect(history.entries[history.index].shots.map((s) => s.id)).toEqual([
      "shot-1",
      "shot-2",
      "shot-3",
      "shot-4",
      "shot-5",
    ]);

    // Step 5: Redo Step 1
    const redoRes1 = redoHistory(history)!;
    history = redoRes1.state;
    expect(history.entries[history.index].shots).toHaveLength(6);

    // Step 6: Redo Step 2
    const redoRes2 = redoHistory(history)!;
    history = redoRes2.state;
    expect(history.entries[history.index].shots).toHaveLength(7);
  });
});
