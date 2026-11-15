import fs from "fs";
import os from "os";
import path from "path";
import { describe, it, expect, beforeEach } from "vitest";
import { WorkflowEngine } from "../desktop/electron/services/workflow/workflowEngine.js";
import { ExecutionStore } from "../desktop/electron/services/workflow/executionStore.js";
import { buildExecutionContract } from "../desktop/electron/services/workflow/executionContract.js";
import type { WorkflowDefinition } from "../desktop/electron/services/workflow/workflowTypes.js";
import { defaultCanvasEdges } from "../desktop/src/studio/canvasGraph";

function makeProject(id = "proj_exec_a") {
  const project: any = {
    id,
    title: `Project ${id}`,
    revision: 3,
    aspectRatio: "16:9",
    scriptPayload: "A short cinematic scene",
    shots: [
      { id: "a1", shotNumber: 1, visualPrompt: "first", durationSeconds: 4 },
      { id: "a2", shotNumber: 2, visualPrompt: "second", durationSeconds: 4 },
    ],
    characters: [],
    soundtrack: { prompt: "ambient", genreOrMood: "Ambient", durationSeconds: 10 },
    voiceover: { voiceName: "id-ID-ArdiNeural" },
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 12 },
    canvasLayout: { version: 1, positions: {}, edges: [] },
  };
  project.canvasLayout.edges = defaultCanvasEdges(project);
  return project;
}

describe("Workflow execution contract and persistence", () => {
  it("builds one canonical node map with canvas identities and dependencies", () => {
    const contract = buildExecutionContract({
      project: makeProject(),
      accountId: "acc_1",
      executionId: "exec_1",
      now: 1000,
    });
    expect(contract.execution.projectId).toBe("proj_exec_a");
    expect(contract.execution.projectRevision).toBe(3);
    expect(contract.execution.nodes.every((node) => node.status === "queued")).toBe(true);
    expect(contract.execution.nodes.find((node) => node.nodeId === "node-shot-a1")?.canvasNodeId).toBe("shot-a1");
    expect(contract.execution.nodes.find((node) => node.kind === "musicfx")?.canvasNodeId).toBe("node-music-browser");
    expect(contract.execution.nodes.find((node) => node.kind === "ffmpeg_export")?.dependsOn).toContain("node-timeline-composition");
    expect(contract.workflow.edges.some((edge) => edge.targetNodeId === "node-flow-browser")).toBe(false);
  });

  it("excludes shots that are not connected to the Flow queue", () => {
    const project = makeProject("proj_disconnected");
    project.canvasLayout = { ...project.canvasLayout, version: 2 };
    project.canvasLayout.edges = project.canvasLayout.edges.filter(
      (edge: any) => !(edge.source === "shot-a2" && edge.target === "node-flow-browser")
    );
    const contract = buildExecutionContract({
      project,
      accountId: "acc_1",
      executionId: "exec_disconnected",
    });
    expect(contract.queuedShotIds).toEqual(["a1"]);
    expect(contract.workflow.nodes.some((node) => node.id === "node-shot-a2")).toBe(false);
  });

  it("keeps execution state project-scoped and recovers interrupted runs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "execution-store-"));
    const file = path.join(dir, "executions.json");
    const store = new ExecutionStore(file);
    const base = buildExecutionContract({
      project: makeProject("proj_a"),
      accountId: "acc_1",
      executionId: "exec_a",
      now: 1,
    }).execution;
    store.create({ ...base, status: "running" });
    store.create({
      ...base,
      executionId: "exec_b",
      projectId: "proj_b",
      status: "completed",
    });

    expect(store.listByProject("proj_a")).toHaveLength(1);
    expect(store.getActiveForProject("proj_a")?.executionId).toBe("exec_a");
    expect(store.getActiveForProject("proj_b")).toBeUndefined();

    const recovered = store.reconcileAfterRestart();
    expect(recovered).toHaveLength(1);
    expect(store.get("exec_a")?.status).toBe("failed");
    expect(store.get("exec_a")?.recovery?.resumable).toBe(true);

    const reopened = new ExecutionStore(file);
    expect(reopened.get("exec_a")?.projectId).toBe("proj_a");
    expect(reopened.get("exec_b")?.status).toBe("completed");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Workflow dependency scheduling", () => {
  it("continues independent branches when one branch fails and blocks only downstream", async () => {
    const workflow: WorkflowDefinition = {
      id: "wf_branching",
      schemaVersion: 1,
      projectId: "proj_branch",
      title: "branching",
      createdAt: 1,
      updatedAt: 1,
      nodes: [
        { id: "root", kind: "script", title: "root", inputs: [], outputs: [{ id: "out", name: "out", dataType: "any" }], config: {} },
        { id: "left", kind: "custom", title: "left", inputs: [{ id: "in", name: "in", dataType: "any" }], outputs: [{ id: "out", name: "out", dataType: "any" }], config: {} },
        { id: "right", kind: "custom", title: "right", inputs: [{ id: "in", name: "in", dataType: "any" }], outputs: [{ id: "out", name: "out", dataType: "any" }], config: {} },
        { id: "downstream", kind: "custom", title: "downstream", inputs: [{ id: "in", name: "in", dataType: "any" }], outputs: [{ id: "out", name: "out", dataType: "any" }], config: {} },
      ],
      edges: [
        { id: "e1", sourceNodeId: "root", sourcePortId: "out", targetNodeId: "left", targetPortId: "in" },
        { id: "e2", sourceNodeId: "root", sourcePortId: "out", targetNodeId: "right", targetPortId: "in" },
        { id: "e3", sourceNodeId: "left", sourcePortId: "out", targetNodeId: "downstream", targetPortId: "in" },
      ],
    };
    const engine = new WorkflowEngine();
    const completed: string[] = [];
    const result = await engine.executeWorkflow(workflow, {
      projectId: "proj_branch",
      accountProfileId: "p",
      accountId: "a",
      resolveHandler: (kind) => async (node) => {
        if (node.id === "left") throw new Error("left failed");
        completed.push(node.id);
        return { outputs: { out: node.id } };
      },
    });

    expect(result.nodeExecutions.get("right")?.status).toBe("COMPLETED");
    expect(result.nodeExecutions.get("left")?.status).toBe("FAILED");
    expect(result.nodeExecutions.get("downstream")?.status).toBe("SKIPPED_DUE_TO_UPSTREAM_FAILURE");
    expect(completed).toContain("right");
    expect(result.status).toBe("FAILED");
  });
});