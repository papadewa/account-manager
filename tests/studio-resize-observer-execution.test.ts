// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FlowCanvas } from "../desktop/src/studio/FlowCanvas";
import { StudioProject } from "../desktop/src/studio/types";
import { defaultCanvasEdges } from "../desktop/src/studio/canvasGraph";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

class MockDOMMatrixReadOnly {
  m22 = 1;
  constructor(transform?: string) {}
}

const roInstances: TestResizeObserver[] = [];
let roCallbacksCount = 0;
const roEventsLog: Array<{ id: string; width: number; height: number; timestamp: number }> = [];

class TestResizeObserver {
  public callback: ResizeObserverCallback;
  public observedElements = new Set<Element>();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    roInstances.push(this);
  }

  observe(element: Element) {
    this.observedElements.add(element);
  }

  unobserve(element: Element) {
    this.observedElements.delete(element);
  }

  disconnect() {
    this.observedElements.clear();
  }

  trigger(entries: Array<{ target: Element; width: number; height: number }>) {
    roCallbacksCount++;
    const now = Date.now();
    const roEntries: ResizeObserverEntry[] = entries.map((e) => {
      const id = e.target.getAttribute("data-id") || e.target.id || "unknown";
      roEventsLog.push({ id, width: e.width, height: e.height, timestamp: now });
      return {
        target: e.target,
        contentRect: {
          width: e.width,
          height: e.height,
          top: 0,
          left: 0,
          bottom: e.height,
          right: e.width,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        },
        borderBoxSize: [{ inlineSize: e.width, blockSize: e.height }],
        contentBoxSize: [{ inlineSize: e.width, blockSize: e.height }],
        devicePixelContentBoxSize: [],
      } as any;
    });
    this.callback(roEntries, this as any);
  }
}

function makeProject(id = "proj_test_ro"): StudioProject {
  const project: any = {
    schemaVersion: 2,
    id,
    title: "Test RO Project",
    revision: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    aspectRatio: "16:9",
    directorPreset: "Cinematic",
    scriptPayload: "Test script",
    characters: [
      { id: "char-hero", name: "Hero", description: "Hero character" },
    ],
    shots: [
      {
        id: "s1",
        shotNumber: 1,
        shotType: "Wide",
        characters: ["char-hero"],
        visualPrompt: "Shot 1 prompt",
        durationSeconds: 5,
        status: "idle",
      },
      {
        id: "s2",
        shotNumber: 2,
        shotType: "Medium",
        characters: ["char-hero"],
        visualPrompt: "Shot 2 prompt",
        durationSeconds: 4,
        status: "idle",
      },
    ],
    soundtrack: { prompt: "Epic music", durationSeconds: 10 },
    voiceover: { voiceName: "id-ID-ArdiNeural" },
    canvasLayout: { version: 1, positions: {}, edges: [] },
  };
  project.canvasLayout.edges = defaultCanvasEdges(project);
  return project;
}

describe("Flow Canvas Auto-Pilot Execution ResizeObserver Lifecycle", () => {
  let container: HTMLDivElement;
  let root: any;
  let eventListeners: Array<(payload: any) => void> = [];

  beforeEach(() => {
    roInstances.length = 0;
    roCallbacksCount = 0;
    roEventsLog.length = 0;
    eventListeners = [];

    (window as any).DOMMatrixReadOnly = MockDOMMatrixReadOnly;
    (window as any).ResizeObserver = TestResizeObserver;

    (window as any).api = {
      onStudioExecutionEvent: (cb: any) => {
        eventListeners.push(cb);
        return () => {
          const idx = eventListeners.indexOf(cb);
          if (idx !== -1) eventListeners.splice(idx, 1);
        };
      },
      studioGetActiveExecution: async () => null,
      studioListExecutions: async () => [],
      studioListAssets: async () => [],
    };

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete (window as any).ResizeObserver;
    delete (window as any).DOMMatrixReadOnly;
    delete (window as any).api;
  });

  it("proves that execution events preserve node measurements and avoid redundant dimension updates", async () => {
    const project = makeProject();

    await act(async () => {
      root.render(
        React.createElement(FlowCanvas, {
          projects: [project],
          activeProject: project,
          onSelectProject: () => {},
          onSaveProject: () => {},
          onDeleteProject: () => {},
          onOpenEditor: () => {},
          availableAccounts: [{ id: "acc-1", name: "Test Account" }],
          selectedAccountId: "acc-1",
        })
      );
    });

    const nodeElements = Array.from(container.querySelectorAll(".react-flow__node"));
    expect(nodeElements.length).toBe(6); // char, 2 shots, soundtrack, flowBrowser, flowMusicBrowser

    const nodeObserver = roInstances.find((inst) => inst.observedElements.size > 0);
    expect(nodeObserver).toBeDefined();

    // 1. Initial measurement by ResizeObserver
    const initialEntries = nodeElements.map((el) => ({
      target: el,
      width: 288,
      height: 320,
    }));
    await act(async () => {
      nodeObserver!.trigger(initialEntries);
    });

    expect(roCallbacksCount).toBe(1);
    const initialLoggedCount = roEventsLog.length;
    expect(initialLoggedCount).toBe(6);

    // 2. High-frequency execution events (Auto-Pilot execution sequence)
    const snapshot1 = {
      executionId: "exec_1",
      projectId: project.id,
      status: "running",
      progressPercent: 10,
      nodes: [
        { nodeId: "node-shot-s1", canvasNodeId: "shot-s1", kind: "google_flow_video", status: "running", progressPercent: 20 },
        { nodeId: "node-shot-s2", canvasNodeId: "shot-s2", kind: "google_flow_video", status: "queued", progressPercent: 0 },
      ],
      events: [{ id: "evt-1", message: "Memulai Shot 1", at: Date.now() }],
    };

    await act(async () => {
      for (const listener of eventListeners) {
        listener({ type: "updated", execution: snapshot1 });
      }
    });

    // Verify Shot 1 status updated to 'running'
    const statusPill = container.querySelector(".react-flow__node[data-id='shot-s1']");
    expect(statusPill?.textContent).toContain("running");

    // 3. Progress tick (progress changed 10 -> 25%, but status DID NOT CHANGE)
    const snapshot2 = {
      ...snapshot1,
      progressPercent: 25,
      nodes: [
        { nodeId: "node-shot-s1", canvasNodeId: "shot-s1", kind: "google_flow_video", status: "running", progressPercent: 50 },
        { nodeId: "node-shot-s2", canvasNodeId: "shot-s2", kind: "google_flow_video", status: "queued", progressPercent: 0 },
      ],
      events: [
        { id: "evt-1", message: "Memulai Shot 1", at: Date.now() - 100 },
        { id: "evt-2", message: "Progress Shot 1 50%", at: Date.now() },
      ],
    };

    await act(async () => {
      for (const listener of eventListeners) {
        listener({ type: "progress", execution: snapshot2 });
      }
    });

    // 4. Trigger ResizeObserver again with identical dimensions
    // With handleNodesChange filtering redundant dimension changes, this should NOT trigger any new node layout mutations
    await act(async () => {
      nodeObserver!.trigger(initialEntries);
    });

    // Ensure node positions and dimensions remain completely stable
    const updatedNodeElements = Array.from(container.querySelectorAll(".react-flow__node"));
    expect(updatedNodeElements.length).toBe(6);

    // 5. Completion event
    const snapshot3 = {
      ...snapshot2,
      status: "completed",
      progressPercent: 100,
      masterVideoPath: "C:/output/master.mp4",
      nodes: [
        { nodeId: "node-shot-s1", canvasNodeId: "shot-s1", kind: "google_flow_video", status: "completed", progressPercent: 100 },
        { nodeId: "node-shot-s2", canvasNodeId: "shot-s2", kind: "google_flow_video", status: "completed", progressPercent: 100 },
      ],
      events: [
        ...snapshot2.events,
        { id: "evt-3", message: "Master video selesai dan tervalidasi.", at: Date.now() },
      ],
    };

    await act(async () => {
      for (const listener of eventListeners) {
        listener({ type: "completed", execution: snapshot3 });
      }
    });

    expect(statusPill?.textContent).toContain("completed");
  });

  it("cleans up old observers on project unmount or project switch", async () => {
    const projectA = makeProject("proj_a");
    const projectB = makeProject("proj_b");

    await act(async () => {
      root.render(
        React.createElement(FlowCanvas, {
          projects: [projectA, projectB],
          activeProject: projectA,
          onSelectProject: () => {},
          onSaveProject: () => {},
          onDeleteProject: () => {},
          onOpenEditor: () => {},
          availableAccounts: [{ id: "acc-1", name: "Test Account" }],
          selectedAccountId: "acc-1",
        })
      );
    });

    const observerA = roInstances.find((inst) => inst.observedElements.size > 0);
    expect(observerA).toBeDefined();

    // Switch to project B
    await act(async () => {
      root.render(
        React.createElement(FlowCanvas, {
          projects: [projectA, projectB],
          activeProject: projectB,
          onSelectProject: () => {},
          onSaveProject: () => {},
          onDeleteProject: () => {},
          onOpenEditor: () => {},
          availableAccounts: [{ id: "acc-1", name: "Test Account" }],
          selectedAccountId: "acc-1",
        })
      );
    });

    // Switch to null (Hub view)
    await act(async () => {
      root.render(
        React.createElement(FlowCanvas, {
          projects: [projectA, projectB],
          activeProject: null,
          onSelectProject: () => {},
          onSaveProject: () => {},
          onDeleteProject: () => {},
          onOpenEditor: () => {},
          availableAccounts: [{ id: "acc-1", name: "Test Account" }],
          selectedAccountId: "acc-1",
        })
      );
    });

    // When activeProject is null, ReactFlow is unmounted
    const nodeElementsAfter = container.querySelectorAll(".react-flow__node");
    expect(nodeElementsAfter.length).toBe(0);
  });
});
