import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { describe, it, expect } from "vitest";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager.js";
import { workflowExecutionService } from "../desktop/electron/services/workflow/workflowExecutionService.js";
import { defaultCanvasEdges, shotNodeId, flowBrowserNodeId } from "../desktop/src/studio/canvasGraph.js";
import { validateVideoFile } from "../desktop/electron/services/mediaValidator.js";
import { buildMultitrackTimeline } from "../desktop/electron/services/studioTimelineBuilder.js";
import { buildComposition, evaluateComposition } from "../desktop/src/studio/composition.js";
import { migrateStudioProject } from "../desktop/src/studio/types.js";

function makeClip(filePath: string, color: string) {
  execFileSync(
    "ffmpeg",
    [
      "-f", "lavfi", "-i", `color=c=${color}:s=320x180:d=1`,
      "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
      "-t", "1", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-y", filePath,
    ],
    { stdio: "ignore", windowsHide: true }
  );
}

function makeOverlay(filePath: string) {
  execFileSync(
    "ffmpeg",
    [
      "-f", "lavfi", "-i", "color=c=orange:s=64x64:d=1",
      "-frames:v", "1", "-y", filePath,
    ],
    { stdio: "ignore", windowsHide: true }
  );
}

describe("Studio editor/render parity after a skipped canvas shot", () => {
  it("keeps editor composition, preview and exported master on the same duration and overlays", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-parity-"));
    const clipA = path.join(dir, "a.mp4");
    const clipB = path.join(dir, "b.mp4");
    const overlayPng = path.join(dir, "overlay.png");
    makeClip(clipA, "black");
    makeClip(clipB, "navy");
    makeOverlay(overlayPng);

    const project: any = {
      schemaVersion: 2,
      id: `proj_parity_${Date.now()}`,
      title: "Parity Regression",
      revision: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      directorPreset: "cinematic",
      scriptPayload: "Three shots, one disconnected",
      characters: [],
      shots: [
        {
          id: "p1", shotNumber: 1, shotType: "Wide", characters: [],
          visualPrompt: "first", durationSeconds: 1, sourceDuration: 1,
          validatedDuration: 1, videoUrl: clipA, status: "completed",
        },
        {
          id: "p2", shotNumber: 2, shotType: "Medium", characters: [],
          visualPrompt: "second", durationSeconds: 1, sourceDuration: 1,
          validatedDuration: 1, videoUrl: clipB, status: "completed",
        },
        {
          // No footage and no provider wiring: it must be skipped everywhere.
          id: "p3", shotNumber: 3, shotType: "Close-up", characters: [],
          visualPrompt: "disconnected third", durationSeconds: 1,
          sourceDuration: 1, status: "idle",
        },
      ],
      soundtrack: { prompt: "", genreOrMood: "Ambient", durationSeconds: 10, volume: 0.35, status: "idle" },
      voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
      autoDuckingDb: -18,
      burnSubtitles: false,
      exportSettings: { format: "mp4", resolution: "720p", fps: 30, bitrateMbps: 4 },
      canvasNodes: [
        { id: "media_parity", kind: "image", label: "Logo referensi", mediaUrl: overlayPng },
      ],
      canvasLayout: { version: 2, positions: {}, edges: [] },
    };
    project.canvasLayout.edges = [
      ...defaultCanvasEdges(project).filter(
        (edge: any) => !(edge.source === shotNodeId("p3") && edge.target === flowBrowserNodeId())
      ),
      { id: "edge-media-parity", source: "media_parity", target: shotNodeId("p2") },
    ];
    studioProjectManager.saveProject(project);

    const execution = await workflowExecutionService.startExecution({
      project,
      accountId: "account_test",
      profileId: "profile_test",
    });

    expect(execution.status).toBe("completed");
    expect(execution.masterVideoPath).toBeTruthy();
    expect(fs.existsSync(execution.masterVideoPath!)).toBe(true);

    // The editor receives exactly what the backend persisted.
    const saved = migrateStudioProject(studioProjectManager.getProject(project.id)!);
    const skipped = saved.shots.find((shot) => shot.id === "p3")!;
    expect(skipped.excludedFromRender).toBe(true);
    expect(saved.shots.filter((shot) => !shot.excludedFromRender)).toHaveLength(2);

    // Canvas overlays are no longer render-time only: V2 in the editor has them.
    const canvasOverlay = (saved.overlays || []).find(
      (overlay) => overlay.id === "ov-canvas-p2-media_parity"
    );
    expect(canvasOverlay).toBeTruthy();
    expect(canvasOverlay.startTime).toBeCloseTo(1, 2);
    expect(canvasOverlay.duration).toBeCloseTo(1, 2);

    // Editor/preview/export all consume this canonical composition.
    const composition = buildComposition(saved, { fps: 30 });
    expect(composition.durationSeconds).toBeCloseTo(2, 2);
    const v1Visuals = composition.visuals.filter((clip) => clip.trackId === "v1");
    expect(v1Visuals.map((clip) => clip.shotId)).toEqual(["p1", "p2"]);
    expect(v1Visuals.every((clip) => clip.durationFrames === 30)).toBe(true);

    const overlayVisual = composition.visuals.find(
      (clip) => clip.trackId === "v2" && clip.id === "ov-canvas-p2-media_parity"
    );
    expect(overlayVisual).toBeTruthy();
    expect(overlayVisual.startFrame / composition.fps).toBeCloseTo(1, 2);
    expect(overlayVisual.durationFrames / composition.fps).toBeCloseTo(1, 2);

    // The timeline used by the exporter must agree with the editor composition.
    const timeline = buildMultitrackTimeline(saved as any).timeline;
    expect(timeline.totalDurationSeconds).toBeCloseTo(composition.durationSeconds, 2);
    const v1Clips = timeline.tracks.find((track) => track.id === "v1")!.clips;
    expect(v1Clips.map((clip) => clip.shotId)).toEqual(["p1", "p2"]);
    for (const clip of v1Clips) {
      expect(clip.duration).toBeCloseTo(1, 2);
    }
    const timelineOverlay = timeline.tracks
      .find((track) => track.id === "v2")!
      .clips.find((clip) => clip.id === "ov-canvas-p2-media_parity")!;
    expect(timelineOverlay.startTime).toBeCloseTo(overlayVisual.startFrame / composition.fps, 2);
    expect(timelineOverlay.duration).toBeCloseTo(overlayVisual.durationFrames / composition.fps, 2);

    // Preview samples match: shot 1 before the overlay window, then shot 2 with
    // the canvas overlay exactly at 1.0–2.0s (the composition never runs longer).
    const atStart = evaluateComposition(composition, 0.5);
    expect(atStart.visuals.some((clip) => clip.shotId === "p1")).toBe(true);
    expect(atStart.visuals.some((clip) => clip.shotId === "p2")).toBe(false);
    expect(atStart.visuals.some((clip) => clip.id === "ov-canvas-p2-media_parity")).toBe(false);
    const atMiddle = evaluateComposition(composition, 1.5);
    expect(atMiddle.visuals.some((clip) => clip.shotId === "p2")).toBe(true);
    expect(atMiddle.visuals.some((clip) => clip.id === "ov-canvas-p2-media_parity")).toBe(true);

    // The real exported master has the same duration, proving the disconnected
    // shot was skipped by the canvas gate but not by the editor/preview.
    const master = await validateVideoFile(execution.masterVideoPath!);
    expect(master.isValid).toBe(true);
    expect(master.duration).toBeCloseTo(composition.durationSeconds, 0);
    expect(master.duration).toBeLessThan(2.5);

    fs.rmSync(dir, { recursive: true, force: true });
  }, 120000);

  it("keeps a BGM tail that deliberately extends past the video", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-bgm-tail-"));
    const clip = path.join(dir, "clip.mp4");
    const bgm = path.join(dir, "bgm.mp3");
    makeClip(clip, "black");
    execFileSync(
      "ffmpeg",
      ["-f", "lavfi", "-i", "sine=frequency=330:duration=2", "-c:a", "libmp3lame", "-y", bgm],
      { stdio: "ignore", windowsHide: true }
    );

    const project: any = {
      schemaVersion: 2,
      id: `proj_bgm_tail_${Date.now()}`,
      title: "BGM Tail",
      revision: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      directorPreset: "cinematic",
      scriptPayload: "One second of picture, two seconds of music",
      characters: [],
      shots: [
        {
          id: "b1", shotNumber: 1, shotType: "Wide", characters: [],
          visualPrompt: "first", durationSeconds: 1, sourceDuration: 1,
          validatedDuration: 1, videoUrl: clip, status: "completed",
        },
      ],
      soundtrack: {
        prompt: "Ambient tail",
        genreOrMood: "Ambient",
        durationSeconds: 2,
        duration: 2,
        audioUrl: bgm,
        status: "completed",
        updatedAt: Date.now(),
        volume: 0.5,
      },
      voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
      autoDuckingDb: 0,
      burnSubtitles: false,
      exportSettings: { format: "mp4", resolution: "720p", fps: 30, bitrateMbps: 4 },
      canvasNodes: [],
      canvasLayout: { version: 2, positions: {}, edges: [] },
    };
    // A version 2 layout is authoritative, so the fixture needs the default
    // Shot → Google Flow wiring to be executable at all.
    project.canvasLayout.edges = defaultCanvasEdges(project);
    studioProjectManager.saveProject(project);

    const execution = await workflowExecutionService.startExecution({
      project,
      accountId: "account_test",
      profileId: "profile_test",
    });
    expect(execution.status).toBe("completed");

    const saved = migrateStudioProject(studioProjectManager.getProject(project.id)!);
    const composition = buildComposition(saved, { fps: 30 });
    expect(composition.durationSeconds).toBeCloseTo(2, 2);
    expect(composition.audios.filter((audio) => audio.trackId === "a3")).toHaveLength(1);

    const master = await validateVideoFile(execution.masterVideoPath!);
    expect(master.isValid).toBe(true);
    expect(master.duration).toBeCloseTo(composition.durationSeconds, 1);

    fs.rmSync(dir, { recursive: true, force: true });
  }, 120000);
});
