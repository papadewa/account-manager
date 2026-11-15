import { describe, it, expect } from "vitest";
import { compileProjectToWorkflow } from "../desktop/electron/services/workflow/projectWorkflowCompiler";
import { workflowValidator } from "../desktop/electron/services/workflow/workflowValidator";
import { defaultCanvasEdges } from "../desktop/src/studio/canvasGraph";
import { analyzeCanvasExecution } from "../shared/canvasExecution";

describe("Canvas provider wiring and workflow compilation", () => {
  it("skips provider cards when compiling the executable workflow", () => {
    const project: any = {
      id: "proj_provider_compile",
      title: "Provider compile",
      shots: [
        { id: "s1", shotNumber: 1, visualPrompt: "first shot", durationSeconds: 4 },
        { id: "s2", shotNumber: 2, visualPrompt: "second shot", durationSeconds: 4 },
      ],
      soundtrack: { prompt: "ambient score", genreOrMood: "Ambient" },
      exportSettings: { resolution: "1080p", fps: 30, format: "mp4" },
      canvasLayout: { version: 1, positions: {}, edges: [] },
    };
    project.canvasLayout.edges = defaultCanvasEdges(project);

    const workflow = compileProjectToWorkflow(project);
    expect(workflow.nodes.some((node) => node.id === "node-flow-browser")).toBe(false);
    expect(workflow.nodes.some((node) => node.id === "node-music-browser")).toBe(false);
    expect(workflow.edges.some((edge) => edge.targetNodeId === "node-flow-browser")).toBe(false);
    expect(workflowValidator.validate(workflow).valid).toBe(true);
  });

  it("never emits dangling DAG edges from provider or stale canvas cards", () => {
    const project: any = {
      id: "proj_stale_canvas",
      title: "Stale canvas",
      shots: [
        { id: "shot_a", shotNumber: 1, visualPrompt: "first shot", durationSeconds: 4 },
        { id: "shot_b", shotNumber: 2, visualPrompt: "second shot", durationSeconds: 4 },
      ],
      soundtrack: { prompt: "ambient score", genreOrMood: "Ambient" },
      exportSettings: { resolution: "1080p", fps: 30, format: "mp4" },
      canvasLayout: {
        version: 1,
        positions: {},
        edges: [
          { id: "edge-shot-shot_a->shot-shot_b", source: "shot-shot_a", target: "shot-shot_b", sourceHandle: "shot-out", targetHandle: "shot-in" },
          { id: "edge-shot-shot_b->node-flow-browser", source: "shot-shot_b", target: "node-flow-browser", sourceHandle: "shot-out", targetHandle: "flow-in" },
          { id: "edge-shot-shot_a->node-flow-browser", source: "shot-shot_a", target: "node-flow-browser", sourceHandle: "shot-out", targetHandle: "flow-in" },
          { id: "edge-node-soundtrack->node-music-browser", source: "node-soundtrack", target: "node-music-browser", sourceHandle: "audio-out", targetHandle: "music-in" },
          // A stale UI-only card from an older canvas version must be ignored,
          // not turned into an edge with a missing workflow node.
          { id: "edge-preview-node->node-script", source: "node-preview", target: "node-script" },
        ],
      },
    };

    const workflow = compileProjectToWorkflow(project);
    const nodeIds = new Set(workflow.nodes.map((node) => node.id));
    const dangling = workflow.edges.filter(
      (edge) => !nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId)
    );

    expect(dangling).toEqual([]);
    expect(workflow.edges.some((edge) => edge.targetNodeId === "node-flow-browser")).toBe(false);
    expect(workflow.edges.some((edge) => edge.targetNodeId === "node-music-browser")).toBe(false);
    expect(workflowValidator.validate(workflow).valid).toBe(true);
    expect(analyzeCanvasExecution(project)).toMatchObject({
      legacy: false,
      flowConnected: true,
      musicConnected: true,
      queuedShotIds: ["shot_a", "shot_b"],
      errors: [],
    });
  });
});