import { describe, it, expect } from "vitest";
import {
  estimateExecutionCost,
  CREDIT_ESTIMATE_PER_GENERATION,
} from "../desktop/electron/services/workflow/executionCostEstimate.js";
import { flowBrowserNodeId, shotNodeId } from "../desktop/src/studio/canvasGraph";

function project(overrides: Record<string, any> = {}) {
  return {
    id: "proj_preflight",
    aspectRatio: "16:9",
    shots: [
      {
        id: "s1",
        shotNumber: 1,
        visualPrompt: "Wide shot pelabuhan",
        durationSeconds: 4,
      },
      {
        id: "s2",
        shotNumber: 2,
        visualPrompt: "Close-up karakter",
        durationSeconds: 6,
      },
    ],
    soundtrack: { prompt: "ambient drone", durationSeconds: 15 },
    voiceover: { voiceName: "id-ID-ArdiNeural" },
    ...overrides,
  };
}

describe("Auto-Pilot cost preflight", () => {
  it("counts every shot, the music cue and the voiceover for a legacy canvas", () => {
    const estimate = estimateExecutionCost(project());

    expect(estimate.videoShots).toBe(2);
    expect(estimate.reusedShots).toBe(0);
    expect(estimate.musicRuns).toBe(1);
    expect(estimate.voiceoverRuns).toBe(1);
    expect(estimate.totalProviderGenerations).toBe(4);
    expect(estimate.totalRequestedSeconds).toBe(10);
    expect(estimate.estimatedCredits).toBe(
      2 * CREDIT_ESTIMATE_PER_GENERATION.video + CREDIT_ESTIMATE_PER_GENERATION.music
    );
    expect(estimate.breakdown.some((line) => /2 shot/.test(line.label))).toBe(true);
  });

  it("does not count footage that Auto-Pilot will reuse and reuses a finished score", () => {
    const estimate = estimateExecutionCost(
      project({
        shots: [
          { id: "s1", shotNumber: 1, durationSeconds: 4 },
          { id: "s2", shotNumber: 2, durationSeconds: 6, videoUrl: "package.json" },
        ],
        musicCues: [{ status: "completed", audioUrl: "C:/audio/cue.mp3" }],
      })
    );

    expect(estimate.reusedShots).toBe(1);
    expect(estimate.videoShots).toBe(1);
    expect(estimate.musicRuns).toBe(0);
    expect(estimate.totalProviderGenerations).toBe(2);
    expect(estimate.estimatedCredits).toBe(CREDIT_ESTIMATE_PER_GENERATION.video);
  });

  it("skips a shot disconnected from the Flow provider on an explicit canvas", () => {
    const estimate = estimateExecutionCost(
      project({
        canvasLayout: {
          version: 2,
          positions: {},
          edges: [{ id: "e1", source: shotNodeId("s1"), target: flowBrowserNodeId() }],
        },
      })
    );

    expect(estimate.videoShots).toBe(1);
    expect(estimate.warnings.join(" ")).toMatch(/tidak tersambung/i);
  });
});
