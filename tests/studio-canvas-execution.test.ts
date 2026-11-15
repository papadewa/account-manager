import { describe, it, expect } from "vitest";
import { analyzeCanvasExecution } from "../shared/canvasExecution";
import { defaultCanvasEdges, shotNodeId, flowBrowserNodeId, soundtrackNodeId, musicBrowserNodeId } from "../desktop/src/studio/canvasGraph";

function project(shots: Array<{ id: string; shotNumber: number }>, withSoundtrack = true): any {
  const p: any = {
    id: "proj_canvas_exec",
    shots: shots.map((s) => ({ ...s, visualPrompt: `prompt ${s.id}` })),
    characters: [],
    soundtrack: withSoundtrack ? { prompt: "cinematic score" } : { prompt: "" },
    canvasLayout: { version: 1, positions: {}, edges: [] },
  };
  p.canvasLayout.edges = defaultCanvasEdges(p);
  return p;
}

describe("Canvas execution planning", () => {
  it("queues only connected shots in shot-number order", () => {
    const p = project([{ id: "s2", shotNumber: 2 }, { id: "s1", shotNumber: 1 }]);
    const plan = analyzeCanvasExecution(p);
    expect(plan.errors).toEqual([]);
    expect(plan.queuedShotIds).toEqual(["s1", "s2"]);
    expect(plan.flowConnected).toBe(true);
    expect(plan.musicConnected).toBe(true);
  });

  it("skips a shot disconnected from the Google Flow node without failing the run", () => {
    const p = project([{ id: "s1", shotNumber: 1 }, { id: "s2", shotNumber: 2 }]);
    p.canvasLayout = { ...p.canvasLayout, version: 2 };
    p.canvasLayout.edges = p.canvasLayout.edges.filter(
      (edge: any) => !(edge.source === shotNodeId("s2") && edge.target === flowBrowserNodeId())
    );
    const plan = analyzeCanvasExecution(p);
    expect(plan.legacy).toBe(false);
    expect(plan.queuedShotIds).toEqual(["s1"]);
    expect(plan.disconnectedShotIds).toEqual(["s2"]);
    expect(plan.errors).toEqual([]);
    expect(plan.warnings.some((warning) => warning.includes("dilewati"))).toBe(true);
  });

  it("skips music when the soundtrack is disconnected from Flow Music", () => {
    const p = project([{ id: "s1", shotNumber: 1 }]);
    p.canvasLayout = { ...p.canvasLayout, version: 2 };
    p.canvasLayout.edges = p.canvasLayout.edges.filter(
      (edge: any) => !(edge.source === soundtrackNodeId() && edge.target === musicBrowserNodeId())
    );
    const plan = analyzeCanvasExecution(p);
    expect(plan.musicConnected).toBe(false);
    expect(plan.errors).toEqual([]);
    expect(plan.warnings.some((warning) => warning.includes("Flow Music"))).toBe(true);
  });

  it("fails when a version 2 layout has no shot connected to Google Flow", () => {
    const p = project([{ id: "s1", shotNumber: 1 }]);
    p.canvasLayout = { ...p.canvasLayout, version: 2, edges: [] };
    // A truly empty edge array still falls back to legacy defaults.
    const legacyPlan = analyzeCanvasExecution(p);
    expect(legacyPlan.legacy).toBe(true);

    p.canvasLayout.edges = [
      { id: "edge-char", source: "char-a", target: shotNodeId("s1") },
    ];
    const plan = analyzeCanvasExecution(p);
    expect(plan.legacy).toBe(false);
    expect(plan.flowConnected).toBe(false);
    expect(plan.queuedShotIds).toEqual([]);
    expect(plan.errors.length).toBeGreaterThan(0);
  });

  it("keeps legacy projects runnable when no canvas edges exist", () => {
    const p: any = {
      id: "proj_legacy",
      shots: [{ id: "s1", shotNumber: 1, visualPrompt: "legacy" }],
      soundtrack: { prompt: "legacy score" },
    };
    const plan = analyzeCanvasExecution(p);
    expect(plan.legacy).toBe(true);
    expect(plan.errors).toEqual([]);
    expect(plan.queuedShotIds).toEqual(["s1"]);
  });
});