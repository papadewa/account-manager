import { describe, it, expect, beforeEach } from "vitest";
import { WorkflowValidator } from "../desktop/electron/services/workflow/workflowValidator.js";
import { WorkflowEngine } from "../desktop/electron/services/workflow/workflowEngine.js";
import { compileProjectToWorkflow } from "../desktop/electron/services/workflow/projectWorkflowCompiler.js";
import { WorkflowDefinition } from "../desktop/electron/services/workflow/workflowTypes.js";

describe("Phase 15D — Real Canvas Workflow Execution Engine Suite", () => {
  let validator: WorkflowValidator;
  let engine: WorkflowEngine;

  beforeEach(() => {
    validator = new WorkflowValidator();
    engine = new WorkflowEngine();
  });

  // 1. Cycle detection (Circular Dependency)
  it("1. Circular dependency rejection: Menolak siklus dependensi (A -> B -> C -> A)", () => {
    const cycleWorkflow: WorkflowDefinition = {
      id: "wf_cycle",
      schemaVersion: 1,
      projectId: "proj_c",
      title: "Cycle Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        { id: "nodeA", kind: "script", title: "A", inputs: [], outputs: [{ id: "out", name: "out", dataType: "text" }], config: {} },
        { id: "nodeB", kind: "custom", title: "B", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "out", name: "out", dataType: "text" }], config: {} },
        { id: "nodeC", kind: "custom", title: "C", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "out", name: "out", dataType: "text" }], config: {} },
      ],
      edges: [
        { id: "e1", sourceNodeId: "nodeA", sourcePortId: "out", targetNodeId: "nodeB", targetPortId: "in" },
        { id: "e2", sourceNodeId: "nodeB", sourcePortId: "out", targetNodeId: "nodeC", targetPortId: "in" },
        { id: "e3", sourceNodeId: "nodeC", sourcePortId: "out", targetNodeId: "nodeA", targetPortId: "in" }, // Cycle!
      ],
    };

    const res = validator.validate(cycleWorkflow);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "CIRCULAR_DEPENDENCY")).toBe(true);
  });

  // 2. Missing node rejection
  it("2. Missing node rejection: Menolak edge yang merujuk pada node yang tidak ada", () => {
    const badWorkflow: WorkflowDefinition = {
      id: "wf_missing",
      schemaVersion: 1,
      projectId: "proj_m",
      title: "Missing Node Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        { id: "node1", kind: "script", title: "Node 1", inputs: [], outputs: [{ id: "out", name: "out", dataType: "text" }], config: {} },
      ],
      edges: [
        { id: "e_bad", sourceNodeId: "node1", sourcePortId: "out", targetNodeId: "ghost_node", targetPortId: "in" },
      ],
    };

    const res = validator.validate(badWorkflow);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "MISSING_NODE")).toBe(true);
  });

  // 3. Port type mismatch rejection
  it("3. Port type mismatch: Menolak penyambungan tipe port audio ke port flow_video", () => {
    const mismatchWorkflow: WorkflowDefinition = {
      id: "wf_mismatch",
      schemaVersion: 1,
      projectId: "proj_mis",
      title: "Mismatch Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        { id: "n_music", kind: "musicfx", title: "Music", inputs: [], outputs: [{ id: "audio_out", name: "out", dataType: "audio" }], config: {} },
        { id: "n_video", kind: "google_flow_video", title: "Video", inputs: [{ id: "video_in", name: "in", dataType: "flow_video", required: true }], outputs: [], config: { prompt: "Test" } },
      ],
      edges: [
        { id: "e_mismatch", sourceNodeId: "n_music", sourcePortId: "audio_out", targetNodeId: "n_video", targetPortId: "video_in" },
      ],
    };

    const res = validator.validate(mismatchWorkflow);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "PORT_TYPE_MISMATCH")).toBe(true);
  });

  // 4. Missing required input validation
  it("4. Missing required input: Menolak node yang memiliki input port required yang tidak tersambung", () => {
    const missingInputWorkflow: WorkflowDefinition = {
      id: "wf_req",
      schemaVersion: 1,
      projectId: "proj_req",
      title: "Required Input Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        {
          id: "n_export",
          kind: "ffmpeg_export",
          title: "Export",
          inputs: [{ id: "timeline_in", name: "Timeline", dataType: "timeline", required: true }],
          outputs: [],
          config: {},
        },
      ],
      edges: [],
    };

    const res = validator.validate(missingInputWorkflow);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "MISSING_REQUIRED_INPUT")).toBe(true);
  });

  // 5. Deterministic topological sorting & stages
  it("5. Topological execution plan: Membangun tahapan eksekusi paralel dan berurutan secara deterministik", () => {
    const validWorkflow: WorkflowDefinition = {
      id: "wf_dag",
      schemaVersion: 1,
      projectId: "proj_dag",
      title: "DAG Execution Plan Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        { id: "script", kind: "script", title: "Script", inputs: [], outputs: [{ id: "out", name: "out", dataType: "text" }], config: { prompt: "Hello" } },
        { id: "shot1", kind: "google_flow_video", title: "Shot 1", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "out", name: "out", dataType: "flow_video" }], config: { prompt: "P1" } },
        { id: "shot2", kind: "google_flow_video", title: "Shot 2", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "out", name: "out", dataType: "flow_video" }], config: { prompt: "P2" } },
        { id: "music", kind: "musicfx", title: "Music", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "out", name: "out", dataType: "audio" }], config: { prompt: "Beats" } },
        { id: "comp", kind: "timeline_composition", title: "Composition", inputs: [{ id: "v1", name: "v1", dataType: "flow_video" }, { id: "v2", name: "v2", dataType: "flow_video" }, { id: "m", name: "m", dataType: "audio" }], outputs: [{ id: "out", name: "out", dataType: "timeline" }], config: {} },
      ],
      edges: [
        { id: "e1", sourceNodeId: "script", sourcePortId: "out", targetNodeId: "shot1", targetPortId: "in" },
        { id: "e2", sourceNodeId: "script", sourcePortId: "out", targetNodeId: "shot2", targetPortId: "in" },
        { id: "e3", sourceNodeId: "script", sourcePortId: "out", targetNodeId: "music", targetPortId: "in" },
        { id: "e4", sourceNodeId: "shot1", sourcePortId: "out", targetNodeId: "comp", targetPortId: "v1" },
        { id: "e5", sourceNodeId: "shot2", sourcePortId: "out", targetNodeId: "comp", targetPortId: "v2" },
        { id: "e6", sourceNodeId: "music", sourcePortId: "out", targetNodeId: "comp", targetPortId: "m" },
      ],
    };

    const plan = engine.buildExecutionPlan(validWorkflow);
    expect(plan.stages.length).toBe(3);
    // Stage 0: Root node
    expect(plan.stages[0]).toEqual(["script"]);
    // Stage 1: Independent parallel branches
    expect(plan.stages[1].sort()).toEqual(["music", "shot1", "shot2"].sort());
    // Stage 2: Final composition join
    expect(plan.stages[2]).toEqual(["comp"]);
  });

  // 6. Concurrency & Parallel Execution
  it("6. Parallel execution: Menjalankan branch independen secara bersamaan dan mengagregasi hasilnya", async () => {
    const validWorkflow: WorkflowDefinition = {
      id: "wf_parallel",
      schemaVersion: 1,
      projectId: "proj_par",
      title: "Parallel Execution",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        { id: "root", kind: "script", title: "Root", inputs: [], outputs: [{ id: "text", name: "text", dataType: "text" }], config: { prompt: "Idea" } },
        { id: "taskA", kind: "custom", title: "Task A", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "resA", name: "out", dataType: "any" }], config: {} },
        { id: "taskB", kind: "custom", title: "Task B", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "resB", name: "out", dataType: "any" }], config: {} },
      ],
      edges: [
        { id: "eA", sourceNodeId: "root", sourcePortId: "text", targetNodeId: "taskA", targetPortId: "in" },
        { id: "eB", sourceNodeId: "root", sourcePortId: "text", targetNodeId: "taskB", targetPortId: "in" },
      ],
    };

    const startTimes: Record<string, number> = {};
    engine.registerHandler("custom", async (node, inputs) => {
      startTimes[node.id] = Date.now();
      await new Promise((r) => setTimeout(r, 20));
      return { outputs: { result: `done_${node.id}` } };
    });

    const execution = await engine.executeWorkflow(validWorkflow, {
      projectId: "proj_par",
      accountProfileId: "acc_par",
      accountId: "acc_par",
    });

    expect(execution.status).toBe("COMPLETED");
    expect(execution.nodeExecutions.get("taskA")?.status).toBe("COMPLETED");
    expect(execution.nodeExecutions.get("taskB")?.status).toBe("COMPLETED");
    // Both started in the same parallel stage within a few ms
    expect(Math.abs(startTimes["taskA"] - startTimes["taskB"])).toBeLessThan(15);
  });

  // 7. Failure propagation
  it("7. Failure propagation: Jika node hulu gagal, node hilir otomatis dilewati (SKIPPED_DUE_TO_UPSTREAM_FAILURE)", async () => {
    const failWorkflow: WorkflowDefinition = {
      id: "wf_fail",
      schemaVersion: 1,
      projectId: "proj_f",
      title: "Failure Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [
        { id: "root", kind: "script", title: "Root", inputs: [], outputs: [{ id: "out", name: "out", dataType: "text" }], config: {} },
        { id: "brokenNode", kind: "custom", title: "Broken Node", inputs: [{ id: "in", name: "in", dataType: "text" }], outputs: [{ id: "out", name: "out", dataType: "any" }], config: {} },
        { id: "downstream", kind: "custom", title: "Downstream Node", inputs: [{ id: "in", name: "in", dataType: "any" }], outputs: [], config: {} },
      ],
      edges: [
        { id: "e1", sourceNodeId: "root", sourcePortId: "out", targetNodeId: "brokenNode", targetPortId: "in" },
        { id: "e2", sourceNodeId: "brokenNode", sourcePortId: "out", targetNodeId: "downstream", targetPortId: "in" },
      ],
    };

    engine.registerHandler("custom", async (node) => {
      if (node.id === "brokenNode") {
        throw new Error("Provider render failure");
      }
      return { outputs: {} };
    });

    const execution = await engine.executeWorkflow(failWorkflow, {
      projectId: "proj_f",
      accountProfileId: "acc_f",
      accountId: "acc_f",
    });

    expect(execution.status).toBe("FAILED");
    expect(execution.nodeExecutions.get("brokenNode")?.status).toBe("FAILED");
    expect(execution.nodeExecutions.get("downstream")?.status).toBe("SKIPPED_DUE_TO_UPSTREAM_FAILURE");
  });

  // 8. Project to workflow compilation
  it("8. StudioProject compilation: Mengompilasi project shot, soundtrack, dan export menjadi workflow terstruktur", () => {
    const sampleProject: any = {
      id: "proj_sample_01",
      title: "Viral TikTok Tech Hook",
      scriptPayload: "A futuristic AI smartphone transforms on screen",
      aspectRatio: "9:16",
      shots: [
        { id: "s1", shotNumber: 1, visualPrompt: "Close-up glowing screen", durationSeconds: 4 },
        { id: "s2", shotNumber: 2, visualPrompt: "Wide neon cyberpunk background", durationSeconds: 5 },
      ],
      soundtrack: {
        prompt: "Phonk bass energetic drop",
        genreOrMood: "Phonk / Electronic",
        durationSeconds: 15,
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
      },
      exportSettings: {
        resolution: "1080p",
        fps: 30,
        format: "mp4",
      },
    };

    const compiled = compileProjectToWorkflow(sampleProject);
    expect(compiled.nodes.length).toBe(7); // script + 2 shots + music + voiceover + comp + export
    expect(compiled.edges.length).toBe(9); // script->s1, script->s2, script->music, script->vo, s1->comp, s2->comp, music->comp, vo->comp, comp->export

    const validation = validator.validate(compiled);
    expect(validation.valid).toBe(true);
    expect(validation.errors.length).toBe(0);
  });
});
