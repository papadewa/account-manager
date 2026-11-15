import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { describe, it, expect } from "vitest";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager.js";
import { workflowExecutionService } from "../desktop/electron/services/workflow/workflowExecutionService.js";
import { defaultCanvasEdges } from "../desktop/src/studio/canvasGraph.js";
import { validateVideoFile } from "../desktop/electron/services/mediaValidator.js";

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

describe("Workflow engine end-to-end without external provider", () => {
  it("reuses validated footage, composes the timeline, and renders a validated master", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-workflow-e2e-"));
    const clipA = path.join(dir, "a.mp4");
    const clipB = path.join(dir, "b.mp4");
    makeClip(clipA, "black");
    makeClip(clipB, "navy");

    const project: any = {
      schemaVersion: 2,
      id: `proj_e2e_${Date.now()}`,
      title: "Workflow E2E",
      revision: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      directorPreset: "cinematic",
      scriptPayload: "Two shots",
      characters: [],
      shots: [
        { id: "e2e_1", shotNumber: 1, shotType: "Wide", characters: [], visualPrompt: "first", durationSeconds: 1, sourceDuration: 1, validatedDuration: 1, videoUrl: clipA, status: "completed" },
        { id: "e2e_2", shotNumber: 2, shotType: "Medium", characters: [], visualPrompt: "second", durationSeconds: 1, sourceDuration: 1, validatedDuration: 1, videoUrl: clipB, status: "completed" },
      ],
      soundtrack: { prompt: "", genreOrMood: "Ambient", durationSeconds: 10, volume: 0.35, status: "idle" },
      voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
      autoDuckingDb: -18,
      burnSubtitles: false,
      exportSettings: { format: "mp4", resolution: "720p", fps: 30, bitrateMbps: 4 },
      canvasLayout: { version: 1, positions: {}, edges: [] },
    };
    project.canvasLayout.edges = defaultCanvasEdges(project);
    studioProjectManager.saveProject(project);

    const execution = await workflowExecutionService.startExecution({
      project,
      accountId: "account_test",
      profileId: "profile_test",
    });

    expect(execution.status).toBe("completed");
    expect(execution.masterVideoPath).toBeTruthy();
    expect(fs.existsSync(execution.masterVideoPath!)).toBe(true);
    const master = await validateVideoFile(execution.masterVideoPath!);
    expect(master.isValid).toBe(true);

    const saved = studioProjectManager.getProject(project.id)!;
    expect(saved.renderState?.status).toBe("completed");
    expect(saved.renderState?.masterVideoPath).toBe(execution.masterVideoPath);
    expect(saved.timeline?.tracks.find((track) => track.id === "v1")?.clips).toHaveLength(2);
    expect(execution.nodes.filter((node) => node.status === "completed").length).toBeGreaterThan(0);

    fs.rmSync(dir, { recursive: true, force: true });
  }, 120000);
});